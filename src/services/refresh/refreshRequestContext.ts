// Marque les requêtes Axios silencieuses afin d’éviter les alertes réseau intrusives.
interface RefreshAwareConfig {
  __tokpaBackgroundRefresh?: boolean;
  __tokpaReleaseTrackedRefresh?: () => void;
}

// Helper markBackgroundRefreshRequest : réalise le traitement métier associé.
export function markBackgroundRefreshRequest(config: object): void {
  (config as RefreshAwareConfig).__tokpaBackgroundRefresh = true;
}

// Attache un rappel de suivi sur la configuration Axios pour synchroniser la fin de requête.
export function attachRefreshTracker(config: object, release: () => void): void {
  (config as RefreshAwareConfig).__tokpaReleaseTrackedRefresh = release;
}

// Libère le suivi attaché à la configuration Axios lors de la réponse ou de l’erreur.
export function releaseRefreshTracker(errorOrResponse: unknown): void {
  const config = (errorOrResponse as { config?: RefreshAwareConfig } | null)?.config;
  config?.__tokpaReleaseTrackedRefresh?.();
}

// Vérifie la condition métier isBackgroundRefreshApiError.
export function isBackgroundRefreshApiError(error: unknown): boolean {
  const config = (error as { config?: RefreshAwareConfig } | null)?.config;
  return Boolean(config?.__tokpaBackgroundRefresh);
}
