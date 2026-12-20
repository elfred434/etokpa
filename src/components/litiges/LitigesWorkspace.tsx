// Espace unifié de gestion des litiges (client, livreur, manager, admin).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import MIcon from '../shared/MIcon';
import EmptyState from '../shared/EmptyState';
import ApiErrorState from '../shared/ApiErrorState';
import LoadingState from '../shared/LoadingState';
import Pagination from '../shared/Pagination';
import { ordersApi } from '../../services/api';
import {
  formatLitigePersonne,
  litigesApi,
  unwrapLitigePaginator,
  type ApiLitigeDetail,
  type ApiLitigeItem,
  type ApiLitigeSummary,
  type LitigeStatut,
} from '../../services/api/litiges';
import { alertApiError, extractApiError, formatApiError } from '../../utils/apiError';
import { tr, tx } from '../../i18n/tx';
import { silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';

export type LitigeWorkspaceMode = 'client' | 'livreur' | 'manager' | 'admin';

interface EligibleOrder {
  id: number;
  montant_total?: number;
  created_at?: string;
  statut?: string;
  livreur?: { id?: number; nom_complet?: string } | null;
}

interface LitigesWorkspaceProps {
  mode: LitigeWorkspaceMode;
  title?: string;
  subtitle?: string;
  initialCommandeId?: number;
}

const STATUT_TABS: Array<{ value: '' | LitigeStatut; labelFr: string; labelEn: string }> = [
  { value: '', labelFr: 'Tous', labelEn: 'All' },
  { value: 'attente_declaration_livreur', labelFr: 'Attente livreur', labelEn: 'Awaiting rider' },
  { value: 'en_mediation', labelFr: 'En médiation', labelEn: 'In mediation' },
  { value: 'resolu', labelFr: 'Résolus', labelEn: 'Resolved' },
  { value: 'rejete', labelFr: 'Rejetés', labelEn: 'Rejected' },
];

const STATUT_META: Record<LitigeStatut, { labelFr: string; labelEn: string; badgeClass: string; icon: string }> = {
  attente_declaration_livreur: {
    labelFr: 'En attente livreur',
    labelEn: 'Awaiting rider',
    badgeClass: 'bg-amber-light text-amber-text border-amber',
    icon: 'hourglass_top',
  },
  en_mediation: {
    labelFr: 'En médiation',
    labelEn: 'In mediation',
    badgeClass: 'bg-primary-tint text-primary border-primary/30',
    icon: 'forum',
  },
  resolu: {
    labelFr: 'Résolu',
    labelEn: 'Resolved',
    badgeClass: 'bg-success-light text-success-dark border-success',
    icon: 'verified',
  },
  rejete: {
    labelFr: 'Rejeté',
    labelEn: 'Rejected',
    badgeClass: 'bg-error-light text-error-dark border-error/30',
    icon: 'cancel',
  },
};

const ITEM_TYPE_LABEL: Record<string, { fr: string; en: string; badge: string }> = {
  declaration: { fr: 'Déclaration', en: 'Statement', badge: 'bg-amber-light text-amber-text' },
  preuve: { fr: 'Preuve', en: 'Evidence', badge: 'bg-primary-tint text-primary' },
  message: { fr: 'Message', en: 'Message', badge: 'bg-bg-secondary text-on-surface' },
  decision: { fr: 'Décision', en: 'Decision', badge: 'bg-success-light text-success-dark' },
  systeme: { fr: 'Système', en: 'System', badge: 'bg-bg-secondary text-text-secondary' },
};

function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('fr-FR');
}

function fmtSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export default function LitigesWorkspace({
  mode,
  title,
  subtitle,
  initialCommandeId,
}: LitigesWorkspaceProps) {
  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const prevTickRef = useRef(refreshTick);

  const [statutFilter, setStatutFilter] = useState<'' | LitigeStatut>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [litiges, setLitiges] = useState<ApiLitigeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ApiLitigeDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'dossier' | 'snapshot'>('dossier');

  // Client create dispute form
  const [showCreateForm, setShowCreateForm] = useState(Boolean(initialCommandeId && mode === 'client'));
  const [eligibleOrders, setEligibleOrders] = useState<EligibleOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [createOrderId, setCreateOrderId] = useState<string>(initialCommandeId ? String(initialCommandeId) : '');
  const [createTitre, setCreateTitre] = useState('');
  const [createDeclaration, setCreateDeclaration] = useState('');
  const [createFiles, setCreateFiles] = useState<File[]>([]);
  const [creating, setCreating] = useState(false);

  // Livreur declaration form
  const [livreurDecl, setLivreurDecl] = useState('');
  const [savingDecl, setSavingDecl] = useState(false);

  // Manager mediation & decision
  const [startingMediation, setStartingMediation] = useState(false);
  const [decisionStatut, setDecisionStatut] = useState<'resolu' | 'rejete'>('resolu');
  const [decisionText, setDecisionText] = useState('');
  const [savingDecision, setSavingDecision] = useState(false);

  // Item composer (preuve / message)
  const [itemType, setItemType] = useState<'message' | 'preuve'>('preuve');
  const [itemText, setItemText] = useState('');
  const [itemFile, setItemFile] = useState<File | null>(null);
  const [sendingItem, setSendingItem] = useState(false);
  const [downloadingItemId, setDownloadingItemId] = useState<number | null>(null);

  const loadList = useCallback(async (background = false) => {
    if (typeof litigesApi?.list !== 'function') {
      setLoading(false);
      return;
    }
    if (!background && !silentRefreshActive()) setLoading(true);
    if (!background) setListError(null);
    try {
      const res = await litigesApi.list({ statut: statutFilter, page });
      const { rows, lastPage: lp, total: tot } = unwrapLitigePaginator<ApiLitigeSummary>(res);
      setLitiges(rows);
      setLastPage(lp);
      setTotal(tot);
      setListError(null);

      if (initialCommandeId && mode === 'client') {
        const existing = rows.find((l) => Number(l.commande_id) === Number(initialCommandeId));
        if (existing) {
          setSelectedId(existing.id);
          setShowCreateForm(false);
        }
      } else if (rows.length > 0) {
        setSelectedId((cur) => (cur && rows.some((r) => r.id === cur) ? cur : rows[0].id));
      } else {
        setSelectedId(null);
        setDetail(null);
      }
    } catch (err) {
      if (!background) {
        setListError(alertApiError(err, 'litiges-list'));
      }
    } finally {
      setLoading(false);
    }
  }, [statutFilter, page, initialCommandeId, mode]);

  const loadDetail = useCallback(async (id: number, background = false) => {
    if (!background) {
      setDetailLoading(true);
      setDetailError(null);
    }
    try {
      const d = await litigesApi.get(id);
      setDetail(d);
      setDetailError(null);
      if (d.contact_started_at && d.statut === 'en_mediation') {
        setItemType((prev) => (prev === 'preuve' ? 'message' : prev));
      }
    } catch (err) {
      if (!background) {
        setDetailError(alertApiError(err, 'litige-detail'));
      }
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    const isTick = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    const isBackground = isTick && refreshIsBackground;
    void loadList(isBackground);
  }, [loadList, refreshTick, refreshIsBackground]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    const isTick = prevTickRef.current !== refreshTick;
    void loadDetail(selectedId, isTick && refreshIsBackground);
  }, [selectedId, loadDetail, refreshTick, refreshIsBackground]);

  // Load client's delivered orders for dispute creation
  useEffect(() => {
    if (mode !== 'client' || !showCreateForm) return;
    let alive = true;
    setOrdersLoading(true);
    void (async () => {
      try {
        const res = await ordersApi.getOrders(1, 'livre');
        const raw = Array.isArray((res as { data?: unknown })?.data)
          ? ((res as { data: unknown[] }).data)
          : Array.isArray(res)
            ? res
            : [];
        const list = raw
          .map((row: any) => (row?.data ?? row) as EligibleOrder)
          .filter((o) => o && o.id && o.statut === 'livre' && o.livreur?.id != null);
        if (!alive) return;
        setEligibleOrders(list);
        if (initialCommandeId && list.some((o) => Number(o.id) === Number(initialCommandeId))) {
          setCreateOrderId(String(initialCommandeId));
        } else if (!createOrderId && list.length > 0) {
          setCreateOrderId(String(list[0].id));
        }
      } catch {
        if (alive) setEligibleOrders([]);
      } finally {
        if (alive) setOrdersLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode, showCreateForm, initialCommandeId, createOrderId]);

  const filteredLitiges = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return litiges;
    return litiges.filter((l) => {
      const hay = [
        `#${l.id}`,
        `#lit-${l.id}`,
        `#${l.commande_id}`,
        l.titre,
        formatLitigePersonne(l.client),
        formatLitigePersonne(l.livreur),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [litiges, searchQuery]);

  const handleCreateFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (picked.length + createFiles.length > 5) {
      toast.error(tr('Maximum 5 fichiers de preuve autorisés.', 'Maximum 5 evidence files allowed.'));
    }
    setCreateFiles((prev) => [...prev, ...picked].slice(0, 5));
    e.target.value = '';
  };

  const handleCreateLitige = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const commandeId = Number(createOrderId);
    if (!Number.isFinite(commandeId) || commandeId <= 0) {
      toast.error(tr('Veuillez sélectionner une commande livrée.', 'Please select a delivered order.'));
      return;
    }
    if (createDeclaration.trim().length < 10) {
      toast.error(tr('Votre déclaration doit contenir au moins 10 caractères.', 'Your statement must be at least 10 characters.'));
      return;
    }
    setCreating(true);
    try {
      const created = await litigesApi.create({
        commande_id: commandeId,
        titre: createTitre.trim() || undefined,
        declaration: createDeclaration.trim(),
        preuves: createFiles,
      });
      toast.success(tr('Litige ouvert et enregistré.', 'Dispute opened and saved.'));
      setShowCreateForm(false);
      setCreateTitre('');
      setCreateDeclaration('');
      setCreateFiles([]);
      setSelectedId(created.id);
      setDetail(created);
      await loadList(true);
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setCreating(false);
    }
  };

  const handleLivreurDeclaration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || savingDecl) return;
    if (livreurDecl.trim().length < 10) {
      toast.error(tr('La déclaration doit contenir au moins 10 caractères.', 'Statement must be at least 10 characters.'));
      return;
    }
    setSavingDecl(true);
    try {
      const updated = await litigesApi.addLivreurDeclaration(detail.id, livreurDecl.trim());
      setDetail(updated);
      setLivreurDecl('');
      toast.success(tr('Déclaration enregistrée.', 'Statement recorded.'));
      await loadList(true);
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setSavingDecl(false);
    }
  };

  const handleStartMediation = async () => {
    if (!detail || startingMediation) return;
    setStartingMediation(true);
    try {
      const updated = await litigesApi.startMediation(detail.id);
      setDetail(updated);
      setItemType('message');
      toast.success(tr('Médiation ouverte : la messagerie avec les parties est active.', 'Mediation started: group messaging is now enabled.'));
      await loadList(true);
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setStartingMediation(false);
    }
  };

  const handleDecide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || savingDecision) return;
    if (decisionText.trim().length < 5) {
      toast.error(tr('La décision doit contenir au moins 5 caractères.', 'Decision must be at least 5 characters.'));
      return;
    }
    setSavingDecision(true);
    try {
      const updated = await litigesApi.decide(detail.id, {
        statut: decisionStatut,
        decision: decisionText.trim(),
      });
      setDetail(updated);
      setDecisionText('');
      toast.success(tr('Décision enregistrée et litige clôturé.', 'Decision recorded and dispute closed.'));
      await loadList(true);
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setSavingDecision(false);
    }
  };

  const handleSendItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || sendingItem) return;
    if (!itemText.trim() && !itemFile) {
      toast.error(tr('Ajoutez un message ou une pièce jointe.', 'Please add text or an attachment.'));
      return;
    }
    setSendingItem(true);
    try {
      const createdItem = await litigesApi.addItem(detail.id, {
        type: itemType,
        contenu: itemText.trim() || undefined,
        fichier: itemFile,
      });
      setDetail((cur) =>
        cur
          ? {
              ...cur,
              items: [...(cur.items ?? []), createdItem],
            }
          : cur,
      );
      setItemText('');
      setItemFile(null);
      toast.success(
        itemType === 'message'
          ? tr('Message envoyé.', 'Message sent.')
          : tr('Preuve ajoutée au dossier.', 'Evidence added to dossier.'),
      );
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setSendingItem(false);
    }
  };

  const handleDownloadAttachment = async (item: ApiLitigeItem) => {
    if (!item.fichier || downloadingItemId === item.id) return;
    setDownloadingItemId(item.id);
    try {
      const blob = await litigesApi.downloadItem(item.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = item.fichier.nom || `preuve-${item.id}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setDownloadingItemId(null);
    }
  };

  const isClosed = detail ? detail.statut === 'resolu' || detail.statut === 'rejete' : false;
  const messagingUnlocked = Boolean(detail?.contact_started_at);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h2 font-h2 font-bold text-on-surface">
            {title ?? tx('Gestion des Litiges & Réclamations')}
          </h1>
          <p className="mt-1 text-label text-text-secondary">
            {subtitle ??
              (mode === 'client'
                ? tr('Signalez un problème sur une commande livrée et échangez avec le livreur et le gestionnaire.', 'Report an issue on a delivered order and communicate with the rider and zone manager.')
                : mode === 'livreur'
                  ? tr('Consultez vos litiges, soumettez votre déclaration obligatoire et participez à la médiation.', 'View your disputes, submit your mandatory statement, and join mediation.')
                  : tr('Instruisez les litiges, ouvrez la médiation après déclaration du livreur et rendez votre décision.', 'Review disputes, open mediation after the rider statement, and record decisions.'))}
          </p>
        </div>
        {mode === 'client' && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-label font-bold text-white shadow-sm hover:bg-primary-hover cursor-pointer"
          >
            <MIcon name={showCreateForm ? 'close' : 'add_circle'} className="text-[18px]" />
            {showCreateForm ? tx('Fermer') : tr('Ouvrir un litige', 'Open a dispute')}
          </button>
        )}
      </div>

      {/* Formulaire client d'ouverture de litige */}
      {mode === 'client' && showCreateForm && (
        <form
          onSubmit={handleCreateLitige}
          className="space-y-4 rounded-xl border border-primary/30 bg-bg-card p-lg shadow-sm"
        >
          <div className="flex items-center gap-2 text-primary">
            <MIcon name="gavel" />
            <h2 className="text-h3 font-bold">{tr('Signaler un litige sur une commande livrée', 'Open a dispute on a delivered order')}</h2>
          </div>

          {ordersLoading ? (
            <p className="text-label text-text-secondary">{tr('Chargement de vos commandes livrées…', 'Loading delivered orders…')}</p>
          ) : eligibleOrders.length === 0 ? (
            <div className="rounded-lg border border-border-default bg-bg-secondary p-4 text-label text-text-secondary">
              {tr('Aucune commande livrée avec livreur assigné n’est disponible pour ouvrir un litige.', 'No delivered order with an assigned rider is eligible for a dispute.')}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="block text-label font-semibold text-on-surface">
                  <span>{tr('Commande livrée concernée', 'Delivered order')} *</span>
                  <select
                    required
                    value={createOrderId}
                    onChange={(e) => setCreateOrderId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-border-default bg-bg-app px-3 py-2 text-label"
                  >
                    <option value="">{tr('Choisir une commande…', 'Select an order…')}</option>
                    {eligibleOrders.map((o) => (
                      <option key={o.id} value={String(o.id)}>
                        #{o.id} · {Number(o.montant_total ?? 0).toLocaleString('fr-FR')} FCFA
                        {o.livreur?.nom_complet ? ` · ${o.livreur.nom_complet}` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-label font-semibold text-on-surface">
                  <span>{tr('Objet / Titre (optionnel)', 'Title (optional)')}</span>
                  <input
                    type="text"
                    maxLength={255}
                    value={createTitre}
                    onChange={(e) => setCreateTitre(e.target.value)}
                    placeholder={tr('Ex: Articles endommagés à la réception', 'Ex: Damaged items upon delivery')}
                    className="mt-1.5 w-full rounded-lg border border-border-default bg-bg-app px-3 py-2 text-label"
                  />
                </label>
              </div>

              <label className="block text-label font-semibold text-on-surface">
                <span>{tr('Déclaration détaillée (minimum 10 caractères)', 'Detailed statement (min 10 chars)')} *</span>
                <textarea
                  required
                  minLength={10}
                  maxLength={5000}
                  rows={4}
                  value={createDeclaration}
                  onChange={(e) => setCreateDeclaration(e.target.value)}
                  placeholder={tr('Expliquez précisément ce qui s’est passé lors de la livraison…', 'Describe clearly what happened during delivery…')}
                  className="mt-1.5 w-full rounded-lg border border-border-default bg-bg-app p-3 text-label"
                />
              </label>

              <div>
                <label className="block text-label font-semibold text-on-surface">
                  <span>{tr('Preuves facultatives (JPG, PNG, WEBP, PDF · max 5 fichiers · 10 Mo/fichier)', 'Optional evidence (JPG, PNG, WEBP, PDF · max 5 files · 10 MB/file)')}</span>
                  <input
                    type="file"
                    multiple
                    accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                    onChange={handleCreateFilesChange}
                    className="mt-1.5 block w-full text-xs text-text-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-primary-tint file:px-3 file:py-1.5 file:font-semibold file:text-primary"
                  />
                </label>
                {createFiles.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {createFiles.map((f, idx) => (
                      <li
                        key={`${f.name}-${idx}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border-default bg-bg-secondary px-3 py-1 text-xs"
                      >
                        <MIcon name="attach_file" className="text-[14px] text-primary" />
                        <span className="max-w-[180px] truncate">{f.name}</span>
                        <button
                          type="button"
                          onClick={() => setCreateFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-error hover:brightness-90 cursor-pointer"
                          aria-label={tx('Supprimer')}
                        >
                          <MIcon name="close" className="text-[14px]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="rounded-lg border border-border-default px-4 py-2 text-label font-semibold text-text-secondary hover:bg-bg-secondary cursor-pointer"
                >
                  {tx('Annuler')}
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-label font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  <MIcon name={creating ? 'sync' : 'send'} className={clsx('text-[16px]', creating && 'animate-spin')} />
                  {creating ? tr('Envoi en cours…', 'Submitting…') : tr('Soumettre le litige', 'Submit dispute')}
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {/* Filtres & recherche */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {STATUT_TABS.map((t) => (
            <button
              key={t.value || 'all'}
              type="button"
              onClick={() => {
                setStatutFilter(t.value);
                setPage(1);
              }}
              className={clsx(
                'rounded-full border px-3 py-1.5 text-label font-semibold transition cursor-pointer',
                statutFilter === t.value
                  ? 'border-primary bg-primary text-white'
                  : 'border-border-default bg-bg-card text-text-secondary hover:border-primary hover:text-primary',
              )}
            >
              {tr(t.labelFr, t.labelEn)}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <MIcon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-text-tertiary" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={tr('Rechercher (#id, commande, nom)…', 'Search (#id, order, name)…')}
            className="w-full rounded-lg border border-border-default bg-bg-card py-2 pl-9 pr-3 text-label"
          />
        </div>
      </div>

      {listError ? (
        <ApiErrorState
          title={tr('Impossible de charger les litiges', 'Unable to load disputes')}
          message={listError}
          onRetry={() => void loadList()}
          className="rounded-xl border border-border-default bg-bg-card"
        />
      ) : loading && litiges.length === 0 ? (
        <LoadingState variant="orders-table" count={4} label={tr('Chargement des litiges…', 'Loading disputes…')} />
      ) : filteredLitiges.length === 0 ? (
        <div className="rounded-xl border border-border-default bg-bg-card p-xl">
          <EmptyState
            icon={<MIcon name="gavel" className="text-4xl text-primary" />}
            title={tr('Aucun litige trouvé', 'No disputes found')}
            description={
              mode === 'client'
                ? tr('Vous n’avez aucun litige enregistré pour ce filtre.', 'You have no disputes matching this filter.')
                : tr('Aucun dossier de litige à afficher pour le moment.', 'No dispute cases to display right now.')
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Colonne liste */}
          <div className="space-y-3 xl:col-span-5">
            <p className="text-xs font-semibold text-text-secondary">
              {total} {tr('dossier(s)', 'case(s)')}
            </p>
            {filteredLitiges.map((item) => {
              const meta = STATUT_META[item.statut] ?? STATUT_META.attente_declaration_livreur;
              const active = selectedId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={clsx(
                    'w-full rounded-xl border p-4 text-left transition cursor-pointer',
                    active
                      ? 'border-primary bg-primary-tint shadow-sm ring-1 ring-primary'
                      : 'border-border-default bg-bg-card hover:border-primary',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-label font-bold text-on-surface">
                      #LIT-{item.id} <span className="font-normal text-text-secondary">· Cde #{item.commande_id}</span>
                    </span>
                    <span className={clsx('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold', meta.badgeClass)}>
                      <MIcon name={meta.icon} className="text-[13px]" />
                      {tr(meta.labelFr, meta.labelEn)}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-1 text-sm font-semibold text-on-surface">{item.titre}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
                    <span>
                      {formatLitigePersonne(item.client)} vs {formatLitigePersonne(item.livreur)}
                    </span>
                    <span>{fmtDateTime(item.created_at)}</span>
                  </div>
                </button>
              );
            })}
            {lastPage > 1 && <Pagination page={page} pageCount={lastPage} onChange={setPage} className="pt-2" />}
          </div>

          {/* Colonne dossier détaillé */}
          <div className="xl:col-span-7">
            {detailLoading && !detail ? (
              <div className="rounded-xl border border-border-default bg-bg-card p-xl text-center text-label text-text-secondary">
                {tr('Chargement du dossier…', 'Loading dossier…')}
              </div>
            ) : detailError && !detail ? (
              <ApiErrorState
                title={tr('Impossible d’ouvrir le dossier', 'Unable to open dossier')}
                message={detailError}
                onRetry={() => selectedId && void loadDetail(selectedId)}
                className="rounded-xl border border-border-default bg-bg-card"
              />
            ) : !detail ? (
              <div className="rounded-xl border border-border-default bg-bg-card p-xl text-center text-label text-text-secondary">
                {tr('Sélectionnez un litige pour afficher son dossier complet.', 'Select a dispute to view its full dossier.')}
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
                {/* En-tête dossier */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-default pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-primary">
                        #LIT-{detail.id} · {tx('Commande')} #{detail.commande_id}
                      </span>
                      <span
                        className={clsx(
                          'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold',
                          (STATUT_META[detail.statut] ?? STATUT_META.attente_declaration_livreur).badgeClass,
                        )}
                      >
                        <MIcon name={(STATUT_META[detail.statut] ?? STATUT_META.attente_declaration_livreur).icon} className="text-[14px]" />
                        {tr(
                          (STATUT_META[detail.statut] ?? STATUT_META.attente_declaration_livreur).labelFr,
                          (STATUT_META[detail.statut] ?? STATUT_META.attente_declaration_livreur).labelEn,
                        )}
                      </span>
                    </div>
                    <h2 className="mt-1 text-h3 font-bold text-on-surface">{detail.titre}</h2>
                    <p className="mt-1 text-xs text-text-secondary">
                      {tr('Ouvert le', 'Opened on')} {fmtDateTime(detail.created_at)}
                      {detail.contact_started_at ? ` · ${tr('Médiation ouverte le', 'Mediation started')} ${fmtDateTime(detail.contact_started_at)}` : ''}
                      {detail.resolved_at ? ` · ${tr('Clôturé le', 'Closed')} ${fmtDateTime(detail.resolved_at)}` : ''}
                    </p>
                  </div>

                  <div className="flex rounded-lg border border-border-default bg-bg-secondary p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setDetailTab('dossier')}
                      className={clsx(
                        'rounded-md px-3 py-1.5 cursor-pointer',
                        detailTab === 'dossier' ? 'bg-bg-card text-primary shadow-xs' : 'text-text-secondary',
                      )}
                    >
                      {tr('Dossier & Médiation', 'Dossier & Mediation')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailTab('snapshot')}
                      className={clsx(
                        'rounded-md px-3 py-1.5 cursor-pointer',
                        detailTab === 'snapshot' ? 'bg-bg-card text-primary shadow-xs' : 'text-text-secondary',
                      )}
                    >
                      {tr('Instantané commande', 'Order snapshot')}
                    </button>
                  </div>
                </div>

                {/* Parties */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {[
                    { role: tr('Client', 'Customer'), person: detail.client, icon: 'person' },
                    { role: tr('Livreur', 'Rider'), person: detail.livreur, icon: 'two_wheeler' },
                    { role: tr('Gestionnaire', 'Manager'), person: detail.gestionnaire, icon: 'supervisor_account' },
                  ].map((p) => (
                    <div key={p.role} className="rounded-lg border border-border-default bg-bg-secondary p-3">
                      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-text-secondary">
                        <MIcon name={p.icon} className="text-[14px] text-primary" />
                        {p.role}
                      </p>
                      <p className="mt-1 text-sm font-semibold text-on-surface">{formatLitigePersonne(p.person)}</p>
                      {p.person?.telephone && (
                        <a
                          href={`tel:${p.person.telephone.replace(/\s/g, '')}`}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          {p.person.telephone}
                        </a>
                      )}
                    </div>
                  ))}
                </div>

                {detailTab === 'snapshot' ? (
                  <div className="space-y-4">
                    {!detail.order_snapshot ? (
                      <p className="text-label text-text-secondary">{tr('Instantané indisponible.', 'Snapshot unavailable.')}</p>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="rounded-lg border border-border-default p-3 text-xs">
                            <p className="font-bold text-on-surface">{tr('Commande', 'Order')} #{detail.order_snapshot.commande?.id}</p>
                            <p className="mt-1 text-text-secondary">
                              {tr('Montant total :', 'Total:')} <strong>{Number(detail.order_snapshot.commande?.montant_total ?? 0).toLocaleString('fr-FR')} FCFA</strong>
                            </p>
                            <p className="text-text-secondary">
                              {tr('Livraison :', 'Delivery fee:')} {Number(detail.order_snapshot.commande?.frais_livraison ?? 0).toLocaleString('fr-FR')} FCFA
                            </p>
                            {detail.order_snapshot.lieu && (
                              <p className="mt-1 text-text-secondary">
                                {detail.order_snapshot.lieu.zone ? `${detail.order_snapshot.lieu.zone} · ` : ''}
                                {detail.order_snapshot.lieu.nom}
                              </p>
                            )}
                          </div>
                          <div className="rounded-lg border border-border-default p-3 text-xs">
                            <p className="font-bold text-on-surface">{tr('Paiement', 'Payment')}</p>
                            {detail.order_snapshot.paiement ? (
                              <>
                                <p className="mt-1 text-text-secondary">
                                  {detail.order_snapshot.paiement.methode} · {detail.order_snapshot.paiement.statut}
                                </p>
                                <p className="font-semibold text-on-surface">
                                  {Number(detail.order_snapshot.paiement.montant ?? 0).toLocaleString('fr-FR')} FCFA
                                </p>
                              </>
                            ) : (
                              <p className="mt-1 text-text-secondary">—</p>
                            )}
                          </div>
                        </div>

                        {(detail.order_snapshot.articles ?? []).length > 0 && (
                          <div className="rounded-lg border border-border-default p-3">
                            <p className="mb-2 text-xs font-bold uppercase text-text-secondary">{tr('Articles livrés', 'Delivered items')}</p>
                            <ul className="space-y-1.5 text-xs">
                              {detail.order_snapshot.articles!.map((art) => (
                                <li key={art.id} className="flex justify-between gap-2 border-b border-border-default/60 pb-1 last:border-0 last:pb-0">
                                  <span>{art.nom || `#${art.product_id ?? art.id}`} × {art.quantite}</span>
                                  <span className="font-semibold">{(Number(art.prix_unitaire) * Number(art.quantite)).toLocaleString('fr-FR')} FCFA</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {(detail.order_snapshot.chronologie ?? []).length > 0 && (
                          <div className="rounded-lg border border-border-default p-3">
                            <p className="mb-2 text-xs font-bold uppercase text-text-secondary">{tr('Chronologie GPS & Audit', 'GPS & Audit timeline')}</p>
                            <ul className="max-h-60 space-y-2 overflow-y-auto text-xs">
                              {detail.order_snapshot.chronologie!.map((ev, idx) => (
                                <li key={idx} className="flex items-start justify-between gap-2 border-b border-border-default/50 pb-1.5 last:border-0">
                                  <div>
                                    <span className="font-semibold text-on-surface">
                                      {ev.type === 'position_livreur'
                                        ? `GPS (${ev.statut ?? 'en_cours'}) : ${ev.latitude}, ${ev.longitude}`
                                        : `${ev.action ?? 'Action'} · ${ev.ressource ?? ''}`}
                                    </span>
                                  </div>
                                  <span className="shrink-0 text-text-tertiary">{fmtDateTime(ev.date)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Déclarations */}
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="rounded-lg border border-border-default p-3.5">
                        <p className="text-xs font-bold uppercase text-text-secondary">{tr('Déclaration du client', 'Customer statement')}</p>
                        <p className="mt-1.5 whitespace-pre-line text-sm text-on-surface">{detail.declaration_client}</p>
                      </div>

                      <div className="rounded-lg border border-border-default p-3.5">
                        <p className="text-xs font-bold uppercase text-text-secondary">{tr('Déclaration du livreur', 'Rider statement')}</p>
                        {detail.declaration_livreur ? (
                          <p className="mt-1.5 whitespace-pre-line text-sm text-on-surface">{detail.declaration_livreur}</p>
                        ) : mode === 'livreur' && !isClosed ? (
                          <form onSubmit={handleLivreurDeclaration} className="mt-2 space-y-2">
                            <textarea
                              required
                              minLength={10}
                              maxLength={5000}
                              rows={3}
                              value={livreurDecl}
                              onChange={(e) => setLivreurDecl(e.target.value)}
                              placeholder={tr('Votre version des faits (obligatoire avant médiation, min. 10 caractères)…', 'Your statement (required before mediation, min 10 chars)…')}
                              className="w-full rounded-lg border border-border-default bg-bg-app p-2.5 text-xs"
                            />
                            <button
                              type="submit"
                              disabled={savingDecl}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                            >
                              <MIcon name={savingDecl ? 'sync' : 'check'} className={clsx('text-[15px]', savingDecl && 'animate-spin')} />
                              {savingDecl ? tr('Envoi…', 'Saving…') : tr('Envoyer ma déclaration', 'Submit statement')}
                            </button>
                          </form>
                        ) : (
                          <p className="mt-1.5 text-xs italic text-amber-text">
                            {tr('En attente de la déclaration obligatoire du livreur.', 'Waiting for the rider’s mandatory statement.')}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Actions Manager / Admin */}
                    {(mode === 'manager' || mode === 'admin') && !isClosed && (
                      <div className="rounded-xl border border-primary/30 bg-primary-tint/20 p-4 space-y-3">
                        {detail.statut === 'attente_declaration_livreur' && (
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-bold text-on-surface">{tr('Étape suivante : ouvrir la médiation', 'Next step: open mediation')}</p>
                              <p className="text-xs text-text-secondary">
                                {detail.declaration_livreur
                                  ? tr('Les deux déclarations sont reçues. Contactez les parties pour activer la messagerie de groupe.', 'Both statements are in. Contact the parties to enable group messaging.')
                                  : tr('La déclaration du livreur est requise avant de pouvoir contacter les parties.', 'The rider statement is required before contacting the parties.')}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={!detail.declaration_livreur || startingMediation}
                              onClick={() => void handleStartMediation()}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                            >
                              <MIcon name={startingMediation ? 'sync' : 'forum'} className={clsx('text-[16px]', startingMediation && 'animate-spin')} />
                              {startingMediation ? tr('Ouverture…', 'Opening…') : tr('Contacter les parties', 'Contact parties')}
                            </button>
                          </div>
                        )}

                        {detail.statut === 'en_mediation' && (
                          <form onSubmit={handleDecide} className="space-y-3">
                            <p className="text-sm font-bold text-on-surface">{tr('Rendre une décision de clôture', 'Record final decision')}</p>
                            <div className="flex flex-wrap gap-3">
                              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                                <input
                                  type="radio"
                                  name="decision_statut"
                                  checked={decisionStatut === 'resolu'}
                                  onChange={() => setDecisionStatut('resolu')}
                                />
                                <span className="text-success-dark">{tr('Résoudre (en faveur du client / accord)', 'Resolve')}</span>
                              </label>
                              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                                <input
                                  type="radio"
                                  name="decision_statut"
                                  checked={decisionStatut === 'rejete'}
                                  onChange={() => setDecisionStatut('rejete')}
                                />
                                <span className="text-error">{tr('Rejeter la réclamation', 'Reject')}</span>
                              </label>
                            </div>
                            <textarea
                              required
                              minLength={5}
                              maxLength={5000}
                              rows={3}
                              value={decisionText}
                              onChange={(e) => setDecisionText(e.target.value)}
                              placeholder={tr('Motif et décision finale (remboursement, remplacement, rejet argumenté)…', 'Reasoning and final decision…')}
                              className="w-full rounded-lg border border-border-default bg-bg-card p-2.5 text-xs"
                            />
                            <div className="flex justify-end">
                              <button
                                type="submit"
                                disabled={savingDecision}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                              >
                                <MIcon name={savingDecision ? 'sync' : 'gavel'} className={clsx('text-[16px]', savingDecision && 'animate-spin')} />
                                {savingDecision ? tr('Validation…', 'Submitting…') : tr('Valider la décision', 'Submit decision')}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}

                    {/* Décision finale affichée si clôturé */}
                    {detail.decision && (
                      <div className="rounded-xl border border-success bg-success-light p-4">
                        <p className="text-xs font-bold uppercase text-success-dark">{tr('Décision officielle', 'Official decision')}</p>
                        <p className="mt-1 whitespace-pre-line text-sm text-on-surface">{detail.decision}</p>
                      </div>
                    )}

                    {/* Fil d'échanges & preuves */}
                    <div className="space-y-3">
                      <p className="text-xs font-bold uppercase text-text-secondary">
                        {tr('Échanges & Preuves', 'Timeline & Evidence')} ({(detail.items ?? []).length})
                      </p>
                      <div className="max-h-[340px] space-y-2.5 overflow-y-auto pr-1">
                        {(detail.items ?? []).map((it) => {
                          const meta = ITEM_TYPE_LABEL[it.type] ?? ITEM_TYPE_LABEL.message;
                          return (
                            <div key={it.id} className="rounded-lg border border-border-default bg-bg-secondary/40 p-3 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className={clsx('rounded-full px-2 py-0.5 text-[10px] font-bold', meta.badge)}>
                                    {tr(meta.fr, meta.en)}
                                  </span>
                                  {it.sender && (
                                    <span className="font-semibold text-on-surface">{formatLitigePersonne(it.sender)}</span>
                                  )}
                                </div>
                                <span className="text-text-tertiary">{fmtDateTime(it.created_at)}</span>
                              </div>
                              {it.contenu && (
                                <p className="mt-1.5 whitespace-pre-line text-sm text-on-surface">{it.contenu}</p>
                              )}
                              {it.fichier && (
                                <button
                                  type="button"
                                  disabled={downloadingItemId === it.id}
                                  onClick={() => void handleDownloadAttachment(it)}
                                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-border-default bg-bg-card px-3 py-1.5 text-xs font-semibold text-primary hover:border-primary cursor-pointer disabled:opacity-50"
                                >
                                  <MIcon name={downloadingItemId === it.id ? 'sync' : 'download'} className={clsx('text-[15px]', downloadingItemId === it.id && 'animate-spin')} />
                                  <span>{it.fichier.nom}</span>
                                  {it.fichier.taille ? <span className="text-text-tertiary">({fmtSize(it.fichier.taille)})</span> : null}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {!isClosed && (
                        <form onSubmit={handleSendItem} className="space-y-3 rounded-xl border border-border-default bg-bg-secondary p-3.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setItemType('preuve')}
                              className={clsx(
                                'rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer',
                                itemType === 'preuve' ? 'bg-primary text-white' : 'bg-bg-card text-text-secondary border border-border-default',
                              )}
                            >
                              {tr('Ajouter une preuve', 'Add evidence')}
                            </button>
                            <button
                              type="button"
                              disabled={!messagingUnlocked}
                              onClick={() => setItemType('message')}
                              className={clsx(
                                'rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
                                itemType === 'message' ? 'bg-primary text-white' : 'bg-bg-card text-text-secondary border border-border-default',
                              )}
                            >
                              {tr('Envoyer un message', 'Send message')}
                            </button>
                            {!messagingUnlocked && (
                              <span className="text-[11px] text-amber-text">
                                {tr('Messagerie verrouillée avant l’ouverture de la médiation.', 'Messaging locked until mediation opens.')}
                              </span>
                            )}
                          </div>

                          <textarea
                            rows={2}
                            maxLength={5000}
                            value={itemText}
                            onChange={(e) => setItemText(e.target.value)}
                            placeholder={
                              itemType === 'message'
                                ? tr('Écrivez un message aux parties…', 'Write a message to the parties…')
                                : tr('Décrivez votre preuve (optionnel si fichier joint)…', 'Describe your evidence (optional if file attached)…')
                            }
                            className="w-full rounded-lg border border-border-default bg-bg-card p-2.5 text-xs"
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <input
                              type="file"
                              accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                              onChange={(e) => setItemFile(e.target.files?.[0] ?? null)}
                              className="max-w-xs text-xs text-text-secondary file:mr-2 file:rounded-lg file:border-0 file:bg-primary-tint file:px-2.5 file:py-1 file:font-semibold file:text-primary"
                            />
                            <button
                              type="submit"
                              disabled={sendingItem || (itemType === 'message' && !messagingUnlocked)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                            >
                              <MIcon name={sendingItem ? 'sync' : 'send'} className={clsx('text-[15px]', sendingItem && 'animate-spin')} />
                              {sendingItem ? tr('Envoi…', 'Sending…') : tr('Envoyer', 'Send')}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
