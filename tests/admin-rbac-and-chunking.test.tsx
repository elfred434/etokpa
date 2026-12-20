// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { fetchPagedChunks, findPagedItem } from '../src/utils/pagedFetch';
import { canAccess, pageRoles } from '../src/routes/authGuard';

let mockedRole = 'admin';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useRouterState: () => '/admin',
  redirect: vi.fn(),
}));

vi.mock('../src/context/LanguageContext', () => ({
  useLanguage: () => ({ language: 'fr', isFr: true, setLanguage: vi.fn() }),
}));

vi.mock('../src/components/shared/LogoutButton', () => ({
  default: () => <button type="button">Déconnexion</button>,
}));

vi.mock('../src/routes/authGuard', async () => {
  const actual = await vi.importActual<typeof import('../src/routes/authGuard')>('../src/routes/authGuard');
  return {
    ...actual,
    currentRole: () => mockedRole,
    currentUserName: () => 'Tester',
    useAuthRevision: () => 0,
  };
});

import AdminSidebar from '../src/components/layout/admin/AdminSidebar';

describe('AdminSidebar & authGuard DevOps RBAC', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('tokpa_lang', 'fr');
    mockedRole = 'admin';
  });

  afterEach(() => {
    cleanup();
  });

  it('masque la section DevOps aux admins simples mais affiche les menus métier', () => {
    mockedRole = 'admin';
    render(<AdminSidebar currentPath="/admin" />);

    expect(screen.getByText('Dashboard Global')).toBeTruthy();
    expect(screen.getByText('Catalogue & Produits')).toBeTruthy();
    expect(screen.getByText('Logs & Audit')).toBeTruthy();

    expect(screen.queryByText('DevOps & Core Engine')).toBeNull();
    expect(screen.queryByText('Console Système')).toBeNull();
    expect(screen.queryByText('BDD & Jobs')).toBeNull();
    expect(screen.queryByText('Clés API & Webhooks')).toBeNull();
    expect(screen.queryByText('Sécurité & Env')).toBeNull();
  });

  it('affiche la section DevOps uniquement pour le rôle super_admin', () => {
    mockedRole = 'super_admin';
    render(<AdminSidebar currentPath="/admin" />);

    expect(screen.getByText('DevOps & Core Engine')).toBeTruthy();
    expect(screen.getByText('Console Système')).toBeTruthy();
    expect(screen.getByText('BDD & Jobs')).toBeTruthy();
    expect(screen.getByText('Clés API & Webhooks')).toBeTruthy();
    expect(screen.getByText('Sécurité & Env')).toBeTruthy();
  });

  it('restreint les routes DevOps à super_admin dans authGuard', () => {
    for (const path of ['/admin/systeme', '/admin/bdd-jobs', '/admin/cles-api', '/admin/securite']) {
      expect(pageRoles(path)?.roles).toEqual(['super_admin']);
      expect(canAccess(path, 'admin')).toBe(false);
      expect(canAccess(path, 'super_admin')).toBe(true);
    }
    expect(canAccess('/admin', 'admin')).toBe(true);
    expect(canAccess('/admin/logs', 'admin')).toBe(true);
  });
});

describe('fetchPagedChunks & findPagedItem', () => {
  it('charge la page 1 puis les pages suivantes par lots parallèles et émet la progression', async () => {
    const requested: number[] = [];
    const chunks: Array<{ count: number; done: boolean }> = [];

    const result = await fetchPagedChunks<{ id: number }>(
      async (page) => {
        requested.push(page);
        return {
          data: [{ id: page * 10 + 1 }, { id: page * 10 + 2 }],
          meta: { current_page: page, last_page: 6, total: 12 },
        };
      },
      {
        batchSize: 4,
        onChunk: (rows, p) => chunks.push({ count: rows.length, done: p.done }),
      },
    );

    expect(requested).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.rows).toHaveLength(12);
    expect(result.total).toBe(12);
    expect(result.capped).toBe(false);
    expect(chunks).toEqual([
      { count: 2, done: false },
      { count: 10, done: false },
      { count: 12, done: true },
    ]);
  });

  it('s’arrête immédiatement avec findPagedItem dès que l’élément est trouvé', async () => {
    const requested: number[] = [];
    const found = await findPagedItem<{ id: number }>(
      async (page) => {
        requested.push(page);
        return {
          data: [{ id: page }],
          meta: { current_page: page, last_page: 20, total: 20 },
        };
      },
      (item) => item.id === 3,
      { batchSize: 4 },
    );

    expect(found).toEqual({ id: 3 });
    expect(requested).toEqual([1, 2, 3, 4, 5]);
  });
});
