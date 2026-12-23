// Page admin de gestion de la paie mensuelle par lot via FedaPay (livreurs & managers).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import MIcon from '../../components/shared/MIcon';
import EmptyState from '../../components/shared/EmptyState';
import ApiErrorState from '../../components/shared/ApiErrorState';
import { DetailPanelSkeleton, SkeletonBlock } from '../../components/shared/Skeleton';
import { adminApi } from '../../services/api';
import { fmtFcfa, listOf, unwrap } from '../../services/api/unwrap';
import { initials, zoneNom } from '../../services/api/useLiveRows';
import {
  payrollApi,
  payrollOperatorLabel,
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

interface StaffMemberRow {
  id: number;
  name: string;
  role: PayoutBeneficiaryRole;
  email: string;
  zoneId: number | null;
  zoneName: string;
  statut: string;
  monthlySalary: number;
}

type PayoutTab = 'batches' | 'staff';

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
      return { cls: 'bg-bg-secondary text-text-secondary', label: tr('Prêt', 'Ready') };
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

const formatDateTime = (iso?: string | null) => {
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

const formatDateOnly = (iso?: string | null) => {
  if (!iso) return '—';
  const raw = String(iso).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Porto-Novo',
  });
};

export default function AdminPayoutsPage() {
  useLanguage();
  const [livreurs, setLivreurs] = useState<any[]>([]);
  const [managers, setManagers] = useState<any[]>([]);
  const [zones, setZones] = useState<{ id: number; nom: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [tab, setTab] = useState<PayoutTab>('batches');
  const [search, setSearch] = useState('');
  const [zoneFilter, setZoneFilter] = useState<string>('all');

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
  const [prepareNotice, setPrepareNotice] = useState<string | null>(null);
  const [refreshingBatchId, setRefreshingBatchId] = useState<number | null>(null);

  const [confirmBatchTarget, setConfirmBatchTarget] = useState<PayrollBatchSummary | null>(null);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [confirmTotal, setConfirmTotal] = useState('');
  const [confirmingBatch, setConfirmingBatch] = useState(false);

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
      payrollApi.getSettings(),
      payrollApi.listBatches(periodFilter ? { period: periodFilter } : undefined),
      fetchPagedChunks<any>((page) => adminApi.getUsers({ role: 'livreur', page }), {
        batchSize: 4,
        maxPages: MAX_PAGES,
        isAlive: () => alive,
        onChunk: (rows, progress) => {
          if (!alive) return;
          if (!isSilent || progress.done) setLivreurs(rows);
        },
      })
        .then((r) => r.rows)
        .catch(() => []),
      fetchPagedChunks<any>((page) => adminApi.getUsers({ role: 'manager', page }), {
        batchSize: 4,
        maxPages: MAX_PAGES,
        isAlive: () => alive,
        onChunk: (rows, progress) => {
          if (!alive) return;
          if (!isSilent || progress.done) setManagers(rows);
        },
      })
        .then((r) => r.rows)
        .catch(() => []),
      adminApi
        .getZones()
        .then((res) => listOf(unwrap(res)) as { id: number; nom: string }[])
        .catch(() => []),
    ])
      .then(([pSettings, pBatches, livs, mgrs, zns]) => {
        if (!alive) return;
        setPayrollSettings(pSettings);
        if (pSettings.salary_livreur > 0) setSalaryLivInput(String(pSettings.salary_livreur));
        if (pSettings.salary_manager > 0) setSalaryMgrInput(String(pSettings.salary_manager));
        if (pSettings.payment_day >= 1) setPayDayInput(String(pSettings.payment_day));

        const batches = listOf(pBatches) as PayrollBatchSummary[];
        setPayrollBatches(batches);
        setLivreurs(livs);
        setManagers(mgrs);
        setZones(zns);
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
      setPrepareNotice(null);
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
    setPrepareNotice(null);
    try {
      const batch = await payrollApi.prepareBatch();
      setSelectedBatch(batch);
      setTab('batches');
      toast.success(
        tr(
          `Lot ${batch.period} préparé (${batch.recipient_count} bénéficiaire(s)).`,
          `Batch ${batch.period} prepared (${batch.recipient_count} recipient(s)).`,
        ),
      );
      reload();
    } catch (e) {
      const msg = formatApiError(extractApiError(e));
      setPrepareNotice(msg);
      toast.error(msg);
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

  const staffRows = useMemo<StaffMemberRow[]>(() => {
    const mapUser = (u: any, role: PayoutBeneficiaryRole): StaffMemberRow => {
      const uid = Number(u.id);
      const zId = u?.profil?.zone_id ?? u?.profil?.zone?.id ?? null;
      const zName =
        u?.profil?.zone?.nom ||
        zones.find((z) => Number(z.id) === Number(zId))?.nom ||
        (u?.profil?.zone ? zoneNom(u.profil.zone) : '—');
      const name =
        u.nom_complet ||
        `${u.prenom ?? ''} ${u.nom ?? ''}`.trim() ||
        (role === 'livreur' ? `Livreur #${uid}` : `Manager #${uid}`);
      return {
        id: uid,
        name,
        role,
        email: String(u.email ?? ''),
        zoneId: zId ? Number(zId) : null,
        zoneName: zName,
        statut: String(u.statut ?? 'actif'),
        monthlySalary: role === 'livreur' ? payrollSettings.salary_livreur : payrollSettings.salary_manager,
      };
    };

    return [
      ...livreurs.map((u) => mapUser(u, 'livreur')),
      ...managers.map((u) => mapUser(u, 'manager')),
    ].sort((a, b) => a.name.localeCompare(b.name));
  }, [livreurs, managers, zones, payrollSettings.salary_livreur, payrollSettings.salary_manager]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffRows.filter((member) => {
      if (zoneFilter !== 'all' && String(member.zoneId ?? '') !== zoneFilter) return false;
      if (!q) return true;
      return (
        member.name.toLowerCase().includes(q) ||
        member.email.toLowerCase().includes(q) ||
        member.zoneName.toLowerCase().includes(q)
      );
    });
  }, [staffRows, search, zoneFilter]);

  const stats = useMemo(() => {
    const activeLivreurs = staffRows.filter((s) => s.role === 'livreur' && s.statut === 'actif').length;
    const activeManagers = staffRows.filter((s) => s.role === 'manager' && s.statut === 'actif').length;
    const completedAmount = payrollBatches
      .filter((b) => b.status === 'completed' || b.status === 'partially_failed')
      .reduce((sum, b) => sum + Number(b.total_amount || 0), 0);
    const awaitingCount = payrollBatches.filter((b) => b.status === 'awaiting_confirmation').length;
    return {
      activeLivreurs,
      activeManagers,
      staffCount: staffRows.length,
      completedAmount,
      awaitingCount,
    };
  }, [staffRows, payrollBatches]);

  const todayDay = new Date().getDate();
  const paydayReached = todayDay >= payrollSettings.payment_day;

  const exportCsv = () => {
    const items = selectedBatch?.items ?? [];
    if (items.length > 0 && selectedBatch) {
      const header = ['Periode', 'Employe', 'Role', 'Montant_XOF', 'Telephone', 'Operateur', 'Statut', 'Reference', 'Motif'];
      const lines = [
        header.join(';'),
        ...items.map((item) =>
          [
            selectedBatch.period,
            item.employee_name,
            item.employee_role,
            String(item.amount),
            item.payout_phone ?? '',
            payrollOperatorLabel(item.payout_operator),
            item.status,
            item.provider_reference ?? '',
            item.failure_reason ?? '',
          ]
            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
            .join(';'),
        ),
      ];
      const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tokpa-paie-${selectedBatch.period}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const header = ['Periode', 'Date_Prevue', 'Beneficiaires', 'Montant_Total_XOF', 'Statut', 'Date_Confirmation'];
    const lines = [
      header.join(';'),
      ...payrollBatches.map((b) =>
        [
          b.period,
          b.scheduled_for ?? '',
          String(b.recipient_count),
          String(b.total_amount),
          b.status,
          b.confirmed_at ?? '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(';'),
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tokpa-lots-paie-${new Date().toISOString().slice(0, 10)}.csv`;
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
                {tr('Paie Mensuelle & Payouts par Lot', 'Monthly Batch Payroll & Payouts')}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                  paydayReached ? 'bg-success-light text-success-dark' : 'bg-amber-light text-amber-text'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${paydayReached ? 'bg-success' : 'bg-amber'}`} />
                {tr(`FedaPay par lot · Jour ${payrollSettings.payment_day} du mois`, `FedaPay batch · Day ${payrollSettings.payment_day}`)}
              </span>
            </div>
            <p className="font-body text-body text-text-secondary mt-1 max-w-[780px]">
              {tr(
                `Aucun paiement individuel n’est autorisé : la rémunération des livreurs et managers est versée uniquement par lot mensuel FedaPay à partir du jour ${payrollSettings.payment_day} configuré dans les paramètres.`,
                `Individual payouts are disabled: riders and managers are paid exclusively via monthly FedaPay payroll batches starting on the configured day ${payrollSettings.payment_day}.`,
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={exportCsv}
              disabled={payrollBatches.length === 0 && !(selectedBatch?.items?.length)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-default bg-bg-card px-4 py-2.5 text-label font-semibold text-text-main hover:bg-bg-secondary disabled:opacity-50 cursor-pointer"
            >
              <MIcon name="download" className="text-[18px]" />
              {selectedBatch?.items?.length
                ? tr(`Exporter lot ${selectedBatch.period}`, `Export ${selectedBatch.period}`)
                : tr('Exporter CSV', 'Export CSV')}
            </button>
            <button
              type="button"
              onClick={handlePrepareBatch}
              disabled={preparingBatch}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2.5 text-label font-bold text-on-primary shadow-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
            >
              <MIcon name={preparingBatch ? 'sync' : 'playlist_add_check'} className={`text-[18px] ${preparingBatch ? 'animate-spin' : ''}`} />
              {preparingBatch ? tr('Préparation…', 'Preparing…') : tr('Préparer le lot du mois', 'Prepare monthly batch')}
            </button>
          </div>
        </header>

        {/* Alerte règle date de paie / retour 409 */}
        {prepareNotice && (
          <div
            role="status"
            className="rounded-xl border border-amber-border bg-amber-light p-3.5 text-xs text-amber-text flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2">
              <MIcon name="schedule" className="text-[18px] shrink-0" />
              <span>{prepareNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setPrepareNotice(null)}
              className="text-xs font-bold underline cursor-pointer shrink-0"
            >
              {tx('Fermer')}
            </button>
          </div>
        )}

        {/* KPIs */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-text-secondary text-xs font-semibold uppercase">
              <span>{tr('Salaire fixe Livreur', 'Rider Fixed Salary')}</span>
              <MIcon name="two_wheeler" className="text-primary-container text-[22px]" />
            </div>
            <p className="mt-2 font-h1 text-h2 text-text-main font-bold">{fmtFcfa(payrollSettings.salary_livreur)}</p>
            <p className="mt-1 text-xs text-text-secondary">
              {tr(`${stats.activeLivreurs} livreur(s) actif(s)`, `${stats.activeLivreurs} active rider(s)`)}
            </p>
          </div>

          <div className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-text-secondary text-xs font-semibold uppercase">
              <span>{tr('Salaire fixe Manager', 'Manager Fixed Salary')}</span>
              <MIcon name="supervisor_account" className="text-primary-container text-[22px]" />
            </div>
            <p className="mt-2 font-h1 text-h2 text-text-main font-bold">{fmtFcfa(payrollSettings.salary_manager)}</p>
            <p className="mt-1 text-xs text-text-secondary">
              {tr(`${stats.activeManagers} manager(s) actif(s)`, `${stats.activeManagers} active manager(s)`)}
            </p>
          </div>

          <div className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-text-secondary text-xs font-semibold uppercase">
              <span>{tr('Date de paie mensuelle', 'Monthly Pay Day')}</span>
              <MIcon name="event" className="text-info text-[22px]" />
            </div>
            <p className="mt-2 font-h1 text-h2 text-text-main font-bold">
              {tr(`Jour ${payrollSettings.payment_day}`, `Day ${payrollSettings.payment_day}`)}
            </p>
            <p className="mt-1 text-xs text-text-secondary">
              {paydayReached
                ? tr('Jour de paie atteint ce mois-ci', 'Pay day reached this month')
                : tr(`En attente du jour ${payrollSettings.payment_day} (aujourd’hui : ${todayDay})`, `Waiting for day ${payrollSettings.payment_day}`)}
            </p>
          </div>

          <div className="rounded-xl border border-border-default bg-bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-text-secondary text-xs font-semibold uppercase">
              <span>{tr('Lots exécutés via FedaPay', 'Executed FedaPay Batches')}</span>
              <MIcon name="account_balance_wallet" className="text-success text-[22px]" />
            </div>
            <p className="mt-2 font-h1 text-h2 text-success font-bold">{fmtFcfa(stats.completedAmount)}</p>
            <p className="mt-1 text-xs text-text-secondary">
              {tr(
                `${payrollBatches.length} lot(s) · ${stats.awaitingCount} en attente`,
                `${payrollBatches.length} batch(es) · ${stats.awaitingCount} awaiting`,
              )}
            </p>
          </div>
        </section>

        {/* Onglets & Filtres */}
        <section className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-xl border border-border-default bg-bg-card p-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'batches', label: tr(`Lots de Paie Mensuelle (${payrollBatches.length})`, `Monthly Payroll (${payrollBatches.length})`) },
                { id: 'staff', label: tr(`Effectif éligible (${stats.staffCount})`, `Eligible Staff (${stats.staffCount})`) },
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

          {tab === 'staff' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <MIcon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary text-[18px]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tr('Nom, email, zone…', 'Name, email, zone…')}
                  className="w-56 rounded-lg border border-border-default bg-bg-secondary py-2 pl-9 pr-3 text-label text-text-main placeholder:text-text-tertiary focus:border-primary focus:outline-none"
                />
              </div>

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
            title={tr('Impossible de charger les lots de paie', 'Unable to load payroll batches')}
            message={err}
            onRetry={reload}
          />
        ) : tab === 'batches' ? (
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
                      'Définissez les salaires mensuels fixes (livreurs & managers) et le jour du mois autorisant la préparation et l’exécution du lot.',
                      'Configure monthly fixed salaries (riders & managers) and the day of month for batch preparation and execution.',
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
                      'Chaque lot regroupe tous les livreurs et managers actifs. Vérifiez les comptes Mobile Money puis confirmez le lot complet.',
                      'Each batch covers all active riders and managers. Inspect Mobile Money wallets then confirm the whole batch.',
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
                </div>
              </div>

              {payrollBatches.length === 0 ? (
                <EmptyState
                  icon={<MIcon name="payments" className="text-4xl text-primary" />}
                  title={tr('Aucun lot de paie pour le moment', 'No payroll batches yet')}
                  description={tr(
                    `Les lots sont générés automatiquement à partir du jour ${payrollSettings.payment_day} du mois, ou via « Préparer le lot du mois » une fois la date atteinte.`,
                    `Batches are prepared automatically from day ${payrollSettings.payment_day} of the month, or via "Prepare monthly batch" once that date is reached.`,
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
                            <td className="px-4 py-3 text-xs text-text-secondary">{formatDateOnly(batch.scheduled_for)}</td>
                            <td className="px-4 py-3 text-text-main">
                              {batch.recipient_count}
                              {typeof batch.sent_count === 'number' && batch.sent_count > 0 && (
                                <span className="ml-2 text-xs text-success">
                                  ({batch.sent_count} {tr('envoyés', 'sent')})
                                </span>
                              )}
                              {typeof batch.failed_count === 'number' && batch.failed_count > 0 && (
                                <span className={`ml-2 text-xs ${batch.status === 'awaiting_confirmation' ? 'text-amber-text' : 'text-error'}`}>
                                  ({batch.failed_count}{' '}
                                  {batch.status === 'awaiting_confirmation'
                                    ? tr('bloqué(s)', 'blocked')
                                    : tr('échecs', 'failed')})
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

                      <div className="flex flex-wrap items-center gap-2">
                        {selectedBatch.status === 'awaiting_confirmation' ? (
                          <>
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
                              disabled={Number(selectedBatch.blocked_count ?? 0) > 0 || selectedBatch.recipient_count === 0}
                              onClick={() => openConfirmBatchModal(selectedBatch)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-xs font-bold text-on-primary shadow-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                            >
                              <MIcon name="lock" className="text-[16px]" />
                              {tr('Confirmer & Exécuter la paie', 'Confirm & Execute payroll')}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleOpenBatchDetail(selectedBatch.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-border-default bg-bg-secondary px-3 py-2 text-xs font-semibold text-text-main hover:bg-surface cursor-pointer"
                          >
                            <MIcon name="refresh" className="text-[16px]" />
                            {tr('Actualiser le statut', 'Refresh status')}
                          </button>
                        )}
                      </div>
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
                                  <div className="text-text-secondary">{payrollOperatorLabel(item.payout_operator)}</div>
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
        ) : (
          <section className="rounded-xl border border-border-default bg-bg-card shadow-sm overflow-hidden">
            {filteredStaff.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon={<MIcon name="group_off" className="text-4xl text-primary" />}
                  title={tr('Aucun membre trouvé', 'No staff member found')}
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
                      <th className="py-3 px-4">{tr('Bénéficiaire', 'Beneficiary')}</th>
                      <th className="py-3 px-4">{tr('Zone & Email', 'Zone & Email')}</th>
                      <th className="py-3 px-4">{tr('Statut compte', 'Account status')}</th>
                      <th className="py-3 px-4">{tr('Salaire mensuel fixe', 'Fixed monthly salary')}</th>
                      <th className="py-3 px-4 text-right">{tr('Mode de versement', 'Disbursement mode')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default text-sm">
                    {filteredStaff.map((member) => (
                      <tr key={`${member.role}:${member.id}`} className="hover:bg-bg-secondary transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-xs font-bold text-primary-container">
                              {initials(member.name)}
                            </div>
                            <div>
                              <div className="font-semibold text-text-main">{member.name}</div>
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  member.role === 'livreur'
                                    ? 'bg-info-light text-info-dark'
                                    : 'bg-amber-light text-amber-text'
                                }`}
                              >
                                {member.role === 'livreur' ? tr('Livreur', 'Rider') : tr('Manager', 'Manager')}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-text-main">{member.zoneName}</div>
                          <div className="text-xs text-text-secondary">{member.email || '—'}</div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              member.statut === 'actif'
                                ? 'bg-success-light text-success-dark'
                                : 'bg-bg-secondary text-text-secondary'
                            }`}
                          >
                            {member.statut === 'actif' ? tr('Actif', 'Active') : member.statut}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-price font-bold text-text-main">
                          {fmtFcfa(member.monthlySalary)}
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-text-secondary">
                          {member.statut === 'actif'
                            ? tr(`Lot mensuel (jour ${payrollSettings.payment_day})`, `Monthly batch (day ${payrollSettings.payment_day})`)
                            : tr('Exclu (compte inactif)', 'Excluded (inactive)')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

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
                'Cette action déclenche les virements FedaPay irréversibles du lot. Saisissez votre mot de passe administrateur (session 2FA < 10 min requise).',
                'This triggers irreversible FedaPay batch payouts. Enter your admin password (2FA session < 10 min required).',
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
