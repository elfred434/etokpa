// Validation des propositions de budget client (accepter, refuser ou envoyer une contre-proposition).
import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { adminApi } from '../../services/api';
import { fmtFcfa, dateCourte, listOf, unwrap } from '../../services/api/unwrap';
import { alertApiError, messageApi } from '../../utils/apiError';
import { fetchPagedChunks } from '../../utils/pagedFetch';
import { absImageUrl } from '../../utils/imageUrl';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import MIcon from '../../components/shared/MIcon';
import { TableBodySkeletonRows } from '../../components/shared/Skeleton';
import ImageWithFallback from '../../components/shared/ImageWithFallback';
import { adminDialogs } from '../../components/shared/AdminActionDialogs';
import {
  DIALOG_CANCEL_BTN_CLASS,
  DIALOG_PRIMARY_BTN_CLASS,
  DialogFrame,
} from '../../components/shared/DialogFrame';
import TableRowActions from '../../components/shared/TableRowActions';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';
import { subscribeRealtimeRefresh } from '../../hooks/useRealtimeNotifications';
import { landmarkFromProposal } from '../../utils/negotiationLandmark';
import { extractCounterOfferPrice, formatCounterProposalMessage } from '../../utils/negotiationCounter';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Styles CSS locaux injectés dans la page.
const DESIGN_CSS = `
        .material-symbols-outlined {
            font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24;
        }
        .sidebar-active {
            background-color: var(--color-console);
            color: #FFFFFF;
            border-left: 3px solid #F97316;
        }
        .custom-scrollbar::-webkit-scrollbar {
            width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
            background-color: var(--color-bg-app);
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
            background-color: var(--color-border-default);
            border-radius: 10px;
        }
    `;

type Filtre = 'all' | 'en_attente' | 'accepte' | 'refuse';
const PER_PAGE = 10;
const MAX_PAGES = 100;
const TAB_ACTIVE = 'px-4 py-1.5 rounded-full text-sm font-medium bg-primary text-white shadow-sm shadow-primary/20';
const TAB_IDLE = 'px-4 py-1.5 rounded-full text-sm font-medium bg-bg-card text-text-secondary border border-gray-200 hover:bg-gray-50 transition-colors';
const STATUT: Record<string, { label: string; cls: string }> = {
  en_attente: { label: 'En attente', cls: 'text-primary' },
  accepte: { label: 'Acceptée', cls: 'text-success' },
  refuse: { label: 'Refusée', cls: 'text-error' },
  expire: { label: 'Expirée', cls: 'text-text-secondary' },
};
// Helper nomClient : réalise le traitement métier associé.
const nomClient = (pr: any) => pr?.client?.nom_complet || [pr?.client?.prenom, pr?.client?.nom].filter(Boolean).join(' ') || `Client #${pr?.client_id ?? '?'}`;
// Helper heure : réalise le traitement métier associé.
const heure = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
// Helper ecart : réalise le traitement métier associé.
const ecart = (pr: any) => {
  const prix = Number(pr?.product?.prix);
  const propose = Number(pr?.prix_propose);
  return prix > 0 && Number.isFinite(propose) ? Math.round(((propose - prix) / prix) * 100) : null;
};

// Composant de la page AdminValidations : gère le chargement des données et le rendu.
export default function AdminValidationsPage() {
  useLanguage();
  const [proposals, setProposals] = useState<any[]>([]);
  const [cats, setCats] = useState<Map<number, string>>(new Map());
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const prevTickRef = useRef(refreshTick);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => subscribeRealtimeRefresh(['proposals'], reload), []);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    let alive = true;
    const isTick = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    const isBackground = isTick && refreshIsBackground;
    const isSilent = isTick || silentRefreshActive();
    if (!isSilent) {
      setLoading(true);
      setErr(null);
    }
    fetchPagedChunks<any>((page) => adminApi.getProposals({ page }), {
      batchSize: 4,
      maxPages: MAX_PAGES,
      isAlive: () => alive,
      onChunk: (rows, progress) => {
        if (!alive) return;
        if (!isSilent || progress.done) {
          setProposals(rows);
          setErr(null);
          setLoading(false);
        }
      },
    })
      .then((r) => {
        if (!alive) return;
        setProposals(r.rows);
        setErr(null);
      })
      .catch((e) => {
        if (alive && !isBackground) setErr(alertApiError(e, 'admin-validations'));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [reloadKey, refreshTick, refreshIsBackground]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    adminApi
      .getCategories()
      .then((r: any) => {
        const m = new Map<number, string>();
        const walk = (c: any) => {
          m.set(Number(c.id), String(c.nom));
          (c.children ?? []).forEach(walk);
        };
        listOf(unwrap(r)).forEach(walk);
        setCats(m);
      })
      .catch(() => undefined);
  }, [refreshTick]);

  const [filtre, setFiltre] = useState<Filtre>('all');
  const [page, setPage] = useState(1);
  const enAttente = proposals.filter((p) => p.statut === "en_attente");
  const filtered = filtre === 'all' ? proposals : proposals.filter((p) => p.statut === filtre);
  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * PER_PAGE, current * PER_PAGE);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = proposals.find((p) => p.id === selectedId) ?? enAttente[0] ?? proposals[0] ?? null;
  const histo = useMemo(() => {
    if (!selected) return null;
    const siennes = proposals.filter((p) => p.client_id === selected.client_id);
    const decidees = siennes.filter((p) => p.statut === 'accepte' || p.statut === 'refuse');
    const acceptees = siennes.filter((p) => p.statut === 'accepte').length;
    return { total: siennes.length, taux: decidees.length ? Math.round((acceptees / decidees.length) * 100) : null };
  }, [proposals, selected]);

  const [actionErr, setActionErr] = useState('');

  const [busy, setBusy] = useState(false);
  const [counterModal, setCounterModal] = useState<any | null>(null);
  const [counterPrice, setCounterPrice] = useState('');
  const [counterNote, setCounterNote] = useState('');
  const [counterError, setCounterError] = useState('');

  // Helper decider : réalise le traitement métier associé.
  const decider = async (pr: any, decision: 'accepte' | 'refuse', admin_response?: string, successMsg?: string) => {
    const clientLandmark = decision === 'accepte' ? landmarkFromProposal(pr) : null;
    setBusy(true);
    setActionErr('');
    try {
      const res = await adminApi.respondProposal(pr.id, {
        decision,
        ...(admin_response ? { admin_response } : {}),
        ...(clientLandmark ? { landmark_id: clientLandmark.id } : {}),
      });
      const orderId = Number(res?.order?.id ?? 0);
        toast.success(
          successMsg ??
            (decision === 'refuse'
              ? tx("Proposition refusée.")
              : orderId
                ? tr(`Proposition acceptée. Commande #TOK-${orderId} créée.`, `Proposal accepted. Order #TOK-${orderId} created.`)
                : tr('Proposition acceptée. Tarif valable 12 h pour le client.', 'Proposal accepted. Price valid for 12h for the customer.')),
        );
      reload();
    } catch (e) {
      const msg = messageApi(e);
      setActionErr(msg);
      alertApiError(e, 'admin-validations-respond');
    } finally {
      setBusy(false);
    }
  };
  // Helper refuserEtNotifier : réalise le traitement métier associé.
  const refuserEtNotifier = async (pr: any) => {
    const message = await adminDialogs.prompt(
      tx("Message envoyé au client (motif du refus) :"),
      tx("Votre proposition est trop éloignée du prix minimum."),
      { title: tx("Motif du refus"), confirmLabel: tx("Envoyer"), multiline: true },
    );
    if (message === null) return;
    await decider(pr, 'refuse', message.trim() || undefined);
  };
  // Helper ouvrirContreProposition : réalise le traitement métier associé.
  const ouvrirContreProposition = (pr: any) => {
    const prixVendeur = Number(pr?.product?.prix ?? 0);
    const prixMin = Number(pr?.product?.prix_minimum ?? 0);
    const prixClient = Number(pr?.prix_propose ?? 0);
    const suggestion =
      prixVendeur > 0 && prixClient > 0
        ? Math.max(prixMin, Math.round((prixVendeur + prixClient) / 2))
        : Math.max(prixMin, prixClient, 1);
    setCounterModal(pr);
    setCounterPrice(String(suggestion));
    setCounterNote('');
    setCounterError('');
  };
  // Valide et transmet l’action envoyerContreProposition.
  const envoyerContreProposition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!counterModal) return;
    const amount = Number(counterPrice);
    const prixMin = Number(counterModal?.product?.prix_minimum ?? 0);
    const prixVendeur = Number(counterModal?.product?.prix ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      setCounterError(tr('Saisissez un montant valide en FCFA.', 'Enter a valid amount in FCFA.'));
      return;
    }
    if (prixMin > 0 && amount < prixMin) {
      setCounterError(
        tr(
          `La contre-proposition doit être au moins égale au prix minimum (${fmtFcfa(prixMin)}).`,
          `The counter-offer must be at least the minimum price (${fmtFcfa(prixMin)}).`,
        ),
      );
      return;
    }
    if (prixVendeur > 0 && amount > prixVendeur) {
      setCounterError(
        tr(
          `La contre-proposition ne peut pas dépasser le prix vendeur (${fmtFcfa(prixVendeur)}).`,
          `The counter-offer cannot exceed the seller price (${fmtFcfa(prixVendeur)}).`,
        ),
      );
      return;
    }
    const target = counterModal;
    const message = formatCounterProposalMessage(amount, counterNote);
    setCounterModal(null);
    await decider(
      target,
      'refuse',
      message,
      tr('Contre-proposition envoyée au client.', 'Counter-offer sent to the customer.'),
    );
  };

  const selEnAttente = selected?.statut === "en_attente";
  const selImage = absImageUrl(selected?.product?.image_url);
  const selCat = cats.get(Number(selected?.product?.categorie_id));

  // Retourne le rendu JSX du composant.
  return (
    <AdminLayout currentPath="/admin/validations">
      {err && (
        <div className="m-lg rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container">
          <p className="font-bold">{tx("Erreur API")}</p>
          <p>{err}</p>
        </div>
      )}
      {actionErr && (
        <div className="mx-8 mt-4 rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container" role="alert">
          <p className="font-bold">{tx("Erreur API")}</p>
          <p>{actionErr}</p>
        </div>
      )}
      <style>{DESIGN_CSS}</style>
      <header className="flex flex-col gap-4 bg-bg-app px-4 pb-4 pt-4 sm:px-8 sm:pt-8">
        <div>
          <h1 className="text-2xl font-bold text-text-main">{tx("Validation des budgets")}</h1>
          <p className="text-text-secondary text-sm">
            {enAttente.length} proposition{enAttente.length > 1 ? 's' : ''} en attente de décision sur le marché TOKPa
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['all', 'Toutes'],
              ["en_attente", 'En attente'],
              ['accepte', tx("Acceptées")],
              ['refuse', tx("Refusées")],
            ] as [Filtre, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={filtre === id ? TAB_ACTIVE : TAB_IDLE}
              onClick={() => {
                setFiltre(id);
                setPage(1);
              }}
            >
              {tx(label)}
            </button>
          ))}
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-4 pb-4 lg:flex-row lg:gap-6 lg:px-8 lg:pb-8">
        <div className="flex-1 min-w-0 bg-bg-card rounded-2xl shadow-sm border border-gray-200 overflow-hidden flex flex-col">
          <div className="overflow-x-auto flex-1 custom-scrollbar">
            <table className="w-full text-left border-collapse" data-mobile-detail="native">
              <thead className="sticky top-0 bg-gray-50 z-10 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">{tx("Client")}</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">{tx("Produit")}</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">{tx("Prix vendeur")}</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">{tx("Prix proposé")}</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">{tx("Écart")}</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">{tx("Date")}</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider text-right">{tx("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {loading && visible.length === 0 && (
                  <TableBodySkeletonRows rows={5} cols={7} label={tx("Chargement des validations…")} />
                )}
                {!loading && visible.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-lg py-6 text-center text-label text-text-secondary">
                      {tx("Aucune proposition dans cette catégorie.")}
                    </td>
                  </tr>
                )}
                {visible.map((pr: any) => {
                  const e = ecart(pr);
                  return (
                    <tr
                      key={pr.id}
                      className={`border-t border-border-default text-label cursor-pointer hover:bg-gray-50 ${selected?.id === pr.id ? 'bg-primary-tint' : ''}`}
                      onClick={() => setSelectedId(pr.id)}
                    >
                      <td className="px-lg py-3">{nomClient(pr)}</td>
                      <td className="px-lg py-3">
                        {pr.product?.nom ?? '—'}
                        {Number(pr.quantite) > 1 ? ` ×${pr.quantite}` : ''}
                      </td>
                      <td className="px-lg py-3">{fmtFcfa(pr.product?.prix)}</td>
                      <td className="px-lg py-3 font-semibold">{fmtFcfa(pr.prix_propose)}</td>
                      <td className={`px-lg py-3 ${e != null && e < 0 ? 'text-error' : ''}`}>{e != null ? `${e > 0 ? '+' : ''}${e} %` : '—'}</td>
                      <td className="px-lg py-3">{dateCourte(pr.created_at)}</td>
                      <td className="px-lg py-3 text-right" onClick={(ev) => ev.stopPropagation()}>
                        {pr.statut === "en_attente" ? (
                          <TableRowActions>
                            <button type="button" disabled={busy} className="font-semibold text-success hover:underline disabled:opacity-50" onClick={() => decider(pr, 'accepte')}>
                              {tx("Accepter")}
                            </button>
                            <button type="button" disabled={busy} className="font-semibold text-primary hover:underline disabled:opacity-50" onClick={() => ouvrirContreProposition(pr)}>
                              {tx("Contre-proposer")}
                            </button>
                            <button type="button" disabled={busy} className="font-semibold text-error hover:underline disabled:opacity-50" onClick={() => decider(pr, 'refuse')}>
                              {tx("Refuser")}
                            </button>
                          </TableRowActions>
                        ) : (
                          <span className={`font-semibold ${extractCounterOfferPrice(pr.admin_response) ? 'text-primary' : (STATUT[pr.statut]?.cls ?? '')}`}>
                            {extractCounterOfferPrice(pr.admin_response) ? tx('Contre-proposition') : tx(STATUT[pr.statut]?.label ?? pr.statut)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="p-4 border-t border-gray-100 flex justify-between items-center bg-gray-50">
            <span className="text-xs text-text-secondary">
              {filtered.length === 0
                ? tx("Aucune proposition")
                : `Affichage de ${(current - 1) * PER_PAGE + 1} à ${Math.min(current * PER_PAGE, filtered.length)} sur ${filtered.length} propositions`}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={current <= 1}
                onClick={() => setPage(current - 1)}
                className="p-1.5 rounded bg-bg-card border border-gray-200 hover:bg-gray-100 transition-colors disabled:text-gray-400 disabled:cursor-not-allowed"
              >
                <MIcon name="chevron_left" className="text-[18px]" />
              </button>
              <button
                type="button"
                disabled={current >= pages}
                onClick={() => setPage(current + 1)}
                className="p-1.5 rounded bg-bg-card border border-gray-200 hover:bg-gray-100 transition-colors disabled:text-gray-400 disabled:cursor-not-allowed"
              >
                <MIcon name="chevron_right" className="text-[18px]" />
              </button>
            </div>
          </div>
        </div>
        {selected && (
          <aside className="fixed inset-0 z-[60] flex w-full flex-col gap-4 overflow-y-auto bg-black/50 p-4 lg:static lg:z-auto lg:w-[320px] lg:shrink-0 lg:bg-transparent lg:p-0">
            <div className="flex flex-col gap-4 rounded-2xl border border-gray-200 bg-bg-card p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-text-main">{tx("Détail de la proposition")}</h2>
                <button type="button" className="rounded-lg p-1 text-text-secondary lg:hidden" aria-label={tx("Fermer")} onClick={() => setSelectedId(null)}>
                  <MIcon name="close" />
                </button>
              </div>
              <div className="rounded-xl overflow-hidden aspect-[4/3] bg-gray-100 flex items-center justify-center">
                <ImageWithFallback
                  src={selImage}
                  alt={selected.product?.nom ?? 'Produit'}
                  className="h-full w-full object-cover"
                  fallback={<MIcon name="image" className="text-4xl text-gray-300" />}
                />
              </div>
              <div>
                <h3 className="text-base font-bold">{selected.product?.nom ?? '—'}</h3>
                <p className="text-xs text-text-secondary uppercase font-medium tracking-wider mt-0.5">Catégorie : {selCat ?? '—'}</p>
              </div>
              <div className="h-px bg-gray-100 w-full"></div>
              <div>
                <h4 className="text-xs font-bold text-text-secondary uppercase mb-3 tracking-widest">{tx("Négociation")}</h4>
                <div className="space-y-4">
                  <div className="flex gap-3 relative">
                    <div className="absolute left-1.5 top-5 bottom-0 w-0.5 bg-gray-100"></div>
                    <div className="h-3 w-3 rounded-full bg-success ring-4 ring-success-light z-10 mt-1"></div>
                    <div className="flex flex-col">
                      <span className="text-xs font-medium">
                        {nomClient(selected)} a proposé {fmtFcfa(selected.prix_propose)}
                        {Number(selected.quantite) > 1 ? ` (×${selected.quantite})` : ''}
                      </span>
                      <span className="text-[10px] text-text-secondary">{dateCourte(selected.created_at)}</span>
                    </div>
                  </div>
                  <div className="flex gap-3 relative">
                    <div className="absolute left-1.5 top-5 bottom-0 w-0.5 bg-gray-100"></div>
                    <div className="h-3 w-3 rounded-full bg-gray-300 z-10 mt-1"></div>
                    <div className="flex flex-col">
                      <span className="text-xs font-medium">{tx("Prix vendeur :")} {fmtFcfa(selected.product?.prix)}</span>
                      <span className="text-[10px] text-text-secondary">{tx("Prix minimum :")} {fmtFcfa(selected.product?.prix_minimum)}</span>
                    </div>
                  </div>
                  <div className="flex gap-3">
                    <div className="h-3 w-3 rounded-full bg-primary ring-4 ring-primary-tint z-10 mt-1"></div>
                    <div className="flex flex-col">
                      <span className={`text-xs font-bold ${selEnAttente ? 'text-primary' : (STATUT[selected.statut]?.cls ?? '')}`}>
                        {selEnAttente ? tx("En attente de validation admin") : tx(STATUT[selected.statut]?.label ?? selected.statut)}
                      </span>
                      <span className="text-[10px] text-text-secondary">
                        {selEnAttente ? tx("maintenant") : [selected.admin_response, selected.responded_at ? heure(selected.responded_at) : null].filter(Boolean).join(' · ') || '—'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="bg-bg-card rounded-2xl p-5 shadow-sm border border-gray-200 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-text-secondary uppercase tracking-widest">{tx("Historique client")}</h4>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-gray-50 rounded-lg p-2.5 flex flex-col">
                  <span className="text-xl font-bold">{histo?.total ?? '—'}</span>
                  <span className="text-[10px] text-text-secondary">{tx("propositions faites")}</span>
                </div>
                <div className="bg-gray-50 rounded-lg p-2.5 flex flex-col">
                  <span className="text-xl font-bold text-success-dark">{histo?.taux != null ? `${histo.taux}%` : '—'}</span>
                  <span className="text-[10px] text-text-secondary">{tx("taux d'acceptation")}</span>
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-2 mt-auto">
              <div className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2">
                <p className="text-xs font-bold uppercase tracking-widest text-text-secondary">
                  {tx("Point de repère du client")}
                </p>
                <p className="mt-1 text-sm text-text-main">
                  {(() => {
                    const lieu = landmarkFromProposal(selected);
                    if (!lieu) return tx("Choisi par le client. Cette proposition ne contient pas encore de point de repère.");
                    return lieu.zoneNom ? `${lieu.zoneNom} — ${lieu.nom}` : lieu.nom;
                  })()}
                </p>
              </div>
              {selEnAttente ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => decider(selected, 'accepte')}
                    className="w-full py-3 bg-success hover:bg-success-dark text-white rounded-xl font-bold text-sm transition-all shadow-lg shadow-success/20 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <MIcon name="check_circle" className="text-[18px]" />
                    Accepter ce prix
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="w-full py-3 bg-bg-card border-2 border-primary text-primary hover:bg-primary-tint rounded-xl font-bold text-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    onClick={() => ouvrirContreProposition(selected)}
                  >
                    <MIcon name="edit" className="text-[18px]" />
                    {tx("Contre-proposer")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => refuserEtNotifier(selected)}
                    className="w-full py-3 bg-error-light text-error-dark border border-error-dark/20 hover:bg-error-dark hover:text-white rounded-xl font-bold text-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <MIcon name="cancel" className="text-[18px]" />
                    Refuser et notifier
                  </button>
                </>
              ) : (
                <div className="rounded-xl border border-gray-200 bg-bg-secondary px-3 py-3 text-center">
                  <span className={`text-sm font-bold ${extractCounterOfferPrice(selected.admin_response) ? 'text-primary' : (STATUT[selected.statut]?.cls ?? '')}`}>
                    {extractCounterOfferPrice(selected.admin_response) ? tx('Contre-proposition envoyée') : tx(STATUT[selected.statut]?.label ?? selected.statut)}
                  </span>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {counterModal && (
        <DialogFrame
          icon="edit"
          title={tr('Contre-proposition au client', 'Counter-offer to customer')}
          maxWidth="28rem"
          disabled={busy}
          onClose={() => setCounterModal(null)}
          footer={
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setCounterModal(null)}
                className={DIALOG_CANCEL_BTN_CLASS}
              >
                {tx('Annuler')}
              </button>
              <button
                type="submit"
                form="admin-counter-offer-form"
                disabled={busy}
                className={DIALOG_PRIMARY_BTN_CLASS}
              >
                {busy ? tx('Envoi…') : tr('Envoyer la contre-proposition', 'Send counter-offer')}
              </button>
            </>
          }
        >
          <form id="admin-counter-offer-form" onSubmit={envoyerContreProposition} className="space-y-4">
            <div className="rounded-xl border border-border-default bg-bg-secondary p-3 text-xs space-y-1">
              <p className="font-bold text-text-main text-sm">{counterModal.product?.nom ?? '—'}</p>
              <p className="text-text-secondary">
                {tx('Client')} : <span className="font-semibold text-text-main">{nomClient(counterModal)}</span>
              </p>
              <p className="text-text-secondary">
                {tx('Offre client')} : <span className="font-semibold text-text-main">{fmtFcfa(counterModal.prix_propose)}</span>
                {' · '}
                {tx('Prix vendeur :')} <span className="font-semibold text-text-main">{fmtFcfa(counterModal.product?.prix)}</span>
                {' · '}
                {tx('Prix minimum :')} <span className="font-semibold text-text-main">{fmtFcfa(counterModal.product?.prix_minimum)}</span>
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-text-secondary" htmlFor="admin-counter-price">
                {tr('Montant contre-proposé (FCFA)', 'Counter-offer amount (FCFA)')}
              </label>
              <input
                id="admin-counter-price"
                type="number"
                min={1}
                value={counterPrice}
                onChange={(e) => {
                  setCounterPrice(e.target.value);
                  setCounterError('');
                }}
                required
                className="w-full rounded-lg border border-border-default bg-bg-card px-3 py-2 text-sm font-bold text-text-main focus:border-primary outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-text-secondary" htmlFor="admin-counter-note">
                {tr('Message au client (optionnel)', 'Message to customer (optional)')}
              </label>
              <textarea
                id="admin-counter-note"
                rows={2}
                value={counterNote}
                onChange={(e) => setCounterNote(e.target.value)}
                placeholder={tr('Ex: Dernier prix possible pour cette qualité.', 'Ex: Best possible price for this batch.')}
                className="w-full rounded-lg border border-border-default bg-bg-card px-3 py-2 text-sm text-text-main focus:border-primary outline-none"
              />
            </div>
            {counterError && (
              <p className="rounded-lg border border-error/20 bg-error-light p-2.5 text-xs font-semibold text-error-dark">
                {counterError}
              </p>
            )}
          </form>
        </DialogFrame>
      )}
    </AdminLayout>
  );
}
