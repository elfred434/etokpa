// Interface de suivi et médiation des litiges signalés sur la zone du manager.
import ManagerLayout from '../../components/layout/manager/ManagerLayout';
import LitigesWorkspace from '../../components/litiges/LitigesWorkspace';
import { useLanguage } from '../../context/LanguageContext';
import { tx } from '../../i18n/tx';

export default function ManagerLitigesPage() {
  useLanguage();
  return (
    <ManagerLayout currentPath="/manager/litiges">
      <LitigesWorkspace
        mode="manager"
        title={tx('Gestion des Litiges & Réclamations')}
      />
    </ManagerLayout>
  );
}
