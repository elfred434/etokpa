// Composants multi-aperçu des preuves (images / documents) avant et après téléversement sur les litiges.
import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import MIcon from '../shared/MIcon';
import { litigesApi, type ApiLitigeItem, type LitigeFilePayload } from '../../services/api/litiges';
import { tr, tx } from '../../i18n/tx';

export interface LightboxImage {
  id?: string | number;
  src: string;
  name: string;
  size?: number | null;
  caption?: string | null;
  timestamp?: string | null;
  onDownload?: () => void;
}

export interface LightboxGalleryState {
  images: LightboxImage[];
  index: number;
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

export function fmtProofSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

/**
 * Charge une seule fois les blobs authentifiés pour toutes les preuves image d’un dossier
 * afin d’alimenter à la fois la galerie multi-aperçu et les cartes dans la chronologie.
 */
export function useUploadedImageProofs(items: ApiLitigeItem[]) {
  const [blobMap, setBlobMap] = useState<Record<number, string>>({});
  const [loadingIds, setLoadingIds] = useState<Record<number, boolean>>({});
  const fetchedUrlsRef = useRef<Record<number, string>>({});

  const imageItemsKey = useMemo(
    () =>
      items
        .filter((it) => it.fichier && isImageProof(it.fichier))
        .map((it) => `${it.id}:${it.fichier?.nom ?? ''}`)
        .join('|'),
    [items],
  );

  useEffect(() => {
    const imgItems = items.filter((it) => it.fichier && isImageProof(it.fichier));
    if (imgItems.length === 0 || typeof litigesApi?.downloadItem !== 'function') {
      return;
    }

    let alive = true;
    const activeIds = new Set(imgItems.map((it) => it.id));

    for (const item of imgItems) {
      if (fetchedUrlsRef.current[item.id]) continue;
      setLoadingIds((prev) => ({ ...prev, [item.id]: true }));
      void Promise.resolve(litigesApi.downloadItem(item.id))
        .then((blob) => {
          if (!alive || !activeIds.has(item.id)) return;
          if (blob instanceof Blob && blob.size > 0 && typeof URL?.createObjectURL === 'function') {
            const url = URL.createObjectURL(blob);
            fetchedUrlsRef.current[item.id] = url;
            setBlobMap((prev) => ({ ...prev, [item.id]: url }));
          }
        })
        .catch(() => {
        })
        .finally(() => {
          if (alive) {
            setLoadingIds((prev) => ({ ...prev, [item.id]: false }));
          }
        });
    }

    return () => {
      alive = false;
    };
  }, [imageItemsKey]);

  useEffect(() => {
    return () => {
      Object.values(fetchedUrlsRef.current).forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {
        }
      });
      fetchedUrlsRef.current = {};
    };
  }, []);

  return { blobMap, loadingIds };
}

export function LocalFilesPreviewGrid({
  files,
  onRemove,
  onClearAll,
  onOpenGallery,
  compact = false,
}: {
  files: File[];
  onRemove: (index: number) => void;
  onClearAll?: () => void;
  onOpenGallery: (gallery: LightboxGalleryState) => void;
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

  const imageEntries = previews
    .map((p, idx) => ({ ...p, originalIdx: idx }))
    .filter((p): p is { file: File; url: string; originalIdx: number } => Boolean(p.url));

  const galleryImages: LightboxImage[] = imageEntries.map((entry) => ({
    id: `local-${entry.originalIdx}-${entry.file.name}`,
    src: entry.url,
    name: entry.file.name,
    size: entry.file.size,
  }));

  return (
    <div className="mt-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <MIcon name="photo_library" className="text-[14px] text-primary" />
          {files.length} {tr('preuve(s) prête(s) à être envoyée(s)', 'proof(s) ready to upload')}
          {imageEntries.length > 1 && (
            <span className="rounded-full bg-primary-tint px-2 py-0.5 text-[10px] font-bold text-primary-dark">
              {tr('Multi-aperçu', 'Multi-preview')} ({imageEntries.length})
            </span>
          )}
        </span>
        {onClearAll && files.length > 1 && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-error hover:underline cursor-pointer"
          >
            {tr('Tout retirer', 'Clear all')}
          </button>
        )}
      </div>

      <div
        className={clsx(
          'grid gap-2.5',
          compact ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5',
        )}
      >
        {previews.map(({ file, url }, idx) => {
          const isImg = Boolean(url);
          const isPdf = !isImg && isPdfProof({ nom: file.name, mime: file.type });
          const imgPos = imageEntries.findIndex((e) => e.originalIdx === idx);
          return (
            <div
              key={`${file.name}-${file.size}-${idx}`}
              className="group relative flex flex-col overflow-hidden rounded-xl border border-border-default bg-bg-card shadow-xs"
            >
              <button
                type="button"
                onClick={() => onRemove(idx)}
                aria-label={`${tx('Supprimer')} ${file.name}`}
                className="absolute right-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-border-default bg-bg-card text-error shadow-sm hover:bg-error-light cursor-pointer"
              >
                <MIcon name="close" className="text-[14px]" />
              </button>

              {isImg && url ? (
                <button
                  type="button"
                  onClick={() => onOpenGallery({ images: galleryImages, index: Math.max(0, imgPos) })}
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
                    {imageEntries.length > 1 ? `${imgPos + 1}/${imageEntries.length}` : tr('Aperçu', 'Preview')}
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
                <p className="text-[10px] text-text-tertiary">{fmtProofSize(file.size)}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Galerie multi-aperçu regroupant toutes les pièces jointes d’un dossier en haut de la fiche.
 */
export function UploadedProofsGallery({
  items,
  blobMap,
  loadingIds,
  downloadingItemId,
  onDownload,
  onOpenGallery,
}: {
  items: ApiLitigeItem[];
  blobMap: Record<number, string>;
  loadingIds: Record<number, boolean>;
  downloadingItemId: number | null;
  onDownload: (item: ApiLitigeItem) => void;
  onOpenGallery: (gallery: LightboxGalleryState) => void;
}) {
  const proofItems = useMemo(() => items.filter((it) => Boolean(it.fichier)), [items]);
  if (proofItems.length === 0) return null;

  const galleryImages: LightboxImage[] = proofItems
    .filter((it) => it.fichier && isImageProof(it.fichier) && blobMap[it.id])
    .map((it) => ({
      id: it.id,
      src: blobMap[it.id],
      name: it.fichier!.nom,
      size: it.fichier!.taille,
      caption: it.contenu,
      timestamp: it.created_at,
      onDownload: () => onDownload(it),
    }));

  return (
    <div className="flex flex-col gap-sm rounded-xl border border-border-default bg-bg-secondary p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-label font-bold text-text-main">
          <MIcon name="photo_library" className="text-[18px] text-primary-container" />
          {tr('Preuves visuelles & pièces jointes', 'Visual evidence & attachments')}
          <span className="rounded-full bg-primary-tint px-2 py-0.5 text-[11px] font-bold text-primary-dark">
            {proofItems.length}
          </span>
        </span>
        {galleryImages.length > 0 && (
          <button
            type="button"
            onClick={() => onOpenGallery({ images: galleryImages, index: 0 })}
            className="inline-flex items-center gap-1 rounded-lg border border-border-default bg-bg-card px-2.5 py-1 text-[11px] font-semibold text-primary hover:border-primary cursor-pointer"
          >
            <MIcon name="fullscreen" className="text-[14px]" />
            {galleryImages.length > 1
              ? tr(`Ouvrir les ${galleryImages.length} photos`, `View all ${galleryImages.length} photos`)
              : tr('Agrandir la preuve', 'Enlarge evidence')}
          </button>
        )}
      </div>

      <div
        className={clsx(
          'grid gap-2.5',
          proofItems.length === 1 ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-3',
        )}
      >
        {proofItems.map((it) => {
          const fichier = it.fichier as LitigeFilePayload;
          const isImg = isImageProof(fichier);
          const isPdf = !isImg && isPdfProof(fichier);
          const url = blobMap[it.id];
          const isLoading = Boolean(loadingIds[it.id]);
          const galleryIdx = galleryImages.findIndex((g) => g.id === it.id);

          return (
            <div
              key={it.id}
              className="group relative flex flex-col overflow-hidden rounded-xl border border-border-default bg-bg-card"
            >
              {isImg ? (
                url ? (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenGallery({
                        images: galleryImages,
                        index: Math.max(0, galleryIdx),
                      })
                    }
                    className={clsx(
                      'relative block w-full overflow-hidden bg-bg-secondary cursor-zoom-in',
                      proofItems.length === 1 ? 'h-48' : 'h-28',
                    )}
                    title={tr('Cliquer pour agrandir la preuve', 'Click to enlarge evidence')}
                  >
                    <img
                      src={url}
                      alt={fichier.nom}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2.5 py-2 text-white">
                      <span className="truncate text-[11px] font-medium">{fichier.nom}</span>
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-black/50 text-white">
                        <MIcon name="zoom_in" className="text-[15px]" />
                      </span>
                    </div>
                  </button>
                ) : (
                  <div
                    className={clsx(
                      'flex w-full items-center justify-center gap-1.5 bg-bg-secondary text-xs text-text-secondary',
                      proofItems.length === 1 ? 'h-40' : 'h-28',
                    )}
                  >
                    <MIcon
                      name={isLoading ? 'sync' : 'image'}
                      className={clsx('text-[18px] text-primary', isLoading && 'animate-spin')}
                    />
                    <span>{isLoading ? tr('Aperçu…', 'Loading…') : fichier.nom}</span>
                  </div>
                )
              ) : (
                <button
                  type="button"
                  disabled={downloadingItemId === it.id}
                  onClick={() => onDownload(it)}
                  className="flex h-28 w-full flex-col items-center justify-center gap-1.5 bg-bg-secondary px-3 text-center hover:bg-primary-tint cursor-pointer disabled:opacity-50"
                >
                  <MIcon
                    name={downloadingItemId === it.id ? 'sync' : isPdf ? 'picture_as_pdf' : 'attach_file'}
                    className={clsx(
                      'text-[28px]',
                      isPdf ? 'text-error' : 'text-primary',
                      downloadingItemId === it.id && 'animate-spin',
                    )}
                  />
                  <span className="max-w-full truncate text-[11px] font-semibold text-on-surface">
                    {fichier.nom}
                  </span>
                  {fichier.taille ? (
                    <span className="text-[10px] text-text-tertiary">{fmtProofSize(fichier.taille)}</span>
                  ) : null}
                </button>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-border-default px-2.5 py-1.5 text-[11px]">
                <span className="truncate text-text-secondary" title={it.contenu || fichier.nom}>
                  {it.contenu || fmtProofSize(fichier.taille) || fichier.nom}
                </span>
                <button
                  type="button"
                  disabled={downloadingItemId === it.id}
                  onClick={() => onDownload(it)}
                  aria-label={`${tr('Télécharger', 'Download')} ${fichier.nom}`}
                  className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary hover:underline cursor-pointer disabled:opacity-50"
                >
                  <MIcon name={downloadingItemId === it.id ? 'sync' : 'download'} className={clsx('text-[14px]', downloadingItemId === it.id && 'animate-spin')} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function UploadedProofCard({
  item,
  blobUrl,
  loadingPreview,
  allGalleryImages,
  downloading,
  onDownload,
  onOpenGallery,
}: {
  item: ApiLitigeItem;
  blobUrl?: string | null;
  loadingPreview?: boolean;
  allGalleryImages?: LightboxImage[];
  downloading: boolean;
  onDownload: (item: ApiLitigeItem) => void;
  onOpenGallery: (gallery: LightboxGalleryState) => void;
}) {
  const fichier = item.fichier as LitigeFilePayload | null | undefined;
  if (!fichier) return null;

  const isImg = isImageProof(fichier);
  const isPdf = !isImg && isPdfProof(fichier);

  const openThisImage = () => {
    if (!blobUrl) return;
    if (allGalleryImages && allGalleryImages.length > 0) {
      const idx = allGalleryImages.findIndex((g) => g.id === item.id);
      if (idx >= 0) {
        onOpenGallery({ images: allGalleryImages, index: idx });
        return;
      }
    }
    onOpenGallery({
      images: [
        {
          id: item.id,
          src: blobUrl,
          name: fichier.nom,
          size: fichier.taille,
          caption: item.contenu,
          onDownload: () => onDownload(item),
        },
      ],
      index: 0,
    });
  };

  return (
    <div className="mt-2.5 space-y-2">
      {isImg && (
        <div className="overflow-hidden rounded-xl border border-border-default bg-bg-card p-1.5">
          {blobUrl ? (
            <button
              type="button"
              onClick={openThisImage}
              className="group relative block w-full overflow-hidden rounded-lg bg-bg-secondary text-left cursor-zoom-in"
              title={tr('Cliquer pour agrandir la preuve', 'Click to enlarge evidence')}
            >
              <img
                src={blobUrl}
                alt={fichier.nom}
                className="max-h-52 w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
              />
              <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-2.5 py-1 text-[11px] font-semibold text-on-surface shadow-sm">
                <MIcon name="zoom_in" className="text-[14px] text-primary" />
                {tr('Agrandir', 'Enlarge')}
              </span>
            </button>
          ) : loadingPreview ? (
            <div className="flex h-24 items-center justify-center gap-2 rounded-lg bg-bg-secondary text-xs text-text-secondary">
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
          {fichier.taille ? <span className="text-text-tertiary">({fmtProofSize(fichier.taille)})</span> : null}
        </button>
      </div>
    </div>
  );
}

export function ProofLightboxModal({
  gallery,
  onChangeIndex,
  onClose,
}: {
  gallery: LightboxGalleryState | null;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const count = gallery?.images.length ?? 0;
  const activeIndex = gallery ? Math.min(Math.max(0, gallery.index), Math.max(0, count - 1)) : 0;
  const current = gallery?.images[activeIndex] ?? null;

  useEffect(() => {
    if (!gallery || count === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && count > 1) onChangeIndex((activeIndex + 1) % count);
      else if (e.key === 'ArrowLeft' && count > 1) onChangeIndex((activeIndex - 1 + count) % count);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [gallery, count, activeIndex, onChangeIndex, onClose]);

  if (!gallery || !current) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.name}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border-default bg-bg-card shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border-default px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate text-sm font-bold text-on-surface">{current.name}</p>
              {count > 1 && (
                <span className="shrink-0 rounded-full bg-primary-tint px-2 py-0.5 text-[11px] font-bold text-primary-dark">
                  {activeIndex + 1} / {count}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
              {current.size ? <span>{fmtProofSize(current.size)}</span> : null}
              {current.caption ? <span className="truncate italic">· {current.caption}</span> : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {current.onDownload && (
              <button
                type="button"
                onClick={current.onDownload}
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

        <div className="relative flex flex-1 items-center justify-center overflow-auto bg-bg-secondary p-4">
          {count > 1 && (
            <button
              type="button"
              onClick={() => onChangeIndex((activeIndex - 1 + count) % count)}
              aria-label={tr('Preuve précédente', 'Previous proof')}
              className="absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-border-default bg-bg-card text-on-surface shadow-md hover:border-primary hover:text-primary cursor-pointer"
            >
              <MIcon name="chevron_left" className="text-[22px]" />
            </button>
          )}

          <img
            src={current.src}
            alt={current.name}
            className="max-h-[64vh] w-auto max-w-full rounded-lg object-contain shadow-sm"
          />

          {count > 1 && (
            <button
              type="button"
              onClick={() => onChangeIndex((activeIndex + 1) % count)}
              aria-label={tr('Preuve suivante', 'Next proof')}
              className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-border-default bg-bg-card text-on-surface shadow-md hover:border-primary hover:text-primary cursor-pointer"
            >
              <MIcon name="chevron_right" className="text-[22px]" />
            </button>
          )}
        </div>

        {count > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto border-t border-border-default bg-bg-card px-4 py-2.5">
            {gallery.images.map((img, i) => (
              <button
                key={`${img.id ?? i}-${img.name}`}
                type="button"
                onClick={() => onChangeIndex(i)}
                aria-label={`${tr('Afficher', 'Show')} ${img.name}`}
                className={clsx(
                  'relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 transition cursor-pointer',
                  i === activeIndex
                    ? 'border-primary-container ring-2 ring-primary'
                    : 'border-border-default opacity-70 hover:opacity-100',
                )}
              >
                <img src={img.src} alt={img.name} className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
