import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { ProjectRequest } from '../models/ProjectRequest.js';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { ApiError } from '../middleware/error.js';
import { emailOf } from '../services/activity.js';
import { setDirectAccess } from '../services/access.js';
import { HostedApp } from '../models/HostedApp.js';

export const createRequestSchema = z.object({
  kind: z.enum(['idea', 'file']).default('idea'),
  purpose: z.enum(['tool', 'access']).optional(),
  message: z.string().trim().min(1).max(2000),
});

export const deliverRequestSchema = z.object({ toolId: z.string().refine(mongoose.isObjectIdOrHexString) });

export async function deliverRequest(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const { toolId } = req.body as z.infer<typeof deliverRequestSchema>;
  if (!mongoose.isObjectIdOrHexString(id) || !(await HostedApp.exists({ _id: toolId }))) {
    throw new ApiError(404, 'Request or tool not found');
  }
  const current = await ProjectRequest.findById(id);
  if (!current) throw new ApiError(404, 'Request not found');
  if (current.status === 'resolved' && current.toolId?.equals(toolId)) {
    res.json({ request: current.toJSON() });
    return;
  }
  const pending = { _id: id, status: 'pending', archived: { $ne: true } };
  // Pin a pending delivery to one tool so concurrent approvals cannot grant different tools.
  const request = await ProjectRequest.findOneAndUpdate(
    { ...pending, toolId: { $in: [null, toolId] } },
    { $set: { toolId } },
    { new: true },
  );
  if (!request) throw new ApiError(409, 'This request is closed or already linked to another tool');
  await setDirectAccess(request.user, toolId, true);
  const resolved = await ProjectRequest.findOneAndUpdate(
    { ...pending, toolId },
    { $set: { status: 'resolved' } },
    { new: true },
  );
  res.json({ request: (resolved ?? await ProjectRequest.findById(id) ?? request).toJSON() });
}

export const requestStatusSchema = z.object({
  status: z.enum(['pending', 'resolved', 'dismissed']),
});

export const replyRequestSchema = z.object({
  message: z.string().min(1).max(1000),
});

export const archiveRequestSchema = z.object({
  archived: z.boolean().default(true),
});

// -------------------------------- user actions -------------------------------

/** User: send a project request (idea or file suggestion) to the admins. */
export async function createRequest(req: Request, res: Response): Promise<void> {
  const { kind, message, purpose } = req.body as z.infer<typeof createRequestSchema>;
  const user = await User.findById(req.user!.sub).select('email');
  if (!user) throw new ApiError(404, 'User not found');

  const request = await ProjectRequest.create({
    user: user._id,
    userEmail: user.email,
    kind,
    purpose,
    message,
  });
  res.status(201).json({ request: request.toJSON() });
}

/** User: my request history (newest first). */
export async function listMyRequests(req: Request, res: Response): Promise<void> {
  const requests = await ProjectRequest.find({ user: req.user!.sub })
    .sort({ createdAt: -1 })
    .limit(50);
  res.json({ requests: requests.map((r) => r.toJSON()) });
}

// -------------------------------- admin actions ------------------------------

/**
 * Admin: list requests. By default returns everything except dismissed (the
 * quick dashboard view); `?status=all|pending|resolved|dismissed` lets the
 * dedicated Requests page show any subset.
 */
export async function listAdminRequests(req: Request, res: Response): Promise<void> {
  const status = String(req.query.status ?? '');
  const toolId = req.query.toolId;
  if (toolId !== undefined && !mongoose.isObjectIdOrHexString(toolId)) {
    throw new ApiError(400, 'Invalid tool id');
  }

  // The "archived" filter shows archived requests; every other filter shows
  // only non-archived ones.
  let filter: Record<string, unknown>;
  if (status === 'archived') {
    filter = { archived: true };
  } else if (status === 'all') {
    filter = { archived: { $ne: true } };
  } else if (['pending', 'resolved', 'dismissed'].includes(status)) {
    filter = { status, archived: { $ne: true } };
  } else {
    filter = { status: { $ne: 'dismissed' }, archived: { $ne: true } };
  }

  if (toolId !== undefined) filter.toolId = toolId;
  const requests = await ProjectRequest.find(filter).sort({ createdAt: -1 }).limit(100);
  res.json({ requests: requests.map((r) => r.toJSON()) });
}

/** Admin: archive (hide) or unarchive a request from the admin views. */
export async function archiveRequest(req: Request, res: Response): Promise<void> {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(404, 'Request not found');
  const request = await ProjectRequest.findById(req.params.id);
  if (!request) throw new ApiError(404, 'Request not found');

  const { archived } = req.body as z.infer<typeof archiveRequestSchema>;
  request.archived = archived;
  await request.save();
  res.json({ request: request.toJSON() });
}

/** Admin: update a request's status (resolve / dismiss / reopen). */
export async function setRequestStatus(req: Request, res: Response): Promise<void> {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(404, 'Request not found');
  const request = await ProjectRequest.findById(req.params.id);
  if (!request) throw new ApiError(404, 'Request not found');

  const { status } = req.body as z.infer<typeof requestStatusSchema>;
  request.status = status;
  await request.save();
  res.json({ request: request.toJSON() });
}

/**
 * Admin: reply to a request — pushes a dashboard notification to the requester
 * and marks the request resolved.
 */
export async function replyToRequest(req: Request, res: Response): Promise<void> {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(404, 'Request not found');
  const request = await ProjectRequest.findById(req.params.id);
  if (!request) throw new ApiError(404, 'Request not found');

  const { message } = req.body as z.infer<typeof replyRequestSchema>;
  await Notification.create({
    user: request.user,
    userEmail: request.userEmail,
    kind: 'request-reply',
    message,
    // Carry the original request so the user sees what this reply is about.
    requestMessage: request.message,
    createdByEmail: await emailOf(req.user!.sub),
  });

  request.status = 'resolved';
  await request.save();
  res.json({ request: request.toJSON() });
}

/**
 * Staff (typically a semi-admin): escalate a request to the administrators by
 * pushing a dashboard notification to each admin, carrying the original message.
 */
export async function relayRequest(req: Request, res: Response): Promise<void> {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(404, 'Request not found');
  const request = await ProjectRequest.findById(req.params.id);
  if (!request) throw new ApiError(404, 'Request not found');

  const [admins, relayedBy] = await Promise.all([
    User.find({ role: 'admin' }).select('_id email'),
    emailOf(req.user!.sub),
  ]);
  await Notification.insertMany(
    admins.map((a) => ({
      user: a._id,
      userEmail: a.email,
      kind: 'request-relay',
      message: `${relayedBy} relayed a ${request.kind} request from ${request.userEmail}.`,
      requestMessage: request.message,
      createdByEmail: relayedBy,
    })),
  );
  res.json({ ok: true, relayed: admins.length });
}
