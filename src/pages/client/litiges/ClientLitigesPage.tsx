// Interface client d’ouverture et de suivi des litiges sur commandes livrées.
import { useSearch } from '@tanstack/react-router';
import ClientNavbar from '../../../components/layout/client/ClientNavbar';
import ClientBottomNav from '../../../components/layout/client/ClientBottomNav';
import LoadingState from '../../../components/shared/LoadingState';
import LitigesWorkspace from '../../../components/litiges/LitigesWorkspace';
import { useAuthGuard } from '../../../hooks/useAuthGuard';
import { useLanguage } from '../../../context/LanguageContext';
import { tr } from '../../../i18n/tx';

export default function ClientLitigesPage() {
  useLanguage();
  const { isAuthenticated, isLoading } = useAuthGuard('/connexion');
  const search = useSearch({ from: '/litiges' }) as unknown as { commande?: number };

  if (isLoading || !isAuthenticated) {
    return (
      <div className="bg-bg-app min-h-screen pb-24 font-body text-text-main">
        <ClientNavbar />
        <main className="mx-auto w-full max-w-[1100px] px-md pt-[76px]">
          <LoadingState variant="orders-table" count={4} label={tr('Chargement de vos litiges…', 'Loading your disputes…')} />
        </main>
        <ClientBottomNav />
      </div>
    );
  }

  return (
    <div className="bg-bg-app font-body text-on-surface antialiased min-h-screen overflow-x-clip flex flex-col">
      <ClientNavbar />
      <main className="min-w-0 max-w-full flex-grow overflow-x-clip px-4 py-xl pb-[84px] pt-[72px] sm:px-lg lg:pb-xl">
        <div className="mx-auto w-full max-w-[1360px]">
          <LitigesWorkspace
            mode="client"
            title={tr('Mes litiges', 'My disputes')}
            initialCommandeId={search.commande}
          />
        </div>
      </main>
      <ClientBottomNav />
    </div>
  );
}
