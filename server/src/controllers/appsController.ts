import type { Request, Response } from 'express';
import fs from 'node:fs';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { HostedApp, type HostedAppDoc, type IAppVersion } from '../models/HostedApp.js';
import { User } from '../models/User.js';
import { OpenEvent } from '../models/OpenEvent.js';
import { ApiError } from '../middleware/error.js';
import { accessibleAppsFilter, assertCanAccessApp } from '../services/access.js';
import { ToolGroup } from '../models/ToolGroup.js';
import { logActivity, emailOf } from '../services/activity.js';
import {
  placeContent,
  removeVersion,
  removeAllVersions,
} from '../services/appContent.js';
import { appDir, liveContentDir, versionDir, PREVIEWS_DIR } from '../config/paths.js';
import { slugify, withRandomSuffix } from '../utils/slug.js';
import { resolveWithinApp } from '../utils/appServe.js';
import { isHttpUrl } from '../utils/urlGuard.js';
import { env } from '../config/env.js';
import { contentOrigin, signContentAccess } from '../utils/contentOrigin.js';
import { createDraft, discardDraft, getDraft, publishDraft } from '../services/appDrafts.js';

// ----------------------------- validation schemas -----------------------------

export const importMetaSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).trim().optional().default(''),
  category: z.string().max(40).trim().optional(),
});
const stagedImportSchema = importMetaSchema.extend({ draftId: z.string().regex(/^[a-f0-9]{24}$/).optional() });

export const externalUrlSchema = z.string().trim().max(2048).refine((value) => {
  if (!/^https?:\/\//i.test(value) || !isHttpUrl(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password;
}, 'Enter an HTTP or HTTPS URL without credentials.');

const createLinkSchema = importMetaSchema.extend({ externalUrl: externalUrlSchema });

export const updateAppSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).trim().optional(),
  entryFile: z.string().min(1).max(255).optional(),
  // Empty string clears the category.
  category: z.string().max(40).trim().optional(),
  externalUrl: externalUrlSchema.optional(),
});

type ImportFiles = {
  content?: Express.Multer.File[];
  preview?: Express.Multer.File[];
};

// --------------------------------- helpers -----------------------------------

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  if (!(await HostedApp.exists({ slug: base }))) return base;
  // Collisions are rare; a random suffix guarantees uniqueness.
  for (let i = 0; i < 5; i++) {
    const candidate = withRandomSuffix(base);
    if (!(await HostedApp.exists({ slug: candidate }))) return candidate;
  }
  throw new ApiError(500, 'Could not generate a unique slug');
}

async function removeAppFiles(app: { id: string; previewImage?: string | null }): Promise<void> {
  await fsp.rm(appDir(app.id), { recursive: true, force: true });
  if (app.previewImage) {
    await fsp.rm(path.join(PREVIEWS_DIR, path.basename(app.previewImage)), { force: true });
  }
}

export function serializeApp(app: InstanceType<typeof HostedApp>, favorites?: Set<string>) {
  const json = app.toJSON();
  const share = app.share?.token
    ? {
        token: app.share.token,
        url: `/share/${app.share.token}/`,
        expiresAt: app.share.expiresAt,
        hasPassword: Boolean(app.share.passwordHash),
      }
    : null;
  return {
    ...json,
    url: app.externalUrl || `/hosted/${app.slug}/`,
    previewUrl: `/api/apps/${app.id}/preview`,
    isFavorite: favorites?.has(app.id) ?? false,
    share,
  };
}

/** Deterministic gradient + initials placeholder for apps without a preview. */
function placeholderSvg(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 270" width="480" height="270">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hue},55%,32%)"/>
      <stop offset="100%" stop-color="hsl(${(hue + 40) % 360},60%,18%)"/>
    </linearGradient>
  </defs>
  <rect width="480" height="270" fill="url(#g)"/>
  <text x="240" y="135" dominant-baseline="central" text-anchor="middle"
    font-family="system-ui,Segoe UI,Roboto,sans-serif" font-size="96" font-weight="700"
    fill="rgba(255,255,255,0.92)">${initials || '◆'}</text>
</svg>`;
}

// --------------------------------- handlers ----------------------------------

export async function listApps(req: Request, res: Response): Promise<void> {
  const me = await User.findById(req.user!.sub).select('role kosmySub allowedApps favorites');
  if (!me) throw new ApiError(401, 'Authentication required');
  const favorites = new Set(me.favorites.map(String));
  const apps = await HostedApp.find(await accessibleAppsFilter(me)).sort({ createdAt: -1 });

  res.json({ apps: apps.map((a) => serializeApp(a, favorites)), canPreview: Boolean(env.APP_CONTENT_ORIGIN) });
}

export async function getApp(req: Request, res: Response): Promise<void> {
  const app = await HostedApp.findById(req.params.id);
  if (!app) throw new ApiError(404, 'App not found');
  await assertCanAccessApp(req.user!, app._id);
  const me = await User.findById(req.user!.sub).select('favorites');
  const favorites = new Set((me?.favorites ?? []).map(String));
  res.json({ app: serializeApp(app, favorites) });
}

export async function toggleFavorite(req: Request, res: Response): Promise<void> {
  const app = await HostedApp.findById(req.params.id);
  if (!app) throw new ApiError(404, 'App not found');
  await assertCanAccessApp(req.user!, app._id);

  const me = await User.findById(req.user!.sub);
  if (!me) throw new ApiError(404, 'User not found');

  const id = app.id as string;
  const has = me.favorites.some((f) => String(f) === id);
  me.favorites = has
    ? me.favorites.filter((f) => String(f) !== id)
    : [...me.favorites, app._id];
  await me.save();

  res.json({ id, isFavorite: !has });
}

export async function createLink(req: Request, res: Response): Promise<void> {
  const meta = createLinkSchema.parse(req.body);
  const app = await HostedApp.create({
    ...meta,
    category: meta.category || null,
    slug: await uniqueSlug(meta.name),
    isExternalLink: true,
    owner: req.user!.sub,
  });
  logActivity('app.imported', await emailOf(req.user!.sub), `added link "${app.name}"`);
  res.status(201).json({ app: serializeApp(app) });
}

export async function previewDraft(req: Request, res: Response): Promise<void> {
  const file = req.file;
  if (!file) throw new ApiError(400, 'A .html file or .zip archive is required');
  try {
    if (!env.APP_CONTENT_ORIGIN) throw new ApiError(409, 'A content origin is required for previews');
    const draft = await createDraft(req.user!.sub, file);
    res.status(201).json({ draftId: draft.id, url: `/api/apps/drafts/${draft.id}/open` });
  } finally {
    await fsp.rm(file.path, { force: true }).catch(() => {});
  }
}

export async function deleteDraft(req: Request, res: Response): Promise<void> {
  await discardDraft(req.params.id, req.user!.sub);
  res.json({ ok: true });
}

export function reopenDraft(req: Request, res: Response): void {
  const draft = getDraft(req.params.id, req.user!.sub);
  const origin = contentOrigin(draft.id);
  if (!origin) throw new ApiError(404, 'Preview unavailable');
  const url = new URL('/', origin);
  url.searchParams.set('__dashy_open', signContentAccess(draft.id, 'preview', req.user!));
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.redirect(303, url.toString());
}

export async function importApp(req: Request, res: Response): Promise<void> {
  const files = req.files as ImportFiles | undefined;
  const contentFile = files?.content?.[0];
  const previewFile = files?.preview?.[0];

  // Build the document first so we have a stable id for the directory name.
  const app = new HostedApp({
    owner: req.user!.sub,
    previewImage: previewFile ? path.basename(previewFile.filename) : null,
  });

  try {
    const meta = stagedImportSchema.parse(req.body);
    app.name = meta.name;
    app.description = meta.description;
    app.category = meta.category || null;
    app.slug = await uniqueSlug(meta.name);
    if (meta.draftId && !contentFile) {
      await publishDraft(meta.draftId, req.user!.sub, async (draft) => {
        await fsp.cp(draft.dir, appDir(app.id), { recursive: true });
        app.entryFile = draft.entryFile;
        await app.save();
      });
    } else if (contentFile && !meta.draftId) {
      app.entryFile = await placeContent(contentFile, appDir(app.id));
      await app.save();
    } else {
      throw new ApiError(400, 'Supply one content file or one preview');
    }
  } catch (err) {
    await removeAppFiles({ id: app.id, previewImage: app.previewImage });
    throw err;
  } finally {
    if (contentFile) await fsp.rm(contentFile.path, { force: true }).catch(() => {});
  }

  logActivity('app.imported', await emailOf(req.user!.sub), `imported "${app.name}"`);
  res.status(201).json({ app: serializeApp(app) });
}

export async function updateApp(req: Request, res: Response): Promise<void> {
  try {
    await saveAppMetadata(req, res);
  } catch (err) {
    if (req.file) await fsp.rm(req.file.path, { force: true }).catch(() => {});
    throw err;
  }
}

async function saveAppMetadata(req: Request, res: Response): Promise<void> {
  const app = await HostedApp.findById(req.params.id);
  if (!app) throw new ApiError(404, 'App not found');

  const updates = updateAppSchema.parse(req.body);

  if (updates.externalUrl !== undefined) {
    if (!app.isExternalLink) throw new ApiError(400, 'Only external links have an editable URL');
    app.externalUrl = updates.externalUrl;
  }

  if (updates.entryFile && updates.entryFile !== app.entryFile) {
    const safeName = updates.entryFile.replace(/\\/g, '/');
    const target = resolveWithinApp(liveContentDir(app), safeName);
    const stat = target && await fsp.stat(target).catch(() => null);
    if (!stat || !stat.isFile() || path.isAbsolute(safeName)) {
      throw new ApiError(400, 'Entry file does not exist in this app');
    }
    app.entryFile = safeName;
    app.$where = { contentRevision: revisionFilter(app) };
    app.contentRevision += 1;
  }

  if (updates.name !== undefined) app.name = updates.name;
  if (updates.description !== undefined) app.description = updates.description;
  if (updates.category !== undefined) app.category = updates.category || null;

  // Optional preview replacement (multipart single 'preview' file).
  const previewFile = req.file;
  const old = app.previewImage;
  if (previewFile) {
    app.previewImage = path.basename(previewFile.filename);
  }

  await app.save();
  if (previewFile && old) {
    await fsp.rm(path.join(PREVIEWS_DIR, path.basename(old)), { force: true }).catch(() => {});
  }
  res.json({ app: serializeApp(app) });
}

const MAX_VERSIONS = 10;

function revisionFilter(app: HostedAppDoc) {
  return app.contentRevision || { $in: [0, null] };
}

/** Publish complete files by switching the directory and entry file together. */
async function activateVersion(app: HostedAppDoc, target: IAppVersion): Promise<HostedAppDoc> {
  const current: IAppVersion = {
    vid: app.activeVersion ?? crypto.randomUUID(),
    entryFile: app.entryFile,
    createdAt: new Date(),
    legacy: !app.activeVersion,
  };
  const versions = [current, ...app.versions.filter((v) => v.vid !== target.vid)];
  const updated = await HostedApp.findOneAndUpdate(
    { _id: app._id, contentRevision: revisionFilter(app) },
    {
      $set: {
        entryFile: target.entryFile,
        activeVersion: target.legacy ? null : target.vid,
        versions: versions.slice(0, MAX_VERSIONS),
      },
      $inc: { contentRevision: 1 },
    },
    { new: true },
  );
  if (!updated) throw new ApiError(409, 'The app changed while publishing. Please try again.');
  for (const old of versions.slice(MAX_VERSIONS)) {
    if (old.legacy) await fsp.rm(appDir(app.id), { recursive: true, force: true }).catch(() => {});
    else await removeVersion(app.id, old.vid);
  }
  return updated;
}

export async function updateContent(req: Request, res: Response): Promise<void> {
  const contentFile = req.file;
  if (!contentFile) throw new ApiError(400, 'A .html file or .zip archive is required');

  let updated: HostedAppDoc;
  try {
    const app = await HostedApp.findById(req.params.id);
    if (!app) throw new ApiError(404, 'App not found');
    if (app.isExternalLink) throw new ApiError(400, 'External links do not host files');

    const vid = crypto.randomUUID();
    try {
      const entryFile = await placeContent(contentFile, versionDir(app.id, vid));
      updated = await activateVersion(app, { vid, entryFile, createdAt: new Date() });
    } catch (err) {
      await removeVersion(app.id, vid);
      throw err;
    }
  } finally {
    await fsp.rm(contentFile.path, { force: true }).catch(() => {});
  }

  logActivity('app.updated', await emailOf(req.user!.sub), `updated "${updated.name}"`);
  res.json({ app: serializeApp(updated) });
}

export async function rollbackVersion(req: Request, res: Response): Promise<void> {
  const app = await HostedApp.findById(req.params.id);
  if (!app) throw new ApiError(404, 'App not found');
  const target = app.versions.find((v) => v.vid === req.params.vid);
  if (!target) throw new ApiError(404, 'Version not found');
  const dir = target.legacy ? appDir(app.id) : versionDir(app.id, target.vid);
  const entry = resolveWithinApp(dir, target.entryFile);
  const stat = entry && await fsp.stat(entry).catch(() => null);
  if (!stat || !stat.isFile()) throw new ApiError(404, 'Version files not found');

  const updated = await activateVersion(app, target);
  logActivity('app.updated', await emailOf(req.user!.sub), `rolled back "${app.name}"`);
  res.json({ app: serializeApp(updated) });
}

export async function deleteApp(req: Request, res: Response): Promise<void> {
  const app = await HostedApp.findById(req.params.id);
  if (!app) throw new ApiError(404, 'App not found');

  const name = app.name;
  await app.deleteOne();
  await removeAppFiles({ id: app.id, previewImage: app.previewImage });
  await removeAllVersions(app.id);
  // Drop the now-dangling references from users' access + favorite lists.
  await User.updateMany(
    { $or: [{ allowedApps: app._id }, { favorites: app._id }] },
    { $pull: { allowedApps: app._id, favorites: app._id } },
  );
  await ToolGroup.updateMany({ apps: app._id }, { $pull: { apps: app._id } });
  await OpenEvent.deleteMany({ app: app._id });

  logActivity('app.deleted', await emailOf(req.user!.sub), `deleted "${name}"`);
  res.json({ ok: true });
}

export async function getPreview(req: Request, res: Response): Promise<void> {
  const app = await HostedApp.findById(req.params.id);
  if (!app) throw new ApiError(404, 'App not found');
  await assertCanAccessApp(req.user!, app._id);

  if (app.previewImage) {
    const file = path.join(PREVIEWS_DIR, path.basename(app.previewImage));
    if (fs.existsSync(file)) {
      res.sendFile(file);
      return;
    }
  }

  // Auto-generated placeholder.
  res.type('image/svg+xml').set('Cache-Control', 'no-cache').send(placeholderSvg(app.name));
}
