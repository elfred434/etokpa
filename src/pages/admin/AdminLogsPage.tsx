// Consultation et export CSV/PDF du journal d’audit des actions sensibles.
import { useEffect, useRef, useState } from 'react';
import { adminApi } from '../../services/api';
import { listOf } from '../../services/api/unwrap';
import { initials } from '../../services/api/useLiveRows';
import { acteur, categorie, detail, quand, titre } from '../../utils/auditLog';
import { alertApiError } from '../../utils/apiError';
import { exportAuditLogsPdf } from '../../utils/auditPdf';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import { MobileFilterDrawer, MobileFilterTrigger } from '../../components/shared/MobileFilterDrawer';
import { SkeletonBlock } from '../../components/shared/Skeleton';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Styles CSS locaux injectés dans la page.
const DESIGN_CSS = `
        .material-symbols-outlined { font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24; }
        .timeline-line { width: 2px; background-color: var(--color-border-default); left: 16px; top: 0; bottom: 0; }
        .scrollbar-hide::-webkit-scrollbar { display: none; }
    `;

const COULEUR: Record<string, string> = {
  CATALOGUE: '#F97316',
  CONFIG: '#F97316',
  COMMANDE: '#10B981',
  VALIDATION: '#10B981',
  AUTH: '#3B82F6',
  PAYMENT: '#3B82F6',
  UTILISATEUR: '#EF4444',
  SYSTEM: '#EF4444',
};
const TYPES: [string, string][] = [
  ['', 'Tous les types'],
  ['CATALOGUE', 'Catalogue'],
  ['UTILISATEUR', 'Utilisateurs'],
  ['SYSTEM', 'Système'],
  ['PAYMENT', 'Paiements'],
  ['COMMANDE', 'Commandes'],
  ['VALIDATION', 'Propositions de budget'],
  ['CONFIG', 'Zones & configuration'],
  ['AUTH', 'Authentification'],
];
// Composant de la page AdminLogs : gère le chargement des données et le rendu.
export default function AdminLogsPage() {
  useLanguage();
  const [logs, setLogs] = useState<any[]>([]);
  const [meta, setMeta] = useState({ page: 1, last: 1, total: 0 });
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [applied, setApplied] = useState<{ action?: string; from?: string }>({});
  const [type, setType] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState<10 | 25 | 50>(25);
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
    adminApi
      .getAuditLogs({ page, ...applied })
      .then((res: any) => {
        if (!alive) return;
        setLogs(listOf(res));
        setMeta({ page: Number(res?.current_page ?? page), last: Number(res?.last_page ?? 1), total: Number(res?.total ?? 0) });
        setErr(null);
      })
      .catch((e) => {
        if (alive && !isBackground) setErr(alertApiError(e, 'admin-logs'));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [page, perPage, applied, refreshTick, refreshIsBackground]);

  // Helper appliquer : réalise le traitement métier associé.
  const appliquer = () => {
    setApplied({ ...(search.trim() ? { action: search.trim() } : {}), ...(from ? { from } : {}) });
    setPage(1);
  };
  // Helper resetFiltres : réalise le traitement métier associé.
  const resetFiltres = () => {
    setSearch('');
    setType('');
    setRoleFilter('');
    setFrom('');
    setApplied({});
    setPage(1);
  };
  const activeFilterCount =
    Number(Boolean(search.trim())) +
    Number(Boolean(type)) +
    Number(Boolean(roleFilter)) +
    Number(Boolean(from));
  const filteredLogs = logs.filter((l) => {
    if (type && categorie(l) !== type) return false;
    if (roleFilter) {
      const who = acteur(l).sous.toLowerCase();
      if (roleFilter === 'admin' && !who.includes('admin')) return false;
      if (roleFilter === 'vendeur' && !who.includes('manager') && !who.includes('vendeur')) return false;
      if (roleFilter === 'client' && !who.includes('client')) return false;
      if (roleFilter === 'livreur' && !who.includes('livreur')) return false;
    }
    return true;
  });
  const visibles = filteredLogs.slice(0, perPage);

  // Récupère et normalise les données pour chargerLogsPourExport.
  const chargerLogsPourExport = async () => {
    const acc: any[] = [];
    let lastPage = 1;
    for (let p = 1; p <= lastPage; p++) {
      const res: any = await adminApi.getAuditLogs({ page: p, ...applied });
      acc.push(...listOf(res));
      const reportedLast = Number(res?.meta?.last_page ?? res?.last_page ?? 1);
      if (Number.isFinite(reportedLast) && reportedLast > 0) lastPage = Math.floor(reportedLast);
    }
    return acc.filter((log) => !type || categorie(log) === type);
  };

  // Helper exporterPdf : réalise le traitement métier associé.
  const exporterPdf = async () => {
    setExporting(true);
    try {
      const rows = await chargerLogsPourExport();
      exportAuditLogsPdf(rows, `journal-audit-tokpa-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (e) {
      alertApiError(e, 'admin-logs-export-pdf');
    } finally {
      setExporting(false);
    }
  };

  // Helper exporterCsv : réalise le traitement métier associé.
  const exporterCsv = async () => {
    setExporting(true);
    try {
      const acc = await chargerLogsPourExport();
      const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lignes = [
        [tx("Date"), tx("Catégorie"), tx("Titre"), tx("Action brute"), tx("Utilisateur"), tx("IP"), tx("Détail")].map(cell).join(';'),
        ...acc.map((l) => [l.created_at, categorie(l), titre(l), l.action, acteur(l).nom, l.ip_address, detail(l)].map(cell).join(';')),
      ];
      const blob = new Blob([`\uFEFF${lignes.join('\n')}`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `journal-audit-tokpa-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      alertApiError(e, 'admin-logs-export-csv');
    } finally {
      setExporting(false);
    }
  };

  const numeros = Array.from({ length: meta.last }, (_, i) => i + 1).filter((n) => n === 1 || n === meta.last || Math.abs(n - meta.page) <= 1);

  // Retourne le rendu JSX du composant.
  return (
    <AdminLayout currentPath="/admin/logs">
      <style>{DESIGN_CSS}</style>
      <header className="mb-xl flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <i className="ti ti-clipboard-list text-primary text-3xl"></i>
            <h1 className="font-h1 text-h1 text-text-main">{tx("Logs & Audit")}</h1>
          </div>
          <p className="font-body text-body text-text-secondary">
              {loading ? (
                <SkeletonBlock as="span" className="inline-block h-4 w-44 align-middle" />
              ) : (
              tr(`${meta.total.toLocaleString('fr-FR')} événement${meta.total > 1 ? 's' : ''} enregistré${meta.total > 1 ? 's' : ''}`, `${meta.total.toLocaleString('en-GB')} event${meta.total > 1 ? 's' : ''} recorded`)
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void exporterPdf()}
            disabled={exporting}
            aria-busy={exporting}
            className="flex items-center gap-2 rounded-[10px] border border-border-default bg-bg-card px-md py-sm font-label text-label transition-all hover:bg-surface-container-low active:scale-97 disabled:cursor-wait disabled:opacity-60"
          >
            <i className="ti ti-download"></i> {exporting ? tx("Génération…") : tx("Exporter PDF")}
          </button>
          <button
            type="button"
            onClick={() => void exporterCsv()}
            disabled={exporting}
            aria-busy={exporting}
            className="flex items-center gap-2 rounded-[10px] border border-border-default bg-bg-card px-md py-sm font-label text-label transition-all hover:bg-surface-container-low active:scale-97 disabled:cursor-wait disabled:opacity-60"
          >
            <i className="ti ti-download"></i> {exporting ? tx("Génération…") : tx("Exporter CSV")}
          </button>
        </div>
      </header>
      {err && (
        <div className="mb-lg rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container">
          <p className="font-bold">{tx("Erreur API")}</p>
          <p>{err}</p>
        </div>
      )}
      <div className="mb-lg flex items-center gap-2 md:hidden">
        <div className="relative min-w-0 flex-1">
          <i className="ti ti-search absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary"></i>
          <input
            className="w-full pl-9 pr-3 py-2 text-label border-border-default border-[1.5px] rounded-[10px] bg-bg-card focus:ring-[3px] focus:ring-primary/15 focus:border-primary-container outline-none transition-all"
            placeholder={tx("Rechercher une action…")}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && appliquer()}
          />
        </div>
        <MobileFilterTrigger
          onClick={() => setMobileFilterOpen(true)}
          activeCount={activeFilterCount}
        />
      </div>

      <MobileFilterDrawer
        open={mobileFilterOpen}
        title={tx("Filtres des logs")}
        onClose={() => setMobileFilterOpen(false)}
        onReset={resetFiltres}
        onApply={() => {
          appliquer();
          setMobileFilterOpen(false);
        }}
        applyLabel={tx("Appliquer")}
      >
        <div>
          <label className="block text-secondary font-secondary text-text-secondary mb-1">{tx("Recherche")}</label>
          <div className="relative">
            <i className="ti ti-search absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary"></i>
            <input
              className="w-full pl-10 pr-4 py-2 border-border-default border-[1.5px] rounded-[10px] focus:ring-[3px] focus:ring-primary/15 focus:border-primary-container outline-none transition-all"
              placeholder={tx("Action (ex : users, DELETE, OrderStatusChanged)")}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <div className="border-t border-border-default pt-4">
          <label className="block text-secondary font-secondary text-text-secondary mb-1">{tx("Type d'action")}</label>
          <select
            className="w-full px-4 py-2 border-border-default border-[1.5px] rounded-[10px] focus:ring-[3px] focus:ring-primary/15 focus:border-primary-container outline-none bg-bg-card"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            {TYPES.map(([v, l]) => (
              <option key={v} value={v}>
                {tx(l)}
              </option>
            ))}
          </select>
        </div>
        <div className="border-t border-border-default pt-4">
          <label className="block text-secondary font-secondary text-text-secondary mb-1">{tx("Rôle")}</label>
          <select
            className="w-full px-4 py-2 border-border-default border-[1.5px] rounded-[10px] focus:ring-[3px] focus:ring-primary/15 focus:border-primary-container outline-none bg-bg-card"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="">{tx("Tous les rôles")}</option>
            <option value="admin">{tx("Administrateur")}</option>
            <option value="vendeur">{tx("Vendeur")}</option>
            <option value="client">{tx("Client")}</option>
            <option value="livreur">{tx("Livreur")}</option>
          </select>
        </div>
        <div className="border-t border-border-default pt-4">
          <label className="block text-secondary font-secondary text-text-secondary mb-1">{tx("Période (à partir du)")}</label>
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] border-[1.5px] border-border-default bg-bg-card px-4 py-2">
            <i className="ti ti-calendar text-text-secondary"></i>
            <input type="date" className="flex-1 text-body text-text-main outline-none bg-transparent" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={tx("Date de début")} />
            <span className="text-body text-text-secondary">{tx("→ Aujourd'hui")}</span>
          </div>
        </div>
      </MobileFilterDrawer>

      <section className="hidden md:block bg-bg-card border border-border-default rounded-[14px] p-lg mb-xl shadow-sm">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-md mb-md">
          <div className="relative">
            <label className="block text-secondary font-secondary text-text-secondary mb-1">{tx("Recherche")}</label>
            <div className="relative">
              <i className="ti ti-search absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary"></i>
              <input
                className="w-full pl-10 pr-4 py-2 border-border-default border-[1.5px] rounded-[10px] focus:ring-[3px] focus:ring-primary/15 focus:border-primary-container outline-none transition-all"
                placeholder={tx("Action (ex : users, DELETE, OrderStatusChanged)")}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && appliquer()}
              />
            </div>
          </div>
          <div>
            <label className="block text-secondary font-secondary text-text-secondary mb-1">{tx("Type d'action")}</label>
            <select
              className="w-full px-4 py-2 border-border-default border-[1.5px] rounded-[10px] focus:ring-[3px] focus:ring-primary/15 focus:border-primary-container outline-none appearance-none bg-bg-card"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              {TYPES.map(([v, l]) => (
                <option key={v} value={v}>
                  {tx(l)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-secondary font-secondary text-text-secondary mb-1">{tx("Rôle")}</label>
            <select
              className="w-full px-4 py-2 border-border-default border-[1.5px] rounded-[10px] focus:ring-[3px] focus:ring-primary/15 focus:border-primary-container outline-none appearance-none bg-bg-card"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            >
              <option value="">{tx("Tous les rôles")}</option>
              <option value="admin">{tx("Administrateur")}</option>
              <option value="vendeur">{tx("Vendeur")}</option>
              <option value="client">{tx("Client")}</option>
              <option value="livreur">{tx("Livreur")}</option>
            </select>
          </div>
        </div>
        <div className="flex flex-col gap-md sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className="block text-secondary font-secondary text-text-secondary mb-1">{tx("Période (à partir du)")}</label>
            <div className="flex flex-wrap items-center gap-2 rounded-[10px] border-[1.5px] border-border-default bg-bg-card px-4 py-2">
              <i className="ti ti-calendar text-text-secondary"></i>
              <input type="date" className="flex-1 text-body text-text-main outline-none bg-transparent" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={tx("Date de début")} />
              <span className="text-body text-text-secondary">{tx("→ Aujourd'hui")}</span>
            </div>
          </div>
          <button type="button" onClick={appliquer} className="self-end px-xl py-2 bg-primary-container text-white font-bold rounded-[10px] hover:bg-primary-hover transition-all active:scale-95">
            {tx("Appliquer")}
          </button>
        </div>
      </section>
      <section className="relative pl-md">
        <div className="absolute timeline-line"></div>
        <div className="space-y-md relative">
          {loading && visibles.length === 0 && (
            <div className="space-y-md" role="status" aria-label={tx("Chargement des journaux…")}>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-start gap-3 sm:gap-lg">
                  <SkeletonBlock className="mt-4 h-2.5 w-2.5 rounded-full shrink-0" />
                  <div className="flex-1 rounded-[10px] border-[0.5px] border-border-default bg-bg-card p-md space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <SkeletonBlock className="h-4 w-40" />
                      <SkeletonBlock className="h-3.5 w-24" />
                    </div>
                    <SkeletonBlock className="h-3.5 w-3/4" />
                  </div>
                </div>
              ))}
            </div>
          )}
          {!loading && visibles.length === 0 && (
            <div className="bg-bg-card border-[0.5px] border-border-default rounded-[10px] p-md text-center text-text-secondary">
              {type ? tx("Aucun événement de ce type sur cette page.") : tx("Aucun événement enregistré.")}
            </div>
          )}
          {visibles.map((log) => {
            const cat = categorie(log);
            const c = COULEUR[cat] ?? '#EF4444';
            const qui = acteur(log);
            return (
              <div key={log.id} className="flex items-start gap-3 group sm:gap-lg">
                <div className="mt-4 w-2.5 h-2.5 rounded-full relative z-10 shrink-0" style={{ backgroundColor: c, boxShadow: `0 0 0 4px ${c}33` }}></div>
                <div className="flex-1 bg-bg-card border-[0.5px] border-border-default rounded-[10px] p-md shadow-sm hover:shadow-md transition-shadow">
                  <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-micro px-2 py-0.5 rounded-full font-bold" style={{ backgroundColor: `${c}1A`, color: c }}>
                        {cat}
                      </span>
                      <h3 className="font-h3 text-h3 text-text-main">{titre(log)}</h3>
                    </div>
                    <span className="text-[12px] font-secondary text-text-tertiary">{quand(log.created_at)}</span>
                  </div>
                  <div className="bg-surface-container-low p-sm rounded-lg mb-md text-secondary border-l-4" style={{ borderColor: c }}>
                    <p className="font-medium text-text-secondary">{detail(log)}</p>
                  </div>
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 bg-primary-fixed text-primary-deep rounded-full flex items-center justify-center text-micro font-bold">{initials(qui.nom)}</div>
                      <div className="text-secondary">
                        <span className="font-bold text-text-main">{qui.nom}</span> • <span className="text-text-secondary">{qui.sous}</span>
                      </div>
                    </div>
                    <code className="font-mono text-[11px] text-text-tertiary">{log.ip_address ?? '—'}</code>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <footer className="mt-xl pt-lg border-t border-border-default flex flex-col md:flex-row justify-between items-center gap-md">
        <p className="text-secondary text-text-secondary">
          {tr(`Page ${meta.page} sur ${meta.last}`, `Page ${meta.page} of ${meta.last}`)}
          {type ? tx(" (type filtré sur la page affichée)") : ''} · {tx("Afficher")}{' '}
          {([10, 25, 50] as const).map((sz, i) => (
            <span key={sz}>
              {i > 0 && ' / '}
              <button
                type="button"
                aria-pressed={perPage === sz}
                onClick={() => {
                  setPerPage(sz);
                  setPage(1);
                }}
                className={perPage === sz ? 'font-bold text-primary underline cursor-pointer' : 'hover:text-primary cursor-pointer'}
              >
                {sz}
              </button>
            </span>
          ))}{' '}
          {tx("par page")}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={meta.page <= 1}
            onClick={() => setPage(meta.page - 1)}
            className="w-10 h-10 flex items-center justify-center border border-border-default rounded-lg bg-bg-card text-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <i className="ti ti-chevron-left"></i>
          </button>
          {numeros.map((n, i) => (
            <span key={n} className="flex gap-2">
              {i > 0 && n - numeros[i - 1] > 1 && <span className="px-2 self-center">...</span>}
              <button
                type="button"
                onClick={() => setPage(n)}
                className={
                  n === meta.page
                    ? 'w-10 h-10 flex items-center justify-center border border-primary-container rounded-lg bg-primary-container text-white font-bold'
                    : 'w-10 h-10 flex items-center justify-center border border-border-default rounded-lg bg-bg-card text-text-main hover:bg-surface-container-low transition-colors'
                }
              >
                {n}
              </button>
            </span>
          ))}
          <button
            type="button"
            disabled={meta.page >= meta.last}
            onClick={() => setPage(meta.page + 1)}
            className="w-10 h-10 flex items-center justify-center border border-border-default rounded-lg bg-bg-card text-text-main hover:bg-surface-container-low transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          >
            <i className="ti ti-chevron-right"></i>
          </button>
        </div>
      </footer>
    </AdminLayout>
  );
}
