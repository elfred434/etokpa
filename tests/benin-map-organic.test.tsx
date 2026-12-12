// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '../src/context/LanguageContext';
import {
  BENIN_BOUNDS,
  BENIN_KEY_CITIES,
  buildBeninTileUrls,
  buildGeoUri,
  buildOrganicMapsUrl,
} from '../src/utils/beninMap';

const mapApi = vi.hoisted(() => ({
  fitBounds: vi.fn(),
  setView: vi.fn(),
  getZoom: vi.fn(() => 14),
}));

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="leaflet-map">{children}</div>
  ),
  TileLayer: () => <div data-testid="leaflet-tile" />,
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

describe('Carte du Bénin hors-ligne PWA & passerelle Organic Maps', () => {
  it('définit l’emprise officielle du Bénin, les grandes villes et génère des tuiles OSM France sans clé API', () => {
    expect(BENIN_BOUNDS[0][0]).toBeLessThan(6.2);
    expect(BENIN_BOUNDS[1][0]).toBeGreaterThan(12.3);
    expect(BENIN_KEY_CITIES.some((c) => c.nom.includes('Cotonou'))).toBe(true);
    expect(BENIN_KEY_CITIES.some((c) => c.nom === 'Parakou')).toBe(true);

    const urls = buildBeninTileUrls();
    expect(urls.length).toBeGreaterThan(10);
    expect(urls[0]).toMatch(/^https:\/\/[abc]\.tile\.openstreetmap\.fr\/osmfr\/\d+\/\d+\/\d+\.png$/);
  });

  it('génère des liens Organic Maps (omaps.app) et geo: valides', () => {
    const webUrl = buildOrganicMapsUrl(6.3725, 2.4332, 'Marché Dantokpa');
    expect(webUrl).toBe('https://omaps.app/map?v=1&ll=6.372500%2C2.433200&n=March%C3%A9%20Dantokpa'.replace('%2C', ','));
    const geo = buildGeoUri(6.3725, 2.4332, 'Dantokpa');
    expect(geo).toBe('geo:6.372500,2.433200?q=6.372500,2.433200(Dantokpa)');
  });

  it('RealBeninMap expose Vue Bénin, Carte hors-ligne et le lien Organic Maps', () => {
    render(
      <LanguageProvider>
        <RealBeninMap
          destinationCoords={[6.4485, 2.3557]}
          destinationLabel="Abomey-Calavi Centre"
        />
      </LanguageProvider>,
    );

    const vueBtn = screen.getByRole('button', { name: /Vue Bénin/i });
    expect(screen.getByRole('button', { name: /Carte hors-ligne/i })).toBeTruthy();

    const omLink = screen.getByRole('link', { name: /Organic Maps/i });
    expect(omLink.getAttribute('href')).toContain('https://omaps.app/map?v=1&ll=6.448500,2.355700');

    fireEvent.click(vueBtn);
    expect(mapApi.fitBounds).toHaveBeenCalledWith(BENIN_BOUNDS, expect.objectContaining({ maxZoom: 8 }));
    expect(screen.getByRole('button', { name: /Vue course/i })).toBeTruthy();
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
