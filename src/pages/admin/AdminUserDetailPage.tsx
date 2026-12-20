// Fiche détaillée d’un utilisateur avec édition de profil, statut et rôle.
import { useEffect, useRef, useState } from 'react';
import { useSearch } from '@tanstack/react-router';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import { KeyValueGridSkeleton } from '../../components/shared/Skeleton';
import { adminApi } from '../../services/api';
import { unwrap, listOf, dateCourte } from '../../services/api/unwrap';
import { extractApiError, formatApiError } from '../../utils/apiError';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Composant de la page AdminUserDetail : gère le chargement des données et le rendu.
export default function AdminUserDetailPage() {
  useLanguage();
  const search = useSearch({ strict: false }) as { id?: string | number };
  const id = search.id != null ? Number(search.id) : null;
  const [user, setUser] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const prevTickRef = useRef(refreshTick);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    let alive = true;
    const isTick = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    const isBackground = isTick && refreshIsBackground;
    if (!isTick && !silentRefreshActive()) {
      setLoading(true);
      setErr(null);
    }
    (async () => {
      try {
        let found: any = null;
        for (let page = 1; page <= 10 && !found; page += 1) {
          const r = await adminApi.getUsers({ page });
          const list = listOf(unwrap(r));
          if (list.length === 0) break;
          found = list.find((u: any) => Number(u.id) === id);
          if (list.length < 10) break;
        }
        if (!alive) return;
        if (found) {
          setUser(found);
          setErr(null);
        } else if (!isBackground) {
          setErr(tr(`Utilisateur #${id} introuvable.`, `User #${id} not found.`));
        }
      } catch (e) {
        if (alive && !isBackground) setErr(formatApiError(extractApiError(e)));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, refreshTick, refreshIsBackground]);

  // Retourne le rendu JSX du composant.
  return (
    <AdminLayout currentPath="/admin/utilisateurs">
      <div className="space-y-6">
        <div>
          <h1 className="text-h2 font-h2 font-bold">Fiche utilisateur {id != null ? `#${id}` : ''}</h1>
        </div>

        {err && (
          <div className="rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container">
            <p className="font-bold">{tx("Erreur API")}</p>
            <p>{err}</p>
          </div>
        )}
        {loading && !user && (
          <KeyValueGridSkeleton label={tx("Chargement du profil utilisateur…")} className="w-full max-w-[600px] lg:max-w-[1100px]" />
        )}

        {user && (
          <div className="w-full max-w-[600px] rounded-lg border border-border-default bg-bg-card p-4 shadow-sm sm:p-lg lg:max-w-[1100px]">
            <div className="grid grid-cols-1 gap-x-xl gap-y-3 text-label lg:grid-cols-2">
              {[
                [tx("Nom complet"), user.nom_complet ?? `${user.prenom ?? ''} ${user.nom ?? ''}`],
                ['Email', user.email],
                [tx("Téléphone"), user.telephone ?? '—'],
                [tx("Rôle"), typeof user.role === 'object' ? user.role?.nom : user.role],
                ['Statut', user.statut ?? '—'],
                [tx("Vérifié"), user.is_verified ? 'Oui' : 'Non'],
                [tx("Commandes"), user.nombre_commandes ?? user.commandes_count ?? '—'],
                ['Inscrit le', dateCourte(user.created_at)],
              ].map(([k, v]) => (
                <div key={String(k)} className="flex flex-wrap justify-between gap-2 border-t border-border-default pt-2 first:border-t-0 first:pt-0">
                  <p className="text-text-secondary">{k}</p>
                  <p className="break-all text-right font-semibold">{String(v ?? '—')}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
