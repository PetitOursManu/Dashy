import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { requestsApi } from '../api/requests';
import { useI18n } from '../context/LanguageContext';
import { useFormat } from '../hooks/useFormat';
import type { HostedApp, ProjectRequest, ProjectRequestStatus } from '../types';
import { InboxIcon } from './Icons';
import { TileDecor } from './TileDecor';
import { Modal } from './Modal';

const STATUS_STYLES: Record<ProjectRequestStatus, string> = {
  pending: 'bg-sand-200 text-sand-600 dark:bg-sand-800 dark:text-sand-300',
  resolved: 'bg-green-500/15 text-green-600 dark:text-green-400',
  dismissed: 'bg-red-500/10 text-red-500',
};

/** A user's history of project requests sent to the admins. */
export function MyRequests({ apps }: { apps: HostedApp[] }) {
  const { t } = useI18n();
  const { relativeTime } = useFormat();
  const [requests, setRequests] = useState<ProjectRequest[]>([]);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [kind, setKind] = useState<'idea' | 'access'>('idea');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    requestsApi
      .mine()
      .then((r) => setRequests(r.requests))
      .catch(() => setRequests([]));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener('dashy:requests-changed', load);
    window.addEventListener('focus', load);
    return () => {
      window.removeEventListener('dashy:requests-changed', load);
      window.removeEventListener('focus', load);
    };
  }, [load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = message.trim();
    if (!text) return;
    setSending(true);
    setError('');
    try {
      const { request } = await requestsApi.create('idea', text, kind === 'access' ? 'access' : 'tool');
      setRequests((current) => [request, ...current].slice(0, 50));
      setOpen(false);
      setMessage('');
      setKind('idea');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('groups.requestError'));
    } finally {
      setSending(false);
    }
  }

  const statusLabel = (s: ProjectRequestStatus) =>
    s === 'resolved'
      ? t('req.statusResolved')
      : s === 'dismissed'
        ? t('req.statusDismissed')
        : t('req.statusPending');

  return (
    <div className="card relative flex flex-col overflow-hidden p-5">
      <TileDecor variant="waves" />
      <div className="relative mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <InboxIcon className="h-5 w-5 text-ember-500" />
          {t('myreq.title')}
        </h3>
        <button type="button" className="btn-secondary" onClick={() => { setError(''); setOpen(true); }}>
          {t('groups.request')}
        </button>
      </div>
      {requests.length === 0 ? (
        <p className="py-6 text-center text-sm text-sand-400">{t('myreq.empty')}</p>
      ) : (
        <ul className="relative space-y-2">
          {requests.map((r) => {
            const tool = r.status === 'resolved' && apps.find((app) => app.id === r.toolId);
            return (
            <li key={r.id} className="rounded-xl border border-sand-200 px-3 py-2 dark:border-sand-700">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-medium text-ember-600 dark:text-ember-300">
                  {t(r.purpose === 'access' ? 'tools.requestAccess' : r.purpose === 'tool' ? 'tools.requestNew' : r.kind === 'file' ? 'req.kindFile' : 'req.kindIdea')}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS_STYLES[r.status]}`}
                >
                  {statusLabel(r.status)}
                </span>
              </div>
              <p className="mt-1 text-sm">{r.message}</p>
              {tool && <a href={tool.url} target="_blank" rel="noopener noreferrer" className="mt-1 block text-sm text-ember-600 hover:underline">{tool.name}</a>}
              <p className="mt-1 text-[11px] text-sand-400">{relativeTime(r.createdAt)}</p>
            </li>
            );
          })}
        </ul>
      )}
      <Modal open={open} title={t('groups.request')} onClose={() => !sending && setOpen(false)}>
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="label">{t('tools.requestType')}</span>
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value === 'access' ? 'access' : 'idea')}>
              <option value="idea">{t('tools.requestNew')}</option>
              <option value="access">{t('tools.requestAccess')}</option>
            </select>
          </label>
          <label className="block">
            <span className="label">{t('groups.requestPrompt')}</span>
            <textarea className="input min-h-28" maxLength={2000} required value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" disabled={sending} onClick={() => setOpen(false)}>{t('common.cancel')}</button>
            <button type="submit" className="btn-primary" disabled={sending || !message.trim()}>{t('groups.send')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
