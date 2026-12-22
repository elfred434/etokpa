// Menu latéral de navigation admin et super-admin (sections Métier et DevOps).
import { Link, useRouterState } from '@tanstack/react-router';
import MIcon from '../../shared/MIcon';
import LogoutButton from '../../shared/LogoutButton';
import { currentRole, currentUserName, initialsOf, useAuthRevision } from '../../../routes/authGuard';
import { useLanguage } from '../../../context/LanguageContext';
import { tx } from '../../../i18n/tx';
import { usePreservedScroll } from '../../../hooks/usePreservedScroll';

interface AdminSidebarProps {
  currentPath?: string;
  open?: boolean;
  onClose?: () => void;
}

interface NavItem {
  key: string;
  icon: string;
  label: string;
  to: string;
}

const METIER_ITEMS: NavItem[] = [
  { key: 'dashboard', icon: 'dashboard', label: 'Dashboard Global', to: '/admin' },
  { key: 'commandes', icon: 'shopping_cart', label: 'Commandes', to: '/admin/commandes' },
  { key: 'paiements', icon: 'payments', label: 'Paiements', to: '/admin/paiements' },
  { key: 'payouts', icon: 'account_balance_wallet', label: 'Gestion des Payouts', to: '/admin/payouts' },
  { key: 'catalogue', icon: 'inventory_2', label: 'Catalogue & Produits', to: '/admin/catalogue' },
  { key: 'packs', icon: 'package_2', label: 'Packs', to: '/admin/packs' },
  { key: 'categories', icon: 'category', label: 'Catégories', to: '/admin/categories' },
  { key: 'zones', icon: 'map', label: 'Zones de Livraison', to: '/admin/zones' },
  { key: 'utilisateurs', icon: 'group', label: 'Utilisateurs', to: '/admin/utilisateurs' },
  { key: 'livreurs', icon: 'two_wheeler', label: 'Livreurs', to: '/admin/livreurs' },
  { key: 'validations', icon: 'verified_user', label: 'Validations', to: '/admin/validations' },
  { key: 'litiges', icon: 'gavel', label: 'Litiges & Réclamations', to: '/admin/litiges' },
  { key: 'logs', icon: 'history', label: 'Logs & Audit', to: '/admin/logs' },
  { key: 'parametres', icon: 'settings', label: 'Paramètres', to: '/admin/parametres' },
];

const DEVOPS_ITEMS: NavItem[] = [
  { key: 'systeme', icon: 'terminal', label: 'Console Système', to: '/admin/systeme' },
  { key: 'bdd', icon: 'database', label: 'BDD & Jobs', to: '/admin/bdd-jobs' },
  { key: 'cles', icon: 'key', label: 'Clés API & Webhooks', to: '/admin/cles-api' },
  { key: 'securite', icon: 'shield', label: 'Sécurité & Env', to: '/admin/securite' },
];

const ACTIVE_CLASS =
  'flex items-center gap-3 px-4 py-3 bg-primary-tint text-primary-container rounded-lg font-bold transition-all duration-200 active:scale-[0.97]';
const IDLE_CLASS =
  'flex items-center gap-3 px-4 py-3 text-white transition-colors hover:bg-primary-hover/10 rounded-lg active:scale-[0.97]';

// Composant de mise en page AdminSidebar.
export default function AdminSidebar({ currentPath, open = false, onClose }: AdminSidebarProps) {
  useLanguage();
  useAuthRevision();
  const isSuperAdmin = currentRole() === 'super_admin';
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const activePath = currentPath || pathname;
  const asideRef = usePreservedScroll<HTMLElement>('admin-sidebar-aside');
  const navRef = usePreservedScroll<HTMLElement>('admin-sidebar-nav');

  // Helper renderItem : réalise le traitement métier associé.
  const renderItem = (item: NavItem) => {
    const active =
      item.to === '/admin'
        ? activePath === '/admin' || activePath === '/admin/'
        : activePath.startsWith(item.to);
    return (
      <Link
        key={item.key}
        to={item.to}
        aria-current={active ? 'page' : undefined}
        className={active ? ACTIVE_CLASS : IDLE_CLASS}
        onClick={onClose}
      >
        <MIcon name={item.icon} />
        <span className="font-secondary text-body">{tx(item.label)}</span>
      </Link>
    );
  };

  // Helper groupLabel : réalise le traitement métier associé.
  const groupLabel = (label: string) => (
    <p className="px-4 pt-3 pb-1 font-secondary text-micro uppercase tracking-widest opacity-50 text-surface-variant">
      {label}
    </p>
  );

  // Retourne le rendu JSX du composant.
  return (
    <aside
      ref={asideRef}
      className={`fixed left-0 top-0 z-50 h-full w-64 flex-col overflow-y-auto border-r border-outline-variant bg-inverse-surface p-md ${open ? 'flex' : 'hidden'} lg:flex`}
      style={{ backgroundColor: 'rgb(31, 19, 11)', borderColor: 'rgba(249, 115, 22, 0.15)' }}
    >
      <div className="mb-3 flex items-center justify-end lg:hidden">
        <button type="button" className="rounded-lg p-2 text-white" aria-label={tx("Fermer")} onClick={onClose}>
          <MIcon name="close" />
        </button>
      </div>
      <div className="mb-lg px-4">
        <h1 className="text-h2 font-h2 font-bold text-primary-container tracking-tight">
          <span style={{ color: 'rgb(255, 255, 255)' }}>TOK</span>
          <span style={{ color: 'rgb(249, 115, 22)' }}>Pa</span>
        </h1>
        <p className="font-secondary text-label text-surface-variant opacity-70">Marketplace v2.0</p>
      </div>

      <nav ref={navRef} className="flex-1 space-y-2 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {groupLabel(tx("Gestion Métier (Admin)"))}
        {METIER_ITEMS.map(renderItem)}
        {isSuperAdmin && (
          <>
            {groupLabel(tx("DevOps & Core Engine"))}
            {DEVOPS_ITEMS.map(renderItem)}
          </>
        )}
      </nav>

      <div
        className="mt-auto pt-md border-t border-white/10 px-2"
        style={{ borderColor: 'rgba(249, 115, 22, 0.15)' }}
      >
        <Link to="/manager" className={IDLE_CLASS} onClick={onClose}>
          <MIcon name="supervisor_account" />
          <span className="font-secondary text-body">{tx("Espace manager")}</span>
        </Link>
        <Link to="/" className={IDLE_CLASS} onClick={onClose}>
          <MIcon name="storefront" />
          <span className="font-secondary text-body">{tx("Espace client")}</span>
        </Link>
        <Link to="/profil" className={IDLE_CLASS} onClick={onClose}>
          <MIcon name="account_circle" />
          <span className="font-secondary text-body">{tx("Profil")}</span>
        </Link>
        <Link
          to="/profil"
          title={tx("Ouvrir le profil")}
          className="flex items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-white/10"
          onClick={onClose}
        >
          <div className="w-10 h-10 rounded-full border border-white/20 bg-white/10 flex items-center justify-center text-white font-bold text-label">
            {initialsOf(currentUserName(), 'AD')}
          </div>
          <div className="flex flex-col">
            <span className="text-white font-bold text-label">{currentUserName() ?? tx("Administrateur")}</span>
            <span className="text-surface-variant text-micro opacity-70">
              {currentRole() === 'super_admin' ? tx("Super administrateur") : tx("Administrateur")}
            </span>
          </div>
        </Link>
        <LogoutButton withLabel tone="inverse" className="w-full justify-start rounded-lg px-4 py-3 text-left text-white hover:bg-white/10" />
      </div>
    </aside>
  );
}
