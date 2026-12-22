// Garde globale de mode maintenance : affiche MaintenancePage quelle que soit l'URL si la maintenance est active.
import { useEffect, type ReactNode } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { isAdminRole, useAuthRevision } from '../../routes/authGuard';
import {
  fetchMaintenanceStatus,
  isMaintenanceExemptPath,
  useMaintenanceState,
} from '../../services/maintenance/maintenanceStore';
import MaintenancePage from '../../pages/MaintenancePage';
import SystemBridge from './SystemBridge';
import MIcon from '../shared/MIcon';
import { useLanguage } from '../../context/LanguageContext';
import { tr } from '../../i18n/tx';

export default function MaintenanceGate({ children }: { children: ReactNode }) {
  useLanguage();
  useAuthRevision();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const maintenance = useMaintenanceState();
  const isAdmin = isAdminRole();

  useEffect(() => {
    void fetchMaintenanceStatus();
  }, [pathname]);

  useEffect(() => {
    const onFocus = () => void fetchMaintenanceStatus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  useEffect(() => {
    if (!maintenance.active) return;
    const timer = window.setInterval(() => {
      void fetchMaintenanceStatus(true);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [maintenance.active]);

  const blocked = maintenance.active && !isMaintenanceExemptPath(pathname, isAdmin);

  if (blocked) {
    return <MaintenancePage message={maintenance.message} />;
  }

  const showAuthBanner =
    maintenance.active &&
    (pathname === '/connexion' || pathname === '/verification-2fa');

  return (
    <>
      <SystemBridge />
      {showAuthBanner && (
        <div
          role="status"
          className="w-full bg-amber-light border-b border-border-default px-md py-2 text-center text-xs font-semibold text-amber-text flex items-center justify-center gap-2"
        >
          <MIcon name="construction" className="text-[16px]" />
          <span>
            {tr(
              'Mode maintenance actif — connexion réservée aux administrateurs.',
              'Maintenance mode active — administrator access only.',
            )}
          </span>
        </div>
      )}
      {children}
    </>
  );
}
