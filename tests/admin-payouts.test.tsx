// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getUsers: vi.fn(),
  getOrders: vi.fn(),
  getZones: vi.fn(),
  listPayouts: vi.fn(),
  sendViaFedaPay: vi.fn(),
  confirm: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../src/context/LanguageContext', () => ({ useLanguage: () => ({ language: 'fr' }) }));
vi.mock('../src/components/shared/MIcon', () => ({ default: () => <span aria-hidden="true" /> }));
vi.mock('../src/components/layout/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../src/hooks/useRefresh', () => ({
  useGlobalRefreshTick: () => 0,
  silentRefreshActive: () => false,
}));
vi.mock('../src/services/refresh/refreshBus', () => ({
  isLastRefreshBackground: () => false,
}));
vi.mock('../src/components/shared/AdminActionDialogs', () => ({
  adminDialogs: { confirm: (...args: unknown[]) => mocks.confirm(...args) },
}));
vi.mock('../src/services/api', () => ({
  adminApi: {
    getUsers: (...args: unknown[]) => mocks.getUsers(...args),
    getOrders: (...args: unknown[]) => mocks.getOrders(...args),
    getZones: (...args: unknown[]) => mocks.getZones(...args),
  },
}));
vi.mock('../src/services/api/payouts', async () => {
  const actual = await vi.importActual<typeof import('../src/services/api/payouts')>('../src/services/api/payouts');
  return {
    ...actual,
    payoutsApi: {
      list: (...args: unknown[]) => mocks.listPayouts(...args),
      sendViaFedaPay: (...args: unknown[]) => mocks.sendViaFedaPay(...args),
    },
  };
});
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: mocks.toastSuccess, error: mocks.toastError }),
}));

import AdminPayoutsPage from '../src/pages/admin/AdminPayoutsPage';

describe('AdminPayoutsPage — versements livreurs & managers via FedaPay', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('tokpa_lang', 'fr');
    vi.clearAllMocks();
    mocks.confirm.mockResolvedValue(true);
    mocks.getUsers.mockImplementation(async (params?: { role?: string }) => {
      if (params?.role === 'livreur') {
        return {
          data: [
            {
              id: 21,
              nom_complet: 'Brice Zinsou',
              telephone: '+22997112233',
              email: 'brice@tokpa.bj',
              statut: 'actif',
              profil: { zone_id: 1, zone: { id: 1, nom: 'Cotonou Centre' } },
            },
          ],
          meta: { current_page: 1, last_page: 1, total: 1 },
        };
      }
      return {
        data: [
          {
            id: 31,
            nom_complet: 'Awa Dossou',
            telephone: '+22996445566',
            email: 'awa@tokpa.bj',
            statut: 'actif',
            profil: { zone_id: 1, zone: { id: 1, nom: 'Cotonou Centre' } },
          },
        ],
        meta: { current_page: 1, last_page: 1, total: 1 },
      };
    });
    mocks.getOrders.mockResolvedValue({
      data: [
        {
          id: 501,
          statut: 'livre',
          frais_livraison: 1500,
          montant_total: 50000,
          livreur: { id: 21, nom_complet: 'Brice Zinsou' },
          landmark: { id: 10, zone_id: 1 },
        },
      ],
      meta: { current_page: 1, last_page: 1, total: 1 },
    });
    mocks.getZones.mockResolvedValue({ data: [{ id: 1, nom: 'Cotonou Centre' }] });
    mocks.listPayouts.mockResolvedValue({ rows: [], source: 'sandbox_fallback' });
    mocks.sendViaFedaPay.mockResolvedValue({
      id: 'po_1',
      beneficiary_id: 21,
      beneficiary_name: 'Brice Zinsou',
      beneficiary_role: 'livreur',
      phone: '+22997112233',
      zone_name: 'Cotonou Centre',
      amount: 1500,
      currency: 'XOF',
      channel: 'mtn_open',
      status: 'approved',
      fedapay_ref: 'FDP-SBX-123456',
      mode: 'sandbox_fallback',
      created_at: '2026-12-22T12:00:00Z',
    });
  });

  afterEach(() => cleanup());

  it('affiche les soldes calculés des livreurs et managers et exécute un payout FedaPay', async () => {
    render(<AdminPayoutsPage />);

    expect(await screen.findByText('Brice Zinsou')).toBeTruthy();
    expect(screen.getByText('Awa Dossou')).toBeTruthy();

    // Ouvre la modale de paiement FedaPay pour le premier bénéficiaire (Brice Zinsou, dû 1500 FCFA)
    const payButtons = screen.getAllByRole('button', { name: /Payer via FedaPay/i });
    fireEvent.click(payButtons[0]);

    expect(await screen.findByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Confirmer le payout FedaPay/i }));

    await waitFor(() =>
      expect(mocks.sendViaFedaPay).toHaveBeenCalledWith(
        expect.objectContaining({
          beneficiary_id: 21,
          beneficiary_role: 'livreur',
          amount: 1500,
          channel: 'mtn_open',
          phone: '+22997112233',
        }),
      ),
    );

    expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/FDP-SBX-123456/));

    // Bascule vers l'onglet Historique FedaPay
    fireEvent.click(screen.getByRole('button', { name: /Historique FedaPay/i }));
    expect(await screen.findByText('FDP-SBX-123456')).toBeTruthy();
  });
});
