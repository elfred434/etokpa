// Gestion centralisée et réactive des produits favoris (localStorage + synchronisation profil API).
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { authApi } from '../api';
import { currentUserId, hasSession } from '../../routes/authGuard';
import { tx } from '../../i18n/tx';

const FAVORITES_EVENT = 'tokpa:favorites-changed';

function storageKey(): string {
  const uid = currentUserId();
  return uid ? `tokpa_favorites_${uid}` : 'tokpa_favorites_guest';
}

export function extractFavoriteIdsFromProfile(profile: unknown): number[] | null {
  if (!profile || typeof profile !== 'object') return null;
  const p = profile as Record<string, unknown>;
  const profil = (p.profil && typeof p.profil === 'object' ? p.profil : null) as Record<string, unknown> | null;
  const raw = Array.isArray(profil?.favoris)
    ? profil.favoris
    : Array.isArray(p.favoris)
      ? p.favoris
      : null;
  if (!raw) return null;

  const ids: number[] = [];
  for (const item of raw) {
    if (typeof item === 'number' && Number.isInteger(item) && item > 0) {
      ids.push(item);
    } else if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>;
      const pid = Number(row.id_produit ?? row.product_id ?? row.id);
      if (Number.isInteger(pid) && pid > 0) ids.push(pid);
    }
  }
  return Array.from(new Set(ids));
}

export function readFavoriteIds(): number[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)),
    );
  } catch {
    return [];
  }
}

export function writeFavoriteIds(ids: number[]): void {
  const unique = Array.from(new Set(ids.filter((n) => Number.isInteger(n) && n > 0)));
  try {
    localStorage.setItem(storageKey(), JSON.stringify(unique));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FAVORITES_EVENT, { detail: unique }));
  }
}

export function syncFavoritesFromProfile(profile: unknown): number[] | null {
  const ids = extractFavoriteIdsFromProfile(profile);
  if (ids !== null) {
    writeFavoriteIds(ids);
  }
  return ids;
}

export async function toggleFavoriteProduct(productId: number, productName?: string): Promise<boolean> {
  const id = Number(productId);
  if (!Number.isInteger(id) || id <= 0) return false;

  const current = readFavoriteIds();
  const exists = current.includes(id);
  const next = exists ? current.filter((x) => x !== id) : [...current, id];
  writeFavoriteIds(next);

  toast.success(
    exists
      ? tx(productName ? `« ${productName} » retiré des favoris` : 'Retiré des favoris')
      : tx(productName ? `« ${productName} » ajouté aux favoris` : 'Ajouté aux favoris'),
    { id: `tokpa-fav-${id}` },
  );

  if (hasSession()) {
    try {
      await authApi.updateProfile({ favoris: next });
    } catch {
      // Conservation locale en cas d'indisponibilité réseau temporaire
    }
  }

  return !exists;
}

export function useFavorites() {
  const [ids, setIds] = useState<number[]>(() => readFavoriteIds());

  useEffect(() => {
    const sync = () => setIds(readFavoriteIds());
    window.addEventListener(FAVORITES_EVENT, sync);
    window.addEventListener('tokpa:auth-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(FAVORITES_EVENT, sync);
      window.removeEventListener('tokpa:auth-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return {
    favoriteIds: ids,
    isFavorite: (productId: number) => ids.includes(Number(productId)),
    toggleFavorite: (productId: number, productName?: string) => toggleFavoriteProduct(productId, productName),
  };
}
