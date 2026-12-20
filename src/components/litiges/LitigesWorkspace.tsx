// Espace unifié de gestion des litiges (client, livreur, manager, admin) inspiré du Design System TOKPa Stitch.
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
  type LitigePersonne,
  type LitigeStatut,
} from '../../services/api/litiges';
import { alertApiError, extractApiError, formatApiError } from '../../utils/apiError';
import { tr, tx } from '../../i18n/tx';
import { silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';
import {
  isImageProof,
  LocalFilesPreviewGrid,
  ProofLightboxModal,
  UploadedProofCard,
  UploadedProofsGallery,
  useUploadedImageProofs,
  type LightboxGalleryState,
  type LightboxImage,
} from './LitigeProofPreview';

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

const STATUT_META: Record<
  LitigeStatut,
  {
    labelFr: string;
    labelEn: string;
    badgeClass: string;
    dotClass: string;
    pulse?: boolean;
    icon: string;
    actionHintFr: string;
    actionHintEn: string;
  }
> = {
  attente_declaration_livreur: {
    labelFr: 'En attente livreur',
    labelEn: 'Awaiting rider',
    badgeClass: 'bg-amber-light text-amber-text border-amber',
    dotClass: 'bg-amber-hover',
    pulse: true,
    icon: 'hourglass_top',
    actionHintFr: 'Déclaration requise',
    actionHintEn: 'Statement required',
  },
  en_mediation: {
    labelFr: 'En médiation',
    labelEn: 'In mediation',
    badgeClass: 'bg-info-light text-info-dark border-info',
    dotClass: 'bg-info',
    pulse: true,
    icon: 'forum',
    actionHintFr: 'Médiation active',
    actionHintEn: 'Mediation active',
  },
  resolu: {
    labelFr: 'Résolu',
    labelEn: 'Resolved',
    badgeClass: 'bg-success-light text-success-dark border-success',
    dotClass: 'bg-success',
    icon: 'verified',
    actionHintFr: 'Dossier Clôturé',
    actionHintEn: 'Case closed',
  },
  rejete: {
    labelFr: 'Rejeté',
    labelEn: 'Rejected',
    badgeClass: 'bg-error-light text-error-dark border-error/30',
    dotClass: 'bg-error',
    icon: 'cancel',
    actionHintFr: 'Réclamation rejetée',
    actionHintEn: 'Claim rejected',
  },
};

const ITEM_TYPE_LABEL: Record<
  string,
  { fr: string; en: string; badge: string; dot: string; cardBg: string; titleColor: string }
> = {
  declaration: {
    fr: 'Déclaration',
    en: 'Statement',
    badge: 'bg-amber-light text-amber-text',
    dot: 'bg-amber-hover',
    cardBg: 'bg-amber-light border-amber',
    titleColor: 'text-amber-text',
  },
  preuve: {
    fr: 'Preuve',
    en: 'Evidence',
    badge: 'bg-primary-tint text-primary-dark',
    dot: 'bg-primary-container',
    cardBg: 'bg-primary-tint border-primary/30',
    titleColor: 'text-primary-dark',
  },
  message: {
    fr: 'Message',
    en: 'Message',
    badge: 'bg-info-light text-info-dark',
    dot: 'bg-info',
    cardBg: 'bg-info-light border-info',
    titleColor: 'text-info-dark',
  },
  decision: {
    fr: 'Décision',
    en: 'Decision',
    badge: 'bg-success-light text-success-dark',
    dot: 'bg-success',
    cardBg: 'bg-success-light border-success',
    titleColor: 'text-success-dark',
  },
  systeme: {
    fr: 'Système',
    en: 'System',
    badge: 'bg-bg-secondary text-text-secondary',
    dot: 'bg-text-tertiary',
    cardBg: 'bg-bg-secondary border-border-default',
    titleColor: 'text-text-secondary',
  },
};

function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('fr-FR');
}

function getInitials(p?: LitigePersonne | null): string {
  if (!p) return '—';
  const a = (p.prenom ?? '').trim()[0] ?? '';
  const b = (p.nom ?? '').trim()[0] ?? '';
  const res = `${a}${b}`.toUpperCase();
  return res || '?';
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
  const [sortOrder, setSortOrder] = useState<'priority' | 'newest' | 'oldest'>('priority');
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
  const [showProtocolModal, setShowProtocolModal] = useState(false);

  // Client create dispute form
  const [showCreateForm, setShowCreateForm] = useState(Boolean(initialCommandeId && mode === 'client'));
  const [eligibleOrders, setEligibleOrders] = useState<EligibleOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [createOrderId, setCreateOrderId] = useState<string>(initialCommandeId ? String(initialCommandeId) : '');
  const [createTitre, setCreateTitre] = useState('');
  const [createDeclaration, setCreateDeclaration] = useState('');
  const [createFiles, setCreateFiles] = useState<File[]>([]);
  const createFilesInputRef = useRef<HTMLInputElement | null>(null);
  const [creating, setCreating] = useState(false);

  // Livreur declaration form
  const [livreurDecl, setLivreurDecl] = useState('');
  const [savingDecl, setSavingDecl] = useState(false);

  // Manager mediation & decision
  const [startingMediation, setStartingMediation] = useState(false);
  const [decisionStatut, setDecisionStatut] = useState<'resolu' | 'rejete'>('resolu');
  const [decisionText, setDecisionText] = useState('');
  const [savingDecision, setSavingDecision] = useState(false);

  // Item composer (preuves multiples / message)
  const [itemType, setItemType] = useState<'message' | 'preuve'>('preuve');
  const [itemText, setItemText] = useState('');
  const [itemFiles, setItemFiles] = useState<File[]>([]);
  const itemFileInputRef = useRef<HTMLInputElement | null>(null);
  const [sendingItem, setSendingItem] = useState(false);
  const [downloadingItemId, setDownloadingItemId] = useState<number | null>(null);
  const [lightboxGallery, setLightboxGallery] = useState<LightboxGalleryState | null>(null);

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
        } else if (list.length > 0) {
          setCreateOrderId((prev) => prev || String(list[0].id));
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
  }, [mode, showCreateForm, initialCommandeId]);

  const filteredLitiges = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = !q
      ? litiges
      : litiges.filter((l) => {
          const hay = [
            `#${l.id}`,
            `#lit-${l.id}`,
            `#${l.commande_id}`,
            l.titre,
            formatLitigePersonne(l.client),
            formatLitigePersonne(l.livreur),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        });

    const priorityRank: Record<LitigeStatut, number> = {
      en_mediation: 0,
      attente_declaration_livreur: 1,
      resolu: 2,
      rejete: 3,
    };

    return [...base].sort((a, b) => {
      if (sortOrder === 'priority') {
        const diff = (priorityRank[a.statut] ?? 9) - (priorityRank[b.statut] ?? 9);
        if (diff !== 0) return diff;
      }
      const ta = new Date(a.created_at ?? 0).getTime();
      const tb = new Date(b.created_at ?? 0).getTime();
      return sortOrder === 'oldest' ? ta - tb : tb - ta;
    });
  }, [litiges, searchQuery, sortOrder]);

  const kpiStats = useMemo(() => {
    let awaiting = 0;
    let mediation = 0;
    let resolved = 0;
    let rejected = 0;
    for (const l of litiges) {
      if (l.statut === 'attente_declaration_livreur') awaiting += 1;
      else if (l.statut === 'en_mediation') mediation += 1;
      else if (l.statut === 'resolu') resolved += 1;
      else if (l.statut === 'rejete') rejected += 1;
    }
    return { awaiting, mediation, resolved, rejected, total: Math.max(total, litiges.length) };
  }, [litiges, total]);

  const handleCreateFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (picked.length === 0) return;
    setCreateFiles((prev) => {
      const merged = [...prev, ...picked];
      if (merged.length > 5) {
        toast.error(tr('Maximum 5 fichiers de preuve autorisés.', 'Maximum 5 evidence files allowed.'));
      }
      return merged.slice(0, 5);
    });
  };

  const handleItemFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (picked.length === 0) return;
    setItemFiles((prev) => {
      const merged = [...prev, ...picked];
      if (merged.length > 5) {
        toast.error(tr('Maximum 5 fichiers par envoi.', 'Maximum 5 files per submission.'));
      }
      return merged.slice(0, 5);
    });
  };

  const handleCreateLitige = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const commandeId = Number(createOrderId);
    if (!commandeId) {
      toast.error(tr('Sélectionnez une commande livrée.', 'Select a delivered order.'));
      return;
    }
    if (createDeclaration.trim().length < 10) {
      toast.error(tr('La déclaration doit contenir au moins 10 caractères.', 'Statement must be at least 10 characters.'));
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
      if (createFilesInputRef.current) createFilesInputRef.current.value = '';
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
    if (!itemText.trim() && itemFiles.length === 0) {
      toast.error(tr('Ajoutez un message ou une pièce jointe.', 'Please add text or an attachment.'));
      return;
    }
    setSendingItem(true);
    try {
      const createdItems: ApiLitigeItem[] = [];
      if (itemFiles.length <= 1) {
        const createdItem = await litigesApi.addItem(detail.id, {
          type: itemType,
          contenu: itemText.trim() || undefined,
          fichier: itemFiles[0] ?? null,
        });
        createdItems.push(createdItem);
      } else {
        for (let idx = 0; idx < itemFiles.length; idx += 1) {
          const createdItem = await litigesApi.addItem(detail.id, {
            type: itemType,
            contenu: idx === 0 ? itemText.trim() || undefined : undefined,
            fichier: itemFiles[idx],
          });
          createdItems.push(createdItem);
        }
      }
      setDetail((cur) =>
        cur
          ? {
              ...cur,
              items: [...(cur.items ?? []), ...createdItems],
            }
          : cur,
      );
      setItemText('');
      setItemFiles([]);
      if (itemFileInputRef.current) itemFileInputRef.current.value = '';
      toast.success(
        itemType === 'message'
          ? tr('Message envoyé.', 'Message sent.')
          : createdItems.length > 1
            ? tr(`${createdItems.length} preuves ajoutées au dossier.`, `${createdItems.length} evidence files added.`)
            : tr('Preuve ajoutée au dossier.', 'Evidence added to dossier.'),
      );
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setSendingItem(false);
    }
  };

  const handleDownloadAttachment = useCallback(async (item: ApiLitigeItem) => {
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
  }, [downloadingItemId]);

  const detailItems = detail?.items ?? [];
  const { blobMap, loadingIds } = useUploadedImageProofs(detailItems);

  const uploadedGalleryImages = useMemo<LightboxImage[]>(() => {
    return detailItems
      .filter((it) => it.fichier && isImageProof(it.fichier) && blobMap[it.id])
      .map((it) => ({
        id: it.id,
        src: blobMap[it.id],
        name: it.fichier!.nom,
        size: it.fichier!.taille,
        caption: it.contenu,
        timestamp: it.created_at,
        onDownload: () => void handleDownloadAttachment(it),
      }));
  }, [detailItems, blobMap, handleDownloadAttachment]);

  const isClosed = detail ? detail.statut === 'resolu' || detail.statut === 'rejete' : false;
  const messagingUnlocked = Boolean(detail?.contact_started_at);

  const roleBadgeLabel =
    mode === 'manager'
      ? 'TOKPa Manager'
      : mode === 'admin'
        ? 'TOKPa Admin'
        : mode === 'livreur'
          ? tr('Portail Livreur', 'Rider Portal')
          : tr('Espace Client', 'Customer Portal');

  const activeOrderAmount = detail?.order_snapshot?.commande?.montant_total;

  return (
    <div className="space-y-6">
      {/* Top Management / Dispute Hero Header (Stitch Design System) */}
      <section className="flex flex-col justify-between gap-md rounded-xl border border-border-default bg-bg-card p-lg shadow-sm lg:flex-row lg:items-center">
        <div className="flex flex-col gap-xs">
          <div className="flex flex-wrap items-center gap-sm">
            <span className="inline-flex items-center gap-xs rounded-full bg-primary-container px-sm py-xs text-micro font-bold uppercase tracking-wider text-white">
              <MIcon name={mode === 'manager' || mode === 'admin' ? 'shield' : 'gavel'} className="text-[14px]" />
              {roleBadgeLabel}
            </span>
            <span className="inline-flex items-center gap-xs rounded-full bg-success-light px-sm py-xs text-micro font-semibold text-success-dark">
              <span className="h-2 w-2 animate-pulse rounded-full bg-success" />
              {mode === 'manager' || mode === 'admin'
                ? tr('Centre de Médiation Actif', 'Active Mediation Center')
                : tr('Suivi & Médiation en direct', 'Live Dispute Tracking')}
            </span>
          </div>
          <h1 className="font-h1 text-h1 font-bold tracking-tight text-text-main">
            {title ?? tx('Gestion des Litiges & Réclamations')}
          </h1>
          <p className="font-body text-secondary text-text-secondary">
            {subtitle ??
              (mode === 'client'
                ? tr(
                    'Signalez un problème sur une commande livrée, joignez plusieurs preuves photo/PDF et échangez avec le livreur et le gestionnaire.',
                    'Report an issue on a delivered order, attach multiple photo/PDF proofs, and communicate with the rider and manager.',
                  )
                : mode === 'livreur'
                  ? tr(
                      'Consultez vos litiges, soumettez votre déclaration obligatoire et ajoutez vos preuves lors de la médiation.',
                      'View your disputes, submit your mandatory statement, and attach evidence during mediation.',
                    )
                  : tr(
                      'Arbitrage impartial, inspection multi-preuves, ouverture de la médiation tripartite et décision officielle.',
                      'Impartial arbitration, multi-proof inspection, tripartite mediation, and official resolution.',
                    ))}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm shrink-0">
          <button
            type="button"
            onClick={() => setShowProtocolModal(true)}
            className="inline-flex items-center gap-xs rounded-lg border border-border-default bg-bg-secondary px-md py-sm text-label font-medium text-text-main shadow-xs transition-all hover:bg-border-default cursor-pointer"
          >
            <MIcon name="policy" className="text-[18px] text-text-secondary" />
            <span>{tr('Guide d’arbitrage', 'Arbitration guide')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void loadList(false);
              if (selectedId) void loadDetail(selectedId, false);
            }}
            className="inline-flex items-center gap-xs rounded-lg border border-border-default bg-bg-secondary px-md py-sm text-label font-medium text-text-main shadow-xs transition-all hover:border-primary hover:text-primary cursor-pointer"
          >
            <MIcon name="sync" className={clsx('text-[18px]', loading && 'animate-spin')} />
            <span>{tr('Actualiser le flux', 'Refresh feed')}</span>
          </button>

          {mode === 'client' && (
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-xs rounded-lg bg-primary-container px-md py-sm text-label font-bold text-white shadow-sm transition-all hover:bg-primary-hover active:scale-95 cursor-pointer"
            >
              <MIcon name={showCreateForm ? 'close' : 'add_circle'} className="text-[18px]" />
              <span>{showCreateForm ? tx('Fermer') : tr('Ouvrir un litige', 'Open a dispute')}</span>
            </button>
          )}
        </div>
      </section>

      {/* 4-Column KPI Cards Grid (Stitch Design System) */}
      <section className="grid grid-cols-1 gap-md sm:grid-cols-2 xl:grid-cols-4">
        <div className="group relative flex flex-col justify-between overflow-hidden rounded-xl border border-border-default bg-bg-card p-lg shadow-sm transition-all hover:shadow-md">
          <div className="flex items-start justify-between">
            <div className="flex flex-col">
              <span className="text-secondary font-semibold uppercase tracking-wide text-text-secondary">
                {tr('Attente livreur', 'Awaiting rider')}
              </span>
              <span className="mt-xs font-h1 text-h1 font-bold text-text-main">{kpiStats.awaiting}</span>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-light text-amber-text">
              <MIcon name="priority_high" className="text-[24px]" />
            </div>
          </div>
          <div className="mt-md flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-xs rounded-full bg-amber-light px-sm py-xs text-micro font-semibold text-amber-text">
              <MIcon name="hourglass_top" className="text-[12px]" />
              {tr('Déclaration', 'Statement')}
            </span>
            <span className="text-micro text-text-secondary">{tr('En attente de réponse', 'Pending response')}</span>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-amber-hover opacity-85" />
        </div>

        <div className="group relative flex flex-col justify-between overflow-hidden rounded-xl border border-border-default bg-bg-card p-lg shadow-sm transition-all hover:shadow-md">
          <div className="flex items-start justify-between">
            <div className="flex flex-col">
              <span className="text-secondary font-semibold uppercase tracking-wide text-text-secondary">
                {tr('En cours de médiation', 'In mediation')}
              </span>
              <span className="mt-xs font-h1 text-h1 font-bold text-text-main">{kpiStats.mediation}</span>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-info-light text-info-dark">
              <MIcon name="forum" className="text-[24px]" />
            </div>
          </div>
          <div className="mt-md flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-xs rounded-full bg-info-light px-sm py-xs text-micro font-semibold text-info-dark">
              <span className="h-1.5 w-1.5 rounded-full bg-info animate-ping" />
              {kpiStats.mediation} {tr('salon(s) actif(s)', 'active room(s)')}
            </span>
            <span className="text-micro text-text-secondary">{tr('Échanges contradictoires', 'Group mediation')}</span>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-info" />
        </div>

        <div className="group relative flex flex-col justify-between overflow-hidden rounded-xl border border-border-default bg-bg-card p-lg shadow-sm transition-all hover:shadow-md">
          <div className="flex items-start justify-between">
            <div className="flex flex-col">
              <span className="text-secondary font-semibold uppercase tracking-wide text-text-secondary">
                {tr('Dossiers résolus', 'Resolved')}
              </span>
              <span className="mt-xs font-h1 text-h1 font-bold text-text-main">{kpiStats.resolved}</span>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-success-light text-success-dark">
              <MIcon name="task_alt" className="text-[24px]" />
            </div>
          </div>
          <div className="mt-md flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-xs rounded-full bg-success-light px-sm py-xs text-micro font-semibold text-success-dark">
              <MIcon name="verified" className="text-[12px]" />
              {kpiStats.rejected > 0 ? `${kpiStats.rejected} ${tr('rejeté(s)', 'rejected')}` : tr('Clôturés', 'Closed')}
            </span>
            <span className="text-micro text-text-secondary">{tr('Arbitrage validé', 'Arbitration completed')}</span>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-success" />
        </div>

        <div className="group relative flex flex-col justify-between overflow-hidden rounded-xl border border-border-default bg-bg-card p-lg shadow-sm transition-all hover:shadow-md">
          <div className="flex items-start justify-between">
            <div className="flex flex-col">
              <span className="text-secondary font-semibold uppercase tracking-wide text-text-secondary">
                {activeOrderAmount != null
                  ? tr('Montant dossier actif', 'Active case amount')
                  : tr('Total dossiers', 'Total cases')}
              </span>
              <span className="mt-xs font-h1 text-h1 font-bold text-primary-deep">
                {activeOrderAmount != null ? (
                  <>
                    {Number(activeOrderAmount).toLocaleString('fr-FR')}{' '}
                    <span className="text-label font-normal text-text-secondary">FCFA</span>
                  </>
                ) : (
                  kpiStats.total
                )}
              </span>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-tint text-primary-hover">
              <MIcon name={activeOrderAmount != null ? 'lock_clock' : 'folder_open'} className="text-[24px]" />
            </div>
          </div>
          <div className="mt-md flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-xs rounded-full bg-primary-tint px-sm py-xs text-micro font-semibold text-primary-dark">
              <MIcon name="verified_user" className="text-[12px]" />
              {tr('Traçabilité TOKPa', 'TOKPa Audit')}
            </span>
            <span className="text-micro text-text-secondary">
              {kpiStats.total} {tr('dossier(s) suivi(s)', 'tracked case(s)')}
            </span>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-primary-container" />
        </div>
      </section>

      {/* Formulaire client d'ouverture de litige */}
      {mode === 'client' && showCreateForm && (
        <form
          onSubmit={handleCreateLitige}
          className="space-y-4 rounded-xl border-2 border-primary/30 bg-bg-card p-lg shadow-sm"
        >
          <div className="flex items-center gap-2 text-primary-dark">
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
                    ref={createFilesInputRef}
                    type="file"
                    multiple
                    accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                    onChange={handleCreateFilesChange}
                    className="mt-1.5 block w-full text-xs text-text-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-primary-tint file:px-3 file:py-1.5 file:font-semibold file:text-primary"
                  />
                </label>
                <LocalFilesPreviewGrid
                  files={createFiles}
                  onRemove={(idx) => setCreateFiles((prev) => prev.filter((_, i) => i !== idx))}
                  onClearAll={() => {
                    setCreateFiles([]);
                    if (createFilesInputRef.current) createFilesInputRef.current.value = '';
                  }}
                  onOpenGallery={setLightboxGallery}
                />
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
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary-container px-4 py-2 text-label font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  <MIcon name={creating ? 'sync' : 'send'} className={clsx('text-[16px]', creating && 'animate-spin')} />
                  {creating ? tr('Envoi en cours…', 'Submitting…') : tr('Soumettre le litige', 'Submit dispute')}
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {/* Main Workspace: Asymmetric 2-Column Mediation Cockpit */}
      <div className="grid grid-cols-1 items-start gap-lg lg:grid-cols-12">
        {/* LEFT PANEL: Dispute Queue & Intelligent Filters */}
        <div className="flex flex-col gap-md lg:col-span-6">
          {/* Filter Bar & Search Module */}
          <div className="flex flex-col gap-sm rounded-xl border border-border-default bg-bg-card p-md shadow-sm">
            <div className="flex flex-col items-center justify-between gap-sm sm:flex-row">
              <div className="relative w-full sm:flex-1">
                <MIcon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-text-tertiary" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={tr('Rechercher (#LIT-16, commande, client, livreur)…', 'Search (#LIT-16, order, customer, rider)…')}
                  className="w-full rounded-lg border border-border-default bg-bg-secondary py-sm pl-10 pr-sm text-secondary text-text-main focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
              <div className="flex w-full items-center justify-end gap-xs sm:w-auto">
                <span className="text-micro uppercase text-text-secondary">{tr('Trier:', 'Sort:')}</span>
                <select
                  aria-label={tr('Trier les litiges', 'Sort disputes')}
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as 'priority' | 'newest' | 'oldest')}
                  className="rounded-lg border border-border-default bg-bg-secondary px-sm py-sm text-secondary font-medium text-text-main focus:outline-none"
                >
                  <option value="priority">{tr('Priorité / Statut', 'Priority / Status')}</option>
                  <option value="newest">{tr('Plus récents', 'Newest first')}</option>
                  <option value="oldest">{tr('Plus anciens', 'Oldest first')}</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-xs overflow-x-auto pb-xs pt-xs">
              {STATUT_TABS.map((t) => (
                <button
                  key={t.value || 'all'}
                  type="button"
                  onClick={() => {
                    setStatutFilter(t.value);
                    setPage(1);
                  }}
                  className={clsx(
                    'whitespace-nowrap rounded-full px-md py-xs text-micro font-semibold transition cursor-pointer',
                    statutFilter === t.value
                      ? 'bg-primary-container text-white shadow-xs'
                      : 'bg-bg-secondary text-text-secondary hover:text-text-main',
                  )}
                >
                  {tr(t.labelFr, t.labelEn)}
                </button>
              ))}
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
            <>
              <div className="flex flex-col gap-sm">
                {filteredLitiges.map((item) => {
                  const meta = STATUT_META[item.statut] ?? STATUT_META.attente_declaration_livreur;
                  const active = selectedId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={clsx(
                        'relative w-full rounded-xl bg-bg-card p-md text-left shadow-sm transition-all cursor-pointer',
                        active
                          ? 'border-2 border-primary-container shadow-md'
                          : 'border border-border-default hover:border-primary-light hover:shadow-md',
                        (item.statut === 'resolu' || item.statut === 'rejete') && !active && 'opacity-90',
                      )}
                    >
                      <div className="mb-sm flex flex-col justify-between gap-xs border-b border-border-default/60 pb-sm sm:flex-row sm:items-center">
                        <div className="flex flex-wrap items-center gap-sm">
                          <span className={clsx('h-2.5 w-2.5 rounded-full', meta.dotClass, meta.pulse && 'animate-ping')} />
                          <span className="font-h3 text-h3 font-bold tracking-tight text-text-main">#LIT-{item.id}</span>
                          <span className="text-secondary text-text-secondary">· Cde #{item.commande_id}</span>
                          <span className={clsx('inline-flex items-center gap-1 rounded-full border px-sm py-0.5 text-micro font-semibold', meta.badgeClass)}>
                            <MIcon name={meta.icon} className="text-[12px]" />
                            {tr(meta.labelFr, meta.labelEn)}
                          </span>
                        </div>
                        <div className="flex items-center gap-xs text-micro text-text-secondary">
                          <MIcon name="schedule" className="text-[14px]" />
                          <span>{fmtDateTime(item.created_at)}</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 items-center gap-md md:grid-cols-12">
                        <div className="flex flex-col gap-xs md:col-span-8">
                          <p className="line-clamp-1 text-sm font-semibold text-on-surface">{item.titre}</p>
                          <p className="line-clamp-1 text-secondary text-text-main">
                            <strong className="font-semibold">{tr('Parties :', 'Parties:')}</strong>{' '}
                            {formatLitigePersonne(item.client)} <span className="text-text-secondary">vs</span>{' '}
                            {formatLitigePersonne(item.livreur)}
                          </p>
                          {item.gestionnaire && (
                            <span className="inline-flex items-center gap-xs text-micro text-text-secondary">
                              <MIcon name="supervisor_account" className="text-[14px] text-primary" />
                              {tr('Gestionnaire :', 'Manager:')} {formatLitigePersonne(item.gestionnaire)}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-col items-start justify-center border-t border-border-default/60 pt-xs md:col-span-4 md:items-end md:border-l md:border-t-0 md:pl-md md:pt-0">
                          <span className="text-micro uppercase text-text-secondary">{tr('Statut dossier', 'Case state')}</span>
                          <span className={clsx('mt-xs inline-flex items-center gap-xs rounded-full border px-sm py-xs text-micro font-semibold', meta.badgeClass)}>
                            {tr(meta.actionHintFr, meta.actionHintEn)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-default bg-bg-card p-md shadow-sm">
                <span className="text-secondary text-text-secondary">
                  {tr('Affichage de', 'Showing')} <strong>{filteredLitiges.length}</strong> {tr('sur', 'of')} <strong>{total}</strong>{' '}
                  {tr('dossier(s)', 'case(s)')}
                </span>
                {lastPage > 1 && <Pagination page={page} pageCount={lastPage} onChange={setPage} />}
              </div>
            </>
          )}
        </div>

        {/* RIGHT PANEL: Dispute Inspection & Arbitration Suite */}
        <div className="flex flex-col gap-md lg:col-span-6">
          {detailLoading && !detail ? (
            <div className="rounded-xl border border-border-default bg-bg-card p-xl text-center text-label text-text-secondary shadow-sm">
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
            <div className="rounded-xl border border-border-default bg-bg-card p-xl text-center text-label text-text-secondary shadow-sm">
              <MIcon name="gavel" className="mb-2 text-3xl text-primary" />
              <p>{tr('Sélectionnez un litige dans la file pour inspecter son dossier complet et ses preuves.', 'Select a dispute in the queue to inspect its full dossier and evidence.')}</p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border-default bg-bg-card shadow-sm">
              {/* Stitch Primary-Deep Arbitration Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 bg-primary-deep p-md text-white">
                <div className="flex flex-col">
                  <div className="flex flex-wrap items-center gap-xs">
                    <span className="font-h3 text-h3 font-bold tracking-tight text-white">Dossier #LIT-{detail.id}</span>
                    <span
                      className={clsx(
                        'inline-flex items-center gap-1 rounded px-2 py-0.5 text-micro font-bold uppercase',
                        detail.statut === 'resolu'
                          ? 'bg-success text-white'
                          : detail.statut === 'rejete'
                            ? 'bg-error text-white'
                            : 'bg-primary-container text-white',
                      )}
                    >
                      {tr(
                        (STATUT_META[detail.statut] ?? STATUT_META.attente_declaration_livreur).labelFr,
                        (STATUT_META[detail.statut] ?? STATUT_META.attente_declaration_livreur).labelEn,
                      )}
                    </span>
                  </div>
                  <p className="mt-xs text-secondary text-primary-tint opacity-95">
                    {tx('Commande')} #{detail.commande_id} · {detail.titre}
                  </p>
                  <p className="mt-0.5 text-[11px] text-primary-light">
                    {tr('Ouvert le', 'Opened on')} {fmtDateTime(detail.created_at)}
                    {detail.contact_started_at ? ` · ${tr('Médiation le', 'Mediation')} ${fmtDateTime(detail.contact_started_at)}` : ''}
                    {detail.resolved_at ? ` · ${tr('Clôturé le', 'Closed')} ${fmtDateTime(detail.resolved_at)}` : ''}
                  </p>
                </div>

                {activeOrderAmount != null && (
                  <div className="flex flex-col items-end">
                    <span className="text-micro uppercase text-primary-tint">{tr('Montant Commande', 'Order Amount')}</span>
                    <span className="font-price text-h2 font-bold text-white">
                      {Number(activeOrderAmount).toLocaleString('fr-FR')} FCFA
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-lg p-md">
                {/* Tab switcher */}
                <div className="flex items-center justify-between gap-2 border-b border-border-default pb-3">
                  <div className="inline-flex rounded-lg border border-border-default bg-bg-secondary p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setDetailTab('dossier')}
                      className={clsx(
                        'rounded-md px-3 py-1.5 cursor-pointer transition',
                        detailTab === 'dossier' ? 'bg-bg-card text-primary shadow-xs' : 'text-text-secondary hover:text-text-main',
                      )}
                    >
                      {tr('Dossier & Médiation', 'Dossier & Mediation')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailTab('snapshot')}
                      className={clsx(
                        'rounded-md px-3 py-1.5 cursor-pointer transition',
                        detailTab === 'snapshot' ? 'bg-bg-card text-primary shadow-xs' : 'text-text-secondary hover:text-text-main',
                      )}
                    >
                      {tr('Instantané commande', 'Order snapshot')}
                    </button>
                  </div>
                  <span className="text-micro text-text-secondary">
                    {(detail.items ?? []).filter((i) => Boolean(i.fichier)).length} {tr('pièce(s)', 'attachment(s)')}
                  </span>
                </div>

                {/* Parties directory */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {[
                    { role: tr('Client', 'Customer'), person: detail.client, badgeBg: 'bg-info-light text-info-dark' },
                    { role: tr('Livreur', 'Rider'), person: detail.livreur, badgeBg: 'bg-primary-light text-primary-dark' },
                    { role: tr('Gestionnaire', 'Manager'), person: detail.gestionnaire, badgeBg: 'bg-amber-light text-amber-text' },
                  ].map((p) => (
                    <div key={p.role} className="flex items-center justify-between gap-2 rounded-lg border border-border-default bg-bg-secondary p-2.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <div className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold', p.badgeBg)}>
                          {getInitials(p.person)}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase text-text-secondary">{p.role}</p>
                          <p className="truncate text-xs font-semibold text-on-surface">{formatLitigePersonne(p.person)}</p>
                          {p.person?.telephone && (
                            <a
                              href={`tel:${p.person.telephone.replace(/\s/g, '')}`}
                              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
                            >
                              {p.person.telephone}
                            </a>
                          )}
                        </div>
                      </div>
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
                    {/* Galerie Multi-Preuves Visuelles (Stitch Visual Evidence) */}
                    <UploadedProofsGallery
                      items={detailItems}
                      blobMap={blobMap}
                      loadingIds={loadingIds}
                      downloadingItemId={downloadingItemId}
                      onDownload={(item) => void handleDownloadAttachment(item)}
                      onOpenGallery={setLightboxGallery}
                    />

                    {/* Déclarations officielles */}
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="rounded-lg border border-error/30 bg-error-light p-3.5">
                        <p className="text-xs font-bold uppercase text-error-dark">{tr('Déclaration du client', 'Customer statement')}</p>
                        <p className="mt-1.5 whitespace-pre-line text-sm text-on-surface">{detail.declaration_client}</p>
                      </div>

                      <div className="rounded-lg border border-amber bg-amber-light p-3.5">
                        <p className="text-xs font-bold uppercase text-amber-text">{tr('Déclaration du livreur', 'Rider statement')}</p>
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
                              className="w-full rounded-lg border border-border-default bg-bg-card p-2.5 text-xs"
                            />
                            <button
                              type="submit"
                              disabled={savingDecl}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-primary-container px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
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

                    {/* Chronologie contradictoire des faits */}
                    <div className="flex flex-col gap-sm">
                      <span className="flex items-center gap-xs text-label font-bold text-text-main">
                        <MIcon name="history_toggle_off" className="text-[18px] text-tertiary" />
                        {tr('Chronologie contradictoire & Preuves', 'Timeline & Evidence')} ({detailItems.length})
                      </span>

                      {detailItems.length === 0 ? (
                        <p className="rounded-lg border border-border-default bg-bg-secondary p-3 text-xs text-text-secondary">
                          {tr('Aucun échange supplémentaire enregistré pour le moment.', 'No additional timeline items yet.')}
                        </p>
                      ) : (
                        <div className="relative ml-xs flex max-h-[380px] flex-col gap-md overflow-y-auto border-l-2 border-primary-light py-xs pl-md pr-1">
                          {detailItems.map((it) => {
                            const meta = ITEM_TYPE_LABEL[it.type] ?? ITEM_TYPE_LABEL.message;
                            return (
                              <div key={it.id} className="relative flex flex-col">
                                <span className={clsx('absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full', meta.dot)} />
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-xs">
                                    <span className={clsx('rounded-full px-2 py-0.5 text-[10px] font-bold', meta.badge)}>
                                      {tr(meta.fr, meta.en)}
                                    </span>
                                    {it.sender && (
                                      <span className="text-xs font-bold text-on-surface">{formatLitigePersonne(it.sender)}</span>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-text-tertiary">{fmtDateTime(it.created_at)}</span>
                                </div>

                                {(it.contenu || it.fichier) && (
                                  <div className={clsx('mt-xs rounded-lg border p-sm text-xs', meta.cardBg)}>
                                    {it.contenu && (
                                      <p className="whitespace-pre-line text-sm text-text-main">{it.contenu}</p>
                                    )}
                                    {it.fichier && (
                                      <UploadedProofCard
                                        item={it}
                                        blobUrl={blobMap[it.id] ?? null}
                                        loadingPreview={Boolean(loadingIds[it.id])}
                                        allGalleryImages={uploadedGalleryImages}
                                        downloading={downloadingItemId === it.id}
                                        onDownload={(attachmentItem) => void handleDownloadAttachment(attachmentItem)}
                                        onOpenGallery={setLightboxGallery}
                                      />
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Décision finale affichée si clôturé */}
                    {detail.decision && (
                      <div className="rounded-xl border border-success bg-success-light p-4">
                        <p className="flex items-center gap-1.5 text-xs font-bold uppercase text-success-dark">
                          <MIcon name="verified" className="text-[16px]" />
                          {tr('Décision officielle d’arbitrage', 'Official arbitration decision')}
                        </p>
                        <p className="mt-1 whitespace-pre-line text-sm text-on-surface">{detail.decision}</p>
                      </div>
                    )}

                    {/* Actions Manager / Admin (Stitch Arbitration Suite) */}
                    {(mode === 'manager' || mode === 'admin') && !isClosed && (
                      <div className="space-y-3 border-t border-border-default pt-sm">
                        <span className="flex items-center gap-xs text-label font-bold text-text-main">
                          <MIcon name="gavel" className="text-[18px] text-success" />
                          {tr('Décision d’arbitrage', 'Arbitration decision')}
                        </span>

                        {detail.statut === 'attente_declaration_livreur' && (
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary-tint/20 p-3.5">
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
                              className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary-tint px-4 py-2 text-xs font-semibold text-primary-dark hover:bg-primary-light disabled:opacity-50 cursor-pointer"
                            >
                              <MIcon name={startingMediation ? 'sync' : 'support_agent'} className={clsx('text-[16px]', startingMediation && 'animate-spin')} />
                              {startingMediation ? tr('Ouverture…', 'Opening…') : tr('Contacter les parties', 'Contact parties')}
                            </button>
                          </div>
                        )}

                        {detail.statut === 'en_mediation' && (
                          <form onSubmit={handleDecide} className="space-y-3">
                            <p className="text-micro text-text-secondary">
                              {tr(
                                'Sélectionnez la résolution conforme aux CGU TOKPa et précisez le motif officiel communiqué aux parties.',
                                'Select the resolution aligned with TOKPa terms and enter the official reasoning.',
                              )}
                            </p>
                            <div className="flex flex-col gap-xs">
                              <label className="flex cursor-pointer items-start gap-sm rounded-lg border-2 border-transparent bg-bg-secondary p-sm transition-all hover:bg-surface-container-low has-[:checked]:border-primary-container has-[:checked]:bg-primary-tint">
                                <input
                                  type="radio"
                                  name="decision_statut"
                                  checked={decisionStatut === 'resolu'}
                                  onChange={() => setDecisionStatut('resolu')}
                                  className="mt-1 accent-primary-container text-primary-container"
                                />
                                <div className="flex flex-col">
                                  <span className="text-secondary font-bold text-text-main">
                                    {tr('[Option A] Résoudre en faveur du client / Accord amiable', '[Option A] Resolve in customer favor / Mutual agreement')}
                                  </span>
                                  <span className="text-micro text-text-secondary">
                                    {tr('Clôture le litige avec validation du dédommagement ou accord de médiation.', 'Closes dispute with compensation or mediation agreement.')}
                                  </span>
                                </div>
                              </label>

                              <label className="flex cursor-pointer items-start gap-sm rounded-lg border-2 border-transparent bg-bg-secondary p-sm transition-all hover:bg-surface-container-low has-[:checked]:border-primary-container has-[:checked]:bg-primary-tint">
                                <input
                                  type="radio"
                                  name="decision_statut"
                                  checked={decisionStatut === 'rejete'}
                                  onChange={() => setDecisionStatut('rejete')}
                                  className="mt-1 accent-primary-container text-primary-container"
                                />
                                <div className="flex flex-col">
                                  <span className="text-secondary font-bold text-text-main">
                                    {tr('[Option B] Rejeter la réclamation', '[Option B] Reject claim')}
                                  </span>
                                  <span className="text-micro text-text-secondary">
                                    {tr('Clôture le dossier après constat de livraison conforme ou preuve insuffisante.', 'Closes case as compliant delivery or insufficient proof.')}
                                  </span>
                                </div>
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
                              className="w-full rounded-lg border border-border-default bg-bg-secondary p-sm text-xs text-text-main focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                            <button
                              type="submit"
                              disabled={savingDecision}
                              className="flex w-full items-center justify-center gap-xs rounded-lg bg-success px-md py-sm text-label font-bold text-white shadow-sm transition-all hover:bg-success-dark active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                            >
                              <MIcon name={savingDecision ? 'sync' : 'verified'} className={clsx('text-[18px]', savingDecision && 'animate-spin')} />
                              {savingDecision ? tr('Validation…', 'Submitting…') : tr('Valider la décision d’arbitrage', 'Submit arbitration decision')}
                            </button>
                          </form>
                        )}
                      </div>
                    )}

                    {/* Composer (multi-preuves / message) */}
                    {!isClosed && (
                      <form onSubmit={handleSendItem} className="space-y-3 rounded-xl border border-border-default bg-bg-secondary p-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setItemType('preuve')}
                            className={clsx(
                              'rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer',
                              itemType === 'preuve' ? 'bg-primary-container text-white' : 'border border-border-default bg-bg-card text-text-secondary',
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
                              itemType === 'message' ? 'bg-primary-container text-white' : 'border border-border-default bg-bg-card text-text-secondary',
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
                            ref={itemFileInputRef}
                            data-testid="item-proof-file-input"
                            type="file"
                            multiple
                            accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                            onChange={handleItemFilesChange}
                            className="max-w-[320px] text-xs text-text-secondary file:mr-2 file:rounded-lg file:border-0 file:bg-primary-tint file:px-2.5 file:py-1 file:font-semibold file:text-primary"
                          />
                          <button
                            type="submit"
                            disabled={sendingItem || (itemType === 'message' && !messagingUnlocked)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-container px-4 py-1.5 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                          >
                            <MIcon name={sendingItem ? 'sync' : 'send'} className={clsx('text-[15px]', sendingItem && 'animate-spin')} />
                            {sendingItem ? tr('Envoi…', 'Sending…') : tr('Envoyer', 'Send')}
                          </button>
                        </div>

                        {itemFiles.length > 0 && (
                          <LocalFilesPreviewGrid
                            files={itemFiles}
                            compact
                            onRemove={(idx) => setItemFiles((prev) => prev.filter((_, i) => i !== idx))}
                            onClearAll={() => {
                              setItemFiles([]);
                              if (itemFileInputRef.current) itemFileInputRef.current.value = '';
                            }}
                            onOpenGallery={setLightboxGallery}
                          />
                        )}
                      </form>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal Guide d'arbitrage (Stitch Design System) */}
      {showProtocolModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={tr('Protocole d’Arbitrage TOKPa', 'TOKPa Arbitration Protocol')}
          onClick={() => setShowProtocolModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-[520px] flex-col overflow-hidden rounded-xl border border-border-default bg-bg-card shadow-xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border-default bg-bg-secondary p-md">
              <h3 className="flex items-center gap-xs font-h3 text-h3 font-bold text-text-main">
                <MIcon name="gavel" className="text-primary-container" />
                {tr('Protocole d’Arbitrage TOKPa', 'TOKPa Arbitration Protocol')}
              </h3>
              <button
                type="button"
                onClick={() => setShowProtocolModal(false)}
                aria-label={tx('Fermer')}
                className="text-text-secondary hover:text-text-main cursor-pointer"
              >
                <MIcon name="close" />
              </button>
            </div>
            <div className="flex flex-1 flex-col gap-sm overflow-y-auto p-lg text-secondary text-text-main">
              <div className="rounded-lg bg-primary-tint p-sm">
                <strong className="font-semibold text-primary-dark">
                  {tr('Règle #1 : Séquestre & Traçabilité', 'Rule #1: Escrow & Traceability')}
                </strong>
                <p className="mt-xs text-micro text-text-secondary">
                  {tr(
                    'Chaque dossier conserve un instantané complet de la commande (articles, paiement, suivi GPS) afin d’arbitrer de façon impartiale.',
                    'Each case freezes a full order snapshot (items, payment, GPS logs) to support impartial arbitration.',
                  )}
                </p>
              </div>
              <div className="rounded-lg bg-bg-secondary p-sm">
                <strong className="font-semibold text-text-main">
                  {tr('Règle #2 : Déclaration obligatoire du livreur', 'Rule #2: Mandatory rider statement')}
                </strong>
                <p className="mt-xs text-micro text-text-secondary">
                  {tr(
                    'La messagerie de groupe et la décision finale ne peuvent être activées qu’après réception de la version des faits du livreur.',
                    'Group messaging and final arbitration require the rider’s statement first.',
                  )}
                </p>
              </div>
              <div className="rounded-lg bg-bg-secondary p-sm">
                <strong className="font-semibold text-text-main">
                  {tr('Règle #3 : Preuves visuelles multi-fichiers', 'Rule #3: Multi-file visual evidence')}
                </strong>
                <p className="mt-xs text-micro text-text-secondary">
                  {tr(
                    'Jusqu’à 5 preuves (JPG, PNG, WEBP, PDF) peuvent être jointes et inspectées en aperçu agrandi à tout moment avant clôture.',
                    'Up to 5 files (JPG, PNG, WEBP, PDF) can be attached and inspected via enlarged gallery preview before closure.',
                  )}
                </p>
              </div>
            </div>
            <div className="flex justify-end bg-bg-secondary p-md">
              <button
                type="button"
                onClick={() => setShowProtocolModal(false)}
                className="rounded-lg bg-primary-container px-md py-sm text-label font-semibold text-white hover:bg-primary-hover cursor-pointer"
              >
                {tr('Compris', 'Got it')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Multi-Aperçu */}
      <ProofLightboxModal
        gallery={lightboxGallery}
        onChangeIndex={(nextIndex) =>
          setLightboxGallery((cur) => (cur ? { ...cur, index: nextIndex } : cur))
        }
        onClose={() => setLightboxGallery(null)}
      />
    </div>
  );
}
