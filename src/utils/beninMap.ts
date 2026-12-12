// Utilitaires cartographiques du Bénin : emprise nationale, cache hors-ligne PWA et liens Organic Maps.

export type LatLngTuple = [number, number];

export interface GeoBBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export const BENIN_CENTER: LatLngTuple = [9.3077, 2.3158];
export const DANTOKPA_COORDS: LatLngTuple = [6.3725, 2.4332];

// Emprise géographique du Bénin (Sud Grand-Popo/Cotonou -> Nord Malanville)
export const BENIN_BOUNDS: [LatLngTuple, LatLngTuple] = [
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
 * Calcule les URLs de tuiles OSM France (sans clé API) pour une zone du Bénin.
 */
export function buildBeninTileUrls(
  bbox: GeoBBox = GRAND_COTONOU_BBOX,
  minZoom = 11,
  maxZoom = 13,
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

export async function precacheBeninMapTiles(
  onProgress?: (done: number, total: number) => void,
): Promise<{ total: number; cached: number; newlyCached: number }> {
  const urls = buildBeninTileUrls();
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

  await Promise.all(Array.from({ length: 4 }, () => worker()));
  return { total, cached, newlyCached };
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
