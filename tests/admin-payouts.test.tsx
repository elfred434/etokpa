// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getUsers: vi.fn(),
  getZones: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  listBatches: vi.fn(),
  prepareBatch: vi.fn(),
  getBatch: vi.fn(),
  refreshBatch: vi.fn(),
  confirmBatch: vi.fn(),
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
vi.mock('../src/services/api', () => ({
  adminApi: {
    getUsers: (...args: unknown[]) => mocks.getUsers(...args),
    getZones: (...args: unknown[]) => mocks.getZones(...args),
  },
}));
vi.mock('../src/services/api/payouts', async () => {
  const actual = await vi.importActual<typeof import('../src/services/api/payouts')>('../src/services/api/payouts');
  return {
    ...actual,
    payrollApi: {
      getSettings: (...args: unknown[]) => mocks.getSettings(...args),
      updateSettings: (...args: unknown[]) => mocks.updateSettings(...args),
      listBatches: (...args: unknown[]) => mocks.listBatches(...args),
      prepareBatch: (...args: unknown[]) => mocks.prepareBatch(...args),
      getBatch: (...args: unknown[]) => mocks.getBatch(...args),
      refreshBatch: (...args: unknown[]) => mocks.refreshBatch(...args),
      confirmBatch: (...args: unknown[]) => mocks.confirmBatch(...args),
    },
  };
});
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: mocks.toastSuccess, error: mocks.toastError }),
}));

import AdminPayoutsPage from '../src/pages/admin/AdminPayoutsPage';

describe('AdminPayoutsPage — paie mensuelle par lot uniquement (connectée au backend)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('tokpa_lang', 'fr');
    vi.clearAllMocks();

    mocks.getSettings.mockResolvedValue({
      salary_livreur: 75000,
      salary_manager: 120000,
      payment_day: 28,
    });
    mocks.updateSettings.mockImplementation(async (payload) => payload);
    mocks.listBatches.mockResolvedValue({
      data: [
        {
          id: 10,
          period: '2026-12',
          scheduled_for: '2026-12-28',
          status: 'awaiting_confirmation',
          recipient_count: 2,
          total_amount: 195000,
          sent_count: 0,
          failed_count: 0,
        },
      ],
    });
    mocks.getBatch.mockResolvedValue({
      id: 10,
      period: '2026-12',
      scheduled_for: '2026-12-28',
      status: 'awaiting_confirmation',
      recipient_count: 2,
      total_amount: 195000,
      blocked_count: 0,
      items: [
        {
          id: 1,
          employee_name: 'Brice Zinsou',
          employee_email: 'brice@tokpa.bj',
          employee_role: 'livreur',
          amount: 75000,
          payout_phone: '••••2233',
          payout_operator: 'mtn_open',
          status: 'pending',
        },
        {
          id: 2,
          employee_name: 'Awa Dossou',
          employee_email: 'awa@tokpa.bj',
          employee_role: 'manager',
          amount: 120000,
          payout_phone: '••••5566',
          payout_operator: 'moov',
          status: 'pending',
        },
      ],
    });
    mocks.prepareBatch.mockResolvedValue({
      id: 10,
      period: '2026-12',
      scheduled_for: '2026-12-28',
      status: 'awaiting_confirmation',
      recipient_count: 2,
      total_amount: 195000,
      blocked_count: 0,
      items: [],
    });
    mocks.confirmBatch.mockResolvedValue({
      success: true,
      message: 'Lot confirmé. Les payouts FedaPay sont en cours de traitement.',
      data: { batch_id: 10, status: 'processing' },
    });

    mocks.getUsers.mockImplementation(async (params?: { role?: string }) => {
      if (params?.role === 'livreur') {
        return {
          data: [
            {
              id: 21,
              nom_complet: 'Brice Zinsou',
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
            email: 'awa@tokpa.bj',
            statut: 'actif',
            profil: { zone_id: 1, zone: { id: 1, nom: 'Cotonou Centre' } },
          },
        ],
        meta: { current_page: 1, last_page: 1, total: 1 },
      };
    });
    mocks.getZones.mockResolvedValue({ data: [{ id: 1, nom: 'Cotonou Centre' }] });
  });

  afterEach(() => cleanup());

  it('n’affiche aucun bouton de paiement individuel et gère uniquement les lots mensuels connectés au backend', async () => {
    render(<AdminPayoutsPage />);

    expect(await screen.findByText('2026-12')).toBeTruthy();

    // Aucun bouton de paiement unitaire ou de sélection manuelle ne doit exister
    expect(screen.queryByRole('button', { name: /Payer via FedaPay/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Payer la sélection/i })).toBeNull();

    // L'onglet Effectif éligible affiche les salaires fixes et le mode par lot sans bouton de paiement
    fireEvent.click(screen.getByRole('button', { name: /Effectif éligible/i }));
    expect(await screen.findByText('Brice Zinsou')).toBeTruthy();
    expect(screen.getByText('Awa Dossou')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Payer via FedaPay/i })).toBeNull();

    // Retour aux lots, ouverture des détails et confirmation sécurisée du lot complet
    fireEvent.click(screen.getByRole('button', { name: /Lots de Paie Mensuelle/i }));
    fireEvent.click(screen.getByRole('button', { name: /Détails/i }));
    await waitFor(() => expect(mocks.getBatch).toHaveBeenCalledWith(10));
    expect(screen.getByText('••••2233')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Confirmer & Exécuter la paie/i }));
    fireEvent.change(screen.getByLabelText(/Mot de passe administrateur/i), {
      target: { value: 'Tokpa2026!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Valider et lancer la paie/i }));

    await waitFor(() =>
      expect(mocks.confirmBatch).toHaveBeenCalledWith(10, {
        password: 'Tokpa2026!',
        confirmation_phrase: 'PAYER 2026-12',
        total_confirmation: 195000,
      }),
    );
  });

  it('affiche l’erreur backend 409 si on tente de préparer un lot avant le jour de paie configuré', async () => {
    mocks.prepareBatch.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { message: 'Configurez les salaires et attendez le jour de paiement configuré avant de préparer le lot.' },
      },
    });

    render(<AdminPayoutsPage />);
    await screen.findByText('2026-12');

    fireEvent.click(screen.getByRole('button', { name: /Préparer le lot du mois/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/Configurez les salaires et attendez le jour de paiement configuré avant de préparer le lot/i),
      ).toBeTruthy(),
    );
  });
});
