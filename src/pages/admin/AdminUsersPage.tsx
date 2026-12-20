// Liste, filtrage, création et gestion des utilisateurs et rôles.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import toast from 'react-hot-toast';
import { adminApi, authApi } from '../../services/api';
import { listOf, unwrap } from '../../services/api/unwrap';
import { zoneNom, initials } from '../../services/api/useLiveRows';
import { alertApiError, extractApiError, formatApiError } from '../../utils/apiError';
import { fetchPagedChunks } from '../../utils/pagedFetch';
import AdminLayout from '../../components/layout/admin/AdminLayout';
import AdminNotificationBell from '../../components/layout/admin/AdminNotificationBell';
import { TableBodySkeletonRows } from '../../components/shared/Skeleton';
import { adminDialogs } from '../../components/shared/AdminActionDialogs';
import TableRowActions from '../../components/shared/TableRowActions';
import { MobileFilterDrawer, MobileFilterTrigger } from '../../components/shared/MobileFilterDrawer';
import { useLanguage } from '../../context/LanguageContext';
import { tr, tx } from '../../i18n/tx';
import { currentUserId, currentUserZone, rememberUserZone } from '../../routes/authGuard';
import { silentRefreshActive, useGlobalRefreshTick } from '../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../services/refresh/refreshBus';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Styles CSS locaux injectés dans la page.
const DESIGN_CSS = `
    .btn-press:active {
      transform: scale(0.97);
    }
    /* Transitions d'ouverture des modales */
    #userModal.active, #addUserModal.active, #managerModal.active {
      display: flex !important;
    }
  `;

const ROLE_UI: Record<string, { av: string; badge: string; icon: string; label: string }> = {
  client: { av: 'bg-orange-100 text-orange-800', badge: 'bg-orange-50 text-orange-800 border border-orange-200', icon: 'ti ti-user text-xs', label: 'Client' },
  livreur: { av: 'bg-emerald-100 text-emerald-800', badge: 'bg-emerald-50 text-emerald-800 border border-emerald-200', icon: 'ti ti-motorbike text-xs', label: 'Livreur' },
  manager: { av: 'bg-blue-100 text-blue-800', badge: 'bg-blue-50 text-blue-800 border border-blue-200', icon: 'ti ti-shield-check text-xs', label: 'Manager de zone' },
  admin: { av: 'bg-gray-100 text-gray-800', badge: 'bg-gray-50 text-gray-800 border border-gray-200', icon: 'ti ti-crown text-xs', label: 'Administrateur' },
  super_admin: { av: 'bg-gray-100 text-gray-800', badge: 'bg-gray-50 text-gray-800 border border-gray-200', icon: 'ti ti-crown text-xs', label: 'Super administrateur' },
};
const STATUT_UI: Record<string, { label: string; badge: string; dot: string }> = {
  actif: { label: 'Actif', badge: 'bg-emerald-50 text-emerald-700 border border-emerald-200', dot: 'bg-emerald-500' },
  inactif: { label: 'Inactif', badge: 'bg-gray-100 text-gray-600 border border-gray-200', dot: 'bg-gray-400' },
  suspendu: { label: 'Suspendu', badge: 'bg-red-50 text-red-700 border border-red-200', dot: 'bg-red-500' },
};
const TAB_IDLE = 'role-btn px-3.5 py-1.5 rounded-lg text-xs font-medium text-gray-600 hover:text-gray-900 hover:bg-bg-card/80 transition-all';
const TAB_ACTIVE = 'role-btn px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-bg-card text-primary shadow-xs border border-primary/30 transition-all';
const PER_PAGE = 10;
const MAX_PAGES = 100;

type RoleTab = 'all' | 'client' | 'livreur' | 'manager' | 'admin';
// Helper roleOf : réalise le traitement métier associé.
const roleOf = (u: any): string => (typeof u?.role === 'string' ? u.role : u?.role?.nom) || 'client';
// Helper tabOf : réalise le traitement métier associé.
const tabOf = (role: string): RoleTab => (role === 'super_admin' || role === 'admin' ? 'admin' : (role as RoleTab));
// Helper statutOf : réalise le traitement métier associé.
const statutOf = (u: any): string => String(u?.statut ?? '').toLowerCase();
// Helper zoneIdOf : réalise le traitement métier associé.
const zoneIdOf = (u: any): number | null => {
  const id = u?.profil?.zone_id ?? u?.profil?.zone?.id ?? u?.zone?.id;
  return id != null ? Number(id) : null;
};
// Helper nomOf : réalise le traitement métier associé.
const nomOf = (u: any): string => u?.nom_complet || [u?.prenom, u?.nom].filter(Boolean).join(' ') || '—';
// Helper commandesOf : réalise le traitement métier associé.
const commandesOf = (u: any): number | null => {
  const n = u?.stats?.['commandes_effectuees"'] ?? u?.stats?.commandes_effectuees;
  return n != null ? Number(n) : null;
};
// Helper fmt : réalise le traitement métier associé.
const fmt = (n: number) => n.toLocaleString('fr-FR');
// Helper randomPassword : réalise le traitement métier associé.
const randomPassword = () => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `Tk-${Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16)}!9`;
};

// Composant de la page AdminUsers : gère le chargement des données et le rendu.
export default function AdminUsersPage() {
  useLanguage();
  const { q: querySearch } = useSearch({ from: '/admin/utilisateurs' });
  const [users, setUsers] = useState<any[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [capped, setCapped] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [zones, setZones] = useState<{ id: number; nom: string }[]>([]);
  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const prevTickRef = useRef(refreshTick);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    let alive = true;
    const isTick = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    const isBackground = isTick && refreshIsBackground;
    const isSilent = isTick || silentRefreshActive();
    if (!isSilent) {
      setLoading(true);
      setErr(null);
    }
    fetchPagedChunks<any>((page) => adminApi.getUsers({ page }), {
      batchSize: 4,
      maxPages: MAX_PAGES,
      isAlive: () => alive,
      onChunk: (rows, progress) => {
        if (!alive) return;
        if (!isSilent || progress.done) {
          setUsers(rows);
          setCapped(progress.capped);
          setErr(null);
          setLoading(false);
        }
      },
    })
      .then((r) => {
        if (!alive) return;
        setUsers(r.rows);
        setCapped(r.capped);
        setErr(null);
      })
      .catch((e) => {
        if (alive && !isBackground) setErr(alertApiError(e, 'admin-users'));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [reloadKey, refreshTick, refreshIsBackground]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    adminApi
      .getZones()
      .then((r: any) => setZones(listOf(unwrap(r)).map((z: any) => ({ id: Number(z.id), nom: String(z.nom ?? '—') }))))
      .catch(() => undefined);
  }, [refreshTick]);

  const stats = useMemo(() => {
    const c = { total: users.length, actifs: 0, client: 0, livreur: 0, livreursDispo: 0, manager: 0, admin: 0 };
    users.forEach((u) => {
      const t = tabOf(roleOf(u));
      if (statutOf(u) === 'actif') c.actifs++;
      if (t === 'client') c.client++;
      if (t === 'livreur') {
        c.livreur++;
        if (u?.profil?.disponibilite) c.livreursDispo++;
      }
      if (t === 'manager') c.manager++;
      if (t === 'admin') c.admin++;
    });
    return c;
  }, [users]);

  const [search, setSearch] = useState(querySearch ?? '');
  const [roleTab, setRoleTab] = useState<RoleTab>('all');
  const [statusF, setStatusF] = useState('all');
  const [zoneF, setZoneF] = useState('all');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [page, setPage] = useState(1);
  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    setSearch(querySearch ?? '');
    setPage(1);
  }, [querySearch]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleTab !== 'all' && tabOf(roleOf(u)) !== roleTab) return false;
      if (statusF !== 'all' && statutOf(u) !== statusF) return false;
      if (zoneF !== 'all' && String(zoneIdOf(u) ?? '') !== zoneF) return false;
      if (q && ![nomOf(u), u?.email, u?.telephone].some((v) => String(v ?? '').toLowerCase().includes(q))) return false;
      return true;
    });
  }, [users, search, roleTab, statusF, zoneF]);
  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * PER_PAGE, current * PER_PAGE);
  // Helper choose : réalise le traitement métier associé.
  const choose = (fn: () => void) => {
    fn();
    setPage(1);
  };
  // Helper resetAndReload : réalise le traitement métier associé.
  const resetAndReload = () => {
    setSearch('');
    setRoleTab('all');
    setStatusF('all');
    setZoneF('all');
    setPage(1);
    setReloadKey((k) => k + 1);
  };

  // Génère et déclenche l’export via exportCsv.
  const exportCsv = () => {
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      [tx("Nom"), tx("Email"), tx("Téléphone"), tx("Rôle"), tx("Zone"), tx("Statut")].map(cell).join(';'),
      ...filtered.map((u) =>
        [nomOf(u), u?.email, u?.telephone, tx(ROLE_UI[roleOf(u)]?.label ?? roleOf(u)), zoneNom(u?.profil?.zone), tx(STATUT_UI[statutOf(u)]?.label ?? String(u?.statut ?? ""))]
          .map(cell)
          .join(';'),
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `utilisateurs-tokpa-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const [selected, setSelected] = useState<any | null>(null);
  const [editStatut, setEditStatut] = useState('actif');
  const [editZone, setEditZone] = useState('');
  const [editDispo, setEditDispo] = useState(false);
  const [saving, setSaving] = useState(false);
  // Helper openUser : réalise le traitement métier associé.
  const openUser = (u: any) => {
    setSelected(u);
    setEditStatut(statutOf(u) || 'actif');
    setEditZone(String(zoneIdOf(u) ?? ''));
    setEditDispo(Boolean(u?.profil?.disponibilite));
  };
  const selRole = selected ? roleOf(selected) : '';
  const ownAdmin = !!selected && (selRole === 'admin' || selRole === 'super_admin') && Number(selected.id) === currentUserId();
  const hasZone = selRole === 'manager' || selRole === 'livreur' || ownAdmin;

  // Enregistre ou crée les données via saveUser.
  const saveUser = async () => {
    if (!selected) return;
    const data: Record<string, unknown> = { statut: editStatut };
    if (hasZone && !ownAdmin && editZone) data.zone_id = Number(editZone);
    if (selRole === 'livreur') data.disponibilite = editDispo;
    setSaving(true);
    try {
      await adminApi.updateUser(Number(selected.id), data);
      if (ownAdmin && editZone) {
        const zoneId = Number(editZone);
        await adminApi.setManagerZone(Number(selected.id), zoneId);
        rememberUserZone(zoneId, zones.find((z) => z.id === zoneId)?.nom);
      }
      toast.success(tx("Modifications enregistrées."));
      setSelected(null);
      setReloadKey((k) => k + 1);
    } catch (e) {
      alertApiError(e, 'admin-users-save');
    } finally {
      setSaving(false);
    }
  };

  // Helper toggleStatus : réalise le traitement métier associé.
  const toggleStatus = async (u: any) => {
    const suspendu = statutOf(u) === 'suspendu';
    const confirme = await adminDialogs.confirm(
      tr(suspendu ? `Réactiver le compte de ${nomOf(u)} ?` : `Suspendre le compte de ${nomOf(u)} ?`, suspendu ? `Reactivate ${nomOf(u)}'s account?` : `Suspend ${nomOf(u)}'s account?`),
      {
        title: tx(suspendu ? "Confirmer la réactivation" : "Confirmer la suspension"),
        confirmLabel: tx(suspendu ? "Réactiver" : "Suspendre"),
        danger: !suspendu,
      },
    );
    if (!confirme) return;
    try {
      await adminApi.updateUser(Number(u.id), { statut: suspendu ? 'actif' : 'suspendu' });
      toast.success(suspendu ? tx("Compte réactivé.") : tx("Compte suspendu."));
      if (selected?.id === u.id) setSelected(null);
      setReloadKey((k) => k + 1);
    } catch (e) {
      alertApiError(e, 'admin-users-status');
    }
  };

  const currentAdminId = currentUserId;

  const [managerTarget, setManagerTarget] = useState<{ id: number; nom: string; kind: 'client' | 'self' } | null>(null);
  const [managerZone, setManagerZone] = useState('');
  const [promoting, setPromoting] = useState(false);
  const [promotingAdmin, setPromotingAdmin] = useState(false);
  // Helper openPromote : réalise le traitement métier associé.
  const openPromote = (u: { id: number; nom?: string }, kind: 'client' | 'self') => {
    setManagerZone('');
    setManagerTarget({ id: Number(u.id), nom: u.nom || nomOf(u), kind });
  };
  // Helper promoteToAdmin : réalise le traitement métier associé.
  const promoteToAdmin = async (u: any) => {
    const confirme = await adminDialogs.confirm(
      tr(
        `Promouvoir ${nomOf(u)} au rôle d’administrateur ?`,
        `Promote ${nomOf(u)} to administrator?`,
      ),
      {
        title: tr('Promouvoir en administrateur', 'Promote to administrator'),
        confirmLabel: tx('Confirmer'),
      },
    );
    if (!confirme) return;
    setPromotingAdmin(true);
    try {
      await adminApi.promoteAsAdmin(Number(u.id));
      toast.success(tr('Utilisateur promu administrateur.', 'User promoted to administrator.'));
      setSelected(null);
      setReloadKey((k) => k + 1);
    } catch (e) {
      alertApiError(e, 'admin-users-admin');
    } finally {
      setPromotingAdmin(false);
    }
  };
  // Helper openSelfManager : réalise le traitement métier associé.
  const openSelfManager = () => {
    const id = currentAdminId();
    if (!id) {
      toast.error(tx("Session expirée, reconnectez-vous"));
      return;
    }
    let nom = 'Admin';
    try {
      const raw = localStorage.getItem('tokpa_user');
      const u = raw ? JSON.parse(raw) as { nom_complet?: string; prenom?: string; nom?: string } : null;
      nom = u?.nom_complet || [u?.prenom, u?.nom].filter(Boolean).join(' ') || nom;
    } catch {  }
    openPromote({ id, nom }, 'self');
  };
  // Helper confirmPromote : réalise le traitement métier associé.
  const confirmPromote = async () => {
    if (!managerTarget) return;
    if (!managerZone) {
      toast.error(tx("Choisissez la zone de ce manager."));
      return;
    }
    setPromoting(true);
    try {
      const zoneId = Number(managerZone);
      const dejaZone = managerTarget.kind === 'self' && !!currentUserZone();
      if (managerTarget.kind === 'self') await adminApi.setManagerZone(managerTarget.id, zoneId);
      else await adminApi.promoteAsManager(managerTarget.id, { zone_id: zoneId });
      if (managerTarget.kind === 'self') rememberUserZone(zoneId, zones.find((z) => z.id === zoneId)?.nom);
      toast.success(managerTarget.kind === 'self' ? tx(dejaZone ? "Zone mise à jour." : "Compte manager créé.") : tx("Client promu manager."));
      setManagerTarget(null);
      setSelected(null);
      setReloadKey((k) => k + 1);
    } catch (e) {
      alertApiError(e, 'admin-users-manager');
    } finally {
      setPromoting(false);
    }
  };

  // Helper resetPassword : réalise le traitement métier associé.
  const resetPassword = async (u: any) => {
    if (!u?.email) {
      toast.error(tx("Ce compte n'a pas d'adresse email."));
      return;
    }
    try {
      const r = await authApi.forgotPassword(u.email);
      toast.success(r?.message ?? tr(`Lien de réinitialisation envoyé à ${u.email}.`, `Reset link sent to ${u.email}.`));
    } catch (e) {
      alertApiError(e, 'admin-users-reset');
    }
  };

  const [addOpen, setAddOpen] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<'client' | 'livreur' | 'manager'>('client');
  const [newZone, setNewZone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [uploadLabel, setUploadLabel] = useState('Cliquez pour importer les documents ou glissez-les ici');
  const [creating, setCreating] = useState(false);
  // Helper openAdd : réalise le traitement métier associé.
  const openAdd = () => {
    setStep(1);
    setNewName('');
    setNewRole('client');
    setNewZone('');
    setNewEmail('');
    setNewPhone('');
    setUploadLabel('Cliquez pour importer les documents ou glissez-les ici');
    setAddOpen(true);
  };
  const needsZone = newRole === 'livreur' || newRole === 'manager';

  // Helper validateStep1 : réalise le traitement métier associé.
  const validateStep1 = (): string | null => {
    const parts = newName.trim().split(/\s+/).filter(Boolean);
    if (parts.length < 2) return tx("Indiquez le prénom et le nom (ex : Sègla Hounkpati).");
    if (!/^\S+@\S+\.\S+$/.test(newEmail.trim())) return tx("L'adresse email est obligatoire (connexion et définition du mot de passe).");
    if (!/^\d{8,10}$/.test(newPhone.replace(/\D/g, ''))) return tx('Le téléphone doit comporter 8 à 10 chiffres.');
    if (needsZone && !newZone) return tx('Choisissez la zone du livreur ou du manager.');
    return null;
  };

  // Enregistre ou crée les données via createUser.
  const createUser = async (e?: FormEvent) => {
    e?.preventDefault();
    const problem = validateStep1();
    if (problem) {
      toast.error(problem);
      setStep(1);
      return;
    }
    const [prenom, ...rest] = newName.trim().split(/\s+/);
    const email = newEmail.trim();
    setCreating(true);
    try {
      await adminApi.createUser({
        prenom,
        nom: rest.join(' '),
        email,
        telephone: `229${newPhone.replace(/\D/g, '')}`,
        password: randomPassword(),
        role: newRole,
        ...(needsZone && newZone ? { zone_id: Number(newZone) } : {}),
      });
      let lien = '';
      try {
        await authApi.forgotPassword(email);
        lien = tr(
        ` Un lien pour définir le mot de passe a été envoyé à ${email}.`,
        ` A link to set the password was sent to ${email}.`,
      );
      } catch (err2) {
        const detail = formatApiError(extractApiError(err2));
        lien = tr(` Envoi du lien impossible : ${detail}`, ` Could not send the link: ${detail}`);
      }
      const roleLabel = ROLE_UI[newRole].label;
      toast.success(tr(`Compte ${roleLabel.toLowerCase()} créé.${lien}`, `${tx(roleLabel)} account created.${lien}`), { duration: 7000 });
      setAddOpen(false);
      setReloadKey((k) => k + 1);
    } catch (e2) {
      alertApiError(e2, 'admin-users-create');
    } finally {
      setCreating(false);
    }
  };

  // Gère l’action utilisateur Step1Submit.
  const onStep1Submit = () => {
    const problem = validateStep1();
    if (problem) {
      toast.error(problem);
      return;
    }
    if (newRole === 'livreur') setStep(2);
    else void createUser();
  };

  const selStatut = STATUT_UI[statutOf(selected)] ?? { label: String(selected?.statut ?? '—'), badge: 'bg-gray-100 text-gray-600 border border-gray-200', dot: 'bg-gray-400' };
  const selUi = ROLE_UI[selRole] ?? ROLE_UI.client;
  const pageNumbers = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - current) <= 1);

  // Retourne le rendu JSX du composant.
  return (
    <AdminLayout currentPath="/admin/utilisateurs">
      {err && (
        <div className="m-lg rounded-lg border border-error bg-error-container p-4 text-label text-on-error-container">
          <p className="font-bold">{tx("Erreur API")}</p>
          <p>{err}</p>
        </div>
      )}
      <style>{DESIGN_CSS}</style>
      <header className="flex flex-col gap-3 border-b border-gray-200 bg-bg-card px-4 py-3 sm:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <span className="hidden font-medium text-gray-500 sm:inline">{tx("Administration Centrale")}</span>
          <span className="hidden text-gray-300 sm:inline">/</span>
          <span className="font-semibold text-primary">{tx("Gestion des Utilisateurs")}</span>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative w-full sm:w-64">
            <i className="ti ti-search absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400"></i>
            <input
              className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2 pl-9 pr-3 text-xs transition-all focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
              id="searchInput"
              placeholder={tx("Rechercher nom, email, tél...")}
              type="text"
              value={search}
              onChange={(e) => choose(() => setSearch(e.target.value))}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AdminNotificationBell
              className="hidden rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-700 sm:inline-flex"
              icon={<i className="ti ti-bell text-lg"></i>}
            />
            <button
              className="btn-press flex items-center gap-1.5 rounded-[10px] border border-gray-200 bg-bg-card px-3 py-2 text-xs font-medium text-gray-800 shadow-sm transition-all hover:bg-gray-50"
              type="button"
              onClick={openSelfManager}
            >
              <i className="ti ti-shield-check text-sm"></i>
              <span>{tx(currentUserZone() ? "Changer de zone" : "Créer mon compte manager")}</span>
            </button>
            <button
              className="btn-press flex items-center gap-1.5 rounded-[10px] bg-primary px-3 py-2 text-xs font-medium text-white shadow-sm transition-all hover:bg-primary-hover"
              type="button"
              onClick={openAdd}
            >
              <i className="ti ti-user-plus text-sm"></i>
              <span>{tx("Ajouter un utilisateur")}</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 space-y-6 overflow-y-auto p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">{tx("Gestion des Utilisateurs")}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{tx("Supervisez, modifiez les rôles et gérez les comptes des clients, coursiers, managers et administrateurs.")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-press px-3 py-2 bg-bg-card border border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-medium rounded-[10px] flex items-center gap-1.5 transition-all" type="button" onClick={exportCsv}>
              <i className="ti ti-download text-sm"></i>
              <span>{tx("Exporter CSV")}</span>
            </button>
            <button className="btn-press px-3 py-2 bg-bg-card border border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-medium rounded-[10px] flex items-center gap-1.5 transition-all" type="button" onClick={resetAndReload}>
              <i className="ti ti-refresh text-sm"></i>
              <span>{tx("Actualiser")}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-bg-card p-4 rounded-[14px] border border-gray-200 shadow-sm flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-orange-50 text-primary flex items-center justify-center text-xl shrink-0">
              <i className="ti ti-users"></i>
            </div>
            <div>
              <p className="text-xs font-medium text-gray-500">{tx("Total Utilisateurs")}</p>
              <h3 className="text-xl font-bold text-gray-900 mt-0.5">{fmt(stats.total)}</h3>
              <p className="text-[11px] text-emerald-600 font-medium flex items-center gap-1 mt-0.5">
                <i className="ti ti-circle-check"></i> {fmt(stats.actifs)} comptes actifs
              </p>
            </div>
          </div>
          <div className="bg-bg-card p-4 rounded-[14px] border border-gray-200 shadow-sm flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center text-xl shrink-0">
              <i className="ti ti-shopping-cart"></i>
            </div>
            <div>
              <p className="text-xs font-medium text-gray-500">{tx("Clients")}</p>
              <h3 className="text-xl font-bold text-gray-900 mt-0.5">{fmt(stats.client)}</h3>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {stats.total ? `${Math.round((stats.client / stats.total) * 100)}% des comptes` : '—'}
              </p>
            </div>
          </div>
          <div className="bg-bg-card p-4 rounded-[14px] border border-gray-200 shadow-sm flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center text-xl shrink-0">
              <i className="ti ti-motorbike"></i>
            </div>
            <div>
              <p className="text-xs font-medium text-gray-500">{tx("Livreurs")}</p>
              <h3 className="text-xl font-bold text-gray-900 mt-0.5">{fmt(stats.livreur)}</h3>
              <p className="text-[11px] text-emerald-600 font-medium flex items-center gap-1 mt-0.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block"></span> {fmt(stats.livreursDispo)} disponibles
              </p>
            </div>
          </div>
          <div className="bg-bg-card p-4 rounded-[14px] border border-gray-200 shadow-sm flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-xl shrink-0">
              <i className="ti ti-shield-check"></i>
            </div>
            <div>
              <p className="text-xs font-medium text-gray-500">{tx("Managers & Admins")}</p>
              <h3 className="text-xl font-bold text-gray-900 mt-0.5">{fmt(stats.manager + stats.admin)}</h3>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {fmt(stats.manager)} managers · {fmt(stats.admin)} admins
              </p>
            </div>
          </div>
        </div>

        <div className="bg-bg-card rounded-[14px] border border-gray-200 shadow-sm overflow-hidden flex flex-col">
          <div className="p-4 border-b border-gray-200 flex items-center justify-between gap-3 bg-gray-50/50 md:hidden">
            <span className="text-xs font-semibold text-gray-600">
              {filtered.length} {tx("utilisateur(s)")}
            </span>
            <MobileFilterTrigger
              onClick={() => setMobileFilterOpen(true)}
              activeCount={
                Number(roleTab !== 'all') +
                Number(statusF !== 'all') +
                Number(zoneF !== 'all')
              }
            />
          </div>

          <MobileFilterDrawer
            open={mobileFilterOpen}
            title={tx("Filtres utilisateurs")}
            onClose={() => setMobileFilterOpen(false)}
            onReset={() => {
              setRoleTab('all');
              setStatusF('all');
              setZoneF('all');
              setPage(1);
            }}
            applyLabel={`${tx("Voir")} (${filtered.length})`}
          >
            <div>
              <h4 className="mb-sm font-h3 text-h3 text-on-surface">{tx("Rôle")}</h4>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['all', `Tous (${fmt(stats.total)})`],
                    ['client', `Clients (${fmt(stats.client)})`],
                    ['livreur', `Livreurs (${fmt(stats.livreur)})`],
                    ['manager', `Managers (${fmt(stats.manager)})`],
                    ['admin', `Admins (${fmt(stats.admin)})`],
                  ] as [RoleTab, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => choose(() => setRoleTab(id))}
                    className={`rounded-lg p-2 text-left text-xs transition-all ${
                      roleTab === id
                        ? 'bg-primary-tint font-bold text-primary'
                        : 'bg-bg-secondary text-text-secondary'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="border-t border-border-default pt-4">
              <label className="mb-1 block text-xs font-semibold text-gray-500">{tx("Statut :")}</label>
              <select
                className="w-full rounded-lg border border-gray-200 bg-bg-card px-3 py-2 text-xs text-gray-700 focus:border-primary focus:outline-none"
                value={statusF}
                onChange={(e) => choose(() => setStatusF(e.target.value))}
              >
                <option value="all">{tx("Tous les statuts")}</option>
                <option value="actif">{tx("Actifs")}</option>
                <option value="inactif">{tx("Inactifs")}</option>
                <option value="suspendu">{tx("Suspendus")}</option>
              </select>
            </div>
            <div className="border-t border-border-default pt-4">
              <label className="mb-1 block text-xs font-semibold text-gray-500">{tx("Zone :")}</label>
              <select
                className="w-full rounded-lg border border-gray-200 bg-bg-card px-3 py-2 text-xs text-gray-700 focus:border-primary focus:outline-none"
                value={zoneF}
                onChange={(e) => choose(() => setZoneF(e.target.value))}
              >
                <option value="all">{tx("Toutes les zones")}</option>
                {zones.map((z) => (
                  <option key={z.id} value={String(z.id)}>
                    {z.nom}
                  </option>
                ))}
              </select>
            </div>
          </MobileFilterDrawer>

          <div className="hidden md:flex md:flex-wrap p-4 border-b border-gray-200 md:items-center justify-between gap-4 bg-gray-50/50">
            <div className="flex flex-wrap items-center gap-1.5" id="roleFilters">
              {(
                [
                  ['all', `Tous (${fmt(stats.total)})`],
                  ['client', `Clients (${fmt(stats.client)})`],
                  ['livreur', `Livreurs (${fmt(stats.livreur)})`],
                  ['manager', `Managers (${fmt(stats.manager)})`],
                  ['admin', `Admins (${fmt(stats.admin)})`],
                ] as [RoleTab, string][]
              ).map(([id, label]) => (
                <button key={id} type="button" className={roleTab === id ? TAB_ACTIVE : TAB_IDLE} onClick={() => choose(() => setRoleTab(id))}>
                  {label}
                </button>
              ))}
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 md:w-auto">
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
                <span className="shrink-0 text-xs font-medium text-gray-400">{tx("Statut :")}</span>
                <select
                  className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-bg-card px-2.5 py-1.5 text-xs text-gray-700 focus:border-primary focus:outline-none sm:flex-none max-w-full"
                  id="statusFilter"
                  value={statusF}
                  onChange={(e) => choose(() => setStatusF(e.target.value))}
                >
                  <option value="all">{tx("Tous les statuts")}</option>
                  <option value="actif">{tx("Actifs")}</option>
                  <option value="inactif">{tx("Inactifs")}</option>
                  <option value="suspendu">{tx("Suspendus")}</option>
                </select>
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
                <span className="shrink-0 text-xs font-medium text-gray-400">{tx("Zone :")}</span>
                <select
                  className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-bg-card px-2.5 py-1.5 text-xs text-gray-700 focus:border-primary focus:outline-none sm:flex-none max-w-full"
                  id="zoneFilter"
                  value={zoneF}
                  onChange={(e) => choose(() => setZoneF(e.target.value))}
                >
                  <option value="all">{tx("Toutes les zones")}</option>
                  {zones.map((z) => (
                    <option key={z.id} value={String(z.id)}>
                      {z.nom}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse" id="usersTable" data-mobile-detail="native">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                  <th className="py-3 px-4">{tx("Utilisateur")}</th>
                  <th className="py-3 px-4">{tx("Rôle")}</th>
                  <th className="py-3 px-4">{tx("Téléphone & WhatsApp")}</th>
                  <th className="py-3 px-4">{tx("Zone Principale")}</th>
                  <th className="py-3 px-4">{tx("Statut")}</th>
                  <th className="py-3 px-4">{tx("Activité")}</th>
                  <th className="py-3 px-4 text-right">{tx("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs" id="tableBody">
                {loading && visible.length === 0 && (
                  <TableBodySkeletonRows rows={6} cols={7} withAvatar label={tx("Chargement des utilisateurs…")} />
                )}
                {!loading && visible.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 px-4 text-center text-gray-500">
                      {tx("Aucun utilisateur ne correspond à ces filtres.")}
                    </td>
                  </tr>
                )}
                {visible.map((u: any) => {
                  const nom = nomOf(u);
                  const role = roleOf(u);
                  const rui = ROLE_UI[role] ?? ROLE_UI.client;
                  const sui = STATUT_UI[statutOf(u)] ?? { label: String(u.statut ?? '—'), badge: 'bg-gray-100 text-gray-600 border border-gray-200', dot: 'bg-gray-400' };
                  const cmds = commandesOf(u);
                  const suspendu = statutOf(u) === 'suspendu';
                  return (
                    <tr key={u.id} className="user-row hover:bg-orange-50/30 transition-colors cursor-pointer" onClick={() => openUser(u)}>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className={`w-9 h-9 rounded-full font-bold flex items-center justify-center text-xs shrink-0 ${rui.av}`}>{initials(nom)}</div>
                          <div>
                            <Link to="/admin/utilisateurs/detail" search={{ id: u.id }} onClick={(e) => e.stopPropagation()} className="break-words font-semibold text-gray-900 hover:text-primary">
                              {nom}
                            </Link>
                            <p className="break-all text-gray-500">{u.email ?? '—'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${rui.badge}`}>
                          <i className={rui.icon}></i> {tx(rui.label)}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-gray-700">{u.telephone ?? '—'}</td>
                      <td className="py-3 px-4 text-gray-700">{zoneNom(u.profil?.zone ?? u.zone)}</td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${sui.badge}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${sui.dot}`}></span> {tx(sui.label)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-gray-500">{cmds != null ? `${fmt(cmds)} commande${cmds > 1 ? 's' : ''}` : '—'}</td>
                      <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                        <TableRowActions>
                          <button type="button" className="p-1.5 rounded-lg text-gray-400 hover:text-primary hover:bg-orange-50 transition-colors" onClick={() => openUser(u)} title={tx("Modifier")}>
                            <i className="ti ti-edit text-sm"></i>
                          </button>
                          <button
                            type="button"
                            className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                            onClick={() => toggleStatus(u)}
                            title={suspendu ? tx("Réactiver") : tx("Suspendre")}
                          >
                            <i className={suspendu ? 'ti ti-lock-open text-sm' : 'ti ti-lock text-sm'}></i>
                          </button>
                          {role === 'client' && (
                            <button
                              type="button"
                              className="p-1.5 rounded-lg text-gray-400 hover:text-blue-700 hover:bg-blue-50 transition-colors"
                              onClick={() => openPromote(u, 'client')}
                              title={tx("Promouvoir en manager")}
                            >
                              <i className="ti ti-shield-check text-sm"></i>
                            </button>
                          )}
                          {(role === 'client' || role === 'manager') && (
                            <button
                              type="button"
                              className="p-1.5 rounded-lg text-gray-400 hover:text-purple-700 hover:bg-purple-50 transition-colors"
                              onClick={() => void promoteToAdmin(u)}
                              title={tr('Promouvoir en administrateur', 'Promote to administrator')}
                            >
                              <i className="ti ti-crown text-sm"></i>
                            </button>
                          )}
                        </TableRowActions>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="p-4 border-t border-gray-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-gray-500 bg-gray-50/50">
            <p>
              {filtered.length === 0 ? (
                tx("Aucun utilisateur")
              ) : (
                <>
                  {tr(
                    `Affichage de ${fmt((current - 1) * PER_PAGE + 1)} à ${fmt(Math.min(current * PER_PAGE, filtered.length))} sur ${fmt(filtered.length)} utilisateurs${capped ? ' (500 premiers comptes)' : ''}`,
                    `Showing ${fmt((current - 1) * PER_PAGE + 1)}–${fmt(Math.min(current * PER_PAGE, filtered.length))} of ${fmt(filtered.length)} users${capped ? ' (first 500 accounts)' : ''}`,
                  )}
                </>
              )}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1">
              <button
                type="button"
                className="px-2.5 py-1.5 rounded-lg border border-gray-200 bg-bg-card text-gray-500 hover:bg-gray-100 disabled:opacity-40"
                disabled={current <= 1}
                onClick={() => setPage(current - 1)}
              >
                <i className="ti ti-chevron-left text-xs"></i>
              </button>
              {pageNumbers.map((n, i) => (
                <span key={n} className="flex items-center gap-1">
                  {i > 0 && n - pageNumbers[i - 1] > 1 && <span className="px-1 text-gray-400">...</span>}
                  <button
                    type="button"
                    className={n === current ? 'px-3 py-1.5 rounded-lg bg-primary text-white font-semibold' : 'px-3 py-1.5 rounded-lg border border-gray-200 bg-bg-card text-gray-700 hover:bg-gray-100'}
                    onClick={() => setPage(n)}
                  >
                    {n}
                  </button>
                </span>
              ))}
              <button
                type="button"
                className="px-2.5 py-1.5 rounded-lg border border-gray-200 bg-bg-card text-gray-700 hover:bg-gray-100 disabled:opacity-40"
                disabled={current >= pages}
                onClick={() => setPage(current + 1)}
              >
                <i className="ti ti-chevron-right text-xs"></i>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div
        className={`fixed inset-0 bg-black/50 z-50 ${selected ? 'active' : 'hidden'} items-center justify-center p-4 backdrop-blur-xs`}
        id="userModal"
        onClick={() => setSelected(null)}
      >
        {selected && (
          <div className="w-full max-w-[512px] max-h-[90vh] overflow-y-auto rounded-[16px] border border-gray-200 bg-bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 border-b border-gray-200 bg-gray-50 p-4 sm:p-5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-orange-100 text-sm font-bold text-primary" id="modalAvatar">
                  {initials(nomOf(selected))}
                </div>
                <div className="min-w-0">
                  <h3 className="break-words text-base font-bold text-gray-900" id="modalName">
                    {nomOf(selected)}
                  </h3>
                  <p className="text-xs font-medium text-amber-700" id="modalRoleBadge">
                    {tx(selUi.label)} · {tx("Plateforme TOKPa")}
                  </p>
                </div>
              </div>
              <button type="button" className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-200 transition-colors" onClick={() => setSelected(null)}>
                <i className="ti ti-x text-lg"></i>
              </button>
            </div>
            <div className="p-4 space-y-4 text-xs sm:p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="p-3 bg-gray-50 rounded-xl border border-gray-100">
                  <span className="text-gray-400 block font-medium">{tx("Adresse Email")}</span>
                  <span className="mt-0.5 block break-all text-sm font-semibold text-gray-800" id="modalEmail">
                    {selected.email ?? '—'}
                  </span>
                </div>
                <div className="p-3 bg-gray-50 rounded-xl border border-gray-100">
                  <span className="text-gray-400 block font-medium">{tx("Numéro de téléphone")}</span>
                  <span className="font-semibold text-gray-800 text-sm mt-0.5 block font-mono" id="modalPhone">
                    {selected.telephone ?? '—'}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="p-3 bg-gray-50 rounded-xl border border-gray-100">
                  <span className="text-gray-400 block font-medium">{tx("Zone d'assignation")}</span>
                  {hasZone ? (
                    <select
                      className="mt-1 w-full text-xs bg-bg-card border border-gray-200 text-gray-800 font-semibold rounded-lg px-2 py-1 focus:outline-none focus:border-primary"
                      value={editZone}
                      onChange={(e) => setEditZone(e.target.value)}
                    >
                      <option value="">{tx("— Aucune —")}</option>
                      {zones.map((z) => (
                        <option key={z.id} value={String(z.id)}>
                          {z.nom}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="font-semibold text-gray-800 mt-0.5 block" id="modalZone">
                      {zoneNom(selected.profil?.zone ?? selected.zone)}
                    </span>
                  )}
                </div>
                <div className="p-3 bg-gray-50 rounded-xl border border-gray-100">
                  <span className="text-gray-400 block font-medium">{tx("Statut du compte")}</span>
                  <div className="mt-1 flex items-center gap-2">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium ${selStatut.badge}`} id="modalStatus">
                      <span className={`w-1.5 h-1.5 rounded-full ${selStatut.dot}`}></span> {tx(selStatut.label)}
                    </span>
                    <select
                      className="flex-1 text-xs bg-bg-card border border-gray-200 text-gray-800 rounded-lg px-2 py-1 focus:outline-none focus:border-primary"
                      value={editStatut}
                      onChange={(e) => setEditStatut(e.target.value)}
                      aria-label={tx("Nouveau statut")}
                    >
                      <option value="actif">{tx("Actif")}</option>
                      <option value="inactif">{tx("Inactif")}</option>
                      <option value="suspendu">{tx("Suspendu")}</option>
                    </select>
                  </div>
                </div>
              </div>
              <div className="p-3.5 bg-orange-50/50 rounded-xl border border-orange-100 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-gray-600 font-medium">{tx("Statistiques & Performance")}</span>
                  <span className="font-bold text-primary" id="modalStats">
                    {commandesOf(selected) != null ? tr(`${fmt(commandesOf(selected)!)} commande(s)`, `${fmt(commandesOf(selected)!)} order(s)`) : "—"}
                  </span>
                </div>
                {selRole === 'livreur' && (
                  <label className="flex items-center justify-between text-[11px] text-gray-600 pt-1">
                    <span>{tx("Disponible pour les livraisons")}</span>
                    <input type="checkbox" checked={editDispo} onChange={(e) => setEditDispo(e.target.checked)} className="accent-primary" />
                  </label>
                )}
              </div>
              <div className="pt-2 flex flex-col gap-2">
                <label className="font-medium text-gray-700 block">{tx("Actions administratives :")}</label>
                {selRole === 'client' && (
                  <button
                    type="button"
                    className="btn-press w-full py-2 px-3 bg-blue-50 border border-blue-200 hover:bg-blue-100 text-blue-800 font-medium rounded-[10px] flex items-center justify-center gap-1.5 transition-all"
                    onClick={() => openPromote(selected, 'client')}
                  >
                    <i className="ti ti-shield-check text-sm"></i>
                    <span>{tx("Promouvoir en manager")}</span>
                  </button>
                )}
                {(selRole === 'client' || selRole === 'manager') && (
                  <button
                    type="button"
                    disabled={promotingAdmin}
                    className="btn-press w-full py-2 px-3 bg-purple-50 border border-purple-200 hover:bg-purple-100 text-purple-800 font-medium rounded-[10px] flex items-center justify-center gap-1.5 transition-all disabled:opacity-60"
                    onClick={() => void promoteToAdmin(selected)}
                  >
                    <i className="ti ti-crown text-sm"></i>
                    <span>{tr('Promouvoir en administrateur', 'Promote to administrator')}</span>
                  </button>
                )}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    className="btn-press flex flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-gray-300 bg-bg-card px-3 py-2 font-medium text-gray-700 transition-all hover:bg-gray-50"
                    onClick={() => resetPassword(selected)}
                  >
                    <i className="ti ti-key text-sm"></i>
                    <span>{tx("Réinitialiser mot de passe")}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-press flex-1 py-2 px-3 bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 font-medium rounded-[10px] flex items-center justify-center gap-1.5 transition-all"
                    onClick={() => toggleStatus(selected)}
                  >
                    <i className={statutOf(selected) === 'suspendu' ? 'ti ti-lock-open text-sm' : 'ti ti-lock text-sm'}></i>
                    <span>{statutOf(selected) === 'suspendu' ? tx("Réactiver l'accès") : tx("Suspendre l'accès")}</span>
                  </button>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 p-4">
              <button type="button" className="btn-press px-4 py-2 bg-bg-card border border-gray-200 text-gray-700 font-medium rounded-[10px] hover:bg-gray-100 transition-all" onClick={() => setSelected(null)}>
                {tx("Fermer")}
              </button>
              <button
                type="button"
                disabled={saving}
                className="btn-press px-4 py-2 bg-primary hover:bg-primary-hover text-white font-medium rounded-[10px] shadow-sm transition-all disabled:opacity-60"
                onClick={saveUser}
              >
                {saving ? 'Enregistrement…' : tx("Enregistrer les modifications")}
              </button>
            </div>
          </div>
        )}
      </div>

      <div
        className={`fixed inset-0 bg-black/50 z-50 ${addOpen ? 'active' : 'hidden'} items-center justify-center p-4 backdrop-blur-xs overflow-y-auto`}
        id="addUserModal"
        onClick={() => setAddOpen(false)}
      >
        <div className="my-4 w-full max-w-[576px] overflow-hidden rounded-[16px] border border-gray-200 bg-bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between gap-3 border-b border-gray-200 bg-gray-50/80 p-4 sm:p-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-orange-50 text-primary flex items-center justify-center text-lg border border-orange-200">
                <i className="ti ti-user-plus"></i>
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-gray-900">{tx("Ajouter un nouvel utilisateur")}</h3>
                <p className="text-xs text-gray-500">{tx("Créez un compte pour un client, un manager ou un livreur")}</p>
              </div>
            </div>
            <button type="button" className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-200 transition-colors" onClick={() => setAddOpen(false)}>
              <i className="ti ti-x text-lg"></i>
            </button>
          </div>
          <div className="border-b border-gray-100 bg-bg-card px-4 pb-3 pt-4 sm:px-6">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 cursor-pointer" id="stepperStep1" onClick={() => setStep(1)}>
                <div
                  className={
                    step === 2
                      ? 'w-7 h-7 rounded-full bg-emerald-500 text-white flex items-center justify-center text-xs font-bold shadow-xs'
                      : 'w-7 h-7 rounded-full bg-primary text-white flex items-center justify-center text-xs font-bold shadow-xs'
                  }
                  id="stepperBadge1"
                >
                  {step === 2 ? <i className="ti ti-check"></i> : '1'}
                </div>
                <div className="text-left">
                  <span className={step === 2 ? 'text-xs font-semibold text-emerald-700 block leading-tight' : 'text-xs font-semibold text-primary block leading-tight'} id="stepperText1">
                    {tx("Informations générales")}
                  </span>
                  <span className="text-[10px] text-gray-400 block leading-tight">{tx("Identité & profil")}</span>
                </div>
              </div>
              <div className={`${newRole === 'livreur' ? '' : 'hidden'} h-0.5 w-8 bg-gray-200`} id="stepperDivider"></div>
              <div className={`${newRole === 'livreur' ? 'flex' : 'hidden'} items-center gap-2 transition-all`} id="stepperStep2">
                <div
                  className={
                    step === 2
                      ? 'w-7 h-7 rounded-full bg-primary text-white flex items-center justify-center text-xs font-bold shadow-xs'
                      : 'w-7 h-7 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center text-xs font-bold border border-gray-200'
                  }
                  id="stepperBadge2"
                >
                  2
                </div>
                <div className="text-left">
                  <span className={step === 2 ? 'text-xs font-semibold text-primary block leading-tight' : 'text-xs font-medium text-gray-500 block leading-tight'} id="stepperText2">
                    {tx("Dossier & Conformité")}
                  </span>
                  <span className="text-[10px] text-gray-400 block leading-tight">{tx("Permis, CIP & Véhicule")}</span>
                </div>
              </div>
            </div>
          </div>
          <form id="addUserForm" onSubmit={createUser}>
            <div className={`${step === 1 ? '' : 'hidden'} space-y-4 p-4 text-xs sm:p-6`} id="step1Container">
              <div>
                <label className="block text-gray-700 font-semibold mb-1">
                  {tx("Nom complet")} <span className="text-red-500">*</span>
                </label>
                <input
                  className="w-full px-3.5 py-2.5 bg-bg-card border border-gray-200 rounded-[10px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 text-gray-900 transition-all placeholder:text-gray-400"
                  id="newUserName"
                  placeholder={tx("Ex: Sègla Hounkpati")}
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-gray-700 font-semibold mb-1">
                    {tx("Rôle plateforme")} <span className="text-red-500">*</span>
                  </label>
                  <select
                    className="w-full px-3.5 py-2.5 bg-bg-card border border-gray-200 rounded-[10px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 text-gray-900 transition-all"
                    id="newUserRole"
                    value={newRole}
                    onChange={(e) => {
                      setNewRole(e.target.value as 'client' | 'livreur' | 'manager');
                      setStep(1);
                    }}
                  >
                    <option value="client">{tx("Client")}</option>
                    <option value="livreur">{tx("Livreur")}</option>
                    <option value="manager">{tx("Manager de Zone")}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-gray-700 font-semibold mb-1">
                    {tx("Zone géographique")} {needsZone && <span className="text-red-500">*</span>}
                  </label>
                  <select
                    className="w-full px-3.5 py-2.5 bg-bg-card border border-gray-200 rounded-[10px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 text-gray-900 transition-all"
                    id="newUserZone"
                    value={newZone}
                    onChange={(e) => setNewZone(e.target.value)}
                  >
                    <option value="">{needsZone ? tx("— Choisir une zone —") : tx("— Aucune —")}</option>
                    {zones.map((z) => (
                      <option key={z.id} value={String(z.id)}>
                        {z.nom}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-gray-700 font-semibold mb-1">
                  {tx("Adresse Email")} <span className="text-red-500">*</span>
                </label>
                <input
                  className="w-full px-3.5 py-2.5 bg-bg-card border border-gray-200 rounded-[10px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 text-gray-900 transition-all placeholder:text-gray-400"
                  id="newUserEmail"
                  placeholder="utilisateur@tokpa.bj ou perso@gmail.com"
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-gray-700 font-semibold mb-1">
                  {tx("Numéro de Téléphone / WhatsApp béninois")} <span className="text-red-500">*</span>
                </label>
                <div className="flex min-w-0 rounded-[10px] shadow-xs">
                  <span className="inline-flex shrink-0 items-center rounded-l-[10px] border border-r-0 border-gray-200 bg-gray-50 px-2 font-mono text-xs font-medium text-gray-700 sm:px-3">🇧🇯 +229</span>
                  <input
                    className="min-w-0 w-full rounded-r-[10px] border border-gray-200 px-3 py-2.5 font-mono text-gray-900 transition-all placeholder:text-gray-400 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                    id="newUserPhone"
                    placeholder="97 12 34 56"
                    type="tel"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                  />
                </div>
                <p className="text-[11px] text-gray-400 mt-1">{tx("Un lien pour définir son mot de passe sera envoyé à l'adresse email.")}</p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                <button type="button" className="btn-press rounded-[10px] border border-gray-200 bg-bg-card px-4 py-2 font-medium text-gray-700 transition-all hover:bg-gray-100" onClick={() => setAddOpen(false)}>
                  {tx("Annuler")}
                </button>
                <button
                  type="button"
                  disabled={creating}
                  className="btn-press flex items-center gap-1.5 rounded-[10px] bg-primary px-4 py-2.5 font-semibold text-white shadow-sm transition-all hover:bg-primary-hover disabled:opacity-60"
                  id="step1SubmitBtn"
                  onClick={onStep1Submit}
                >
                  <span>{newRole === 'livreur' ? tx("Continuer vers Documents (Étape 2) →") : creating ? tx("Création…") : tx("Créer l'utilisateur")}</span>
                </button>
              </div>
            </div>

            <div className={`${step === 2 ? '' : 'hidden'} space-y-4 p-4 text-xs sm:p-6`} id="step2Container">
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-800 flex items-center justify-center shrink-0 text-base mt-0.5">
                  <i className="ti ti-shield-alert"></i>
                </div>
                <div>
                  <h4 className="text-xs font-bold text-amber-900">{tx("Documents & Conformité du Livreur")}</h4>
                  <p className="text-[11px] text-amber-800/90 mt-0.5 leading-relaxed">{tx("Vérification obligatoire selon les normes ANIP & ANATT Bénin pour l'autorisation de livraison marché.")}</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-gray-700 font-semibold mb-1">
                    {tx("Numéro CIP / NPI ANIP Bénin (10 chiffres)")} <span className="text-red-500">*</span>
                  </label>
                  <input
                    className="w-full px-3.5 py-2.5 bg-bg-card border border-gray-200 rounded-[10px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 font-mono text-gray-900 placeholder:text-gray-400"
                    id="livreurCip"
                    maxLength={10}
                    placeholder="Ex: 1048291048"
                    type="text"
                  />
                </div>
                <div>
                  <label className="block text-gray-700 font-semibold mb-1">
                    {tx("Numéro de Permis de conduire")} <span className="text-red-500">*</span>
                  </label>
                  <input
                    className="w-full px-3.5 py-2.5 bg-bg-card border border-gray-200 rounded-[10px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 font-mono text-gray-900 placeholder:text-gray-400"
                    id="livreurPermis"
                    placeholder="Ex: BJ-2023-A1-4921"
                    type="text"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-gray-700 font-semibold mb-1">
                    {tx("Catégorie de véhicule")} <span className="text-red-500">*</span>
                  </label>
                  <select className="w-full px-3.5 py-2.5 bg-bg-card border border-gray-200 rounded-[10px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 text-gray-900" id="livreurVehiculeType">
                    <option value="moto">{tx("Moto 2 roues (Zémidjan / Express)")}</option>
                    <option value="tricycle">{tx("Tricycle fret Dantokpa")}</option>
                    <option value="utilitaire">{tx("Utilitaire léger / Fourgonnette")}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-gray-700 font-semibold mb-1">
                    {tx("Plaque d'immatriculation béninoise")} <span className="text-red-500">*</span>
                  </label>
                  <input
                    className="w-full px-3.5 py-2.5 bg-bg-card border border-gray-200 rounded-[10px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 font-mono text-gray-900 placeholder:text-gray-400"
                    id="livreurPlaque"
                    placeholder="Ex: 2A 9402 RB"
                    type="text"
                  />
                </div>
              </div>
              <div>
                <label className="block text-gray-700 font-semibold mb-1.5">{tx("Pièces justificatives requises (CIP/CNI, Permis, Résidence)")}</label>
                <div className="border-2 border-dashed border-gray-200 hover:border-primary/50 rounded-xl p-4 bg-gray-50/60 hover:bg-orange-50/20 transition-all text-center cursor-pointer">
                  <input
                    className="hidden"
                    id="livreurDocsInput"
                    multiple={true}
                    type="file"
                    onChange={(e) =>
                      setUploadLabel(
                        e.target.files && e.target.files.length > 0
                          ? tr(`${e.target.files.length} document(s) sélectionné(s)`, `${e.target.files.length} document(s) selected`)
                          : tx('Cliquez pour importer les documents ou glissez-les ici'),
                      )
                    }
                  />
                  <label className="cursor-pointer block" htmlFor="livreurDocsInput">
                    <div className="w-10 h-10 rounded-full bg-orange-100/70 text-primary mx-auto flex items-center justify-center text-lg mb-2">
                      <i className="ti ti-cloud-upload"></i>
                    </div>
                    <p className="text-xs font-semibold text-gray-700" id="uploadLabelText">
                      {uploadLabel}
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">{tx("Formats acceptés : PDF, PNG, JPG (Max 5 Mo / fichier)")}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[11px] text-gray-500">
                      <span className="inline-flex items-center gap-1">
                        <i className="ti ti-file-check text-emerald-600"></i> {tx("Carte CIP / NPI")}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <i className="ti ti-id text-emerald-600"></i> {tx("Permis A1/B")}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <i className="ti ti-home-check text-emerald-600"></i> {tx("Certificat résidence")}
                      </span>
                    </div>
                  </label>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                <button type="button" className="btn-press px-4 py-2 bg-bg-card border border-gray-200 text-gray-700 font-medium rounded-[10px] hover:bg-gray-100 transition-all flex items-center gap-1.5" onClick={() => setStep(1)}>
                  <i className="ti ti-arrow-left text-xs"></i>
                  <span>{tx("Retour aux informations")}</span>
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="btn-press px-4 py-2.5 bg-primary hover:bg-primary-hover text-white font-semibold rounded-[10px] shadow-sm transition-all flex items-center gap-1.5 disabled:opacity-60"
                >
                  <i className="ti ti-check text-sm"></i>
                  <span>{creating ? tx("Création…") : tx("Valider & Enregistrer le livreur")}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <div
        className={`fixed inset-0 bg-black/50 z-[60] ${managerTarget ? 'active' : 'hidden'} items-center justify-center p-4 backdrop-blur-xs`}
        id="managerModal"
        onClick={() => setManagerTarget(null)}
      >
        <div className="bg-bg-card rounded-[16px] shadow-2xl max-w-[512px] w-full max-h-[90vh] overflow-y-auto border border-gray-200 animate-in fade-in zoom-in duration-150" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between gap-3 border-b border-gray-200 bg-gray-50/80 p-4 sm:p-5">
            <div className="min-w-0">
              <h3 className="break-words text-base font-bold text-gray-900">
                {managerTarget?.kind === 'self' ? tx(currentUserZone() ? "Changer de zone" : "Créer mon compte manager") : tx("Promouvoir en manager")}
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">{managerTarget?.nom}</p>
            </div>
            <button type="button" className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-200 transition-colors" onClick={() => setManagerTarget(null)}>
              <i className="ti ti-x text-lg"></i>
            </button>
          </div>
          <form
            className="p-5 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void confirmPromote();
            }}
          >
            <p className="text-xs text-gray-600">{tx("Choisissez la zone de ce manager.")}</p>
            <label className="block text-xs font-medium text-gray-700">
              {tx("Zone géographique")}
              <select
                value={managerZone}
                onChange={(e) => setManagerZone(e.target.value)}
                className="mt-1 w-full border border-gray-200 rounded-[10px] px-3 py-2 text-sm bg-bg-card"
                required
              >
                <option value="">{tx("— Choisir une zone —")}</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>{z.nom}</option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button type="button" className="btn-press px-4 py-2 bg-bg-card border border-gray-200 text-gray-700 font-medium rounded-[10px] hover:bg-gray-100 transition-all" onClick={() => setManagerTarget(null)}>
                {tx("Annuler")}
              </button>
              <button
                type="submit"
                disabled={promoting}
                className="btn-press px-4 py-2 bg-primary hover:bg-primary-hover text-white font-medium rounded-[10px] shadow-sm transition-all disabled:opacity-60"
              >
                {promoting ? tx("Enregistrement…") : tx("Valider")}
              </button>
            </div>
          </form>
        </div>
      </div>
    </AdminLayout>
  );
}
