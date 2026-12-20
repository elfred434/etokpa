// Composants d’aperçu des preuves (images / documents) avant et après téléversement sur les litiges.
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import MIcon from '../shared/MIcon';
import { litigesApi, type ApiLitigeItem, type LitigeFilePayload } from '../../services/api/litiges';
import { tr, tx } from '../../i18n/tx';

export interface LightboxImage {
  src: string;
  name: string;
  size?: number | null;
  onDownload?: () => void;
}

export function isImageProof(fichier?: { nom?: string | null; mime?: string | null } | null): boolean {
  if (!fichier) return false;
  const mime = (fichier.mime ?? '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(fichier.nom ?? '');
}

export function isPdfProof(fichier?: { nom?: string | null; mime?: string | null } | null): boolean {
  if (!fichier) return false;
  const mime = (fichier.mime ?? '').toLowerCase();
  if (mime === 'application/pdf') return true;
  return /\.pdf$/i.test(fichier.nom ?? '');
}

function fmtSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function LocalFilesPreviewGrid({
  files,
  onRemove,
  onZoom,
  compact = false,
}: {
  files: File[];
  onRemove: (index: number) => void;
  onZoom: (img: LightboxImage) => void;
  compact?: boolean;
}) {
  const [previews, setPreviews] = useState<Array<{ file: File; url: string | null }>>([]);

  useEffect(() => {
    if (files.length === 0) {
      setPreviews([]);
      return;
    }
    const created: string[] = [];
    const next = files.map((file) => {
      if (isImageProof({ nom: file.name, mime: file.type }) && typeof URL?.createObjectURL === 'function') {
        const url = URL.createObjectURL(file);
        created.push(url);
        return { file, url };
      }
      return { file, url: null };
    });
    setPreviews(next);
    return () => {
      created.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {
        }
      });
    };
  }, [files]);

  if (files.length === 0) return null;

  return (
    <div
      className={clsx(
        'mt-2.5 grid gap-2.5',
        compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5',
      )}
    >
      {previews.map(({ file, url }, idx) => {
        const isImg = Boolean(url);
        const isPdf = !isImg && isPdfProof({ nom: file.name, mime: file.type });
        return (
          <div
            key={`${file.name}-${file.size}-${idx}`}
            className="group relative flex flex-col overflow-hidden rounded-xl border border-border-default bg-bg-card shadow-xs"
          >
            <button
              type="button"
              onClick={() => onRemove(idx)}
              aria-label={`${tx('Supprimer')} ${file.name}`}
              className="absolute right-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-bg-card text-error shadow-sm border border-border-default hover:bg-error-light cursor-pointer"
            >
              <MIcon name="close" className="text-[14px]" />
            </button>

            {isImg && url ? (
              <button
                type="button"
                onClick={() => onZoom({ src: url, name: file.name, size: file.size })}
                title={tr('Agrandir l’aperçu', 'Zoom preview')}
                className="relative block h-24 w-full overflow-hidden bg-bg-secondary cursor-zoom-in"
              >
                <img
                  src={url}
                  alt={file.name}
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
                <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-0.5 rounded-full bg-bg-card px-1.5 py-0.5 text-[10px] font-semibold text-on-surface shadow-xs">
                  <MIcon name="zoom_in" className="text-[12px] text-primary" />
                  {tr('Aperçu', 'Preview')}
                </span>
              </button>
            ) : (
              <div className="flex h-24 w-full flex-col items-center justify-center gap-1 bg-bg-secondary px-2 text-center">
                <MIcon
                  name={isPdf ? 'picture_as_pdf' : 'attach_file'}
                  className={clsx('text-[28px]', isPdf ? 'text-error' : 'text-primary')}
                />
                <span className="text-[10px] font-bold uppercase text-text-secondary">
                  {isPdf ? 'PDF' : tr('Fichier', 'File')}
                </span>
              </div>
            )}

            <div className="p-2">
              <p className="truncate text-[11px] font-semibold text-on-surface" title={file.name}>
                {file.name}
              </p>
              <p className="text-[10px] text-text-tertiary">{fmtSize(file.size)}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function UploadedProofCard({
  item,
  downloading,
  onDownload,
  onZoom,
}: {
  item: ApiLitigeItem;
  downloading: boolean;
  onDownload: (item: ApiLitigeItem) => void;
  onZoom: (img: LightboxImage) => void;
}) {
  const fichier = item.fichier as LitigeFilePayload | null | undefined;
  const isImg = isImageProof(fichier);
  const isPdf = !isImg && isPdfProof(fichier);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    if (!fichier || !isImg || typeof litigesApi?.downloadItem !== 'function') {
      setBlobUrl(null);
      return;
    }
    let alive = true;
    let objectUrl: string | null = null;
    setPreviewLoading(true);

    void Promise.resolve(litigesApi.downloadItem(item.id))
      .then((blob) => {
        if (!alive) return;
        if (blob instanceof Blob && blob.size > 0 && typeof URL?.createObjectURL === 'function') {
          objectUrl = URL.createObjectURL(blob);
          setBlobUrl(objectUrl);
        }
      })
      .catch(() => {
        if (alive) setBlobUrl(null);
      })
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });

    return () => {
      alive = false;
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
        }
      }
    };
  }, [item.id, isImg, fichier?.nom]);

  if (!fichier) return null;

  return (
    <div className="mt-2.5 space-y-2">
      {isImg && (
        <div className="overflow-hidden rounded-xl border border-border-default bg-bg-card p-2">
          {blobUrl ? (
            <button
              type="button"
              onClick={() =>
                onZoom({
                  src: blobUrl,
                  name: fichier.nom,
                  size: fichier.taille,
                  onDownload: () => onDownload(item),
                })
              }
              className="group relative block w-full overflow-hidden rounded-lg bg-bg-secondary text-left cursor-zoom-in"
              title={tr('Cliquer pour agrandir la preuve', 'Click to enlarge evidence')}
            >
              <img
                src={blobUrl}
                alt={fichier.nom}
                className="max-h-60 w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
              />
              <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-2.5 py-1 text-[11px] font-semibold text-on-surface shadow-sm">
                <MIcon name="zoom_in" className="text-[14px] text-primary" />
                {tr('Agrandir', 'Enlarge')}
              </span>
            </button>
          ) : previewLoading ? (
            <div className="flex h-28 items-center justify-center gap-2 rounded-lg bg-bg-secondary text-xs text-text-secondary">
              <MIcon name="sync" className="animate-spin text-[16px] text-primary" />
              <span>{tr('Chargement de l’aperçu…', 'Loading preview…')}</span>
            </div>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={downloading}
          onClick={() => onDownload(item)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-default bg-bg-card px-3 py-1.5 text-xs font-semibold text-primary hover:border-primary cursor-pointer disabled:opacity-50"
        >
          <MIcon
            name={downloading ? 'sync' : isPdf ? 'picture_as_pdf' : isImg ? 'download' : 'attach_file'}
            className={clsx('text-[15px]', downloading && 'animate-spin')}
          />
          <span>{fichier.nom}</span>
          {fichier.taille ? <span className="text-text-tertiary">({fmtSize(fichier.taille)})</span> : null}
        </button>
      </div>
    </div>
  );
}

export function ProofLightboxModal({
  image,
  onClose,
}: {
  image: LightboxImage | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [image, onClose]);

  if (!image) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={image.name}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border-default bg-bg-card shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border-default px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-on-surface">{image.name}</p>
            {image.size ? <p className="text-xs text-text-secondary">{fmtSize(image.size)}</p> : null}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {image.onDownload && (
              <button
                type="button"
                onClick={image.onDownload}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border-default bg-bg-secondary px-3 py-1.5 text-xs font-semibold text-primary hover:border-primary cursor-pointer"
              >
                <MIcon name="download" className="text-[15px]" />
                {tr('Télécharger', 'Download')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Fermer l’aperçu', 'Close preview')}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-default bg-bg-secondary text-on-surface hover:bg-bg-app cursor-pointer"
            >
              <MIcon name="close" className="text-[18px]" />
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-bg-secondary p-4">
          <img
            src={image.src}
            alt={image.name}
            className="max-h-[72vh] w-auto max-w-full rounded-lg object-contain shadow-sm"
          />
        </div>
      </div>
    </div>
  );
}
