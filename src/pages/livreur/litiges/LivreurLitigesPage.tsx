// Interface livreur de consultation des litiges et soumission de déclaration.
import LivreurLayout from '../../../components/layout/livreur/LivreurLayout';
import LitigesWorkspace from '../../../components/litiges/LitigesWorkspace';
import { useLanguage } from '../../../context/LanguageContext';
import { tr } from '../../../i18n/tx';

export default function LivreurLitigesPage() {
  useLanguage();
  return (
    <LivreurLayout>
      <div className="flex-1 p-4 sm:p-lg lg:p-xl">
        <div className="mx-auto max-w-[1360px]">
          <LitigesWorkspace
            mode="livreur"
            title={tr('Mes litiges & déclarations', 'My disputes & statements')}
          />
        </div>
      </div>
    </LivreurLayout>
  );
}
