// Gestion du catalogue produits admin (création, modification, suppression, image WebP).
import { useCallback, useRef, useState, useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { useDesignScript } from '../../utils/designRuntime';
import { adminApi } from '../../services/api';
import { useLiveRows } from '../../services/api/useLiveRows';
import { unwrap, listOf, fmtFcfa } from '../../services/api/unwrap';
import { absImageUrl } from '../../utils/imageUrl';
import { fichierEnWebp, ImageWebpError } from '../../utils/toWebp';
import { buildProductMutationPayload } from '../../utils/productPayload';
import { formatSimpleApiError, messageApi } from '../../utils/apiError';
import { fetchPagedChunks } from '../../utils/pagedFetch';
import DESIGN_SCRIPT from './_scripts/AdminCatalogPage';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import MIcon from '../../components/shared/MIcon';
import { TableBodySkeletonRows } from '../../components/shared/Skeleton';
import ImageWithFallback from '../../components/shared/ImageWithFallback';
import { adminDialogs } from '../../components/shared/AdminActionDialogs';
import TableRowActions from '../../components/shared/TableRowActions';
import { MobileFilterDrawer, MobileFilterTrigger } from '../../components/shared/MobileFilterDrawer';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { useGlobalRefreshTick } from '../../hooks/useRefresh';
import { silentRefreshActive } from '../../services/refresh/refreshBus';

// Styles CSS locaux injectés dans la page.
const DESIGN_CSS = `
        .material-symbols-outlined { font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24; vertical-align: middle; }
        .sidebar-item-active { @apply bg-secondary-container text-on-secondary-container rounded-lg font-bold; }
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: var(--color-border-default); border-radius: 10px; }
    `;

const PER_PAGE = 8;

const CAT_COLOR_BADGE: Record<string, string> = {
  primary: 'bg-primary-tint text-primary',
  tertiary: 'bg-gradient-to-br from-amber-100 to-amber-200 text-amber-text',
  'secondary-container': 'bg-secondary-container text-on-secondary-container',
  success: 'bg-success-light text-success-dark',
  'on-surface-variant': 'bg-surface-container-high text-on-surface-variant',
};

// Composant de la page AdminCatalog : gère le chargement des données et le rendu.
export default function AdminCatalogPage() {
  useLanguage();
  useDesignScript(DESIGN_SCRIPT);
  const refreshTick = useGlobalRefreshTick();
  const [streamedRows, setStreamedRows] = useState<any[] | null>(null);
  const [chunkProgress, setChunkProgress] = useState<{ loaded: number; total: number } | null>(null);
  const { rows: liveRows, err, loading, reload } = useLiveRows(async () => {
    const res = await fetchPagedChunks<any>((p) => adminApi.getProducts({ per_page: 100, page: p }), {
      batchSize: 4,
      maxPages: 100,
      onChunk: (rows, progress) => {
        if (!silentRefreshActive()) {
          setStreamedRows(rows);
          setChunkProgress(progress.done ? null : { loaded: progress.loaded, total: progress.total });
        }
      },
    });
    setStreamedRows(null);
    setChunkProgress(null);
    return { data: res.rows };
  });
  const produits = streamedRows ?? liveRows;
  const [cats, setCats] = useState<any[]>([]);
  const [tab, setTab] = useState<'produits' | 'categories'>('produits');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const [catF, setCatF] = useState('');
  const [dispoF, setDispoF] = useState('');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [page, setPage] = useState(1);
  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => setPage(1), [tab, q, catF, dispoF]);
  const [edition, setEdition] = useState<any | null>(null);
  const [detail, setDetail] = useState<{ kind: 'produit' | 'categorie'; item: any } | null>(null);
  const [refus, setRefus] = useState('');
  const [refusTitre, setRefusTitre] = useState('Suppression refusée');
  // Enregistre les écouteurs d’événements navigateur et les nettoie au démontage.
  useEffect(() => {
    if (!detail) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDetail(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detail]);
  const [form, setForm] = useState({ nom: '', description: '', prix: '', prix_minimum: '', categorie_id: '', disponible: true });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveInFlightRef = useRef(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageRemoved, setImageRemoved] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  // Helper revokeObjectUrl : réalise le traitement métier associé.
  const revokeObjectUrl = () => {
    if (objectUrlRef.current) { URL.revokeObjectURL(objectUrlRef.current); objectUrlRef.current = null; }
  };
  // Helper alerteImage : réalise le traitement métier associé.
  const alerteImage = (e: unknown) => {
    const code = e instanceof ImageWebpError ? e.code : 'webp';
    const msg = code === 'format'
      ? tx("Format non pris en charge : PNG, JPG ou WEBP uniquement.")
      : code === 'taille'
        ? tx("Image trop lourde : maximum 4 Mo.")
        : code === 'lourde' || code === 'lecture'
          ? tx("Image trop lourde pour être lue dans le navigateur.")
          : tx("Impossible de convertir cette image en WebP.");
    void adminDialogs.alert(msg, { title: tx("Image non valide") });
  };
  // Helper pickImage : réalise le traitement métier associé.
  const pickImage = async (f?: File | null) => {
    if (!f) return;
    setImageBusy(true);
    try {
      const webp = await fichierEnWebp(f);
      revokeObjectUrl();
      objectUrlRef.current = URL.createObjectURL(webp);
      setImageFile(webp);
      setImagePreview(objectUrlRef.current);
    } catch (e) {
      alerteImage(e);
    } finally {
      setImageBusy(false);
    }
  };
  // Supprime ou nettoie les éléments via clearImage.
  const clearImage = () => {
    const hadSelectedFile = Boolean(imageFile);
    const originalImage = absImageUrl(edition?.image_url ?? edition?.img_url);
    revokeObjectUrl();
    setImageFile(null);

    if (hadSelectedFile) {
      setImagePreview(imageRemoved ? null : originalImage);
      return;
    }
    if (edition?.id && originalImage) {
      setImageRemoved(true);
      setImagePreview(null);
      return;
    }
    setImagePreview(originalImage);
  };
  // Helper restoreImage : réalise le traitement métier associé.
  const restoreImage = () => {
    setImageRemoved(false);
    setImagePreview(absImageUrl(edition?.image_url ?? edition?.img_url));
  };
  const loadCats = useCallback(
    () => adminApi.getCategories().then((r: any) => setCats(listOf(unwrap(r)))).catch(() => undefined),
    [],
  );
  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    void loadCats();
  }, [loadCats, refreshTick]);
  // Helper ouvrir : réalise le traitement métier associé.
  const ouvrir = (pr: any) => {
    revokeObjectUrl();
    setEdition(pr ?? {});
    setImageFile(null);
    setImageRemoved(false);
    setImagePreview(absImageUrl(pr?.image_url ?? pr?.img_url));
    setForm({
      nom: pr?.nom ?? '',
      description: pr?.description ?? '',
      prix: String(pr?.prix ?? ''),
      prix_minimum: String(pr?.prix_minimum ?? ''),
      categorie_id: String(pr?.categorie?.id ?? ''),
      disponible: pr?.disponible !== false,
    });
  };
  // Helper fermer : réalise le traitement métier associé.
  const fermer = () => {
    if (saveInFlightRef.current) return;
    revokeObjectUrl();
    setImageFile(null);
    setImageRemoved(false);
    setImagePreview(null);
    setEdition(null);
  };
  // Helper enregistrer : réalise le traitement métier associé.
  const enregistrer = async () => {
    if (saveInFlightRef.current || imageBusy) return;

    const prixVal = Number(form.prix);
    const prixMinVal = Number(form.prix_minimum);
    if (!form.nom.trim()) {
      await adminDialogs.alert(tx("Veuillez saisir le nom du produit."), { title: tx("Information manquante"), danger: true });
      return;
    }
    if (!edition?.id && (!form.categorie_id || Number(form.categorie_id) <= 0)) {
      await adminDialogs.alert(tx("Veuillez choisir une catégorie pour ce produit."), { title: tx("Information manquante"), danger: true });
      return;
    }
    if (!Number.isFinite(prixVal) || prixVal < 0) {
      await adminDialogs.alert(tx("Le prix du produit doit être un nombre positif."), { title: tx("Prix invalide"), danger: true });
      return;
    }
    if (!Number.isFinite(prixMinVal) || prixMinVal < 0) {
      await adminDialogs.alert(tx("Le prix minimum ne peut pas être négatif."), { title: tx("Prix minimum invalide"), danger: true });
      return;
    }
    if (prixMinVal > prixVal) {
      await adminDialogs.alert(tx("Le prix minimum doit être inférieur ou égal au prix du produit."), { title: tx("Prix incohérent"), danger: true });
      return;
    }

    saveInFlightRef.current = true;
    setSaving(true);
    let saved = false;
    try {
      const champs = {
        nom: form.nom,
        description: form.description,
        prix: prixVal,
        prix_minimum: prixMinVal,
        categorie_id: Number(form.categorie_id),
        disponible: form.disponible,
      };
      const payload = buildProductMutationPayload(
        champs,
        imageFile,
        Boolean(edition?.id && imageRemoved),
      );
      if (edition?.id) await adminApi.updateProduct(edition.id, payload);
      else await adminApi.createProduct(payload);
      saved = true;
    } catch (e: any) {
      await adminDialogs.alert(formatSimpleApiError(e), { title: tx("Enregistrement impossible"), danger: true });
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
    }
    if (saved) {
      fermer();
      reload();
    }
  };
  // Met à jour les données ou l’état via modifierDepuisDetail.
  const modifierDepuisDetail = () => {
    if (!detail) return;
    const { kind, item } = detail;
    setDetail(null);
    if (kind === 'produit') ouvrir(item);
  };
  // Helper produitDe : réalise le traitement métier associé.
  const produitDe = (res: any) => {
    const body = res?.data ?? res;
    if (body && typeof body === 'object' && 'nom' in body) return body;
    if (body?.data && typeof body.data === 'object' && 'nom' in body.data) return body.data;
    return null;
  };
  // Helper ouvrirFicheProduit : réalise le traitement métier associé.
  const ouvrirFicheProduit = (pr: any) => {
    setDetail({ kind: 'produit', item: pr });
    void adminApi.getProduct(pr.id).then((res: any) => {
      const frais = produitDe(res);
      if (!frais?.id) return;
      setDetail((cur) => (
        cur?.kind === 'produit' && String(cur.item?.id) === String(pr.id)
          ? { kind: 'produit', item: { ...pr, ...frais, categorie: frais.categorie ?? pr.categorie } }
          : cur
      ));
    }).catch((e) => {
      setRefusTitre('Erreur API');
      setRefus(messageApi(e));
    });
  };
  // Helper supprimer : réalise le traitement métier associé.
  const supprimer = async (pr: any) => {
    const confirme = await adminDialogs.confirm(
      tr(`Supprimer le produit « ${pr.nom} » ? Cette action est irréversible.`, `Delete product “${pr.nom}”? This action cannot be undone.`),
      { title: tx("Confirmer la suppression"), confirmLabel: tx("Supprimer"), danger: true },
    );
    if (!confirme) return;
    try {
      await adminApi.deleteProduct(pr.id);
      setRefus('');
      setDetail((cur) => (cur?.kind === 'produit' && String(cur.item?.id) === String(pr.id) ? null : cur));
      reload();
    } catch (e: any) {
      setRefusTitre('Suppression refusée');
      const msg = messageApi(e);
      setRefus(msg);
      await adminDialogs.alert(msg, { title: tx("Suppression refusée"), danger: true });
    }
  };
  // Supprime ou nettoie les éléments via supprimerCat.
  const supprimerCat = async (c: any) => {
    const confirme = await adminDialogs.confirm(
      tr(`Supprimer la catégorie « ${c.nom} » ?`, `Delete category “${c.nom}”?`),
      { title: tx("Confirmer la suppression"), confirmLabel: tx("Supprimer"), danger: true },
    );
    if (!confirme) return;
    try {
      await adminApi.deleteCategory(c.id);
      loadCats();
      reload();
    } catch (e: any) {
      await adminDialogs.alert(formatSimpleApiError(e), { title: tx("Suppression refusée"), danger: true });
    }
  };
  const qMin = q.trim().toLowerCase();
  const isProductAvailable = (p: any) => p.disponible !== false && (p.stock == null || Number(p.stock) > 0);
  const produitsF = produits.filter((p: any) => {
    const hit = !qMin || String(p.nom ?? '').toLowerCase().includes(qMin) || String(p.id).includes(qMin);
    const cok = !catF || String(p.categorie?.id ?? p.categorie_id ?? '') === catF;
    const dispo = isProductAvailable(p);
    const dok = !dispoF || (dispoF === 'stock' ? dispo : !dispo);
    return hit && cok && dok;
  });
  const catsF = cats.filter((c: any) => !qMin || String(c.nom ?? '').toLowerCase().includes(qMin) || String(c.id).includes(qMin));
  const tabList: any[] = tab === 'produits' ? produitsF : catsF;
  const tabNoun = tab === 'produits' ? 'produits' : tx("catégories");
  const pages = Math.max(1, Math.ceil(tabList.length / PER_PAGE));
  const current = Math.min(page, pages);
  const slicePage = (l: any[]) => l.slice((current - 1) * PER_PAGE, current * PER_PAGE);
  const pageItems = slicePage(tabList);
  const allPageSelected = pageItems.length > 0 && pageItems.every((item: any) => selectedIds.includes(Number(item.id)));
  // Helper toggleSelectAll : réalise le traitement métier associé.
  const toggleSelectAll = () => {
    if (allPageSelected) {
      const pageSet = new Set(pageItems.map((i: any) => Number(i.id)));
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...pageItems.map((i: any) => Number(i.id))])]);
    }
  };
  // Helper toggleSelectOne : réalise le traitement métier associé.
  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Retourne le rendu JSX du composant.
  return (
    <AdminLayout currentPath="/admin/catalogue">
      {refus && (
        <div className="m-lg rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container" role="alert">
          <p className="font-bold">{tx(refusTitre)}</p>
          <p>{refus}</p>
        </div>
      )}
      {err && (
        <div className="m-lg rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container">
          <p className="font-bold">{tx("Erreur API")}</p>
          <p>{err}</p>
        </div>
      )}
      <div className="m-lg">
        <button type="button" className="btn btn-primary" onClick={() => ouvrir(null)}>
          + {tx("Nouveau produit")}
        </button>
      </div>
      <style>{DESIGN_CSS}</style>
  <header className="sticky top-0 z-40 flex min-h-16 flex-wrap items-center justify-between gap-2 border-b border-border-default bg-bg-card px-4 py-2 sm:px-lg"> <div className="flex items-center gap-3"> <span className="font-h2 text-h2 font-bold text-primary">{tx("Gestion du catalogue")}</span> {chunkProgress && (
    <span className="inline-flex items-center rounded-full bg-primary-lighter px-2.5 py-0.5 text-micro font-semibold text-primary">
      {tr(`Chargement ${chunkProgress.loaded.toLocaleString('fr-FR')}/${chunkProgress.total.toLocaleString('fr-FR')}…`, `Loading ${chunkProgress.loaded.toLocaleString('en-US')}/${chunkProgress.total.toLocaleString('en-US')}…`)}
    </span>
  )} </div> <div className="flex items-center gap-6"> <div className="relative hidden lg:block"> <MIcon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" /> <input className="pl-10 pr-4 py-2 bg-bg-secondary border border-border-default rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all w-64 max-w-full" placeholder={tx("Rechercher un produit...")} type="text" value={q} onChange={(e) => setQ(e.target.value)} /> </div> <div className="flex items-center gap-4 border-l border-border-default pl-6">  </div> </div> </header>  <div className="p-4 sm:p-lg space-y-lg min-w-0">  <div className="flex flex-col md:flex-row md:items-center justify-between gap-md"> <div className="flex flex-wrap gap-4 sm:gap-lg border-b border-border-default w-full md:w-auto"> {([['produits', tr(`Produits (${produitsF.length})`, `Products (${produitsF.length})`)], ['categories', tr(`Catégories (${catsF.length})`, `Categories (${catsF.length})`)]] as const).map(([k, label]) => (
                <button key={k} type="button" onClick={() => setTab(k)} className={`pb-3 px-2 font-h3 text-h3 transition-all ${tab === k ? 'text-primary border-b-2 border-primary' : 'text-text-tertiary hover:text-on-surface-variant'}`}>{label}</button>
              ))} </div> <button className="flex w-full sm:w-auto items-center justify-center gap-2 bg-primary-container hover:bg-primary-hover text-white px-md py-2.5 rounded-lg font-bold shadow-lg shadow-primary/10 transition-transform active:scale-95" type="button" onClick={() => ouvrir(null)}> <MIcon name="add" />
                    {tx("Nouveau produit")}
                </button> </div>
          <div className="flex items-center gap-2 md:hidden">
            <div className="relative min-w-0 flex-1">
              <MIcon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary text-sm" />
              <input className="w-full pl-9 pr-3 py-2 text-label bg-bg-card border border-border-default rounded-lg focus:ring-1 focus:ring-primary outline-none" placeholder={tx("Nom, SKU ou ID...")} type="text" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <MobileFilterTrigger
              onClick={() => setMobileFilterOpen(true)}
              activeCount={Number(Boolean(catF)) + Number(Boolean(dispoF))}
            />
          </div>
          <MobileFilterDrawer
            open={mobileFilterOpen}
            title={tx("Filtres du catalogue")}
            onClose={() => setMobileFilterOpen(false)}
            onReset={() => {
              setQ('');
              setCatF('');
              setDispoF('');
            }}
            applyLabel={`${tx("Voir")} (${tab === 'produits' ? produitsF.length : catsF.length})`}
          >
            <div>
              <label className="mb-1 block text-xs font-semibold text-text-secondary">{tx("Catégorie")}</label>
              <select className="w-full px-md py-2 text-label bg-bg-card border border-border-default rounded-lg focus:ring-1 focus:ring-primary outline-none" value={catF} onChange={(e) => setCatF(e.target.value)}>
                <option value="">{tx("Catégorie: Tout")}</option>
                {cats.map((c: any) => (
                  <option key={c.id} value={String(c.id)}>{c.nom}</option>
                ))}
              </select>
            </div>
            <div className="border-t border-border-default pt-4">
              <label className="mb-1 block text-xs font-semibold text-text-secondary">{tx("Disponibilité")}</label>
              <select className="w-full px-md py-2 text-label bg-bg-card border border-border-default rounded-lg focus:ring-1 focus:ring-primary outline-none" value={dispoF} onChange={(e) => setDispoF(e.target.value)}>
                <option value="">{tx("Disponibilité")}</option>
                <option value="stock">{tx("En stock")}</option>
                <option value="rupture">{tx("Rupture")}</option>
              </select>
            </div>
          </MobileFilterDrawer>
          <div className="hidden md:flex bg-bg-card p-md rounded-lg shadow-sm flex-wrap items-center gap-4 border border-border-default"> <div className="flex-1 min-w-[200px]"> <div className="relative"> <MIcon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary text-sm" /> <input className="w-full pl-9 pr-4 py-2 text-label bg-bg-card border border-border-default rounded-lg focus:ring-1 focus:ring-primary outline-none" placeholder={tx("Nom, SKU ou ID...")} type="text" value={q} onChange={(e) => setQ(e.target.value)} /> </div> </div> <select className="px-md py-2 text-label bg-bg-card border border-border-default rounded-lg focus:ring-1 focus:ring-primary outline-none min-w-[140px]" value={catF} onChange={(e) => setCatF(e.target.value)}> <option value="">{tx("Catégorie: Tout")}</option>
                {cats.map((c: any) => (
                  <option key={c.id} value={String(c.id)}>{c.nom}</option>
                ))}
              </select> <select className="px-md py-2 text-label bg-bg-card border border-border-default rounded-lg focus:ring-1 focus:ring-primary outline-none" value={dispoF} onChange={(e) => setDispoF(e.target.value)}> <option value="">{tx("Disponibilité")}</option> <option value="stock">{tx("En stock")}</option> <option value="rupture">{tx("Rupture")}</option> </select> <div className="flex border border-border-default rounded-lg overflow-hidden"> <button type="button" aria-label={tx("Vue liste")} aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')} className={`p-2 transition-colors ${viewMode === 'list' ? 'bg-bg-secondary text-primary' : 'hover:bg-bg-secondary text-text-tertiary'}`}><MIcon name="format_list_bulleted" /></button> <button type="button" aria-label={tx("Vue grille")} aria-pressed={viewMode === 'grid'} onClick={() => setViewMode('grid')} className={`p-2 transition-colors ${viewMode === 'grid' ? 'bg-bg-secondary text-primary' : 'hover:bg-bg-secondary text-text-tertiary'}`}><MIcon name="grid_view" /></button> </div> </div>
          {selectedIds.length > 0 && (
            <div className="flex items-center justify-between rounded-lg border border-primary-light bg-primary-tint px-4 py-2 text-label">
              <span className="font-semibold text-primary-dark">{tr(`${selectedIds.length} élément(s) sélectionné(s)`, `${selectedIds.length} item(s) selected`)}</span>
              <button type="button" onClick={() => setSelectedIds([])} className="font-semibold text-primary hover:underline">{tx("Tout désélectionner")}</button>
            </div>
          )}
          <div className="bg-bg-card rounded-lg shadow-sm border border-border-default overflow-hidden">
          {viewMode === 'grid' ? (
            <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
              {tab === 'produits' && slicePage(produitsF).map((pr: any) => (
                <div key={pr.id} tabIndex={0} onClick={() => ouvrirFicheProduit(pr)} onKeyDown={(e) => { if (e.key === 'Enter') ouvrirFicheProduit(pr); }} className="cursor-pointer rounded-xl border border-border-default bg-bg-app p-4 transition-all hover:border-primary-light hover:shadow-sm flex flex-col justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <ImageWithFallback
                      src={absImageUrl(pr.image_url ?? pr.img_url)}
                      alt=""
                      className="h-14 w-14 shrink-0 rounded-lg bg-bg-secondary object-cover"
                      fallback={<div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-orange-100 to-orange-200 text-primary"><MIcon name="inventory_2" className="text-[24px]" /></div>}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-body font-semibold text-on-surface">{pr.nom}</p>
                      <p className="truncate text-micro text-text-secondary">{pr.categorie?.nom ?? '—'}</p>
                      <p className="mt-1 font-price text-primary">{fmtFcfa(pr.prix)}</p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-border-default pt-2" onClick={(e) => e.stopPropagation()}>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${isProductAvailable(pr) ? 'bg-success-light text-success-dark' : 'bg-bg-secondary text-text-secondary'}`}>
                      {isProductAvailable(pr) ? tx("Disponible") : tx("Rupture")}
                    </span>
                    <div className="flex items-center gap-3 text-label">
                      <button type="button" className="font-semibold text-primary hover:underline" onClick={() => ouvrir(pr)}>{tx("Modifier")}</button>
                      <button type="button" className="font-semibold text-error hover:underline" onClick={() => void supprimer(pr)}>{tx("Supprimer")}</button>
                    </div>
                  </div>
                </div>
              ))}
              {tab === 'categories' && slicePage(catsF).map((c: any) => (
                <div key={c.id} tabIndex={0} onClick={() => setDetail({ kind: 'categorie', item: c })} onKeyDown={(e) => { if (e.key === 'Enter') setDetail({ kind: 'categorie', item: c }); }} className="cursor-pointer rounded-xl border border-border-default bg-bg-app p-4 transition-all hover:border-primary-light hover:shadow-sm flex flex-col justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className={`w-12 h-12 shrink-0 rounded-lg flex items-center justify-center ${CAT_COLOR_BADGE[String(c.couleur ?? '')] ?? 'bg-gradient-to-br from-amber-100 to-amber-200 text-amber-text'}`}><MIcon name={c.icone || 'category'} className="text-[22px]" /></div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-body font-semibold text-on-surface">{c.nom}</p>
                      <p className="line-clamp-2 text-micro text-text-secondary">{c.description ?? '—'}</p>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-3 border-t border-border-default pt-2 text-label" onClick={(e) => e.stopPropagation()}>
                    <Link to="/admin/categories" className="font-semibold text-primary hover:underline">{tx("Éditer")}</Link>
                    <button type="button" className="font-semibold text-error hover:underline" onClick={() => void supprimerCat(c)}>{tx("Supprimer")}</button>
                  </div>
                </div>
              ))}
              {!loading && ((tab === 'produits' && produitsF.length === 0) || (tab === 'categories' && catsF.length === 0)) && (
                <p className="col-span-full py-6 text-center text-text-secondary">{tx("Aucun résultat pour ces filtres.")}</p>
              )}
            </div>
          ) : (
          <div className="overflow-x-auto"> <table className="w-full text-left border-collapse" data-mobile-detail="native">
<thead>
<tr className="bg-bg-secondary border-b border-border-default">
<th className="py-md px-lg w-10"> <input className="rounded border-border-default text-primary focus:ring-primary" type="checkbox" checked={allPageSelected} onChange={toggleSelectAll} aria-label={tx("Tout sélectionner")} /> </th>
<th className="py-md px-md font-label text-label text-text-tertiary uppercase tracking-wider">{tx("Produit")}</th>
<th className="py-md px-md font-label text-label text-text-tertiary uppercase tracking-wider">{tx("Catégorie")}</th>
<th className="py-md px-md font-label text-label text-text-tertiary uppercase tracking-wider">{tx("Prix")}</th>
<th className="py-md px-md font-label text-label text-text-tertiary uppercase tracking-wider">{tx("Statut")}</th>
<th className="py-md px-md font-label text-label text-text-tertiary uppercase tracking-wider text-right">{tx("Actions")}</th>
</tr>
</thead>
<tbody>
                {loading && ((tab === 'produits' && produitsF.length === 0) || (tab === 'categories' && catsF.length === 0)) && (
                  <TableBodySkeletonRows rows={5} cols={6} withAvatar label={tx("Chargement du catalogue…")} />
                )}
                {tab === 'produits' && slicePage(produitsF).map((pr: any) => (
                  <tr key={pr.id} tabIndex={0} title={tx("Voir le détail")} className="cursor-pointer hover:bg-bg-secondary/50 transition-colors" onClick={() => ouvrirFicheProduit(pr)} onKeyDown={(e) => { if (e.key === 'Enter') ouvrirFicheProduit(pr); }}>
                    <td className="py-4 px-lg" onClick={(e) => e.stopPropagation()}><input className="rounded border-border-default text-primary focus:ring-primary" type="checkbox" checked={selectedIds.includes(Number(pr.id))} onChange={() => toggleSelectOne(Number(pr.id))} aria-label={tr(`Sélectionner ${pr.nom}`, `Select ${pr.nom}`)} /></td>
                    <td className="py-4 px-md"> <div className="flex items-center gap-3"> <ImageWithFallback
                      src={absImageUrl(pr.image_url ?? pr.img_url)}
                      alt=""
                      className="h-10 w-10 rounded-lg bg-bg-secondary object-cover"
                      fallback={<div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-orange-100 to-orange-200 text-primary"><MIcon name="inventory_2" className="text-[20px]" /></div>}
                    /> <span className="font-body font-semibold">{pr.nom}</span> </div> </td>
                    <td className="py-4 px-md text-text-secondary">{pr.categorie?.nom ?? '—'}</td>
                    <td className="py-4 px-md font-price text-primary">{fmtFcfa(pr.prix)}</td>
                    <td className="py-4 px-md"> <span className={`px-2 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 w-fit ${isProductAvailable(pr) ? 'bg-success-light text-success-dark' : 'bg-bg-secondary text-text-secondary'}`}> <span className={`w-1.5 h-1.5 rounded-full ${isProductAvailable(pr) ? 'bg-success' : 'bg-text-tertiary'}`}></span> {isProductAvailable(pr) ? tx("Disponible") : tx("Rupture")} </span> </td>
                    <td className="py-4 px-md text-right" onClick={(e) => e.stopPropagation()}> <TableRowActions> <button type="button" className="font-semibold text-primary hover:underline" onClick={() => ouvrir(pr)}>{tx("Modifier")}</button> <button type="button" className="font-semibold text-error hover:underline" onClick={() => void supprimer(pr)}>{tx("Supprimer")}</button> </TableRowActions> </td>
                  </tr>
                ))}
                {tab === 'categories' && slicePage(catsF).map((c: any) => (
                  <tr key={c.id} tabIndex={0} title={tx("Voir le détail")} className="cursor-pointer hover:bg-bg-secondary/50 transition-colors" onClick={() => setDetail({ kind: 'categorie', item: c })} onKeyDown={(e) => { if (e.key === 'Enter') setDetail({ kind: 'categorie', item: c }); }}>
                    <td className="py-4 px-lg" onClick={(e) => e.stopPropagation()}><input className="rounded border-border-default text-primary focus:ring-primary" type="checkbox" checked={selectedIds.includes(Number(c.id))} onChange={() => toggleSelectOne(Number(c.id))} aria-label={tr(`Sélectionner ${c.nom}`, `Select ${c.nom}`)} /></td>
                    <td className="py-4 px-md"> <div className="flex items-center gap-3"> <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${CAT_COLOR_BADGE[String(c.couleur ?? '')] ?? 'bg-gradient-to-br from-amber-100 to-amber-200 text-amber-text'}`}><MIcon name={c.icone || 'category'} className="text-[20px]" /></div> <span className="font-body font-semibold">{c.nom}</span> </div> </td>
                    <td className="py-4 px-md text-text-secondary">{c.description ?? '—'}</td>
                    <td className="py-4 px-md font-price text-primary">—</td>
                    <td className="py-4 px-md text-text-secondary">—</td>
                    <td className="py-4 px-md text-right" onClick={(e) => e.stopPropagation()}> <TableRowActions> <Link to="/admin/categories" className="font-semibold text-primary hover:underline">{tx("Éditer")}</Link> <button type="button" className="font-semibold text-error hover:underline" onClick={() => void supprimerCat(c)}>{tx("Supprimer")}</button> </TableRowActions> </td>
                  </tr>
                ))}
                {!loading && ((tab === 'produits' && produitsF.length === 0) || (tab === 'categories' && catsF.length === 0)) && (
                  <tr><td className="py-6 px-lg text-text-secondary" colSpan={6}>{tx("Aucun résultat pour ces filtres.")}</td></tr>
                )}
              </tbody>
</table>
</div>
          )}
<div className="py-md px-lg flex flex-wrap items-center justify-between gap-2 border-t border-border-default bg-bg-secondary/30"> <span className="text-label text-text-secondary">{tabList.length === 0 ? `Aucun résultat` : `Affichage de ${(current - 1) * PER_PAGE + 1} à ${Math.min(current * PER_PAGE, tabList.length)} sur ${tabList.length} ${tabNoun}`}</span> <div className="flex items-center gap-2"> <button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)} className="w-8 h-8 flex items-center justify-center rounded border border-border-default bg-bg-card text-text-tertiary hover:bg-bg-secondary disabled:opacity-40"><MIcon name="chevron_left" className="text-[18px]" /></button> {Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - current) <= 1).map((n) => (<button key={n} type="button" onClick={() => setPage(n)} className={n === current ? 'w-8 h-8 flex items-center justify-center rounded bg-primary-container text-white font-bold' : 'w-8 h-8 flex items-center justify-center rounded border border-border-default bg-bg-card hover:bg-bg-secondary'}>{n}</button>))} <button type="button" disabled={current >= pages} onClick={() => setPage(current + 1)} className="w-8 h-8 flex items-center justify-center rounded border border-border-default bg-bg-card text-text-tertiary hover:bg-bg-secondary disabled:opacity-40"><MIcon name="chevron_right" className="text-[18px]" /></button> </div> </div> </div> </div>
      {detail && (
        <CatalogueDetailModal
          detail={detail}
          cats={cats}
          onClose={() => setDetail(null)}
          onEdit={modifierDepuisDetail}
        />
      )}
      {edition && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={fermer}>
          <div className="flex max-h-[85vh] w-[min(92vw,600px)] shrink-0 flex-col rounded-2xl bg-bg-card shadow-2xl" onClick={(e: any) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-border-default p-4">
              <h3 className="text-h3 font-h3 font-bold">
                {edition.id ? tx("Modifier le produit") : tx("Nouveau produit")}
              </h3>
              <button type="button" disabled={saving} onClick={fermer}>{tx("Fermer")}</button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4 text-label">
              <>
              <div><p className="text-text-secondary">{tx("Nom")}</p><input value={form.nom} onChange={(e: any) => setForm({ ...form, nom: e.target.value })} className="w-full rounded-lg border border-border-default px-3 py-2" /></div>
              <div><p className="text-text-secondary">{tx("Description")}</p><textarea rows={2} value={form.description} onChange={(e: any) => setForm({ ...form, description: e.target.value })} className="w-full rounded-lg border border-border-default px-3 py-2" /></div>
              <div><p className="text-text-secondary">{tx("Prix (FCFA)")}</p><input value={form.prix} onChange={(e: any) => setForm({ ...form, prix: e.target.value })} className="w-full rounded-lg border border-border-default px-3 py-2" /></div>
              <div><p className="text-text-secondary">{tx("Prix minimum (FCFA) — obligatoire")}</p><input value={form.prix_minimum} onChange={(e: any) => setForm({ ...form, prix_minimum: e.target.value })} className="w-full rounded-lg border border-border-default px-3 py-2" /></div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.disponible}
                  onChange={(e: any) => setForm({ ...form, disponible: e.target.checked })}
                  className="h-4 w-4 rounded border-border-default accent-primary"
                />
                <span className="text-text-main font-medium">{tx("Disponible à la vente")}</span>
              </label>
              <div><p className="text-text-secondary">{tx("Catégorie — obligatoire")}</p>
                <select value={form.categorie_id} onChange={(e: any) => setForm({ ...form, categorie_id: e.target.value })} className="w-full rounded-lg border border-border-default bg-bg-card px-3 py-2">
                  <option value="">{tx("— Choisir —")}</option>
                  {cats.map((c: any) => <option key={c.id} value={String(c.id)}>{c.nom}</option>)}
                </select>
              </div>
              <div>
                <p className="text-text-secondary">{tx("Image du produit")}</p>
                <div
                  className={`mt-1 group rounded-lg border-2 border-dashed border-outline-variant/50 bg-bg-secondary p-4 text-center transition-colors hover:bg-bg-secondary/80 ${imageBusy ? 'cursor-wait opacity-70' : 'cursor-pointer'}`}
                  onClick={() => { if (!imageBusy) imageInputRef.current?.click(); }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); if (!imageBusy) void pickImage(e.dataTransfer.files?.[0]); }}
                >
                  {imagePreview ? (
                    <ImageWithFallback
                      src={imagePreview}
                      alt=""
                      className="mx-auto max-h-36 rounded-lg object-contain"
                      loading="eager"
                      fallback={<MIcon name="image" className="text-3xl text-primary" />}
                    />
                  ) : (
                    <MIcon name="cloud_upload" className="mb-2 text-3xl text-primary transition-transform group-hover:scale-110" />
                  )}
                  <p className="font-medium">{imageBusy ? tx("Conversion en WebP…") : imagePreview ? tx("Changer l'image") : tx("Cliquez pour choisir une image")}</p>
                  <p className="mt-1 text-xs text-text-tertiary">{tx("PNG ou JPG, converti en WebP avant l'envoi (max. 4 Mo)")}</p>
                  {imageFile && <p className="mt-1 text-xs font-semibold text-primary">{imageFile.name} · {Math.max(1, Math.round(imageFile.size / 1024))} Ko</p>}
                </div>
                {imageRemoved && !imageFile && (
                  <p className="mt-1 text-xs text-text-secondary" role="status">
                    {tx("L’image actuelle sera supprimée à l’enregistrement.")}
                  </p>
                )}
                {imagePreview && (
                  <button type="button" className="mt-1 text-xs text-text-secondary underline" onClick={clearImage}>
                    {imageFile ? tx("Retirer l'image choisie") : tx("Retirer l'image")}
                  </button>
                )}
                {imageRemoved && !imageFile && edition?.id && absImageUrl(edition?.image_url ?? edition?.img_url) && (
                  <button type="button" className="mt-1 ml-3 text-xs text-text-secondary underline" onClick={restoreImage}>
                    {tx("Restaurer l’image actuelle")}
                  </button>
                )}
                <input
                  ref={imageInputRef}
                  type="file"
                  className="hidden"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = ''; }}
                />
              </div>
              </>
            </div>
            <div className="flex justify-end gap-2 border-t border-border-default p-4">
              <button type="button" className="btn btn-ghost" disabled={saving} onClick={fermer}>{tx("Annuler")}</button>
              <button
                type="button"
                className="btn btn-primary relative"
                disabled={imageBusy || saving}
                aria-busy={saving}
                aria-label={saving ? tx("Enregistrement…") : undefined}
                onClick={enregistrer}
              >
                <span className={saving ? 'opacity-0' : undefined}>{tx("Enregistrer")}</span>
                {saving && (
                  <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}

// Composant React FicheLigne : prépare l’état et affiche son interface.
function FicheLigne({ label, value }: { label: string; value: any }) {
  // Retourne le rendu JSX du composant.
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-3 border-b border-border-default/70 py-2 text-label">
      <span className="text-text-secondary">{label}</span>
      <span className="whitespace-pre-wrap break-words font-medium text-text-main">{value === null || value === undefined || value === '' ? '—' : value}</span>
    </div>
  );
}

// Composant modale CatalogueDetailModal : gère l’ouverture, les actions et la fermeture.
function CatalogueDetailModal({
  detail,
  cats,
  onClose,
  onEdit,
}: {
  detail: { kind: 'produit' | 'categorie'; item: any };
  cats: any[];
  onClose: () => void;
  onEdit: () => void;
}) {
  const item = detail.item;
  const image = absImageUrl(item.image_url ?? item.img_url);
  const titre = detail.kind === 'categorie' ? tx("Détails de la catégorie") : tx("Détails du produit");
  const dispo = detail.kind === 'categorie' ? null : item.disponible !== false && (item.stock == null || Number(item.stock) > 0);
  const enfants: any[] = Array.isArray(item.children) ? item.children : [];
  const parent = item.parent?.nom
    ?? cats.find((c: any) => String(c.id) === String(item.parent_id))?.nom;

  // Retourne le rendu JSX du composant.
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="catalogue-detail-title"
        className="flex max-h-[85vh] w-[min(92vw,640px)] shrink-0 flex-col rounded-2xl bg-bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border-default p-4">
          <div className="min-w-0">
            <p className="text-label text-text-secondary">{titre}</p>
            <h3 id="catalogue-detail-title" className="truncate text-h3 font-h3 font-bold">{item.nom || '—'}</h3>
          </div>
          <button type="button" className="text-text-secondary hover:text-text-main" onClick={onClose}>{tx("Fermer")}</button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {image && (
            <ImageWithFallback
              src={image}
              alt=""
              className="mx-auto max-h-48 rounded-lg bg-bg-secondary object-contain"
              fallback={<MIcon name="image" className="mx-auto text-3xl text-primary" />}
            />
          )}
          <FicheLigne label={tx("Identifiant")} value={item.id} />
          <FicheLigne label={tx("Nom")} value={item.nom} />
          <FicheLigne label={tx("Description")} value={item.description || tx("Aucune description.")} />
          {detail.kind === 'produit' && (
            <>
              <FicheLigne label={tx("Catégorie")} value={item.categorie?.nom} />
              <FicheLigne label={tx("Prix")} value={fmtFcfa(item.prix)} />
              <FicheLigne label={tx("Prix minimum")} value={fmtFcfa(item.prix_minimum)} />
              <FicheLigne label={tx("Devise")} value={item.devise || 'XOF'} />
              {item.stock != null && <FicheLigne label={tx("Stock")} value={item.stock} />}
            </>
          )}
          {detail.kind === 'categorie' && (
            <>
              <FicheLigne label={tx("Slug")} value={item.slug} />
              <FicheLigne label={tx("Parent")} value={parent} />
              <FicheLigne label={tx("Icône")} value={item.icone} />
              <FicheLigne label={tx("Couleur")} value={item.couleur} />
              <FicheLigne
                label={tx("Sous-catégories")}
                value={enfants.length === 0 ? '—' : enfants.map((c) => c.nom).filter(Boolean).join(', ')}
              />
            </>
          )}
          {dispo !== null && (
            <FicheLigne label={tx("Statut")} value={dispo ? tx("Disponible") : tx("Rupture")} />
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-border-default p-4">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{tx("Fermer")}</button>
          {detail.kind === 'categorie' ? (
            <Link to="/admin/categories" className="btn btn-primary">{tx("Éditer")}</Link>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onEdit}>{tx("Modifier")}</button>
          )}
        </div>
      </div>
    </div>
  );
}
