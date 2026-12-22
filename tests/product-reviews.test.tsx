// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { Provider } from 'react-redux';

const mocks = vi.hoisted(() => ({
  getProduct: vi.fn(),
  listReviews: vi.fn(),
  createReview: vi.fn(),
  updateReview: vi.fn(),
  removeReview: vi.fn(),
  confirm: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to?: string }) => createElement('a', { href: to }, children),
  useNavigate: () => mocks.navigate,
  useSearch: () => ({}),
  useParams: () => ({ productId: '42' }),
  useRouterState: ({ select }: { select?: (s: { location: { pathname: string; search: Record<string, unknown> } }) => unknown }) => {
    const state = { location: { pathname: '/produit/42', search: {} } };
    return select ? select(state) : state;
  },
}));
vi.mock('../src/services/api', () => ({
  catalogApi: {
    getProduct: (...args: unknown[]) => mocks.getProduct(...args),
  },
  negotiationApi: {
    getProposals: vi.fn().mockResolvedValue({ data: [] }),
    createProposal: vi.fn(),
  },
}));
vi.mock('../src/services/api/reviews', () => ({
  MAX_REVIEW_IMAGES: 5,
  REVIEW_EDIT_WINDOW_MS: 5 * 60 * 1000,
  reviewsApi: {
    list: (...args: unknown[]) => mocks.listReviews(...args),
    create: (...args: unknown[]) => mocks.createReview(...args),
    update: (...args: unknown[]) => mocks.updateReview(...args),
    remove: (...args: unknown[]) => mocks.removeReview(...args),
  },
}));
vi.mock('../src/components/layout/client/ClientNavbar', () => ({
  default: () => createElement('div', { 'data-testid': 'client-navbar' }),
}));
vi.mock('../src/components/layout/client/ClientBottomNav', () => ({
  default: () => createElement('div', { 'data-testid': 'client-bottom-nav' }),
}));
vi.mock('../src/components/shared/AdminActionDialogs', () => ({
  adminDialogs: {
    confirm: (...args: unknown[]) => mocks.confirm(...args),
  },
}));
vi.mock('../src/hooks/useRefresh', () => ({
  useGlobalRefreshTick: () => 0,
  silentRefreshActive: () => false,
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: mocks.toastSuccess, error: mocks.toastError }),
}));

import { LanguageProvider } from '../src/context/LanguageContext';
import { store } from '../src/store';
import ProductPage from '../src/pages/client/fiche-produit/ProductPage';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('tokpa_lang', 'fr');
  vi.clearAllMocks();
  mocks.confirm.mockResolvedValue(true);
  mocks.getProduct.mockResolvedValue({
    data: {
      id: 42,
      nom: 'Tomates fraîches',
      description: 'Tomates rouges du marché',
      prix: 2000,
      prix_minimum: 1500,
      devise: 'XOF',
      disponible: true,
      avis_count: 1,
      note_moyenne: 4.0,
      categorie: { id: 1, nom: 'Légumes', slug: 'legumes' },
    },
  });
  mocks.listReviews.mockResolvedValue({
    data: [
      {
        id: 10,
        note: 4,
        commentaire: 'Très bonne qualité !',
        auteur: 'Afi Mensah',
        created_at: '2026-11-10T12:00:00Z',
        updated_at: '2026-11-10T12:00:00Z',
      },
    ],
    meta: { current_page: 1, last_page: 1, total: 1 },
  });
});

afterEach(() => cleanup());

describe('Product Reviews integration', () => {
  it('displays product rating summary and prompts guest to sign in on Avis tab', async () => {
    render(
      <Provider store={store}>
        <LanguageProvider>
          <ProductPage />
        </LanguageProvider>
      </Provider>,
    );

    const ratingBadge = await screen.findByText(/1 avis/i);
    expect(ratingBadge).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Avis \(1\)/i }));

    expect(await screen.findByText('Très bonne qualité !')).toBeTruthy();
    expect(screen.getByText('Afi Mensah')).toBeTruthy();
    expect(screen.getByText(/Connectez-vous avec votre compte client/i)).toBeTruthy();
  });

  it('allows an authenticated client to create, edit, and delete a review', async () => {
    localStorage.setItem('tokpa_token', 'client-jwt');
    localStorage.setItem('tokpa_user', JSON.stringify({ id: 7, prenom: 'Kossi', nom: 'Dossou', role: 'client' }));

    const createdReview = {
      id: 99,
      note: 5,
      commentaire: 'Livraison rapide et produits frais',
      auteur: 'Kossi Dossou',
      created_at: '2026-11-16T10:00:00Z',
      updated_at: '2026-11-16T10:00:00Z',
    };
    mocks.createReview.mockResolvedValue({ data: createdReview });
    mocks.updateReview.mockResolvedValue({
      data: { ...createdReview, note: 3, commentaire: 'Avis mis à jour', updated_at: '2026-11-16T11:00:00Z' },
    });
    mocks.removeReview.mockResolvedValue({ message: 'Avis supprimé.' });

    render(
      <Provider store={store}>
        <LanguageProvider>
          <ProductPage />
        </LanguageProvider>
      </Provider>,
    );

    await screen.findByRole('heading', { name: 'Tomates fraîches' });
    fireEvent.click(screen.getByRole('button', { name: /^Avis/i }));

    await screen.findByText('Laisser un avis');
    mocks.listReviews.mockResolvedValueOnce({
      data: [createdReview],
      meta: { current_page: 1, last_page: 1, total: 1 },
    });

    fireEvent.change(screen.getByPlaceholderText(/Partagez votre expérience/i), {
      target: { value: 'Livraison rapide et produits frais' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Publier mon avis/i }));

    await waitFor(() =>
      expect(mocks.createReview).toHaveBeenCalledWith('42', {
        note: 5,
        commentaire: 'Livraison rapide et produits frais',
      }),
    );

    expect(await screen.findByText('Votre avis')).toBeTruthy();
    // L'avis de l'utilisateur ne doit apparaître qu'une seule fois (pas de doublon dans la liste)
    expect(screen.getAllByText('Livraison rapide et produits frais')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    fireEvent.click(screen.getByRole('button', { name: 'Note 3 sur 5' }));
    fireEvent.change(screen.getByPlaceholderText(/Partagez votre expérience/i), {
      target: { value: 'Avis mis à jour' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() =>
      expect(mocks.updateReview).toHaveBeenCalledWith('42', 99, {
        note: 3,
        commentaire: 'Avis mis à jour',
      }),
    );

    expect(await screen.findAllByText('Avis mis à jour')).toHaveLength(1);
    mocks.listReviews.mockResolvedValueOnce({
      data: [],
      meta: { current_page: 1, last_page: 1, total: 0 },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }));

    await waitFor(() => expect(mocks.removeReview).toHaveBeenCalledWith('42', 99));
  });

  it('supports up to 5 images per review and enforces 5-minute edit lock + 403 handling', async () => {
    localStorage.setItem('tokpa_token', 'client-jwt');
    localStorage.setItem('tokpa_user', JSON.stringify({ id: 7, prenom: 'Kossi', nom: 'Dossou', role: 'client' }));

    // URL.createObjectURL mock pour jsdom
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock'), configurable: true });
      Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    }

    const files = [1, 2, 3, 4, 5, 6].map(
      (n) => new File([`img-${n}`], `photo-${n}.png`, { type: 'image/png' }),
    );
    const createdWithImages = {
      id: 105,
      note: 5,
      commentaire: 'Superbe qualité en photo',
      images: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
      can_edit: true,
      edit_deadline: new Date(Date.now() + 4 * 60_000).toISOString(),
      auteur: 'Kossi Dossou',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    mocks.createReview.mockResolvedValue({ data: createdWithImages });

    render(
      <Provider store={store}>
        <LanguageProvider>
          <ProductPage />
        </LanguageProvider>
      </Provider>,
    );

    await screen.findByRole('heading', { name: 'Tomates fraîches' });
    fireEvent.click(screen.getByRole('button', { name: /^Avis/i }));
    await screen.findByText('Laisser un avis');

    const fileInput = screen.getByLabelText(/Images de l’avis \(max 5\)/i) as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files } });
    // Limite à 5 images max avec toast d'avertissement
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/Maximum 5 images/i));
    expect(screen.getAllByText('5/5')).toHaveLength(2);

    mocks.listReviews.mockResolvedValueOnce({
      data: [createdWithImages],
      meta: { current_page: 1, last_page: 1, total: 1 },
    });

    fireEvent.change(screen.getByPlaceholderText(/Partagez votre expérience/i), {
      target: { value: 'Superbe qualité en photo' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Publier mon avis/i }));

    await waitFor(() =>
      expect(mocks.createReview).toHaveBeenCalledWith(
        '42',
        expect.objectContaining({
          note: 5,
          commentaire: 'Superbe qualité en photo',
          images: expect.arrayContaining([expect.any(File)]),
        }),
      ),
    );
    expect(mocks.createReview.mock.calls[0][1].images).toHaveLength(5);

    // Simule un retour 403 lors de la modification après expiration des 5 minutes
    expect(await screen.findByText('Votre avis')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));

    mocks.updateReview.mockRejectedValueOnce({
      response: { status: 403, data: { message: 'La période de modification de cet avis est expirée (5 minutes).' } },
    });
    mocks.listReviews.mockResolvedValueOnce({
      data: [{ ...createdWithImages, can_edit: false, edit_deadline: new Date(Date.now() - 60_000).toISOString() }],
      meta: { current_page: 1, last_page: 1, total: 1 },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/5 minutes/i)));
    expect(await screen.findByText(/Modification expirée \(5 min\)/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
  });
});
