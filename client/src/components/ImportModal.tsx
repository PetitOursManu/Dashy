import { useRef, useState, type FormEvent } from 'react';
import { Modal } from './Modal';
import { Spinner } from './Spinner';
import { UploadIcon } from './Icons';
import { appsApi } from '../api/apps';
import { ApiError } from '../api/client';
import { useI18n } from '../context/LanguageContext';
import type { HostedApp } from '../types';

interface ImportModalProps {
  open: boolean;
  mode: 'file' | 'link';
  canPreview: boolean;
  onClose: () => void;
  onImported: (app: HostedApp) => void;
}

const CONTENT_ACCEPT = '.html,.htm,.zip';
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';

export function ImportModal({ open, mode, canPreview, onClose, onImported }: ImportModalProps) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [content, setContent] = useState<File | null>(null);
  const [draft, setDraft] = useState<{ draftId: string; url: string } | null>(null);
  const [preview, setPreview] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const contentInput = useRef<HTMLInputElement>(null);

  const reset = () => {
    setName('');
    setDescription('');
    setCategory('');
    setExternalUrl('');
    setContent(null);
    setDraft(null);
    setPreview(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setError(null);
  };

  const close = () => {
    if (submitting) return;
    if (draft) void appsApi.discardDraft(draft.draftId).catch(() => {});
    reset();
    onClose();
  };

  const onPreviewSelected = (file: File | null) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreview(file);
    setPreviewUrl(file ? URL.createObjectURL(file) : null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'file' && !content) {
      setError(t('import.errChoose'));
      return;
    }
    setSubmitting(true);
    try {
      const meta = {
        name,
        description,
        category: category.trim() || undefined,
      };
      if (mode === 'file' && canPreview && !draft) {
        setDraft(await appsApi.prepareDraft(content!));
        return;
      }
      const { app } = mode === 'link'
        ? await appsApi.createLink({ ...meta, externalUrl })
        : await appsApi.import({ ...meta, ...(draft ? { draftId: draft.draftId } : { content: content! }), preview });
      reset();
      onImported(app);
    } catch (err) {
      if (draft && err instanceof ApiError && err.status === 404) setDraft(null);
      setError(err instanceof ApiError ? err.message : t(mode === 'link' ? 'link.error' : 'import.errFail'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} title={t(mode === 'link' ? 'link.add' : 'import.title')} onClose={close}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="app-name">
            {t('import.name')}
          </label>
          <input
            id="app-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('import.namePlaceholder')}
            maxLength={120}
            required
          />
        </div>

        <div>
          <label className="label" htmlFor="app-desc">
            {t('import.description')}{' '}
            <span className="font-normal text-sand-400">({t('common.optional')})</span>
          </label>
          <textarea
            id="app-desc"
            className="input min-h-[72px] resize-y"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('import.descPlaceholder')}
            maxLength={2000}
          />
        </div>

        <div>
          <label className="label" htmlFor="app-category">
            {t('import.category')}{' '}
            <span className="font-normal text-sand-400">({t('common.optional')})</span>
          </label>
          <input
            id="app-category"
            className="input"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder={t('import.categoryPlaceholder')}
            maxLength={40}
          />
        </div>

        {mode === 'link' ? (
          <div>
            <label className="label" htmlFor="app-external-url">{t('link.url')}</label>
            <input
              id="app-external-url"
              type="url"
              className="input"
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              placeholder="https://"
              maxLength={2048}
              required
            />
            <p className="mt-1 text-xs text-sand-500">{t('link.hint')}</p>
          </div>
        ) : (
          <>
            <div>
              <label className="label">{t('import.content')}</label>
              <button
                type="button"
              onClick={() => contentInput.current?.click()}
              disabled={submitting}
                className="flex w-full items-center gap-3 rounded-lg border border-dashed border-sand-300 px-4 py-4 text-left text-sm transition-colors hover:border-ember-400 hover:bg-ember-50/50 dark:border-sand-700 dark:hover:bg-sand-800/50"
              >
                <UploadIcon className="h-5 w-5 shrink-0 text-ember-500" />
                <span className="min-w-0">
                  {content ? (
                    <span className="font-medium">{content.name}</span>
                  ) : (
                    <>
                      <span className="font-medium">{t('import.chooseFile')}</span>
                      <span className="block text-sand-400">{t('import.chooseHint')}</span>
                  </>
              )}
            </span>
          </button>
          <input
            ref={contentInput}
            type="file"
            accept={CONTENT_ACCEPT}
            className="hidden"
              onChange={(e) => {
                if (draft) void appsApi.discardDraft(draft.draftId).catch(() => {});
                setDraft(null);
                setContent(e.target.files?.[0] ?? null);
              }}
          />
        </div>

        <div>
          <label className="label">
            {t('import.preview')}{' '}
            <span className="font-normal text-sand-400">({t('common.optional')})</span>
          </label>
          <div className="flex items-center gap-3">
            <div className="flex h-16 w-28 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-sand-200 bg-sand-100 dark:border-sand-700 dark:bg-sand-800">
              {previewUrl ? (
                <img src={previewUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="text-xs text-sand-400">{t('import.previewAuto')}</span>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <input
                type="file"
                accept={IMAGE_ACCEPT}
                onChange={(e) => onPreviewSelected(e.target.files?.[0] ?? null)}
                className="text-sm text-sand-500 file:mr-3 file:rounded-md file:border-0 file:bg-sand-200 file:px-3 file:py-1.5 file:text-sm file:font-medium hover:file:bg-sand-300 dark:file:bg-sand-700 dark:hover:file:bg-sand-600"
              />
              <span className="text-xs text-sand-400">{t('import.previewHint')}</span>
            </div>
          </div>
        </div>

        </>
        )}

        {draft && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sand-200 p-3 dark:border-sand-700">
            <p className="text-sm">{t('publish.ready')}</p>
            <a href={draft.url} target="_blank" rel="noopener noreferrer" className="btn-secondary">
              {t('publish.open')}
            </a>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={close} disabled={submitting}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting && <Spinner className="h-4 w-4" />}
            {mode === 'link' && t('link.add')}
            {mode === 'file' && t(draft ? 'publish.confirm' : canPreview ? 'publish.prepare' : 'import.submit')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
