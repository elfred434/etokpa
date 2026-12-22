// Page admin de gestion et de versement des payouts (livreurs & managers) via FedaPay.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import MIcon from '../../components/shared/MIcon';
import EmptyState from '../../components/shared/EmptyState';
import ApiErrorState from '../../components/shared/ApiErrorState';
import { DetailPanelSkeleton, SkeletonBlock } from '../../components/shared/Skeleton';
import { adminDialogs } from '../../components/shared/AdminActionDialogs';
import { adminApi } from '../../services/api';
import { fmtFcfa, listOf, unwrap } from '../../services/api/unwrap';
import { initials, zoneNom } from '../../services/api/useLiveRows';
import {
  FEDAPAY_CHANNELS,
  PAYROLL_OPERATORS,
  channelLabel,
  payrollApi,
  payoutsApi,
  type AdminPayoutRecord,
  type FedaPayPayoutChannel,
  type PayoutBeneficiaryRole,
  type PayrollBatchSummary,
  type PayrollSettings,
} from '../../services/api/payouts';
import { fetchPagedChunks } from '../../utils/pagedFetch';
import { alertApiError, extractApiError, formatApiError } from '../../utils/apiError';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAX_PAGES = 100;
const MANAGER_ZONE_RATE = 0.02;

interface BeneficiaryRow {
  id: number;
  name: string;
  role: PayoutBeneficiaryRole;
  phone: string;
  email: string;
  zoneId: number | null;
  zoneName: string;
  statut: string;
  activityCount: number;
  activityLabel: string;
  grossEarned: number;
  paidTotal: number;
  dueAmount: number;
}

type PayoutTab = 'all' | 'livreur' | 'manager' | 'history' | 'payroll';

function payrollBatchBadge(status: string) {
  switch (status) {
    case 'completed':
      return { cls: 'bg-success-light text-success-dark', label: tr('Terminé', 'Completed') };
    case 'awaiting_confirmation':
      return { cls: 'bg-amber-light text-amber-text', label: tr('En attente de confirmation', 'Awaiting confirmation') };
    case 'processing':
      return { cls: 'bg-info-light text-info-dark', label: tr('En cours', 'Processing') };
    case 'partially_failed':
      return { cls: 'bg-amber-light text-amber-text', label: tr('Échec partiel', 'Partially failed') };
    case 'reconciliation_required':
    case 'partial_reconciliation_required':
      return { cls: 'bg-error-light text-error-dark', label: tr('Rapprochement requis', 'Reconciliation required') };
    case 'failed':
    default:
      return { cls: 'bg-error-light text-error-dark', label: tr('Échoué', 'Failed') };
  }
}

function payrollItemBadge(status: string) {
  switch (status) {
    case 'sent':
      return { cls: 'bg-success-light text-success-dark', label: tr('Envoyé', 'Sent') };
    case 'pending':
      return { cls: 'bg-bg-secondary text-text-secondary', label: tr('Prêt', 'Pending') };
    case 'processing':
      return { cls: 'bg-info-light text-info-dark', label: tr('En cours', 'Processing') };
    case 'blocked':
      return { cls: 'bg-amber-light text-amber-text', label: tr('Bloqué (profil manquant)', 'Blocked (missing wallet)') };
    case 'requires_reconciliation':
      return { cls: 'bg-error-light text-error-dark', label: tr('À rapprocher', 'Reconciliation') };
    case 'failed':
    default:
      return { cls: 'bg-error-light text-error-dark', label: tr('Échoué', 'Failed') };
  }
}

function operatorLabel(op?: string | null) {
  return PAYROLL_OPERATORS.find((o) => o.id === op)?.label ?? op ?? '—';
}

const formatDateTime = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

function statusBadge(status: AdminPayoutRecord['status']) {
  switch (status) {
    case 'approved':
      return { cls: 'bg-success-light text-success-dark', label: tr('Approuvé', 'Approved') };
    case 'sent':
      return { cls: 'bg-info-light text-info-dark', label: tr('Envoyé', 'Sent') };
    case 'pending':
      return { cls: 'bg-amber-light text-amber-text', label: tr('En attente', 'Pending') };
    case 'failed':
    default:
      return { cls: 'bg-error-light text-error-dark', label: tr('Échoué', 'Failed') };
  }
}

export default function AdminPayoutsPage() {
  useLanguage();
  const [livreurs, setLivreurs] = useState<any[]>([]);
  const [managers, setManagers] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [zones, setZones] = useState<{ id: number; nom: string }[]>([]);
  const [payouts, setPayouts] = useState<AdminPayoutRecord[]>([]);
  const [payoutSource, setPayoutSource] = useState<'api' | 'sandbox_fallback'>('sandbox_fallback');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [tab, setTab] = useState<PayoutTab>('all');
  const [search, setSearch] = useState('');
  const [zoneFilter, setZoneFilter] = useState<string>('all');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  // État Paie Mensuelle (Backend /admin/payroll/settings & /admin/payroll-batches)
  const [payrollSettings, setPayrollSettings] = useState<PayrollSettings>({
    salary_livreur: 75000,
    salary_manager: 120000,
    payment_day: 28,
  });
  const [salaryLivInput, setSalaryLivInput] = useState('75000');
  const [salaryMgrInput, setSalaryMgrInput] = useState('120000');
  const [payDayInput, setPayDayInput] = useState('28');
  const [savingPayrollSettings, setSavingPayrollSettings] = useState(false);
  const [payrollBatches, setPayrollBatches] = useState<PayrollBatchSummary[]>([]);
  const [periodFilter, setPeriodFilter] = useState('');
  const [selectedBatch, setSelectedBatch] = useState<PayrollBatchSummary | null>(null);
  const [loadingBatchDetail, setLoadingBatchDetail] = useState(false);
  const [preparingBatch, setPreparingBatch] = useState(false);
  const [refreshingBatchId, setRefreshingBatchId] = useState<number | null>(null);
  const [confirmBatchTarget, setConfirmBatchTarget] = useState<PayrollBatchSummary | null>(null);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [confirmTotal, setConfirmTotal] = useState('');
  const [confirmingBatch, setConfirmingBatch] = useState(false);

  // État de la modale de payout unitaire
  const [modalTarget, setModalTarget] = useState<BeneficiaryRow | null>(null);
  const [modalAmount, setModalAmount] = useState<string>('');
  const [modalPhone, setModalPhone] = useState<string>('');
  const [modalChannel, setModalChannel] = useState<FedaPayPayoutChannel>('mtn_open');
  const [modalNote, setModalNote] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [batchSubmitting, setBatchSubmitting] = useState(false);

  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const prevTickRef = useRef(refreshTick);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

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

    Promise.all([
      fetchPagedChunks<any>((page) => adminApi.getUsers({ role: 'livreur', page }), {
        batchSize: 4,
        maxPages: MAX_PAGES,
        isAlive: () => alive,
        onChunk: (rows, progress) => {
          if (!alive) return;
          if (!isSilent || progress.done) setLivreurs(rows);
        },
      }).then((r) => r.rows),
      fetchPagedChunks<any>((page) => adminApi.getUsers({ role: 'manager', page }), {
        batchSize: 4,
        maxPages: MAX_PAGES,
        isAlive: () => alive,
        onChunk: (rows, progress) => {
          if (!alive) return;
          if (!isSilent || progress.done) setManagers(rows);
        },
      }).then((r) => r.rows),
      fetchPagedChunks<any>((page) => adminApi.getOrders({ page }), {
        batchSize: 4,
        maxPages: MAX_PAGES,
        isAlive: () => alive,
        mapRow: (r: any) => r?.data ?? r,
        onChunk: (rows, progress) => {
          if (!alive) return;
          if (!isSilent || progress.done) setOrders(rows);
        },
      })
        .then((r) => r.rows)
        .catch(() => []),
      adminApi
        .getZones()
        .then((res) => listOf(unwrap(res)) as { id: number; nom: string }[])
        .catch(() => []),
      payoutsApi.list().catch(() => ({ rows: [], source: 'sandbox_fallback' as const })),
      typeof payrollApi?.getSettings === 'function'
        ? payrollApi.getSettings().catch(() => null)
        : Promise.resolve(null),
      typeof payrollApi?.listBatches === 'function'
        ? payrollApi.listBatches(periodFilter ? { period: periodFilter } : undefined).catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([livs, mgrs, ords, zns, po, pSettings, pBatches]) => {
        if (!alive) return;
        setLivreurs(livs);
        setManagers(mgrs);
        setOrders(ords);
        setZones(zns);
        setPayouts(po.rows);
        setPayoutSource(po.source);
        if (pSettings) {
          setPayrollSettings(pSettings);
          if (pSettings.salary_livreur > 0) setSalaryLivInput(String(pSettings.salary_livreur));
          if (pSettings.salary_manager > 0) setSalaryMgrInput(String(pSettings.salary_manager));
          if (pSettings.payment_day >= 1) setPayDayInput(String(pSettings.payment_day));
        }
        if (pBatches) {
          setPayrollBatches(listOf(pBatches) as PayrollBatchSummary[]);
        }
      })
      .catch((e) => {
        if (!alive) return;
        if (!isBackground) {
          setErr(alertApiError(e, 'admin-payouts'));
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [reloadKey, refreshTick, refreshIsBackground, periodFilter]);

  const handleSavePayrollSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPayrollSettings) return;
    const salary_livreur = Math.round(Number(salaryLivInput));
    const salary_manager = Math.round(Number(salaryMgrInput));
    const payment_day = Math.round(Number(payDayInput));
    if (!Number.isFinite(salary_livreur) || salary_livreur < 1 || !Number.isFinite(salary_manager) || salary_manager < 1) {
      toast.error(tr('Les salaires mensuels doivent être supérieurs à 0 FCFA.', 'Monthly salaries must be greater than 0 XOF.'));
      return;
    }
    if (!Number.isInteger(payment_day) || payment_day < 1 || payment_day > 28) {
      toast.error(tr('Le jour de paiement doit être compris entre 1 et 28.', 'Payment day must be between 1 and 28.'));
      return;
    }
    setSavingPayrollSettings(true);
    try {
      const updated = await payrollApi.updateSettings({ salary_livreur, salary_manager, payment_day });
      setPayrollSettings(updated);
      toast.success(tr('Configuration de paie mensuelle enregistrée.', 'Monthly payroll settings saved.'));
    } catch (e) {
      toast.error(formatApiError(extractApiError(e)));
    } finally {
      setSavingPayrollSettings(false);
    }
  };

  const handlePrepareBatch = async () => {
    if (preparingBatch) return;
    setPreparingBatch(true);
    try {
      const batch = await payrollApi.prepareBatch();
      setSelectedBatch(batch);
      setTab('payroll');
      toast.success(tr(`Lot ${batch.period} préparé (${batch.recipient_count} bénéficiaire(s)).`, `Batch ${batch.period} prepared.`));
      reload();
    } catch (e) {
      toast.error(formatApiError(extractApiError(e)));
    } finally {
      setPreparingBatch(false);
    }
  };

  const handleOpenBatchDetail = async (batchId: number) => {
    setLoadingBatchDetail(true);
    try {
      const detail = await payrollApi.getBatch(batchId);
      setSelectedBatch(detail);
    } catch (e) {
      toast.error(formatApiError(extractApiError(e)));
    } finally {
      setLoadingBatchDetail(false);
    }
  };

  const handleRefreshBatch = async (batchId: number) => {
    if (refreshingBatchId !== null) return;
    setRefreshingBatchId(batchId);
    try {
      const refreshed = await payrollApi.refreshBatch(batchId);
      setSelectedBatch(refreshed);
      toast.success(tr(`Lot ${refreshed.period} actualisé.`, `Batch ${refreshed.period} refreshed.`));
      reload();
    } catch (e) {
      toast.error(formatApiError(extractApiError(e)));
    } finally {
      setRefreshingBatchId(null);
    }
  };

  const openConfirmBatchModal = (batch: PayrollBatchSummary) => {
    setConfirmBatchTarget(batch);
    setConfirmPassword('');
    setConfirmPhrase(`PAYER ${batch.period}`);
    setConfirmTotal(String(Math.round(Number(batch.total_amount ?? 0))));
  };

  const handleConfirmBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmBatchTarget || confirmingBatch) return;
    if (!confirmPassword) {
      toast.error(tr('Renseignez votre mot de passe administrateur.', 'Please enter your admin password.'));
      return;
    }
    setConfirmingBatch(true);
    try {
      const res = await payrollApi.confirmBatch(confirmBatchTarget.id, {
        password: confirmPassword,
        confirmation_phrase: confirmPhrase.trim(),
        total_confirmation: Number(confirmTotal),
      });
      toast.success(
        res?.message ||
          tr(
            `Lot ${confirmBatchTarget.period} confirmé pour traitement FedaPay.`,
            `Batch ${confirmBatchTarget.period} confirmed for FedaPay processing.`,
          ),
      );
      const batchId = confirmBatchTarget.id;
      setConfirmBatchTarget(null);
      await handleOpenBatchDetail(batchId);
      reload();
    } catch (e) {
      toast.error(formatApiError(extractApiError(e)));
    } finally {
      setConfirmingBatch(false);
    }
  };

  const paidByBeneficiary = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of payouts) {
      if (p.status === 'failed') continue;
      const key = `${p.beneficiary_role}:${p.beneficiary_id}`;
      map.set(key, (map.get(key) ?? 0) + Number(p.amount || 0));
    }
    return map;
  }, [payouts]);

  const beneficiaries = useMemo<BeneficiaryRow[]>(() => {
    const deliveredOrders = orders.filter((o) => String(o?.statut ?? '').toLowerCase() === 'livre');

    const livreurRows: BeneficiaryRow[] = livreurs.map((u) => {
      const uid = Number(u.id);
      const myDelivered = deliveredOrders.filter((o) => Number(o?.livreur?.id) === uid);
      const grossEarned = Math.round(
        myDelivered.reduce((sum, o) => sum + Number(o?.frais_livraison ?? 0), 0),
      );
      const paidTotal = paidByBeneficiary.get(`livreur:${uid}`) ?? 0;
      const dueAmount = Math.max(0, grossEarned - paidTotal);
      const zId = u?.profil?.zone_id ?? u?.profil?.zone?.id ?? null;
      const zName =
        u?.profil?.zone?.nom ||
        zones.find((z) => Number(z.id) === Number(zId))?.nom ||
        (u?.profil?.zone ? zoneNom(u.profil.zone) : '—');
      const name = u.nom_complet || `${u.prenom ?? ''} ${u.nom ?? ''}`.trim() || `Livreur #${uid}`;

      return {
        id: uid,
        name,
        role: 'livreur',
        phone: String(u.telephone ?? ''),
        email: String(u.email ?? ''),
        zoneId: zId ? Number(zId) : null,
        zoneName: zName,
        statut: String(u.statut ?? 'actif'),
        activityCount: myDelivered.length,
        activityLabel: tr(
          `${myDelivered.length} course(s) livrée(s)`,
          `${myDelivered.length} delivered trip(s)`,
        ),
        grossEarned,
        paidTotal,
        dueAmount,
      };
    });

    const managerRows: BeneficiaryRow[] = managers.map((u) => {
      const uid = Number(u.id);
      const zId = u?.profil?.zone_id ?? u?.profil?.zone?.id ?? null;
      const zoneOrders = zId
        ? deliveredOrders.filter((o) => Number(o?.landmark?.zone_id ?? o?.zone_id) === Number(zId))
        : [];
      const zoneRevenue = zoneOrders.reduce((sum, o) => sum + Number(o?.montant_total ?? 0), 0);
      const grossEarned = Math.round(zoneRevenue * MANAGER_ZONE_RATE);
      const paidTotal = paidByBeneficiary.get(`manager:${uid}`) ?? 0;
      const dueAmount = Math.max(0, grossEarned - paidTotal);
      const zName =
        u?.profil?.zone?.nom ||
        zones.find((z) => Number(z.id) === Number(zId))?.nom ||
        (u?.profil?.zone ? zoneNom(u.profil.zone) : '—');
      const name = u.nom_complet || `${u.prenom ?? ''} ${u.nom ?? ''}`.trim() || `Manager #${uid}`;

      return {
        id: uid,
        name,
        role: 'manager',
        phone: String(u.telephone ?? ''),
        email: String(u.email ?? ''),
        zoneId: zId ? Number(zId) : null,
        zoneName: zName,
        statut: String(u.statut ?? 'actif'),
        activityCount: zoneOrders.length,
        activityLabel: tr(
          `${zoneOrders.length} commande(s) zone (2%)`,
          `${zoneOrders.length} zone order(s) (2%)`,
        ),
        grossEarned,
        paidTotal,
        dueAmount,
      };
    });

    return [...livreurRows, ...managerRows].sort((a, b) => b.dueAmount - a.dueAmount || a.name.localeCompare(b.name));
  }, [livreurs, managers, orders, paidByBeneficiary, zones]);

  const filteredBeneficiaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return beneficiaries.filter((b) => {
      if (tab === 'livreur' && b.role !== 'livreur') return false;
      if (tab === 'manager' && b.role !== 'manager') return false;
      if (zoneFilter !== 'all' && String(b.zoneId ?? '') !== zoneFilter) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.phone.toLowerCase().includes(q) ||
        b.email.toLowerCase().includes(q) ||
        b.zoneName.toLowerCase().includes(q)
      );
    });
  }, [beneficiaries, search, tab, zoneFilter]);

  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return payouts;
    return payouts.filter(
      (p) =>
        p.beneficiary_name.toLowerCase().includes(q) ||
        p.fedapay_ref.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        (p.zone_name ?? '').toLowerCase().includes(q),
    );
  }, [payouts, search]);

  const stats = useMemo(() => {
    const dueLivreurs = beneficiaries
      .filter((b) => b.role === 'livreur')
      .reduce((s, b) => s + b.dueAmount, 0);
    const dueManagers = beneficiaries
      .filter((b) => b.role === 'manager')
      .reduce((s, b) => s + b.dueAmount, 0);
    const validPayouts = payouts.filter((p) => p.status !== 'failed');
    const totalPaid = validPayouts.reduce((s, p) => s + Number(p.amount || 0), 0);
    return {
      dueLivreurs,
      dueManagers,
      totalPaid,
      payoutCount: validPayouts.length,
      beneficiaryCount: beneficiaries.length,
      livreurCount: beneficiaries.filter((b) => b.role === 'livreur').length,
      managerCount: beneficiaries.filter((b) => b.role === 'manager').length,
    };
  }, [beneficiaries, payouts]);

  const rowKey = (b: BeneficiaryRow) => `${b.role}:${b.id}`;

  const toggleSelect = (b: BeneficiaryRow) => {
    const key = rowKey(b);
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const payableFiltered = useMemo(
    () => filteredBeneficiaries.filter((b) => b.dueAmount >= 100 && b.phone.trim() !== ''),
    [filteredBeneficiaries],
  );

  const toggleSelectAllPayable = () => {
    const keys = payableFiltered.map(rowKey);
    const allSelected = keys.length > 0 && keys.every((k) => selectedKeys.includes(k));
    setSelectedKeys(allSelected ? [] : keys);
  };

  const openPayoutModal = (b: BeneficiaryRow) => {
    setModalTarget(b);
    setModalAmount(String(b.dueAmount >= 100 ? b.dueAmount : 1000));
    setModalPhone(b.phone);
    setModalChannel('mtn_open');
    setModalNote(
      b.role === 'livreur'
        ? `Payout courses livraison TOKPa — ${b.name}`
        : `Payout prime gestion zone ${b.zoneName} — ${b.name}`,
    );
  };

  const handleConfirmPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalTarget || submitting) return;
    const amount = Math.round(Number(modalAmount));
    if (!Number.isFinite(amount) || amount < 100) {
      toast.error(tr('Montant minimum : 100 FCFA.', 'Minimum amount: 100 FCFA.'));
      return;
    }
    if (!modalPhone.trim()) {
      toast.error(tr('Veuillez renseigner le numéro Mobile Money.', 'Please enter a Mobile Money phone number.'));
      return;
    }
    setSubmitting(true);
    try {
      const record = await payoutsApi.sendViaFedaPay({
        beneficiary_id: modalTarget.id,
        beneficiary_name: modalTarget.name,
        beneficiary_role: modalTarget.role,
        phone: modalPhone.trim(),
        email: modalTarget.email || null,
        zone_name: modalTarget.zoneName,
        amount,
        channel: modalChannel,
        note: modalNote.trim() || undefined,
      });
      setPayouts((prev) => [record, ...prev]);
      setPayoutSource(record.mode);
      setModalTarget(null);
      toast.success(
        tr(
          `Payout FedaPay exécuté (${record.fedapay_ref}) : ${fmtFcfa(record.amount)} vers ${record.beneficiary_name}`,
          `FedaPay payout completed (${record.fedapay_ref}): ${fmtFcfa(record.amount)} to ${record.beneficiary_name}`,
        ),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : formatApiError(extractApiError(e)));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBatchPayout = async () => {
    const targets = beneficiaries.filter((b) => selectedKeys.includes(rowKey(b)) && b.dueAmount >= 100);
    if (targets.length === 0 || batchSubmitting) {
      toast.error(
        tr(
          'Sélectionnez au moins un bénéficiaire avec un solde dû ≥ 100 FCFA.',
          'Select at least one beneficiary with a due balance ≥ 100 FCFA.',
        ),
      );
      return;
    }
    const totalBatch = targets.reduce((s, b) => s + b.dueAmount, 0);
    const ok = await adminDialogs.confirm(
      tr(
        `Exécuter ${targets.length} payout(s) via FedaPay pour un total de ${fmtFcfa(totalBatch)} ?`,
        `Execute ${targets.length} payout(s) via FedaPay for a total of ${fmtFcfa(totalBatch)}?`,
      ),
      {
        title: tr('Paiement groupé FedaPay', 'Batch FedaPay Payout'),
        confirmLabel: tr('Payer via FedaPay', 'Pay via FedaPay'),
      },
    );
    if (!ok) return;

    setBatchSubmitting(true);
    let successCount = 0;
    const created: AdminPayoutRecord[] = [];
    for (const target of targets) {
      try {
        const rec = await payoutsApi.sendViaFedaPay({
          beneficiary_id: target.id,
          beneficiary_name: target.name,
          beneficiary_role: target.role,
          phone: target.phone,
          email: target.email || null,
          zone_name: target.zoneName,
          amount: target.dueAmount,
          channel: 'mtn_open',
          note: `Payout groupé FedaPay — ${target.role}`,
        });
        created.push(rec);
        successCount++;
      } catch {
        // continue remaining payouts
      }
    }
    if (created.length > 0) {
      setPayouts((prev) => [...created, ...prev]);
      setPayoutSource(created[0].mode);
      setSelectedKeys([]);
    }
    setBatchSubmitting(false);
    if (successCount === targets.length) {
      toast.success(
        tr(
          `${successCount} payout(s) FedaPay exécuté(s) avec succès.`,
          `${successCount} FedaPay payout(s) executed successfully.`,
        ),
      );
    } else {
      toast.error(
        tr(
          `${successCount}/${targets.length} payout(s) exécuté(s). Vérifiez les numéros manquants.`,
          `${successCount}/${targets.length} payout(s) completed. Check missing phone numbers.`,
        ),
      );
    }
  };

  const exportCsv = () => {
    const header = ['Reference', 'Beneficiaire', 'Role', 'Zone', 'Telephone', 'Canal', 'Montant_XOF', 'Statut', 'Date'];
    const lines = [
      header.join(';'),
      ...payouts.map((p) =>
        [
          p.fedapay_ref,
          p.beneficiary_name,
          p.beneficiary_role,
          p.zone_name ?? '',
          p.phone,
          channelLabel(p.channel),
          String(p.amount),
          p.status,
          p.created_at,
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(';'),
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tokpa-payouts-fedapay-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AdminLayout currentPath="/admin/payouts">
      <div className="flex flex-col gap-6 w-full">
        {/* En-tête */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-text-secondary text-xs mb-1">
              <span>{tx('TOKPa Administration')}</span>
              <MIcon name="chevron_right" className="text-[14px]" />
              <span className="text-primary font-semibold">{tr('Gestion des Payouts', 'Payout Management')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-h1 text-h1 text-text-main tracking-tight">
                {tr('Gestion des Payouts FedaPay', 'FedaPay Payout Management')}
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-success-light px-3 py-1 text-xs font-bold text-success-dark">
                <span className="h-2 w-2 rounded-full bg-success" />
                {payoutSource === 'api'
                  ? tr('Passerelle FedaPay API', 'FedaPay API Gateway')
                  : tr('Passerelle FedaPay Sandbox', 'FedaPay Sandbox Gateway')}
              </span>
            </div>
            <p className="font-body text-body text-text-secondary mt-1 max-w-[760px]">
              {tr(
                'Réglez les gains des livreurs et les primes des managers de zone directement via FedaPay (MTN MoMo, Moov Money, Compte FedaPay).',
                'Pay delivery riders and zone managers directly via FedaPay (MTN MoMo, Moov Money, FedaPay wallet).',
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={exportCsv}
              disabled={payouts.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-default bg-bg-card px-4 py-2.5 text-label font-semibold text-text-main hover:bg-bg-secondary disabled:opacity-50 cursor-pointer"
            >
              <MIcon name="download" className="text-[18px]" />
              {tr('Exporter CSV', 'Export CSV')}
            </button>
            <button
              type="button"
              onClick={() => void handleBatchPayout()}
              disabled={selectedKeys.length === 0 || batchSubmitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2.5 text-label font-bold text-on-primary shadow-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
            >
              <MIcon name={batchSubmitting ? 'sync' : 'send_money'} className={`text-[18px] ${batchSubmitting ? 'animate-spin' : ''}`} />
              {tr(
                `Payer la sélection (${selectedKeys.length})`,
                `Pay selected (${selectedKeys.length})`,
              )}
            </button>
          </div>
        </header>

        {/* KPIs */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-text-secondary text-xs font-semibold uppercase">
              <span>{tr('Solde dû Livreurs', 'Riders Due Balance')}</span>
              <MIcon name="two_wheeler" className="text-primary-container text-[22px]" />
            </div>
            <p className="mt-2 font-h1 text-h2 text-text-main font-bold">{fmtFcfa(stats.dueLivreurs)}</p>
            <p className="mt-1 text-xs text-text-secondary">
              {tr(`${stats.livreurCount} livreur(s) actif(s)`, `${stats.livreurCount} active rider(s)`)}
            </p>
          </div>

          <div className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-text-secondary text-xs font-semibold uppercase">
              <span>{tr('Solde dû Managers', 'Managers Due Balance')}</span>
              <MIcon name="supervisor_account" className="text-primary-container text-[22px]" />
            </div>
            <p className="mt-2 font-h1 text-h2 text-text-main font-bold">{fmtFcfa(stats.dueManagers)}</p>
            <p className="mt-1 text-xs text-text-secondary">
              {tr(`${stats.managerCount} manager(s) de zone`, `${stats.managerCount} zone manager(s)`)}
            </p>
          </div>

          <div className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-text-secondary text-xs font-semibold uppercase">
              <span>{tr('Total versé via FedaPay', 'Total Paid via FedaPay')}</span>
              <MIcon name="account_balance_wallet" className="text-success text-[22px]" />
            </div>
            <p className="mt-2 font-h1 text-h2 text-success font-bold">{fmtFcfa(stats.totalPaid)}</p>
            <p className="mt-1 text-xs text-text-secondary">
              {tr(`${stats.payoutCount} transaction(s) validée(s)`, `${stats.payoutCount} completed payout(s)`)}
            </p>
          </div>

          <div className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-text-secondary text-xs font-semibold uppercase">
              <span>{tr('Canaux FedaPay Bénin', 'FedaPay Benin Channels')}</span>
              <MIcon name="payments" className="text-info text-[22px]" />
            </div>
            <p className="mt-2 font-h2 text-h3 text-text-main font-bold">MTN MoMo · Moov · Wallet</p>
            <p className="mt-1 text-xs text-text-secondary">
              {tr('Devise XOF (FCFA) · Règlement instantané', 'Currency XOF (FCFA) · Instant settlement')}
            </p>
          </div>
        </section>

        {/* Onglets & Filtres */}
        <section className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-xl border border-border-default bg-bg-card p-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: tr(`Tous (${stats.beneficiaryCount})`, `All (${stats.beneficiaryCount})`) },
                { id: 'livreur', label: tr(`Livreurs (${stats.livreurCount})`, `Riders (${stats.livreurCount})`) },
                { id: 'manager', label: tr(`Managers (${stats.managerCount})`, `Managers (${stats.managerCount})`) },
                { id: 'history', label: tr(`Historique FedaPay (${payouts.length})`, `FedaPay History (${payouts.length})`) },
                { id: 'payroll', label: tr(`Lots de Paie Mensuelle (${payrollBatches.length})`, `Monthly Payroll (${payrollBatches.length})`) },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-lg px-3.5 py-2 text-label font-semibold transition-all cursor-pointer ${
                  tab === item.id
                    ? 'bg-primary-container text-on-primary shadow-sm'
                    : 'bg-bg-secondary text-text-secondary hover:text-text-main'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab !== 'payroll' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <MIcon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary text-[18px]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tr('Nom, téléphone, zone, réf…', 'Name, phone, zone, ref…')}
                  className="w-56 rounded-lg border border-border-default bg-bg-secondary py-2 pl-9 pr-3 text-label text-text-main placeholder:text-text-tertiary focus:border-primary focus:outline-none"
                />
              </div>

              {tab !== 'history' && (
                <select
                  value={zoneFilter}
                  onChange={(e) => setZoneFilter(e.target.value)}
                  aria-label={tr('Filtrer par zone', 'Filter by zone')}
                  className="rounded-lg border border-border-default bg-bg-secondary px-3 py-2 text-label text-text-main focus:border-primary focus:outline-none"
                >
                  <option value="all">{tr('Toutes les zones', 'All zones')}</option>
                  {zones.map((z) => (
                    <option key={z.id} value={String(z.id)}>
                      {z.nom}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </section>

        {/* Contenu principal */}
        {loading ? (
          <div className="grid grid-cols-1 gap-4">
            <SkeletonBlock className="h-24 w-full" />
            <DetailPanelSkeleton />
          </div>
        ) : err ? (
          <ApiErrorState
            title={tr('Impossible de charger les payouts', 'Unable to load payouts')}
            message={err}
            onRetry={reload}
          />
        ) : tab === 'payroll' ? (
          <div className="space-y-6">
            {/* Paramètres salaires mensuels & jour de paiement */}
            <section className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-h2 text-h3 text-text-main font-bold">
                    {tr('Paramètres de Paie Mensuelle', 'Monthly Payroll Settings')}
                  </h2>
                  <p className="text-xs text-text-secondary">
                    {tr(
                      'Définissez les salaires mensuels fixes (livreurs & managers) et le jour du mois autorisant la préparation du lot.',
                      'Configure monthly fixed salaries (riders & managers) and the day of month for batch preparation.',
                    )}
                  </p>
                </div>
                <div className="text-xs text-text-secondary">
                  {tr(
                    `Actuel : Livreur ${fmtFcfa(payrollSettings.salary_livreur)} · Manager ${fmtFcfa(payrollSettings.salary_manager)} · Jour ${payrollSettings.payment_day}`,
                    `Current: Rider ${fmtFcfa(payrollSettings.salary_livreur)} · Manager ${fmtFcfa(payrollSettings.salary_manager)} · Day ${payrollSettings.payment_day}`,
                  )}
                </div>
              </div>

              <form onSubmit={handleSavePayrollSettings} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="payroll-sal-liv">
                    {tr('Salaire Livreur (FCFA)', 'Rider Salary (XOF)')}
                  </label>
                  <input
                    id="payroll-sal-liv"
                    type="number"
                    min={1}
                    value={salaryLivInput}
                    onChange={(e) => setSalaryLivInput(e.target.value)}
                    className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-sm text-text-main focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="payroll-sal-mgr">
                    {tr('Salaire Manager (FCFA)', 'Manager Salary (XOF)')}
                  </label>
                  <input
                    id="payroll-sal-mgr"
                    type="number"
                    min={1}
                    value={salaryMgrInput}
                    onChange={(e) => setSalaryMgrInput(e.target.value)}
                    className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-sm text-text-main focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="payroll-pay-day">
                    {tr('Jour de paie (1–28)', 'Pay day (1–28)')}
                  </label>
                  <input
                    id="payroll-pay-day"
                    type="number"
                    min={1}
                    max={28}
                    value={payDayInput}
                    onChange={(e) => setPayDayInput(e.target.value)}
                    className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-sm text-text-main focus:border-primary focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingPayrollSettings}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary-container px-4 py-2.5 text-label font-bold text-on-primary shadow-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  <MIcon name={savingPayrollSettings ? 'sync' : 'save'} className={`text-[18px] ${savingPayrollSettings ? 'animate-spin' : ''}`} />
                  {savingPayrollSettings ? tr('Enregistrement…', 'Saving…') : tr('Enregistrer la paie', 'Save settings')}
                </button>
              </form>
            </section>

            {/* Liste des lots & Préparation */}
            <section className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-h2 text-h3 text-text-main font-bold">
                    {tr('Lots de Paie Mensuelle', 'Monthly Payroll Batches')}
                  </h2>
                  <p className="text-xs text-text-secondary">
                    {tr(
                      'Préparez le lot du mois courant, vérifiez les comptes Mobile Money configurés puis validez par confirmation sécurisée.',
                      'Prepare the current month batch, inspect configured Mobile Money wallets, then confirm securely.',
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="month"
                    value={periodFilter}
                    onChange={(e) => setPeriodFilter(e.target.value)}
                    aria-label={tr('Filtrer par période (AAAA-MM)', 'Filter by period (YYYY-MM)')}
                    className="rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-label text-text-main focus:border-primary focus:outline-none"
                  />
                  {periodFilter && (
                    <button
                      type="button"
                      onClick={() => setPeriodFilter('')}
                      className="rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-xs font-semibold text-text-secondary hover:text-text-main cursor-pointer"
                    >
                      {tr('Réinitialiser', 'Reset')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handlePrepareBatch}
                    disabled={preparingBatch}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-label font-bold text-on-primary shadow-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                  >
                    <MIcon name={preparingBatch ? 'sync' : 'playlist_add_check'} className={`text-[18px] ${preparingBatch ? 'animate-spin' : ''}`} />
                    {preparingBatch ? tr('Préparation…', 'Preparing…') : tr('Préparer le lot du mois', 'Prepare monthly batch')}
                  </button>
                </div>
              </div>

              {payrollBatches.length === 0 ? (
                <EmptyState
                  icon={<MIcon name="payments" className="text-4xl text-primary" />}
                  title={tr('Aucun lot de paie pour le moment', 'No payroll batches yet')}
                  description={tr(
                    'Cliquez sur « Préparer le lot du mois » lorsque la date de paie configurée est atteinte.',
                    'Click "Prepare monthly batch" once the configured pay day has been reached.',
                  )}
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-border-default text-sm">
                    <thead className="bg-bg-secondary text-left text-xs uppercase text-text-secondary">
                      <tr>
                        <th className="px-4 py-3 font-semibold">{tr('Période', 'Period')}</th>
                        <th className="px-4 py-3 font-semibold">{tr('Date prévue', 'Scheduled')}</th>
                        <th className="px-4 py-3 font-semibold">{tr('Bénéficiaires', 'Recipients')}</th>
                        <th className="px-4 py-3 font-semibold">{tr('Montant total', 'Total amount')}</th>
                        <th className="px-4 py-3 font-semibold">{tr('Statut', 'Status')}</th>
                        <th className="px-4 py-3 font-semibold text-right">{tr('Actions', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-default">
                      {payrollBatches.map((batch) => {
                        const badge = payrollBatchBadge(batch.status);
                        const isSelected = selectedBatch?.id === batch.id;
                        return (
                          <tr
                            key={batch.id}
                            className={`transition-colors ${isSelected ? 'bg-primary-container/10' : 'hover:bg-bg-secondary/50'}`}
                          >
                            <td className="px-4 py-3 font-mono font-bold text-text-main">{batch.period}</td>
                            <td className="px-4 py-3 text-xs text-text-secondary">{batch.scheduled_for || '—'}</td>
                            <td className="px-4 py-3 text-text-main">
                              {batch.recipient_count}
                              {typeof batch.sent_count === 'number' && batch.sent_count > 0 && (
                                <span className="ml-2 text-xs text-success">
                                  ({batch.sent_count} {tr('envoyés', 'sent')})
                                </span>
                              )}
                              {typeof batch.failed_count === 'number' && batch.failed_count > 0 && (
                                <span className="ml-2 text-xs text-error">
                                  ({batch.failed_count} {tr('échecs', 'failed')})
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 font-bold text-text-main">{fmtFcfa(batch.total_amount)}</td>
                            <td className="px-4 py-3">
                              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleOpenBatchDetail(batch.id)}
                                  className="rounded-lg border border-border-default bg-bg-secondary px-2.5 py-1.5 text-xs font-semibold text-text-main hover:bg-surface cursor-pointer"
                                >
                                  {tr('Détails', 'Details')}
                                </button>
                                {batch.status === 'awaiting_confirmation' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={refreshingBatchId === batch.id}
                                      onClick={() => handleRefreshBatch(batch.id)}
                                      className="rounded-lg border border-border-default bg-bg-secondary px-2.5 py-1.5 text-xs font-semibold text-text-main hover:bg-surface disabled:opacity-50 cursor-pointer"
                                    >
                                      {refreshingBatchId === batch.id ? '…' : tr('Actualiser', 'Refresh')}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openConfirmBatchModal(batch)}
                                      className="rounded-lg bg-primary-container px-2.5 py-1.5 text-xs font-bold text-on-primary hover:bg-primary-hover cursor-pointer"
                                    >
                                      {tr('Confirmer & Payer', 'Confirm & Pay')}
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Détail du lot sélectionné */}
            {(loadingBatchDetail || selectedBatch) && (
              <section className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm space-y-4">
                {loadingBatchDetail ? (
                  <DetailPanelSkeleton />
                ) : selectedBatch ? (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2.5">
                          <h3 className="font-h2 text-h3 text-text-main font-bold">
                            {tr(`Lot de paie ${selectedBatch.period}`, `Payroll batch ${selectedBatch.period}`)}
                          </h3>
                          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${payrollBatchBadge(selectedBatch.status).cls}`}>
                            {payrollBatchBadge(selectedBatch.status).label}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-text-secondary">
                          {tr(
                            `${selectedBatch.recipient_count} bénéficiaire(s) · Total ${fmtFcfa(selectedBatch.total_amount)}`,
                            `${selectedBatch.recipient_count} recipient(s) · Total ${fmtFcfa(selectedBatch.total_amount)}`,
                          )}
                          {selectedBatch.confirmed_at ? ` · ${tr('Confirmé le', 'Confirmed on')} ${formatDateTime(selectedBatch.confirmed_at)}` : ''}
                        </p>
                        {selectedBatch.failure_summary && (
                          <p className="mt-1 text-xs text-error font-semibold">{selectedBatch.failure_summary}</p>
                        )}
                      </div>

                      {selectedBatch.status === 'awaiting_confirmation' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={refreshingBatchId === selectedBatch.id}
                            onClick={() => handleRefreshBatch(selectedBatch.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-xs font-semibold text-text-main hover:bg-surface disabled:opacity-50 cursor-pointer"
                          >
                            <MIcon name="refresh" className={`text-[16px] ${refreshingBatchId === selectedBatch.id ? 'animate-spin' : ''}`} />
                            {tr('Actualiser les profils', 'Refresh wallets')}
                          </button>
                          <button
                            type="button"
                            disabled={Number(selectedBatch.blocked_count ?? 0) > 0}
                            onClick={() => openConfirmBatchModal(selectedBatch)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-xs font-bold text-on-primary shadow-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                          >
                            <MIcon name="lock" className="text-[16px]" />
                            {tr('Confirmer & Exécuter la paie', 'Confirm & Execute payroll')}
                          </button>
                        </div>
                      )}
                    </div>

                    {Number(selectedBatch.blocked_count ?? 0) > 0 && (
                      <div className="rounded-xl border border-amber-border bg-amber-light p-3 text-xs text-amber-text flex items-center gap-2">
                        <MIcon name="warning" className="text-[18px] shrink-0" />
                        <span>
                          {tr(
                            `${selectedBatch.blocked_count} bénéficiaire(s) n'ont pas encore configuré leur numéro Mobile Money. Demandez-leur de compléter leur profil de paiement puis cliquez sur « Actualiser les profils ».`,
                            `${selectedBatch.blocked_count} recipient(s) have not configured their Mobile Money wallet yet. Ask them to complete their payout profile then click "Refresh wallets".`,
                          )}
                        </span>
                      </div>
                    )}

                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-border-default text-sm">
                        <thead className="bg-bg-secondary text-left text-xs uppercase text-text-secondary">
                          <tr>
                            <th className="px-4 py-3 font-semibold">{tr('Employé', 'Employee')}</th>
                            <th className="px-4 py-3 font-semibold">{tr('Rôle', 'Role')}</th>
                            <th className="px-4 py-3 font-semibold">{tr('Montant', 'Amount')}</th>
                            <th className="px-4 py-3 font-semibold">{tr('Téléphone / Opérateur', 'Phone / Operator')}</th>
                            <th className="px-4 py-3 font-semibold">{tr('Statut', 'Status')}</th>
                            <th className="px-4 py-3 font-semibold">{tr('Réf. / Motif', 'Ref / Reason')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-default">
                          {(selectedBatch.items ?? []).map((item) => {
                            const ib = payrollItemBadge(item.status);
                            return (
                              <tr key={item.id} className="hover:bg-bg-secondary/50">
                                <td className="px-4 py-3">
                                  <div className="font-semibold text-text-main">{item.employee_name}</div>
                                  {item.employee_email && (
                                    <div className="text-xs text-text-secondary">{item.employee_email}</div>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <span className="inline-flex items-center rounded-full bg-bg-secondary px-2 py-0.5 text-xs font-semibold text-text-main">
                                    {item.employee_role === 'manager' ? 'Manager' : 'Livreur'}
                                  </span>
                                </td>
                                <td className="px-4 py-3 font-bold text-text-main">{fmtFcfa(item.amount)}</td>
                                <td className="px-4 py-3 text-xs">
                                  <div className="font-mono text-text-main">{item.payout_phone || '—'}</div>
                                  <div className="text-text-secondary">{operatorLabel(item.payout_operator)}</div>
                                </td>
                                <td className="px-4 py-3">
                                  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${ib.cls}`}>
                                    {ib.label}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-xs">
                                  {item.provider_reference && (
                                    <div className="font-mono text-text-main">{item.provider_reference}</div>
                                  )}
                                  {item.failure_reason && (
                                    <div className="text-error">{item.failure_reason}</div>
                                  )}
                                  {!item.provider_reference && !item.failure_reason && '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : null}
              </section>
            )}
          </div>
        ) : tab === 'history' ? (
          <section className="rounded-xl border border-border-default bg-bg-card shadow-sm overflow-hidden">
            {filteredHistory.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon={<MIcon name="receipt_long" className="text-4xl text-primary" />}
                  title={tr('Aucun payout exécuté', 'No payouts executed yet')}
                  description={tr(
                    'Les versements FedaPay effectués aux livreurs et managers apparaîtront ici avec leur référence.',
                    'FedaPay payouts sent to riders and managers will appear here with their reference.',
                  )}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-bg-secondary text-text-secondary font-micro text-micro uppercase tracking-wider">
                      <th className="py-3 px-4">{tr('Référence FedaPay', 'FedaPay Ref')}</th>
                      <th className="py-3 px-4">{tr('Bénéficiaire', 'Beneficiary')}</th>
                      <th className="py-3 px-4">{tr('Canal & Téléphone', 'Channel & Phone')}</th>
                      <th className="py-3 px-4">{tr('Montant', 'Amount')}</th>
                      <th className="py-3 px-4">{tr('Statut', 'Status')}</th>
                      <th className="py-3 px-4">{tr('Date', 'Date')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default text-sm">
                    {filteredHistory.map((p) => {
                      const badge = statusBadge(p.status);
                      return (
                        <tr key={p.id} className="hover:bg-bg-secondary transition-colors">
                          <td className="py-3 px-4 font-mono text-xs font-bold text-text-main">
                            <div>{p.fedapay_ref}</div>
                            <span className="font-sans text-[11px] font-normal text-text-tertiary">
                              {p.mode === 'api' ? 'FedaPay API' : 'Sandbox FedaPay'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-text-main">{p.beneficiary_name}</div>
                            <div className="flex items-center gap-1.5 text-xs text-text-secondary">
                              <span className="rounded bg-surface-container px-1.5 py-0.5 text-[10px] font-bold uppercase">
                                {p.beneficiary_role}
                              </span>
                              {p.zone_name && <span>· {p.zone_name}</span>}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-text-main">{channelLabel(p.channel)}</div>
                            <div className="text-xs text-text-secondary">{p.phone}</div>
                          </td>
                          <td className="py-3 px-4 font-price font-bold text-text-main">{fmtFcfa(p.amount)}</td>
                          <td className="py-3 px-4">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs text-text-secondary">{formatDateTime(p.created_at)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : (
          <section className="rounded-xl border border-border-default bg-bg-card shadow-sm overflow-hidden">
            {filteredBeneficiaries.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon={<MIcon name="group_off" className="text-4xl text-primary" />}
                  title={tr('Aucun bénéficiaire trouvé', 'No beneficiary found')}
                  description={tr(
                    'Aucun livreur ou manager ne correspond aux filtres sélectionnés.',
                    'No rider or manager matches the current filters.',
                  )}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-bg-secondary text-text-secondary font-micro text-micro uppercase tracking-wider">
                      <th className="py-3 px-4 w-10">
                        <input
                          type="checkbox"
                          aria-label={tr('Sélectionner tous les bénéficiaires payables', 'Select all payable beneficiaries')}
                          checked={
                            payableFiltered.length > 0 &&
                            payableFiltered.every((b) => selectedKeys.includes(rowKey(b)))
                          }
                          onChange={toggleSelectAllPayable}
                          className="h-4 w-4 rounded border-border-default cursor-pointer"
                        />
                      </th>
                      <th className="py-3 px-4">{tr('Bénéficiaire', 'Beneficiary')}</th>
                      <th className="py-3 px-4">{tr('Zone & Contact', 'Zone & Contact')}</th>
                      <th className="py-3 px-4">{tr('Activité', 'Activity')}</th>
                      <th className="py-3 px-4">{tr('Gains calculés', 'Earned')}</th>
                      <th className="py-3 px-4">{tr('Déjà versé', 'Paid')}</th>
                      <th className="py-3 px-4">{tr('Reste à payer', 'Due')}</th>
                      <th className="py-3 px-4 text-right">{tr('Action FedaPay', 'FedaPay Action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default text-sm">
                    {filteredBeneficiaries.map((b) => {
                      const key = rowKey(b);
                      const checked = selectedKeys.includes(key);
                      const canBatch = b.dueAmount >= 100 && b.phone.trim() !== '';
                      return (
                        <tr key={key} className="hover:bg-bg-secondary transition-colors">
                          <td className="py-3 px-4">
                            <input
                              type="checkbox"
                              disabled={!canBatch}
                              checked={checked}
                              onChange={() => toggleSelect(b)}
                              aria-label={tr(`Sélectionner ${b.name}`, `Select ${b.name}`)}
                              className="h-4 w-4 rounded border-border-default cursor-pointer disabled:opacity-40"
                            />
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-xs font-bold text-primary-container">
                                {initials(b.name)}
                              </div>
                              <div>
                                <div className="font-semibold text-text-main">{b.name}</div>
                                <span
                                  className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                    b.role === 'livreur'
                                      ? 'bg-info-light text-info-dark'
                                      : 'bg-amber-light text-amber-text'
                                  }`}
                                >
                                  {b.role === 'livreur' ? tr('Livreur', 'Rider') : tr('Manager', 'Manager')}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-text-main">{b.zoneName}</div>
                            <div className="text-xs text-text-secondary">
                              {b.phone || tr('Téléphone non renseigné', 'No phone')}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-text-secondary">{b.activityLabel}</td>
                          <td className="py-3 px-4 font-price text-text-main">{fmtFcfa(b.grossEarned)}</td>
                          <td className="py-3 px-4 font-price text-text-secondary">{fmtFcfa(b.paidTotal)}</td>
                          <td className="py-3 px-4 font-price font-bold text-primary-container">
                            {fmtFcfa(b.dueAmount)}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => openPayoutModal(b)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-primary-container px-3 py-1.5 text-xs font-bold text-on-primary hover:bg-primary-hover cursor-pointer"
                            >
                              <MIcon name="payments" className="text-[15px]" />
                              {tr('Payer via FedaPay', 'Pay via FedaPay')}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Modale Payout FedaPay */}
      {modalTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr('Exécuter un payout FedaPay', 'Execute FedaPay Payout')}
          onClick={() => !submitting && setModalTarget(null)}
        >
          <form
            onSubmit={handleConfirmPayout}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[520px] max-h-[90vh] overflow-y-auto rounded-2xl border border-border-default bg-bg-card p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-primary-container">
                  {tr('Décaissement FedaPay (XOF)', 'FedaPay Payout (XOF)')}
                </span>
                <h2 className="font-h2 text-h2 text-text-main mt-0.5">{modalTarget.name}</h2>
                <p className="text-xs text-text-secondary">
                  {modalTarget.role === 'livreur' ? tr('Livreur', 'Rider') : tr('Manager de zone', 'Zone Manager')} ·{' '}
                  {modalTarget.zoneName} · {tr('Solde dû estimé :', 'Estimated due:')} <strong>{fmtFcfa(modalTarget.dueAmount)}</strong>
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalTarget(null)}
                aria-label={tx('Fermer')}
                className="rounded-lg border border-border-default bg-bg-secondary p-1.5 text-text-secondary hover:text-text-main cursor-pointer"
              >
                <MIcon name="close" className="text-[18px]" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="payout-amount">
                  {tr('Montant du payout (FCFA)', 'Payout amount (FCFA)')}
                </label>
                <input
                  id="payout-amount"
                  type="number"
                  min={100}
                  step={50}
                  required
                  value={modalAmount}
                  onChange={(e) => setModalAmount(e.target.value)}
                  className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2.5 font-price text-base font-bold text-text-main focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="payout-phone">
                  {tr('Numéro Mobile Money Bénin', 'Benin Mobile Money Number')}
                </label>
                <input
                  id="payout-phone"
                  type="tel"
                  required
                  value={modalPhone}
                  onChange={(e) => setModalPhone(e.target.value)}
                  placeholder="+229 97 00 00 00"
                  className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2.5 text-sm text-text-main focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="payout-channel">
                  {tr('Canal de versement FedaPay', 'FedaPay Payout Channel')}
                </label>
                <select
                  id="payout-channel"
                  value={modalChannel}
                  onChange={(e) => setModalChannel(e.target.value as FedaPayPayoutChannel)}
                  className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2.5 text-sm font-medium text-text-main focus:border-primary focus:outline-none"
                >
                  {FEDAPAY_CHANNELS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} — {c.hint}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="payout-note">
                  {tr('Motif / Référence interne', 'Reason / Internal note')}
                </label>
                <input
                  id="payout-note"
                  type="text"
                  maxLength={160}
                  value={modalNote}
                  onChange={(e) => setModalNote(e.target.value)}
                  className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-sm text-text-main focus:border-primary focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalTarget(null)}
                className="rounded-xl border border-border-default bg-bg-secondary px-4 py-2 text-label font-semibold text-text-main hover:bg-surface cursor-pointer"
              >
                {tx('Annuler')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-label font-bold text-on-primary shadow-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
              >
                <MIcon name={submitting ? 'sync' : 'check_circle'} className={`text-[18px] ${submitting ? 'animate-spin' : ''}`} />
                {submitting
                  ? tr('Envoi FedaPay…', 'Sending FedaPay…')
                  : tr('Confirmer le payout FedaPay', 'Confirm FedaPay Payout')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modale Confirmation Sécurisée du Lot de Paie */}
      {confirmBatchTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr('Confirmer le lot de paie', 'Confirm payroll batch')}
          onClick={() => !confirmingBatch && setConfirmBatchTarget(null)}
        >
          <form
            onSubmit={handleConfirmBatchSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[520px] max-h-[90vh] overflow-y-auto rounded-2xl border border-border-default bg-bg-card p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-primary-container">
                  {tr('Confirmation Sécurisée de Paie', 'Secure Payroll Confirmation')}
                </span>
                <h3 className="font-h2 text-h3 text-text-main font-bold mt-1">
                  {tr(`Lot ${confirmBatchTarget.period}`, `Batch ${confirmBatchTarget.period}`)}
                </h3>
                <p className="text-xs text-text-secondary">
                  {tr(
                    `${confirmBatchTarget.recipient_count} bénéficiaire(s) · Total ${fmtFcfa(confirmBatchTarget.total_amount)}`,
                    `${confirmBatchTarget.recipient_count} recipient(s) · Total ${fmtFcfa(confirmBatchTarget.total_amount)}`,
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={confirmingBatch}
                onClick={() => setConfirmBatchTarget(null)}
                aria-label={tr('Fermer', 'Close')}
                className="rounded-lg p-1 text-text-secondary hover:bg-bg-secondary hover:text-text-main cursor-pointer"
              >
                <MIcon name="close" className="text-[20px]" />
              </button>
            </div>

            <div className="rounded-xl border border-amber-border bg-amber-light p-3 text-xs text-amber-text">
              {tr(
                'Cette action déclenche les virements FedaPay irréversibles. Saisissez votre mot de passe administrateur (session 2FA < 10 min requise).',
                'This triggers irreversible FedaPay payouts. Enter your admin password (2FA session < 10 min required).',
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="batch-confirm-password">
                  {tr('Mot de passe administrateur', 'Admin password')}
                </label>
                <input
                  id="batch-confirm-password"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-sm text-text-main focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="batch-confirm-phrase">
                  {tr(
                    `Phrase de confirmation (exactement : PAYER ${confirmBatchTarget.period})`,
                    `Confirmation phrase (exact: PAYER ${confirmBatchTarget.period})`,
                  )}
                </label>
                <input
                  id="batch-confirm-phrase"
                  type="text"
                  required
                  value={confirmPhrase}
                  onChange={(e) => setConfirmPhrase(e.target.value)}
                  placeholder={`PAYER ${confirmBatchTarget.period}`}
                  className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-sm font-mono text-text-main focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-text-secondary mb-1" htmlFor="batch-confirm-total">
                  {tr(
                    `Confirmation du montant total (${Math.round(Number(confirmBatchTarget.total_amount ?? 0))} FCFA)`,
                    `Confirm total amount (${Math.round(Number(confirmBatchTarget.total_amount ?? 0))} XOF)`,
                  )}
                </label>
                <input
                  id="batch-confirm-total"
                  type="number"
                  required
                  min={1}
                  value={confirmTotal}
                  onChange={(e) => setConfirmTotal(e.target.value)}
                  className="w-full rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-sm font-bold text-text-main focus:border-primary focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={confirmingBatch}
                onClick={() => setConfirmBatchTarget(null)}
                className="rounded-xl border border-border-default bg-bg-secondary px-4 py-2 text-label font-semibold text-text-main hover:bg-surface cursor-pointer"
              >
                {tx('Annuler')}
              </button>
              <button
                type="submit"
                disabled={confirmingBatch}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-label font-bold text-on-primary shadow-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
              >
                <MIcon name={confirmingBatch ? 'sync' : 'verified_user'} className={`text-[18px] ${confirmingBatch ? 'animate-spin' : ''}`} />
                {confirmingBatch
                  ? tr('Exécution en cours…', 'Executing…')
                  : tr('Valider et lancer la paie', 'Confirm and run payroll')}
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}
