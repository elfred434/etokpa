// Interface administrateur de supervision de tous les litiges de la plateforme.
import AdminLayout from '../../components/layout/admin/AdminLayout';
import LitigesWorkspace from '../../components/litiges/LitigesWorkspace';
import { useLanguage } from '../../context/LanguageContext';
import { tx } from '../../i18n/tx';

export default function AdminLitigesPage() {
  useLanguage();
  return (
    <AdminLayout currentPath="/admin/litiges">
      <LitigesWorkspace
        mode="admin"
        title={tx('Litiges & Médiations')}
      />
    </AdminLayout>
  );
}
