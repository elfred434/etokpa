// Liste des livreurs rattachés à la zone du manager et statut de disponibilité.
import { useEffect, useMemo, useRef, useState } from 'react';
import ManagerLayout from '../../components/layout/manager/ManagerLayout';
import MIcon from '../../components/shared/MIcon';
import LoadingState from '../../components/shared/LoadingState';
import { DIALOG_PRIMARY_BTN_CLASS, DialogFrame } from '../../components/shared/DialogFrame';
import { managerApi } from '../../services/api';
import { unwrap, listOf } from '../../services/api/unwrap';
import { extractApiError, formatApiError } from '../../utils/apiError';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { currentUserZone, isAdminRole } from '../../routes/authGuard';
import { formatManagerZoneLabel } from '../../utils/managerAssignment';
import { silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';

/* eslint-disable @typescript-eslint/no-explicit-any */

const STATUSES = ['Tous les statuts', 'en ligne', 'en course', 'hors ligne'];

// Composant de la page ManagerEquipe : gère le chargement des données et le rendu.
export default function ManagerEquipePage() {
  useLanguage();
  const [livreurs, setLivreurs] = useState<any[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [statut, setStatut] = useState(STATUSES[0]);
  const [ajout, setAjout] = useState(false);
  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const prevTickRef = useRef(refreshTick);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    let alive = true;
    const isTick = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    const isBackground = isTick && refreshIsBackground;
    if (!isTick && !silentRefreshActive()) {
      setLoading(true);
      setErr(null);
    }
    managerApi
      .getLivreurs()
      .then((r) => {
        if (!alive) return;
        setLivreurs(listOf(unwrap(r)));
        setErr(null);
      })
      .catch((e) => {
        if (alive && !isBackground) setErr(formatApiError(extractApiError(e)));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [refreshTick, refreshIsBackground]);

  const livs = useMemo(
    () => livreurs.filter((l) => statut === STATUSES[0] || String(l.statut ?? '').toLowerCase() === statut),
    [livreurs, statut],
  );

  const actifs = livreurs.filter((l) => String(l.statut ?? '').toLowerCase() !== "hors ligne").length;

  // Retourne le rendu JSX du composant.
  return (
    <ManagerLayout currentPath="/manager/equipe">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-h2 font-h2 font-bold">
              {tx("Mon équipe")} — {formatManagerZoneLabel(currentUserZone(), isAdminRole())}
            </h1>
            <div className="mt-2 flex flex-wrap gap-2 text-label">
              <span className="rounded-full bg-bg-secondary px-2.5 py-1 font-semibold">{livreurs.length} {tx("livreurs")}</span>
              <span className="rounded-full bg-success-container px-2.5 py-1 font-semibold">{actifs} {tx("actifs")}</span>
              <span className="rounded-full bg-bg-secondary px-2.5 py-1 font-semibold">
                {livreurs.length - actifs} {tx("hors ligne")}
              </span>
            </div>
          </div>
          <button type="button" className="btn btn-primary gap-2" onClick={() => setAjout(true)}>
            <MIcon name="person_add" className="text-[18px]" />
            {tx("Ajouter un livreur")}
          </button>
        </div>

        {err && (
          <div className="rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container">
            <p className="font-bold">{tx("Erreur API")}</p>
            <p>{err}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <select
            value={statut}
            onChange={(e) => setStatut(e.target.value)}
            className="rounded-lg border border-border-default bg-bg-card px-3 py-2 text-label"
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>{tx(s)}</option>
            ))}
          </select>
        </div>

        {loading && livreurs.length === 0 && (
          <LoadingState variant="rider-cards" count={6} label={tx("Chargement de l’équipe…")} />
        )}

        {!loading && livs.length === 0 && (
          <p className="text-label text-text-secondary">{tx("Aucun livreur dans la zone.")}</p>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {livs.map((l: any) => {
            const nom = l.nom_complet ?? `${l.prenom ?? ''} ${l.nom ?? ''}`.trim() ?? `Livreur #${l.id}`;
            const init = nom
              .split(' ')
              .map((p: string) => p[0])
              .join('')
              .slice(0, 2)
              .toUpperCase();
            const st = String(l.statut ?? "hors ligne").toLowerCase();
            return (
              <div key={l.id} className="rounded-lg border border-border-default bg-bg-card p-lg shadow-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary-tint text-h3 font-bold text-primary">
                    {init}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-h3 font-h3 font-bold">{nom}</p>
                    <p className="break-all text-label text-text-secondary">{l.email ?? l.telephone ?? ''}</p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-overline font-semibold ${
                      st === "en ligne"
                        ? 'bg-success-container text-on-surface'
                        : st === "en course"
                          ? 'bg-tertiary-container/20 text-tertiary'
                          : 'bg-bg-secondary text-text-secondary'
                    }`}
                  >
                    {tx(st)}
                  </span>
                </div>
                <div className="mt-4 flex items-center justify-between text-label">
                  <div>
                    <p className="text-text-secondary">{tx("Statut compte")}</p>
                    <p className="font-semibold">{l.statut ?? '—'}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-text-secondary">{tx("Téléphone")}</p>
                    <p className="font-semibold">{l.telephone ?? '—'}</p>
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-2 border-t border-border-default pt-3">
                  {l.telephone && (
                    <a
                      href={`tel:${String(l.telephone).replace(/\s/g, '')}`}
                      className="flex-1 rounded-lg bg-primary-tint px-3 py-2 text-center text-label font-semibold text-primary"
                    >
                      {tx("Appeler")}
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {ajout && (
        <DialogFrame
          icon="info"
          title={tx("Nouveau Livreur")}
          onClose={() => setAjout(false)}
          footer={
            <button type="button" className={DIALOG_PRIMARY_BTN_CLASS} onClick={() => setAjout(false)}>
              {tx("Fermer")}
            </button>
          }
        >
          <p className="text-sm leading-6 text-text-secondary">
            {tr(
              'La création d’un compte livreur s’effectue depuis l’espace administrateur (Gestion des utilisateurs).',
              'Delivery rider accounts are created from the admin space (User Management).',
            )}
          </p>
        </DialogFrame>
      )}
    </ManagerLayout>
  );
}
