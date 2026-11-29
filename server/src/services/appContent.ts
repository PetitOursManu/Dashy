import fsp from 'node:fs/promises';
import path from 'node:path';
import { versionDir, VERSIONS_DIR } from '../config/paths.js';
import { safeExtractZip, findEntryFile, ZipExtractionError } from '../utils/zip.js';
import { ApiError } from '../middleware/error.js';

/** Extract/copy an uploaded content file into `targetDir`; returns the entry file. */
export async function placeContent(
  contentFile: Express.Multer.File,
  targetDir: string,
): Promise<string> {
  await fsp.mkdir(targetDir, { recursive: true });
  const ext = path.extname(contentFile.originalname).toLowerCase();
  try {
    if (ext === '.zip') {
      const extracted = safeExtractZip(contentFile.path, targetDir);
      const entry = findEntryFile(extracted);
      if (!entry) throw new ApiError(422, 'No HTML entry file (index.html) found in the archive');
      return entry;
    }
    await fsp.copyFile(contentFile.path, path.join(targetDir, 'index.html'));
    return 'index.html';
  } catch (err) {
    if (err instanceof ZipExtractionError) throw new ApiError(422, err.message);
    throw err;
  }
}

/** Delete a single version snapshot directory. */
export async function removeVersion(appId: string, vid: string): Promise<void> {
  await fsp.rm(versionDir(appId, vid), { recursive: true, force: true }).catch(() => {});
}

/** Delete all version snapshots for an app (on app deletion). */
export async function removeAllVersions(appId: string): Promise<void> {
  await fsp.rm(path.join(VERSIONS_DIR, appId), { recursive: true, force: true }).catch(() => {});
}
