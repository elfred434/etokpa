// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  // AdminParametresPage
  getMaintenance: vi.fn(),
  updateMaintenance: vi.fn(),
  getCommission: vi.fn(),
  updateCommission: vi.fn(),
  getBudgetExpiration: vi.fn(),
  updateBudgetExpiration: vi.fn(),
  getBudgetAutoAcceptance: vi.fn(),
  updateBudgetAutoAcceptance: vi.fn(),
  getMessageTemplates: vi.fn(),
  updateMessageTemplate: vi.fn(),
  broadcastEmail: vi.fn(),
  // Payroll + AdminPayoutsPage
  getUsers: vi.fn(),
  getOrders: vi.fn(),
  getZones: vi.fn(),
  listPayouts: vi.fn(),
  getPayrollSettings: vi.fn(),
  updatePayrollSettings: vi.fn(),
  listBatches: vi.fn(),
  prepareBatch: vi.fn(),
  getBatch: vi.fn(),
  refreshBatch: vi.fn(),
  confirmBatch: vi.fn(),
  // StaffPayoutProfileCard
  getStaffProfile: vi.fn(),
  updateStaffProfile: vi.fn(),
  getStaffHistory: vi.fn(),
  // Shared
  confirmDialog: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../src/context/LanguageContext', () => ({ useLanguage: () => ({ language: 'fr' }) }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to?: string }) => (
    <a href={to ?? '#'} {...rest}>
      {children}
    </a>
  ),
}));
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
  adminDialogs: { confirm: (...args: unknown[]) => mocks.confirmDialog(...args) },
}));
vi.mock('../src/services/api', () => ({
  adminApi: {
    getMaintenance: (...args: unknown[]) => mocks.getMaintenance(...args),
    updateMaintenance: (...args: unknown[]) => mocks.updateMaintenance(...args),
    getCommission: (...args: unknown[]) => mocks.getCommission(...args),
    updateCommission: (...args: unknown[]) => mocks.updateCommission(...args),
    getBudgetExpiration: (...args: unknown[]) => mocks.getBudgetExpiration(...args),
    updateBudgetExpiration: (...args: unknown[]) => mocks.updateBudgetExpiration(...args),
    getBudgetAutoAcceptance: (...args: unknown[]) => mocks.getBudgetAutoAcceptance(...args),
    updateBudgetAutoAcceptance: (...args: unknown[]) => mocks.updateBudgetAutoAcceptance(...args),
    getMessageTemplates: (...args: unknown[]) => mocks.getMessageTemplates(...args),
    updateMessageTemplate: (...args: unknown[]) => mocks.updateMessageTemplate(...args),
    broadcastEmail: (...args: unknown[]) => mocks.broadcastEmail(...args),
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
      sendViaFedaPay: vi.fn(),
    },
    payrollApi: {
      getSettings: (...args: unknown[]) => mocks.getPayrollSettings(...args),
      updateSettings: (...args: unknown[]) => mocks.updatePayrollSettings(...args),
      listBatches: (...args: unknown[]) => mocks.listBatches(...args),
      prepareBatch: (...args: unknown[]) => mocks.prepareBatch(...args),
      getBatch: (...args: unknown[]) => mocks.getBatch(...args),
      refreshBatch: (...args: unknown[]) => mocks.refreshBatch(...args),
      confirmBatch: (...args: unknown[]) => mocks.confirmBatch(...args),
    },
    staffPayoutApi: {
      getProfile: (...args: unknown[]) => mocks.getStaffProfile(...args),
      updateProfile: (...args: unknown[]) => mocks.updateStaffProfile(...args),
      getHistory: (...args: unknown[]) => mocks.getStaffHistory(...args),
    },
  };
});
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: mocks.toastSuccess, error: mocks.toastError }),
}));

import AdminParametresPage from '../src/pages/admin/AdminParametresPage';
import AdminPayoutsPage from '../src/pages/admin/AdminPayoutsPage';
import StaffPayoutProfileCard from '../src/components/settings/StaffPayoutProfileCard';

describe('Intégration frontend a328cf9 (Paramètres, Paie mensuelle, Self-service)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('tokpa_lang', 'fr');
    vi.clearAllMocks();
    mocks.confirmDialog.mockResolvedValue(true);

    mocks.getMaintenance.mockResolvedValue({ active: false, message: 'Plateforme opérationnelle' });
    mocks.updateMaintenance.mockResolvedValue({ active: true, message: 'Maintenance programmée' });
    mocks.getCommission.mockResolvedValue({ taux: 7.5 });
    mocks.updateCommission.mockResolvedValue({ taux: 8.5 });
    mocks.getBudgetExpiration.mockResolvedValue({ hours: 12 });
    mocks.updateBudgetExpiration.mockResolvedValue({ hours: 24 });
    mocks.getBudgetAutoAcceptance.mockResolvedValue({ enabled: true, minutes: 10 });
    mocks.updateBudgetAutoAcceptance.mockResolvedValue({ enabled: false, minutes: 15 });
    mocks.getMessageTemplates.mockResolvedValue({
      order_confirmed: {
        label: 'Confirmation de commande',
        content: 'Bonjour {client_name}, votre commande #{order_id} est confirmée.',
        variables: ['client_name', 'order_id'],
      },
    });
    mocks.updateMessageTemplate.mockResolvedValue({
      label: 'Confirmation de commande',
      content: 'Salut {client_name}, commande #{order_id} validée.',
      variables: ['client_name', 'order_id'],
    });
    mocks.broadcastEmail.mockResolvedValue({
      success: true,
      message: 'Diffusion mise en file.',
      data: { recipient_count: 14 },
    });

    mocks.getPayrollSettings.mockResolvedValue({
      salary_livreur: 75000,
      salary_manager: 120000,
      payment_day: 28,
    });
    mocks.updatePayrollSettings.mockResolvedValue({
      salary_livreur: 80000,
      salary_manager: 130000,
      payment_day: 25,
    });

    mocks.getUsers.mockResolvedValue({ data: [], meta: { current_page: 1, last_page: 1, total: 0 } });
    mocks.getOrders.mockResolvedValue({ data: [], meta: { current_page: 1, last_page: 1, total: 0 } });
    mocks.getZones.mockResolvedValue({ data: [] });
    mocks.listPayouts.mockResolvedValue({ rows: [], source: 'api' });

    const sampleBatch = {
      id: 10,
      period: '2026-11',
      scheduled_for: '2026-11-28',
      status: 'awaiting_confirmation',
      recipient_count: 2,
      total_amount: 195000,
      blocked_count: 0,
      sent_count: 0,
      failed_count: 0,
      items: [
        {
          id: 101,
          employee_name: 'Brice Zinsou',
          employee_email: 'brice@tokpa.bj',
          employee_role: 'livreur',
          amount: 75000,
          payout_phone: '••••2233',
          payout_operator: 'mtn_open',
          status: 'pending',
          provider_reference: null,
          failure_reason: null,
        },
      ],
    };

    mocks.listBatches.mockResolvedValue({ data: [sampleBatch], last_page: 1 });
    mocks.prepareBatch.mockResolvedValue(sampleBatch);
    mocks.getBatch.mockResolvedValue(sampleBatch);
    mocks.refreshBatch.mockResolvedValue(sampleBatch);
    mocks.confirmBatch.mockResolvedValue({
      success: true,
      message: 'Paie lancée.',
      data: { batch_id: 10, status: 'processing' },
    });

    mocks.getStaffProfile.mockResolvedValue({
      payout_phone: '••••2233',
      payout_operator: 'mtn_open',
      configured: true,
    });
    mocks.updateStaffProfile.mockResolvedValue({
      payout_phone: '••••9988',
      payout_operator: 'moov',
      configured: true,
    });
    mocks.getStaffHistory.mockResolvedValue({
      data: [
        {
          id: 7,
          amount: 75000,
          payout_operator: 'mtn_open',
          status: 'sent',
          provider_reference: 'FDP-PAY-007',
          batch: { id: 10, period: '2026-10', scheduled_for: '2026-10-28', status: 'completed' },
        },
      ],
      last_page: 1,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('AdminParametresPage sauvegarde les paramètres backend, valide les variables de modèle et diffuse un email', async () => {
    render(<AdminParametresPage />);

    await waitFor(() => expect(mocks.getMessageTemplates).toHaveBeenCalledTimes(1));

    // Sauvegarde globale (maintenance, commission, paie, négociation)
    fireEvent.change(screen.getByLabelText(/Commission globale/i), { target: { value: '8.5' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer les modifications/i }));

    await waitFor(() => expect(mocks.updateCommission).toHaveBeenCalledWith(8.5));
    expect(mocks.updateMaintenance).toHaveBeenCalled();
    expect(mocks.updatePayrollSettings).toHaveBeenCalled();
    expect(mocks.updateBudgetExpiration).toHaveBeenCalled();
    expect(mocks.updateBudgetAutoAcceptance).toHaveBeenCalled();

    // Validation des variables de template
    fireEvent.click(screen.getByRole('button', { name: /Modèles & Diffusion/i }));
    const tplTextarea = screen.getByLabelText(/Texte du modèle/i);
    fireEvent.change(tplTextarea, {
      target: { value: 'Bonjour {client_name}, #{order_id} {unknown_var}' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer ce modèle/i }));
    expect(mocks.updateMessageTemplate).not.toHaveBeenCalled();

    fireEvent.change(tplTextarea, {
      target: { value: 'Salut {client_name}, commande #{order_id} validée.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer ce modèle/i }));
    await waitFor(() =>
      expect(mocks.updateMessageTemplate).toHaveBeenCalledWith(
        'order_confirmed',
        'Salut {client_name}, commande #{order_id} validée.',
      ),
    );

    // Diffusion email globale
    fireEvent.change(screen.getByLabelText(/Objet de l’email/i), {
      target: { value: 'Info Marché Dantokpa' },
    });
    fireEvent.change(screen.getByLabelText(/Contenu du message/i), {
      target: { value: 'Livraisons prolongées jusqu’à 21h ce vendredi.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Diffuser aux utilisateurs actifs/i }));

    await waitFor(() =>
      expect(mocks.broadcastEmail).toHaveBeenCalledWith({
        subject: 'Info Marché Dantokpa',
        message: 'Livraisons prolongées jusqu’à 21h ce vendredi.',
      }),
    );
  });

  it('AdminPayoutsPage gère l’onglet Paie Mensuelle, les détails masqués et la confirmation sécurisée', async () => {
    render(<AdminPayoutsPage />);

    await waitFor(() => expect(mocks.listBatches).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Lots de Paie Mensuelle/i }));
    expect(screen.getByText('2026-11')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Détails/i }));
    await waitFor(() => expect(mocks.getBatch).toHaveBeenCalledWith(10));
    expect(screen.getByText('••••2233')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Confirmer & Exécuter la paie/i }));
    fireEvent.change(screen.getByLabelText(/Mot de passe administrateur/i), {
      target: { value: 'AdminSecret!2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Valider et lancer la paie/i }));

    await waitFor(() =>
      expect(mocks.confirmBatch).toHaveBeenCalledWith(10, {
        password: 'AdminSecret!2026',
        confirmation_phrase: 'PAYER 2026-11',
        total_confirmation: 195000,
      }),
    );
  });

  it('StaffPayoutProfileCard valide le numéro béninois, enregistre le wallet et affiche l’historique', async () => {
    render(<StaffPayoutProfileCard />);

    await waitFor(() => expect(mocks.getStaffProfile).toHaveBeenCalledTimes(1));
    expect(screen.getByText('2026-10')).toBeTruthy();
    expect(screen.getByText('FDP-PAY-007')).toBeTruthy();

    const phoneInput = screen.getByLabelText(/Numéro Mobile Money \(Bénin\)/i);
    const pwdInput = screen.getByLabelText(/Mot de passe actuel/i);
    const opSelect = screen.getByLabelText(/Opérateur/i);

    fireEvent.change(phoneInput, { target: { value: '1234' } });
    fireEvent.change(pwdInput, { target: { value: 'Secret123!' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer le wallet/i }));
    expect(mocks.updateStaffProfile).not.toHaveBeenCalled();

    fireEvent.change(phoneInput, { target: { value: '+22996009988' } });
    fireEvent.change(opSelect, { target: { value: 'moov' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer le wallet/i }));

    await waitFor(() =>
      expect(mocks.updateStaffProfile).toHaveBeenCalledWith({
        payout_phone: '+22996009988',
        payout_operator: 'moov',
        current_password: 'Secret123!',
      }),
    );
  });
});
