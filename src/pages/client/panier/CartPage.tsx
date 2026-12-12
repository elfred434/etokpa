// Page panier et validation de commande (quantités, point de repère, frais de livraison, paiement FedaPay).
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import toast from 'react-hot-toast';
import ClientNavbar from '../../../components/layout/client/ClientNavbar';
import ClientBottomNav from '../../../components/layout/client/ClientBottomNav';
import CartProductRemovalNotice from '../../../components/client/CartProductRemovalNotice';
import MIcon from '../../../components/shared/MIcon';
import ImageWithFallback from '../../../components/shared/ImageWithFallback';
import { adminDialogs } from '../../../components/shared/AdminActionDialogs';
import { alertApiError, extractApiError } from '../../../utils/apiError';
import EmptyState from '../../../components/shared/EmptyState';
import { useAppDispatch, useAppSelector } from '../../../hooks/useStore';
import { clear, remove, setQuantity, selectCount } from '../../../store/slices/cart/cartSlice';
import { authApi, catalogApi, landmarksApi, negotiationApi, ordersApi, paymentsApi, readCreatedOrder } from '../../../services/api';
import { isAcceptedNegotiationValid } from '../../../utils/negotiationCounter';
import { useLanguage } from '../../../context/LanguageContext';
import { useGlobalRefreshTick } from '../../../hooks/useRefresh';
import { tr, tx } from '../../../i18n/tx';
import { saveConfirmation } from '../confirmation-commande/confirmationMemory';
import {
  attemptStillPending,
  beginCheckout,
  checkoutFingerprint,
  clearCheckoutIntent,
  loadCheckoutIntent,
  loadPayment,
  paymentIdempotencyKey,
  rememberPayment,
  sameAttempt,
  saveCheckoutIntent,
  type CartLine,
} from '../../../utils/idempotence';
import { safePaymentRedirectUrl } from '../../../utils/safeUrl';

const LIEU_KEY = 'tokpa_cart_lieu';

type LieuDraft = {
  zoneId: number | null;
  landmarkId: number | null;
  landmarkSel: string;
  landmarkNomSel: string | null;
  descriptionLieu: string;
};

// Récupère et normalise les données pour readLieuDraft.
function readLieuDraft(): LieuDraft | null {
  try {
    const raw = localStorage.getItem(LIEU_KEY) ?? sessionStorage.getItem(LIEU_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<LieuDraft>;
    const zoneId = Number(data.zoneId);
    const landmarkId = Number(data.landmarkId);
    return {
      zoneId: Number.isFinite(zoneId) && zoneId > 0 ? zoneId : null,
      landmarkId: Number.isFinite(landmarkId) && landmarkId > 0 ? landmarkId : null,
      landmarkSel: typeof data.landmarkSel === 'string' ? data.landmarkSel : '',
      landmarkNomSel: typeof data.landmarkNomSel === 'string' ? data.landmarkNomSel : null,
      descriptionLieu: typeof data.descriptionLieu === 'string' ? data.descriptionLieu : '',
    };
  } catch {
    return null;
  }
}

// Enregistre ou crée les données via saveLieuDraft.
function saveLieuDraft(draft: LieuDraft) {
  try {
    localStorage.setItem(LIEU_KEY, JSON.stringify(draft));
    sessionStorage.removeItem(LIEU_KEY);
  } catch {
  }
}

// Supprime ou nettoie les éléments via clearLieuDraft.
function clearLieuDraft() {
  try {
    localStorage.removeItem(LIEU_KEY);
    sessionStorage.removeItem(LIEU_KEY);
  } catch {
  }
}

interface ApiLandmark {
  id: number;
  nom: string;
  description?: string;
  latitude?: number;
  longitude?: number;
}

interface ApiZone {
  id: number;
  nom: string;
  km_prix: number;
  min_prix: number;
  points_repere?: ApiLandmark[];
}

interface MyLandmark {
  key: string;
  nom: string;
  description: string;
  rowId?: number;
  zoneId?: number;
}

// Helper asOrderRow : réalise le traitement métier associé.
function asOrderRow(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const nested = row.data;
  if (nested && typeof nested === 'object' && 'id' in (nested as object)) return nested as Record<string, unknown>;
  return 'id' in row ? row : null;
}

// Helper findRecentMatchingOrder : réalise le traitement métier associé.
async function findRecentMatchingOrder(lines: CartLine[], landmarkId: number, description: string) {
  const wanted = checkoutFingerprint(lines, landmarkId, description);
  const listRes = await ordersApi.getOrders(1);
  const raw = (listRes?.data ?? listRes ?? []) as unknown[];
  const rows = Array.isArray(raw) ? raw : [];
  for (const row of rows.slice(0, 3)) {
    const order = asOrderRow(row);
    const orderId = Number(order?.id ?? 0);
    if (!orderId) continue;
    const createdAt = order?.created_at ? Date.parse(String(order.created_at)) : 0;
    if (createdAt && Date.now() - createdAt > 2 * 60 * 1000) continue;
    if (order?.statut && order.statut !== 'en_attente') continue;
    const detail = asOrderRow(await ordersApi.getOrder(orderId)) ?? order;
    if (!detail) continue;
    const items = Array.isArray(detail.items) ? detail.items : [];
    const landmark = detail.landmark as { id?: number } | undefined;
    const got = checkoutFingerprint(
      items.map((item) => {
        const line = item as { product_id?: number; quantite?: number };
        return { product_id: Number(line.product_id), quantite: Number(line.quantite) };
      }),
      Number(landmark?.id ?? 0),
      String(detail.description_lieu ?? ''),
    );
    if (got !== wanted) continue;
    return { orderId, total: Number(detail.montant_total ?? 0) };
  }
  return null;
}

interface ConfirmationPayload {
  orderId: number;
  total: number;
  zoneNom: string;
  landmarkNom: string;
  nbItems: number;
  paymentId?: number;
  paymentRef?: string;
  paymentCurrency?: string;
}

// Composant de la page Cart : gère le chargement des données et le rendu.
export default function CartPage() {
  useLanguage();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const items = useAppSelector((s) => s.cart.items);
  const count = useAppSelector((s) => selectCount(s.cart.items));

  const lieuInitial = readLieuDraft();
  const [zones, setZones] = useState<ApiZone[]>([]);
  const [zonesLoading, setZonesLoading] = useState(true);
  const [zoneId, setZoneId] = useState<number | null>(lieuInitial?.zoneId ?? null);
  const [landmarkId, setLandmarkId] = useState<number | null>(lieuInitial?.landmarkId ?? null);
  const [landmarkSel, setLandmarkSel] = useState<string>(lieuInitial?.landmarkSel ?? '');
  const [landmarkNomSel, setLandmarkNomSel] = useState<string | null>(lieuInitial?.landmarkNomSel ?? null);
  const [myLandmarks, setMyLandmarks] = useState<MyLandmark[]>([]);
  const [descriptionLieu, setDescriptionLieu] = useState(lieuInitial?.descriptionLieu ?? '');
  const [landmarkError, setLandmarkError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [offres, setOffres] = useState<Map<number, number>>(new Map());
  const [proposalsLoaded, setProposalsLoaded] = useState(false);
  const payLock = useRef(false);
  const autoDescRef = useRef<string | null>(null);
  const refreshTick = useGlobalRefreshTick();

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    if (!localStorage.getItem('tokpa_token')) return;
    let alive = true;
    negotiationApi.getProposals()
      .then((res) => {
        const list = (res?.data ?? []) as Array<{
          product_id?: number;
          product?: { id?: number };
          prix_propose?: number;
          statut?: string;
          responded_at?: string | null;
          created_at?: string | null;
        }>;
        if (!alive || !Array.isArray(list)) return;
        const sorted = [...list]
          .filter((p) => isAcceptedNegotiationValid(p))
          .sort((a, b) => {
            const ta = Date.parse(a.responded_at ?? a.created_at ?? '') || 0;
            const tb = Date.parse(b.responded_at ?? b.created_at ?? '') || 0;
            return tb - ta;
          });
        const map = new Map<number, number>();
        for (const p of sorted) {
          const id = Number(p.product_id ?? p.product?.id);
          if (id && !map.has(id) && p.prix_propose != null) map.set(id, Number(p.prix_propose));
        }
        setOffres(map);
        setProposalsLoaded(true);
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [refreshTick]);

  // Helper itemPricing : réalise le traitement métier associé.
  const itemPricing = (item: (typeof items)[number]) => {
    const catalogue = item.product.negotiated?.oldPrice ?? item.product.prix;
    const negocie = offres.get(Number(item.product.id));
    if (negocie != null) {
      return {
        unitPrice: negocie,
        catalogue,
        isNegotiated: true,
        oldPrice: catalogue > negocie ? catalogue : undefined,
      };
    }
    if (proposalsLoaded) {
      return {
        unitPrice: catalogue,
        catalogue,
        isNegotiated: false,
        oldPrice: undefined,
      };
    }
    return {
      unitPrice: item.product.prix,
      catalogue,
      isNegotiated: !!item.product.negotiated,
      oldPrice: item.product.negotiated?.oldPrice,
    };
  };

  const subtotal = items.reduce((s, item) => s + itemPricing(item).unitPrice * item.quantite, 0);
  const savings = items.reduce((s, item) => {
    const { catalogue, unitPrice } = itemPricing(item);
    return s + Math.max(0, catalogue - unitPrice) * item.quantite;
  }, 0);

  const selectedZone = zones.find((z) => z.id === zoneId) ?? null;
  const rawZoneFee = selectedZone
    ? (selectedZone.km_prix ?? (selectedZone as { tarif_km?: number | string | null }).tarif_km)
    : null;
  const parsedZoneFee = rawZoneFee != null && String(rawZoneFee).trim() !== '' ? Number(rawZoneFee) : NaN;
  const zoneHasTariff = !selectedZone || (Number.isFinite(parsedZoneFee) && parsedZoneFee >= 0);
  const deliveryFee = Number.isFinite(parsedZoneFee) && parsedZoneFee >= 0 ? parsedZoneFee : 0;
  const grandTotal = Math.max(0, subtotal + deliveryFee);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    catalogApi
      .getZones()
      .then((res) => {
        const list: ApiZone[] = res?.data ?? (Array.isArray(res) ? res : []);
        setZones(list);
        if (list.length > 0) setZoneId((prev) => prev ?? list[0].id);
      })
      .catch((err) => {
        alertApiError(err, 'cart-zones');
      })
      .finally(() => setZonesLoading(false));
  }, [refreshTick]);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    let alive = true;
    (async () => {
      const list: MyLandmark[] = [];
      let successfulSources = 0;
      try {
        const res = await landmarksApi.getLandmarks();
        successfulSources += 1;
        const rows: Array<Record<string, unknown>> = Array.isArray(res) ? res : ((res?.data ?? []) as Array<Record<string, unknown>>);
        rows.forEach((r, i) => {
          const zoneObj = r.zone as { id?: unknown } | undefined;
          const rawZoneId = r.zone_id ?? zoneObj?.id;
          list.push({
            key: `row-${r.id ?? i}`,
            nom: String(r.nom ?? tx("Point de repère")),
            description: String(r.description ?? ''),
            rowId: Number(r.id),
            zoneId: rawZoneId != null ? Number(rawZoneId) : undefined,
          });
        });
      } catch {
      }
      try {
        const res = await authApi.getProfile();
        successfulSources += 1;
        const profil = ((res?.data ?? res) as { profil?: Record<string, unknown> })?.profil;
        const raw = profil?.point_repere;
        if (Array.isArray(raw)) {
          raw.forEach((item, i) => {
            if (typeof item === 'string') {
              if (!list.some((l) => l.nom === item)) list.push({ key: `mine-${i}`, nom: item, description: '' });
            } else if (item && typeof item === 'object') {
              const o = item as Record<string, unknown>;
              const nom = String(o.nom ?? tx("Point de repère"));
              const description = String(o.landmark ?? o.description ?? '');
              if (!list.some((l) => l.nom === nom)) list.push({ key: `mine-${i}`, nom, description });
            }
          });
        }
      } catch {
      }
      if (alive && successfulSources > 0) setMyLandmarks(list);
    })();
    return () => {
      alive = false;
    };
  }, [refreshTick]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    saveLieuDraft({ zoneId, landmarkId, landmarkSel, landmarkNomSel, descriptionLieu });
  }, [zoneId, landmarkId, landmarkSel, landmarkNomSel, descriptionLieu]);

  // Gère l’action utilisateur ZoneChange.
  const handleZoneChange = (id: number) => {
    setZoneId(id);
    setLandmarkId(null);
    setLandmarkSel('');
    setLandmarkNomSel(null);
    if (autoDescRef.current !== null && descriptionLieu === autoDescRef.current) {
      setDescriptionLieu('');
      autoDescRef.current = null;
    }
  };

  // Gère l’action utilisateur Paid.
  const handlePaid = async () => {
    if (payLock.current) return;
    if (!selectedZone) {
      toast.error(tx("Sélectionnez une zone de livraison."));
      return;
    }
    if (!landmarkId) {
      setLandmarkError(true);
      toast.error(tx("Sélectionnez un point de repère."));
      return;
    }

    const lines: CartLine[] = items.map((item) => ({
      product_id: Number(item.product.id),
      quantite: item.quantite,
    }));
    const fingerprint = checkoutFingerprint(lines, landmarkId, descriptionLieu);
    const landmarkNom: string =
      landmarkNomSel ??
      (selectedZone.points_repere ?? []).find((l) => l.id === landmarkId)?.nom ??
      selectedZone.nom;

    const finish = (orderId: number, orderTotal: number, paymentId?: number, paymentRef?: string, paymentCurrency = 'XOF', redirectUrl?: string) => {
      const payload: ConfirmationPayload = {
        orderId,
        total: orderTotal,
        zoneNom: selectedZone.nom,
        landmarkNom,
        nbItems: count,
        paymentId,
        paymentRef,
        paymentCurrency,
      };
      saveConfirmation(payload);
      dispatch(clear());
      clearCheckoutIntent();
      clearLieuDraft();
      const safeRedirect = redirectUrl ? safePaymentRedirectUrl(redirectUrl) : null;
      if (safeRedirect && /fedapay\.com/i.test(safeRedirect)) {
        toast.success(tx("Redirection vers FedaPay…"));
        window.location.assign(safeRedirect);
        return;
      }
      if (safeRedirect) {
        toast.success(tx("Paiement FedaPay initialisé (mode sandbox dev)."));
      } else {
        toast.success(tx("Commande enregistrée avec succès !"));
      }
      navigate({ to: '/confirmation', state: payload as unknown as Record<string, unknown> });
    };

    payLock.current = true;
    setLoading(true);
    let activeIntent: ReturnType<typeof beginCheckout> | null = null;
    try {
      const known = loadCheckoutIntent();
      if (sameAttempt(known, fingerprint) && known.orderId) {
        const savedPay = loadPayment(known.orderId);
        let redirectUrl = known.redirectUrl ?? savedPay?.redirectUrl;
        let paymentId = known.paymentId ?? savedPay?.paymentId;
        let paymentRef = known.paymentRef ?? savedPay?.paymentRef;
        let paymentCurrency = known.currency ?? savedPay?.currency ?? 'XOF';
        if (!redirectUrl) {
          const paymentRes = await paymentsApi.initPayment(
            { order_id: known.orderId },
            paymentIdempotencyKey(known.orderId),
          );
          const payment = paymentRes?.payment;
          paymentId = Number(payment?.id) || paymentId;
          paymentRef = payment?.fedapay_ref ?? paymentRef;
          paymentCurrency = paymentRes?.currency || paymentCurrency;
          redirectUrl = paymentRes?.redirect_url ?? undefined;
          rememberPayment({ orderId: known.orderId, paymentId, paymentRef, redirectUrl, currency: paymentCurrency });
        }
        toast.success(tx("On reprend la même commande, sans la recréer."));
        finish(known.orderId, Number(known.total ?? grandTotal), paymentId, paymentRef, paymentCurrency, redirectUrl);
        return;
      }
      if (known && attemptStillPending(known, fingerprint)) {
        const reused = await findRecentMatchingOrder(lines, landmarkId, descriptionLieu);
        if (!reused) {
          toast.error(tx("Cette commande est déjà en cours d'envoi. On ne la recrée pas."));
          return;
        }
        saveCheckoutIntent({ ...known, orderId: reused.orderId, total: reused.total, pending: false });
        toast.success(tx("On reprend la même commande, sans la recréer."));
        finish(reused.orderId, reused.total);
        return;
      }

      if (sameAttempt(known, fingerprint) && !known.orderId) {
        const reused = await findRecentMatchingOrder(lines, landmarkId, descriptionLieu);
        if (reused) {
          saveCheckoutIntent({ ...known, orderId: reused.orderId, total: reused.total, pending: false });
          toast.success(tx("On reprend la même commande, sans la recréer."));
          finish(reused.orderId, reused.total);
          return;
        }
      }

      const intent = beginCheckout(fingerprint);
      activeIntent = intent;
      const orderRes = await ordersApi.createOrder({
        items: lines,
        landmark_id: landmarkId,
        description_lieu: descriptionLieu.trim() || undefined,
        payment_method: 'fedapay',
      }, intent.idempotencyKey);

      const created = readCreatedOrder(orderRes);
      const orderId = created.id;
      const orderTotal = Number(created.montantTotal ?? grandTotal);
      if (!orderId) {
        toast.error(tx("La commande n'a pas renvoyé de numéro. Le paiement n'a pas été relancé."));
        return;
      }

      let paymentId: number | undefined;
      let paymentRef: string | undefined;
      let paymentCurrency = 'XOF';
      let redirectUrl: string | undefined;
      try {
        const paymentRes = created.payment ?? await paymentsApi.initPayment(
          { order_id: orderId },
          paymentIdempotencyKey(orderId),
        );
        const payment = paymentRes?.payment;
        paymentId = Number(payment?.id) || undefined;
        paymentRef = payment?.fedapay_ref ?? undefined;
        paymentCurrency = paymentRes?.currency || 'XOF';
        redirectUrl = paymentRes?.redirect_url ?? undefined;
        rememberPayment({
          orderId,
          paymentId,
          paymentRef,
          redirectUrl,
          currency: paymentCurrency,
        });
      } catch (payErr) {
        saveCheckoutIntent({
          ...intent,
          orderId,
          total: orderTotal,
          zoneNom: selectedZone.nom,
          landmarkNom,
          nbItems: count,
          pending: false,
          savedAt: Date.now(),
        });
        alertApiError(payErr, 'cart-payment');
        return;
      }

      saveCheckoutIntent({
        ...intent,
        orderId,
        total: orderTotal,
        zoneNom: selectedZone.nom,
        landmarkNom,
        nbItems: count,
        paymentId,
        paymentRef,
        redirectUrl,
        currency: paymentCurrency,
        pending: false,
        savedAt: Date.now(),
      });
      finish(orderId, orderTotal, paymentId, paymentRef, paymentCurrency, redirectUrl);
    } catch (err: unknown) {
      const status = extractApiError(err).status;
      if (status != null && status < 500 && !loadCheckoutIntent()?.orderId) {
        clearCheckoutIntent();
      } else if (status === null || status >= 500) {
        const reused = await findRecentMatchingOrder(lines, landmarkId, descriptionLieu).catch(() => null);
        if (reused) {
          const baseIntent = activeIntent ?? loadCheckoutIntent() ?? beginCheckout(fingerprint);
          saveCheckoutIntent({ ...baseIntent, orderId: reused.orderId, total: reused.total, pending: false });
          toast.error(tx("La commande a bien été enregistrée, mais le paiement n’a pas encore abouti. Cliquez à nouveau pour finaliser le paiement."));
          return;
        }
      }
      alertApiError(err, 'cart-order');
    } finally {
      payLock.current = false;
      setLoading(false);
    }
  };

  // Retourne le rendu JSX du composant.
  return (
    <div className="min-h-screen flex flex-col bg-bg-app font-body text-text-main">
      <ClientNavbar />

      <main className="mt-[52px] md:mt-[64px] flex-grow w-full max-w-[1200px] mx-auto px-md md:px-lg py-xl pb-24">
        <CartProductRemovalNotice />
        <div className="mb-xl w-full">
          <div className="relative flex items-start justify-between gap-1 px-1 py-2 sm:px-xl">
            <div className="absolute top-[22px] left-[12%] right-[12%] h-[3px] bg-border-default -z-10 rounded-full" />
            <div className="absolute top-[22px] left-[12%] w-[25%] h-[3px] bg-primary-container -z-10 rounded-full" />

            <div className="flex w-[23%] flex-col items-center gap-1 text-primary-container sm:gap-sm">
              <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-primary-container bg-bg-card font-bold text-primary-container transition-all duration-300 sm:h-9 sm:w-9 sm:text-h3">
                <MIcon name="check" style={{ fontSize: 18 }} />
              </div>
              <span className="text-center text-[11px] font-medium leading-tight text-primary-container sm:text-label">{tx("Panier")}</span>
            </div>

            <div className="flex w-[23%] flex-col items-center gap-1 text-primary-container sm:gap-sm">
              <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-primary-container bg-primary-container font-bold text-white shadow-md transition-all duration-300 sm:h-9 sm:w-9 sm:text-h3">
                2
              </div>
              <span className="text-center text-[11px] font-bold leading-tight text-primary-container sm:text-label">{tx("Livraison")}</span>
            </div>

            <div className="flex w-[23%] flex-col items-center gap-1 text-text-tertiary sm:gap-sm">
              <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-border-default bg-bg-app font-bold text-text-tertiary transition-all duration-300 sm:h-9 sm:w-9 sm:text-h3">
                3
              </div>
              <span className="text-center text-[11px] font-medium leading-tight text-text-tertiary sm:text-label">{tx("Paiement")}</span>
            </div>

            <div className="flex w-[23%] flex-col items-center gap-1 text-text-tertiary sm:gap-sm">
              <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-border-default bg-bg-app font-bold text-text-tertiary transition-all duration-300 sm:h-9 sm:w-9 sm:text-h3">
                4
              </div>
              <span className="text-center text-[11px] font-medium leading-tight text-text-tertiary sm:text-label">{tx("Confirmation")}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row gap-lg">
          <div className="lg:w-[60%] flex flex-col gap-lg">
            <div className="bg-bg-card rounded-lg p-lg shadow-sm border border-border-default/50">
              <div className="mb-lg flex flex-wrap items-center gap-sm border-b border-border-default pb-md">
                <MIcon name="shopping_cart" className="text-primary-container" />
                <h2 className="font-h2 text-h2 text-on-surface">Votre panier ({count} articles)</h2>
                {count > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      const confirme = await adminDialogs.confirm(
                        tr("Vider tout le panier ?", "Empty the whole cart?"),
                        {
                          title: tx("Vider le panier"),
                          confirmLabel: tx("Vider le panier"),
                          danger: true,
                        },
                      );
                      if (!confirme) return;
                      dispatch(clear());
                      clearCheckoutIntent();
                      toast.success(tr("Panier vidé", "Cart emptied"));
                    }}
                    className="ml-auto inline-flex items-center gap-1 rounded-lg px-3 py-2 text-label font-semibold text-error hover:bg-error-light cursor-pointer"
                  >
                    <MIcon name="delete" className="text-[18px]" />
                    {tx("Vider le panier")}
                  </button>
                )}
              </div>

              {items.length === 0 ? (
                <EmptyState
                  icon={<MIcon name="shopping_cart" className="text-4xl text-primary" />}
                  title={tx("Votre panier est vide")}
                  description={tx("Ajoutez des produits frais du marché pour commencer vos achats.")}
                  action={
                    <button
                      type="button"
                      className="px-lg py-3 bg-primary-container hover:bg-primary-hover text-white rounded-lg font-bold transition-all shadow-md cursor-pointer"
                      onClick={() => navigate({ to: '/catalogue' })}
                    >
                      {tx("Explorer le marché")}
                    </button>
                  }
                />
              ) : (
                <div className="flex flex-col gap-md">
                  {items.map((item) => {
                    const { unitPrice, isNegotiated, oldPrice } = itemPricing(item);

                    const isPackItem = item.product.categorie === 'pack';
                    const itemHref = isPackItem ? `/pack/${item.product.id}` : `/produit/${item.product.id}`;

                    return (
                      <div
                        key={item.product.id}
                        className="flex flex-wrap items-center gap-md border-b border-border-default py-md last:border-0 group sm:flex-nowrap"
                      >
                        <a
                          href={itemHref}
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                            e.preventDefault();
                            if (isPackItem) {
                              navigate({ to: '/pack/$packId', params: { packId: String(item.product.id) } });
                            } else {
                              navigate({ to: '/produit/$productId', params: { productId: String(item.product.id) } });
                            }
                          }}
                          className="flex min-w-0 flex-1 items-center gap-md rounded-lg transition-opacity hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                        >
                          <div className="w-20 h-20 rounded-lg flex-shrink-0 bg-gradient-to-br from-orange-100 to-orange-200 flex items-center justify-center relative overflow-hidden">
                            <ImageWithFallback
                              src={item.product.image}
                              alt={item.product.nom}
                              className="w-full h-full rounded-lg object-cover"
                              fallback={<MIcon name="psychiatry" className="text-primary-container text-[32px]" />}
                            />
                          </div>

                          <div className="flex-grow min-w-0">
                            <div className="flex items-center gap-sm mb-xs flex-wrap">
                              <h3 className="font-h3 text-h3 text-on-surface truncate font-bold transition-colors group-hover:text-primary-container">
                                {item.product.nom}
                              </h3>
                              {isNegotiated && (
                                <span className="bg-[#F59E0B]/10 text-[#F59E0B] text-micro px-2 py-0.5 rounded-full border border-[#F59E0B]/20 font-bold uppercase tracking-wider">
                                  {tx("Offre acceptée (12 h)")}
                                </span>
                              )}
                            </div>
                            <p className="text-secondary text-text-secondary truncate">
                              {[item.product.origine, item.product.quantite].filter(Boolean).join(' · ')}
                            </p>

                            <div className="flex items-center gap-sm mt-xs">
                              <p className="font-price text-primary-container font-bold">
                                {unitPrice.toLocaleString('fr-FR')} FCFA
                              </p>
                              {oldPrice && (
                                <p className="text-secondary text-text-tertiary line-through">
                                  {oldPrice.toLocaleString('fr-FR')} FCFA
                                </p>
                              )}
                            </div>
                          </div>
                        </a>

                        <div className="ml-auto flex w-full flex-row items-center justify-end gap-md sm:w-auto sm:flex-col sm:items-end">
                          <div className="flex items-center bg-bg-app rounded-[6px] p-0.5 border border-border-default">
                            <button
                              type="button"
                              onClick={() =>
                                dispatch(setQuantity({ productId: item.product.id, quantity: Math.max(1, item.quantite - 1) }))
                              }
                              className="w-8 h-8 flex items-center justify-center text-primary-container hover:bg-primary-tint rounded-[4px] transition-colors cursor-pointer font-bold"
                            >
                              -
                            </button>
                            <span className="px-3 font-bold text-on-surface">{item.quantite}</span>
                            <button
                              type="button"
                              onClick={() =>
                                dispatch(setQuantity({ productId: item.product.id, quantity: item.quantite + 1 }))
                              }
                              className="w-8 h-8 flex items-center justify-center text-primary-container hover:bg-primary-tint rounded-[4px] transition-colors cursor-pointer font-bold"
                            >
                              +
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => dispatch(remove(item.product.id))}
                            className="text-error hover:bg-error-light p-2 rounded-full transition-colors opacity-80 sm:opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                            title={tx("Supprimer")}
                          >
                            <MIcon name="delete" className="text-[20px]" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-bg-card rounded-lg p-lg shadow-sm border border-border-default/50">
              <div className="flex items-center gap-sm mb-lg">
                <MIcon name="location_on" className="text-primary-container" />
                <h2 className="font-h2 text-h2 text-on-surface">{tx("Lieu de livraison")}</h2>
              </div>
              <div className="space-y-md">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                  <div>
                    <label className="block font-label text-secondary text-text-secondary mb-xs">
                      {tx("Zone de livraison")}
                    </label>
                    <div className="relative">
                      <MIcon name="map" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" />
                      <select
                        className="w-full pl-10 pr-10 py-3 bg-bg-card rounded-lg border-1.5 border-border-default appearance-none focus:border-primary-container focus:ring-1 focus:ring-primary-container outline-none transition-all text-body disabled:opacity-60"
                        value={zoneId ?? ''}
                        onChange={(e) => handleZoneChange(Number(e.target.value))}
                        disabled={zonesLoading}
                      >
                        {zonesLoading && <option value="">{tx("Chargement des zones…")}</option>}
                        {zones.map((z) => (
                          <option key={z.id} value={z.id}>
                            {z.nom}
                          </option>
                        ))}
                      </select>
                      <MIcon name="expand_more" className="absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none" />
                    </div>
                  </div>

                  <div>
                    <label className="block font-label text-secondary text-text-secondary mb-xs">
                      {tx("Point de repère")} <span className="text-error">*</span>
                    </label>
                    <div className="relative">
                      <MIcon name="edit_location" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" />
                      <select
                        className={`w-full pl-10 pr-10 py-3 bg-bg-card rounded-lg border-1.5 appearance-none focus:border-primary-container focus:ring-1 focus:ring-primary-container outline-none transition-all text-body disabled:opacity-60 ${
                          landmarkError ? 'border-error' : 'border-border-default'
                        }`}
                        value={landmarkSel}
                        onChange={(e) => {
                          const v = e.target.value;
                          setLandmarkSel(v);
                          if (!v) {
                            setLandmarkId(null);
                            setLandmarkNomSel(null);
                            return;
                          }
                          setLandmarkError(false);
                          const personal = myLandmarks.find((l) => l.key === v);
                          if (personal) {
                            setLandmarkNomSel(personal.nom);
                            if (personal.rowId) {
                              setLandmarkId(personal.rowId);
                              if (personal.zoneId) setZoneId(personal.zoneId);
                            } else {
                              setLandmarkId(selectedZone?.points_repere?.[0]?.id ?? null);
                            }
                            const nextAuto = personal.description ? `${personal.nom} — ${personal.description}` : personal.nom;
                            if (!descriptionLieu.trim() || descriptionLieu === autoDescRef.current) {
                              setDescriptionLieu(nextAuto);
                              autoDescRef.current = nextAuto;
                            }
                          } else {
                            const zid = Number(v.replace('zone-', ''));
                            setLandmarkId(Number.isFinite(zid) ? zid : null);
                            setLandmarkNomSel(
                              selectedZone?.points_repere?.find((l) => l.id === zid)?.nom ?? null,
                            );
                            if (autoDescRef.current !== null && descriptionLieu === autoDescRef.current) {
                              setDescriptionLieu('');
                              autoDescRef.current = null;
                            }
                          }
                        }}
                        disabled={
                          myLandmarks.length === 0 &&
                          (!selectedZone || (selectedZone.points_repere ?? []).length === 0)
                        }
                      >
                        <option value="">
                          {myLandmarks.length === 0 && (!selectedZone || (selectedZone.points_repere ?? []).length === 0)
                            ? tx("Aucun point de repère disponible")
                            : tx("Sélectionner un point de repère…")}
                        </option>
                        {myLandmarks.length > 0 && (
                          <optgroup label={tx("Mes points de repère")}>
                            {myLandmarks.map((l) => (
                              <option key={l.key} value={l.key}>
                                {l.nom}
                                {!l.rowId ? ' (profil)' : ''}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {(selectedZone?.points_repere ?? []).length > 0 && (
                          <optgroup label={`Points de la zone ${selectedZone?.nom ?? ''}`}>
                            {(selectedZone?.points_repere ?? []).map((l) => (
                              <option key={l.id} value={`zone-${l.id}`}>
                                {l.nom}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      <MIcon name="expand_more" className="absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none" />
                    </div>
                    {landmarkError && (
                      <p className="mt-1 text-xs font-semibold text-error">
                        {tx("Le point de repère est requis pour la livraison.")}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block font-label text-secondary text-text-secondary mb-xs">
                    Description du lieu exact (optionnel)
                  </label>
                  <div className="relative">
                    <MIcon name="edit" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" />
                    <input
                      className="w-full pl-10 pr-4 py-3 bg-bg-card rounded-lg border-1.5 border-border-default focus:border-primary-container focus:ring-1 focus:ring-primary-container outline-none transition-all text-body"
                      type="text"
                      value={descriptionLieu}
                      onChange={(e) => setDescriptionLieu(e.target.value)}
                      placeholder={tx("Ex : face à la pharmacie, portail bleu…")}
                      maxLength={255}
                    />
                  </div>
                </div>

                <div className="bg-primary-tint p-lg rounded-lg border border-primary-light flex items-center justify-between gap-2">
                  <div>
                    <span className="text-body font-medium text-on-primary-container">
                      Frais de livraison {selectedZone ? `(zone ${selectedZone.nom})` : ''}
                    </span>
                    {selectedZone && !zoneHasTariff && (
                      <p className="text-micro text-text-secondary mt-0.5">
                        {tx("Tarif de la zone non défini (0 FCFA appliqué par défaut).")}
                      </p>
                    )}
                  </div>
                  <span className="font-price text-primary-container font-bold shrink-0">
                    {deliveryFee.toLocaleString('fr-FR')} FCFA
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:w-[40%]">
            <div className="bg-bg-card rounded-lg p-lg shadow-sm border border-border-default/50 sticky top-[72px]">
              <h2 className="font-h2 text-h2 text-on-surface mb-lg">{tx("Récapitulatif")}</h2>
              <div className="space-y-sm pb-lg border-b border-border-default">
                <div className="flex justify-between items-center">
                  <span className="text-body text-text-secondary">{tx("Sous-total")}</span>
                  <span className="text-body font-medium text-on-surface">
                    {subtotal.toLocaleString('fr-FR')} FCFA
                  </span>
                </div>
                {savings > 0 && (
                  <div className="flex justify-between items-center">
                    <span className="text-body text-text-secondary">{tx("Économie (négociations)")}</span>
                    <span className="text-body font-medium text-success">
                      -{savings.toLocaleString('fr-FR')} FCFA
                    </span>
                  </div>
                )}
                {items.some((item) => offres.has(Number(item.product.id))) && (
                  <p className="text-micro text-success-dark">
                    {tx("Prix négocié appliqué automatiquement (offre acceptée valable 12 h).")}
                  </p>
                )}
                <div className="flex justify-between items-center">
                  <span className="text-body text-text-secondary">{tx("Frais de livraison")}</span>
                  <span className="text-body font-medium text-on-surface">
                    {deliveryFee.toLocaleString('fr-FR')} FCFA
                  </span>
                </div>
              </div>

              <div className="py-lg flex justify-between items-center">
                <span className="font-h2 text-h2 text-on-surface">{tx("Total")}</span>
                <span className="font-price text-[22px] text-primary-container font-bold">
                  {grandTotal.toLocaleString('fr-FR')} FCFA
                </span>
              </div>

              <div className="flex flex-col gap-md">
                <button
                  type="button"
                  onClick={handlePaid}
                  disabled={items.length === 0 || loading}
                  className="w-full py-4 bg-primary-container hover:bg-primary-hover text-white rounded-lg font-h3 flex items-center justify-center gap-sm transition-all transform active:scale-95 shadow-md shadow-primary-container/20 cursor-pointer disabled:opacity-50"
                >
                  <MIcon name="credit_card" />
                  {loading ? 'Traitement de la commande...' : tx("Payer avec FedaPay")}
                </button>

                <div className="flex items-center justify-center gap-xs py-sm px-md bg-success-light text-success-dark rounded-full border border-success-light">
                  <MIcon name="verified_user" className="text-[18px]" />
                  <span className="text-micro font-bold">{tx("Paiement sécurisé FedaPay")}</span>
                </div>

                <button
                  type="button"
                  onClick={() => navigate({ to: '/catalogue' })}
                  className="w-full py-3 border-2 border-primary-container text-primary-container hover:bg-primary-tint rounded-lg font-label font-bold transition-colors cursor-pointer"
                >
                  {tx("Continuer les achats")}
                </button>
              </div>

              <div className="mt-lg p-md bg-bg-app rounded-lg">
                <div className="flex gap-sm">
                  <MIcon name="info" className="text-info shrink-0" />
                  <p className="text-secondary text-text-secondary">
                    {tx("Livraison par nos coursiers partenaires TOKPa Express — le livreur se présente au point de repère choisi.")}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <ClientBottomNav />
    </div>
  );
}
