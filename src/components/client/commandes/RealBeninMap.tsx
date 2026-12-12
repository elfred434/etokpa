// Carte Leaflet centrée sur le Bénin (mode hors-ligne PWA + passerelle Organic Maps) affichant Dantokpa, le livreur et la destination.
import { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import toast from 'react-hot-toast';
import { useLanguage } from '../../../context/LanguageContext';
import { tr, tx } from '../../../i18n/tx';
import {
  BENIN_BOUNDS,
  BENIN_KEY_CITIES,
  buildOrganicMapsUrl,
  countCachedBeninTiles,
  precacheBeninMapTiles,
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

const cityIcon = L.divIcon({
  className: 'custom-leaflet-marker-city',
  html: `
    <div style="background-color: #1f2937; width: 12px; height: 12px; border-radius: 50%; border: 2px solid white; box-shadow: 0 2px 4px rgba(0,0,0,0.3);"></div>
  `,
  iconSize: [12, 12],
  iconAnchor: [6, 6],
});

// Composant React MapRecenterController : gère le recentrage ou la vue d'ensemble du Bénin.
function MapRecenterController({
  center,
  viewMode,
}: {
  center: [number, number];
  viewMode: 'route' | 'benin';
}) {
  useLanguage();
  const map = useMap();

  useEffect(() => {
    if (viewMode === 'benin') {
      map.fitBounds(BENIN_BOUNDS, { padding: [20, 20], maxZoom: 8, animate: true });
    } else {
      const targetZoom = map.getZoom() < 11 ? 14 : map.getZoom();
      map.setView(center, targetZoom, { animate: true });
    }
  }, [center, viewMode, map]);

  return null;
}

interface RealBeninMapProps {
  riderCoords?: [number, number] | null;
  riderName?: string;
  destinationCoords?: [number, number] | null;
  destinationLabel?: string;
  onRecenterRider?: () => void;
}

// Composant React RealBeninMap : prépare l’état et affiche la carte du Bénin + contrôles hors-ligne & Organic Maps.
export default function RealBeninMap({
  riderCoords = null,
  riderName,
  destinationCoords = null,
  destinationLabel,
  onRecenterRider,
}: RealBeninMapProps) {
  useLanguage();
  const [viewMode, setViewMode] = useState<'route' | 'benin'>('route');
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

  const mapCenter: [number, number] = riderCoords ?? destinationCoords ?? DANTOKPA_COORDS;
  const routePath: [number, number][] = [
    DANTOKPA_COORDS,
    ...(riderCoords ? [riderCoords] : []),
    ...(destinationCoords ? [destinationCoords] : []),
  ];

  const targetCoords = destinationCoords ?? riderCoords ?? DANTOKPA_COORDS;
  const targetLabel =
    destinationLabel || (destinationCoords ? tx('Point de livraison TOKPa') : tx('Marché Dantokpa, Bénin'));
  const organicMapsHref = buildOrganicMapsUrl(targetCoords[0], targetCoords[1], targetLabel);

  const handlePrecacheBenin = async () => {
    if (cachingProgress) return;
    setCachingProgress({ done: 0, total: 1 });
    try {
      const result = await precacheBeninMapTiles((done, total) => {
        setCachingProgress({ done, total });
      });
      setCachedTilesCount(result.cached);
      if (result.cached > 0) {
        toast.success(
          tr(
            `Carte du Grand Cotonou (Bénin) prête hors-ligne (${result.cached} tuiles en cache).`,
            `Grand Cotonou (Benin) map ready offline (${result.cached} cached tiles).`,
          ),
        );
      } else {
        toast.error(
          tx('Impossible de mettre la carte en cache hors-ligne pour le moment.'),
        );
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
        minZoom={7}
        maxBounds={BENIN_BOUNDS}
        maxBoundsViscosity={0.75}
        scrollWheelZoom={false}
        className="w-full h-full rounded-b-none"
        style={{ height: '100%', width: '100%', minHeight: '450px' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; OSM France'
          maxZoom={19}
          url="https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png"
        />

        <MapRecenterController center={mapCenter} viewMode={viewMode} />

        <Polyline positions={routePath} color="#f97316" weight={5} opacity={0.85} dashArray="10, 8" />

        {viewMode === 'benin' &&
          BENIN_KEY_CITIES.map((city) => (
            <Marker key={city.nom} position={city.coords} icon={cityIcon}>
              <Popup>
                <div className="text-center font-sans p-1">
                  <strong className="block text-text-main font-bold">{city.nom}</strong>
                  <span className="text-xs text-text-secondary">{tx('Bénin')}</span>
                </div>
              </Popup>
            </Marker>
          ))}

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

        <button
          type="button"
          onClick={() => setViewMode((m) => (m === 'route' ? 'benin' : 'route'))}
          title={viewMode === 'route' ? tx('Afficher toute la carte du Bénin') : tx('Revenir sur la course')}
          className="inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-3 py-1.5 text-xs font-semibold text-text-main shadow-md hover:bg-bg-secondary transition-colors cursor-pointer"
        >
          <span className="material-symbols-outlined !text-[16px] text-primary">public</span>
          <span>{viewMode === 'route' ? tx('Vue Bénin') : tx('Vue course')}</span>
        </button>

        <button
          type="button"
          onClick={() => void handlePrecacheBenin()}
          disabled={Boolean(cachingProgress)}
          title={tx('Enregistrer les tuiles du Grand Cotonou (Bénin) pour la navigation hors-ligne')}
          className="inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-3 py-1.5 text-xs font-semibold text-text-main shadow-md hover:bg-bg-secondary transition-colors cursor-pointer disabled:opacity-70"
        >
          <span className="material-symbols-outlined !text-[16px] text-success-dark">
            {cachedTilesCount > 0 ? 'offline_pin' : 'cloud_download'}
          </span>
          <span>
            {cachingProgress
              ? `${cachingProgress.done}/${cachingProgress.total}`
              : cachedTilesCount > 0
                ? tx('Bénin hors-ligne')
                : tx('Carte hors-ligne')}
          </span>
        </button>

        <a
          href={organicMapsHref}
          target="_blank"
          rel="noopener noreferrer"
          title={tx('Ouvrir ces coordonnées dans Organic Maps (carte hors-ligne du Bénin)')}
          className="inline-flex items-center gap-1 rounded-full border border-border-default bg-bg-card px-3 py-1.5 text-xs font-semibold text-text-main shadow-md hover:bg-bg-secondary transition-colors"
        >
          <span className="material-symbols-outlined !text-[16px] text-info-dark">explore</span>
          <span>Organic Maps</span>
        </a>
      </div>

      <button
        type="button"
        onClick={() => {
          setViewMode('route');
          onRecenterRider?.();
        }}
        title={tx("Recentrer sur la position temps réel du livreur")}
        className="absolute bottom-6 right-6 z-[400] w-12 h-12 bg-bg-card rounded-full flex items-center justify-center border border-border-default shadow-xl hover:bg-bg-secondary transition-transform active:scale-95 cursor-pointer"
      >
        <span className="material-symbols-outlined text-text-main">my_location</span>
      </button>
    </div>
  );
}
