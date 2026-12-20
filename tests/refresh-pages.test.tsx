// @vitest-environment jsdom
/**
 * Tests d'intégration unitaires sur les pages corrigées :
 *  - LivreurMessagingPage : ne vide pas les messages et n'appelle getConversations
 *    qu'une seule fois lors d'un requestRefresh('auto').
 *  - NegotiationsPage : se rafraîchit sur requestRefresh('auto') sans flash de chargement.
 */
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import negotiationReducer from '../src/store/slices/negotiation/negotiationSlice';
import cartReducer from '../src/store/slices/cart/cartSlice';
import { LanguageProvider } from '../src/context/LanguageContext';
import { requestRefresh } from '../src/services/refresh/refreshBus';

const mocks = vi.hoisted(() => ({
  getConversations: vi.fn(),
  getMessages: vi.fn(),
  getProposals: vi.fn(),
}));

vi.mock('../src/services/api/livreur', () => ({
  livreurApi: {
    getConversations: (...a: unknown[]) => mocks.getConversations(...a),
    getMessages: (...a: unknown[]) => mocks.getMessages(...a),
    sendMessage: vi.fn(),
  },
}));
vi.mock('../src/services/api', () => ({
  negotiationApi: {
    getProposals: (...a: unknown[]) => mocks.getProposals(...a),
    respond: vi.fn(),
    submitProposal: vi.fn(),
    updateProposal: vi.fn(),
  },
}));
vi.mock('../src/services/realtime/echo', () => ({ windowEcho: () => null }));
vi.mock('../src/components/layout/livreur/LivreurLayout', () => ({
  default: ({ children }: { children?: ReactNode }) => createElement('div', { 'data-testid': 'livreur-layout' }, children),
}));
vi.mock('../src/components/layout/client/ClientNavbar', () => ({ default: () => createElement('nav') }));
vi.mock('../src/components/layout/client/ClientBottomNav', () => ({ default: () => createElement('nav') }));
vi.mock('../src/hooks/useAuthGuard', () => ({
  useAuthGuard: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock('../src/routes/authGuard', () => ({ currentUserId: () => 41 }));

import LivreurMessagingPage from '../src/pages/livreur/messagerie/LivreurMessagingPage';
import NegotiationsPage from '../src/pages/client/negociations/NegotiationsPage';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('tokpa_lang', 'fr');
  localStorage.setItem('tokpa_token', 'jwt');
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('LivreurMessagingPage — actualisation sans clignotement ni double appel', () => {
  it('conserve les messages affichés et appelle getConversations une seule fois par tick', async () => {
    mocks.getConversations.mockResolvedValue({
      data: [{ id: 10, order_id: 12, client: { nom_complet: 'Client #8' }, statut: 'ouvert' }],
    });
    mocks.getMessages.mockResolvedValue({
      data: [{ id: 1, sender_id: 8, contenu: 'Bonjour livreur !', created_at: '2026-11-16T10:00:00Z' }],
    });

    const rootRoute = createRootRoute();
    const pageRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/livreur/messagerie',
      validateSearch: (search: Record<string, unknown>) => ({ commande: Number(search.commande ?? 0) || undefined }),
      component: LivreurMessagingPage,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([pageRoute]),
      history: createMemoryHistory({ initialEntries: ['/livreur/messagerie?commande=12'] }),
    });

    render(createElement(LanguageProvider, null, createElement(RouterProvider, { router })));

    expect(await screen.findByText('Bonjour livreur !')).toBeTruthy();
    expect(mocks.getConversations).toHaveBeenCalledTimes(1);

    // Pendant l'actualisation suivante, getMessages reste en attente : le message déjà affiché NE DOIT PAS disparaître.
    let resolveNextMsgs!: (v: unknown) => void;
    mocks.getMessages.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNextMsgs = resolve;
        }),
    );

    await act(async () => {
      await requestRefresh('auto');
    });

    // Toujours visible pendant le rechargement, et getConversations appelé exactement 1 fois de plus (total 2, pas 3).
    expect(screen.getByText('Bonjour livreur !')).toBeTruthy();
    expect(mocks.getConversations).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveNextMsgs({
        data: [
          { id: 1, sender_id: 8, contenu: 'Bonjour livreur !', created_at: '2026-11-16T10:00:00Z' },
          { id: 2, sender_id: 8, contenu: 'Nouveau message', created_at: '2026-11-16T10:01:00Z' },
        ],
      });
    });

    expect(await screen.findByText('Nouveau message')).toBeTruthy();
  });
});

describe('NegotiationsPage — actualisation via bus global', () => {
  it('recharge les propositions sur requestRefresh("auto") sans repasser en squelette', async () => {
    mocks.getProposals
      .mockResolvedValueOnce({
        data: [
          {
            id: 1,
            product_id: 5,
            prix_propose: 1500,
            quantite: 1,
            statut: 'en_attente',
            created_at: new Date().toISOString(),
            product: { id: 5, nom: 'Tomate fraîche', prix: 2000, prix_minimum: 1200 },
          },
        ],
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: 1,
            product_id: 5,
            prix_propose: 1500,
            quantite: 1,
            statut: 'accepte',
            responded_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
            product: { id: 5, nom: 'Tomate fraîche', prix: 2000, prix_minimum: 1200 },
          },
        ],
      });

    const store = configureStore({ reducer: { negotiation: negotiationReducer, cart: cartReducer } });
    const rootRoute = createRootRoute();
    const pageRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/negociations',
      component: NegotiationsPage,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([pageRoute]),
      history: createMemoryHistory({ initialEntries: ['/negociations'] }),
    });

    render(
      createElement(
        Provider,
        { store },
        createElement(LanguageProvider, null, createElement(RouterProvider, { router })),
      ),
    );

    expect(await screen.findByText('Tomate fraîche')).toBeTruthy();
    expect(mocks.getProposals).toHaveBeenCalledTimes(1);

    await act(async () => {
      await requestRefresh('auto');
    });

    await waitFor(() => expect(mocks.getProposals).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Tomate fraîche')).toBeTruthy();
  });
});
