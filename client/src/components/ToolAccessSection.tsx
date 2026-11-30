import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { groupsApi, type ToolGroup } from '../api/groups';
import { usersApi } from '../api/users';
import { useI18n } from '../context/LanguageContext';
import { isStaff, type User } from '../types';
import { inactiveAccount } from '../utils/toolAccess';
import { Spinner } from './Spinner';

export function ToolAccessSection({ appId }: { appId: string }) {
  const { t } = useI18n();
  const [accounts, setAccounts] = useState<User[] | null>(null);
  const [groups, setGroups] = useState<ToolGroup[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([usersApi.list(), groupsApi.list()]).then(([users, allGroups]) => {
      if (!active) return;
      setAccounts(users.users.filter((user) => !isStaff(user.role)));
      setGroups(allGroups.groups);
    }).catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  async function changeAccess(kind: 'user' | 'group', id: string, enabled: boolean) {
    setBusy(true);
    setError('');
    const replace = (ids: string[] = []) => enabled ? [...new Set([...ids, appId])] : ids.filter((item) => item !== appId);
    try {
      if (kind === 'user') {
        await usersApi.setToolAccess(id, appId, enabled);
        setAccounts((users) => users?.map((user) => user.id === id ? { ...user, allowedApps: replace(user.allowedApps) } : user) ?? null);
      } else {
        await groupsApi.setToolAccess(id, appId, enabled);
        setGroups((current) => current.map((group) => group.id === id ? { ...group, apps: replace(group.apps) } : group));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('groups.saveError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="access" className="card mt-6 scroll-mt-24 space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('tools.access')}</h2>
        <Link to={`/requests?toolId=${appId}`} className="text-sm text-ember-600 hover:underline">
          {t('nav.requests')}
        </Link>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!accounts && !error && <Spinner className="h-5 w-5" />}
      {accounts && (
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            <legend className="label">{t('tools.direct')}</legend>
            {accounts.length === 0 && <p className="text-sm text-sand-500">{t('groups.emptyOptions')}</p>}
            <div className="max-h-60 space-y-2 overflow-auto">
              {accounts.map((user) => {
                const checked = Boolean(user.allowedApps?.includes(appId));
                const inherited = user.kosmyLinked || inactiveAccount(user) ? [] :
                  groups.filter((group) => group.apps.includes(appId) && group.members.includes(user.id));
                return (
                  <label key={user.id} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" checked={checked} disabled={!checked && inactiveAccount(user)}
                      onChange={(e) => void changeAccess('user', user.id, e.target.checked)} />
                    <span className="min-w-0 break-words">
                      {user.email}
                      {inherited.length > 0 && (
                        <span className="block text-xs text-sand-500">{t('tools.inherited', { names: inherited.map((group) => group.name).join(', ') })}</span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
            <Link to="/users" className="text-sm text-ember-600 hover:underline">{t('nav.users')}</Link>
          </fieldset>
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            <legend className="label">{t('groups.title')}</legend>
            {groups.length === 0 && <p className="text-sm text-sand-500">{t('groups.empty')}</p>}
            <div className="max-h-60 space-y-2 overflow-auto">
              {groups.map((group) => (
                <label key={group.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={group.apps.includes(appId)}
                    onChange={(e) => void changeAccess('group', group.id, e.target.checked)} />
                  <span className="min-w-0 break-words">{group.name}</span>
                </label>
              ))}
            </div>
            <Link to="/groups" className="text-sm text-ember-600 hover:underline">{t('groups.title')}</Link>
          </fieldset>
        </div>
      )}
    </section>
  );
}
