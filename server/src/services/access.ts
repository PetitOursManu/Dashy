import type { Types } from 'mongoose';
import { User } from '../models/User.js';
import { ApiError } from '../middleware/error.js';
import type { JwtPayload } from '../utils/jwt.js';
import { ToolGroup } from '../models/ToolGroup.js';
import type { IUser } from '../models/User.js';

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
