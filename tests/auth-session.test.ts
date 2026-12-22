import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REMEMBER_SESSION_TTL_MS,
  SESSION_EXPIRES_AT_KEY,
  applySessionDuration,
  canAccess,
  currentRole,
  currentUserName,
  guardRoute,
  hasSession,
  initialsOf,
  isPublicPath,
  pageRoles,
  postLoginTarget,
  rememberRedirect,
  rememberSessionUser,
  safeRedirect,
  saveRememberPreference,
} from '../src/routes/authGuard';

vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({ redirect: (args: unknown) => ({ redirected: args }) }));

describe('session and public paths', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('treats auth screens as public, including a trailing slash', () => {
    expect(isPublicPath('/connexion/')).toBe(true);
    expect(isPublicPath('/catalogue')).toBe(true);
    expect(isPublicPath('/produit/12')).toBe(true);
    expect(isPublicPath('/panier')).toBe(false);
    expect(hasSession()).toBe(false);
    localStorage.setItem('tokpa_token', 'tok');
    expect(hasSession()).toBe(true);
  });

  it('reads a role stored as a string or as an object', () => {
    // currentRole() exige une session ouverte (b4979d7) : sans jeton, un ancien
    // tokpa_user ne doit pas faire croire qu'on est connecté → token d'abord.
    localStorage.setItem('tokpa_token', 'tok');
    localStorage.setItem('tokpa_user', JSON.stringify({ role: 'livreur', prenom: 'Jean', nom: 'Kouassi' }));
    expect(currentRole()).toBe('livreur');
    expect(currentUserName()).toBe('Jean Kouassi');
    localStorage.setItem('tokpa_user', '{');
    expect(currentRole()).toBeNull();
    localStorage.setItem('tokpa_user', JSON.stringify({ role: { nom: 'manager' }, nom_complet: 'Awa Dossou' }));
    expect(currentRole()).toBe('manager');
    expect(currentUserName()).toBe('Awa Dossou');
  });

  it('builds initials', () => {
    expect(initialsOf('awa dossou')).toBe('AD');
    expect(initialsOf('   ')).toBe('?');
    expect(initialsOf(null, 'TK')).toBe('TK');
  });

  it('prefers updated prenom/nom over stale nom_complet and syncs rememberSessionUser', () => {
    localStorage.setItem('tokpa_token', 'tok');
    localStorage.setItem(
      'tokpa_user',
      JSON.stringify({ id: 13, prenom: 'Elfred', nom: 'K.', nom_complet: 'Elfred K.' }),
    );
    expect(currentUserName()).toBe('Elfred K.');

    rememberSessionUser({ prenom: 'Elfred', nom: 'D.' });
    expect(currentUserName()).toBe('Elfred D.');
    expect(initialsOf(currentUserName())).toBe('ED');
    expect(JSON.parse(localStorage.getItem('tokpa_user')!).nom_complet).toBe('Elfred D.');
  });
});

describe('redirect safety', () => {
  beforeEach(() => sessionStorage.clear());

  it('rejects external and auth-screen targets', () => {
    expect(safeRedirect('https://evil.test')).toBeNull();
    expect(safeRedirect('//evil.test')).toBeNull();
    expect(safeRedirect('/\\\\evil')).toBeNull();
    expect(safeRedirect('/connexion?next=1')).toBeNull();
    expect(safeRedirect('/panier?id=4')).toBe('/panier?id=4');
    expect(safeRedirect('/')).toBe('/');
  });

  it('remembers only a safe internal page', () => {
    rememberRedirect('/commandes/4');
    expect(sessionStorage.getItem('tokpa_redirect')).toBe('/commandes/4');
    rememberRedirect('https://evil.test');
    expect(sessionStorage.getItem('tokpa_redirect')).toBeNull();
  });

  it('returns to the saved page only when the role may open it', () => {
    sessionStorage.setItem('tokpa_redirect', '/admin/users');
    expect(postLoginTarget('admin')).toBe('/admin/users');
    sessionStorage.setItem('tokpa_redirect', '/admin/users');
    expect(postLoginTarget('client')).toBe('/');
    sessionStorage.setItem('tokpa_redirect', '/livreur/course');
    expect(postLoginTarget('livreur')).toBe('/livreur/course');
  });
});

describe('page roles and route guard', () => {
  beforeEach(() => localStorage.clear());

  it('assigns each space to the expected roles', () => {
    expect(pageRoles('/admin/logs')?.roles).toEqual(['admin', 'super_admin']);
    expect(pageRoles('/manager/stats')?.roles).toEqual(['manager', 'admin', 'super_admin']);
    expect(pageRoles('/livreur')?.roles).toEqual(['livreur']);
    expect(pageRoles('/panier')).toBeNull();
    expect(canAccess('/panier', 'admin')).toBe(true);
    expect(canAccess('/panier', 'manager')).toBe(true);
    expect(canAccess('/profil', null)).toBe(true);
    expect(pageRoles('/inconnue')).toBeNull();
    expect(canAccess('/', null)).toBe(true);
    expect(canAccess('/catalogue', 'livreur')).toBe(true);
    expect(canAccess('/manager', 'admin')).toBe(true);
    expect(canAccess('/manager', 'super_admin')).toBe(true);
    expect(canAccess('/manager', 'livreur')).toBe(false);
    expect(canAccess('/admin', 'manager')).toBe(false);
  });

  it('does nothing on a public page', () => {
    expect(() => guardRoute({ location: { pathname: '/', href: 'http://localhost/' }, preload: false })).not.toThrow();
  });

  it('sends a visitor to login and keeps the requested url', () => {
    expect(() => guardRoute({
      location: { pathname: '/panier', href: 'http://localhost:5173/panier?q=riz' },
      preload: true,
    })).toThrow(expect.objectContaining({
      redirected: expect.objectContaining({ to: '/connexion', search: { redirect: '/panier?q=riz' } }),
    }));
  });

  it('sends a wrong role back to its workspace', () => {
    localStorage.setItem('tokpa_token', 'tok');
    localStorage.setItem('tokpa_user', JSON.stringify({ role: 'client' }));
    expect(() => guardRoute({
      location: { pathname: '/admin', href: 'http://localhost:5173/admin' },
      preload: true,
    })).toThrow(expect.objectContaining({
      redirected: expect.objectContaining({ to: '/' }),
    }));
  });

  it('aligns remember-me session duration to 30 days and clears expired sessions', () => {
    const now = 1_700_000_000_000;
    saveRememberPreference(true, 'client@tokpa.bj');
    const exp = applySessionDuration(now);
    expect(exp).toBe(now + REMEMBER_SESSION_TTL_MS);
    expect(localStorage.getItem('tokpa_remember_email')).toBe('client@tokpa.bj');

    localStorage.setItem('tokpa_token', 'tok');
    localStorage.setItem(SESSION_EXPIRES_AT_KEY, String(Date.now() + 60_000));
    expect(hasSession()).toBe(true);

    localStorage.setItem(SESSION_EXPIRES_AT_KEY, String(Date.now() - 1000));
    expect(hasSession()).toBe(false);
    expect(localStorage.getItem('tokpa_token')).toBeNull();
  });

  it('restricts /admin/payouts to admin and super_admin', () => {
    expect(canAccess('/admin/payouts', 'admin')).toBe(true);
    expect(canAccess('/admin/payouts', 'super_admin')).toBe(true);
    expect(canAccess('/admin/payouts', 'manager')).toBe(false);
    expect(canAccess('/admin/payouts', 'livreur')).toBe(false);
  });
});
