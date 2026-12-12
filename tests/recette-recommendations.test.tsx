// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { LanguageProvider } from '../src/context/LanguageContext';
import { store } from '../src/store';
import { add, clear } from '../src/store/slices/cart/cartSlice';

const mocks = vi.hoisted(() => ({
  getLandmarks: vi.fn(),
  getZones: vi.fn(),
  createLandmark: vi.fn(),
  deleteLandmark: vi.fn(),
  getProfile: vi.fn(),
  updateProfile: vi.fn(),
  getOrders: vi.fn(),
  getOrder: vi.fn(),
  getDashboard: vi.fn(),
  listMine: vi.fn(),
  getProducts: vi.fn(),
  getProposals: vi.fn(),
  getCart: vi.fn(),
  getPayment: vi.fn(),
  initPayment: vi.fn(),
  downloadPaymentsHistoryPdf: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  navigate: vi.fn(),
  searchParams: {} as Record<string, unknown>,
}));

vi.mock('../src/services/api', () => ({
  landmarksApi: {
    getLandmarks: (...a: unknown[]) => mocks.getLandmarks(...a),
    createLandmark: (...a: unknown[]) => mocks.createLandmark(...a),
    deleteLandmark: (...a: unknown[]) => mocks.deleteLandmark(...a),
  },
  catalogApi: {
    getZones: (...a: unknown[]) => mocks.getZones(...a),
    getProducts: (...a: unknown[]) => mocks.getProducts(...a),
  },
  authApi: {
    getProfile: (...a: unknown[]) => mocks.getProfile(...a),
    updateProfile: (...a: unknown[]) => mocks.updateProfile(...a),
    getDashboard: (...a: unknown[]) => mocks.getDashboard(...a),
    changePassword: vi.fn(),
    logout: vi.fn(),
  },
  ordersApi: {
    getOrders: (...a: unknown[]) => mocks.getOrders(...a),
    getOrder: (...a: unknown[]) => mocks.getOrder(...a),
  },
  paymentsApi: {
    listMine: (...a: unknown[]) => mocks.listMine(...a),
    getPayment: (...a: unknown[]) => mocks.getPayment(...a),
    initPayment: (...a: unknown[]) => mocks.initPayment(...a),
  },
  negotiationApi: {
    getProposals: (...a: unknown[]) => mocks.getProposals(...a),
  },
  cartApi: {
    getCart: (...a: unknown[]) => mocks.getCart(...a),
  },
  adminApi: {
    getUsers: vi.fn(),
  },
  readCreatedOrder: vi.fn(),
}));

vi.mock('../src/services/receipts/receiptPdf', async () => {
  const real = await vi.importActual<typeof import('../src/services/receipts/receiptPdf')>(
    '../src/services/receipts/receiptPdf',
  );
  return {
    ...real,
    downloadPaymentsHistoryPdf: (...a: unknown[]) => mocks.downloadPaymentsHistoryPdf(...a),
  };
});

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to?: string; [k: string]: unknown }) => (
    <a href={to} {...rest}>{children}</a>
  ),
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.searchParams,
  useLocation: () => ({ pathname: '/profil' }),
  useRouterState: () => undefined,
}));

vi.mock('../src/components/layout/client/ClientNavbar', () => ({ default: () => <nav /> }));
vi.mock('../src/components/layout/client/ClientBottomNav', () => ({ default: () => <nav /> }));
vi.mock('../src/hooks/useRefresh', () => ({
  useGlobalRefreshTick: () => 0,
  silentRefreshActive: () => false,
  backgroundRefreshActive: () => false,
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: (...a: unknown[]) => mocks.toastSuccess(...a),
    error: (...a: unknown[]) => mocks.toastError(...a),
  }),
}));

import { samePhoneNumber, validatePhoneNumber } from '../src/utils/phoneValidation';
import { formatSimpleApiError } from '../src/utils/apiError';
import ProfileLandmarks from '../src/components/client/profil/ProfileLandmarks';
import ProfilePage from '../src/pages/client/profil/ProfilePage';
import ConfirmationPage from '../src/pages/client/confirmation-commande/ConfirmationPage';
import PaymentsPanel from '../src/components/payments/PaymentsPanel';
import CartPage from '../src/pages/client/panier/CartPage';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('tokpa_lang', 'fr');
  localStorage.setItem('tokpa_token', 'tokpa-test-jwt');
  localStorage.setItem('tokpa_user', JSON.stringify({ id: 7, role: 'client', nom_complet: 'Awa Client' }));
  mocks.searchParams = {};
  store.dispatch(clear());
  vi.clearAllMocks();

  mocks.getZones.mockResolvedValue({ data: [{ id: 1, nom: 'Cadjèhoun', km_prix: 500 }] });
  mocks.getLandmarks.mockResolvedValue([]);
  mocks.getOrders.mockResolvedValue({ data: [] });
  mocks.getOrder.mockResolvedValue({ data: { id: 42, montant_total: 2500, statut: 'en_attente' } });
  mocks.getDashboard.mockResolvedValue({ commandes: 0 });
  mocks.listMine.mockResolvedValue({ data: [] });
  mocks.getProducts.mockResolvedValue({ data: [] });
  mocks.getProposals.mockResolvedValue({ data: [] });
  mocks.getCart.mockResolvedValue({ data: { items: [] } });
  mocks.getProfile.mockResolvedValue({
    data: {
      id: 7,
      prenom: 'Awa',
      nom: 'Client',
      nom_complet: 'Awa Client',
      email: 'awa@tokpa.bj',
      telephone: '+22997001122',
      role: 'client',
      profil: { favoris: [] },
    },
  });
});

afterEach(() => cleanup());

describe('Recommandations du cahier de recette', () => {
  it('TOK-03-03 : rejette le numéro invalide +22950177541851 et accepte les formats Bénin valides', () => {
    expect(validatePhoneNumber('+22950177541851').valid).toBe(false);
    expect(validatePhoneNumber('+22997001122').valid).toBe(true);
    expect(validatePhoneNumber('+2290197001122').valid).toBe(true);
  });

  it('TOK-01-02 / TOK-07-02 : simplifie les messages API en français simple sans code statut', () => {
    const emailErr = formatSimpleApiError({
      response: {
        status: 422,
        data: {
          message: 'The given data was invalid.',
          errors: { email: ['The email has already been taken.'] },
        },
      },
    });
    expect(emailErr).toContain('Cette adresse e-mail est déjà utilisée.');
    expect(emailErr).not.toContain('422');
    expect(emailErr).not.toContain('HTTP');

    const minPriceErr = formatSimpleApiError({
      response: {
        status: 422,
        data: {
          message: 'Validation failed',
          errors: { prix_minimum: ['The prix minimum must be less than or equal to prix.'] },
        },
      },
    });
    expect(minPriceErr).toContain('Prix minimum');
    expect(minPriceErr).toContain('inférieur ou égal au prix');
  });

  it('TOK-03-01 : ProfileLandmarks limite l’aperçu à 3 repères et ouvre une modale avec recherche', async () => {
    mocks.getLandmarks.mockResolvedValue([
      { id: 1, nom: 'Maison', description: 'Portail vert', zone_id: 1 },
      { id: 2, nom: 'Bureau', description: 'Immeuble A', zone_id: 1 },
      { id: 3, nom: 'Pharmacie', description: 'Angle rue 4', zone_id: 1 },
      { id: 4, nom: 'Stade', description: 'Entrée Nord', zone_id: 1 },
    ]);

    render(<ProfileLandmarks />);
    expect(await screen.findByText('Maison')).toBeTruthy();
    expect(screen.queryByText('Stade')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Voir plus/i }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Stade');

    fireEvent.change(screen.getByPlaceholderText(/Rechercher un point de repère/i), {
      target: { value: 'Stade' },
    });
    expect(dialog.textContent).toContain('Stade');
    expect(dialog.textContent).not.toContain('Maison');
  });

  it('TOK-03-01 / TOK-03-03 / TOK-03-05 : ProfilePage affiche le téléphone, bloque un numéro invalide et affiche Mes favoris', async () => {
    mocks.getProfile.mockResolvedValue({
      data: {
        id: 7,
        prenom: 'Awa',
        nom: 'Client',
        nom_complet: 'Awa Client',
        email: 'awa@tokpa.bj',
        telephone: '+22997001122',
        role: 'client',
        profil: { favoris: [{ id_produit: 12 }] },
      },
    });
    mocks.getProducts.mockResolvedValue({
      data: [{ id: 12, nom: 'Gombo frais', prix: 750, image_url: null }],
    });

    render(
      <LanguageProvider>
        <ProfilePage />
      </LanguageProvider>,
    );

    expect(await screen.findByText('+22997001122')).toBeTruthy();
    expect(await screen.findByText('Gombo frais')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    const telInput = await screen.findByDisplayValue('+22997001122');
    fireEvent.change(telInput, { target: { value: '+22950177541851' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(mocks.updateProfile).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalled();
  });

  it('TOK-17-01 / TOK-17-02 : ConfirmationPage propose Payer / Réessayer quand le paiement est en attente ou échoué', async () => {
    mocks.getOrders.mockResolvedValue({ data: [{ id: 88 }] });
    mocks.getOrder.mockResolvedValue({
      data: {
        id: 88,
        montant_total: 4500,
        landmark: { nom: 'Étoile Rouge', zone: { id: 1, nom: 'Cadjèhoun' } },
        payment: { id: 301, fedapay_ref: 'FEDA-88' },
      },
    });
    mocks.getPayment.mockResolvedValue({ data: { id: 301, statut: 'echoue' } });
    mocks.initPayment.mockResolvedValue({
      payment: { id: 302, statut: 'en_attente' },
      redirect_url: 'https://sandbox-checkout.fedapay.com/retry-token',
    });

    render(
      <LanguageProvider>
        <ConfirmationPage />
      </LanguageProvider>,
    );

    const retryBtn = await screen.findByRole('button', { name: /Réessayer le paiement/i });
    expect(screen.getByText('Paiement refusé')).toBeTruthy();
    fireEvent.click(retryBtn);
    await waitFor(() => expect(mocks.initPayment).toHaveBeenCalledWith({ order_id: 88 }, expect.any(String)));
  });

  it('TOK-18-02 : PaymentsPanel affiche Exporter PDF à côté de Exporter CSV', async () => {
    mocks.listMine.mockResolvedValue({
      data: [
        {
          id: 10,
          order_id: 42,
          client_id: 7,
          montant: 2500,
          methode: 'fedapay',
          statut: 'en_attente',
          fedapay_ref: 'REF-10',
        },
      ],
    });

    render(
      <LanguageProvider>
        <PaymentsPanel source="mine" title="Mes paiements" />
      </LanguageProvider>,
    );

    const pdfBtn = await screen.findByRole('button', { name: /Exporter PDF/i });
    expect(screen.getByRole('button', { name: /Exporter CSV/i })).toBeTruthy();
    fireEvent.click(pdfBtn);
    expect(mocks.downloadPaymentsHistoryPdf).toHaveBeenCalledTimes(1);
  });

  it('TOK-13-04 : CartPage gère une zone sans tarif sans afficher NaN', async () => {
    mocks.getZones.mockResolvedValue({
      data: [{ id: 9, nom: 'Zone sans tarif', km_prix: null, points_repere: [] }],
    });
    store.dispatch(
      add({
        product: { id: 10, nom: 'Riz parfumé', prix: 2000, stock: 5, disponible: true } as never,
        quantity: 1,
      }),
    );

    render(
      <Provider store={store}>
        <LanguageProvider>
          <CartPage />
        </LanguageProvider>
      </Provider>,
    );

    expect(await screen.findByText(/Tarif de la zone non défini/i)).toBeTruthy();
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it('Sync backend abaf833 : vérifie les préfixes béninois autorisés et normalise 22961000100 vers +2290161000100', () => {
    expect(validatePhoneNumber('+2290161000100').valid).toBe(true);
    expect(validatePhoneNumber('+2290112345678').valid).toBe(false);
    expect(validatePhoneNumber('22961000100', { beninPrefix01: true })).toEqual({
      valid: true,
      normalized: '+2290161000100',
    });
    expect(samePhoneNumber('22961000100', '+229 61 00 01 00')).toBe(true);
  });

  it('Sync backend abaf833 : modifier seulement l’e-mail avec téléphone 22961000100 n’envoie pas telephone et signale si le serveur conserve l’ancien e-mail', async () => {
    mocks.getProfile.mockResolvedValue({
      data: {
        id: 4,
        prenom: 'Elfred',
        nom: 'K.',
        nom_complet: 'Elfred K.',
        email: 'elfred434@gmail.com',
        telephone: '22961000100',
        role: 'super_admin',
        profil: { favoris: [] },
      },
    });
    mocks.updateProfile.mockResolvedValue({
      success: true,
      data: {
        id: 4,
        prenom: 'Elfred',
        nom: 'K.',
        email: 'elfred434@gmail.com',
        telephone: '22961000100',
      },
    });

    render(
      <LanguageProvider>
        <ProfilePage />
      </LanguageProvider>,
    );

    expect(await screen.findByText('22961000100')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    const emailInput = await screen.findByDisplayValue('elfred434@gmail.com');
    fireEvent.change(emailInput, { target: { value: 'nouveau@tokpa.bj' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(mocks.updateProfile).toHaveBeenCalledTimes(1));
    const sentPayload = mocks.updateProfile.mock.calls[0]![0] as Record<string, unknown>;
    expect(sentPayload).not.toHaveProperty('telephone');
    expect(sentPayload.email).toBe('nouveau@tokpa.bj');
    expect(mocks.toastError).toHaveBeenCalledWith(
      expect.stringContaining('modification de l’adresse e-mail n’est pas encore prise en charge'),
    );
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });
});
