import fsp from 'node:fs/promises';
import path from 'node:path';
import { Types } from 'mongoose';
import { TMP_DIR } from '../config/paths.js';
import { ApiError } from '../middleware/error.js';
import { placeContent } from './appContent.js';

const lifetimeMs = 15 * 60_000;
const root = path.join(TMP_DIR, 'app-drafts');
interface Draft {
  id: string;
  owner: string;
  dir: string;
  entryFile: string;
  busy: boolean;
  expiresAt: number;
}
const drafts = new Map<string, Draft>();

async function remove(draft: Draft): Promise<void> {
  drafts.delete(draft.id);
  await fsp.rm(draft.dir, { recursive: true, force: true }).catch(() => {});
}

// The files are temporary. Also sweep drafts left behind by a restart.
setInterval(async () => {
  for (const draft of drafts.values()) {
    if (!draft.busy && draft.expiresAt <= Date.now()) await remove(draft);
  }
  for (const id of await fsp.readdir(root).catch(() => [])) {
    if (drafts.has(id) || !/^[a-f0-9]{24}$/.test(id)) continue;
    const dir = path.join(root, id);
    const stat = await fsp.stat(dir).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > lifetimeMs) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}, 60_000).unref();

export async function createDraft(owner: string, file: Express.Multer.File): Promise<Draft> {
  if (drafts.size >= 20) throw new ApiError(429, 'Too many active previews. Try again shortly.');
  const id = new Types.ObjectId().toString();
  const draft = { id, owner, dir: path.join(root, id), entryFile: '', busy: true, expiresAt: 0 };
  drafts.set(id, draft);
  try {
    draft.entryFile = await placeContent(file, draft.dir);
    draft.expiresAt = Date.now() + lifetimeMs;
    return draft;
  } catch (error) {
    await remove(draft);
    throw error;
  } finally {
    draft.busy = false;
  }
}

export function getDraft(id: string, owner: string): Draft {
  const draft = drafts.get(id);
  if (!draft || draft.owner !== owner || draft.expiresAt <= Date.now()) {
    throw new ApiError(404, 'Preview expired or unavailable');
  }
  return draft;
}

export async function publishDraft<T>(id: string, owner: string, publish: (draft: Draft) => Promise<T>): Promise<T> {
  const draft = getDraft(id, owner);
  if (draft.busy) throw new ApiError(409, 'This preview is already being published');
  draft.busy = true;
  try {
    const result = await publish(draft);
    await remove(draft);
    return result;
  } finally {
    draft.busy = false;
  }
}

export async function discardDraft(id: string, owner: string): Promise<void> {
  const draft = getDraft(id, owner);
  if (draft.busy) throw new ApiError(409, 'This preview is being published');
  await remove(draft);
}
