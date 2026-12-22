// Déclare toutes les routes TanStack Router (public, client, livreur, manager, admin) et le gestionnaire 404/erreur.
import { createRootRoute, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import { Toaster } from 'react-hot-toast';
import { currentRole, guardRoute, hasSession, homeForRole, redirectOnSessionExpired } from './authGuard';
import { parseOrderIdParam } from '../utils/ownOrder';
import ConnexionPage from '../pages/auth/ConnexionPage';
import InscriptionPage from '../pages/auth/InscriptionPage';
import Verification2faPage from '../pages/auth/Verification2faPage';
import ResetPasswordPage from '../pages/auth/ResetPasswordPage';
import NotificationsPage from '../pages/client/notifications/NotificationsPage';
import HomePage from '../pages/client/accueil/HomePage';
import CatalogPage from '../pages/client/catalogue/CatalogPage';
import ProductPage from '../pages/client/fiche-produit/ProductPage';
import PackPage from '../pages/client/fiche-pack/PackPage';
import MesPacksPage from '../pages/client/mes-packs/MesPacksPage';
import CartPage from '../pages/client/panier/CartPage';
import ConfirmationPage from '../pages/client/confirmation-commande/ConfirmationPage';
import ProfilePage from '../pages/client/profil/ProfilePage';
import NegotiationsPage from '../pages/client/negociations/NegotiationsPage';
import OrderTrackingPage from '../pages/client/commandes/OrderTrackingPage';
import OrdersListPage from '../pages/client/commandes/OrdersListPage';
import PaymentsPage from '../pages/client/paiements/PaymentsPage';
import MessagingPage from '../pages/client/messagerie/MessagingPage';
import ClientLitigesPage from '../pages/client/litiges/ClientLitigesPage';
import AdminCatalogPage from '../pages/admin/AdminCatalogPage';
import AdminPacksPage from '../pages/admin/AdminPacksPage';
import AdminCategoriesPage from '../pages/admin/AdminCategoriesPage';
import AdminDashboardPage from '../pages/admin/AdminDashboardPage';
import AdminOrdersPage from '../pages/admin/AdminOrdersPage';
import AdminPaymentsPage from '../pages/admin/AdminPaymentsPage';
import AdminPayoutsPage from '../pages/admin/AdminPayoutsPage';
import AdminZonesPage from '../pages/admin/AdminZonesPage';
import AdminUsersPage from '../pages/admin/AdminUsersPage';
import AdminUserDetailPage from '../pages/admin/AdminUserDetailPage';
import AdminLivreursPage from '../pages/admin/AdminLivreursPage';
import AdminValidationsPage from '../pages/admin/AdminValidationsPage';
import AdminLitigesPage from '../pages/admin/AdminLitigesPage';
import AdminLogsPage from '../pages/admin/AdminLogsPage';
import AdminParametresPage from '../pages/admin/AdminParametresPage';
import AdminSystemePage from '../pages/admin/AdminSystemePage';
import AdminBddPage from '../pages/admin/AdminBddPage';
import AdminClesApiPage from '../pages/admin/AdminClesApiPage';
import AdminSecuritePage from '../pages/admin/AdminSecuritePage';
import ManagerDashboardPage from '../pages/manager/ManagerDashboardPage';
import ManagerOrdersPage from '../pages/manager/ManagerOrdersPage';
import ManagerEquipePage from '../pages/manager/ManagerEquipePage';
import ManagerStatsPage from '../pages/manager/ManagerStatsPage';
import ManagerLitigesPage from '../pages/manager/ManagerLitigesPage';
import ManagerParametresPage from '../pages/manager/ManagerParametresPage';
import ManagerZonePrefsPage from '../pages/manager/ManagerZonePrefsPage';
import LivreurDashboardPage from '../pages/livreur/dashboard/LivreurDashboardPage';
import LivreurCoursePage from '../pages/livreur/course-active/LivreurCoursePage';
import LivreurMessagingPage from '../pages/livreur/messagerie/LivreurMessagingPage';
import LivreurRecapPage from '../pages/livreur/recap-fin-course/LivreurRecapPage';
import LivreurHistoryPage from '../pages/livreur/historique-livraisons/LivreurHistoryPage';
import LivreurLitigesPage from '../pages/livreur/litiges/LivreurLitigesPage';
import LivreurSettingsPage from '../pages/livreur/parametres/LivreurSettingsPage';
import ParametresPage from '../pages/client/parametres/ParametresPage';
import NotFoundPage from '../pages/NotFoundPage';
import MaintenanceGate from '../components/system/MaintenanceGate';
import { ensureMaintenanceChecked } from '../services/maintenance/maintenanceStore';
import { AdminActionDialogHost } from '../components/shared/AdminActionDialogs';
import RouterErrorFallback from '../components/errors/RouterErrorFallback';

const rootRoute = createRootRoute({
  beforeLoad: async (ctx) => {
    await ensureMaintenanceChecked();
    guardRoute(ctx);
  },
  component: () => (
    <>
      <MaintenanceGate>
        <Outlet />
      </MaintenanceGate>
      <AdminActionDialogHost />
      <Toaster
        position="top-center"
        toastOptions={{
          style: {
            background: 'var(--color-inverse-surface)',
            color: '#ffffff',
            borderRadius: '10px',
            fontSize: '14px',
            padding: '10px 16px',
          },
          success: { iconTheme: { primary: '#10B981', secondary: '#FFFFFF' } },
          error: { iconTheme: { primary: '#EF4444', secondary: '#FFFFFF' } },
        }}
      />
    </>
  ),
  notFoundComponent: NotFoundPage,
});

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: HomePage });
const connexionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/connexion',
  component: ConnexionPage,
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
});
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  beforeLoad: () => {
    throw redirect({
      to: hasSession() ? homeForRole(currentRole()) : '/connexion',
      replace: true,
    });
  },
});
const inscriptionRoute = createRoute({ getParentRoute: () => rootRoute, path: '/inscription', component: InscriptionPage });
const verificationRoute = createRoute({ getParentRoute: () => rootRoute, path: '/verification-2fa', component: Verification2faPage });
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: ResetPasswordPage,
  validateSearch: (search: Record<string, unknown>): { token?: string; email?: string } => ({
    token: typeof search.token === 'string' ? search.token : undefined,
    email: typeof search.email === 'string' ? search.email : undefined,
  }),
});
const notificationsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/notifications', component: NotificationsPage });
const catalogReturnSearch = (search: Record<string, unknown>): {
  fromQ?: string;
  fromCat?: string;
  fromPage?: number;
  fromPerPage?: number;
  fromSort?: string;
} => {
  const pageNum = Number(search.fromPage);
  const perPageNum = Number(search.fromPerPage);
  return {
    fromQ: typeof search.fromQ === 'string' && search.fromQ !== '' ? search.fromQ : undefined,
    fromCat: typeof search.fromCat === 'string' && search.fromCat !== '' ? search.fromCat : undefined,
    fromPage: Number.isInteger(pageNum) && pageNum > 1 ? pageNum : undefined,
    fromPerPage: perPageNum === 24 || perPageNum === 48 ? perPageNum : undefined,
    fromSort:
      search.fromSort === 'asc' || search.fromSort === 'desc' || search.fromSort === 'new'
        ? search.fromSort
        : undefined,
  };
};

const catalogueRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/catalogue',
  component: CatalogPage,
  validateSearch: (search: Record<string, unknown>): {
    q?: string;
    cat?: string;
    page?: number;
    perPage?: number;
    sort?: string;
    focus?: string;
  } => {
    const pageNum = Number(search.page);
    const perPageNum = Number(search.perPage);
    return {
      q: typeof search.q === 'string' && search.q !== '' ? search.q : undefined,
      cat: typeof search.cat === 'string' && search.cat !== '' ? search.cat : undefined,
      page: Number.isInteger(pageNum) && pageNum > 1 ? pageNum : undefined,
      perPage: perPageNum === 24 || perPageNum === 48 ? perPageNum : undefined,
      sort:
        search.sort === 'asc' || search.sort === 'desc' || search.sort === 'new'
          ? search.sort
          : undefined,
      focus:
        typeof search.focus === 'string' && search.focus !== ''
          ? search.focus
          : typeof search.focus === 'number'
            ? String(search.focus)
            : undefined,
    };
  },
});
const produitRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/produit/$productId',
  component: ProductPage,
  validateSearch: catalogReturnSearch,
});
const packRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/pack/$packId',
  component: PackPage,
  validateSearch: catalogReturnSearch,
});
const mesPacksRoute = createRoute({ getParentRoute: () => rootRoute, path: '/mes-packs', component: MesPacksPage });
const panierRoute = createRoute({ getParentRoute: () => rootRoute, path: '/panier', component: CartPage });
const confirmationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/confirmation',
  component: ConfirmationPage,
  validateSearch: (search: Record<string, unknown>): { status?: string; id?: string } => ({
    status: typeof search.status === 'string' ? search.status : undefined,
    id: typeof search.id === 'string' || typeof search.id === 'number' ? String(search.id) : undefined,
  }),
});
const profilRoute = createRoute({ getParentRoute: () => rootRoute, path: '/profil', component: ProfilePage });
const parametresRoute = createRoute({ getParentRoute: () => rootRoute, path: '/parametres', component: ParametresPage });
const negociationsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/negociations', component: NegotiationsPage });
const orderTrackingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/commandes/suivi',
  component: OrderTrackingPage,
  validateSearch: (search: Record<string, unknown>): { order?: string; simu?: string } => {
    const id = parseOrderIdParam(search.order);
    const order =
      id != null
        ? String(id)
        : typeof search.order === 'string' && search.order.trim() !== ''
          ? search.order.trim()
          : undefined;
    const simu = search.simu === '1' || search.simu === 1 ? '1' : undefined;
    return {
      order,
      ...(simu ? { simu } : {}),
    };
  },
});
// Helper commandeSearch : réalise le traitement métier associé.
const commandeSearch = (search: Record<string, unknown>): { commande?: number } => {
  const n = Number(search.commande);
  return { commande: Number.isInteger(n) && n > 0 ? n : undefined };
};
const ordersListRoute = createRoute({ getParentRoute: () => rootRoute, path: '/commandes', component: OrdersListPage });
const paymentsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/paiements', component: PaymentsPage });
const clientLitigesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/litiges', component: ClientLitigesPage, validateSearch: commandeSearch });
const messagingRoute = createRoute({ getParentRoute: () => rootRoute, path: '/messagerie', component: MessagingPage, validateSearch: commandeSearch });
const adminCatalogueRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/catalogue', component: AdminCatalogPage });
const adminPacksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/packs',
  component: AdminPacksPage,
  validateSearch: (search: Record<string, unknown>): { pack?: number; edit?: number; nouveau?: number } => {
    const num = (v: unknown) => {
      const n = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN;
      return Number.isInteger(n) && n > 0 ? n : undefined;
    };
    return {
      pack: num(search.pack),
      edit: num(search.edit),
      nouveau: search.nouveau === 1 || search.nouveau === '1' ? 1 : undefined,
    };
  },
});
const adminDashboardRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin', component: AdminDashboardPage });
const adminOrdersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/commandes',
  component: AdminOrdersPage,
  validateSearch: (search: Record<string, unknown>): { q?: string } => ({
    q: typeof search.q === 'string' ? search.q : undefined,
  }),
});
const adminPaymentsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/paiements', component: AdminPaymentsPage });
const adminPayoutsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/payouts', component: AdminPayoutsPage });
const adminCategoriesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/categories', component: AdminCategoriesPage });
const adminZonesPageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/zones', component: AdminZonesPage });
const adminUsersPageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/utilisateurs',
  component: AdminUsersPage,
  validateSearch: (search: Record<string, unknown>): { q?: string } => ({
    q: typeof search.q === 'string' ? search.q : undefined,
  }),
});
const adminUserDetailPageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/utilisateurs/detail',
  component: AdminUserDetailPage,
  validateSearch: (search: Record<string, unknown>): { id?: number } => ({
    id: typeof search.id === 'string' ? Number(search.id) : typeof search.id === 'number' ? search.id : undefined,
  }),
});
const adminLivreursPageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/livreurs', component: AdminLivreursPage });
const adminValidationsPageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/validations', component: AdminValidationsPage });
const adminLitigesPageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/litiges', component: AdminLitigesPage });
const adminLogsPageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/logs', component: AdminLogsPage });
const adminParametresPageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/parametres', component: AdminParametresPage });
const adminSystemePageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/systeme', component: AdminSystemePage });
const adminBddPageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/bdd-jobs', component: AdminBddPage });
const adminClesApiPageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/cles-api', component: AdminClesApiPage });
const adminSecuritePageRoute = createRoute({ getParentRoute: () => rootRoute, path: '/admin/securite', component: AdminSecuritePage });
const managerDashboardRoute = createRoute({ getParentRoute: () => rootRoute, path: '/manager', component: ManagerDashboardPage });
const managerOrdersRoute = createRoute({ getParentRoute: () => rootRoute, path: '/manager/commandes', component: ManagerOrdersPage });
const managerEquipeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/manager/equipe', component: ManagerEquipePage });
const managerStatsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/manager/statistiques', component: ManagerStatsPage });
const managerLitigesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/manager/litiges', component: ManagerLitigesPage });
const managerParametresRoute = createRoute({ getParentRoute: () => rootRoute, path: '/manager/parametres', component: ManagerParametresPage });
const managerZonePrefsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/manager/parametres/zone', component: ManagerZonePrefsPage });

const livreurRoute = createRoute({ getParentRoute: () => rootRoute, path: '/livreur', component: LivreurDashboardPage });
const livreurCourseRoute = createRoute({ getParentRoute: () => rootRoute, path: '/livreur/course', component: LivreurCoursePage, validateSearch: commandeSearch });
const livreurMessagingRoute = createRoute({ getParentRoute: () => rootRoute, path: '/livreur/messagerie', component: LivreurMessagingPage, validateSearch: commandeSearch });
const livreurRecapRoute = createRoute({ getParentRoute: () => rootRoute, path: '/livreur/recapitulatif', component: LivreurRecapPage, validateSearch: commandeSearch });
const livreurHistoriqueRoute = createRoute({ getParentRoute: () => rootRoute, path: '/livreur/historique', component: LivreurHistoryPage });
const livreurLitigesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/livreur/litiges', component: LivreurLitigesPage });
const livreurParametresRoute = createRoute({ getParentRoute: () => rootRoute, path: '/livreur/parametres', component: LivreurSettingsPage });

const routeTree = rootRoute.addChildren([
  indexRoute,
  connexionRoute,
  loginRoute,
  inscriptionRoute,
  verificationRoute,
  resetPasswordRoute,
  notificationsRoute,
  catalogueRoute,
  produitRoute,
  packRoute,
  mesPacksRoute,
  panierRoute,
  confirmationRoute,
  profilRoute,
  parametresRoute,
  negociationsRoute,
  ordersListRoute,
  paymentsRoute,
  clientLitigesRoute,
  orderTrackingRoute,
  messagingRoute,
  adminDashboardRoute,
  adminOrdersRoute,
  adminPaymentsRoute,
  adminPayoutsRoute,
  adminCatalogueRoute,
  adminPacksRoute,
  adminCategoriesRoute,
  adminZonesPageRoute,
  adminUsersPageRoute,
  adminUserDetailPageRoute,
  adminLivreursPageRoute,
  adminValidationsPageRoute,
  adminLitigesPageRoute,
  adminLogsPageRoute,
  adminParametresPageRoute,
  adminSystemePageRoute,
  adminBddPageRoute,
  adminClesApiPageRoute,
  adminSecuritePageRoute,
  managerDashboardRoute,
  managerOrdersRoute,
  managerEquipeRoute,
  managerStatsRoute,
  managerLitigesRoute,
  managerParametresRoute,
  managerZonePrefsRoute,
  livreurRoute,
  livreurCourseRoute,
  livreurMessagingRoute,
  livreurRecapRoute,
  livreurHistoriqueRoute,
  livreurLitigesRoute,
  livreurParametresRoute,
]);

export const router = createRouter({ routeTree, defaultErrorComponent: RouterErrorFallback });

redirectOnSessionExpired(router);

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
