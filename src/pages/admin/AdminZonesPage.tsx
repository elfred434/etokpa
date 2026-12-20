// Gestion des zones de livraison, polygones cartographiques et points de repère.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useDesignScript } from '../../utils/designRuntime';
import { adminApi } from '../../services/api';
import { useLiveRows } from '../../services/api/useLiveRows';
import { fmtFcfa } from '../../services/api/unwrap';
import { extractApiError, formatApiError, messageApi } from '../../utils/apiError';
import { fetchPagedChunks } from '../../utils/pagedFetch';
import { searchPlaces } from '../../services/api/geocode';
import type { GeoPlace } from '../../services/api/geocode';
import DESIGN_SCRIPT from './_scripts/AdminZonesPage';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import MIcon from '../../components/shared/MIcon';
import { adminDialogs } from '../../components/shared/AdminActionDialogs';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { BENIN_BOUNDS, BENIN_CENTER, boundsFromPoints, buildOrganicMapsUrl, DANTOKPA_COORDS } from '../../utils/beninMap';

// Styles CSS locaux injectés dans la page.
const DESIGN_CSS = `
        .material-symbols-outlined {
            font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24;
            display: inline-block;
            vertical-align: middle;
        }
        .sidebar-dark { background-color: var(--color-inverse-surface); }
        .map-container { background-color: var(--color-info-light); position: relative; overflow: hidden; border-radius: 14px; isolation: isolate; z-index: 0; }
        .map-container.jeu-carte { position: fixed; inset: 0; z-index: 1100; width: 100vw; height: 100dvh; border-radius: 0; }
        .jeu-carte .tokpa-map-quiet { display: none; }
        .jeu-carte::after { content: ''; position: absolute; inset: 0; z-index: 500; pointer-events: none; box-shadow: inset 0 0 90px rgba(28, 19, 13, 0.5); }
        .map-container .leaflet-container { background: var(--color-info-light); font: inherit; }
        .map-container .leaflet-tile-pane { filter: grayscale(0.65) contrast(0.95); }
        .map-container .leaflet-tooltip { border: 1px solid var(--color-border-default); border-radius: 8px; box-shadow: 0 1px 3px 0 rgb(0 0 0 / 0.1); font-size: 12px; }
        .card-shadow { border: 0.5px solid #E5E7EB; box-shadow: 0 1px 3px 0 rgb(0 0 0 / 0.1); }
        .chip { border: 1px solid #e0c0b1; transition: all 0.2s ease; }
        .chip:hover { transform: translateY(-1px); }
        .design-modal-scroll { scrollbar-width: thin; scrollbar-color: color-mix(in oklab, var(--color-warm-ink) 35%, transparent) transparent; }
        .design-modal-scroll::-webkit-scrollbar { width: 8px; }
        .design-modal-scroll::-webkit-scrollbar-thumb { background: color-mix(in oklab, var(--color-warm-ink) 35%, transparent); border-radius: 8px; }
        .design-modal-scroll::-webkit-scrollbar-track { background: transparent; }
    `;

const TILE_URLS = [
  'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
];

type Pt = { nom: string; lat: number; lng: number };

// Helper polyPoints : réalise le traitement métier associé.
const polyPoints = (pg: any): Array<{ lat: number; lng: number }> => {
  if (!pg) return [];
  let coords: any = pg;
  if (!Array.isArray(coords) && Array.isArray(coords?.coordinates)) coords = coords.coordinates;
  if (Array.isArray(coords?.[0]?.[0])) coords = coords[0];
  if (!Array.isArray(coords)) return [];
  const pts: Array<{ lat: number; lng: number }> = [];
  for (const pt of coords) {
    if (pt && typeof pt === 'object' && !Array.isArray(pt)) {
      const lat = Number((pt as any).latitude ?? (pt as any).lat ?? (pt as any)[0]);
      const lng = Number((pt as any).longitude ?? (pt as any).lng ?? (pt as any)[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) pts.push({ lat, lng });
    } else if (Array.isArray(pt) && pt.length >= 2) {
      const a = Number(pt[0]);
      const b = Number(pt[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      pts.push(a >= b ? { lat: a, lng: b } : { lat: b, lng: a });
    }
  }
  return pts;
};

// Helper hullPoly : réalise le traitement métier associé.
const hullPoly = (pts: Array<{ lat: number; lng: number }>): Array<[number, number]> | null => {
  if (pts.length < 3) return null;
  const sorted = pts.map((p) => ({ x: p.lng, y: p.lat })).sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: any, a: any, b: any) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: any[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: any[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  return hull.length >= 3 ? hull.map((p) => [Number(p.y.toFixed(6)), Number(p.x.toFixed(6))] as [number, number]) : null;
};

// Helper shapeName : réalise le traitement métier associé.
const shapeName = (n: number): string =>
  n < 3 ? 'pas encore de forme'
    : n === 3 ? 'triangle'
      : n === 4 ? 'quadrilatère'
        : n === 5 ? 'pentagone'
          : n === 6 ? 'hexagone'
            : n === 7 ? 'heptagone'
              : n === 8 ? 'octogone'
                : `polygone à ${n} côtés`;

const LM_INIT = { zone_id: '', nom: '', description: '', latitude: '', longitude: '' };
const ZONE_INIT = { nom: '', km_prix: '', description: '', manager: '' };

// Composant React PlaceSearch : prépare l’état et affiche son interface.
function PlaceSearch({ onPick, placeholder }: { onPick: (p: GeoPlace) => void; placeholder: string }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<GeoPlace[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serr, setSerr] = useState('');

  // Planifie le rafraîchissement ou minuteur périodique et le nettoie au démontage.
  useEffect(() => {
    const query = q.trim();
    if (query.length < 3) {
      setRes([]);
      setOpen(false);
      setSerr('');
      return;
    }
    setBusy(true);
    setOpen(true);
    const t = window.setTimeout(() => {
      searchPlaces(query)
        .then((rows) => {
          setRes(rows);
          setSerr('');
        })
        .catch((e: any) => {
          setRes([]);
          setSerr(String(e?.message ?? tx("Recherche indisponible (connexion ?)")));
        })
        .finally(() => setBusy(false));
    }, 350);
    return () => window.clearTimeout(t);
  }, [q]);

  // Retourne le rendu JSX du composant.
  return (
    <div className="relative">
      <input
        className="w-full h-11 px-md rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
        type="text"
        placeholder={placeholder}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {open && (
        <div className="absolute z-[50] top-full mt-1 w-full bg-bg-card border border-border-default rounded-lg shadow-lg max-h-[210px] overflow-y-auto design-modal-scroll">
          {busy && <p className="px-3 py-2 text-micro text-text-tertiary">{tx("Recherche du lieu…")}</p>}
          {!busy && serr && <p className="px-3 py-2 text-micro text-error">{serr}</p>}
          {!busy && !serr && res.length === 0 && <p className="px-3 py-2 text-micro text-text-secondary">{tx("Aucun lieu trouvé.")}</p>}
          {res.map((p, i) => (
            <button
              key={`${p.lat},${p.lng},${i}`}
              type="button"
              className="w-full text-left px-3 py-2 hover:bg-primary-tint transition-colors border-b border-border-default last:border-0"
              onClick={() => {
                onPick(p);
                setOpen(false);
                setQ('');
              }}
            >
              <p className="font-label text-label text-on-surface">{p.nom}</p>
              <p className="text-micro text-text-secondary line-clamp-1">{p.detail}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Composant de la page AdminZones : gère le chargement des données et le rendu.
export default function AdminZonesPage() {
  useLanguage();
  useDesignScript(DESIGN_SCRIPT);
  const { rows: zones, err, loading, reload } = useLiveRows(() => adminApi.getZones());
  const { rows: landmarks, reload: reloadLm } = useLiveRows(() => adminApi.getLandmarks());
  const { rows: managers } = useLiveRows(async () => {
    const res = await fetchPagedChunks((page) => adminApi.getUsers({ role: 'manager', page }), {
      batchSize: 4,
      maxPages: 50,
    });
    return { data: res.rows };
  });
  const { rows: livreurs } = useLiveRows(async () => {
    const res = await fetchPagedChunks((page) => adminApi.getUsers({ role: 'livreur', page }), {
      batchSize: 4,
      maxPages: 50,
    });
    return { data: res.rows };
  });
  const { sombre } = useTheme();
  const teinteRepere = sombre ? '#fdba74' : '#9d4300';
  const teinteRepereInactive = sombre ? '#1c1917' : '#ffffff';
  const [selId, setSelId] = useState<number | null>(null);
  const [refus, setRefus] = useState('');
  const [f, setF] = useState({ nom: '', km_prix: '', description: '', manager: '' });
  const [tileIdx, setTileIdx] = useState(0);
  const [modal, setModal] = useState<null | 'zone' | 'lm'>(null);
  const [choix, setChoix] = useState<any | null>(null);
  const [jeu, setJeu] = useState(false);
  const [lmForm, setLmForm] = useState(LM_INIT);
  const [lmEditId, setLmEditId] = useState<number | null>(null);
  const [zoneForm, setZoneForm] = useState(ZONE_INIT);
  const [zonePts, setZonePts] = useState<Pt[]>([]);

  const sel: any = zones.find((z: any) => z.id === selId) ?? null;
  const lmSel: any[] = sel ? landmarks.filter((l: any) => String(l.zone_id) === String(sel.id)) : [];
  const countRole = (rows: any[], id: any) =>
    rows.filter((u: any) => String(u.zone?.id ?? u.zone_id ?? u.profil?.zone?.id ?? '') === String(id)).length;

  // Helper selectZone : réalise le traitement métier associé.
  const selectZone = (z: any) => {
    setRefus('');
    setSelId(z.id);
    setF({
      nom: String(z.nom ?? ''),
      km_prix: String(z.km_prix ?? z.tarif_km ?? ''),
      description: String(z.description ?? ''),
      manager: String(z.manager_id ?? z.manager?.id ?? ''),
    });
  };
  // Helper ouvrirChoix : réalise le traitement métier associé.
  const ouvrirChoix = (z: any) => {
    selectZone(z);
    setJeu(false);
    setChoix(z);
  };
  // Helper voirCarte : réalise le traitement métier associé.
  const voirCarte = (z: any) => {
    selectZone(z);
    setChoix(null);
    setJeu(true);
  };
  // Enregistre ou crée les données via ajouterRepere.
  const ajouterRepere = (z: any) => {
    selectZone(z);
    setChoix(null);
    setJeu(true);
    setLmEditId(null);
    setLmForm({ ...LM_INIT, zone_id: String(z.id) });
    setModal('lm');
  };
  // Helper resetForm : réalise le traitement métier associé.
  const resetForm = () => {
    if (sel) selectZone(sel);
  };
  // Enregistre ou crée les données via saveZone.
  const saveZone = async () => {
    if (!sel) return;
    const payload = {
      nom: f.nom.trim(),
      km_prix: Number(f.km_prix),
      description: f.description,
      manager_id: f.manager ? Number(f.manager) : null,
    };
    if (!payload.nom) {
      void adminDialogs.alert(tx("Le nom de la zone est obligatoire."), { title: tx("Vérifiez les champs") });
      return;
    }
    if (!Number.isFinite(payload.km_prix)) {
      void adminDialogs.alert(tx("Les frais de livraison (nombre en FCFA) sont obligatoires."), { title: tx("Vérifiez les champs") });
      return;
    }
    try {
      await adminApi.updateZone(sel.id, payload);
      reload();
      reloadLm();
    } catch (e) {
      void adminDialogs.alert(formatApiError(extractApiError(e)), { title: tx("Erreur API"), danger: true });
    }
  };
  // Supprime ou nettoie les éléments via delZone.
  const delZone = async () => {
    if (!sel) return;
    const confirme = await adminDialogs.confirm(
      tr(`Supprimer la zone « ${sel.nom} » ?`, `Delete zone “${sel.nom}”?`),
      { title: tx("Confirmer la suppression"), confirmLabel: tx("Supprimer"), danger: true },
    );
    if (!confirme) return;
    try {
      await adminApi.deleteZone(sel.id);
      setRefus('');
      setSelId(null);
      reload();
      reloadLm();
    } catch (e) {
      const msg = messageApi(e);
      setRefus(msg);
      void adminDialogs.alert(msg, { title: tx("Suppression refusée"), danger: true });
    }
  };

  // Enregistre ou crée les données via saveZoneShape.
  const saveZoneShape = async (zoneId: number, pts: Array<{ lat: number; lng: number }>) => {
    const hull = hullPoly(pts);
    try {
      await adminApi.updateZone(zoneId, { polygone_geo: hull });
    } catch (e) {
      void adminDialogs.alert(formatApiError(extractApiError(e)), { title: tx("Erreur API"), danger: true });
    }
  };
  // Helper geoPtsOf : réalise le traitement métier associé.
  const geoPtsOf = (zoneId: number, list: any[] = landmarks) =>
    list
      .filter((l: any) => String(l.zone_id) === String(zoneId))
      .map((l: any) => ({ lat: Number(l.latitude), lng: Number(l.longitude) }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  // Helper openZoneModal : réalise le traitement métier associé.
  const openZoneModal = () => {
    setZoneForm(ZONE_INIT);
    setZonePts([]);
    setModal('zone');
  };
  // Enregistre ou crée les données via addZonePoint.
  const addZonePoint = (nom: string, lat: number, lng: number) => {
    setZonePts((prev) => [...prev, { nom: nom || `Point ${prev.length + 1}`, lat, lng }]);
    setZoneForm((prev) => ({ ...prev, nom: prev.nom || nom }));
  };
  // Enregistre ou crée les données via saveZoneModal.
  const saveZoneModal = async () => {
    const z = zoneForm;
    if (!z.nom.trim()) {
      void adminDialogs.alert(tx("Le nom de la zone est obligatoire."), { title: tx("Vérifiez les champs") });
      return;
    }
    if (!Number.isFinite(Number(z.km_prix))) {
      void adminDialogs.alert(tx("Les frais de livraison (nombre en FCFA) sont obligatoires."), { title: tx("Vérifiez les champs") });
      return;
    }
    if (zonePts.length < 3) {
      void adminDialogs.alert(tx("Une zone = la délimitation de ses points de repère : ajoutez au moins 3 points à la limite (3 = triangle, 6 = hexagone)."), { title: tx("Vérifiez les champs") });
      return;
    }
    const hull = hullPoly(zonePts);
    if (!hull) {
      void adminDialogs.alert(tx("Les points sont alignés : impossible de former une surface."), { title: tx("Vérifiez les points") });
      return;
    }
    try {
      const res: any = await adminApi.createZone({
        nom: z.nom.trim(),
        km_prix: Number(z.km_prix),
        min_prix: 0,
        open_zone: true,
        description: z.description,
        manager_id: z.manager ? Number(z.manager) : null,
        polygone_geo: hull,
      });
      const zoneId = Number(res?.data?.id ?? res?.id);
      for (const p of zonePts) {
        await adminApi.createLandmark({ zone_id: zoneId, nom: p.nom, latitude: p.lat, longitude: p.lng });
      }
      setModal(null);
      reload();
      reloadLm();
      if (Number.isFinite(zoneId)) setSelId(zoneId);
    } catch (e) {
      void adminDialogs.alert(formatApiError(extractApiError(e)), { title: tx("Erreur API"), danger: true });
    }
  };

  // Helper pickPlaceLm : réalise le traitement métier associé.
  const pickPlaceLm = (p: GeoPlace) => {
    setLmForm((prev) => ({ ...prev, nom: prev.nom || p.nom, latitude: String(p.lat), longitude: String(p.lng) }));
    const map = mapRef.current;
    map?.flyTo([p.lat, p.lng], 15, { animate: true });
    if (map) {
      if (tempRef.current) map.removeLayer(tempRef.current);
      tempRef.current = L.circleMarker([p.lat, p.lng], { radius: 8, color: '#9d4300', weight: 2, fillColor: '#f97316', fillOpacity: 0.5 }).addTo(map);
    }
  };

  // Helper openLmModal : réalise le traitement métier associé.
  const openLmModal = () => {
    if (!zones.length) {
      void adminDialogs.alert(tx("Créez d'abord une zone (avec ses points à la limite)."), { title: tx("Zone requise") });
      return;
    }
    setLmEditId(null);
    setLmForm({ ...LM_INIT, zone_id: String(sel?.id ?? zones[0].id) });
    setModal('lm');
  };
  // Helper openLmEdit : réalise le traitement métier associé.
  const openLmEdit = (lm: any) => {
    setLmEditId(Number(lm.id));
    setLmForm({
      zone_id: String(lm.zone_id ?? ''),
      nom: String(lm.nom ?? ''),
      description: String(lm.description ?? ''),
      latitude: lm.latitude != null && lm.latitude !== '' ? String(lm.latitude) : '',
      longitude: lm.longitude != null && lm.longitude !== '' ? String(lm.longitude) : '',
    });
    setModal('lm');
  };
  // Enregistre ou crée les données via saveLm.
  const saveLm = async () => {
    const zoneId = Number(lmForm.zone_id);
    if (!zoneId) {
      void adminDialogs.alert(tx("Choisissez la zone du repère."), { title: tx("Vérifiez les champs") });
      return;
    }
    if (!lmForm.nom.trim()) {
      void adminDialogs.alert(tx("Le nom du repère est obligatoire."), { title: tx("Vérifiez les champs") });
      return;
    }
    const lat = Number(lmForm.latitude);
    const lng = Number(lmForm.longitude);
    const hasGeo = lmForm.latitude.trim() !== '' && lmForm.longitude.trim() !== '' && Number.isFinite(lat) && Number.isFinite(lng);
    const payload = {
      zone_id: zoneId,
      nom: lmForm.nom.trim(),
      description: lmForm.description || null,
      latitude: hasGeo ? lat : null,
      longitude: hasGeo ? lng : null,
    };
    try {
      if (lmEditId !== null) {
        const old: any = landmarks.find((l: any) => Number(l.id) === lmEditId);
        await adminApi.updateLandmark(lmEditId, payload);
        const oldZoneId = Number(old?.zone_id);
        const moved =
          !old ||
          oldZoneId !== zoneId ||
          String(old.latitude ?? '') !== String(payload.latitude ?? '') ||
          String(old.longitude ?? '') !== String(payload.longitude ?? '');
        if (moved) {
          const updated = landmarks.map((l: any) => (Number(l.id) === lmEditId ? { ...l, ...payload } : l));
          await saveZoneShape(zoneId, geoPtsOf(zoneId, updated));
          if (oldZoneId && oldZoneId !== zoneId) await saveZoneShape(oldZoneId, geoPtsOf(oldZoneId, updated));
        }
      } else {
        await adminApi.createLandmark(payload);
        if (hasGeo) await saveZoneShape(zoneId, [...geoPtsOf(zoneId), { lat, lng }]);
      }
      setModal(null);
      setLmEditId(null);
      reloadLm();
      reload();
    } catch (e) {
      void adminDialogs.alert(formatApiError(extractApiError(e)), { title: tx("Erreur API"), danger: true });
    }
  };
  // Supprime ou nettoie les éléments via delLm.
  const delLm = async (lm: any) => {
    const confirme = await adminDialogs.confirm(
      tr(`Supprimer le point de repère « ${lm.nom} » ?`, `Delete landmark “${lm.nom}”?`),
      { title: tx("Confirmer la suppression"), confirmLabel: tx("Supprimer"), danger: true },
    );
    if (!confirme) return;
    try {
      await adminApi.deleteLandmark(lm.id);
      const rest = landmarks.filter((l: any) => l.id !== lm.id);
      await saveZoneShape(Number(lm.zone_id), geoPtsOf(Number(lm.zone_id), rest));
      reloadLm();
      reload();
    } catch (e) {
      const msg = messageApi(e);
      setRefus(msg);
      void adminDialogs.alert(msg, { title: tx("Suppression refusée"), danger: true });
    }
  };

  const selHasGeo = useMemo(() => {
    if (!sel) return true;
    const poly = polyPoints(sel.polygone_geo).length >= 3;
    const lmGeo = landmarks.some(
      (l: any) => String(l.zone_id) === String(sel.id) && Number.isFinite(Number(l.latitude)) && Number.isFinite(Number(l.longitude)),
    );
    return poly || lmGeo;
  }, [sel, landmarks]);

  const hullZonePts = useMemo(() => hullPoly(zonePts), [zonePts]);

  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const vecRef = useRef<L.LayerGroup | null>(null);
  const tempRef = useRef<L.Layer | null>(null);

  // Helper showTemp : réalise le traitement métier associé.
  const showTemp = (layer: L.Layer, map: L.Map) => {
    if (tempRef.current) map.removeLayer(tempRef.current);
    tempRef.current = layer.addTo(map);
  };
  // Supprime ou nettoie les éléments via clearTemp.
  const clearTemp = (map: L.Map) => {
    if (tempRef.current) {
      map.removeLayer(tempRef.current);
      tempRef.current = null;
    }
  };

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current, {
      zoomControl: false,
      attributionControl: false,
      zoomAnimation: false,
      minZoom: 11,
      maxZoom: 17,
      maxBounds: boundsFromPoints([DANTOKPA_COORDS], 0.06),
      maxBoundsViscosity: 0.85,
    });
    map.setView(DANTOKPA_COORDS, 13);
    L.control.attribution({ position: 'bottomleft', prefix: false }).addAttribution('© OpenStreetMap contributors').addTo(map);
    tileRef.current = L.tileLayer(TILE_URLS[tileIdx], {
      maxZoom: 17,
      keepBuffer: 1,
      updateWhenIdle: true,
      updateWhenZooming: false,
    }).addTo(map);
    vecRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      try {
        map.stop();
        map.off();
        map.remove();
      } catch {
        /* ignore unmount race */
      }
      mapRef.current = null;
      tileRef.current = null;
      vecRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Planifie le rafraîchissement ou minuteur périodique et le nettoie au démontage.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const timer = window.setTimeout(() => {
      if (!mapRef.current || !map.getContainer()?.isConnected) return;
      map.invalidateSize();
      if (!jeu || selId == null) return;
      const zone = zones.find((item: any) => item.id === selId);
      const pts: L.LatLngExpression[] = [];
      if (zone) pts.push(...polyPoints(zone.polygone_geo).map((p) => [p.lat, p.lng] as L.LatLngExpression));
      for (const lm of landmarks) {
        if (String(lm.zone_id) !== String(selId)) continue;
        const lat = Number(lm.latitude);
        const lng = Number(lm.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) pts.push([lat, lng]);
      }
      if (pts.length >= 2) map.fitBounds(L.latLngBounds(pts), { padding: [80, 80], maxZoom: 16, animate: false });
      else if (pts.length === 1) map.setView(pts[0], 15, { animate: false });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [jeu, selId, zones, landmarks]);

  // Enregistre les écouteurs d’événements navigateur et les nettoie au démontage.
  useEffect(() => {
    if (!jeu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modal) setJeu(false);
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [jeu, modal]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    const t = tileRef.current;
    const map = mapRef.current;
    if (!t || !map) return;
    map.removeLayer(t);
    tileRef.current = L.tileLayer(TILE_URLS[tileIdx], {
      maxZoom: 17,
      keepBuffer: 1,
      updateWhenIdle: true,
      updateWhenZooming: false,
    }).addTo(map);
  }, [tileIdx]);

  // Enregistre les écouteurs d’événements navigateur et les nettoie au démontage.
  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModal(null);
    };
    window.addEventListener('keydown', onKey);
    const map = mapRef.current;
    const onClick = (e: L.LeafletMouseEvent) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      if (modal === 'zone') {
        setZonePts((prev) => [...prev, { nom: `Point ${prev.length + 1}`, lat, lng }]);
      } else {
        setLmForm((prev) => ({ ...prev, latitude: String(lat), longitude: String(lng) }));
        if (map) {
          if (tempRef.current) map.removeLayer(tempRef.current);
          tempRef.current = L.circleMarker([lat, lng], { radius: 8, color: '#9d4300', weight: 2, fillColor: '#f97316', fillOpacity: 0.5 }).addTo(map);
        }
      }
    };
    map?.on('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      map?.off('click', onClick);
      if (map) clearTemp(map);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || modal !== 'zone' || zonePts.length === 0) return;
    const g = L.layerGroup();
    for (const p of zonePts) {
      L.circleMarker([p.lat, p.lng], { radius: 6, color: '#9d4300', weight: 2, fillColor: '#f97316', fillOpacity: 0.6 }).addTo(g);
    }
    if (hullZonePts) {
      L.polygon(hullZonePts, { color: '#9d4300', weight: 2, fillColor: '#f97316', fillOpacity: 0.15, dashArray: '6' }).addTo(g);
    }
    showTemp(g, map);
    if (zonePts.length === 1) map.setView([zonePts[0].lat, zonePts[0].lng], 14, { animate: true });
    else if (hullZonePts) map.fitBounds(L.latLngBounds(hullZonePts), { padding: [60, 60], maxZoom: 16, animate: true });
  }, [zonePts, modal, hullZonePts]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    const map = mapRef.current;
    const grp = vecRef.current;
    if (!map || !grp) return;
    grp.clearLayers();
    const cadrage: L.LatLngExpression[] = [];
    const zonesToDraw: any[] = selId != null ? zones.filter((z: any) => z.id === selId) : zones;
    const lmsToDraw: any[] = selId != null ? landmarks.filter((l: any) => String(l.zone_id) === String(selId)) : landmarks;
    for (const z of zonesToDraw) {
      const active = z.id === selId;
      const pts = polyPoints(z.polygone_geo).map((p) => [p.lat, p.lng] as L.LatLngExpression);
      if (pts.length >= 3) {
        L.polygon(pts, { color: '#F97316', weight: active ? 3 : 1, fillOpacity: active ? 0.35 : 0.12 })
          .addTo(grp)
          .bindTooltip(String(z.nom), { sticky: true });
        if (active) cadrage.push(...pts);
      }
    }
    for (const lm of lmsToDraw) {
      const lat = Number(lm.latitude);
      const lng = Number(lm.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const active = String(lm.zone_id) === String(selId);
      L.circleMarker([lat, lng], {
        radius: active ? 7 : 4,
        color: teinteRepere,
        weight: 2,
        fillColor: active ? teinteRepere : teinteRepereInactive,
        fillOpacity: 1,
      })
        .addTo(grp)
        .bindTooltip(String(lm.nom ?? ''), { permanent: active, direction: 'top', offset: [0, -6] });
      if (active) cadrage.push([lat, lng]);
    }
    if (selId != null) {
      if (cadrage.length >= 1) {
        const zoneScope = boundsFromPoints(cadrage as [number, number][], 0.012);
        map.setMaxBounds(zoneScope);
        map.setMinZoom(12);
      }
      if (cadrage.length >= 2) map.fitBounds(L.latLngBounds(cadrage), { padding: [50, 50], maxZoom: 16, animate: false });
      else if (cadrage.length === 1) map.setView(cadrage[0], 15, { animate: false });
      else {
        map.setMaxBounds(boundsFromPoints([DANTOKPA_COORDS], 0.06));
        map.setMinZoom(11);
        map.setView(DANTOKPA_COORDS, 13, { animate: false });
      }
    } else {
      const all: L.LatLngExpression[] = [];
      for (const z of zones) all.push(...polyPoints(z.polygone_geo).map((p) => [p.lat, p.lng] as L.LatLngExpression));
      for (const lm of landmarks) {
        const lat = Number(lm.latitude);
        const lng = Number(lm.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) all.push([lat, lng]);
      }
      if (all.length >= 2) {
        map.setMaxBounds(boundsFromPoints(all as [number, number][], 0.025));
        map.setMinZoom(10);
        map.fitBounds(L.latLngBounds(all), { padding: [40, 40], maxZoom: 14, animate: false });
      } else {
        map.setMaxBounds(BENIN_BOUNDS);
        map.setMinZoom(11);
        map.setView(DANTOKPA_COORDS, 13, { animate: false });
      }
    }
  }, [zones, landmarks, selId, sombre]);

  // Retourne le rendu JSX du composant.
  return (
    <AdminLayout currentPath="/admin/zones">
      <style>{DESIGN_CSS}</style>
      {err && (
        <div className="m-lg rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container">
          <p className="font-bold">{tx("Erreur API")}</p>
          <p>{err}</p>
        </div>
      )}
      {loading && <p className="m-lg text-label text-text-secondary">{tx("Chargement des données réelles…")}</p>}
  <header className="sticky top-[52px] z-20 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-border-default bg-bg-card px-4 py-3 sm:px-lg"> <div className="flex min-w-0 items-center gap-4"> <h1 className="break-words font-h1 text-h2 text-text-main">{tx("Gestion des zones")}</h1> </div> <div className="flex w-full items-center gap-md sm:w-auto"> <button className="bg-primary text-on-primary flex w-full items-center justify-center gap-2 rounded-lg px-md py-2.5 font-label transition-all hover:bg-primary-hover active:scale-95 sm:w-auto" onClick={openZoneModal}> <MIcon name="add" className="text-[20px]" />
                        {tx("Nouvelle zone")}
                    </button> </div> </header>  <div className="grid grid-cols-10 gap-6 p-4 sm:p-lg">  <div className="col-span-10 lg:col-span-4 space-y-md"> <div className="mb-2 flex flex-wrap items-center justify-between gap-2"> <h2 className="font-h3 text-text-secondary uppercase tracking-widest text-micro">{tx("Liste des zones actives")}</h2> <span className="text-micro font-bold text-primary">{zones.length} Zones au total</span> </div>
                {zones.length === 0 && !loading && (
                  <p className="text-secondary text-text-secondary p-5 bg-bg-card rounded-[14px] card-shadow">{tx("Aucune zone enregistrée. Utilisez « Nouvelle zone ».")}</p>
                )}
                {zones.map((z: any) => {
                  const isSel = z.id === selId;
                  const lmCount = landmarks.filter((l: any) => String(l.zone_id) === String(z.id)).length;
                  return (
                    <div key={z.id} onClick={() => ouvrirChoix(z)} className={isSel ? 'bg-primary-tint border-2 border-primary rounded-[14px] p-5 card-shadow cursor-pointer transition-all' : 'bg-bg-card border-[0.5px] border-border-default rounded-[14px] p-5 card-shadow hover:border-primary-light cursor-pointer group transition-all'}> <div className="mb-4 flex items-start justify-between gap-2"> <div className="min-w-0"> <h3 className="mb-1 break-words font-h3 text-h3 text-text-main">{z.nom}</h3> <div className="flex items-center gap-2"> <span className={`w-2 h-2 rounded-full ${z.open_zone ? 'bg-success' : 'bg-error'}`}></span> <span className={`text-secondary font-medium ${z.open_zone ? 'text-success' : 'text-error'}`}>{z.open_zone ? 'Active' : tx("Fermée")}</span> </div> </div> <div className={`flex gap-2 ${isSel ? '' : 'opacity-100 transition-opacity lg:opacity-0 lg:group-hover:opacity-100'}`}> <button className={isSel ? 'w-8 h-8 flex items-center justify-center rounded-md hover:bg-primary-light/20 text-primary transition-colors border border-primary-light/50' : 'w-8 h-8 flex items-center justify-center rounded-md hover:bg-app text-text-secondary border border-border-default'} onClick={(e) => { e.stopPropagation(); ouvrirChoix(z); }}> <MIcon name="edit" className="text-[18px]" /> </button> <button className={isSel ? 'w-8 h-8 flex items-center justify-center rounded-md hover:bg-primary-light/20 text-primary transition-colors border border-primary-light/50' : 'w-8 h-8 flex items-center justify-center rounded-md hover:bg-app text-text-secondary border border-border-default'} onClick={(e) => { e.stopPropagation(); voirCarte(z); }}> <MIcon name="visibility" className="text-[18px]" /> </button> </div> </div> <p className="mb-4 break-words text-secondary text-text-secondary">{countRole(managers, z.id)} managers · {countRole(livreurs, z.id)} livreurs · {lmCount} points de repère</p> <div className={`flex flex-wrap items-center justify-between gap-2 pt-4 ${isSel ? 'border-t border-primary-light/30' : 'border-t border-border-default'}`}> <span className="text-secondary text-text-tertiary">{tx("Frais de livraison")}</span> <span className="font-price text-price text-primary">{fmtFcfa(Number(z.km_prix ?? z.tarif_km ?? 0))}</span> </div> </div>
                  );
                })}
                </div>  <div className="col-span-10 lg:col-span-6 space-y-lg">  <div className={`map-container relative flex flex-col card-shadow ${jeu ? 'jeu-carte' : 'h-64 sm:h-[360px] lg:h-[420px]'}`}>{jeu && sel && (
                  <div className="pointer-events-none absolute inset-0 z-[1000]">
                    <div className="pointer-events-auto absolute left-3 right-3 top-3 flex items-center gap-2">
                      <button type="button" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/40 bg-[#1c130d]/80 text-white shadow-lg" onClick={() => setJeu(false)} aria-label={tx("Quitter la carte")}>
                        <MIcon name="arrow_back" />
                      </button>
                      <div className="min-w-0 flex-1 rounded-2xl border border-white/30 bg-[#1c130d]/80 px-4 py-2 text-white shadow-lg">
                        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-200">{tx("Territoire")}</p>
                        <p className="truncate text-base font-black">{sel.nom}</p>
                      </div>
                    </div>
                    <div className="pointer-events-auto absolute bottom-28 right-3 flex flex-col gap-2">
                      <button type="button" className="flex h-12 w-12 items-center justify-center rounded-full border border-white/40 bg-[#1c130d]/80 text-white shadow-lg" onClick={() => mapRef.current?.zoomIn()} aria-label={tx("Zoom")}>
                        <MIcon name="add" />
                      </button>
                      <button type="button" className="flex h-12 w-12 items-center justify-center rounded-full border border-white/40 bg-[#1c130d]/80 text-white shadow-lg" onClick={() => mapRef.current?.zoomOut()} aria-label={tx("Zoom")}>
                        <MIcon name="remove" />
                      </button>
                      <button type="button" className="flex h-12 w-12 items-center justify-center rounded-full border border-white/40 bg-[#1c130d]/80 text-white shadow-lg" onClick={() => setTileIdx((i) => (i + 1) % TILE_URLS.length)} aria-label={tx("Calques")}>
                        <MIcon name="layers" />
                      </button>
                    </div>
                    {!modal && <div className="pointer-events-auto absolute inset-x-3 bottom-3 rounded-3xl border border-white/30 bg-[#1c130d]/85 p-3 text-white shadow-2xl">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-xs font-bold uppercase tracking-wide text-orange-200">{lmSel.length} {tx("Point de repère")}</p>
                        <button type="button" className="rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-white" onClick={() => ajouterRepere(sel)}>
                          {tx("Ajouter un point de repère")}
                        </button>
                      </div>
                      <div className="flex max-h-24 flex-wrap gap-2 overflow-y-auto">
                        {lmSel.length === 0 && <p className="text-xs text-orange-100">{tx("Aucun point de repère enregistré pour cette zone.")}</p>}
                        {lmSel.map((lm: any) => (
                          <button key={lm.id} type="button" className="shrink-0 rounded-full bg-white/15 px-3 py-1.5 text-xs font-semibold" onClick={() => openLmEdit(lm)}>
                            {lm.nom}
                          </button>
                        ))}
                      </div>
                    </div>}
                  </div>
                )} <div className="tokpa-map-quiet absolute left-3 top-3 z-[1000] max-w-[calc(100%-5.5rem)] rounded-lg border border-border-default bg-bg-card/90 p-2 shadow-sm backdrop-blur-sm sm:p-3"> <p className="text-micro font-bold text-text-main uppercase">{tx("Visualisation Géo")}</p> <p className="text-secondary text-text-secondary">{sel ? sel.nom : tx("Bénin")}</p> </div>
                {sel && !selHasGeo && !jeu && (
                  <div className="absolute inset-0 z-[1000] flex items-center justify-center pointer-events-none">
                    <span className="mx-3 max-w-md rounded-lg border border-border-default bg-bg-card/95 px-3 py-2 text-center text-label leading-snug text-text-secondary shadow-sm">{tx("Pas encore 3 points de repère géolocalisés — la forme de la zone naît de ses points à la limite (3 = triangle, 6 = hexagone).")}</span>
                  </div>
                )}
                <div ref={mapElRef} className="w-full h-full relative" id="map-canvas"></div>
                <div className="tokpa-map-quiet absolute bottom-3 right-3 z-[1000] flex max-w-[calc(100%-1rem)] flex-wrap justify-end gap-2">
                  <a
                    className="flex h-10 items-center gap-1.5 rounded-full border border-border-default bg-bg-card px-3 font-label text-text-main shadow-md hover:bg-app"
                    href={(() => {
                      const pt = hullZonePts?.[0];
                      return pt
                        ? buildOrganicMapsUrl(pt[0], pt[1], sel?.nom || 'TOKPa Bénin')
                        : buildOrganicMapsUrl(BENIN_CENTER[0], BENIN_CENTER[1], sel?.nom || 'Bénin');
                    })()}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={tx('Ouvrir la zone dans Organic Maps')}
                  >
                    <MIcon name="explore" />
                    <span className="hidden sm:inline">Organic Maps</span>
                  </a>
                  <button className="bg-bg-card w-10 h-10 rounded-full flex items-center justify-center shadow-md border border-border-default hover:bg-app text-text-main" onClick={() => mapRef.current?.zoomIn()}> <MIcon name="zoom_in" /> </button> <button className="bg-bg-card w-10 h-10 rounded-full flex items-center justify-center shadow-md border border-border-default hover:bg-app text-text-main" onClick={() => mapRef.current?.zoomOut()}> <MIcon name="zoom_out" /> </button> <button className="flex h-10 items-center gap-2 rounded-full border border-border-default bg-bg-card px-3 font-label text-text-main shadow-md hover:bg-app" onClick={() => setTileIdx((i) => (i + 1) % TILE_URLS.length)}> <MIcon name="layers" />
                                <span className="hidden sm:inline">{tx("Calques")}</span>
                            </button> </div> </div>  <div className="rounded-[14px] bg-bg-card p-4 card-shadow sm:p-lg"> <div className="mb-md flex flex-wrap items-start justify-between gap-2"> <h2 className="min-w-0 break-words font-h2 text-h2 text-text-main">{tr(`Points de repère — Zone ${sel ? sel.nom : "—"}`, `Landmarks — zone ${sel ? sel.nom : "—"}`)}</h2> <button className="text-primary hover:text-primary-hover font-label flex items-center gap-1 group" onClick={openLmModal}> <MIcon name="add_circle" className="text-[18px]" />
                                {tx("Ajouter")}
                            </button> </div> <div className="flex flex-wrap gap-3">
                {lmSel.length === 0 && <span className="text-secondary text-text-secondary">{tx("Aucun point de repère enregistré pour cette zone.")}</span>}
                {lmSel.map((lm: any) => (
                  <div key={lm.id} className="chip group flex max-w-full flex-wrap items-center gap-2 rounded-2xl bg-primary-tint px-3 py-2 text-primary-dark"> <MIcon name="location_on" className="text-[16px]" /> <span className="break-words text-label">{lm.nom}</span> <button className="text-primary-dark/70 transition-opacity hover:text-primary lg:opacity-0 lg:group-hover:opacity-100" title={tx("Modifier")} onClick={() => openLmEdit(lm)}> <MIcon name="edit" className="text-[14px]" /> </button> <button className="text-primary-dark/70 transition-opacity hover:text-error lg:opacity-0 lg:group-hover:opacity-100" title={tx("Supprimer")} onClick={() => void delLm(lm)}> <MIcon name="close" className="text-[14px]" /> </button> </div>
                ))}
              </div> </div>  <div className="rounded-[14px] bg-bg-card p-4 card-shadow sm:p-lg"> <h3 className="mb-lg break-words font-h3 text-h3 text-text-main">{tx("Détails de la zone")}</h3> <form className="grid grid-cols-2 gap-md" onSubmit={(e) => e.preventDefault()}> <div className="col-span-2 md:col-span-1 space-y-1"> <label className="text-secondary text-text-secondary">{tx("Nom de la zone")}</label> <input className="w-full h-11 px-md rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" type="text" value={f.nom} onChange={(e) => setF({ ...f, nom: e.target.value })} /> </div> <div className="col-span-2 md:col-span-1 space-y-1"> <label className="text-secondary text-text-secondary">{tx("Frais de livraison (FCFA)")}</label> <div className="relative"> <input className="w-full h-11 px-md rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all pr-16" type="number" value={f.km_prix} onChange={(e) => setF({ ...f, km_prix: e.target.value })} /> <span className="absolute right-4 top-1/2 -translate-y-1/2 text-text-tertiary font-bold text-micro">FCFA</span> </div> </div> <div className="col-span-2 space-y-1"> <label className="text-secondary text-text-secondary">{tx("Manager responsable")}</label> <div className="relative"> <select className="w-full h-11 px-md rounded-lg border-border-default appearance-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all pr-12 bg-bg-card" value={f.manager} onChange={(e) => setF({ ...f, manager: e.target.value })}> <option value="">{tx("— Aucun —")}</option>
                    {managers.map((m: any) => (
                      <option key={m.id} value={String(m.id)}>{m.nom_complet ?? m.name ?? m.email ?? `Manager #${m.id}`}</option>
                    ))}
                  </select> <MIcon name="expand_more" className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-text-tertiary" /> </div> </div> <div className="col-span-2 space-y-1"> <label className="text-secondary text-text-secondary">{tx("Description")}</label> <textarea className="w-full px-md py-2 rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })}></textarea> </div> {refus && (
                <div className="col-span-2 rounded-lg border border-error bg-error-container px-4 py-3 text-label text-on-error-container" role="alert">
                  <p className="font-bold">{tx("Suppression refusée")}</p>
                  <p>{refus}</p>
                </div>
              )}
              <div className="col-span-2 mt-4 flex flex-wrap justify-end gap-2">
                {sel && (
                  <button className="px-md py-2.5 text-error font-label hover:bg-error-light rounded-lg transition-colors" type="button" onClick={() => void delZone()}>{tx("Supprimer")}</button>
                )}
                <button className="px-md py-2.5 text-text-secondary font-label hover:bg-app rounded-lg transition-colors" type="button" onClick={resetForm}>{tx("Réinitialiser")}</button>
                <button className="bg-primary text-on-primary px-lg py-2.5 rounded-lg hover:bg-primary-hover active:scale-97 transition-all font-label" type="button" onClick={() => void saveZone()}>{tx("Enregistrer les modifications")}</button>
              </div> </form> </div> </div> </div>

      {choix && (
        <div className="fixed inset-0 z-[1300] flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={() => setChoix(null)}>
          <div className="w-full max-w-[480px] rounded-3xl bg-bg-card p-5 shadow-2xl" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <p className="text-[11px] font-bold uppercase tracking-widest text-primary">{tx("Gestion des zones")}</p>
            <h3 className="mt-1 break-words text-xl font-black">{choix.nom}</h3>
            <p className="mt-1 text-sm text-text-secondary">{tx("Que voulez-vous faire ?")}</p>
            <div className="mt-4 grid gap-3">
              <button type="button" className="flex items-center gap-3 rounded-2xl bg-primary px-4 py-4 text-left text-white" onClick={() => voirCarte(choix)}>
                <MIcon name="map" />
                <span>
                  <span className="block font-bold">{tx("Voir la carte")}</span>
                  <span className="block text-xs text-orange-100">{tx("La carte s'ouvre en plein écran, comme une carte de jeu.")}</span>
                </span>
              </button>
              <button type="button" className="flex items-center gap-3 rounded-2xl border border-border-default bg-bg-card px-4 py-4 text-left" onClick={() => ajouterRepere(choix)}>
                <MIcon name="add_location" />
                <span>
                  <span className="block font-bold">{tx("Ajouter un point de repère")}</span>
                  <span className="block text-xs text-text-secondary">{tx("Touchez la carte pour placer le point.")}</span>
                </span>
              </button>
            </div>
            <button type="button" className="btn btn-ghost mt-3 w-full" onClick={() => setChoix(null)}>{tx("Annuler")}</button>
          </div>
        </div>
      )}

      {modal === 'zone' && (
        <div className="fixed inset-0 z-[1200] bg-black/40 flex items-center justify-center p-4 pointer-events-none" role="dialog" aria-modal="true" aria-label={tx("Nouvelle zone")}>
          <div className="bg-bg-card rounded-[14px] shadow-xl w-full max-w-[560px] max-h-[90vh] overflow-y-auto design-modal-scroll p-4 sm:p-lg pointer-events-auto" onClick={(e) => e.stopPropagation()}>
            <div className="mb-lg flex items-start justify-between gap-3">
              <h3 className="min-w-0 break-words font-h2 text-h2 text-on-surface">{tx("Nouvelle zone")}</h3>
              <button className="p-2 text-text-tertiary hover:text-on-surface transition-colors" onClick={() => setModal(null)}>
                <MIcon name="close" />
              </button>
            </div>
            <form className="space-y-md" onSubmit={(e) => { e.preventDefault(); void saveZoneModal(); }}>
              <div className="p-3 bg-primary-tint/50 rounded-xl">
                <p className="font-label text-label text-on-surface">{tx("Une zone = la délimitation de plusieurs points de repère")}</p>
                <p className="text-micro text-text-secondary">{tx("Ajoutez ses points à la limite (3 = triangle, 6 = hexagone…) par la recherche ou en cliquant sur la carte. Les points ajoutés à l'intérieur plus tard ne changent pas la forme.")}</p>
              </div>
              <div className="space-y-xs">
                <label className="font-label text-label text-text-secondary">{tx("Points à la limite (recherche de lieu ou clic sur la carte)")}</label>
                <PlaceSearch onPick={(p) => { addZonePoint(p.nom, p.lat, p.lng); mapRef.current?.flyTo([p.lat, p.lng], 14, { animate: true }); }} placeholder={tx("Ex : Akpakpa, Cotonou…")} />
              </div>
              {zonePts.length > 0 && (
                <ul className="space-y-1 max-h-[150px] overflow-y-auto design-modal-scroll">
                  {zonePts.map((p, i) => (
                    <li key={`${p.lat},${p.lng},${i}`} className="flex items-center justify-between gap-2 px-3 py-2 bg-bg-app rounded-lg">
                      <span className="text-label text-on-surface truncate">{p.nom} <span className="text-micro text-text-tertiary">({p.lat}, {p.lng})</span></span>
                      <button type="button" className="text-text-tertiary hover:text-error shrink-0" onClick={() => setZonePts((prev) => prev.filter((_, j) => j !== i))}>
                        <MIcon name="close" className="text-[16px]" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-micro font-bold text-primary">
                {hullZonePts
                  ? `Forme : ${shapeName(hullZonePts.length)} — ${hullZonePts.length} sommets à la limite / ${zonePts.length} points`
                  : `${zonePts.length} point(s) — encore ${Math.max(0, 3 - zonePts.length)} minimum pour former une surface`}
              </p>
              <div className="space-y-xs">
                <label className="font-label text-label text-text-secondary">{tx("Nom de la zone")}</label>
                <input className="w-full h-11 px-md rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" type="text" value={zoneForm.nom} onChange={(e) => setZoneForm({ ...zoneForm, nom: e.target.value })} />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-xs">
                  <label className="font-label text-label text-text-secondary">{tx("Frais de livraison (FCFA)")}</label>
                  <input className="w-full h-11 px-md rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" type="number" value={zoneForm.km_prix} onChange={(e) => setZoneForm({ ...zoneForm, km_prix: e.target.value })} />
                </div>
                <div className="space-y-xs">
                  <label className="font-label text-label text-text-secondary">{tx("Manager responsable")}</label>
                  <select className="w-full h-11 px-md rounded-lg border-border-default appearance-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all bg-bg-card" value={zoneForm.manager} onChange={(e) => setZoneForm({ ...zoneForm, manager: e.target.value })}>
                    <option value="">{tx("— Aucun —")}</option>
                    {managers.map((m: any) => (
                      <option key={m.id} value={String(m.id)}>{m.nom_complet ?? m.name ?? m.email ?? `Manager #${m.id}`}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-xs">
                <label className="font-label text-label text-text-secondary">{tx("Description")}</label>
                <textarea className="w-full px-md py-2 rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" rows={2} value={zoneForm.description} onChange={(e) => setZoneForm({ ...zoneForm, description: e.target.value })}></textarea>
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button className="px-md py-2.5 text-text-secondary font-label hover:bg-app rounded-lg transition-colors" type="button" onClick={() => setModal(null)}>{tx("Annuler")}</button>
                <button className="bg-primary text-on-primary px-lg py-2.5 rounded-lg hover:bg-primary-hover active:scale-97 transition-all font-label" type="submit">{tx("Créer la zone")}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {modal === 'lm' && (
        <div className={`fixed inset-0 z-[1200] flex justify-center bg-black/40 p-4 pointer-events-none ${jeu ? 'items-end' : 'items-center'}`} role="dialog" aria-modal="true" aria-label={lmEditId !== null ? tx("Modifier le point de repère") : tx("Nouveau point de repère")}>
          <div className={`pointer-events-auto w-full max-w-[480px] overflow-y-auto rounded-[14px] bg-bg-card p-4 shadow-xl design-modal-scroll sm:p-lg ${jeu ? 'max-h-[48vh]' : 'max-h-[90vh]'}`} onClick={(e) => e.stopPropagation()}>
            <div className="mb-lg flex items-start justify-between gap-3">
              <h3 className="min-w-0 break-words font-h2 text-h2 text-on-surface">{lmEditId !== null ? tx("Modifier le point de repère") : tx("Nouveau point de repère")}</h3>
              <button className="p-2 text-text-tertiary hover:text-on-surface transition-colors" onClick={() => setModal(null)}>
                <MIcon name="close" />
              </button>
            </div>
            <form className="space-y-md" onSubmit={(e) => { e.preventDefault(); void saveLm(); }}>
              <div className="space-y-xs">
                <label className="font-label text-label text-text-secondary">{tx("Rechercher le lieu du repère (comme Google Maps)")}</label>
                <PlaceSearch onPick={pickPlaceLm} placeholder={tx("Ex : Marché Dantokpa…")} />
              </div>
              <div className="space-y-xs">
                <label className="font-label text-label text-text-secondary">{tx("Zone")}</label>
                <select className="w-full h-11 px-md rounded-lg border-border-default appearance-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all bg-bg-card" value={lmForm.zone_id} onChange={(e) => setLmForm({ ...lmForm, zone_id: e.target.value })}>
                  {zones.map((z: any) => (
                    <option key={z.id} value={String(z.id)}>{z.nom}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-xs">
                <label className="font-label text-label text-text-secondary">{tx("Nom du point de repère")}</label>
                <input className="w-full h-11 px-md rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" type="text" placeholder={tx("Ex : Marché Dantokpa")} value={lmForm.nom} onChange={(e) => setLmForm({ ...lmForm, nom: e.target.value })} />
              </div>
              <div className="space-y-xs">
                <label className="font-label text-label text-text-secondary">{tx("Description")}</label>
                <textarea className="w-full px-md py-2 rounded-lg border-border-default focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" rows={2} placeholder={tx("Repère, accès, indication utile…")} value={lmForm.description} onChange={(e) => setLmForm({ ...lmForm, description: e.target.value })}></textarea>
              </div>
              <div className="p-3 bg-primary-tint/50 rounded-xl space-y-2">
                <p className="font-label text-label text-on-surface">{tx("Position sur la carte")}</p>
                <p className="text-micro text-text-secondary">{tx("Recherche ou clic sur la carte. Si le point est à la limite, il élargit la forme de la zone ; s'il est à l'intérieur, la forme ne change pas.")}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-xs">
                    <label className="font-label text-micro text-text-secondary">{tx("Latitude")}</label>
                    <input className="w-full h-11 px-md rounded-lg border-border-default bg-bg-card focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" type="text" readOnly value={lmForm.latitude} placeholder="—" />
                  </div>
                  <div className="space-y-xs">
                    <label className="font-label text-micro text-text-secondary">{tx("Longitude")}</label>
                    <input className="w-full h-11 px-md rounded-lg border-border-default bg-bg-card focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all" type="text" readOnly value={lmForm.longitude} placeholder="—" />
                  </div>
                </div>
                <p className="text-micro text-text-tertiary">{lmForm.latitude && lmForm.longitude ? tr(`Position choisie : ${lmForm.latitude}, ${lmForm.longitude}`, `Chosen position: ${lmForm.latitude}, ${lmForm.longitude}`) : tx("Aucune position choisie pour le moment.")}</p>
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button className="px-md py-2.5 text-text-secondary font-label hover:bg-app rounded-lg transition-colors" type="button" onClick={() => setModal(null)}>{tx("Annuler")}</button>
                <button className="bg-primary text-on-primary px-lg py-2.5 rounded-lg hover:bg-primary-hover active:scale-97 transition-all font-label" type="submit">{tx("Enregistrer le repère")}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
