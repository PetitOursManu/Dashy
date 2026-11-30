import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { z } from 'zod';
import { ToolGroup, type IToolGroup } from '../models/ToolGroup.js';
import { HostedApp } from '../models/HostedApp.js';
import { User } from '../models/User.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const id = z.string().refine(isObjectIdOrHexString);
const schema = z.object({
  name: z.string().trim().min(1).max(80),
  members: z.array(id).max(1000).transform((ids) => [...new Set(ids)]),
  apps: z.array(id).max(1000).transform((ids) => [...new Set(ids)]),
});

function serialize(group: IToolGroup & { _id: { toString(): string } }) {
  return { id: String(group._id), name: group.name, members: group.members, apps: group.apps };
}

async function validateReferences(data: z.infer<typeof schema>) {
  const [members, apps] = await Promise.all([
    User.countDocuments({ _id: { $in: data.members }, kosmySub: null, role: { $in: ['user', 'temp'] } }),
    HostedApp.countDocuments({ _id: { $in: data.apps } }),
  ]);
  if (members !== data.members.length || apps !== data.apps.length) {
    throw new ApiError(400, 'Select existing tools and local user or temporary accounts');
  }
}

const router = Router();
router.use(requireAuth, requireAdmin);
router.get('/', asyncHandler(async (_req, res) => {
  const groups = await ToolGroup.find().sort({ name: 1 });
  res.json({ groups: groups.map(serialize) });
}));
router.post('/', validateBody(schema), asyncHandler(async (req, res) => {
  const data = req.body as z.infer<typeof schema>;
  await validateReferences(data);
  const group = await ToolGroup.create(data);
  res.status(201).json({ group: serialize(group) });
}));
router.put('/:id', validateBody(schema), asyncHandler(async (req, res) => {
  if (!isObjectIdOrHexString(req.params.id)) throw new ApiError(404, 'Group not found');
  const data = req.body as z.infer<typeof schema>;
  await validateReferences(data);
  const group = await ToolGroup.findByIdAndUpdate(req.params.id, data, { new: true });
  if (!group) throw new ApiError(404, 'Group not found');
  res.json({ group: serialize(group) });
}));
router.put('/:id/tools/:appId', validateBody(z.object({ enabled: z.boolean() })), asyncHandler(async (req, res) => {
  const { id, appId } = req.params;
  if (!isObjectIdOrHexString(id) || !isObjectIdOrHexString(appId) || !(await HostedApp.exists({ _id: appId }))) {
    throw new ApiError(404, 'Group or tool not found');
  }
  const result = await ToolGroup.updateOne({ _id: id }, req.body.enabled
    ? { $addToSet: { apps: appId } }
    : { $pull: { apps: appId } });
  if (!result.matchedCount) throw new ApiError(404, 'Group not found');
  res.json({ ok: true });
}));
router.delete('/:id', asyncHandler(async (req, res) => {
  if (!isObjectIdOrHexString(req.params.id)) throw new ApiError(404, 'Group not found');
  if (!(await ToolGroup.deleteOne({ _id: req.params.id })).deletedCount) {
    throw new ApiError(404, 'Group not found');
  }
  res.json({ ok: true });
}));

export default router;
