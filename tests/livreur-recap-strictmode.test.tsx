// @vitest-environment jsdom
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getHistory: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useSearch: () => ({ commande: 4 }),
  useRouterState: () => undefined,
}));

vi.mock('../src/context/LanguageContext', () => ({ useLanguage: () => ({ language: 'fr' }) }));
vi.mock('../src/components/layout/livreur/LivreurLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../src/components/shared/MIcon', () => ({ default: () => <span aria-hidden="true" /> }));
vi.mock('../src/routes/authGuard', () => ({ currentUserName: () => 'Bio Sounon' }));
vi.mock('../src/hooks/useRefresh', () => ({ useGlobalRefreshTick: () => 0 }));
vi.mock('../src/services/api', () => ({
  livreurApi: {
    getHistory: (...args: unknown[]) => mocks.getHistory(...args),
  },
}));

import LivreurRecapPage from '../src/pages/livreur/recap-fin-course/LivreurRecapPage';

describe('LivreurRecapPage — chargement en StrictMode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getHistory.mockResolvedValue({
      data: [
        {
          id: 4,
          montant_total: 2150,
          frais_livraison: 250,
          statut: 'livre',
          description_lieu: 'Cotonou Centre',
          items: [{ id: 1, quantite: 2, prix_unitaire: 950, product: { nom: 'Tomates fraîches' } }],
        },
      ],
    });
  });

  afterEach(() => cleanup());

  it('sort du squelette de chargement et affiche le récapitulatif sous React StrictMode', async () => {
    render(
      <StrictMode>
        <LivreurRecapPage />
      </StrictMode>,
    );

    expect(await screen.findByText(/Course terminée avec succès/i)).toBeTruthy();
    expect(screen.getByText(/Tomates fraîches/i)).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
