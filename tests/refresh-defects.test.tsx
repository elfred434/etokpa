// @vitest-environment jsdom
/**
 * Tests unitaires dédiés aux défaillances corrigées du système d'actualisation :
 *  1. RefreshButton ne se verrouille pas sur auto-refresh et n'affiche pas un toast
 *     vert trompeur si un abonné / requête échoue ou si le navigateur est hors ligne.
 *  2. refreshBus prolonge silentRefreshActive() / backgroundRefreshActive() tant que
 *     les requêtes GET lancées pendant la fenêtre de rafraîchissement sont en vol.
 *  3. useAutoRefresh ignore les pages d'authentification et l'état hors ligne, et réagit à pageshow.
 *  4. emitRealtimeRefresh met à jour markRealtimeRefresh() (origin='realtime', lastRefreshAt).
 *  5. useLiveRows ignore les réponses obsolètes (course entre deux reload) et le démontage.
 */
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import RefreshButton from '../src/components/shared/RefreshButton';
import { useAutoRefresh } from '../src/hooks/useRefresh';
import { emitRealtimeRefresh } from '../src/hooks/useRealtimeNotifications';
import {
  backgroundRefreshActive,
  beginTrackedRefreshRequest,
  isLastRefreshBackground,
  markRefreshError,
  onGlobalRefresh,
  refreshState,
  requestRefresh,
  silentRefreshActive,
} from '../src/services/refresh/refreshBus';
import { useLiveRows } from '../src/services/api/useLiveRows';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('tokpa_lang', 'fr');
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  window.history.replaceState({}, '', '/catalogue');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Défaillances corrigées — RefreshButton & refreshBus', () => {
  it('ne verrouille ni ne fait tourner RefreshButton pendant un auto-refresh', async () => {
    let release: (() => void) | null = null;
    const off = onGlobalRefresh(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    render(createElement(RefreshButton));
    const bouton = screen.getByTestId('refresh-button') as HTMLButtonElement;

    let promesse!: Promise<void>;
    await act(async () => {
      promesse = requestRefresh('auto');
      await Promise.resolve();
    });

    try {
      expect(refreshState().busy).toBe(true);
      expect(refreshState().manualBusy).toBe(false);
      expect(bouton.disabled).toBe(false);
      expect(bouton.getAttribute('aria-busy')).toBe('false');
    } finally {
      release?.();
      await promesse;
      off();
    }
  });

  it("n'affiche pas de toast de succès si une erreur survient pendant le rafraîchissement manuel", async () => {
    const okSpy = vi.spyOn(toast, 'success');
    const errSpy = vi.spyOn(toast, 'error');
    const off = onGlobalRefresh(() => {
      markRefreshError();
      throw new Error('HTTP 500');
    });

    try {
      render(createElement(RefreshButton));
      fireEvent.click(screen.getByTestId('refresh-button'));

      await waitFor(() => expect(refreshState().manualBusy).toBe(false), { timeout: 2000 });
      expect(refreshState().hadError).toBe(true);
      expect(okSpy).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it("signale l'absence de connexion hors ligne sans lancer de faux rafraîchissement", () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const errSpy = vi.spyOn(toast, 'error');
    const okSpy = vi.spyOn(toast, 'success');
    const listener = vi.fn();
    const off = onGlobalRefresh(listener);

    try {
      render(createElement(RefreshButton));
      fireEvent.click(screen.getByTestId('refresh-button'));

      expect(listener).not.toHaveBeenCalled();
      expect(okSpy).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it('maintient silentRefreshActive et backgroundRefreshActive tant qu’une requête suivie est en vol (> 520 ms)', async () => {
    vi.useFakeTimers();
    let releaseRequest: (() => void) | null = null;
    const off = onGlobalRefresh(() => {
      releaseRequest = beginTrackedRefreshRequest();
    });

    const promesse = requestRefresh('auto');
    try {
      expect(isLastRefreshBackground()).toBe(true);

      // Après 600 ms (> MIN_SPINNER_MS=520), la requête suivie n'est pas finie : le mode silencieux reste actif.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(silentRefreshActive()).toBe(true);
      expect(backgroundRefreshActive()).toBe(true);

      // Fin de la requête suivie : le bus se termine proprement.
      releaseRequest?.();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      await promesse;

      expect(silentRefreshActive()).toBe(false);
      expect(backgroundRefreshActive()).toBe(false);
    } finally {
      releaseRequest?.();
      off();
    }
  });

  it('ignore un auto-refresh si un rafraîchissement est déjà en cours', async () => {
    let release: (() => void) | null = null;
    const appels: string[] = [];
    const off = onGlobalRefresh(
      (origin) =>
        new Promise<void>((resolve) => {
          appels.push(origin);
          release = resolve;
        }),
    );

    const p1 = requestRefresh('manual');
    await Promise.resolve();
    const p2 = requestRefresh('auto');
    await Promise.resolve();

    try {
      expect(appels).toEqual(['manual']);
    } finally {
      release?.();
      await Promise.all([p1, p2]);
      off();
    }
  });
});

describe('Défaillances corrigées — useAutoRefresh & temps réel', () => {
  it('ne lance pas de tick auto-refresh hors ligne ni sur /connexion, mais réagit à pageshow persisted', async () => {
    vi.useFakeTimers();
    const appels: string[] = [];
    const off = onGlobalRefresh((o) => {
      appels.push(o);
    });

    function Hote() {
      useAutoRefresh();
      return null;
    }
    render(createElement(Hote));

    try {
      // Hors ligne : aucun appel après 60 s
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(appels).toEqual([]);

      // En ligne mais sur /connexion : aucun appel après 60 s
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
      window.history.replaceState({}, '', '/connexion');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(appels).toEqual([]);

      // Retour sur /catalogue + événement BFCache pageshow (persisted: true)
      window.history.replaceState({}, '', '/catalogue');
      await act(async () => {
        const ev = new Event('pageshow') as PageTransitionEvent;
        Object.defineProperty(ev, 'persisted', { value: true });
        window.dispatchEvent(ev);
        await vi.advanceTimersByTimeAsync(800);
      });
      expect(appels).toEqual(['auto']);
    } finally {
      off();
    }
  });

  it('suspend l’auto-refresh quand l’utilisateur interagit, saisit dans un champ ou a un modal ouvert', async () => {
    vi.useFakeTimers();
    const appels: string[] = [];
    const off = onGlobalRefresh((o) => {
      appels.push(o);
    });

    function Hote() {
      useAutoRefresh();
      return createElement(
        'div',
        null,
        createElement('input', { 'data-testid': 'champ', type: 'text' }),
        createElement('div', { 'data-testid': 'modal-wrap' }),
      );
    }
    render(createElement(Hote));

    try {
      // 1. Interaction récente à t=50s (< 15s avant le tick de 60s) => tick ignoré
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50_000);
        window.dispatchEvent(new Event('pointerdown'));
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(appels).toEqual([]);

      // 2. Champ texte focalisé à t=120s => tick ignoré même sans événement récent
      const champ = screen.getByTestId('champ') as HTMLInputElement;
      champ.focus();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(appels).toEqual([]);
      champ.blur();

      // 3. Modal ouvert ([role="dialog"]) à t=180s => tick ignoré
      const modal = document.createElement('div');
      modal.setAttribute('role', 'dialog');
      document.body.appendChild(modal);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(appels).toEqual([]);
      modal.remove();

      // 4. Utilisateur inactif >= 15s, sans champ focalisé ni modal => reprise à t=240s
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(appels).toEqual(['auto']);
    } finally {
      off();
    }
  });

  it('emitRealtimeRefresh ciblé met à jour origin=realtime via markRealtimeRefresh', () => {
    emitRealtimeRefresh({ scope: 'orders' });
    expect(refreshState().origin).toBe('realtime');
    expect(refreshState().lastRefreshAt).toBeTypeOf('number');
  });
});

describe('Défaillances corrigées — useLiveRows anti-course', () => {
  it('ignore une réponse obsolète quand un rechargement plus récent a déjà abouti', async () => {
    let resolveSlow!: (v: unknown) => void;
    let resolveFast!: (v: unknown) => void;
    let call = 0;
    const fetcher = vi.fn(() => {
      call += 1;
      if (call === 1) return Promise.resolve({ data: [{ id: 1 }] });
      if (call === 2) return new Promise((r) => { resolveSlow = r; });
      return new Promise((r) => { resolveFast = r; });
    });

    let reloadFn!: () => Promise<void>;
    function Hote() {
      const { rows, reload } = useLiveRows(fetcher);
      reloadFn = reload;
      return createElement('span', { 'data-testid': 'row-id' }, String(rows[0]?.id ?? 'vide'));
    }

    render(createElement(Hote));
    await waitFor(() => expect(screen.getByTestId('row-id').textContent).toBe('1'));

    let pSlow!: Promise<void>;
    let pFast!: Promise<void>;
    await act(async () => {
      pSlow = reloadFn();
      pFast = reloadFn();
    });

    await act(async () => {
      resolveFast({ data: [{ id: 300 }] });
      await pFast;
    });
    expect(screen.getByTestId('row-id').textContent).toBe('300');

    // L'ancienne requête lente arrive ensuite : elle ne doit PAS écraser 300 par 200.
    await act(async () => {
      resolveSlow({ data: [{ id: 200 }] });
      await pSlow;
    });
    expect(screen.getByTestId('row-id').textContent).toBe('300');
  });
});
