// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '../src/context/LanguageContext';
import {
  BENIN_BOUNDS,
  boundsFromPoints,
  buildBeninTileUrls,
  buildGeoUri,
  buildOrganicMapsUrl,
  extractZoneBoundsFromGeo,
} from '../src/utils/beninMap';

const mapApi = vi.hoisted(() => ({
  fitBounds: vi.fn(),
  setView: vi.fn(),
  setMaxBounds: vi.fn(),
  getZoom: vi.fn(() => 14),
}));

const capturedMapProps = vi.hoisted(() => ({
  minZoom: 0,
  maxZoom: 0,
  maxBounds: null as unknown,
  keepBuffer: 0,
  updateWhenIdle: false,
}));

vi.mock('react-leaflet', () => ({
  MapContainer: ({
    children,
    minZoom,
    maxZoom,
    maxBounds,
  }: {
    children: React.ReactNode;
    minZoom?: number;
    maxZoom?: number;
    maxBounds?: unknown;
  }) => {
    capturedMapProps.minZoom = minZoom ?? 0;
    capturedMapProps.maxZoom = maxZoom ?? 0;
    capturedMapProps.maxBounds = maxBounds ?? null;
    return <div data-testid="leaflet-map">{children}</div>;
  },
  TileLayer: ({
    keepBuffer,
    updateWhenIdle,
  }: {
    keepBuffer?: number;
    updateWhenIdle?: boolean;
  }) => {
    capturedMapProps.keepBuffer = keepBuffer ?? 0;
    capturedMapProps.updateWhenIdle = Boolean(updateWhenIdle);
    return <div data-testid="leaflet-tile" />;
  },
  Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Polyline: () => <div />,
  useMap: () => mapApi,
}));

import RealBeninMap from '../src/components/client/commandes/RealBeninMap';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Carte ciblée par zone (connexion lente) & passerelle Organic Maps', () => {
  it('calcule une emprise serrée autour de la zone active et génère un lot léger de tuiles OSM France', () => {
    const zoneBounds = extractZoneBoundsFromGeo(
      [
        [6.355, 2.385],
        [6.365, 2.395],
        [6.36, 2.405],
      ],
      [],
      0.01,
    );
    expect(zoneBounds).not.toBeNull();
    expect(zoneBounds![0][0]).toBeGreaterThan(BENIN_BOUNDS[0][0]);
    expect(zoneBounds![1][0]).toBeLessThan(7.0);

    const tight = boundsFromPoints([[6.3725, 2.4332]], 0.015);
    const urls = buildBeninTileUrls(
      {
        minLat: tight[0][0],
        maxLat: tight[1][0],
        minLng: tight[0][1],
        maxLng: tight[1][1],
      },
      13,
      14,
    );
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.length).toBeLessThan(20);
    expect(urls[0]).toMatch(/^https:\/\/[abc]\.tile\.openstreetmap\.fr\/osmfr\/1[34]\/\d+\/\d+\.png$/);
  });

  it('génère des liens Organic Maps (omaps.app) et geo: valides', () => {
    const webUrl = buildOrganicMapsUrl(6.3725, 2.4332, 'Marché Dantokpa');
    expect(webUrl).toBe('https://omaps.app/map?v=1&ll=6.372500,2.433200&n=March%C3%A9%20Dantokpa');
    const geo = buildGeoUri(6.3725, 2.4332, 'Dantokpa');
    expect(geo).toBe('geo:6.372500,2.433200?q=6.372500,2.433200(Dantokpa)');
  });

  it('RealBeninMap verrouille la carte sur la zone active, optimise les tuiles et expose Organic Maps', () => {
    const cadjehounBounds: [[number, number], [number, number]] = [
      [6.345, 2.38],
      [6.375, 2.42],
    ];

    render(
      <LanguageProvider>
        <RealBeninMap
          destinationCoords={[6.36, 2.395]}
          destinationLabel="Cadjèhoun — Carrefour"
          zoneName="Cadjèhoun"
          zoneBounds={cadjehounBounds}
        />
      </LanguageProvider>,
    );

    expect(screen.getByText('Cadjèhoun')).toBeTruthy();
    expect(capturedMapProps.minZoom).toBeGreaterThanOrEqual(12);
    expect(capturedMapProps.maxZoom).toBeLessThanOrEqual(17);
    expect(capturedMapProps.maxBounds).toEqual(cadjehounBounds);
    expect(capturedMapProps.keepBuffer).toBe(1);
    expect(capturedMapProps.updateWhenIdle).toBe(true);
    expect(mapApi.fitBounds).toHaveBeenCalledWith(cadjehounBounds, expect.objectContaining({ maxZoom: 15 }));

    expect(screen.getByRole('button', { name: /Sauver la zone/i })).toBeTruthy();
    const omLink = screen.getByRole('link', { name: /Organic Maps/i });
    expect(omLink.getAttribute('href')).toContain('https://omaps.app/map?v=1&ll=6.360000,2.395000');

    fireEvent.click(screen.getByRole('button', { name: /Recentrer sur la zone/i }));
    expect(mapApi.fitBounds).toHaveBeenCalledTimes(2);
  });

  it('fournit le Service Worker tuiles et le manifeste PWA dans public/', () => {
    const sw = fs.readFileSync(path.resolve(process.cwd(), 'public/sw-maps.js'), 'utf8');
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.webmanifest'), 'utf8'),
    ) as { name: string; display: string; lang: string };

    expect(sw).toContain('tokpa-benin-maps-v1');
    expect(sw).toContain('tile.openstreetmap.fr');
    expect(manifest.name).toContain('TOKPa');
    expect(manifest.display).toBe('standalone');
    expect(manifest.lang).toBe('fr-BJ');
  });
});
