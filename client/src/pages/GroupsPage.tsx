import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { appsApi } from '../api/apps';
import { usersApi } from '../api/users';
import { groupsApi, type ToolGroup, type ToolGroupData } from '../api/groups';
import { useI18n } from '../context/LanguageContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { FullPageSpinner } from '../components/Spinner';
import { isStaff } from '../types';

type Option = { id: string; label: string };

function Checklist({ label, options, value, onChange }: {
  label: string;
  options: Option[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="min-w-0">
      <legend className="label">{label}</legend>
      <div className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-sand-200 p-3 dark:border-sand-700">
        {options.length === 0 && <p className="text-sm text-sand-500">{t('groups.emptyOptions')}</p>}
        {options.map(({ id, label }) => (
          <label key={id} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={value.includes(id)}
              onChange={(event) => onChange(event.target.checked ? [...value, id] : value.filter((item) => item !== id))}
            />
            <span className="break-all">{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function GroupsPage() {
  const { t } = useI18n();
  const [groups, setGroups] = useState<ToolGroup[]>([]);
  const [users, setUsers] = useState<Option[]>([]);
  const [apps, setApps] = useState<Option[]>([]);
  const [form, setForm] = useState<(ToolGroupData & { id?: string }) | null>(null);
  const [deleting, setDeleting] = useState<ToolGroup | null>(null);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([groupsApi.list(), usersApi.list(), appsApi.list()])
      .then(([allGroups, team, catalog]) => {
        if (!active) return;
        setGroups(allGroups.groups);
        setUsers(team.users.filter((user) => !isStaff(user.role) && !user.kosmyLinked).map((user) => ({ id: user.id, label: user.email })));
        setApps(catalog.apps.map((app) => ({ id: app.id, label: app.name })));
      })
      .catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function edit(group?: ToolGroup) {
    setFormError('');
    setForm({
      id: group?.id,
      name: group?.name ?? '',
      members: users.filter(({ id }) => group?.members.includes(id)).map(({ id }) => id),
      apps: apps.filter(({ id }) => group?.apps.includes(id)).map(({ id }) => id),
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    setSaving(true);
    setFormError('');
    try {
      const { id, ...data } = form;
      const { group } = await groupsApi.save(data, id);
      setGroups((current) => [...current.filter((item) => item.id !== group.id), group].sort((a, b) => a.name.localeCompare(b.name)));
      setForm(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('groups.saveError'));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!deleting) return;
    try {
      await groupsApi.remove(deleting.id);
      setGroups((current) => current.filter((item) => item.id !== deleting.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('groups.saveError'));
    } finally {
      setDeleting(null);
    }
  }

  if (loading) return <FullPageSpinner />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-sand-500 dark:text-sand-400">{t('groups.description')}</p>
        {!error && <button type="button" className="btn-primary" onClick={() => edit()}>{t('groups.add')}</button>}
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!error && groups.length === 0 && <p className="card p-6 text-sm">{t('groups.empty')}</p>}
      <ul className="space-y-3">
        {groups.map((group) => (
          <li key={group.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <h2 className="break-words font-semibold">{group.name}</h2>
              <p className="text-sm text-sand-500 dark:text-sand-400">
                {t('groups.counts', {
                  members: users.filter(({ id }) => group.members.includes(id)).length,
                  apps: apps.filter(({ id }) => group.apps.includes(id)).length,
                })}
              </p>
              <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
                {apps.filter(({ id }) => group.apps.includes(id)).map(({ id, label }) => (
                  <li key={id}><Link to={`/apps/${id}/edit`} className="text-ember-600 hover:underline">{label}</Link></li>
                ))}
              </ul>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => edit(group)}>{t('groups.edit')}</button>
              <button type="button" className="btn-danger" onClick={() => setDeleting(group)}>{t('edit.delete')}</button>
            </div>
          </li>
        ))}
      </ul>
      {form && (
        <Modal open title={t(form.id ? 'groups.edit' : 'groups.add')} onClose={() => !saving && setForm(null)}>
          <form onSubmit={save} className="space-y-4">
            <label className="block">
              <span className="label">{t('groups.name')}</span>
              <input className="input" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <Checklist label={t('groups.members')} options={users} value={form.members} onChange={(members) => setForm({ ...form, members })} />
            <Checklist label={t('groups.apps')} options={apps} value={form.apps} onChange={(selected) => setForm({ ...form, apps: selected })} />
            {formError && <p role="alert" className="text-sm text-red-600">{formError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => setForm(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving}>{t('edit.save')}</button>
            </div>
          </form>
        </Modal>
      )}
      <ConfirmDialog open={Boolean(deleting)} title={t('groups.deleteTitle')} message={t('groups.deleteMessage', { name: deleting?.name ?? '' })}
        confirmLabel={t('edit.delete')} onConfirm={remove} onCancel={() => setDeleting(null)} />
    </div>
  );
}
