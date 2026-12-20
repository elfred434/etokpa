// Tableau paginé et filtrable des commandes partagé entre Admin et Manager.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Pagination from '../shared/Pagination';
import { TableSkeleton } from '../shared/Skeleton';
import { ModalShell, BandeauFiche, FicheCard, LigneFiche, BoutonFermer } from '../shared/ModalShell';
import TableRowActions from '../shared/TableRowActions';
import { MobileFilterDrawer, MobileFilterTrigger } from '../shared/MobileFilterDrawer';
import { adminApi, catalogApi, managerApi } from '../../services/api';
import { dateCourte, fmtFcfa, listOf } from '../../services/api/unwrap';
import { extractApiError, formatApiError } from '../../utils/apiError';
import { lookupProductName } from '../../utils/lookupProductName';
import { orderLineGivenName, orderLineName, orderLineProductId } from '../../utils/orderLine';
import { useLanguage } from '../../context/LanguageContext';
import { tx } from '../../i18n/tx';
import { backgroundRefreshActive, silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';

/* eslint-disable @typescript-eslint/no-explicit-any */

const FILTRES = [
  { label: 'Toutes', statut: '' },
  { label: 'En attente', statut: 'en_attente' },
  { label: 'En préparation', statut: 'en_preparation' },
  { label: 'En livraison', statut: 'en_livraison' },
  { label: 'Livrées', statut: 'livre' },
  { label: 'Annulées', statut: 'annule' },
];

const LIBELLE_STATUT: Record<string, string> = Object.fromEntries(
  FILTRES.filter((f) => f.statut).map((f) => [f.statut, f.label]),
);

const STATUT_CLASS: Record<string, string> = {
  en_attente: 'bg-bg-secondary text-text-secondary',
  en_preparation: 'bg-primary-tint text-primary',
  en_livraison: 'bg-tertiary-container/20 text-tertiary',
  livre: 'bg-success-container text-on-surface',
  annule: 'bg-error-container text-on-error-container',
};

export type PlatformOrder = {
  id: number;
  statut?: string;
  montant_total?: number;
  frais_livraison?: number;
  description_lieu?: string;
  created_at?: string;
  items?: Array<{ id?: number; nom?: string | null; product_id?: number | null; quantite?: number; prix_unitaire?: number }>;
  landmark?: { id?: number; nom?: string; zone_id?: number } | null;
  livreur?: { id?: number; nom_complet?: string; telephone?: string } | null;
  client?: { nom_complet?: string; telephone?: string } | null;
  user?: { nom_complet?: string; telephone?: string } | null;
};

// Helper asOrder : réalise le traitement métier associé.
function asOrder(row: any): PlatformOrder {
  const inner = row?.data && typeof row.data === 'object' && 'id' in row.data ? row.data : row;
  return inner as PlatformOrder;
}

const SEARCH_PAGE_SIZE = 20;
const SEARCH_BATCH_SIZE = 5;

// Transforme ou formate les données via normalizeSearch.
function normalizeSearch(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

// Helper matchesOrderSearch : réalise le traitement métier associé.
function matchesOrderSearch(order: PlatformOrder, query: string): boolean {
  const client = order.client ?? order.user;
  const fields = [
    order.id,
    `#${order.id}`,
    order.statut,
    order.montant_total,
    fmtFcfa(order.montant_total),
    order.frais_livraison,
    order.description_lieu,
    order.created_at,
    dateCourte(order.created_at),
    client?.nom_complet,
    client?.telephone,
    order.livreur?.nom_complet,
    order.livreur?.telephone,
    order.landmark?.nom,
    ...(order.items ?? []).map((item) => orderLineName(item)),
  ];
  return normalizeSearch(fields.join(' ')).includes(normalizeSearch(query.trim()));
}

// Helper matchesOrderDate : réalise le traitement métier associé.
function matchesOrderDate(order: PlatformOrder, dateFrom: string, dateTo: string): boolean {
  if (!dateFrom && !dateTo) return true;
  const isoDay = String(order.created_at ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDay)) return false;
  if (dateFrom && isoDay < dateFrom) return false;
  if (dateTo && isoDay > dateTo) return false;
  return true;
}

// Helper lastPageOf : réalise le traitement métier associé.
function lastPageOf(response: any): number {
  const value = Number(response?.meta?.last_page ?? response?.last_page ?? 1);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 1;
}

type Props = {
  source: 'admin' | 'zone';
  title: string;
  hint?: string;
  reloadKey?: number;
  initialSearch?: string;
  onSearchCommit?: (query: string) => void;
  renderActions?: (order: PlatformOrder) => ReactNode;
};

// Composant React PlatformOrdersPanel : prépare l’état et affiche son interface.
export default function PlatformOrdersPanel({ source, title, hint, reloadKey = 0, initialSearch, onSearchCommit, renderActions }: Props) {
  useLanguage();
  const [statut, setStatut] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState(initialSearch?.trim() ?? '');
  const [appliedSearch, setAppliedSearch] = useState(initialSearch?.trim() ?? '');
  const [searchResults, setSearchResults] = useState<PlatformOrder[] | null>(null);
  const [zoneId, setZoneId] = useState('');
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [orders, setOrders] = useState<PlatformOrder[]>([]);
  const [zones, setZones] = useState<Array<{ id: number; nom: string }>>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<PlatformOrder | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const prevTickRef = useRef(refreshTick);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    if (!selected?.items?.length) return;
    const orderId = selected.id;
    const missing = [...new Set(
      selected.items
        .filter((it) => !orderLineGivenName(it))
        .map((it) => orderLineProductId(it))
        .filter((id): id is number => id != null),
    )];
    if (missing.length === 0) return;
    let alive = true;
    void Promise.all(missing.map(async (id) => [id, await lookupProductName(id)] as const)).then((rows) => {
      if (!alive) return;
      const found = new Map(rows.filter((row): row is readonly [number, string] => row[1].length > 0));
      if (found.size === 0) return;
      setSelected((cur) => {
        if (!cur || cur.id !== orderId || !cur.items) return cur;
        let changed = false;
        const items = cur.items.map((it) => {
          if (orderLineGivenName(it)) return it;
          const id = orderLineProductId(it);
          const nom = id != null ? found.get(id) : undefined;
          if (!nom) return it;
          changed = true;
          return { ...it, nom };
        });
        return changed ? { ...cur, items } : cur;
      });
    });
    return () => { alive = false; };
  }, [selected]);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    catalogApi.getZones()
      .then((res) => setZones(listOf(res).map((z: any) => ({ id: Number(z.id), nom: String(z.nom ?? '') }))))
      .catch(() => undefined);
  }, [refreshTick]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    const nextSearch = initialSearch?.trim() ?? '';
    setSearch(nextSearch);
    setAppliedSearch(nextSearch);
    setSelected(null);
    setPage(1);
  }, [initialSearch]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    setPage(1);
  }, [statut, zoneId, source, appliedSearch, dateFrom, dateTo]);

  const filterMode = Boolean(appliedSearch || dateFrom || dateTo);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    if (filterMode) return;
    let alive = true;
    const isTick = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    const background = (isTick && refreshIsBackground) || backgroundRefreshActive();
    if (!isTick && !silentRefreshActive()) setLoading(true);
    if (!background) setErr(null);
    const params = {
      page,
      ...(statut ? { statut } : {}),
      ...(source === 'admin' && zoneId ? { zone_id: Number(zoneId) } : {}),
    };
    const call = source === 'admin' ? adminApi.getOrders(params) : managerApi.getOrders(params);
    call
      .then((res) => {
        if (!alive) return;
        const nextOrders = listOf(res).map(asOrder);
        setOrders(nextOrders);
        setSelected((current) => current ? nextOrders.find((order) => order.id === current.id) ?? current : null);
        setLastPage(Number(res?.meta?.last_page ?? res?.last_page ?? 1));
        setTotal(Number(res?.meta?.total ?? res?.total ?? 0));
        setErr(null);
      })
      .catch((e) => {
        if (!alive || background) return;
        setErr(formatApiError(extractApiError(e)));
      })
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [source, statut, zoneId, page, reloadKey, refreshTick, refreshIsBackground, filterMode]);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    if (!filterMode) {
      setSearchResults(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setErr(null);
    setSearchResults(null);
    const getPage = (requestedPage: number) => {
      const params = {
        page: requestedPage,
        ...(statut ? { statut } : {}),
        ...(source === 'admin' && zoneId ? { zone_id: Number(zoneId) } : {}),
      };
      return source === 'admin' ? adminApi.getOrders(params) : managerApi.getOrders(params);
    };
    void (async () => {
      const first = await getPage(1);
      const all = listOf(first).map(asOrder);
      const pages = lastPageOf(first);
      for (let start = 2; start <= pages; start += SEARCH_BATCH_SIZE) {
        const pageNumbers = Array.from(
          { length: Math.min(SEARCH_BATCH_SIZE, pages - start + 1) },
          (_, index) => start + index,
        );
        const batch = await Promise.all(pageNumbers.map(async (requestedPage) => {
          const result = await getPage(requestedPage);
          return listOf(result).map(asOrder);
        }));
        batch.forEach((rows) => all.push(...rows));
      }
      if (!alive) return;
      const matches = all.filter(
        (order) =>
          (!appliedSearch || matchesOrderSearch(order, appliedSearch))
          && matchesOrderDate(order, dateFrom, dateTo),
      );
      setSearchResults(matches);
      setLastPage(Math.max(1, Math.ceil(matches.length / SEARCH_PAGE_SIZE)));
      setTotal(matches.length);
      setSelected(null);
    })()
      .catch((e) => {
        if (alive) setErr(formatApiError(extractApiError(e)));
      })
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [source, statut, zoneId, appliedSearch, dateFrom, dateTo, filterMode, reloadKey, refreshTick]);

  const zoneNom = (id?: number) => zones.find((z) => z.id === Number(id))?.nom ?? (id ? `#${id}` : '—');
  const visibleOrders = filterMode
    ? (searchResults ?? []).slice((page - 1) * SEARCH_PAGE_SIZE, page * SEARCH_PAGE_SIZE)
    : orders;
  const visibleTotal = filterMode ? searchResults?.length ?? 0 : total;
  const visibleLastPage = filterMode ? Math.max(1, Math.ceil(visibleTotal / SEARCH_PAGE_SIZE)) : lastPage;

  // Helper appliquerRecherche : réalise le traitement métier associé.
  const appliquerRecherche = () => {
    const query = search.trim();
    setSearch(query);
    setAppliedSearch(query);
    setSelected(null);
    setPage(1);
    onSearchCommit?.(query);
  };

  // Retourne le rendu JSX du composant.
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-h2 font-h2 font-bold">{title}</h1>
        {hint && <p className="text-text-secondary">{hint}</p>}
        <p className="text-label text-text-secondary">{visibleTotal} {tx("commandes")}</p>
      </div>

      {err && (
        <div className="rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container" role="alert">
          <p className="font-bold">{tx("Erreur API")}</p>
          <p>{err}</p>
        </div>
      )}

      <div className="hidden md:flex flex-wrap items-center gap-2">
        {FILTRES.map((f) => (
          <button
            key={f.statut || 'toutes'}
            type="button"
            onClick={() => setStatut(f.statut)}
            className={`rounded-full border px-3 py-1.5 text-label font-semibold transition ${
              statut === f.statut
                ? 'border-primary bg-primary text-white'
                : 'border-border-default bg-bg-card text-text-secondary hover:border-primary hover:text-primary'
            }`}
          >
            {tx(f.label)}
          </button>
        ))}
        {source === 'admin' && (
          <select
            aria-label={tx("Filtrer par zone")}
            value={zoneId}
            onChange={(e) => setZoneId(e.target.value)}
            className="rounded-lg border border-border-default bg-bg-card px-3 py-2 text-label"
          >
            <option value="">{tx("Toutes les zones")}</option>
            {zones.map((z) => (
              <option key={z.id} value={String(z.id)}>{z.nom}</option>
            ))}
          </select>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-label text-text-secondary">
            <span>{tx("Du")}</span>
            <input
              type="date"
              aria-label={tx("Date de début")}
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded-lg border border-border-default bg-bg-card px-2.5 py-1.5 text-label text-on-surface"
            />
          </label>
          <label className="flex items-center gap-1.5 text-label text-text-secondary">
            <span>{tx("Au")}</span>
            <input
              type="date"
              aria-label={tx("Date de fin")}
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded-lg border border-border-default bg-bg-card px-2.5 py-1.5 text-label text-on-surface"
            />
          </label>
          {(dateFrom || dateTo) && (
            <button
              type="button"
              className="btn btn-ghost px-2.5 py-1.5 text-label"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
            >
              {tx("Effacer les dates")}
            </button>
          )}
        </div>
      </div>

      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-center"
        onSubmit={(event) => {
          event.preventDefault();
          appliquerRecherche();
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            type="search"
            aria-label={tx("Rechercher une commande, un client ou un article")}
            placeholder={tx("Rechercher une commande, un client ou un article…")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-border-default bg-bg-card px-3 py-2 text-label"
          />
          <MobileFilterTrigger
            onClick={() => setMobileFilterOpen(true)}
            activeCount={
              Number(Boolean(statut)) +
              Number(source === 'admin' && Boolean(zoneId)) +
              Number(Boolean(dateFrom)) +
              Number(Boolean(dateTo))
            }
          />
        </div>
        <button type="submit" className="btn btn-primary px-4 py-2 text-label">
          {tx("Rechercher")}
        </button>
        {(search || appliedSearch) && (
          <button
            type="button"
            className="btn btn-ghost px-3 py-2 text-label"
            onClick={() => {
              setSearch('');
              setAppliedSearch('');
              setSelected(null);
              setPage(1);
              onSearchCommit?.('');
            }}
          >
            {tx("Effacer")}
          </button>
        )}
      </form>

      <MobileFilterDrawer
        open={mobileFilterOpen}
        title={tx("Filtres des commandes")}
        onClose={() => setMobileFilterOpen(false)}
        onReset={() => {
          setStatut('');
          setZoneId('');
          setDateFrom('');
          setDateTo('');
          setSearch('');
          setAppliedSearch('');
          setPage(1);
          onSearchCommit?.('');
        }}
        applyLabel={`${tx("Voir")} (${visibleTotal})`}
      >
        <div>
          <h4 className="mb-sm font-h3 text-h3 text-on-surface">{tx("Statut")}</h4>
          <div className="grid grid-cols-2 gap-2">
            {FILTRES.map((f) => (
              <button
                key={f.statut || 'toutes'}
                type="button"
                onClick={() => setStatut(f.statut)}
                className={`rounded-lg p-2 text-left text-xs transition-all ${
                  statut === f.statut
                    ? 'bg-primary-tint font-bold text-primary'
                    : 'bg-bg-secondary text-text-secondary'
                }`}
              >
                {tx(f.label)}
              </button>
            ))}
          </div>
        </div>
        {source === 'admin' && (
          <div className="border-t border-border-default pt-4">
            <label className="mb-1 block text-xs font-semibold text-text-secondary">{tx("Zone de livraison")}</label>
            <select
              aria-label={tx("Filtrer par zone")}
              value={zoneId}
              onChange={(e) => setZoneId(e.target.value)}
              className="w-full rounded-lg border border-border-default bg-bg-card px-3 py-2 text-label"
            >
              <option value="">{tx("Toutes les zones")}</option>
              {zones.map((z) => (
                <option key={z.id} value={String(z.id)}>{z.nom}</option>
              ))}
            </select>
          </div>
        )}
        <div className="border-t border-border-default pt-4 grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-text-secondary">
            <span>{tx("Du")}</span>
            <input
              type="date"
              aria-label={tx("Date de début")}
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full rounded-lg border border-border-default bg-bg-card px-2.5 py-2 text-label text-on-surface"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-text-secondary">
            <span>{tx("Au")}</span>
            <input
              type="date"
              aria-label={tx("Date de fin")}
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full rounded-lg border border-border-default bg-bg-card px-2.5 py-2 text-label text-on-surface"
            />
          </label>
        </div>
      </MobileFilterDrawer>
      {filterMode && !loading && (
        <p className="text-label text-text-secondary" role="status">
          {appliedSearch ? `${tx("Résultats pour")} « ${appliedSearch} » : ${visibleTotal}` : `${tx("Résultats filtrés")} : ${visibleTotal}`}
        </p>
      )}

      <div className="overflow-hidden rounded-lg border border-border-default bg-bg-card shadow-sm">
        {loading && <TableSkeleton rows={6} cols={6} label={tx("Chargement des commandes…")} className="border-0 rounded-none" />}
        {!loading && visibleOrders.length === 0 && (
          <p className="p-lg text-label text-text-secondary">
            {filterMode ? tx("Aucune commande ne correspond à ces critères.") : tx("Aucune commande.")}
          </p>
        )}
        {!loading && visibleOrders.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-label" data-mobile-detail="native">
              <thead>
                <tr className="bg-bg-secondary text-left text-text-secondary">
                  <th className="px-4 py-3 font-semibold">{tx("Commande")}</th>
                  <th className="px-4 py-3 font-semibold">{tx("Client")}</th>
                  <th className="px-4 py-3 font-semibold">{tx("Zone")}</th>
                  <th className="px-4 py-3 font-semibold">{tx("Livreur")}</th>
                  <th className="px-4 py-3 font-semibold">{tx("Montant")}</th>
                  <th className="px-4 py-3 font-semibold">{tx("Statut")}</th>
                  <th className="px-4 py-3 font-semibold">{tx("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {visibleOrders.map((o) => {
                  const client = o.client ?? o.user;
                  return (
                    <tr key={o.id} className="cursor-pointer border-t border-border-default" onClick={() => setSelected(o)}>
                      <td className="px-4 py-3">
                        <p className="font-semibold">#{o.id}</p>
                        <p className="text-text-secondary">{dateCourte(o.created_at)}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{client?.nom_complet ?? '—'}</p>
                        <p className="text-text-secondary">{client?.telephone ?? ''}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p>{zoneNom(o.landmark?.zone_id)}</p>
                        <p className="text-text-secondary">{o.landmark?.nom ?? o.description_lieu ?? ''}</p>
                      </td>
                      <td className="px-4 py-3">{o.livreur?.nom_complet ?? tx("— Non affecté —")}</td>
                      <td className="px-4 py-3 font-semibold">{fmtFcfa(o.montant_total)}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2.5 py-1 text-overline font-semibold ${STATUT_CLASS[o.statut ?? ''] ?? 'bg-bg-secondary text-text-secondary'}`}>
                          {o.statut ?? '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <TableRowActions align="left">
                          <button type="button" className="text-primary font-bold" onClick={() => setSelected(o)}>
                            {tx("Détail")}
                          </button>
                          {renderActions?.(o)}
                        </TableRowActions>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {visibleLastPage > 1 && <Pagination page={page} pageCount={visibleLastPage} onChange={setPage} />}

      {selected && (
        <ModalShell
          testId={`order-modal-${selected.id}`}
          icone="receipt_long"
          titre={`${tx("Commande")} #${selected.id}`}
          sousTitre={`${tx("Détail de la commande")}${selected.created_at ? ` · ${dateCourte(selected.created_at)}` : ''}`}
          maxWidth={620}
          onFermer={() => setSelected(null)}
          pied={
            <>
              {renderActions ? <div className="flex items-center gap-2">{renderActions(selected)}</div> : <span />}
              <div className="flex items-center gap-2">
                <BoutonFermer onClick={() => setSelected(null)} />
              </div>
            </>
          }
        >
          <BandeauFiche
            id={selected.id}
            date={selected.created_at ? dateCourte(selected.created_at) : undefined}
            montant={fmtFcfa(selected.montant_total)}
            statut={
              <span
                className={`px-3 py-1 font-bold rounded-full text-micro whitespace-nowrap ${
                  STATUT_CLASS[selected.statut ?? ''] ?? 'bg-bg-secondary text-text-secondary'
                }`}
              >
                {tx(LIBELLE_STATUT[selected.statut ?? ''] ?? (selected.statut || '—'))}
              </span>
            }
          />

          <FicheCard icone="person" titre={tx("Client")}>
            <LigneFiche icone="badge" etiquette={tx("Nom")}>
              {(selected.client ?? selected.user)?.nom_complet ?? '—'}
            </LigneFiche>
            <LigneFiche icone="call" etiquette={tx("Téléphone")}>
              {(selected.client ?? selected.user)?.telephone ?? '—'}
            </LigneFiche>
          </FicheCard>

          <FicheCard icone="local_shipping" titre={tx("Livraison")}>
            <LigneFiche icone="location_on" etiquette={tx("Point de repère")} large>
              {selected.landmark?.nom ?? selected.description_lieu ?? '—'}
            </LigneFiche>
            {selected.description_lieu && selected.landmark?.nom ? (
              <LigneFiche icone="notes" etiquette={tx("Précisions")} large>
                {selected.description_lieu}
              </LigneFiche>
            ) : null}
            <LigneFiche icone="map" etiquette={tx("Zone")}>
              {zoneNom(selected.landmark?.zone_id)}
            </LigneFiche>
            <LigneFiche icone="payments" etiquette={tx("Frais de livraison")}>
              {fmtFcfa(selected.frais_livraison)}
            </LigneFiche>
            <LigneFiche icone="two_wheeler" etiquette={tx("Livreur")} large>
              {selected.livreur?.nom_complet ?? tx("— Non affecté —")}
              {selected.livreur?.telephone && (
                <span className="ml-2 font-normal text-micro text-text-tertiary">{selected.livreur.telephone}</span>
              )}
            </LigneFiche>
          </FicheCard>

          <FicheCard icone="shopping_bag" titre={tx("Articles")} colonnes={1}>
            {Array.isArray(selected.items) && selected.items.length > 0 ? (
              <>
                {selected.items.map((it) => (
                  <div
                    key={it.id ?? `${it.nom}-${it.quantite}`}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-border-default/60 pb-2 last:border-0 last:pb-0"
                  >
                    <span className="min-w-0 break-words text-on-surface">
                      {tx(orderLineName(it))}
                      <span className="ml-2 text-micro text-text-secondary">
                        {Number(it.quantite ?? 1)} × {fmtFcfa(it.prix_unitaire)}
                      </span>
                    </span>
                    <span className="font-bold text-on-surface">{fmtFcfa((it.prix_unitaire ?? 0) * (it.quantite ?? 1))}</span>
                  </div>
                ))}
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-border-default pt-2 font-bold text-on-surface">
                  <span>{tx("Total")}</span>
                  <span>{fmtFcfa(selected.montant_total)}</span>
                </div>
              </>
            ) : (
              <span className="text-text-tertiary">{tx("Aucun article rattaché à cette commande.")}</span>
            )}
          </FicheCard>
        </ModalShell>
      )}
    </div>
  );
}
