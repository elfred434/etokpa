// Utilitaires cartographiques du Bénin : cadrage strict par zone, cache hors-ligne léger et liens Organic Maps.

export type LatLngTuple = [number, number];
export type LatLngBoundsTuple = [LatLngTuple, LatLngTuple];

export interface GeoBBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export const BENIN_CENTER: LatLngTuple = [9.3077, 2.3158];
export const DANTOKPA_COORDS: LatLngTuple = [6.3725, 2.4332];

// Emprise géographique du Bénin (Sud Grand-Popo/Cotonou -> Nord Malanville)
export const BENIN_BOUNDS: LatLngBoundsTuple = [
  [6.14, 0.77],
  [12.42, 3.85],
];

// Bassin urbain principal Grand Cotonou / Abomey-Calavi / Sèmè-Podji
export const GRAND_COTONOU_BBOX: GeoBBox = {
  minLat: 6.31,
  maxLat: 6.49,
  minLng: 2.28,
  maxLng: 2.53,
};

export const BENIN_KEY_CITIES: Array<{ nom: string; coords: LatLngTuple }> = [
  { nom: 'Cotonou (Dantokpa)', coords: [6.3725, 2.4332] },
  { nom: 'Abomey-Calavi', coords: [6.4485, 2.3557] },
  { nom: 'Porto-Novo', coords: [6.4969, 2.6289] },
  { nom: 'Ouidah', coords: [6.3631, 2.0851] },
  { nom: 'Bohicon', coords: [7.1783, 2.0667] },
  { nom: 'Parakou', coords: [9.3372, 2.6303] },
  { nom: 'Natitingou', coords: [10.3042, 1.3796] },
];

export const BENIN_TILE_CACHE_NAME = 'tokpa-benin-maps-v1';

const OSM_FR_SUBDOMAINS = ['a', 'b', 'c'] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Construit une emprise serrée autour d’une zone ou d’une liste de points, bornée au Bénin.
 */
export function boundsFromPoints(
  points: LatLngTuple[],
  paddingDeg = 0.015,
): LatLngBoundsTuple {
  const valid = points.filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
  const list = valid.length > 0 ? valid : [DANTOKPA_COORDS];

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of list) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }

  return [
    [
      clamp(minLat - paddingDeg, BENIN_BOUNDS[0][0], BENIN_BOUNDS[1][0]),
      clamp(minLng - paddingDeg, BENIN_BOUNDS[0][1], BENIN_BOUNDS[1][1]),
    ],
    [
      clamp(maxLat + paddingDeg, BENIN_BOUNDS[0][0], BENIN_BOUNDS[1][0]),
      clamp(maxLng + paddingDeg, BENIN_BOUNDS[0][1], BENIN_BOUNDS[1][1]),
    ],
  ];
}

export function bboxFromBounds(bounds: LatLngBoundsTuple): GeoBBox {
  return {
    minLat: Math.min(bounds[0][0], bounds[1][0]),
    maxLat: Math.max(bounds[0][0], bounds[1][0]),
    minLng: Math.min(bounds[0][1], bounds[1][1]),
    maxLng: Math.max(bounds[0][1], bounds[1][1]),
  };
}

/**
 * Extrait une emprise cartographique depuis un polygone_geo backend + points de secours.
 */
export function extractZoneBoundsFromGeo(
  polygoneGeo: unknown,
  fallbackPoints: LatLngTuple[] = [],
  paddingDeg = 0.012,
): LatLngBoundsTuple | null {
  const pts: LatLngTuple[] = [...fallbackPoints];
  let coords: unknown = polygoneGeo;
  if (coords && typeof coords === 'object' && !Array.isArray(coords) && 'coordinates' in coords) {
    coords = (coords as { coordinates?: unknown }).coordinates;
  }
  if (Array.isArray(coords) && Array.isArray(coords[0]) && Array.isArray((coords[0] as unknown[])[0])) {
    coords = coords[0];
  }
  if (Array.isArray(coords)) {
    for (const pt of coords) {
      if (pt && typeof pt === 'object' && !Array.isArray(pt)) {
        const rec = pt as Record<string, unknown>;
        const lat = Number(rec.latitude ?? rec.lat ?? rec[0]);
        const lng = Number(rec.longitude ?? rec.lng ?? rec[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) pts.push([lat, lng]);
      } else if (Array.isArray(pt) && pt.length >= 2) {
        const a = Number(pt[0]);
        const b = Number(pt[1]);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          pts.push(a >= b ? [a, b] : [b, a]);
        }
      }
    }
  }
  return pts.length > 0 ? boundsFromPoints(pts, paddingDeg) : null;
}

function lngToTileX(lng: number, zoom: number): number {
  return Math.floor(((lng + 180) / 360) * 2 ** zoom);
}

function latToTileY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** zoom,
  );
}

/**
 * Calcule les URLs de tuiles OSM France (sans clé API) pour une zone précise.
 */
export function buildBeninTileUrls(
  bbox: GeoBBox = GRAND_COTONOU_BBOX,
  minZoom = 13,
  maxZoom = 14,
): string[] {
  const urls: string[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const xMin = Math.min(lngToTileX(bbox.minLng, z), lngToTileX(bbox.maxLng, z));
    const xMax = Math.max(lngToTileX(bbox.minLng, z), lngToTileX(bbox.maxLng, z));
    const yMin = Math.min(latToTileY(bbox.maxLat, z), latToTileY(bbox.minLat, z));
    const yMax = Math.max(latToTileY(bbox.maxLat, z), latToTileY(bbox.minLat, z));
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        const sub = OSM_FR_SUBDOMAINS[(x + y) % OSM_FR_SUBDOMAINS.length];
        urls.push(`https://${sub}.tile.openstreetmap.fr/osmfr/${z}/${x}/${y}.png`);
      }
    }
  }
  return urls;
}

export async function countCachedBeninTiles(): Promise<number> {
  if (typeof window === 'undefined' || !('caches' in window)) return 0;
  try {
    const cache = await window.caches.open(BENIN_TILE_CACHE_NAME);
    const keys = await cache.keys();
    return keys.length;
  } catch {
    return 0;
  }
}

export async function precacheZoneTiles(
  bounds: LatLngBoundsTuple,
  onProgress?: (done: number, total: number) => void,
): Promise<{ total: number; cached: number; newlyCached: number }> {
  const urls = buildBeninTileUrls(bboxFromBounds(bounds), 13, 14);
  const total = urls.length;
  if (typeof window === 'undefined' || !('caches' in window)) {
    return { total, cached: 0, newlyCached: 0 };
  }

  const cache = await window.caches.open(BENIN_TILE_CACHE_NAME);
  let done = 0;
  let cached = 0;
  let newlyCached = 0;
  let index = 0;

  const worker = async () => {
    while (index < urls.length) {
      const url = urls[index++]!;
      try {
        const existing = await cache.match(url);
        if (existing) {
          cached++;
        } else {
          const response = await fetch(url, { mode: 'cors' });
          if (response.ok) {
            await cache.put(url, response.clone());
            cached++;
            newlyCached++;
          }
        }
      } catch {
        // Ignore les tuiles inaccessibles hors ligne et poursuit le lot.
      } finally {
        done++;
        onProgress?.(done, total);
      }
    }
  };

  await Promise.all(Array.from({ length: 2 }, () => worker()));
  return { total, cached, newlyCached };
}

export async function precacheBeninMapTiles(
  onProgress?: (done: number, total: number) => void,
): Promise<{ total: number; cached: number; newlyCached: number }> {
  return precacheZoneTiles(
    [
      [GRAND_COTONOU_BBOX.minLat, GRAND_COTONOU_BBOX.minLng],
      [GRAND_COTONOU_BBOX.maxLat, GRAND_COTONOU_BBOX.maxLng],
    ],
    onProgress,
  );
}

export function registerBeninMapsServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (import.meta.env?.MODE === 'test') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw-maps.js').catch(() => undefined);
  });
}

/**
 * Lien universel Organic Maps (omaps.app) — ouvre la position dans Organic Maps
 * sur Android/iOS ou affiche la carte Organic Maps sur le Web.
 */
export function buildOrganicMapsUrl(lat: number, lng: number, label = 'TOKPa Bénin'): string {
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  return `https://omaps.app/map?v=1&ll=${latStr},${lngStr}&n=${encodeURIComponent(label)}`;
}

/**
 * URI geo: standard reconnue nativement par Organic Maps sur Android / Linux.
 */
export function buildGeoUri(lat: number, lng: number, label = 'TOKPa Bénin'): string {
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  return `geo:${latStr},${lngStr}?q=${latStr},${lngStr}(${encodeURIComponent(label)})`;
}
