import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { appsApi } from '../api/apps';
import { usersApi } from '../api/users';
import { ApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/LanguageContext';
import { isStaff, type HostedApp, type User } from '../types';
import { AppCard } from '../components/AppCard';
import { TempCountdown } from '../components/TempCountdown';
import { ImportModal } from '../components/ImportModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { StatCard } from '../components/StatCard';
import { AdminAnalytics } from '../components/AdminAnalytics';
import { ChatAlerts } from '../components/ChatAlerts';
import { UserNotifications } from '../components/UserNotifications';
import { NotesTile } from '../components/NotesTile';
import { MyRequests } from '../components/MyRequests';
import { Loader } from '../components/Spinner';
import {
  ExternalIcon,
  LayersIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  StarIcon,
  UsersIcon,
} from '../components/Icons';

function FilterPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
        active
          ? 'bg-ember-500 text-white shadow-sm'
          : 'border border-sand-200 bg-white/60 text-sand-600 hover:bg-white dark:border-sand-700 dark:bg-sand-800/60 dark:text-sand-300'
      }`}
    >
      {children}
    </button>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const isAdmin = user?.role === 'admin';
  const staff = isStaff(user?.role);

  const [apps, setApps] = useState<HostedApp[]>([]);
  const [lastAdded, setLastAdded] = useState<HostedApp | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createMode, setCreateMode] = useState<'file' | 'link' | null>(null);
  const [canPreview, setCanPreview] = useState(false);
  const [toDelete, setToDelete] = useState<HostedApp | null>(null);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [catalog, team] = await Promise.all([
          appsApi.list(),
          isAdmin ? usersApi.list().catch(() => null) : null,
        ]);
        setApps(catalog.apps);
        setCanPreview(catalog.canPreview ?? false);
        if (team) setUsers(team.users);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not load the dashboard.');
      } finally {
        setLoading(false);
      }
    })();
  }, [isAdmin]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void appsApi.list().then(({ apps }) => {
        if (active) setApps(apps);
      }).catch(() => {});
    };
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const onImported = (app: HostedApp) => {
    setApps((prev) => [app, ...prev]);
    setLastAdded(app);
    setCreateMode(null);
    setSearch('');
    setCategory(null);
    setFavoritesOnly(false);
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    await appsApi.remove(toDelete.id);
    setApps((prev) => prev.filter((a) => a.id !== toDelete.id));
    if (lastAdded?.id === toDelete.id) setLastAdded(null);
    setToDelete(null);
  };

  const toggleFavorite = async (app: HostedApp) => {
    setApps((prev) =>
      prev.map((a) => (a.id === app.id ? { ...a, isFavorite: !a.isFavorite } : a)),
    );
    try {
      await appsApi.toggleFavorite(app.id);
    } catch {
      // revert on failure
      setApps((prev) =>
        prev.map((a) => (a.id === app.id ? { ...a, isFavorite: app.isFavorite } : a)),
      );
    }
  };

  const categories = useMemo(
    () => [...new Set(apps.map((a) => a.category).filter((c): c is string => !!c))].sort(),
    [apps],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps
      .filter((a) => {
        if (favoritesOnly && !a.isFavorite) return false;
        if (category && a.category !== category) return false;
        if (q && !`${a.name} ${a.description} ${a.category ?? ''}`.toLowerCase().includes(q))
          return false;
        return true;
      })
      .sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite));
  }, [apps, search, category, favoritesOnly]);

  const stats = isAdmin
    ? [
        {
          icon: <LayersIcon className="h-5 w-5" />,
          label: t('dash.hostedApps'),
          value: apps.length,
          decor: 'rings' as const,
        },
        {
          icon: <UsersIcon className="h-5 w-5" />,
          label: t('dash.teamMembers'),
          value: users.length,
          decor: 'dots' as const,
        },
        {
          icon: <ShieldIcon className="h-5 w-5" />,
          label: t('dash.twoFaEnabled'),
          value: users.filter((u) => u.twoFactorEnabled).length,
          decor: 'waves' as const,
        },
      ]
    : [
        {
          icon: <LayersIcon className="h-5 w-5" />,
          label: t('dash.appsAvailable'),
          value: apps.length,
          decor: 'rings' as const,
        },
        {
          icon: <StarIcon className="h-5 w-5" />,
          label: t('dash.favorites'),
          value: apps.filter((a) => a.isFavorite).length,
          decor: 'dots' as const,
        },
        {
          icon: <ShieldIcon className="h-5 w-5" />,
          label: t('dash.twoFactor'),
          value: user?.twoFactorEnabled ? t('dash.on') : t('dash.off'),
          decor: 'waves' as const,
        },
      ];

  if (loading) {
    return (
      <div className="flex justify-center py-24">
        <Loader className="h-24 w-24" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <UserNotifications />
      {user?.role === 'temp' && <TempCountdown expiresAt={user.expiresAt} />}
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-tight">
            {staff ? t('portal.allTools') : t('nav.dashboard')}
            <span className="ml-2 text-sm font-normal text-sand-400">{apps.length}</span>
          </h2>
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary" onClick={() => setCreateMode('link')}>
                <ExternalIcon className="h-4 w-4" />
                {t('link.add')}
              </button>
              <button type="button" className="btn-primary" onClick={() => setCreateMode('file')}>
                <PlusIcon className="h-5 w-5" />
                {t('portal.import')}
              </button>
            </div>
          )}
        </div>

        {isAdmin && lastAdded && (
          <div className="card mb-4 flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <span>{lastAdded.name}</span>
            <Link to={`/apps/${lastAdded.id}/edit`} className="btn-secondary">{t('tools.access')}</Link>
          </div>
        )}

        {apps.length > 0 && (
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sand-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('dash.searchPlaceholder')}
                className="input pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FilterPill
                active={!category && !favoritesOnly}
                onClick={() => {
                  setCategory(null);
                  setFavoritesOnly(false);
                }}
              >
                {t('dash.filterAll')}
              </FilterPill>
              <FilterPill active={favoritesOnly} onClick={() => setFavoritesOnly((v) => !v)}>
                <StarIcon
                  className="h-3.5 w-3.5"
                  fill={favoritesOnly ? 'currentColor' : 'none'}
                />
                {t('dash.favorites')}
              </FilterPill>
              {categories.map((c) => (
                <FilterPill
                  key={c}
                  active={category === c}
                  onClick={() => setCategory((cur) => (cur === c ? null : c))}
                >
                  {c}
                </FilterPill>
              ))}
            </div>
          </div>
        )}

        {error ? (
          <p className="rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : apps.length === 0 ? (
          <div className="card flex flex-col items-center justify-center px-6 py-20 text-center">
            <LayersIcon className="h-12 w-12 text-sand-300 dark:text-sand-600" />
            <h3 className="mt-4 text-lg font-medium">{t('dash.noAppsTitle')}</h3>
            <p className="mt-1 max-w-sm text-sm text-sand-500 dark:text-sand-400">
              {staff ? t('dash.noAppsAdmin') : t('dash.noAppsUser')}
            </p>
          </div>
        ) : visible.length === 0 ? (
          <p className="card px-4 py-12 text-center text-sm text-sand-500 dark:text-sand-400">
            {t('dash.noMatch')}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visible.map((app) => (
              <AppCard
                key={app.id}
                app={app}
                onDelete={setToDelete}
                onToggleFavorite={toggleFavorite}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {stats.map((s) => (
            <StatCard key={s.label} icon={s.icon} label={s.label} value={s.value} decor={s.decor} />
          ))}
        </div>
      </section>

      {isStaff(user?.role) && <ChatAlerts />}

      {/* Personal notes + (for regular/temp users) their request history */}
      <div className={`grid gap-5 ${staff ? '' : 'lg:grid-cols-2'}`}>
        <NotesTile />
        {!staff && <MyRequests apps={apps} />}
      </div>

      {isAdmin && <AdminAnalytics />}

      {createMode && (
        <ImportModal open mode={createMode} canPreview={canPreview} onClose={() => setCreateMode(null)} onImported={onImported} />
      )}
      <ConfirmDialog
        open={toDelete !== null}
        title={t('dash.deleteTitle')}
        message={t('dash.deleteMsg', { name: toDelete?.name ?? '' })}
        confirmLabel={t('edit.delete')}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
