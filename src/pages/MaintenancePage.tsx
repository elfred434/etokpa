// Page plein écran affichée lorsque la plateforme est en mode maintenance.
import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import MIcon from '../components/shared/MIcon';
import { useLanguage } from '../context/LanguageContext';
import { tr } from '../i18n/tx';
import { isAdminRole } from '../routes/authGuard';
import { fetchMaintenanceStatus } from '../services/maintenance/maintenanceStore';

export default function MaintenancePage({ message }: { message: string }) {
  useLanguage();
  const [checking, setChecking] = useState(false);
  const adminLoggedIn = isAdminRole();

  const handleRefresh = async () => {
    if (checking) return;
    setChecking(true);
    try {
      await fetchMaintenanceStatus(true);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-bg-app text-text-main flex flex-col items-center justify-center p-lg font-body">
      <div className="w-full max-w-[540px] rounded-2xl border border-border-default bg-bg-card p-xl shadow-xl text-center space-y-6">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl bg-amber-light text-amber-text shadow-sm">
          <MIcon name="construction" className="text-[44px]" />
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-light px-3 py-1 font-micro text-micro font-bold uppercase tracking-wider text-amber-text">
            <span className="h-2 w-2 rounded-full bg-amber animate-pulse" />
            {tr('Maintenance en cours', 'Maintenance in progress')}
          </span>
          <h1 className="font-h1 text-h1 font-bold text-text-main">
            {tr('Le site est actuellement en maintenance', 'Site currently under maintenance')}
          </h1>
          <p className="font-body text-body text-text-secondary leading-relaxed">
            {message ||
              tr(
                'La plateforme est actuellement en maintenance. Veuillez réessayer plus tard.',
                'The platform is currently under maintenance. Please try again later.',
              )}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-2 rounded-xl bg-primary-container px-5 py-2.5 font-label text-label font-bold text-on-primary shadow-sm transition-all hover:bg-primary-hover disabled:opacity-60 cursor-pointer"
          >
            <MIcon name={checking ? 'sync' : 'refresh'} className={`text-[18px] ${checking ? 'animate-spin' : ''}`} />
            {checking ? tr('Vérification…', 'Checking…') : tr('Actualiser la page', 'Refresh status')}
          </button>

          {adminLoggedIn ? (
            <Link
              to="/admin/parametres"
              className="inline-flex items-center gap-2 rounded-xl border border-border-default bg-bg-secondary px-4 py-2.5 font-label text-label font-semibold text-text-main hover:bg-surface transition-colors"
            >
              <MIcon name="admin_panel_settings" className="text-[18px] text-primary-container" />
              {tr('Retour à l’administration', 'Back to Admin')}
            </Link>
          ) : (
            <Link
              to="/connexion"
              className="inline-flex items-center gap-2 rounded-xl border border-border-default bg-bg-secondary px-4 py-2.5 font-label text-label font-semibold text-text-secondary hover:text-text-main transition-colors"
            >
              <MIcon name="lock" className="text-[16px]" />
              {tr('Accès administrateur', 'Admin sign in')}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
