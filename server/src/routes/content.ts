import { Router } from 'express';
import fsp from 'node:fs/promises';
import { HostedApp } from '../models/HostedApp.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../middleware/error.js';
import { validateSessionUser } from '../middleware/auth.js';
import { assertCanAccessApp } from '../services/access.js';
import { getDraft } from '../services/appDrafts.js';
import { recordOpen } from '../services/opens.js';
import { liveContentDir } from '../config/paths.js';
import { resolveWithinApp } from '../utils/appServe.js';
import { contentCookie, contentHost, contentOrigin, contentUrl, readContentAccess, setContentCookie } from '../utils/contentOrigin.js';
import shareRoutes from './share.js';

const router = Router();

router.use((_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  next();
});
// Public shares reserve /share/<token>/; application assets can still use other paths.
router.use('/share', shareRoutes);

router.get('*', asyncHandler(async (req, res) => {
  const id = contentHost(req);
  if (!id) throw new ApiError(404, 'Content host not found');
  const origin = contentOrigin(id)!;
  const url = contentUrl(origin, '/', req.params[0].slice(1), new URL(req.originalUrl, origin).search);
  const open = url.searchParams.get('__dashy_open');
  const cookie = req.cookies?.[contentCookie];
  const previewUser = open ? readContentAccess(id, open, 'preview') : readContentAccess(id, cookie, 'preview-session');
  const capability = previewUser ?? (open ? readContentAccess(id, open, 'open') : readContentAccess(id, cookie, 'session'));
  if (!capability) throw new ApiError(401, 'Reopen this app from Dashy to continue');
  const user = await validateSessionUser(capability);

  let dir: string;
  let entryFile: string;
  if (previewUser) {
    if (user.role !== 'admin') throw new ApiError(403, 'Administrator privileges required');
    ({ dir, entryFile } = getDraft(id, user.sub));
  } else {
    const app = await HostedApp.findById(id);
    if (!app || app.externalUrl) throw new ApiError(404, 'Hosted app not found');
    await assertCanAccessApp(user, app._id);
    dir = liveContentDir(app);
    entryFile = app.entryFile;
    if (!open && url.pathname === '/') recordOpen(app._id, user.sub);
  }

  if (open) {
    setContentCookie(res, id, user, Boolean(previewUser));
    url.searchParams.delete('__dashy_open');
    res.redirect(303, url.toString());
    return;
  }

  const requested = req.params[0].slice(1);
  if (!requested && entryFile.includes('/')) {
    const entry = contentUrl(origin, '/', entryFile, url.search);
    res.redirect(302, entry.toString());
    return;
  }
  const target = resolveWithinApp(dir, requested || entryFile);
  const stat = target && await fsp.stat(target).catch(() => null);
  if (!target || !stat || !stat.isFile()) throw new ApiError(404, 'File not found');
  res.sendFile(target, { cacheControl: false });
}));

router.use((_req, _res, next) => next(new ApiError(404, 'Content route not found')));

export default router;
