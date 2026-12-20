// Orchestre le rafraîchissement automatique silencieux (onglet visible, retour d’onglet, reconnexion réseau).
import { useEffect, useRef, useState } from 'react';
import {
  onGlobalRefresh,
  refreshState,
  subscribeRefreshState,
  requestRefresh,
  silentRefreshActive,
  backgroundRefreshActive,
  isBackgroundRefreshOrigin,
  type RefreshOrigin,
  type RefreshState,
} from '../services/refresh/refreshBus';

export const AUTO_REFRESH_MS = 60_000;
export const USER_IDLE_MS = 15_000;
const RESUME_AFTER_MS = 8_000;

const AUTH_ROUTE_PREFIXES = [
  '/connexion',
  '/inscription',
  '/mot-de-passe-oublie',
  '/reset-password',
  '/verification-2fa',
];

// Vérifie si l’écran courant est une page d’authentification où l’auto-refresh est inutile.
function isAuthRoute(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const pathname = window.location.pathname || '/';
  return AUTH_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

// Vérifie si le navigateur est connecté avant de lancer un rafraîchissement périodique.
function isNavigatorOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

// Vérifie si l’utilisateur est en train de saisir dans un champ ou a un modal/tiroir ouvert.
function isEditingOrInDialog(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement as HTMLElement | null;
  if (active) {
    const tag = active.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) return true;
    if (tag === 'INPUT') {
      const inputType = ((active as HTMLInputElement).type || 'text').toLowerCase();
      if (inputType !== 'button' && inputType !== 'submit' && inputType !== 'reset') return true;
    }
  }
  if (typeof document.querySelector === 'function') {
    if (document.querySelector('[role="dialog"], [aria-modal="true"], dialog[open]')) return true;
  }
  return false;
}

export interface GlobalRefreshSignal {
  tick: number;
  origin: RefreshOrigin | null;
  isBackground: boolean;
}

// Hook React useAutoRefresh : encapsule l’état et les effets associés.
export function useAutoRefresh(intervalMs: number = AUTO_REFRESH_MS, enabled = true): void {
  // Enregistre les écouteurs d’événements navigateur et les nettoie au démontage.
  useEffect(() => {
    if (!enabled) return;
    let hiddenAt: number | null = null;
    let lastActivityAt = 0;

    const markActivity = () => {
      lastActivityAt = Date.now();
    };

    const canAutoRun = () =>
      document.visibilityState === 'visible' && isNavigatorOnline() && !isAuthRoute();

    const isUserBusy = () =>
      isEditingOrInDialog() || (lastActivityAt > 0 && Date.now() - lastActivityAt < USER_IDLE_MS);

    const tick = () => {
      if (canAutoRun() && !isUserBusy()) void requestRefresh('auto');
    };

    const intervalId = window.setInterval(tick, intervalMs);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const absence = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = null;
      if (absence >= RESUME_AFTER_MS && canAutoRun() && !isEditingOrInDialog()) {
        void requestRefresh('auto');
      }
    };

    const onPageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted && canAutoRun() && !isEditingOrInDialog()) void requestRefresh('auto');
    };

    const onOnline = () => {
      if (!isAuthRoute() && !isEditingOrInDialog()) void requestRefresh('network');
    };

    const activityEvents = ['keydown', 'pointerdown', 'mousedown', 'touchstart', 'input', 'scroll', 'wheel'] as const;
    activityEvents.forEach((evt) => {
      window.addEventListener(evt, markActivity, { passive: true, capture: true });
    });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(intervalId);
      activityEvents.forEach((evt) => {
        window.removeEventListener(evt, markActivity, { capture: true });
      });
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onOnline);
    };
  }, [intervalMs, enabled]);
}

// Hook React useRefreshState : encapsule l’état et les effets associés.
export function useRefreshState(): RefreshState {
  const [state, setState] = useState<RefreshState>(() => refreshState());
  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => subscribeRefreshState(setState), []);
  return state;
}

// Hook React useGlobalRefreshListener : encapsule l’état et les effets associés.
export function useGlobalRefreshListener(listener: (origin: RefreshOrigin) => void | Promise<void>): void {
  const ref = useRef(listener);
  ref.current = listener;
  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => onGlobalRefresh((origin) => ref.current(origin)), []);
}

// Hook React useGlobalRefreshSignal : expose le compteur de tick et son origine exacte.
export function useGlobalRefreshSignal(): GlobalRefreshSignal {
  const [signal, setSignal] = useState<GlobalRefreshSignal>({
    tick: 0,
    origin: null,
    isBackground: false,
  });
  // Enregistre les écouteurs d’événements navigateur et les nettoie au démontage.
  useEffect(() => {
    const handler = (ev: Event) => {
      const origin = (ev as CustomEvent<{ origin?: RefreshOrigin }>).detail?.origin ?? 'manual';
      if (origin === 'realtime') return;
      setSignal((prev) => ({
        tick: prev.tick + 1,
        origin,
        isBackground: isBackgroundRefreshOrigin(origin),
      }));
    };
    window.addEventListener('tokpa:refresh', handler as EventListener);
    return () => window.removeEventListener('tokpa:refresh', handler as EventListener);
  }, []);
  return signal;
}

// Hook React useGlobalRefreshTick : encapsule l’état et les effets associés.
export function useGlobalRefreshTick(): number {
  return useGlobalRefreshSignal().tick;
}

export { silentRefreshActive, backgroundRefreshActive, requestRefresh };
export type { RefreshOrigin, RefreshState };
