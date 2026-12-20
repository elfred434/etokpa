// Bus d’événements coordonnant les rafraîchissements manuels et silencieux dans toute l’application.
export type RefreshOrigin = 'manual' | 'auto' | 'network' | 'realtime';

export interface RefreshState {
  busy: boolean;
  manualBusy: boolean;
  lastRefreshAt: number | null;
  origin: RefreshOrigin | null;
  hadError: boolean;
}

type GlobalListener = (origin: RefreshOrigin) => void | Promise<void>;
type StateListener = (state: RefreshState) => void;

export const MIN_SPINNER_MS = 520;
const MAX_SETTLE_MS = 4000;

const listeners = new Set<GlobalListener>();
const stateListeners = new Set<StateListener>();

let busyCount = 0;
let manualBusyCount = 0;
let backgroundBusyCount = 0;
let lastRefreshAt: number | null = null;
let lastOrigin: RefreshOrigin | null = null;
let lastDispatchedOrigin: RefreshOrigin | null = null;
let lastHadError = false;
let currentRunHadError = false;
let silent = false;
let refreshGeneration = 0;

let trackedRequestCount = 0;
const trackedWaiters = new Set<() => void>();

// Vérifie si l’origine correspond à un rafraîchissement d’arrière-plan.
export function isBackgroundRefreshOrigin(origin: RefreshOrigin | null | undefined): boolean {
  return origin === 'auto' || origin === 'network';
}

// Helper refreshState : réalise le traitement métier associé.
export function refreshState(): RefreshState {
  return {
    busy: busyCount > 0,
    manualBusy: manualBusyCount > 0,
    lastRefreshAt,
    origin: lastOrigin,
    hadError: lastHadError,
  };
}

// Gère l’action utilisateur GlobalRefresh.
export function onGlobalRefresh(listener: GlobalListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Helper subscribeRefreshState : réalise le traitement métier associé.
export function subscribeRefreshState(listener: StateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

// Helper silentRefreshActive : réalise le traitement métier associé.
export function silentRefreshActive(): boolean {
  return silent;
}

// Helper backgroundRefreshActive : réalise le traitement métier associé.
export function backgroundRefreshActive(): boolean {
  return backgroundBusyCount > 0;
}

// Retourne l’origine du dernier tick de rafraîchissement lancé.
export function currentRefreshGeneration(): number {
  return refreshGeneration;
}

// Indique si le dernier rafraîchissement déclenché était un rafraîchissement d’arrière-plan.
export function isLastRefreshBackground(): boolean {
  return isBackgroundRefreshOrigin(lastDispatchedOrigin);
}

// Signale qu’une erreur API ou abonné est survenue pendant le rafraîchissement courant.
export function markRefreshError(): void {
  if (busyCount > 0) currentRunHadError = true;
}

// Enregistre une requête GET en cours lancée pendant une fenêtre de rafraîchissement.
export function beginTrackedRefreshRequest(): () => void {
  trackedRequestCount += 1;
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    trackedRequestCount = Math.max(0, trackedRequestCount - 1);
    if (trackedRequestCount === 0) {
      trackedWaiters.forEach((resolve) => resolve());
      trackedWaiters.clear();
    }
  };
}

// Helper markRealtimeRefresh : réalise le traitement métier associé.
export function markRealtimeRefresh(): void {
  lastRefreshAt = Date.now();
  lastOrigin = 'realtime';
  lastHadError = false;
  emitState();
}

// Helper emitState : réalise le traitement métier associé.
function emitState(): void {
  const state = refreshState();
  stateListeners.forEach((l) => {
    try {
      l(state);
    } catch {
    }
  });
}

// Helper sleep : réalise le traitement métier associé.
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

// Attend la fin des requêtes suivies, dans la limite d’un plafond temporel.
function waitTrackedRequests(maxWaitMs: number): Promise<void> {
  if (trackedRequestCount === 0 || maxWaitMs <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      trackedWaiters.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, maxWaitMs);
    trackedWaiters.add(finish);
  });
}

// Helper requestRefresh : réalise le traitement métier associé.
export async function requestRefresh(origin: RefreshOrigin = 'manual'): Promise<void> {
  if (typeof window === 'undefined') return;
  if (origin === 'auto' && busyCount > 0) return;

  const isBg = isBackgroundRefreshOrigin(origin);
  if (busyCount === 0) currentRunHadError = false;

  busyCount += 1;
  if (origin === 'manual') manualBusyCount += 1;
  if (isBg) backgroundBusyCount += 1;
  silent = true;
  lastDispatchedOrigin = origin;
  refreshGeneration += 1;
  const generation = refreshGeneration;
  emitState();
  const started = Date.now();

  try {
    try {
      window.dispatchEvent(
        new CustomEvent('tokpa:realtime-refresh', { detail: { scope: 'all', payload: { origin } } }),
      );
    } catch {
    }

    const tasks = [...listeners].map((listener) =>
      Promise.resolve()
        .then(() => listener(origin))
        .catch(() => {
          currentRunHadError = true;
        }),
    );
    try {
      window.dispatchEvent(new CustomEvent('tokpa:refresh', { detail: { origin, generation } }));
    } catch {
    }
    await Promise.race([Promise.all(tasks), sleep(MAX_SETTLE_MS)]);

    const restantMin = MIN_SPINNER_MS - (Date.now() - started);
    if (restantMin > 0) await sleep(restantMin);

    const restantMax = MAX_SETTLE_MS - (Date.now() - started);
    if (trackedRequestCount > 0 && restantMax > 0) {
      await waitTrackedRequests(restantMax);
    }
  } finally {
    busyCount = Math.max(0, busyCount - 1);
    if (origin === 'manual') manualBusyCount = Math.max(0, manualBusyCount - 1);
    if (isBg) backgroundBusyCount = Math.max(0, backgroundBusyCount - 1);
    silent = busyCount > 0;
    lastRefreshAt = Date.now();
    lastOrigin = origin;
    if (busyCount === 0) lastHadError = currentRunHadError;
    emitState();
  }
}
