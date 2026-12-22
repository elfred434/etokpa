// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const routerMock = vi.hoisted(() => ({
  pathname: '/',
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to?: string }) => (
    <a href={to ?? '#'} {...rest}>
      {children}
    </a>
  ),
  redirect: (args: unknown) => args,
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => string }) =>
    select({ location: { pathname: routerMock.pathname } }),
}));

vi.mock('../src/context/LanguageContext', () => ({
  useLanguage: () => ({ language: 'fr' }),
}));

vi.mock('../src/components/shared/MIcon', () => ({
  default: ({ name }: { name: string }) => <span data-icon={name} aria-hidden="true" />,
}));

vi.mock('../src/components/system/SystemBridge', () => ({
  default: () => <div data-testid="system-bridge" />,
}));

import { extractApiError } from '../src/utils/apiError';
import { guardRoute } from '../src/routes/authGuard';
import {
  resetMaintenanceStoreForTests,
  setMaintenanceState,
} from '../src/services/maintenance/maintenanceStore';
import MaintenanceGate from '../src/components/system/MaintenanceGate';

describe('Mode maintenance global (MaintenanceGate & 503 handling)', () => {
  beforeEach(() => {
    localStorage.clear();
    routerMock.pathname = '/';
    resetMaintenanceStoreForTests();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, data: { active: false, message: '' } }),
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('extractApiError retourne le message de maintenance sur HTTP 503 au lieu de "Une erreur interne est survenue"', () => {
    const info = extractApiError({
      response: {
        status: 503,
        data: {
          success: false,
          maintenance: true,
          message: 'Maintenance programmée de 22h à 23h.',
        },
      },
    });
    expect(info.status).toBe(503);
    expect(info.message).toBe('Maintenance programmée de 22h à 23h.');
    expect(info.message).not.toContain('erreur interne');
  });

  it('affiche la page de maintenance quelle que soit l’URL tant que la maintenance est active', () => {
    setMaintenanceState({
      active: true,
      message: 'Mise à jour en cours sur TOKPa.',
    });

    for (const path of ['/', '/catalogue', '/produit/1', '/panier', '/profil', '/livreur', '/manager', '/nimporte-quoi']) {
      routerMock.pathname = path;
      const { unmount } = render(
        <MaintenanceGate>
          <div data-testid="app-content">Contenu normal</div>
        </MaintenanceGate>,
      );
      expect(screen.getByText('Le site est actuellement en maintenance')).toBeTruthy();
      expect(screen.getByText('Mise à jour en cours sur TOKPa.')).toBeTruthy();
      expect(screen.queryByTestId('app-content')).toBeNull();
      expect(screen.queryByTestId('system-bridge')).toBeNull();
      unmount();
    }
  });

  it('laisse /connexion et /admin/* (admin connecté) accessibles pendant la maintenance', () => {
    setMaintenanceState({
      active: true,
      message: 'Maintenance en cours.',
    });

    routerMock.pathname = '/connexion';
    const { unmount: unmountLogin } = render(
      <MaintenanceGate>
        <div data-testid="login-form">Connexion</div>
      </MaintenanceGate>,
    );
    expect(screen.getByTestId('login-form')).toBeTruthy();
    expect(screen.getByText(/Mode maintenance actif/i)).toBeTruthy();
    unmountLogin();

    localStorage.setItem('tokpa_token', 'tok');
    localStorage.setItem('tokpa_user', JSON.stringify({ role: 'admin' }));
    routerMock.pathname = '/admin/parametres';
    const { unmount: unmountAdmin } = render(
      <MaintenanceGate>
        <div data-testid="admin-settings">Admin Paramètres</div>
      </MaintenanceGate>,
    );
    expect(screen.getByTestId('admin-settings')).toBeTruthy();
    unmountAdmin();
  });

  it('guardRoute ne redirige pas /profil ou /livreur vers /connexion quand la maintenance est active', () => {
    setMaintenanceState({
      active: true,
      message: 'Maintenance en cours.',
    });
    expect(() =>
      guardRoute({
        location: { pathname: '/livreur', href: 'http://localhost/livreur' },
        preload: false,
      }),
    ).not.toThrow();
  });
});
