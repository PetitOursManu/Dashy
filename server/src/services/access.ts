import type { Types } from 'mongoose';
import { User } from '../models/User.js';
import { ApiError } from '../middleware/error.js';
import type { JwtPayload } from '../utils/jwt.js';
import { ToolGroup } from '../models/ToolGroup.js';
import type { IUser } from '../models/User.js';
import { HostedApp } from '../models/HostedApp.js';
import { isObjectIdOrHexString } from 'mongoose';

export async function setDirectAccess(userId: Types.ObjectId | string, appId: string, enabled: boolean) {
  if (!isObjectIdOrHexString(userId) || !isObjectIdOrHexString(appId) || !(await HostedApp.exists({ _id: appId }))) {
    throw new ApiError(404, 'User or tool not found');
  }
  const filter = enabled
    ? { _id: userId, role: { $in: ['user', 'temp'] }, disabled: { $ne: true },
        $or: [{ role: 'user' }, { expiresAt: { $gt: new Date() } }] }
    : { _id: userId };
  const result = await User.updateOne(filter, enabled
    ? { $addToSet: { allowedApps: appId } }
    : { $pull: { allowedApps: appId } });
  if (!result.matchedCount) throw new ApiError(409, 'This account cannot receive a direct grant');
}

type AppAccessUser = Pick<IUser, 'allowedApps' | 'role' | 'kosmySub'> & { _id: Types.ObjectId };

function isStaff(role: AppAccessUser['role']): boolean {
  return role === 'admin' || role === 'subadmin';
}

export async function accessibleAppsFilter(user: AppAccessUser) {
  if (isStaff(user.role)) return {};
  // Keep the Board's explicit per-tool restrictions authoritative for linked accounts.
  const grouped = user.kosmySub ? [] : await ToolGroup.distinct('apps', { members: user._id });
  return { _id: { $in: [...user.allowedApps, ...grouped] } };
}

/**
 * Whether the authenticated user may open/read a given app. Staff (admin and
 * semi-admin) always can; regular/temporary users only if the app id is in their
 * `allowedApps`.
 */
export async function userCanAccessApp(
  reqUser: JwtPayload,
  appId: Types.ObjectId | string,
): Promise<boolean> {
  if (isStaff(reqUser.role)) return true;
  const user = await User.findById(reqUser.sub).select('allowedApps kosmySub');
  if (!user) return false;
  if (user.allowedApps.some((id) => id.equals(appId))) return true;
  if (user.kosmySub) return false;
  return Boolean(await ToolGroup.exists({ members: user._id, apps: appId }));
}

export async function assertCanAccessApp(
  reqUser: JwtPayload,
  appId: Types.ObjectId | string,
): Promise<void> {
  if (!(await userCanAccessApp(reqUser, appId))) {
    throw new ApiError(403, 'You do not have access to this app');
  }
}
