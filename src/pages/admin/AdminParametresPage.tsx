// Paramètres globaux de la plateforme côté administrateur et super-administrateur.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import toast from 'react-hot-toast';
import { adminApi, type AdminMessageTemplate } from '../../services/api';
import { payrollApi } from '../../services/api/payouts';
import { fmtFcfa, listOf, unwrap } from '../../services/api/unwrap';
import { extractApiError, formatApiError } from '../../utils/apiError';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import MIcon from '../../components/shared/MIcon';
import { adminDialogs } from '../../components/shared/AdminActionDialogs';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { useGlobalRefreshTick } from '../../hooks/useRefresh';
import { currentRole, currentUserName } from '../../routes/authGuard';
import { setMaintenanceState } from '../../services/maintenance/maintenanceStore';

type TabId = 'tab-market' | 'tab-commissions' | 'tab-delivery' | 'tab-negotiation' | 'tab-notifications';

const TABS: Array<{ id: TabId; icon: string; labelFr: string; labelEn: string }> = [
  { id: 'tab-market', icon: 'storefront', labelFr: 'Marché & Maintenance', labelEn: 'Market & Maintenance' },
  { id: 'tab-commissions', icon: 'percent', labelFr: 'Commissions & Paie', labelEn: 'Commissions & Payroll' },
  { id: 'tab-delivery', icon: 'two_wheeler', labelFr: 'Livraison & Zones', labelEn: 'Delivery & Zones' },
  { id: 'tab-negotiation', icon: 'handshake', labelFr: 'Négociation & Budgets', labelEn: 'Negotiation & Budgets' },
  { id: 'tab-notifications', icon: 'notifications_active', labelFr: 'Modèles & Diffusion', labelEn: 'Templates & Broadcast' },
];

export default function AdminParametresPage() {
  useLanguage();
  const refreshTick = useGlobalRefreshTick();
  const [activeTab, setActiveTab] = useState<TabId>('tab-market');

  // Zones (tab-delivery)
  const [zonesGrille, setZonesGrille] = useState<any[] | null>(null);
  const [zonesErr, setZonesErr] = useState<string | null>(null);

  // Maintenance (tab-market)
  const [maintenanceActive, setMaintenanceActive] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState(
    'La plateforme est actuellement en maintenance. Veuillez réessayer plus tard.',
  );

  // Commission & Payroll (tab-commissions)
  const [commissionRate, setCommissionRate] = useState<string>('5');
  const [salaryLivreur, setSalaryLivreur] = useState<string>('75000');
  const [salaryManager, setSalaryManager] = useState<string>('120000');
  const [paymentDay, setPaymentDay] = useState<string>('28');

  // Budget proposals settings (tab-negotiation)
  const [budgetExpirationHours, setBudgetExpirationHours] = useState<string>('12');
  const [autoAcceptEnabled, setAutoAcceptEnabled] = useState<boolean>(true);
  const [autoAcceptMinutes, setAutoAcceptMinutes] = useState<string>('10');

  // Message templates & Email broadcast (tab-notifications)
  const [templates, setTemplates] = useState<AdminMessageTemplate[]>([]);
  const [selectedTplKey, setSelectedTplKey] = useState<string>('');
  const [tplDraft, setTplDraft] = useState<string>('');
  const [savingTpl, setSavingTpl] = useState(false);
  const [broadcastSubject, setBroadcastSubject] = useState('');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  // General save/load state
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [savingAll, setSavingAll] = useState(false);

  const loadAll = async () => {
    setLoadingSettings(true);
    const [zonesRes, maintRes, commRes, payrollRes, expRes, autoRes, tplRes] = await Promise.allSettled([
      adminApi.getZones(),
      typeof adminApi.getMaintenance === 'function' ? adminApi.getMaintenance() : Promise.reject(new Error('skip')),
      typeof adminApi.getCommission === 'function' ? adminApi.getCommission() : Promise.reject(new Error('skip')),
      typeof payrollApi?.getSettings === 'function' ? payrollApi.getSettings() : Promise.reject(new Error('skip')),
      typeof adminApi.getBudgetExpiration === 'function' ? adminApi.getBudgetExpiration() : Promise.reject(new Error('skip')),
      typeof adminApi.getBudgetAutoAcceptance === 'function' ? adminApi.getBudgetAutoAcceptance() : Promise.reject(new Error('skip')),
      typeof adminApi.getMessageTemplates === 'function' ? adminApi.getMessageTemplates() : Promise.reject(new Error('skip')),
    ]);

    if (zonesRes.status === 'fulfilled') {
      setZonesGrille(listOf(unwrap(zonesRes.value)));
      setZonesErr(null);
    } else {
      setZonesErr(formatApiError(extractApiError(zonesRes.reason)));
    }

    if (maintRes.status === 'fulfilled') {
      const nextActive = Boolean(maintRes.value.active);
      const nextMsg = maintRes.value.message;
      setMaintenanceActive(nextActive);
      if (nextMsg) setMaintenanceMessage(nextMsg);
      setMaintenanceState({ active: nextActive, message: nextMsg });
    }

    if (commRes.status === 'fulfilled') {
      setCommissionRate(String(commRes.value.taux));
    }

    if (payrollRes.status === 'fulfilled') {
      if (payrollRes.value.salary_livreur > 0) setSalaryLivreur(String(payrollRes.value.salary_livreur));
      if (payrollRes.value.salary_manager > 0) setSalaryManager(String(payrollRes.value.salary_manager));
      if (payrollRes.value.payment_day >= 1) setPaymentDay(String(payrollRes.value.payment_day));
    }

    if (expRes.status === 'fulfilled') {
      setBudgetExpirationHours(String(expRes.value.hours));
    }

    if (autoRes.status === 'fulfilled') {
      setAutoAcceptEnabled(Boolean(autoRes.value.enabled));
      setAutoAcceptMinutes(String(autoRes.value.minutes));
    }

    if (tplRes.status === 'fulfilled' && tplRes.value) {
      const rawTpls = tplRes.value as unknown;
      const list: AdminMessageTemplate[] = Array.isArray(rawTpls)
        ? rawTpls
        : typeof rawTpls === 'object'
          ? Object.entries(rawTpls as Record<string, { label?: string; content?: string; variables?: string[] }>).map(
              ([key, tpl]) => ({
                key,
                label: String(tpl?.label ?? key),
                content: String(tpl?.content ?? ''),
                variables: Array.isArray(tpl?.variables) ? tpl.variables.map(String) : [],
              }),
            )
          : [];
      setTemplates(list);
      if (list.length > 0) {
        const current = list.find((t) => t.key === selectedTplKey) ?? list[0];
        setSelectedTplKey(current.key);
        setTplDraft(current.content);
      }
    }

    setLoadingSettings(false);
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.key === selectedTplKey) ?? null,
    [templates, selectedTplKey],
  );

  const templateValidation = useMemo(() => {
    if (!activeTemplate) return { missing: [] as string[], unknown: [] as string[] };
    const found = Array.from(tplDraft.matchAll(/\{([a-z][a-z0-9_]*)\}/g)).map((m) => m[1]);
    const allowed = new Set(activeTemplate.variables);
    const foundSet = new Set(found);
    return {
      missing: activeTemplate.variables.filter((v) => !foundSet.has(v)),
      unknown: Array.from(new Set(found.filter((v) => !allowed.has(v)))),
    };
  }, [activeTemplate, tplDraft]);

  const handleSelectTemplate = (key: string) => {
    setSelectedTplKey(key);
    const tpl = templates.find((t) => t.key === key);
    if (tpl) setTplDraft(tpl.content);
  };

  const handleSaveTemplate = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeTemplate || savingTpl) return;
    if (templateValidation.unknown.length > 0) {
      toast.error(
        tr(
          `Variables non autorisées : ${templateValidation.unknown.join(', ')}`,
          `Unknown variables: ${templateValidation.unknown.join(', ')}`,
        ),
      );
      return;
    }
    if (templateValidation.missing.length > 0) {
      toast.error(
        tr(
          `Variables obligatoires manquantes : ${templateValidation.missing.join(', ')}`,
          `Missing required variables: ${templateValidation.missing.join(', ')}`,
        ),
      );
      return;
    }
    setSavingTpl(true);
    try {
      await adminApi.updateMessageTemplate(activeTemplate.key, tplDraft);
      setTemplates((prev) =>
        prev.map((t) => (t.key === activeTemplate.key ? { ...t, content: tplDraft } : t)),
      );
      toast.success(tr('Modèle mis à jour.', 'Message template updated.'));
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setSavingTpl(false);
    }
  };

  const handleBroadcastEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (sendingBroadcast) return;
    const subject = broadcastSubject.trim();
    const message = broadcastMessage.trim();
    if (!subject || !message) {
      toast.error(tr('Renseignez un objet et un message.', 'Please enter a subject and message.'));
      return;
    }
    const ok = await adminDialogs.confirm(
      tr(
        `Envoyer cet email individuellement à tous les utilisateurs actifs (« ${subject} ») ?`,
        `Queue this email individually to all active users ("${subject}")?`,
      ),
      {
        title: tr('Diffuser un email global', 'Send Broadcast Email'),
        confirmLabel: tr('Envoyer', 'Send'),
      },
    );
    if (!ok) return;

    setSendingBroadcast(true);
    try {
      const res = await adminApi.broadcastEmail({ subject, message });
      const count = res?.data?.recipient_count ?? 0;
      toast.success(
        tr(
          `Diffusion ajoutée à la file d’attente (${count} destinataire(s)).`,
          `Broadcast queued for ${count} active recipient(s).`,
        ),
      );
      setBroadcastSubject('');
      setBroadcastMessage('');
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleSaveSettings = async () => {
    if (savingAll) return;

    const rate = Number(commissionRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      toast.error(tr('La commission globale doit être comprise entre 0 et 100 %.', 'Commission must be between 0 and 100%.'));
      return;
    }

    const expHours = Math.round(Number(budgetExpirationHours));
    if (!Number.isInteger(expHours) || expHours < 1 || expHours > 8760) {
      toast.error(tr('Le délai d’expiration doit être compris entre 1 et 8760 heures.', 'Expiration delay must be between 1 and 8760 hours.'));
      return;
    }

    const autoMin = Math.round(Number(autoAcceptMinutes));
    if (!Number.isInteger(autoMin) || autoMin < 1 || autoMin > 10080) {
      toast.error(tr('Le délai d’acceptation automatique doit être compris entre 1 et 10080 minutes.', 'Auto-accept delay must be between 1 and 10080 minutes.'));
      return;
    }

    const salLiv = Math.round(Number(salaryLivreur));
    const salMgr = Math.round(Number(salaryManager));
    const payDay = Math.round(Number(paymentDay));
    if (!Number.isFinite(salLiv) || salLiv < 1 || !Number.isFinite(salMgr) || salMgr < 1) {
      toast.error(tr('Les salaires mensuels doivent être supérieurs à 0 FCFA.', 'Monthly salaries must be positive XOF amounts.'));
      return;
    }
    if (!Number.isInteger(payDay) || payDay < 1 || payDay > 28) {
      toast.error(tr('Le jour de paiement doit être compris entre 1 et 28.', 'Payment day must be between 1 and 28.'));
      return;
    }

    setSavingAll(true);
    try {
      await Promise.all([
        adminApi.updateMaintenance({ active: maintenanceActive, message: maintenanceMessage.trim() || null }),
        adminApi.updateCommission(rate),
        adminApi.updateBudgetExpiration(expHours),
        adminApi.updateBudgetAutoAcceptance({ enabled: autoAcceptEnabled, minutes: autoMin }),
        payrollApi.updateSettings({
          salary_livreur: salLiv,
          salary_manager: salMgr,
          payment_day: payDay,
        }),
      ]);
      setMaintenanceState({
        active: maintenanceActive,
        message: maintenanceMessage.trim() || undefined,
      });
      toast.success(tr('Paramètres de la plateforme enregistrés.', 'Platform settings saved.'));
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setSavingAll(false);
    }
  };

  return (
    <AdminLayout currentPath="/admin/parametres">
      <div className="flex flex-col w-full gap-lg">
        {/* Header */}
        <div className="flex flex-col gap-lg">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-md">
            <div>
              <div className="flex items-center gap-xs text-text-secondary font-secondary text-secondary mb-xs">
                <span>{tx('TOKPa Administration')}</span>
                <MIcon name="chevron_right" className="text-[14px]" />
                <span className="text-primary-container font-label text-label font-medium">
                  {tx('Paramètres de la Plateforme')}
                </span>
              </div>
              <h1 className="font-h1 text-h1 text-text-main tracking-tight">
                {tx('Paramètres Généraux & Métier')}
              </h1>
              <p className="font-body text-body text-text-secondary mt-xs max-w-[768px]">
                {tr(
                  'Configurez la maintenance, les commissions, la paie mensuelle, les règles de négociation, les modèles d’emails et la diffusion globale.',
                  'Configure maintenance mode, commissions, monthly payroll, negotiation rules, message templates, and platform broadcasts.',
                )}
              </p>
            </div>
            <div className="flex items-center gap-sm self-start sm:self-auto shrink-0">
              <button
                className="px-md py-sm bg-bg-card hover:bg-bg-secondary text-text-secondary font-label text-label rounded-xl border border-border-default shadow-sm transition-all flex items-center gap-xs active:scale-95 cursor-pointer"
                id="resetDefaultsBtn"
                type="button"
                onClick={() => void loadAll()}
              >
                <MIcon name="restart_alt" className="text-[18px]" />
                <span>{tr('Recharger', 'Reload')}</span>
              </button>
              <button
                className="px-lg py-sm bg-primary-container hover:bg-primary-hover text-on-primary font-label text-label rounded-xl shadow-md hover:shadow-lg transition-all flex items-center gap-xs active:scale-95 disabled:opacity-60 cursor-pointer"
                id="saveChangesBtn"
                type="button"
                disabled={savingAll || loadingSettings}
                onClick={() => void handleSaveSettings()}
              >
                <MIcon name={savingAll ? 'sync' : 'save'} className={`text-[18px] ${savingAll ? 'animate-spin' : ''}`} />
                <span>{savingAll ? tr('Enregistrement…', 'Saving…') : tx('Enregistrer les modifications')}</span>
              </button>
            </div>
          </div>

          {/* Status strip */}
          <div className="bg-surface-container-low rounded-xl p-md flex flex-col md:flex-row md:items-center justify-between gap-md border border-border-default">
            <div className="flex items-center gap-md">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  maintenanceActive ? 'bg-amber-light text-amber-text' : 'bg-success-light text-success'
                }`}
              >
                <MIcon name={maintenanceActive ? 'construction' : 'verified'} className="text-[24px]" />
              </div>
              <div>
                <div className="flex items-center gap-sm">
                  <span className="font-label text-label font-bold text-text-main">
                    {maintenanceActive
                      ? tr('Mode maintenance activé', 'Maintenance mode active')
                      : tx('Plateforme opérationnelle')}
                  </span>
                  <span
                    className={`inline-flex items-center gap-xs px-sm py-xs rounded-full font-micro text-micro font-bold ${
                      maintenanceActive ? 'bg-amber-light text-amber-text' : 'bg-success-light text-success'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                        maintenanceActive ? 'bg-amber' : 'bg-success'
                      }`}
                    />
                    {maintenanceActive ? tr('MAINTENANCE', 'MAINTENANCE') : tx('FLUX EN DIRECT')}
                  </span>
                </div>
                <p className="font-secondary text-secondary text-text-secondary">
                  {tr(
                    `Commission : ${commissionRate}% • Expiration offres : ${budgetExpirationHours}h • Auto-validation : ${autoAcceptEnabled ? `${autoAcceptMinutes} min` : 'désactivée'}`,
                    `Commission: ${commissionRate}% • Offer expiry: ${budgetExpirationHours}h • Auto-accept: ${autoAcceptEnabled ? `${autoAcceptMinutes} min` : 'disabled'}`,
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-lg text-text-main">
              <div className="flex flex-col">
                <span className="font-micro text-micro text-text-tertiary uppercase">{tr('Rôle actif', 'Active role')}</span>
                <span className="font-secondary text-secondary font-medium">
                  {currentRole() === 'super_admin' ? 'Super Admin' : 'Admin'}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="font-micro text-micro text-text-tertiary uppercase">{tx('Gestionnaire')}</span>
                <span className="font-secondary text-secondary font-medium">{currentUserName() ?? 'Administrateur'}</span>
              </div>
            </div>
          </div>

          {/* Tab Bar */}
          <div className="flex flex-wrap items-center gap-xs bg-bg-card p-xs rounded-xl shadow-sm border border-border-default">
            {TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`tab-btn flex items-center gap-xs px-md py-sm rounded-lg font-label text-label transition-all active:scale-95 cursor-pointer ${
                    active
                      ? 'bg-surface-container-low text-primary-container font-semibold shadow-sm'
                      : 'text-text-secondary hover:text-text-main hover:bg-bg-secondary'
                  }`}
                >
                  <MIcon name={t.icon} className="text-[18px]" />
                  <span>{tr(t.labelFr, t.labelEn)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Contents — all sections remain mounted for reliable state & testing */}
        <div className="flex flex-col gap-lg">
          {/* 1. Marché & Maintenance */}
          <section className={`tab-content ${activeTab === 'tab-market' ? 'flex' : 'hidden'} flex-col gap-lg`} id="tab-market">
            <div className="bg-bg-card rounded-xl p-lg shadow-sm border border-border-default flex flex-col justify-between gap-lg">
              <div>
                <div className="flex items-start justify-between gap-md mb-md">
                  <div>
                    <span className="font-micro text-micro text-primary-container font-bold uppercase tracking-wider">
                      {tx('État Général')}
                    </span>
                    <h2 className="font-h2 text-h2 text-text-main mt-xs">{tx('Ouverture des Commandes en Ligne')}</h2>
                    <p className="font-secondary text-secondary text-text-secondary mt-xs">
                      {tr(
                        'Contrôlez le mode maintenance global : lorsqu’il est actif, les clients voient le bandeau d’indisponibilité tandis que l’administration reste accessible.',
                        'Control global maintenance mode: when enabled, clients see the maintenance banner while admins keep full access.',
                      )}
                    </p>
                  </div>
                  <label className="relative inline-flex items-center gap-2.5 cursor-pointer select-none shrink-0" aria-label={tr('Activer le mode maintenance', 'Toggle maintenance mode')}>
                    <input
                      checked={!maintenanceActive}
                      onChange={(e) => setMaintenanceActive(!e.target.checked)}
                      className="sr-only peer"
                      id="marketStatusToggle"
                      type="checkbox"
                    />
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-6 w-12 items-center rounded-full p-0.5 transition-colors duration-200 ${
                        !maintenanceActive ? 'bg-success' : 'bg-gray-300'
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-white/95 shadow-sm transition-transform duration-200 ${
                          !maintenanceActive ? 'translate-x-6' : 'translate-x-0'
                        }`}
                      />
                    </span>
                    <span
                      className={`text-xs font-bold ${
                        !maintenanceActive ? 'text-success' : 'text-text-secondary'
                      }`}
                    >
                      {!maintenanceActive ? tr('Ouvert', 'Open') : tr('Maintenance', 'Maintenance')}
                    </span>
                  </label>
                </div>

                <div
                  className={`inline-flex items-center gap-xs px-md py-xs rounded-full font-label text-label font-semibold ${
                    maintenanceActive ? 'bg-amber-light text-amber-text' : 'bg-success-light text-success'
                  }`}
                  id="marketBadgeWrapper"
                >
                  <span className={`w-2 h-2 rounded-full ${maintenanceActive ? 'bg-amber' : 'bg-success'}`} />
                  <span id="marketBadgeText">
                    {maintenanceActive
                      ? tr('Maintenance Active • Commandes publiques suspendues', 'Maintenance Active • Public orders paused')
                      : tx('Marché Actif • Prise de commande en direct')}
                  </span>
                </div>
              </div>

              <div className="bg-bg-secondary p-md rounded-xl flex flex-col gap-sm">
                <label htmlFor="maintenanceMessageInput" className="font-label text-label font-semibold text-text-main">
                  {tx('Message public en cas de fermeture exceptionnelle')}
                </label>
                <textarea
                  id="maintenanceMessageInput"
                  className="w-full bg-bg-card border border-border-default rounded-lg p-sm text-text-main font-body text-body focus:outline-none focus:border-primary"
                  placeholder={tx('Message affiché aux clients')}
                  rows={3}
                  maxLength={1000}
                  value={maintenanceMessage}
                  onChange={(e) => setMaintenanceMessage(e.target.value)}
                />
                <span className="font-micro text-micro text-text-tertiary">
                  {tr(
                    'Persisté via PUT /api/admin/maintenance et affiché sur les espaces Client, Livreur et Manager.',
                    'Persisted via PUT /api/admin/maintenance and shown across Client, Rider, and Manager apps.',
                  )}
                </span>
              </div>
            </div>
          </section>

          {/* 2. Commissions & Paie */}
          <section className={`tab-content ${activeTab === 'tab-commissions' ? 'flex' : 'hidden'} flex-col gap-lg`} id="tab-commissions">
            <div className="bg-bg-card rounded-xl p-lg shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-lg border border-border-default">
              <div className="flex items-start gap-md max-w-[672px]">
                <span className="w-12 h-12 rounded-xl bg-surface-container-low text-primary-container flex items-center justify-center shrink-0">
                  <MIcon name="store" className="text-[24px]" />
                </span>
                <div>
                  <div className="flex items-center gap-sm mb-xs">
                    <h2 className="font-h2 text-h2 text-text-main">{tx('Commission Ventes TOKPa')}</h2>
                    <span className="font-micro text-micro font-bold text-primary-container bg-surface-container-low px-sm py-xs rounded-full">
                      {tr('Taux unique', 'Single rate')}
                    </span>
                  </div>
                  <p className="font-secondary text-secondary text-text-secondary">
                    {tr(
                      "Prélevée sur l'ensemble des produits du marché (produits généraux, maraîchers & vivriers, articles & textiles).",
                      'Applied across all marketplace categories (general goods, fresh produce, and manufactured textiles).',
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-md bg-bg-secondary p-md rounded-xl shrink-0">
                <label htmlFor="commissionRateInput" className="font-label text-label font-medium text-text-secondary">
                  {tx('Commission globale')}
                </label>
                <div className="flex items-center gap-xs">
                  <input
                    id="commissionRateInput"
                    className="w-20 text-right font-price text-price text-text-main bg-bg-card border border-border-default rounded p-xs focus:outline-none focus:ring-1 focus:ring-primary-container"
                    min={0}
                    max={100}
                    step={0.5}
                    type="number"
                    value={commissionRate}
                    onChange={(e) => setCommissionRate(e.target.value)}
                  />
                  <span className="font-label text-label font-bold text-text-main">%</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-lg">
              {/* Paramètres de paie mensuelle backend (/admin/payroll/settings) */}
              <div className="bg-bg-card rounded-xl p-lg shadow-sm flex flex-col justify-between gap-md border border-border-default">
                <div>
                  <div className="flex items-center justify-between mb-xs">
                    <h2 className="font-h2 text-h2 text-text-main">{tr('Salaires Mensuels & Jour de Paie', 'Monthly Salaries & Pay Day')}</h2>
                    <MIcon name="account_balance_wallet" className="text-primary-container text-[24px]" />
                  </div>
                  <p className="font-secondary text-secondary text-text-secondary">
                    {tr(
                      'Montants fixes mensuels en XOF versés via les lots FedaPay et jour automatique de préparation (1 à 28).',
                      'Fixed monthly XOF salaries paid via FedaPay batches and automatic preparation day (1–28).',
                    )}
                  </p>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between p-sm rounded-lg bg-bg-secondary">
                    <label htmlFor="salaryLivreurInput" className="font-label text-label font-medium text-text-main">
                      {tr('Salaire mensuel Livreur', 'Rider monthly salary')}
                    </label>
                    <div className="flex items-center gap-xs">
                      <input
                        id="salaryLivreurInput"
                        type="number"
                        min={1}
                        step={500}
                        value={salaryLivreur}
                        onChange={(e) => setSalaryLivreur(e.target.value)}
                        className="w-28 text-right font-price text-price text-text-main bg-bg-card border border-border-default rounded p-xs focus:outline-none"
                      />
                      <span className="font-micro text-micro font-bold text-text-secondary">FCFA</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between p-sm rounded-lg bg-bg-secondary">
                    <label htmlFor="salaryManagerInput" className="font-label text-label font-medium text-text-main">
                      {tr('Salaire mensuel Manager', 'Manager monthly salary')}
                    </label>
                    <div className="flex items-center gap-xs">
                      <input
                        id="salaryManagerInput"
                        type="number"
                        min={1}
                        step={500}
                        value={salaryManager}
                        onChange={(e) => setSalaryManager(e.target.value)}
                        className="w-28 text-right font-price text-price text-text-main bg-bg-card border border-border-default rounded p-xs focus:outline-none"
                      />
                      <span className="font-micro text-micro font-bold text-text-secondary">FCFA</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between p-sm rounded-lg bg-bg-secondary">
                    <label htmlFor="paymentDayInput" className="font-label text-label font-medium text-text-main">
                      {tr('Jour de paie mensuelle (1–28)', 'Monthly pay day (1–28)')}
                    </label>
                    <input
                      id="paymentDayInput"
                      type="number"
                      min={1}
                      max={28}
                      value={paymentDay}
                      onChange={(e) => setPaymentDay(e.target.value)}
                      className="w-20 text-right font-price text-price text-text-main bg-bg-card border border-border-default rounded p-xs focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="font-micro text-micro text-text-tertiary">
                    {tr(`Aperçu : ${fmtFcfa(Number(salaryLivreur || 0))} / ${fmtFcfa(Number(salaryManager || 0))}`, '')}
                  </span>
                  <Link to="/admin/payouts" className="text-xs font-bold text-primary-container hover:underline">
                    {tr('Ouvrir Gestion des Payouts →', 'Open Payout Management →')}
                  </Link>
                </div>
              </div>

              {/* Rémunération des livreurs (info complémentaire préservée) */}
              <div className="bg-bg-card rounded-xl p-lg shadow-sm flex flex-col justify-between gap-md border border-border-default">
                <div>
                  <div className="flex items-center justify-between mb-xs">
                    <h2 className="font-h2 text-h2 text-text-main">{tx('Rémunération des Livreurs')}</h2>
                    <MIcon name="two_wheeler" className="text-primary-container text-[24px]" />
                  </div>
                  <p className="font-secondary text-secondary text-text-secondary">
                    {tx('Part reversée par course aux conducteurs de moto-taxi partenaires.')}
                  </p>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between p-sm rounded-lg bg-bg-secondary">
                    <div className="flex flex-col">
                      <span className="font-label text-label font-medium text-text-main">
                        {tx('Indemnité kilométrique additionnelle')}
                      </span>
                      <span className="font-micro text-micro text-text-secondary">
                        {tx('Appliquée au-delà des 3 premiers km')}
                      </span>
                    </div>
                    <div className="flex items-center gap-xs">
                      <input
                        className="w-20 text-right font-price text-price text-text-main bg-bg-card border border-border-default rounded p-xs focus:outline-none"
                        step={25}
                        type="number"
                        defaultValue="125"
                      />
                      <span className="font-micro text-micro font-bold text-text-secondary">FCFA/km</span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-surface-container-low p-sm text-xs text-text-secondary">
                    {tr(
                      'Les tarifs de livraison réels par zone sont gérés dans Zones de livraison et affichés dans l’onglet Livraison & Zones.',
                      'Zone delivery pricing is configured in Delivery Zones and listed in the Delivery & Zones tab.',
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Livraison & Zones */}
          <section className={`tab-content ${activeTab === 'tab-delivery' ? 'flex' : 'hidden'} flex-col gap-lg`} id="tab-delivery">
            <div className="bg-bg-card rounded-xl p-lg shadow-sm flex flex-col gap-md border border-border-default">
              <div className="flex items-center justify-between">
                <div className="flex flex-col">
                  <h2 className="font-h2 text-h2 text-text-main">{tx('Grille Tarifaire par Zone de Livraison')}</h2>
                  <p className="font-secondary text-secondary text-text-secondary">
                    {tx('Tarifs réels des zones (forfait de base + prix au km), modifiables dans')}{' '}
                    <Link to="/admin/zones" className="text-primary font-bold hover:underline">
                      {tx('Zones de livraison')}
                    </Link>
                    .
                  </p>
                </div>
                <MIcon name="distance" className="text-primary-container text-[24px]" />
              </div>
              <div className="space-y-1">
                {zonesGrille === null ? (
                  <p className="font-micro text-micro text-text-secondary">
                    {zonesErr ? `Zones indisponibles : ${zonesErr}` : tx('Chargement des zones…')}
                  </p>
                ) : zonesGrille.length === 0 ? (
                  <p className="font-micro text-micro text-text-secondary">{tx('Aucune zone configurée.')}</p>
                ) : (
                  zonesGrille.map((z: any) => (
                    <div key={z.id} className="flex items-center justify-between p-sm rounded-lg bg-bg-secondary">
                      <div className="flex items-center gap-sm">
                        <MIcon name="location_on" className="text-primary-container text-[20px]" />
                        <div>
                          <span className="font-label text-label font-bold text-text-main">
                            {z.nom}
                            {z.open_zone === false ? ' (fermée)' : ''}
                          </span>
                          <p className="font-micro text-micro text-text-secondary">
                            {Number(z.km_prix ?? z.tarif_km ?? 0).toLocaleString('fr-FR')} FCFA / km
                            {z.maj_heure ? ` • mis à jour le ${new Date(z.maj_heure).toLocaleDateString('fr-FR')}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-xs">
                        <input
                          className="w-20 text-right font-price text-price text-text-main bg-bg-card border border-border-default rounded p-xs focus:outline-none"
                          type="number"
                          value={Number(z.min_prix ?? 0)}
                          readOnly
                          title={tx('Forfait de base — modifiable dans « Zones de livraison »')}
                        />
                        <span className="font-micro text-micro font-bold text-text-secondary">FCFA</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* 4. Négociation & Budgets (GET/PUT expiration + auto-accept) */}
          <section className={`tab-content ${activeTab === 'tab-negotiation' ? 'flex' : 'hidden'} flex-col gap-lg`} id="tab-negotiation">
            <div className="bg-bg-card rounded-xl p-lg shadow-sm border border-border-default space-y-6">
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-md">
                <div>
                  <div className="flex items-center gap-xs">
                    <MIcon name="handshake" className="text-primary-container" />
                    <span className="font-micro text-micro font-bold uppercase tracking-wider text-primary-container">
                      {tx('Marchandage Numérique Dantokpa')}
                    </span>
                  </div>
                  <h2 className="font-h2 text-h2 text-text-main mt-xs">
                    {tx('Règles de Négociation des Prix & Budgets')}
                  </h2>
                  <p className="font-secondary text-secondary text-text-secondary mt-xs">
                    {tr(
                      'Paramétrez en direct le délai d’expiration des propositions clients et l’acceptation automatique si le prix proposé atteint le minimum du produit.',
                      'Configure live proposal expiration and automatic acceptance when an offer meets the product minimum price.',
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-sm bg-surface-container-low px-md py-sm rounded-xl border border-border-default">
                  <span className="font-label text-label font-bold text-text-main">
                    {tr('Auto-acceptation active', 'Auto-acceptance enabled')}
                  </span>
                  <label className="relative inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      checked={autoAcceptEnabled}
                      onChange={(e) => setAutoAcceptEnabled(e.target.checked)}
                      className="sr-only peer"
                      type="checkbox"
                    />
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-5 w-10 items-center rounded-full p-0.5 transition-colors duration-200 ${
                        autoAcceptEnabled ? 'bg-success' : 'bg-gray-300'
                      }`}
                    >
                      <span
                        className={`block h-4 w-4 rounded-full bg-white/95 shadow-sm transition-transform duration-200 ${
                          autoAcceptEnabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </span>
                    <span
                      className={`text-xs font-bold ${
                        autoAcceptEnabled ? 'text-success' : 'text-text-secondary'
                      }`}
                    >
                      {autoAcceptEnabled ? tr('Activé', 'ON') : tr('Désactivé', 'OFF')}
                    </span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                <div className="p-md rounded-xl bg-bg-secondary flex flex-col justify-between gap-md">
                  <div>
                    <label htmlFor="budgetExpirationInput" className="font-label text-label font-bold text-text-main">
                      {tr('Expiration d’une offre client (en heures)', 'Client offer expiration (hours)')}
                    </label>
                    <p className="font-secondary text-secondary text-text-secondary mt-xs">
                      {tr(
                        'Durée de vie des propositions en attente et validité des offres acceptées (1 à 8760 heures).',
                        'Lifetime for pending proposals and accepted offers (1 to 8760 hours).',
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="budgetExpirationInput"
                      type="number"
                      min={1}
                      max={8760}
                      value={budgetExpirationHours}
                      onChange={(e) => setBudgetExpirationHours(e.target.value)}
                      className="w-28 bg-bg-card border border-border-default font-price text-price text-text-main p-sm rounded-lg focus:outline-none focus:border-primary font-bold text-right"
                    />
                    <span className="text-xs font-semibold text-text-secondary">{tr('heures', 'hours')}</span>
                  </div>
                </div>

                <div className="p-md rounded-xl bg-bg-secondary flex flex-col justify-between gap-md">
                  <div>
                    <label htmlFor="autoAcceptMinutesInput" className="font-label text-label font-bold text-text-main">
                      {tr('Délai d’acceptation automatique (en minutes)', 'Auto-acceptance delay (minutes)')}
                    </label>
                    <p className="font-secondary text-secondary text-text-secondary mt-xs">
                      {tr(
                        'Si aucune réponse admin n’est donnée après ce délai et que l’offre ≥ prix minimum du produit, elle est acceptée automatiquement (1 à 10080 min).',
                        'If no admin responds within this delay and the offer >= product minimum price, it is auto-accepted (1 to 10080 min).',
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="autoAcceptMinutesInput"
                      type="number"
                      min={1}
                      max={10080}
                      disabled={!autoAcceptEnabled}
                      value={autoAcceptMinutes}
                      onChange={(e) => setAutoAcceptMinutes(e.target.value)}
                      className="w-28 bg-bg-card border border-border-default font-price text-price text-text-main p-sm rounded-lg focus:outline-none focus:border-primary font-bold text-right disabled:opacity-50"
                    />
                    <span className="text-xs font-semibold text-text-secondary">{tr('minutes', 'minutes')}</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 5. Modèles de messages, Diffusion Email & Alerte Engorgement */}
          <section className={`tab-content ${activeTab === 'tab-notifications' ? 'flex' : 'hidden'} flex-col gap-lg`} id="tab-notifications">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg">
              {/* Modèles de messages (/admin/message-templates) */}
              <form
                onSubmit={handleSaveTemplate}
                className="bg-bg-card rounded-xl p-lg shadow-sm flex flex-col gap-md border border-border-default"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-h2 text-h2 text-text-main">{tr('Modèles d’Emails & Notifications', 'Email & Notification Templates')}</h2>
                    <p className="font-secondary text-secondary text-text-secondary">
                      {tr(
                        'Modifiez le texte des messages automatiques tout en conservant toutes les variables requises.',
                        'Edit automated message bodies while keeping all required variables.',
                      )}
                    </p>
                  </div>
                  <MIcon name="chat" className="text-primary-container text-[24px]" />
                </div>

                {templates.length === 0 ? (
                  <p className="text-xs text-text-secondary py-2">
                    {loadingSettings
                      ? tr('Chargement des modèles…', 'Loading templates…')
                      : tr('Aucun modèle disponible.', 'No templates available.')}
                  </p>
                ) : (
                  <>
                    <div>
                      <label htmlFor="tplSelect" className="block text-xs font-semibold text-text-secondary mb-1">
                        {tr('Modèle à éditer', 'Select template')}
                      </label>
                      <select
                        id="tplSelect"
                        value={selectedTplKey}
                        onChange={(e) => handleSelectTemplate(e.target.value)}
                        className="w-full rounded-lg border border-border-default bg-bg-secondary px-3 py-2 text-sm font-medium text-text-main focus:outline-none focus:border-primary"
                      >
                        {templates.map((tpl) => (
                          <option key={tpl.key} value={tpl.key}>
                            {tpl.label} ({tpl.key})
                          </option>
                        ))}
                      </select>
                    </div>

                    {activeTemplate && (
                      <>
                        <div>
                          <span className="block text-xs font-semibold text-text-secondary mb-1">
                            {tr('Variables obligatoires autorisées (cliquer pour insérer)', 'Required allowed variables (click to insert)')}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {activeTemplate.variables.map((v) => {
                              const present = tplDraft.includes(`{${v}}`);
                              return (
                                <button
                                  key={v}
                                  type="button"
                                  onClick={() => setTplDraft((prev) => `${prev}${prev.endsWith(' ') || prev === '' ? '' : ' '}{${v}}`)}
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-mono font-semibold border cursor-pointer ${
                                    present
                                      ? 'bg-success-light text-success-dark border-success'
                                      : 'bg-error-light text-error-dark border-error'
                                  }`}
                                >
                                  {`{${v}}`}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <textarea
                          aria-label={tr('Texte du modèle', 'Template body')}
                          value={tplDraft}
                          onChange={(e) => setTplDraft(e.target.value)}
                          rows={5}
                          maxLength={5000}
                          required
                          className="w-full rounded-lg border border-border-default bg-bg-secondary p-3 text-sm text-text-main font-body focus:outline-none focus:border-primary"
                        />

                        {(templateValidation.missing.length > 0 || templateValidation.unknown.length > 0) && (
                          <p className="text-xs font-semibold text-error-dark">
                            {templateValidation.missing.length > 0 &&
                              tr(`Manquantes : ${templateValidation.missing.join(', ')}. `, `Missing: ${templateValidation.missing.join(', ')}. `)}
                            {templateValidation.unknown.length > 0 &&
                              tr(`Non autorisées : ${templateValidation.unknown.join(', ')}.`, `Unknown: ${templateValidation.unknown.join(', ')}.`)}
                          </p>
                        )}

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={savingTpl}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-xs font-bold text-on-primary hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                          >
                            <MIcon name={savingTpl ? 'sync' : 'save'} className={`text-[16px] ${savingTpl ? 'animate-spin' : ''}`} />
                            {savingTpl ? tr('Enregistrement…', 'Saving…') : tr('Enregistrer ce modèle', 'Save template')}
                          </button>
                        </div>
                      </>
                    )}
                  </>
                )}
              </form>

              {/* Diffusion Email (/admin/emails/broadcast) + Alerte Engorgement */}
              <div className="flex flex-col gap-lg">
                <form
                  onSubmit={handleBroadcastEmail}
                  className="bg-bg-card rounded-xl p-lg shadow-sm flex flex-col gap-md border border-border-default"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="font-h2 text-h2 text-text-main">{tr('Diffusion Email Globale', 'Global Email Broadcast')}</h2>
                      <p className="font-secondary text-secondary text-text-secondary">
                        {tr(
                          'Envoie un email individuel en file d’attente à tous les utilisateurs actifs.',
                          'Queues an individual email to every active user.',
                        )}
                      </p>
                    </div>
                    <MIcon name="campaign" className="text-primary-container text-[24px]" />
                  </div>

                  <div>
                    <label htmlFor="broadcastSubject" className="block text-xs font-semibold text-text-secondary mb-1">
                      {tr('Objet de l’email', 'Email subject')}
                    </label>
                    <input
                      id="broadcastSubject"
                      type="text"
                      maxLength={150}
                      required
                      value={broadcastSubject}
                      onChange={(e) => setBroadcastSubject(e.target.value)}
                      placeholder={tr('Information importante TOKPa', 'Important TOKPa announcement')}
                      className="w-full rounded-lg border border-border-default bg-bg-secondary px-3 py-2 text-sm text-text-main focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div>
                    <label htmlFor="broadcastMessage" className="block text-xs font-semibold text-text-secondary mb-1">
                      {tr('Contenu du message', 'Message body')}
                    </label>
                    <textarea
                      id="broadcastMessage"
                      rows={4}
                      maxLength={10000}
                      required
                      value={broadcastMessage}
                      onChange={(e) => setBroadcastMessage(e.target.value)}
                      placeholder={tr('Rédigez votre communiqué aux clients, livreurs et managers…', 'Write your message to active users…')}
                      className="w-full rounded-lg border border-border-default bg-bg-secondary p-3 text-sm text-text-main focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={sendingBroadcast}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-xs font-bold text-on-primary hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                    >
                      <MIcon name={sendingBroadcast ? 'sync' : 'send'} className={`text-[16px] ${sendingBroadcast ? 'animate-spin' : ''}`} />
                      {sendingBroadcast ? tr('Envoi…', 'Queuing…') : tr('Diffuser aux utilisateurs actifs', 'Broadcast to active users')}
                    </button>
                  </div>
                </form>

                {/* Alerte Engorgement (préservée pour compatibilité) */}
                <div className="bg-bg-card rounded-xl p-lg shadow-sm flex flex-col justify-between gap-md border border-border-default">
                  <div className="flex items-center justify-between mb-xs">
                    <h2 className="font-h2 text-h2 text-text-main">{tr('Alerte Engorgement', 'Congestion Alert')}</h2>
                    <MIcon name="warning" className="text-amber-text text-[24px]" />
                  </div>
                  <p className="font-secondary text-secondary text-text-secondary">
                    {tx('Bannière diffusée automatiquement en cas de forte affluence ou blocage de voirie.')}
                  </p>
                  <textarea
                    className="w-full bg-bg-secondary border border-border-default rounded-lg p-sm text-text-main font-body text-body focus:outline-none"
                    rows={2}
                    defaultValue={tx(
                      'Forte affluence au marché Dantokpa ce matin. Les délais de livraison peuvent être allongés de 15 à 20 minutes. Nos équipes font le maximum.',
                    )}
                  />
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </AdminLayout>
  );
}
