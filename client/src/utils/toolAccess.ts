import { isStaff, type HostedApp, type User } from '../types';

export function inactiveAccount(user: User): boolean {
  return Boolean(user.disabled || (user.expiresAt && user.role === 'temp' && Date.parse(user.expiresAt) <= Date.now()));
}

export function toolAccess(user: User, apps: HostedApp[]) {
  if (inactiveAccount(user)) return [];
  const direct = new Set(user.allowedApps);
  const groups = user.kosmyLinked ? [] : user.toolGroups ?? [];
  return apps.flatMap((app) => {
    const inherited = groups.filter((group) => group.apps.includes(app.id)).map((group) => group.name);
    if (!isStaff(user.role) && !direct.has(app.id) && inherited.length === 0) return [];
    return [{ app, direct: direct.has(app.id), inherited }];
  });
}
