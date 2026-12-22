// Section complète des avis clients sur un produit : résumé, formulaire (création/modification/suppression), photos (max 5), verrouillage 5 min et liste paginée sans doublon.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import MIcon from '../shared/MIcon';
import EmptyState from '../shared/EmptyState';
import ApiErrorState from '../shared/ApiErrorState';
import Pagination from '../shared/Pagination';
import { adminDialogs } from '../shared/AdminActionDialogs';
import {
  MAX_REVIEW_IMAGES,
  REVIEW_EDIT_WINDOW_MS,
  reviewsApi,
  type ApiProductReview,
  type ProductReviewPayload,
} from '../../services/api/reviews';
import { currentRole, currentUserId, currentUserName, hasSession, isAdminRole } from '../../routes/authGuard';
import { alertApiError, apiErrorStatus, extractApiError, formatApiError } from '../../utils/apiError';
import { absImageUrl } from '../../utils/imageUrl';
import { tr, tx } from '../../i18n/tx';

interface ProductReviewsSectionProps {
  productId: string | number;
  avisCount?: number;
  noteMoyenne?: number | null;
  refreshTick?: number;
  onSummaryUpdated?: () => void;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function readStoredMyReviewId(productId: string | number): number | null {
  try {
    const uid = currentUserId();
    if (!uid) return null;
    const raw = localStorage.getItem(`tokpa_user_reviews_${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, number>;
    const id = Number(parsed[String(productId)]);
    return Number.isFinite(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function writeStoredMyReviewId(productId: string | number, reviewId: number | null): void {
  try {
    const uid = currentUserId();
    if (!uid) return;
    const key = `tokpa_user_reviews_${uid}`;
    const raw = localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    if (reviewId === null) {
      delete parsed[String(productId)];
    } else {
      parsed[String(productId)] = reviewId;
    }
    localStorage.setItem(key, JSON.stringify(parsed));
  } catch {
    // ignore storage quota errors
  }
}

function reviewEditDeadlineMs(review: ApiProductReview): number | null {
  if (review.edit_deadline) {
    const parsed = Date.parse(review.edit_deadline);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof review.can_edit === 'boolean' && review.created_at) {
    const created = Date.parse(review.created_at);
    if (Number.isFinite(created)) return created + REVIEW_EDIT_WINDOW_MS;
  }
  return null;
}

export function isReviewEditable(review: ApiProductReview, nowMs = Date.now()): boolean {
  if (review.can_edit === false) return false;
  const deadline = reviewEditDeadlineMs(review);
  if (deadline !== null) return nowMs < deadline;
  if (typeof review.can_edit === 'boolean') return review.can_edit;
  return true;
}

function formatEditRemaining(review: ApiProductReview, nowMs: number): string | null {
  const deadline = reviewEditDeadlineMs(review);
  if (deadline === null) return null;
  const diff = deadline - nowMs;
  if (diff <= 0) return null;
  const mins = Math.ceil(diff / 60_000);
  return tr(`Modifiable encore ${mins} min`, `Editable for ${mins}m`);
}

function normalizeReviewImages(images?: string[] | null): string[] {
  if (!Array.isArray(images)) return [];
  return images
    .map((u) => absImageUrl(u))
    .filter((u): u is string => Boolean(u));
}

export function StarRatingDisplay({ value, size = 16 }: { value: number; size?: number }) {
  const rounded = Math.round(value * 2) / 2;
  return (
    <span className="inline-flex items-center gap-0.5 text-[#F59E0B]" aria-label={`${value.toFixed(1)} / 5`}>
      {[1, 2, 3, 4, 5].map((star) => {
        const iconName = rounded >= star ? 'star' : rounded >= star - 0.5 ? 'star_half' : 'star_border';
        return (
          <MIcon
            key={star}
            name={iconName}
            style={{
              fontSize: size,
              fontVariationSettings: iconName !== 'star_border' ? "'FILL' 1" : undefined,
            }}
          />
        );
      })}
    </span>
  );
}

export default function ProductReviewsSection({
  productId,
  avisCount,
  noteMoyenne,
  refreshTick = 0,
  onSummaryUpdated,
}: ProductReviewsSectionProps) {
  const [reviews, setReviews] = useState<ApiProductReview[]>([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [totalReviews, setTotalReviews] = useState<number>(avisCount ?? 0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [myReviewId, setMyReviewId] = useState<number | null>(() => readStoredMyReviewId(productId));
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<number>(5);
  const [commentaire, setCommentaire] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [clearExistingImages, setClearExistingImages] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loggedIn = hasSession();
  const role = currentRole();
  const userName = (currentUserName() ?? '').trim().toLowerCase();
  const canReview = loggedIn && (role === 'client' || isAdminRole(role));

  const previewUrls = useMemo(
    () => selectedFiles.map((file) => URL.createObjectURL(file)),
    [selectedFiles],
  );

  useEffect(() => {
    return () => {
      for (const url of previewUrls) URL.revokeObjectURL(url);
    };
  }, [previewUrls]);

  useEffect(() => {
    setPage(1);
    setMyReviewId(readStoredMyReviewId(productId));
    setEditing(false);
    setNote(5);
    setCommentaire('');
    setSelectedFiles([]);
    setClearExistingImages(false);
  }, [productId]);

  const loadReviews = useCallback(async (targetPage: number, background = false) => {
    if (typeof reviewsApi?.list !== 'function') {
      setLoading(false);
      return;
    }
    if (!background) setLoading(true);
    setError(null);
    try {
      const res = await reviewsApi.list(productId, targetPage);
      const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? (res as unknown as ApiProductReview[]) : [];
      setReviews(list);
      setLastPage(Math.max(1, Number(res?.meta?.last_page ?? 1) || 1));
      setTotalReviews(Number(res?.meta?.total ?? avisCount ?? list.length) || 0);
      setNowMs(Date.now());
    } catch (err) {
      if (!background) {
        setError(alertApiError(err, 'product-reviews'));
      }
    } finally {
      setLoading(false);
    }
  }, [productId, avisCount]);

  useEffect(() => {
    void loadReviews(page, refreshTick > 0);
  }, [loadReviews, page, refreshTick]);

  const ownReview = useMemo(() => {
    if (!loggedIn) return null;
    if (myReviewId) {
      const byId = reviews.find((r) => r.id === myReviewId);
      if (byId) return byId;
    }
    if (userName) {
      return reviews.find((r) => (r.auteur ?? '').trim().toLowerCase() === userName) ?? null;
    }
    return null;
  }, [loggedIn, myReviewId, reviews, userName]);

  const otherReviews = useMemo(
    () => (ownReview ? reviews.filter((r) => r.id !== ownReview.id) : reviews),
    [ownReview, reviews],
  );

  const canEditOwnReview = ownReview ? isReviewEditable(ownReview, nowMs) : false;
  const editRemainingLabel = ownReview ? formatEditRemaining(ownReview, nowMs) : null;

  useEffect(() => {
    if (!ownReview || !canEditOwnReview) return;
    if (reviewEditDeadlineMs(ownReview) === null) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [ownReview, canEditOwnReview]);

  const effectiveCount = Math.max(avisCount ?? 0, totalReviews);
  const effectiveAverage = useMemo(() => {
    if (noteMoyenne != null && Number.isFinite(Number(noteMoyenne))) {
      return Number(noteMoyenne);
    }
    if (reviews.length > 0) {
      return reviews.reduce((sum, r) => sum + Number(r.note || 0), 0) / reviews.length;
    }
    return 0;
  }, [noteMoyenne, reviews]);

  const handleFilesSelected = (filesList: FileList | null) => {
    if (!filesList || filesList.length === 0) return;
    const incoming = Array.from(filesList);
    const valid: File[] = [];
    for (const file of incoming) {
      if (!file.type.startsWith('image/')) {
        toast.error(tr(`${file.name} n'est pas une image valide.`, `${file.name} is not a valid image.`));
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        toast.error(tr(`${file.name} dépasse la taille maximale de 5 Mo.`, `${file.name} exceeds the 5 MB limit.`));
        continue;
      }
      valid.push(file);
    }
    setSelectedFiles((prev) => {
      const merged = [...prev, ...valid];
      if (merged.length > MAX_REVIEW_IMAGES) {
        toast.error(
          tr(
            `Maximum ${MAX_REVIEW_IMAGES} images autorisées par avis.`,
            `Maximum ${MAX_REVIEW_IMAGES} images allowed per review.`,
          ),
        );
      }
      return merged.slice(0, MAX_REVIEW_IMAGES);
    });
    setClearExistingImages(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeSelectedFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const startEditing = (review: ApiProductReview) => {
    if (!isReviewEditable(review, Date.now())) {
      toast.error(
        tr(
          'La période de modification de cet avis est expirée (5 minutes).',
          'The edit window for this review has expired (5 minutes).',
        ),
      );
      return;
    }
    setNote(review.note);
    setCommentaire(review.commentaire ?? '');
    setSelectedFiles([]);
    setClearExistingImages(false);
    setEditing(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canReview || submitting) return;
    if (note < 1 || note > 5) {
      toast.error(tr('Veuillez choisir une note entre 1 et 5 étoiles.', 'Please choose a rating between 1 and 5 stars.'));
      return;
    }
    if (editing && ownReview && !isReviewEditable(ownReview, Date.now())) {
      toast.error(
        tr(
          'La période de modification de cet avis est expirée (5 minutes).',
          'The edit window for this review has expired (5 minutes).',
        ),
      );
      setEditing(false);
      return;
    }
    setSubmitting(true);
    try {
      const trimmedComment = commentaire.trim();
      if (editing && ownReview) {
        const updatePayload: Partial<ProductReviewPayload> = {
          note,
          commentaire: trimmedComment || null,
        };
        if (selectedFiles.length > 0) {
          updatePayload.images = selectedFiles;
        } else if (clearExistingImages) {
          updatePayload.replaceImages = true;
        }
        const res = await reviewsApi.update(productId, ownReview.id, updatePayload);
        const updated = (res?.data ?? res) as ApiProductReview;
        setReviews((prev) => prev.map((r) => (r.id === ownReview.id ? { ...r, ...updated } : r)));
        setEditing(false);
        setSelectedFiles([]);
        setClearExistingImages(false);
        toast.success(tr('Votre avis a été mis à jour.', 'Your review has been updated.'));
      } else {
        const createPayload: ProductReviewPayload = {
          note,
          commentaire: trimmedComment || null,
        };
        if (selectedFiles.length > 0) {
          createPayload.images = selectedFiles;
        }
        const res = await reviewsApi.create(productId, createPayload);
        const created = (res?.data ?? res) as ApiProductReview;
        if (created?.id) {
          setMyReviewId(created.id);
          writeStoredMyReviewId(productId, created.id);
        }
        setCommentaire('');
        setNote(5);
        setSelectedFiles([]);
        setPage(1);
        await loadReviews(1, true);
        toast.success(tr('Merci ! Votre avis a été publié.', 'Thank you! Your review has been published.'));
      }
      onSummaryUpdated?.();
    } catch (err) {
      const status = apiErrorStatus(err);
      if (status === 409) {
        toast.error(tr('Vous avez déjà laissé un avis sur ce produit. Modifiez votre avis existant.', 'You already reviewed this product. Edit your existing review instead.'));
        await loadReviews(page, true);
      } else if (status === 403) {
        toast.error(
          formatApiError(extractApiError(err)) ||
            tr(
              'La période de modification de cet avis est expirée (5 minutes).',
              'The edit window for this review has expired (5 minutes).',
            ),
        );
        setEditing(false);
        await loadReviews(page, true);
      } else {
        toast.error(formatApiError(extractApiError(err)));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (review: ApiProductReview) => {
    if (deleting) return;
    const confirmed = await adminDialogs.confirm(
      tr('Supprimer définitivement votre avis sur ce produit ?', 'Permanently delete your review for this product?'),
      { title: tr('Supprimer mon avis', 'Delete my review'), confirmLabel: tr('Supprimer', 'Delete'), danger: true },
    );
    if (!confirmed) return;
    setDeleting(true);
    try {
      await reviewsApi.remove(productId, review.id);
      if (myReviewId === review.id) {
        setMyReviewId(null);
        writeStoredMyReviewId(productId, null);
      }
      setEditing(false);
      setNote(5);
      setCommentaire('');
      setSelectedFiles([]);
      setClearExistingImages(false);
      await loadReviews(page, true);
      onSummaryUpdated?.();
      toast.success(tr('Avis supprimé.', 'Review deleted.'));
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setDeleting(false);
    }
  };

  const formatDate = (iso?: string) =>
    iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

  const renderReviewImages = (reviewImages: string[]) => {
    if (reviewImages.length === 0) return null;
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        {reviewImages.map((src, idx) => (
          <button
            key={`${src}-${idx}`}
            type="button"
            onClick={() => setLightbox({ images: reviewImages, index: idx })}
            className="group relative h-16 w-16 overflow-hidden rounded-lg border border-line bg-bg-secondary cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary"
            aria-label={tr(`Voir la photo ${idx + 1} sur ${reviewImages.length}`, `View photo ${idx + 1} of ${reviewImages.length}`)}
          >
            <img
              src={src}
              alt={tr(`Photo avis ${idx + 1}`, `Review photo ${idx + 1}`)}
              className="h-full w-full object-cover transition-transform group-hover:scale-105"
            />
          </button>
        ))}
      </div>
    );
  };

  const existingEditImages = editing && ownReview ? normalizeReviewImages(ownReview.images) : [];

  return (
    <div className="flex flex-col gap-6 p-4 md:p-8">
      {/* Résumé des notes */}
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-bg-secondary p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl bg-amber-light text-amber-text">
            <span className="text-2xl font-bold leading-none">
              {effectiveCount > 0 ? effectiveAverage.toFixed(1) : '—'}
            </span>
            <span className="mt-1 text-[10px] font-semibold uppercase">/ 5</span>
          </div>
          <div>
            <StarRatingDisplay value={effectiveCount > 0 ? effectiveAverage : 0} size={20} />
            <p className="mt-1 text-sm font-semibold text-ink">
              {effectiveCount > 0
                ? tr(`${effectiveCount} avis client(s)`, `${effectiveCount} customer review(s)`)
                : tr('Aucun avis pour le moment', 'No reviews yet')}
            </p>
            <p className="text-xs text-ink-2">
              {tr('Les avis vérifiés aident les acheteurs du marché Dantokpa.', 'Customer feedback helps shoppers choose quality products.')}
            </p>
          </div>
        </div>
      </div>

      {/* Formulaire client ou carte unique « Votre avis » */}
      {!loggedIn ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg-secondary px-4 py-3 text-sm">
          <span className="text-ink-2">
            {tr('Connectez-vous avec votre compte client pour partager votre avis.', 'Sign in with your customer account to share a review.')}
          </span>
          <Link
            to="/connexion"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary-hover"
          >
            <MIcon name="login" className="text-[16px]" />
            {tx('Se connecter')}
          </Link>
        </div>
      ) : !canReview ? (
        <div className="rounded-xl border border-line bg-bg-secondary px-4 py-3 text-xs text-ink-2">
          {tr('Seuls les comptes clients ou administrateurs peuvent publier un avis produit.', 'Only customer or admin accounts can post product reviews.')}
        </div>
      ) : ownReview && !editing ? (
        <article className="rounded-xl border border-primary bg-primary-lighter p-4" data-testid="own-review-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-primary">
                {tr('Votre avis', 'Your review')}
              </span>
              {ownReview.auteur && (
                <span className="text-xs font-semibold text-ink">· {ownReview.auteur}</span>
              )}
              <StarRatingDisplay value={ownReview.note} size={16} />
              {ownReview.created_at && (
                <span className="text-xs text-ink-3">· {formatDate(ownReview.created_at)}</span>
              )}
              {ownReview.updated_at && ownReview.created_at && ownReview.updated_at !== ownReview.created_at && (
                <span className="text-xs text-ink-3">({tr('modifié', 'edited')})</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canEditOwnReview ? (
                <button
                  type="button"
                  onClick={() => startEditing(ownReview)}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg-card px-3 py-1.5 text-xs font-semibold text-ink hover:border-primary hover:text-primary cursor-pointer"
                >
                  <MIcon name="edit" className="text-[14px]" />
                  {tr('Modifier', 'Edit')}
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg-secondary px-2.5 py-1 text-[11px] font-medium text-ink-3">
                  <MIcon name="lock_clock" className="text-[14px]" />
                  {tr('Modification expirée (5 min)', 'Edit window expired (5 min)')}
                </span>
              )}
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDelete(ownReview)}
                className="inline-flex items-center gap-1 rounded-lg border border-error bg-error-light px-3 py-1.5 text-xs font-semibold text-error hover:brightness-95 disabled:opacity-50 cursor-pointer"
              >
                <MIcon name="delete" className="text-[14px]" />
                {tr('Supprimer', 'Delete')}
              </button>
            </div>
          </div>
          {canEditOwnReview && editRemainingLabel && (
            <p className="mt-1.5 text-[11px] font-medium text-primary">
              {editRemainingLabel}
            </p>
          )}
          {ownReview.commentaire && (
            <p className="mt-2 whitespace-pre-line text-sm text-ink">{ownReview.commentaire}</p>
          )}
          {renderReviewImages(normalizeReviewImages(ownReview.images))}
        </article>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-line bg-bg-secondary p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-ink">
              {editing ? tr('Modifier votre avis', 'Edit your review') : tr('Laisser un avis', 'Write a review')}
            </h4>
            <div className="flex items-center gap-1" role="radiogroup" aria-label={tr('Note sur 5', 'Rating out of 5')}>
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-label={tr(`Note ${s} sur 5`, `Rate ${s} out of 5`)}
                  aria-pressed={note === s}
                  onClick={() => setNote(s)}
                  className="p-0.5 text-[#F59E0B] transition-transform hover:scale-110 cursor-pointer"
                >
                  <MIcon
                    name={s <= note ? 'star' : 'star_border'}
                    style={{
                      fontSize: 24,
                      fontVariationSettings: s <= note ? "'FILL' 1" : undefined,
                    }}
                  />
                </button>
              ))}
              <span className="ml-2 text-xs font-bold text-ink-2">{note}/5</span>
            </div>
          </div>

          <textarea
            value={commentaire}
            onChange={(e) => setCommentaire(e.target.value)}
            maxLength={2000}
            rows={3}
            placeholder={tr('Partagez votre expérience (qualité, fraîcheur, conformité)…', 'Share your experience (quality, freshness, accuracy)…')}
            className="w-full rounded-lg border border-line bg-bg-card p-3 text-sm text-ink placeholder:text-ink-3 focus:border-primary focus:outline-none"
          />

          {/* Photos de l'avis (jusqu'à 5 images) */}
          <div className="space-y-2 rounded-lg border border-dashed border-line bg-bg-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-ink-2">
                <MIcon name="add_photo_alternate" className="text-[18px] text-primary" />
                <span>
                  {tr(
                    `Ajouter des photos (max ${MAX_REVIEW_IMAGES}, 5 Mo/image)`,
                    `Add photos (max ${MAX_REVIEW_IMAGES}, 5 MB/image)`,
                  )}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-ink-3">
                  {selectedFiles.length}/{MAX_REVIEW_IMAGES}
                </span>
                <label className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg-secondary px-3 py-1.5 text-xs font-semibold text-ink hover:border-primary hover:text-primary cursor-pointer">
                  <MIcon name="upload" className="text-[14px]" />
                  {tr('Choisir des images', 'Choose images')}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    aria-label={tr('Images de l’avis (max 5)', 'Review images (max 5)')}
                    className="sr-only"
                    onChange={(e) => handleFilesSelected(e.target.files)}
                  />
                </label>
              </div>
            </div>

            {existingEditImages.length > 0 && selectedFiles.length === 0 && !clearExistingImages && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap gap-2">
                  {existingEditImages.map((src, idx) => (
                    <img
                      key={`${src}-${idx}`}
                      src={src}
                      alt={tr(`Photo actuelle ${idx + 1}`, `Current photo ${idx + 1}`)}
                      className="h-12 w-12 rounded-md border border-line object-cover"
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setClearExistingImages(true)}
                  className="text-xs font-semibold text-error hover:underline cursor-pointer"
                >
                  {tr('Retirer les photos actuelles', 'Remove current photos')}
                </button>
              </div>
            )}

            {clearExistingImages && selectedFiles.length === 0 && (
              <div className="flex items-center justify-between text-xs text-ink-3">
                <span>{tr('Les photos actuelles seront supprimées lors de l’enregistrement.', 'Current photos will be removed when saved.')}</span>
                <button
                  type="button"
                  onClick={() => setClearExistingImages(false)}
                  className="font-semibold text-primary hover:underline cursor-pointer"
                >
                  {tr('Conserver', 'Keep')}
                </button>
              </div>
            )}

            {previewUrls.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {previewUrls.map((url, idx) => (
                  <div key={`${url}-${idx}`} className="relative h-14 w-14">
                    <img
                      src={url}
                      alt={selectedFiles[idx]?.name ?? `Photo ${idx + 1}`}
                      className="h-full w-full rounded-md border border-line object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removeSelectedFile(idx)}
                      aria-label={tr(`Retirer l’image ${idx + 1}`, `Remove image ${idx + 1}`)}
                      className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-error text-[11px] font-bold text-white shadow cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-ink-3">
              {commentaire.length}/2000 · {tr('Modifiable pendant 5 min après publication', 'Editable for 5 min after posting')}
            </span>
            <div className="flex items-center gap-2">
              {editing && (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setSelectedFiles([]);
                    setClearExistingImages(false);
                  }}
                  className="rounded-lg border border-line bg-bg-card px-4 py-2 text-xs font-semibold text-ink-2 hover:bg-surface cursor-pointer"
                >
                  {tx('Annuler')}
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
              >
                <MIcon name={submitting ? 'sync' : 'send'} className={clsx('text-[16px]', submitting && 'animate-spin')} />
                {editing
                  ? submitting
                    ? tr('Enregistrement…', 'Saving…')
                    : tr('Enregistrer', 'Save')
                  : submitting
                    ? tr('Publication…', 'Publishing…')
                    : tr('Publier mon avis', 'Publish review')}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Liste des autres avis (sans doublonner l'avis de l'utilisateur connecté) */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl bg-bg-secondary" />
          ))}
        </div>
      ) : error ? (
        <ApiErrorState
          title={tr('Impossible de charger les avis', 'Unable to load reviews')}
          message={error}
          onRetry={() => void loadReviews(page)}
        />
      ) : otherReviews.length === 0 && !ownReview ? (
        <EmptyState
          icon={<MIcon name="rate_review" className="text-4xl text-primary" />}
          title={tr('Aucun avis publié', 'No reviews yet')}
          description={tr('Soyez le premier client à donner votre avis sur ce produit.', 'Be the first customer to review this product.')}
        />
      ) : otherReviews.length > 0 ? (
        <div className="space-y-3">
          {otherReviews.map((review) => {
            const edited = review.updated_at && review.created_at && review.updated_at !== review.created_at;
            return (
              <article
                key={review.id}
                className="rounded-xl border border-line bg-bg-card p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-lighter text-xs font-bold text-primary">
                      {(review.auteur ?? 'C').trim().slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <p className="text-sm font-bold text-ink">
                        {review.auteur || tr('Client TOKPa', 'TOKPa Customer')}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-ink-3">
                        <StarRatingDisplay value={review.note} size={14} />
                        {review.created_at && <span>· {formatDate(review.created_at)}</span>}
                        {edited && <span>({tr('modifié', 'edited')})</span>}
                      </div>
                    </div>
                  </div>
                </div>

                {review.commentaire && (
                  <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-ink-2">
                    {review.commentaire}
                  </p>
                )}
                {renderReviewImages(normalizeReviewImages(review.images))}
              </article>
            );
          })}

          {lastPage > 1 && <Pagination page={page} pageCount={lastPage} onChange={setPage} className="pt-2" />}
        </div>
      ) : lastPage > 1 ? (
        <Pagination page={page} pageCount={lastPage} onChange={setPage} className="pt-2" />
      ) : null}

      {/* Visionneuse d'images d'avis */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr('Aperçu des photos de l’avis', 'Review photo preview')}
          onClick={() => setLightbox(null)}
        >
          <div
            className="relative flex max-h-[90vh] w-full max-w-[680px] flex-col gap-3 overflow-y-auto rounded-2xl border border-line bg-bg-card p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-2">
                {tr(`Photo ${lightbox.index + 1} / ${lightbox.images.length}`, `Photo ${lightbox.index + 1} / ${lightbox.images.length}`)}
              </span>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                aria-label={tr('Fermer l’aperçu', 'Close preview')}
                className="rounded-lg border border-line bg-bg-secondary px-2.5 py-1 text-xs font-semibold text-ink hover:bg-surface cursor-pointer"
              >
                {tx('Fermer')}
              </button>
            </div>
            <img
              src={lightbox.images[lightbox.index]}
              alt={tr(`Photo avis ${lightbox.index + 1}`, `Review photo ${lightbox.index + 1}`)}
              className="max-h-[65vh] w-full rounded-xl bg-bg-secondary object-contain"
            />
            {lightbox.images.length > 1 && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setLightbox((prev) =>
                      prev ? { ...prev, index: (prev.index - 1 + prev.images.length) % prev.images.length } : null,
                    )
                  }
                  className="rounded-lg border border-line bg-bg-secondary px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface cursor-pointer"
                >
                  {tr('Précédent', 'Previous')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setLightbox((prev) =>
                      prev ? { ...prev, index: (prev.index + 1) % prev.images.length } : null,
                    )
                  }
                  className="rounded-lg border border-line bg-bg-secondary px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface cursor-pointer"
                >
                  {tr('Suivant', 'Next')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
