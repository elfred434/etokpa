// Section complète des avis clients sur un produit : résumé, formulaire (création/modification/suppression) et liste paginée.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import MIcon from '../shared/MIcon';
import EmptyState from '../shared/EmptyState';
import ApiErrorState from '../shared/ApiErrorState';
import Pagination from '../shared/Pagination';
import { adminDialogs } from '../shared/AdminActionDialogs';
import { reviewsApi, type ApiProductReview } from '../../services/api/reviews';
import { currentRole, currentUserId, currentUserName, hasSession, isAdminRole } from '../../routes/authGuard';
import { alertApiError, apiErrorStatus, extractApiError, formatApiError } from '../../utils/apiError';
import { tr, tx } from '../../i18n/tx';

interface ProductReviewsSectionProps {
  productId: string | number;
  avisCount?: number;
  noteMoyenne?: number | null;
  refreshTick?: number;
  onSummaryUpdated?: () => void;
}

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
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loggedIn = hasSession();
  const role = currentRole();
  const userName = (currentUserName() ?? '').trim().toLowerCase();
  const canReview = loggedIn && (role === 'client' || isAdminRole(role));

  useEffect(() => {
    setPage(1);
    setMyReviewId(readStoredMyReviewId(productId));
    setEditing(false);
    setNote(5);
    setCommentaire('');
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

  const startEditing = (review: ApiProductReview) => {
    setNote(review.note);
    setCommentaire(review.commentaire ?? '');
    setEditing(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canReview || submitting) return;
    if (note < 1 || note > 5) {
      toast.error(tr('Veuillez choisir une note entre 1 et 5 étoiles.', 'Please choose a rating between 1 and 5 stars.'));
      return;
    }
    setSubmitting(true);
    try {
      const trimmedComment = commentaire.trim();
      if (editing && ownReview) {
        const res = await reviewsApi.update(productId, ownReview.id, {
          note,
          commentaire: trimmedComment || null,
        });
        const updated = (res?.data ?? res) as ApiProductReview;
        setReviews((prev) => prev.map((r) => (r.id === ownReview.id ? { ...r, ...updated } : r)));
        setEditing(false);
        toast.success(tr('Votre avis a été mis à jour.', 'Your review has been updated.'));
      } else {
        const res = await reviewsApi.create(productId, {
          note,
          commentaire: trimmedComment || null,
        });
        const created = (res?.data ?? res) as ApiProductReview;
        if (created?.id) {
          setMyReviewId(created.id);
          writeStoredMyReviewId(productId, created.id);
        }
        setCommentaire('');
        setNote(5);
        setPage(1);
        await loadReviews(1, true);
        toast.success(tr('Merci ! Votre avis a été publié.', 'Thank you! Your review has been published.'));
      }
      onSummaryUpdated?.();
    } catch (err) {
      if (apiErrorStatus(err) === 409) {
        toast.error(tr('Vous avez déjà laissé un avis sur ce produit. Modifiez votre avis existant.', 'You already reviewed this product. Edit your existing review instead.'));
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

      {/* Formulaire client (création ou modification) */}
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
        <div className="rounded-xl border border-primary/30 bg-primary-lighter p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-primary">
                {tr('Votre avis', 'Your review')}
              </span>
              <StarRatingDisplay value={ownReview.note} size={16} />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => startEditing(ownReview)}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg-card px-3 py-1.5 text-xs font-semibold text-ink hover:border-primary hover:text-primary cursor-pointer"
              >
                <MIcon name="edit" className="text-[14px]" />
                {tr('Modifier', 'Edit')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDelete(ownReview)}
                className="inline-flex items-center gap-1 rounded-lg border border-error/30 bg-error-light px-3 py-1.5 text-xs font-semibold text-error hover:brightness-95 disabled:opacity-50 cursor-pointer"
              >
                <MIcon name="delete" className="text-[14px]" />
                {tr('Supprimer', 'Delete')}
              </button>
            </div>
          </div>
          {ownReview.commentaire && <p className="mt-2 text-sm text-ink">{ownReview.commentaire}</p>}
        </div>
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

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-ink-3">{commentaire.length}/2000</span>
            <div className="flex items-center gap-2">
              {editing && (
                <button
                  type="button"
                  onClick={() => setEditing(false)}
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

      {/* Liste des avis */}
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
      ) : reviews.length === 0 ? (
        <EmptyState
          icon={<MIcon name="rate_review" className="text-4xl text-primary" />}
          title={tr('Aucun avis publié', 'No reviews yet')}
          description={tr('Soyez le premier client à donner votre avis sur ce produit.', 'Be the first customer to review this product.')}
        />
      ) : (
        <div className="space-y-3">
          {reviews.map((review) => {
            const isMine = ownReview?.id === review.id;
            const edited = review.updated_at && review.created_at && review.updated_at !== review.created_at;
            return (
              <article
                key={review.id}
                className={clsx(
                  'rounded-xl border p-4',
                  isMine ? 'border-primary bg-primary-lighter' : 'border-line bg-bg-card',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-lighter text-xs font-bold text-primary">
                      {(review.auteur ?? 'C').trim().slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <p className="text-sm font-bold text-ink">
                        {review.auteur || tr('Client TOKPa', 'TOKPa Customer')}
                        {isMine && (
                          <span className="ml-2 rounded-full bg-primary-tint px-2 py-0.5 text-[10px] font-bold text-primary">
                            {tr('Vous', 'You')}
                          </span>
                        )}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-ink-3">
                        <StarRatingDisplay value={review.note} size={14} />
                        {review.created_at && <span>· {formatDate(review.created_at)}</span>}
                        {edited && <span>({tr('modifié', 'edited')})</span>}
                      </div>
                    </div>
                  </div>

                  {isMine && canReview && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEditing(review)}
                        aria-label={tr('Modifier mon avis', 'Edit my review')}
                        className="rounded-lg border border-line px-2.5 py-1 text-xs font-semibold text-ink-2 hover:border-primary hover:text-primary cursor-pointer"
                      >
                        {tr('Modifier', 'Edit')}
                      </button>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDelete(review)}
                        aria-label={tr('Supprimer mon avis', 'Delete my review')}
                        className="rounded-lg border border-error/30 px-2.5 py-1 text-xs font-semibold text-error hover:bg-error-light cursor-pointer"
                      >
                        {tr('Supprimer', 'Delete')}
                      </button>
                    </div>
                  )}
                </div>

                {review.commentaire && (
                  <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-ink-2">
                    {review.commentaire}
                  </p>
                )}
              </article>
            );
          })}

          {lastPage > 1 && <Pagination page={page} pageCount={lastPage} onChange={setPage} className="pt-2" />}
        </div>
      )}
    </div>
  );
}
