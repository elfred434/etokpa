// Section du profil gérant les points de repère favoris du client.
import { useEffect, useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import MIcon from '../../shared/MIcon';
import { SkeletonBlock } from '../../shared/Skeleton';
import { adminDialogs } from '../../shared/AdminActionDialogs';
import {
  DIALOG_CANCEL_BTN_CLASS,
  DIALOG_PRIMARY_BTN_CLASS,
  DialogFrame,
} from '../../shared/DialogFrame';
import { catalogApi, landmarksApi, type ApiZone } from '../../../services/api';
import { listOf, unwrap } from '../../../services/api/unwrap';
import { extractApiError, formatApiError } from '../../../utils/apiError';
import { useGlobalRefreshTick } from '../../../hooks/useRefresh';
import { tx } from '../../../i18n/tx';

interface LandmarkItem {
  id: string;
  nom: string;
  description: string;
  zoneId: number | null;
  zoneNom?: string;
  isDefault: boolean;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

const LANDMARK_PREVIEW_LIMIT = 3;

// Composant React ProfileLandmarks : prépare l’état et affiche son interface.
export default function ProfileLandmarks() {
  const [landmarks, setLandmarks] = useState<LandmarkItem[]>([]);
  const [zones, setZones] = useState<ApiZone[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [allOpen, setAllOpen] = useState(false);
  const [searchLandmark, setSearchLandmark] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const refreshTick = useGlobalRefreshTick();
  const [form, setForm] = useState({ nom: '', description: '', zoneId: '' });

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    void Promise.allSettled([landmarksApi.getLandmarks(), catalogApi.getZones()])
      .then(([landmarkResult, zoneResult]) => {
        if (!alive) return;
        if (landmarkResult.status === 'fulfilled') {
          const rows = listOf(unwrap(landmarkResult.value));
          setLandmarks(rows
            .filter((row: any) => row?.id != null)
            .map((row: any) => {
              const rawZone = Number(row.zone_id ?? row.zone?.id);
              return {
                id: String(row.id),
                nom: String(row.nom ?? tx('Point de repère')),
                description: String(row.description ?? ''),
                zoneId: Number.isInteger(rawZone) && rawZone > 0 ? rawZone : null,
                zoneNom: typeof row.zone?.nom === 'string' ? row.zone.nom : undefined,
                isDefault: row.is_default === true,
              } satisfies LandmarkItem;
            }));
        } else {
          setLandmarks([]);
          setError(formatApiError(extractApiError(landmarkResult.reason)));
        }
        if (zoneResult.status === 'fulfilled') {
          setZones(listOf(unwrap(zoneResult.value)) as ApiZone[]);
        } else {
          setZones([]);
        }
      })
      .catch((cause) => alive && setError(formatApiError(extractApiError(cause))))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [reloadKey, refreshTick]);

  // Gère l’action utilisateur Save.
  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    const zoneId = Number(form.zoneId);
    if (!form.nom.trim() || !form.description.trim() || !Number.isInteger(zoneId) || zoneId <= 0) {
      setError(tx('Renseignez le nom, la description et la zone du point de repère.'));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await landmarksApi.createLandmark({
        nom: form.nom.trim(),
        description: form.description.trim(),
        zone_id: zoneId,
      });
      setAddOpen(false);
      setForm({ nom: '', description: '', zoneId: '' });
      toast.success(tx('Point de repère ajouté.'));
      setReloadKey((key) => key + 1);
    } catch (cause) {
      const message = formatApiError(extractApiError(cause));
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  // Gère l’action utilisateur Delete.
  const handleDelete = async (landmark: LandmarkItem) => {
    const confirmed = await adminDialogs.confirm(
      tx(`Supprimer le point de repère « ${landmark.nom} » ?`),
      { title: tx('Confirmer la suppression'), confirmLabel: tx('Supprimer'), danger: true },
    );
    if (!confirmed) return;

    setDeletingId(landmark.id);
    setError(null);
    try {
      await landmarksApi.deleteLandmark(landmark.id);
      toast.success(tx('Point de repère supprimé.'));
      setReloadKey((key) => key + 1);
    } catch (cause) {
      const message = formatApiError(extractApiError(cause));
      setError(message);
      toast.error(message);
    } finally {
      setDeletingId(null);
    }
  };

  const zoneName = (landmark: LandmarkItem) =>
    zones.find((zone) => Number(zone.id) === landmark.zoneId)?.nom ?? landmark.zoneNom ?? (landmark.zoneId ? `#${landmark.zoneId}` : '—');

  const previewLandmarks = landmarks.slice(0, LANDMARK_PREVIEW_LIMIT);
  const hasMoreLandmarks = landmarks.length > LANDMARK_PREVIEW_LIMIT;
  const searchNorm = searchLandmark.trim().toLowerCase();
  const modalLandmarks = searchNorm
    ? landmarks.filter((l) =>
        `${l.nom} ${l.description} ${zoneName(l)}`.toLowerCase().includes(searchNorm),
      )
    : landmarks;

  const renderLandmarkRow = (landmark: LandmarkItem) => (
    <div key={landmark.id} className="flex flex-col justify-between gap-3 rounded-xl border border-border-default p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
          <MIcon name="location_on" className="text-[20px]" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-words font-semibold text-text-main">{landmark.nom}</span>
            {landmark.isDefault && <span className="rounded-full bg-success-light px-2 py-0.5 text-micro font-bold text-success-dark">{tx('Par défaut')}</span>}
          </div>
          <p className="break-words text-label text-text-secondary">{landmark.description}</p>
          <span className="mt-1 inline-block rounded-md bg-bg-secondary px-2 py-0.5 text-micro text-text-secondary">{zoneName(landmark)}</span>
        </div>
      </div>
      <button
        type="button"
        aria-label={`${tx('Supprimer le repère')} ${landmark.nom}`}
        disabled={deletingId != null}
        onClick={() => void handleDelete(landmark)}
        className="btn btn-ghost self-end text-error disabled:opacity-50 sm:self-auto"
      >
        <MIcon name={deletingId === landmark.id ? 'hourglass_top' : 'delete'} className="text-[18px]" />
        {deletingId === landmark.id ? tx('Suppression…') : tx('Supprimer')}
      </button>
    </div>
  );

  // Retourne le rendu JSX du composant.
  return (
    <section className="mb-md rounded-[14px] border border-border-default bg-bg-card p-lg shadow-xs" aria-labelledby="profile-landmarks-title">
      <div className="mb-md flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="profile-landmarks-title" className="font-h3 text-h3 font-bold text-text-main">
            {tx('Mes points de repère')}
            {!loading && landmarks.length > 0 && (
              <span className="ml-2 text-label font-normal text-text-secondary">({landmarks.length})</span>
            )}
          </h3>
          <p className="mt-1 text-label text-text-secondary">{tx('Enregistrez les lieux utilisés pour vos livraisons.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasMoreLandmarks && (
            <button
              type="button"
              onClick={() => {
                setSearchLandmark('');
                setAllOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-default bg-bg-card px-3 py-2 text-label font-semibold text-primary-container transition-colors hover:bg-primary-tint cursor-pointer"
            >
              <MIcon name="list_alt" className="text-[18px]" />
              {tx('Voir plus')} ({landmarks.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setError(null);
              setForm({ nom: '', description: '', zoneId: zones[0] ? String(zones[0].id) : '' });
              setAddOpen(true);
            }}
            className="btn btn-primary flex items-center gap-2"
          >
            <MIcon name="add_location_alt" className="text-[18px]" />
            {tx('Ajouter un point de repère')}
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-md rounded-lg border border-error bg-error-container p-3 text-label text-on-error-container" role="alert">
          <p className="font-bold">{tx('Erreur API')}</p>
          <p>{error}</p>
        </div>
      )}
      {loading && (
        <div className="space-y-3" role="status" aria-label={tx('Chargement des points de repère…')}>
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl border border-border-default p-4">
              <SkeletonBlock className="h-10 w-10 rounded-full shrink-0" />
              <div className="flex-1 space-y-2">
                <SkeletonBlock className="h-4 w-40" />
                <SkeletonBlock className="h-3 w-56" />
              </div>
            </div>
          ))}
        </div>
      )}
      {!loading && landmarks.length === 0 && !error && (
        <p className="rounded-lg bg-bg-secondary p-4 text-label text-text-secondary">{tx('Aucun point de repère enregistré.')}</p>
      )}

      <div className="space-y-3">
        {previewLandmarks.map(renderLandmarkRow)}
      </div>

      {hasMoreLandmarks && (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            onClick={() => {
              setSearchLandmark('');
              setAllOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-label font-bold text-primary-container hover:bg-primary-tint transition-colors cursor-pointer"
          >
            <MIcon name="expand_more" className="text-[18px]" />
            {tx('Voir tous les points de repère')} ({landmarks.length})
          </button>
        </div>
      )}

      {allOpen && (
        <DialogFrame
          icon="location_on"
          title={`${tx('Tous mes points de repère')} (${landmarks.length})`}
          titleId="profile-all-landmarks-dialog-title"
          maxWidth="40rem"
          onClose={() => setAllOpen(false)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setAllOpen(false)}
                className={DIALOG_CANCEL_BTN_CLASS}
              >
                {tx('Fermer')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAllOpen(false);
                  setError(null);
                  setForm({ nom: '', description: '', zoneId: zones[0] ? String(zones[0].id) : '' });
                  setAddOpen(true);
                }}
                className={DIALOG_PRIMARY_BTN_CLASS}
              >
                {tx('Ajouter un point de repère')}
              </button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="relative">
              <MIcon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary text-[18px]" />
              <input
                type="search"
                value={searchLandmark}
                onChange={(e) => setSearchLandmark(e.target.value)}
                placeholder={tx('Rechercher un point de repère (nom, rue, zone)…')}
                className="w-full rounded-lg border border-border-default bg-bg-card py-2 pl-9 pr-3 text-body text-text-main focus:border-primary outline-none"
              />
            </div>
            {modalLandmarks.length === 0 ? (
              <p className="rounded-lg bg-bg-secondary p-4 text-center text-label text-text-secondary">
                {tx('Aucun point de repère ne correspond à votre recherche.')}
              </p>
            ) : (
              <div className="space-y-3">
                {modalLandmarks.map(renderLandmarkRow)}
              </div>
            )}
          </div>
        </DialogFrame>
      )}

      {addOpen && (
        <DialogFrame
          icon="add_location_alt"
          title={tx('Ajouter un point de repère')}
          titleId="profile-landmark-dialog-title"
          maxWidth="30rem"
          disabled={saving}
          onClose={() => setAddOpen(false)}
          footer={
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => setAddOpen(false)}
                className={DIALOG_CANCEL_BTN_CLASS}
              >
                {tx('Annuler')}
              </button>
              <button
                type="submit"
                form="profile-landmark-form"
                disabled={saving || zones.length === 0}
                className={DIALOG_PRIMARY_BTN_CLASS}
              >
                {saving ? tx('Enregistrement…') : tx('Ajouter')}
              </button>
            </>
          }
        >
          <form id="profile-landmark-form" onSubmit={handleSave} className="space-y-4">
            <label className="block space-y-1">
              <span className="text-label font-medium text-text-secondary">{tx('Nom du lieu')}</span>
              <input
                type="text"
                value={form.nom}
                maxLength={120}
                required
                onChange={(event) => setForm((value) => ({ ...value, nom: event.target.value }))}
                className="w-full rounded-lg border border-border-default bg-bg-card px-3 py-2 text-body text-text-main"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-label font-medium text-text-secondary">{tx('Description / précisions')}</span>
              <textarea
                rows={3}
                value={form.description}
                maxLength={500}
                required
                onChange={(event) => setForm((value) => ({ ...value, description: event.target.value }))}
                className="w-full rounded-lg border border-border-default bg-bg-card px-3 py-2 text-body text-text-main"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-label font-medium text-text-secondary">{tx('Zone de livraison')}</span>
              <select
                value={form.zoneId}
                required
                disabled={zones.length === 0}
                onChange={(event) => setForm((value) => ({ ...value, zoneId: event.target.value }))}
                className="w-full rounded-lg border border-border-default bg-bg-card px-3 py-2 text-body text-text-main disabled:opacity-60"
              >
                <option value="">{tx('Choisir une zone…')}</option>
                {zones.map((zone) => <option key={zone.id} value={String(zone.id)}>{zone.nom}</option>)}
              </select>
              {zones.length === 0 && <span className="text-micro text-error">{tx('Les zones de livraison ne sont pas disponibles.')}</span>}
            </label>
          </form>
        </DialogFrame>
      )}
    </section>
  );
}
