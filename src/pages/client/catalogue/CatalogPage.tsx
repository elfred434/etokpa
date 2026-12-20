// Catalogue client filtrable par catégorie, recherche texte et tri.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import ClientNavbar from '../../../components/layout/client/ClientNavbar';
import ClientBottomNav from '../../../components/layout/client/ClientBottomNav';
import MIcon from '../../../components/shared/MIcon';
import ImageWithFallback from '../../../components/shared/ImageWithFallback';
import ApiErrorState from '../../../components/shared/ApiErrorState';
import LoadingState from '../../../components/shared/LoadingState';
import { SkeletonBlock } from '../../../components/shared/Skeleton';
import { useAppDispatch } from '../../../hooks/useStore';
import { add } from '../../../store/slices/cart/cartSlice';
import type { CategoryId, Product } from '../../../types/models';
import { silentRefreshActive, useGlobalRefreshTick } from '../../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../../services/refresh/refreshBus';
import { catalogApi, type ApiBundle, type ApiCategory, type ApiProduct } from '../../../services/api';
import { absImageUrl } from '../../../utils/imageUrl';
import { categoryKind, type CategoryKind } from '../../../utils/categoryKind';
import { alertApiError } from '../../../utils/apiError';
import { mapApiCategory } from '../../../utils/catalogMap';
import { getPaginationItems } from '../../../utils/pagination';
import {
  buildCatalogSearch,
  buildDetailReturnSearch,
  clearCatalogReturn,
  readCatalogReturn,
  saveCatalogReturn,
} from '../../../utils/catalogReturn';
import { useLanguage } from '../../../context/LanguageContext';
import { tr, tx } from '../../../i18n/tx';
import { useFavorites } from '../../../services/favorites/favoritesStore';

type CatFilter = 'all' | 'pack' | `c${number}`;

const KIND_ICON: Record<CategoryKind, string> = {
  vegetable: 'eco',
  fish: 'restaurant',
  grain: 'grain',
  spice: 'soup_kitchen',
  pack: 'shopping_basket',
  other: 'category',
};

// Transforme ou formate les données via parseCat.
const parseCat = (v: string): CatFilter => (/^c\d+$/.test(v) ? (v as CatFilter) : v === 'pack' ? 'pack' : 'all');

// Transforme ou formate les données via normalizeSearch.
const normalizeSearch = (value: string): string =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const CAT_ALL = { id: 'all' as CatFilter, icon: 'grid_view', nom: 'Tous les produits' };
const CAT_PACK = { id: 'pack' as CatFilter, icon: 'shopping_basket', nom: 'Packs & Bundles' };

interface CatalogProduct {
  id: string;
  nom: string;
  meta: string;
  searchKey: string;
  quantite: string;
  prix: number;
  prixLabel: string;
  prixMinimum: number;
  prixAncienLabel?: string;
  promo?: string;
  stock: 'available' | 'low' | 'none';
  icon: string;
  cat: CategoryId;
  catRawId?: number;
  catNom?: string;
  isPack?: boolean;
  packId?: number;
  image?: string | null;
  avisCount?: number;
  noteMoyenne?: number | null;
}

const DEFAULT_PER_PAGE = 12;
const PAGE_SIZE_OPTIONS = [12, 24, 48] as const;
const API_PAGE_SIZE = 100;
const MAX_CATALOG_PAGES = 200;
const PAGE_BATCH_SIZE = 4;

const mapApiProduct = (p: ApiProduct): CatalogProduct => {
  const mappedCat = mapApiCategory(p.categorie);
  const meta = p.description ?? '';
  return {
    id: String(p.id),
    nom: p.nom,
    meta,
    searchKey: normalizeSearch(`${p.nom} ${meta}`),
    quantite:
      p.disponible === false
        ? tx("Rupture")
        : p.stock != null
          ? (Number(p.stock) > 0 ? `${p.stock} en stock` : tx("Rupture"))
          : '',
    prix: Number(p.prix ?? 0),
    prixLabel: `${p.prix} F`,
    prixMinimum: Number(p.prix_minimum ?? 0),
    stock:
      p.disponible === false
        ? 'none'
        : p.stock == null
          ? 'available'
          : Number(p.stock) <= 0
            ? 'none'
            : Number(p.stock) <= 5
              ? 'low'
              : 'available',
    icon:
      mappedCat === 'fish'
        ? 'set_meal'
        : mappedCat === 'grain'
          ? 'nutrition'
          : mappedCat === 'spice'
            ? 'restaurant'
            : mappedCat === 'pack'
              ? 'package_2'
              : 'eco',
    cat: mappedCat,
    catRawId: p.categorie?.id,
    catNom: p.categorie?.nom,
    image: absImageUrl(p.image_url ?? p.img_url),
    avisCount: p.avis_count != null ? Number(p.avis_count) : 0,
    noteMoyenne: p.note_moyenne != null ? Number(p.note_moyenne) : null,
  };
};

// Composant de la page Catalog : gère le chargement des données et le rendu.
export default function CatalogPage() {
  useLanguage();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { isFavorite, toggleFavorite } = useFavorites();
  const routeSearch = useRouterState({
    select: (s) =>
      (s.location.search ?? {}) as {
        q?: string;
        cat?: string;
        page?: number | string;
        perPage?: number | string;
        sort?: string;
        focus?: number | string;
      },
  });
  const q = typeof routeSearch.q === 'string' ? routeSearch.q : '';
  const catParam = typeof routeSearch.cat === 'string' ? routeSearch.cat : '';
  const pageParamRaw = Number(routeSearch.page);
  const pageParam = Number.isInteger(pageParamRaw) && pageParamRaw > 1 ? pageParamRaw : 1;
  const perPageParamRaw = Number(routeSearch.perPage);
  const perPageParam =
    perPageParamRaw === 24 || perPageParamRaw === 48 ? perPageParamRaw : DEFAULT_PER_PAGE;
  const sortParam =
    routeSearch.sort === 'asc' || routeSearch.sort === 'desc' || routeSearch.sort === 'new'
      ? routeSearch.sort
      : 'pop';
  const focusParam =
    routeSearch.focus != null && String(routeSearch.focus) !== '' ? String(routeSearch.focus) : '';

  const [productsList, setProductsList] = useState<CatalogProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedProgress, setLoadedProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const tick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const lastCatalogFetchAtRef = useRef<number>(0);
  const lastReloadFromTickRef = useRef<{ silent: boolean; background: boolean }>({
    silent: false,
    background: false,
  });
  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    if (tick === 0) return;
    const withinCooldown =
      refreshIsBackground &&
      productsList.length > 0 &&
      !productsError &&
      Date.now() - lastCatalogFetchAtRef.current < 180_000;
    if (withinCooldown) return;
    lastReloadFromTickRef.current = { silent: true, background: refreshIsBackground };
    setReloadKey((k) => k + 1);
  }, [tick, refreshIsBackground, productsList.length, productsError]);
  const [search, setSearch] = useState(q);
  const [cat, setCat] = useState<CatFilter>(() => parseCat(catParam));
  const [maxPrice, setMaxPrice] = useState<number | null>(null);
  const [dispoOnly, setDispoOnly] = useState(true);
  const [sort, setSort] = useState(sortParam);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [perPage, setPerPage] = useState<number>(perPageParam);
  const [page, setPage] = useState(pageParam);
  const [jumpPage, setJumpPage] = useState('');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const catalogTopRef = useRef<HTMLDivElement | null>(null);

  const [pendingFocusId, setPendingFocusId] = useState<string | null>(() => {
    if (focusParam) return focusParam;
    const saved = readCatalogReturn();
    if (saved?.focusId && (saved.page ?? 1) === pageParam) {
      return saved.focusId;
    }
    return null;
  });
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  // Synchronise les états locaux quand l'URL change (navigation retour/avant navigateur ou liens).
  useEffect(() => {
    setSearch(q);
    setCat(parseCat(catParam));
    setPage(pageParam);
    setPerPage(perPageParam);
    setSort(sortParam);
    if (focusParam) {
      setPendingFocusId(focusParam);
    } else {
      const saved = readCatalogReturn();
      if (saved?.focusId && (saved.page ?? 1) === pageParam) {
        setPendingFocusId(saved.focusId);
      }
    }
  }, [q, catParam, pageParam, perPageParam, sortParam, focusParam]);

  const syncCatalogUrl = (overrides: {
    q?: string;
    cat?: CatFilter;
    page?: number;
    perPage?: number;
    sort?: string;
    focusId?: string;
  }) => {
    const nextSearch = buildCatalogSearch({
      q: overrides.q ?? search,
      cat: overrides.cat ?? cat,
      page: overrides.page ?? page,
      perPage: overrides.perPage ?? perPage,
      sort: overrides.sort ?? sort,
      focusId: overrides.focusId,
    });
    navigate({ to: '/catalogue', search: nextSearch, replace: true });
  };

  const [apiCats, setApiCats] = useState<ApiCategory[] | null>(null);
  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    let alive = true;
    catalogApi
      .getCategories()
      .then((res) => {
        const list: ApiCategory[] = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
        if (alive) setApiCats(list);
      })
      .catch((err) => {
        if (alive) alertApiError(err, 'catalog-categories');
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const [apiPacks, setApiPacks] = useState<CatalogProduct[] | null>(null);
  const [packsError, setPacksError] = useState<string | null>(null);
  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    let alive = true;
    const isSilent = reloadKey > 0 && (lastReloadFromTickRef.current.silent || silentRefreshActive());
    const isBackground = reloadKey > 0 && lastReloadFromTickRef.current.background;
    if (!isSilent) setApiPacks(null);
    if (!isBackground) setPacksError(null);
    catalogApi
      .getBundles()
      .then((res) => {
        const list: ApiBundle[] = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
        if (!alive) return;
        setApiPacks(
          list.map((b) => {
            const inclus = b.products ?? b.produits ?? [];
            const prix = Number(b.prix_total ?? 0);
            const meta = inclus.length
              ? `${inclus.length} produit${inclus.length > 1 ? 's' : ''} inclus : ${inclus
                  .map((it) => `${it.nom} ×${Number(it.pivot?.qte ?? 1)}`)
                  .join(', ')}`
              : (b.description ?? '');
            return {
              id: `pack-${b.id}`,
              nom: b.nom,
              meta,
              searchKey: normalizeSearch(`${b.nom} ${meta}`),
              quantite: 'Pack',
              prix,
              prixLabel: `${prix} F`,
              prixMinimum: Number(b.prix_minimum ?? 0),
              stock: b.disponible === false ? 'none' : 'available',
              icon: 'shopping_basket',
              cat: 'pack',
              image: absImageUrl(b.img_url) || absImageUrl(inclus.map((it) => it.image_url).find(Boolean) ?? null),
              isPack: true,
              packId: Number(b.id),
            } satisfies CatalogProduct;
          }),
        );
      })
      .catch((err) => {
        if (!alive || isBackground) return;
        setPacksError(alertApiError(err, 'catalog-packs'));
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);
  const packMode = cat === 'pack';

  const priceCeil = useMemo(() => {
    const base = packMode ? (apiPacks ?? []) : productsList;
    const top = base.reduce((m, p) => Math.max(m, Number(p.prix) || 0), 0);
    return Math.max(10000, Math.ceil(top / 500) * 500);
  }, [packMode, apiPacks, productsList]);

  const rootOf = useMemo(() => {
    const m = new Map<number, number>();
    const walk = (c: ApiCategory, root: number) => {
      m.set(c.id, root);
      (c.children ?? []).forEach((ch) => walk(ch, root));
    };
    (apiCats ?? []).forEach((c) => walk(c, c.id));
    return m;
  }, [apiCats]);

  const categories = useMemo<{ id: CatFilter; icon: string; nom: string }[]>(
    () => [
      CAT_ALL,
      ...(apiCats ?? []).map((c) => ({
        id: `c${c.id}` as CatFilter,
        icon: c.icone || KIND_ICON[categoryKind(c)],
        nom: c.nom,
      })),
      CAT_PACK,
    ],
    [apiCats],
  );

  const catTitle = tx(cat === 'all' ? CAT_ALL.nom : cat === 'pack' ? CAT_PACK.nom : (categories.find((c) => c.id === cat)?.nom ?? 'Catalogue'));

  // Charge progressivement l’ensemble des pages produits (> 1000 produits supportés sans plafond à 10 pages).
  useEffect(() => {
    let alive = true;
    const isSilent = reloadKey > 0 && (lastReloadFromTickRef.current.silent || silentRefreshActive());
    const isBackground = reloadKey > 0 && lastReloadFromTickRef.current.background;
    if (!isSilent) setProductsLoading(true);
    setLoadingMore(false);
    setLoadedProgress(null);

    (async () => {
      try {
        const firstRes = await catalogApi.getProducts({
          page: 1,
          per_page: API_PAGE_SIZE,
          sort: 'created_at',
          dir: 'desc',
        });
        if (!alive) return;

        const firstChunk: ApiProduct[] = Array.isArray(firstRes?.data) ? firstRes.data : [];
        const acc: ApiProduct[] = [...firstChunk];
        const reportedLast = Math.max(1, Number(firstRes?.meta?.last_page ?? firstRes?.last_page ?? 1));
        const lastPage = Math.min(reportedLast, MAX_CATALOG_PAGES);
        const reportedTotal = Math.max(acc.length, Number(firstRes?.meta?.total ?? firstRes?.total ?? acc.length));

        if (!isSilent || lastPage === 1) {
          setProductsList(acc.map(mapApiProduct));
          setProductsError(null);
          setProductsLoading(false);
        }

        if (lastPage > 1) {
          if (!isSilent) {
            setLoadingMore(true);
            setLoadedProgress({ loaded: acc.length, total: reportedTotal });
          }

          for (let start = 2; start <= lastPage; start += PAGE_BATCH_SIZE) {
            const batchPages: number[] = [];
            for (let p = start; p < start + PAGE_BATCH_SIZE && p <= lastPage; p++) {
              batchPages.push(p);
            }
            const responses = await Promise.all(
              batchPages.map((p) =>
                catalogApi.getProducts({
                  page: p,
                  per_page: API_PAGE_SIZE,
                  sort: 'created_at',
                  dir: 'desc',
                }),
              ),
            );
            if (!alive) return;

            for (const res of responses) {
              const chunk: ApiProduct[] = Array.isArray(res?.data) ? res.data : [];
              acc.push(...chunk);
            }

            if (!isSilent) {
              setProductsList(acc.map(mapApiProduct));
              setLoadedProgress({
                loaded: acc.length,
                total: Math.max(reportedTotal, acc.length),
              });
            }
          }

          if (isSilent && alive) {
            setProductsList(acc.map(mapApiProduct));
            setProductsError(null);
          }

          if (alive) {
            setLoadingMore(false);
            setLoadedProgress(null);
          }
        }
        if (alive) lastCatalogFetchAtRef.current = Date.now();
      } catch (err) {
        if (!alive) return;
        if (!isBackground) {
          setProductsError(alertApiError(err, 'catalog-products'));
        }
        setLoadingMore(false);
        setLoadedProgress(null);
      } finally {
        if (alive) setProductsLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [reloadKey]);

  // Gère l’action utilisateur PriceChange.
  const onPriceChange = (v: number) => {
    setMaxPrice(v >= priceCeil ? null : v);
    setPage(1);
  };

  const filtered = useMemo(() => {
    let items = [...(packMode ? (apiPacks ?? []) : productsList)];
    const needle = normalizeSearch(search.trim());
    if (needle) {
      items = items.filter((p) => p.searchKey.includes(needle));
    }
    if (cat.startsWith('c')) {
      const id = Number(cat.slice(1));
      items = items.filter((p) => p.catRawId != null && (rootOf.get(p.catRawId) ?? p.catRawId) === id);
    }
    if (maxPrice !== null) items = items.filter((p) => p.prix <= maxPrice);
    if (dispoOnly) items = items.filter((p) => p.stock !== 'none');
    if (sort === 'asc') items.sort((a, b) => a.prix - b.prix);
    if (sort === 'desc') items.sort((a, b) => b.prix - a.prix);
    if (sort === 'new') items.reverse();
    return items;
  }, [search, cat, maxPrice, dispoOnly, sort, productsList, rootOf, packMode, apiPacks]);

  const listLoading = packMode ? apiPacks === null : productsLoading && productsList.length === 0 && !productsError;
  const listError = packMode ? packsError : productsError;
  const retry = () => setReloadKey((k) => k + 1);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const currentPage = Math.min(page, totalPages);
  const visible = useMemo(
    () => filtered.slice((currentPage - 1) * perPage, currentPage * perPage),
    [filtered, currentPage, perPage],
  );
  const paginationItems = useMemo(
    () => getPaginationItems(currentPage, totalPages),
    [currentPage, totalPages],
  );
  const rangeStart = filtered.length === 0 ? 0 : (currentPage - 1) * perPage + 1;
  const rangeEnd = Math.min(currentPage * perPage, filtered.length);

  const goToPage = (nextPage: number) => {
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    setPage(clamped);
    setJumpPage('');
    setPendingFocusId(null);
    clearCatalogReturn();
    syncCatalogUrl({ page: clamped });
    if (typeof window !== 'undefined' && typeof catalogTopRef.current?.scrollIntoView === 'function') {
      catalogTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Si on revient sur un produit ciblé (focus) sans page explicite, se placer sur sa page puis scroller vers la carte.
  useEffect(() => {
    if (!pendingFocusId || listLoading || filtered.length === 0) return;

    const targetIndex = filtered.findIndex((item) => item.id === pendingFocusId);
    if (targetIndex < 0) return;

    const targetPage = Math.floor(targetIndex / perPage) + 1;
    if (pageParam === 1 && !routeSearch.page && targetPage !== currentPage) {
      setPage(targetPage);
      return;
    }

    const isOnTargetPage = visible.some((item) => item.id === pendingFocusId);
    if (!isOnTargetPage) return;

    const raf = window.requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>(`[data-catalog-product-id="${pendingFocusId}"]`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setHighlightedId(pendingFocusId);
      setPendingFocusId(null);
      clearCatalogReturn();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingFocusId, listLoading, filtered, perPage, pageParam, routeSearch.page, currentPage, visible]);

  useEffect(() => {
    if (!highlightedId) return;
    const timer = window.setTimeout(() => setHighlightedId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  // Helper resetFilters : réalise le traitement métier associé.
  const resetFilters = () => {
    setCat('all');
    setMaxPrice(null);
    setDispoOnly(true);
    setSearch('');
    setSort('pop');
    setPage(1);
    setJumpPage('');
    setPendingFocusId(null);
    clearCatalogReturn();
    if (q || catParam || routeSearch.page || routeSearch.perPage || routeSearch.sort || focusParam) {
      navigate({ to: '/catalogue', search: {}, replace: true });
    }
  };

  // Enregistre ou crée les données via addToCart.
  const addToCart = (p: CatalogProduct) => {
    if (p.stock === 'none') return;
    const product: Product = {
      id: p.id,
      nom: p.nom,
      origine: p.catNom ?? '',
      quantite: p.quantite,
      prix: p.prix,
      prixMinimum: p.prixMinimum,
      categorie: p.cat,
      stock: p.stock === 'low' ? 'low' : 'available',
      badges: p.promo ? ["promo"] : [],
      image: p.image ?? undefined,
    };
    dispatch(add({ product }));
    toast.success(tr(`${p.nom} ajouté au panier`, `${p.nom} added to cart`));
  };

  const currentReturnContext = (focusId: string) => ({
    focusId,
    page: currentPage,
    perPage,
    cat,
    q: search,
    sort,
  });

  const openProduct = (id: string | number) => {
    const ctx = currentReturnContext(String(id));
    saveCatalogReturn(ctx);
    navigate({
      to: '/produit/$productId',
      params: { productId: String(id) },
      search: buildDetailReturnSearch(ctx),
    });
  };

  const openPack = (id: number) => {
    const ctx = currentReturnContext(`pack-${id}`);
    saveCatalogReturn(ctx);
    navigate({
      to: '/pack/$packId',
      params: { packId: String(id) },
      search: buildDetailReturnSearch(ctx),
    });
  };

  // Helper openItem : réalise le traitement métier associé.
  const openItem = (p: CatalogProduct) => {
    if (p.isPack) {
      if (p.packId && Number.isFinite(p.packId)) openPack(p.packId);
      return;
    }
    openProduct(p.id);
  };

  // Helper badges : réalise le traitement métier associé.
  const badges = (p: CatalogProduct) => (
    <div className="absolute left-3 top-3 flex flex-col gap-1.5">
      {p.stock === 'available' && (
        <span className="flex items-center gap-1 rounded-full bg-success px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
          <span className="h-1.5 w-1.5 rounded-full bg-bg-card" /> {tx("Disponible")}
        </span>
      )}
      {p.promo && <span className="rounded-full bg-amber px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs">{p.promo}</span>}
      {p.stock === 'low' && (
        <span className="flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
          <span className="h-1.5 w-1.5 rounded-full bg-bg-card" /> {tx("Stock faible")}
        </span>
      )}
      {p.stock === 'none' && (
        <span className="flex items-center gap-1 rounded-full bg-ink-3 px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
          <span className="h-1.5 w-1.5 rounded-full bg-bg-card" /> {tx("Rupture")}
        </span>
      )}
    </div>
  );

  // Retourne le rendu JSX du composant.
  return (
    <div className="min-h-screen overflow-x-clip bg-page pt-[52px] font-body text-on-surface">
      <ClientNavbar
        search={search}
        onSearch={(v) => {
          setSearch(v);
          setPage(1);
          syncCatalogUrl({ q: v, page: 1 });
        }}
      />

      <main className="mx-auto flex w-full min-w-0 max-w-[1440px] gap-8 px-5 pb-28 pt-8 sm:px-8 md:gap-8 md:pt-10 lg:gap-10 lg:px-10 lg:pb-16 xl:gap-12">
        <aside className="hidden w-[232px] flex-shrink-0 md:block lg:w-[252px]">
          <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-2xl border border-line bg-bg-card p-5 shadow-sm lg:p-6">
            <h3 className="mb-5 font-h3 text-h3">{tx("Catégories")}</h3>
            <nav className="space-y-1.5">
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setCat(c.id);
                    setPage(1);
                    syncCatalogUrl({ cat: c.id, page: 1 });
                  }}
                  className={clsx(
                    'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-all',
                    cat === c.id
                      ? 'bg-primary-lighter font-semibold text-primary'
                      : 'text-on-surface-variant hover:bg-primary-lighter hover:text-primary',
                  )}
                >
                  <MIcon name={c.icon} className="text-[20px]" />
                  <span className="text-label">{tx(c.nom)}</span>
                </button>
              ))}
            </nav>

            <div className="mt-8 border-t border-line pt-6">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="font-h3 text-h3">{tx("Prix (FCFA)")}</h3>
                <span className="text-micro font-bold text-primary">{(maxPrice ?? priceCeil).toLocaleString('fr-FR')} max</span>
              </div>
              <input
                type="range"
                min={0}
                max={priceCeil}
                step={50}
                value={Math.min(maxPrice ?? priceCeil, priceCeil)}
                onChange={(e) => onPriceChange(Number(e.target.value))}
                className="range-tokpa h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-warm-container accent-primary"
              />
              <div className="mt-2 flex justify-between text-micro text-ink-3">
                <span>0</span>
                <span>{(priceCeil / 1000).toLocaleString('fr-FR')}k</span>
              </div>
            </div>

            <div className="mt-8 border-t border-line pt-6">
              <div className="flex items-center justify-between">
                <span className="text-label font-semibold">{tx("Disponible uniquement")}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={dispoOnly}
                  onClick={() => {
                    setDispoOnly((v) => !v);
                    setPage(1);
                  }}
                  className={clsx(
                    'relative h-5 w-10 rounded-full shadow-inner transition-all',
                    dispoOnly ? 'bg-primary' : 'bg-ink-3',
                  )}
                >
                  <span
                    className={clsx(
                      'absolute top-0.5 h-4 w-4 rounded-full bg-bg-card shadow',
                      dispoOnly ? 'right-0.5' : 'left-0.5',
                    )}
                  />
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={resetFilters}
              className="mt-8 w-full rounded-lg py-2 text-label font-semibold text-primary transition-colors hover:bg-primary-lighter active:scale-95"
            >
              {tx("Réinitialiser les filtres")}
            </button>
          </div>
        </aside>

        {mobileFilterOpen && (
          <div className="fixed inset-0 z-50 flex flex-col bg-black/50 md:hidden">
            <div className="mt-auto max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-bg-card p-lg shadow-xl">
              <div className="mb-md flex items-center justify-between border-b border-line pb-sm">
                <h3 className="font-h2 text-h2 text-on-surface">{tx("Filtres du catalogue")}</h3>
                <button
                  type="button"
                  onClick={() => setMobileFilterOpen(false)}
                  className="rounded-full p-2 text-ink-2 hover:bg-page"
                >
                  <MIcon name="close" />
                </button>
              </div>

              <div className="space-y-6">
                <div>
                  <h4 className="mb-sm font-h3 text-h3 text-on-surface">{tx("Catégories")}</h4>
                  <div className="grid grid-cols-2 gap-3">
                    {categories.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setCat(c.id);
                          setPage(1);
                          syncCatalogUrl({ cat: c.id, page: 1 });
                        }}
                        className={clsx(
                          'flex min-h-11 items-center gap-2 rounded-xl p-3 text-left text-xs transition-all',
                          cat === c.id ? 'bg-primary-lighter font-bold text-primary' : 'bg-page text-ink-2',
                        )}
                      >
                        <MIcon name={c.icon} className="text-[18px]" />
                        <span className="truncate">{tx(c.nom)}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-line pt-4">
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="font-h3 text-h3 text-on-surface">{tx("Prix max")}</h4>
                    <span className="text-xs font-bold text-primary">{(maxPrice ?? priceCeil).toLocaleString('fr-FR')} FCFA</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={priceCeil}
                    step={500}
                    value={Math.min(maxPrice ?? priceCeil, priceCeil)}
                    onChange={(e) => onPriceChange(Number(e.target.value))}
                    className="range-tokpa h-2 w-full cursor-pointer appearance-none rounded-lg bg-page"
                  />
                </div>

                <div className="border-t border-line pt-4 flex items-center justify-between">
                  <span className="text-sm font-medium text-on-surface">{tx("Disponible uniquement")}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setDispoOnly(!dispoOnly);
                      setPage(1);
                    }}
                    className={clsx(
                      'relative h-5 w-10 rounded-full shadow-inner transition-all',
                      dispoOnly ? 'bg-primary' : 'bg-ink-3',
                    )}
                  >
                    <span
                      className={clsx(
                        'absolute top-0.5 h-4 w-4 rounded-full bg-bg-card shadow',
                        dispoOnly ? 'right-0.5' : 'left-0.5',
                      )}
                    />
                  </button>
                </div>

                <div className="pt-2 flex gap-3">
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="w-1/2 rounded-lg border border-line py-3 text-xs font-bold text-ink-2"
                  >
                    {tx("Réinitialiser")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileFilterOpen(false)}
                    className="w-1/2 rounded-lg bg-primary py-3 text-xs font-bold text-white shadow-sm"
                  >
                    Voir ({filtered.length})
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <section ref={catalogTopRef} className="min-w-0 flex-1 scroll-mt-20">
          <div className="mb-8">
            <div className="relative">
              <svg aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-3" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" strokeLinecap="round" /></svg>
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  setPage(1);
                  syncCatalogUrl({ q: val, page: 1 });
                }}
                placeholder={tx("Rechercher un produit (nom ou description)…")}
                className="w-full rounded-xl border border-line bg-bg-card py-3.5 pl-11 pr-4 text-label shadow-sm placeholder:text-ink-3 focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
          </div>
          <div className="mb-7 flex flex-col gap-5 border-b border-line pb-6 xl:mb-8 xl:flex-row xl:items-end xl:justify-between">
            <div className="min-w-0">
              <h2 className="font-h1 text-h1 text-on-surface">{catTitle}</h2>
              <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
                {listLoading ? (
                  <SkeletonBlock as="span" className="inline-block h-4 w-32 align-middle" />
                ) : listError ? (
                  ''
                ) : (
                  <>
                    <span>
                      {filtered.length.toLocaleString('fr-FR')}{' '}
                      {packMode ? tx("packs trouvés") : tx("produits trouvés")}
                    </span>
                    {!packMode && loadingMore && loadedProgress && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary-lighter px-2 py-0.5 text-[11px] font-medium text-primary">
                        {tx("Chargement")} {loadedProgress.loaded.toLocaleString('fr-FR')}/{loadedProgress.total.toLocaleString('fr-FR')}…
                      </span>
                    )}
                  </>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => setMobileFilterOpen(true)}
                className="flex items-center gap-2 rounded-lg border border-line bg-bg-card px-3 py-1.5 text-xs font-semibold text-primary shadow-sm md:hidden"
              >
                <MIcon name="tune" className="text-[18px]" />
                {tx("Filtres")}
              </button>

              <div className="flex items-center gap-2 rounded-lg border border-line bg-bg-card px-3 py-1.5">
                <span className="hidden text-xs text-ink-2 sm:inline">{tx("Par page :")}</span>
                <select
                  aria-label={tx("Produits par page")}
                  value={perPage}
                  onChange={(e) => {
                    const nextPerPage = Number(e.target.value);
                    setPerPage(nextPerPage);
                    setPage(1);
                    setJumpPage('');
                    syncCatalogUrl({ perPage: nextPerPage, page: 1 });
                  }}
                  className="cursor-pointer border-none bg-transparent p-0 text-xs font-semibold focus:ring-0"
                >
                  {PAGE_SIZE_OPTIONS.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 rounded-lg border border-line bg-bg-card px-3 py-1.5">
                <span className="hidden text-xs text-ink-2 sm:inline">{tx("Trier :")}</span>
                <select
                  value={sort}
                  onChange={(e) => {
                    const nextSort = e.target.value;
                    setSort(nextSort);
                    setPage(1);
                    syncCatalogUrl({ sort: nextSort, page: 1 });
                  }}
                  className="cursor-pointer border-none bg-transparent p-0 text-xs font-semibold focus:ring-0"
                >
                  <option value="pop">{tx("Popularité")}</option>
                  <option value="asc">{tx("Prix croissant")}</option>
                  <option value="desc">{tx("Prix décroissant")}</option>
                  <option value="new">{tx("Nouveautés")}</option>
                </select>
              </div>
              <div className="flex overflow-hidden rounded-lg border border-line bg-bg-card">
                <button
                  type="button"
                  aria-label={tx("Vue grille")}
                  onClick={() => setView('grid')}
                  className={clsx('p-2', view === 'grid' ? 'border-r border-line bg-warm text-primary' : 'text-ink-3 hover:bg-surface')}
                >
                  <MIcon name="grid_view" className="text-[20px]" />
                </button>
                <button
                  type="button"
                  aria-label={tx("Vue liste")}
                  onClick={() => setView('list')}
                  className={clsx('p-2', view === 'list' ? 'bg-warm text-primary' : 'text-ink-3 hover:bg-surface')}
                >
                  <MIcon name="view_list" className="text-[20px]" />
                </button>
              </div>
            </div>
          </div>

          {packMode && (
            <Link
              to="/mes-packs"
              className="mb-7 flex items-center justify-between gap-4 rounded-2xl border border-line bg-gradient-to-r from-primary-lighter to-primary-light px-6 py-5 transition hover:shadow-md"
            >
              <span className="flex items-center gap-3">
                <MIcon name="shopping_basket" className="text-[22px] text-primary" />
                <span>
                  <span className="block text-sm font-bold text-on-surface">{tx("Composer mon pack")}</span>
                  <span className="block text-xs text-ink-2">{tx("Choisissez vos produits, le prix se calcule tout seul.")}</span>
                </span>
              </span>
              <MIcon name="arrow_forward" className="text-[20px] text-primary" />
            </Link>
          )}

          {listLoading ? (
            <LoadingState
              variant={view === 'list' ? 'catalog-list' : 'cards'}
              cols={3}
              count={view === 'list' ? 5 : 6}
              label={packMode ? tx("Chargement des packs…") : 'Chargement des produits…'}
            />
          ) : listError ? (
            <ApiErrorState
              title={packMode ? tx("Impossible de charger les packs") : tx("Impossible de charger les produits")}
              message={listError}
              onRetry={retry}
              className="rounded-xl border-[0.5px] border-line bg-bg-card px-md"
            />
          ) : visible.length === 0 ? (
            <div className="rounded-xl border-[0.5px] border-line bg-bg-card p-xl text-center text-ink-2">
              {packMode ? tx("Aucun pack ne correspond à ces filtres.") : tx("Aucun produit ne correspond à ces filtres.")}
            </div>
          ) : view === 'grid' ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:gap-6 xl:grid-cols-3 xl:gap-7">
              {visible.map((p) => (
                <div
                  key={p.id}
                  data-catalog-product-id={p.id}
                  style={{ scrollMarginTop: '76px' }}
                  onClick={() => openItem(p)}
                  className={clsx(
                    'group flex h-full cursor-pointer flex-col overflow-hidden rounded-2xl border bg-bg-card shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md',
                    highlightedId === p.id
                      ? 'border-primary ring-2 ring-primary shadow-lg'
                      : 'border-line',
                  )}
                >
                  <div className="relative flex h-[180px] shrink-0 items-center justify-center bg-gradient-to-br from-primary-lighter to-primary-light sm:h-[170px] lg:h-[190px] xl:h-[200px]">
                    <ImageWithFallback
                      src={p.image}
                      alt={p.nom}
                      className="absolute inset-0 h-full w-full object-cover"
                      fallback={<MIcon name={p.icon} className="text-[40px] text-primary-hover" />}
                    />
                    {badges(p)}
                    {!p.isPack && (
                      <button
                        type="button"
                        aria-label={isFavorite(Number(p.id)) ? tx(`Retirer ${p.nom} des favoris`) : tx(`Ajouter ${p.nom} aux favoris`)}
                        aria-pressed={isFavorite(Number(p.id))}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleFavorite(Number(p.id), p.nom);
                        }}
                        className={clsx(
                          'absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full border shadow-xs transition-all cursor-pointer',
                          isFavorite(Number(p.id))
                            ? 'border-error bg-error-light text-error'
                            : 'border-line bg-bg-card/90 text-ink-2 hover:text-error',
                        )}
                      >
                        <MIcon
                          name={isFavorite(Number(p.id)) ? 'favorite' : 'favorite_border'}
                          className="text-[18px]"
                          style={isFavorite(Number(p.id)) ? { fontVariationSettings: "'FILL' 1" } : undefined}
                        />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-1 flex-col p-5 lg:p-6">
                    <h4 className="line-clamp-2 text-base font-semibold leading-snug text-ink">{p.nom}</h4>
                    <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-ink-2">{p.meta}</p>
                    {!p.isPack && (p.avisCount ?? 0) > 0 && (
                      <div className="mt-2.5 inline-flex w-fit items-center gap-1 rounded-full bg-amber-light px-2.5 py-0.5 text-[11px] font-semibold text-amber-text">
                        <MIcon name="star" className="text-[13px]" style={{ fontVariationSettings: "'FILL' 1" }} />
                        <span>{Number(p.noteMoyenne ?? 0).toFixed(1)}</span>
                        <span className="opacity-80">({p.avisCount})</span>
                      </div>
                    )}
                    <div className="mt-auto flex items-center justify-between gap-3 pt-6">
                      <div className="min-w-0">
                        <span className="font-price text-price text-primary">{p.prixLabel}</span>
                        {p.prixAncienLabel && (
                          <span className="block text-micro text-ink-3 line-through">{p.prixAncienLabel}</span>
                        )}
                      </div>
                      {!p.isPack && (
                        <button
                          type="button"
                          aria-label={`Ajouter ${p.nom}`}
                          disabled={p.stock === 'none'}
                          onClick={(e) => {
                            e.stopPropagation();
                            addToCart(p);
                          }}
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white transition-all hover:bg-primary-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
                        >
                          <MIcon name="add" className="text-[20px]" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-4 sm:gap-5">
              {visible.map((p) => (
                <div
                  key={p.id}
                  data-catalog-product-id={p.id}
                  style={{ scrollMarginTop: '76px' }}
                  onClick={() => openItem(p)}
                  className={clsx(
                    'group flex cursor-pointer flex-col items-start justify-between gap-5 rounded-2xl border bg-bg-card p-4 shadow-sm transition-all hover:shadow-md sm:flex-row sm:items-center sm:p-5 lg:gap-7 lg:p-6',
                    highlightedId === p.id
                      ? 'border-primary ring-2 ring-primary shadow-lg'
                      : 'border-line',
                  )}
                >
                  <div className="flex min-w-0 w-full items-center gap-4 sm:w-auto sm:flex-1 lg:gap-5">
                    <div className="relative flex h-[84px] w-[96px] shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary-lighter to-primary-light sm:h-[92px] sm:w-[116px]">
                      <ImageWithFallback
                        src={p.image}
                        alt={p.nom}
                        className="absolute inset-0 h-full w-full rounded-lg object-cover"
                        fallback={<MIcon name={p.icon} className="text-[28px] sm:text-[32px] text-primary-hover" />}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="line-clamp-2 text-sm font-semibold leading-snug text-ink sm:text-base">{p.nom}</h4>
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-ink-2 sm:text-sm">{p.meta}</p>

                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {!p.isPack && (p.avisCount ?? 0) > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-light px-2 py-0.5 text-[10px] font-bold text-amber-text">
                            <MIcon name="star" className="text-[12px]" style={{ fontVariationSettings: "'FILL' 1" }} />
                            {Number(p.noteMoyenne ?? 0).toFixed(1)} ({p.avisCount})
                          </span>
                        )}
                        {p.stock === 'available' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-success-light px-2 py-0.5 text-[10px] font-bold text-success-dark">
                            <span className="h-1.5 w-1.5 rounded-full bg-success" /> {tx("Disponible")}
                          </span>
                        )}
                        {p.promo && (
                          <span className="inline-flex items-center rounded-full bg-amber-light px-2 py-0.5 text-[10px] font-bold text-amber-text">
                            {p.promo}
                          </span>
                        )}
                        {p.stock === 'low' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary-lighter px-2 py-0.5 text-[10px] font-bold text-primary-dark">
                            <span className="h-1.5 w-1.5 rounded-full bg-primary" /> {tx("Stock faible")}
                          </span>
                        )}
                        {p.stock === 'none' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-page px-2 py-0.5 text-[10px] font-bold text-ink-2">
                            <span className="h-1.5 w-1.5 rounded-full bg-ink-3" /> {tx("Rupture")}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex w-full items-center justify-between gap-5 border-t border-line pt-4 sm:w-auto sm:shrink-0 sm:justify-end sm:border-t-0 sm:pt-0">
                    <div className="text-left sm:text-right">
                      <span className="font-price text-sm sm:text-price text-primary">{p.prixLabel}</span>
                      {p.prixAncienLabel && (
                        <span className="block text-micro text-ink-3 line-through">{p.prixAncienLabel}</span>
                      )}
                    </div>
                    {!p.isPack && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          aria-label={isFavorite(Number(p.id)) ? tx(`Retirer ${p.nom} des favoris`) : tx(`Ajouter ${p.nom} aux favoris`)}
                          aria-pressed={isFavorite(Number(p.id))}
                          onClick={(e) => {
                            e.stopPropagation();
                            void toggleFavorite(Number(p.id), p.nom);
                          }}
                          className={clsx(
                            'flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg border transition-all cursor-pointer',
                            isFavorite(Number(p.id))
                              ? 'border-error bg-error-light text-error'
                              : 'border-line bg-bg-card text-ink-2 hover:text-error',
                          )}
                        >
                          <MIcon
                            name={isFavorite(Number(p.id)) ? 'favorite' : 'favorite_border'}
                            className="text-[18px]"
                            style={isFavorite(Number(p.id)) ? { fontVariationSettings: "'FILL' 1" } : undefined}
                          />
                        </button>
                        <button
                          type="button"
                          aria-label={`Ajouter ${p.nom}`}
                          disabled={p.stock === 'none'}
                          onClick={(e) => {
                            e.stopPropagation();
                            addToCart(p);
                          }}
                          className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg bg-primary text-white transition-all hover:bg-primary-hover active:scale-95 shrink-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
                        >
                          <MIcon name="add" className="text-[18px] sm:text-[20px]" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {!listLoading && !listError && filtered.length > 0 && (
            <div className="mt-10 flex flex-col items-center justify-between gap-5 rounded-2xl border border-line bg-bg-card px-5 py-5 sm:px-6 lg:mt-12 lg:flex-row">
              <p className="text-xs text-ink-2">
                {tr(
                  `Affichage ${rangeStart.toLocaleString('fr-FR')}–${rangeEnd.toLocaleString('fr-FR')} sur ${filtered.length.toLocaleString('fr-FR')} · Page ${currentPage.toLocaleString('fr-FR')} / ${totalPages.toLocaleString('fr-FR')}`,
                  `Showing ${rangeStart.toLocaleString('en-US')}–${rangeEnd.toLocaleString('en-US')} of ${filtered.length.toLocaleString('en-US')} · Page ${currentPage.toLocaleString('en-US')} / ${totalPages.toLocaleString('en-US')}`,
                )}
              </p>

              <nav aria-label={tx("Pagination du catalogue")} className="flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  aria-label={tx("Page précédente")}
                  disabled={currentPage === 1}
                  onClick={() => goToPage(currentPage - 1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-on-surface-variant transition-all hover:border-line hover:bg-page disabled:opacity-40"
                >
                  <MIcon name="chevron_left" />
                </button>
                {paginationItems.map((item, idx) =>
                  item === 'ellipsis' ? (
                    <span
                      key={`ellipsis-${idx}`}
                      aria-hidden="true"
                      className="flex h-9 min-w-[28px] items-center justify-center px-1 text-xs font-semibold text-ink-3 select-none"
                    >
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      aria-label={tr(`Page ${item}`, `Page ${item}`)}
                      aria-current={item === currentPage ? 'page' : undefined}
                      onClick={() => goToPage(item)}
                      className={clsx(
                        'flex h-9 min-w-[36px] items-center justify-center rounded-lg px-2 text-xs transition-all',
                        item === currentPage
                          ? 'bg-primary font-bold text-white shadow-sm'
                          : 'border border-transparent text-on-surface-variant hover:border-line hover:bg-page',
                      )}
                    >
                      {item.toLocaleString('fr-FR')}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  aria-label={tx("Page suivante")}
                  disabled={currentPage === totalPages}
                  onClick={() => goToPage(currentPage + 1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-on-surface-variant transition-all hover:border-line hover:bg-page disabled:opacity-40"
                >
                  <MIcon name="chevron_right" />
                </button>
              </nav>

              {totalPages > 7 && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = Number(jumpPage);
                    if (Number.isFinite(n) && n >= 1) goToPage(n);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <label htmlFor="catalog-jump-page" className="text-xs text-ink-2">
                    {tx("Aller à")}
                  </label>
                  <input
                    id="catalog-jump-page"
                    type="number"
                    min={1}
                    max={totalPages}
                    value={jumpPage}
                    onChange={(e) => setJumpPage(e.target.value)}
                    placeholder={String(currentPage)}
                    aria-label={tx("Aller à la page")}
                    className="h-8 w-16 rounded-lg border border-line bg-page px-2 text-center text-xs text-on-surface outline-none focus:border-primary"
                  />
                  <button
                    type="submit"
                    className="h-8 rounded-lg border border-line bg-page px-2.5 text-xs font-semibold text-primary transition-colors hover:bg-primary-lighter"
                  >
                    OK
                  </button>
                </form>
              )}
            </div>
          )}
        </section>
      </main>

      <ClientBottomNav />
    </div>
  );
}
