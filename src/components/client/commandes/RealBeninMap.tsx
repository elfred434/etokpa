// Carte Leaflet cadrée strictement sur la zone de livraison (optimisée connexion lente + cache hors-ligne + Organic Maps).
import { useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import toast from 'react-hot-toast';
import { useLanguage } from '../../../context/LanguageContext';
import { tr, tx } from '../../../i18n/tx';
import {
  boundsFromPoints,
  buildOrganicMapsUrl,
  countCachedBeninTiles,
  precacheZoneTiles,
  type LatLngBoundsTuple,
  type LatLngTuple,
} from '../../../utils/beninMap';

export const DANTOKPA_COORDS: [number, number] = [6.3725, 2.4332];
export const RIDER_COORDS: [number, number] = [6.367, 2.421];
export const CLIENT_COORDS: [number, number] = [6.362, 2.410];

const sellerIcon = L.divIcon({
  className: 'custom-leaflet-marker',
  html: `
    <div style="background-color: #f97316; width: 40px; height: 40px; border-radius: 50%; border: 3px solid white; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 10px rgba(0,0,0,0.3);">
      <span class="material-symbols-outlined" style="color: white; font-size: 20px;">store</span>
    </div>
  `,
  iconSize: [40, 40],
  iconAnchor: [20, 20],
});

const riderIcon = L.divIcon({
  className: 'custom-leaflet-marker-rider',
  html: `
    <div style="background-color: #10B981; width: 46px; height: 46px; border-radius: 50%; border: 3px solid white; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 14px rgba(16,185,129,0.6); animation: pulse 1.8s infinite;">
      <span class="material-symbols-outlined" style="color: white; font-size: 24px;">motorcycle</span>
    </div>
  `,
  iconSize: [46, 46],
  iconAnchor: [23, 23],
});

const clientIcon = L.divIcon({
  className: 'custom-leaflet-marker-client',
  html: `
    <div style="background-color: #3B82F6; width: 40px; height: 40px; border-radius: 50%; border: 3px solid white; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 10px rgba(0,0,0,0.3);">
      <span class="material-symbols-outlined" style="color: white; font-size: 20px;">location_on</span>
    </div>
  `,
  iconSize: [40, 40],
  iconAnchor: [20, 20],
});

// Composant React MapZoneController : garde la carte strictement cadrée sur la zone active.
function MapZoneController({
  center,
  zoneBounds,
  recenterSignal,
}: {
  center: LatLngTuple;
  zoneBounds: LatLngBoundsTuple;
  recenterSignal: number;
}) {
  useLanguage();
  const map = useMap();

  useEffect(() => {
    map.setMaxBounds?.(zoneBounds);
    map.fitBounds(zoneBounds, { padding: [24, 24], maxZoom: 15, animate: false });
  }, [zoneBounds, recenterSignal, map]);

  useEffect(() => {
    map.setView(center, Math.max(13, Math.min(16, map.getZoom())), { animate: false });
  }, [center, map]);

  useEffect(() => () => {
    try {
      map.stop();
    } catch {
      /* ignore unmount race */
    }
  }, [map]);

  return null;
}

interface RealBeninMapProps {
  riderCoords?: [number, number] | null;
  riderName?: string;
  destinationCoords?: [number, number] | null;
  destinationLabel?: string;
  zoneName?: string | null;
  zoneBounds?: LatLngBoundsTuple | null;
  onRecenterRider?: () => void;
}

// Composant React RealBeninMap : n’affiche que la zone concernée (connexion lente + cache hors-ligne + Organic Maps).
export default function RealBeninMap({
  riderCoords = null,
  riderName,
  destinationCoords = null,
  destinationLabel,
  zoneName = null,
  zoneBounds = null,
  onRecenterRider,
}: RealBeninMapProps) {
  useLanguage();
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [cachedTilesCount, setCachedTilesCount] = useState(0);
  const [cachingProgress, setCachingProgress] = useState<{ done: number; total: number } | null>(null);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    let alive = true;
    void countCachedBeninTiles().then((count) => {
      if (alive) setCachedTilesCount(count);
    });
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      alive = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const routePoints = useMemo<LatLngTuple[]>(() => {
    const pts: LatLngTuple[] = [DANTOKPA_COORDS];
    if (riderCoords) pts.push(riderCoords);
    if (destinationCoords) pts.push(destinationCoords);
    return pts;
  }, [riderCoords, destinationCoords]);

  const activeZoneBounds = useMemo<LatLngBoundsTuple>(
    () => zoneBounds ?? boundsFromPoints(routePoints, 0.015),
    [zoneBounds, routePoints],
  );

  const mapCenter: LatLngTuple = riderCoords ?? destinationCoords ?? DANTOKPA_COORDS;
  const targetCoords = destinationCoords ?? riderCoords ?? DANTOKPA_COORDS;
  const targetLabel =
    destinationLabel || zoneName || (destinationCoords ? tx('Point de livraison TOKPa') : tx('Marché Dantokpa'));
  const organicMapsHref = buildOrganicMapsUrl(targetCoords[0], targetCoords[1], targetLabel);

  const handlePrecacheZone = async () => {
    if (cachingProgress) return;
    setCachingProgress({ done: 0, total: 1 });
    try {
      const result = await precacheZoneTiles(activeZoneBounds, (done, total) => {
        setCachingProgress({ done, total });
      });
      setCachedTilesCount(result.cached);
      if (result.cached > 0) {
        toast.success(
          tr(
            `Zone enregistrée hors-ligne (${result.cached} tuiles légères).`,
            `Zone saved offline (${result.cached} lightweight tiles).`,
          ),
        );
      } else {
        toast.error(tx('Impossible de mettre la zone en cache hors-ligne pour le moment.'));
      }
    } finally {
      setCachingProgress(null);
    }
  };

  // Retourne le rendu JSX du composant.
  return (
    <div className="relative w-full h-full min-h-[450px] z-10 dark:ring-1 dark:ring-border-default dark:ring-offset-0 dark:[&_.leaflet-tile-pane]:brightness-90 dark:[&_.leaflet-tile-pane]:contrast-105">
      <MapContainer
        center={mapCenter}
        zoom={14}
        minZoom={12}
        maxZoom={17}
        maxBounds={activeZoneBounds}
        maxBoundsViscosity={0.95}
        scrollWheelZoom={false}
        className="w-full h-full rounded-b-none"
        style={{ height: '100%', width: '100%', minHeight: '450px' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; OSM France'
          maxZoom={17}
          keepBuffer={1}
          updateWhenIdle
          updateWhenZooming={false}
          url="https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png"
        />

        <MapZoneController
          center={mapCenter}
          zoneBounds={activeZoneBounds}
          recenterSignal={recenterSignal}
        />

        <Polyline positions={routePoints} color="#f97316" weight={5} opacity={0.85} dashArray="10, 8" />

        <Marker position={DANTOKPA_COORDS} icon={sellerIcon}>
          <Popup>
            <div className="text-center font-sans p-1">
              <strong className="block text-primary font-bold">{tx("Marché Dantokpa")}</strong>
              <span className="text-xs text-gray-600">{tx("Cotonou, Bénin")}</span>
            </div>
          </Popup>
        </Marker>

        {riderCoords && (
          <Marker position={riderCoords} icon={riderIcon}>
            <Popup>
              <div className="text-center font-sans p-1">
                <strong className="block text-success-dark font-bold">{riderName ? tr(`${riderName} (Livreur)`, `${riderName} (Rider)`) : tx("Livreur TOKPa")}</strong>
                <span className="text-xs text-gray-600">{tr(`GPS : ${riderCoords[0].toFixed(4)}, ${riderCoords[1].toFixed(4)}`, `GPS: ${riderCoords[0].toFixed(4)}, ${riderCoords[1].toFixed(4)}`)}</span>
              </div>
            </Popup>
          </Marker>
        )}

        {destinationCoords && (
          <Marker position={destinationCoords} icon={clientIcon}>
            <Popup>
              <div className="text-center font-sans p-1">
                <strong className="block text-info-dark font-bold">{destinationLabel || tx("Point de livraison")}</strong>
                <span className="text-xs text-gray-600">{tx("Destination de la commande")}</span>
              </div>
            </Popup>
          </Marker>
        )}
      </MapContainer>

      <div className="absolute top-3 right-3 z-[400] flex flex-wrap items-center justify-end gap-1.5 max-w-[calc(100%-24px)]">
        {!isOnline && (
          <span className="inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-2.5 py-1 text-[11px] font-bold text-amber-text shadow-md">
            <span className="material-symbols-outlined !text-[14px]">cloud_off</span>
            {tx('Hors-ligne')}
          </span>
        )}

        <span className="inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-3 py-1.5 text-xs font-semibold text-text-main shadow-md">
          <span className="material-symbols-outlined !text-[16px] text-primary">location_on</span>
          <span className="max-w-[140px] truncate">{zoneName || tx('Zone active')}</span>
        </span>

        <button
          type="button"
          onClick={() => void handlePrecacheZone()}
          disabled={Boolean(cachingProgress)}
          title={tx('Enregistrer uniquement cette zone pour les connexions lentes ou hors-ligne')}
          className="inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-3 py-1.5 text-xs font-semibold text-text-main shadow-md hover:bg-bg-secondary transition-colors cursor-pointer disabled:opacity-70"
        >
          <span className="material-symbols-outlined !text-[16px] text-success-dark">
            {cachedTilesCount > 0 ? 'offline_pin' : 'cloud_download'}
          </span>
          <span>
            {cachingProgress
              ? `${cachingProgress.done}/${cachingProgress.total}`
              : cachedTilesCount > 0
                ? tx('Zone hors-ligne')
                : tx('Sauver la zone')}
          </span>
        </button>

        <a
          href={organicMapsHref}
          target="_blank"
          rel="noopener noreferrer"
          title={tx('Ouvrir cette zone dans Organic Maps')}
          className="inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-3 py-1.5 text-xs font-semibold text-text-main shadow-md hover:bg-bg-secondary transition-colors"
        >
          <span className="material-symbols-outlined !text-[16px] text-info-dark">explore</span>
          <span>Organic Maps</span>
        </a>
      </div>

      <button
        type="button"
        onClick={() => {
          setRecenterSignal((n) => n + 1);
          onRecenterRider?.();
        }}
        aria-label={tx("Recentrer sur la zone")}
        title={tx("Recentrer sur la zone")}
        className="absolute bottom-6 right-6 z-[400] w-12 h-12 bg-bg-card rounded-full flex items-center justify-center border border-border-default shadow-xl hover:bg-bg-secondary transition-transform active:scale-95 cursor-pointer"
      >
        <span aria-hidden="true" className="material-symbols-outlined text-text-main">my_location</span>
      </button>
    </div>
  );
}
