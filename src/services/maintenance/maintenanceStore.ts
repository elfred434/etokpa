// État global du mode maintenance (synchronisé via /api/maintenance/status et réponses HTTP 503).
import { useSyncExternalStore } from 'react';
import { normalizeApiBaseUrl } from '../../utils/apiBaseUrl';

export interface MaintenanceState {
  active: boolean;
  message: string;
  checked: boolean;
}

const DEFAULT_MAINTENANCE_MESSAGE =
  'La plateforme est actuellement en maintenance. Veuillez réessayer plus tard.';

let state: MaintenanceState = {
  active: false,
  message: DEFAULT_MAINTENANCE_MESSAGE,
  checked: false,
};

let lastFetchAt = 0;
let inflightFetch: Promise<MaintenanceState> | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

export function subscribeMaintenance(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getMaintenanceSnapshot(): MaintenanceState {
  return state;
}

export function useMaintenanceState(): MaintenanceState {
  return useSyncExternalStore(subscribeMaintenance, getMaintenanceSnapshot, getMaintenanceSnapshot);
}

export function setMaintenanceState(next: { active: boolean; message?: string | null }): void {
  const cleanMsg =
    typeof next.message === 'string' && next.message.trim()
      ? next.message.trim()
      : DEFAULT_MAINTENANCE_MESSAGE;
  if (state.active === next.active && state.message === cleanMsg && state.checked) {
    return;
  }
  state = {
    active: Boolean(next.active),
    message: cleanMsg,
    checked: true,
  };
  lastFetchAt = Date.now();
  notify();
}

export function isMaintenanceExemptPath(pathname: string, isAdmin: boolean): boolean {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/connexion' || p === '/login' || p === '/verification-2fa') {
    return true;
  }
  if (isAdmin && (p === '/admin' || p.startsWith('/admin/'))) {
    return true;
  }
  return false;
}

export async function fetchMaintenanceStatus(force = false): Promise<MaintenanceState> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    state = { ...state, checked: true };
    return state;
  }
  const now = Date.now();
  if (!force && state.checked && now - lastFetchAt < 4000) {
    return state;
  }
  if (inflightFetch) return inflightFetch;

  inflightFetch = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
    try {
      const base = normalizeApiBaseUrl(import.meta.env?.VITE_API_BASE_URL);
      const res = await fetch(`${base}/maintenance/status`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller?.signal,
      });
      if (res.ok) {
        const json = (await res.json()) as {
          active?: boolean;
          message?: string;
          data?: { active?: boolean; message?: string };
        };
        const payload = json?.data ?? json;
        if (payload && typeof payload.active === 'boolean') {
          setMaintenanceState({
            active: payload.active,
            message: payload.message,
          });
          return state;
        }
      }
      state = { ...state, checked: true };
      lastFetchAt = Date.now();
      return state;
    } catch {
      state = { ...state, checked: true };
      lastFetchAt = Date.now();
      return state;
    } finally {
      if (timer !== null) clearTimeout(timer);
      inflightFetch = null;
    }
  })();

  return inflightFetch;
}

export async function ensureMaintenanceChecked(): Promise<MaintenanceState> {
  if (state.checked) return state;
  return fetchMaintenanceStatus(true);
}

export function resetMaintenanceStoreForTests(): void {
  state = {
    active: false,
    message: DEFAULT_MAINTENANCE_MESSAGE,
    checked: false,
  };
  lastFetchAt = 0;
  inflightFetch = null;
  notify();
}
