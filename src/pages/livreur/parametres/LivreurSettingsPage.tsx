// Page des paramètres du livreur (langue, thème et préférences).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import toast from 'react-hot-toast';
import LivreurLayout from '../../../components/layout/livreur/LivreurLayout';
import MIcon from '../../../components/shared/MIcon';
import ParametresPanel from '../../../components/settings/ParametresPanel';
import ApiErrorState from '../../../components/shared/ApiErrorState';
import LoadingState from '../../../components/shared/LoadingState';
import { authApi } from '../../../services/api';
import { unwrap } from '../../../services/api/unwrap';
import { alertApiError } from '../../../utils/apiError';
import { samePhoneNumber, validatePhoneNumber } from '../../../utils/phoneValidation';
import { rememberSessionUser } from '../../../routes/authGuard';
import ProfilePhotoField from '../../../components/shared/ProfilePhotoField';
import StaffPayoutProfileCard from '../../../components/settings/StaffPayoutProfileCard';
import { displayPhoto, writeLocalPhoto } from '../../../utils/profilePhoto';
import { fetchLivreurProfile, forgetLivreurProfile, type LivreurProfile } from '../livreurData';
import { useLanguage } from '../../../context/LanguageContext';
import { tx } from '../../../i18n/tx';
import { useGlobalRefreshTick } from '../../../hooks/useRefresh';

// Composant de la page LivreurSettings : gère le chargement des données et le rendu.
export default function LivreurSettingsPage() {
  useLanguage();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<LivreurProfile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const refreshTick = useGlobalRefreshTick();
  const dirtyRef = useRef(false);
  const [prenom, setPrenom] = useState('');
  const [nom, setNom] = useState('');
  const [email, setEmail] = useState('');
  const [telephone, setTelephone] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    let alive = true;
    setErr(null);
    fetchLivreurProfile(true)
      .then((p) => {
        if (!alive) return;
        setProfile(p);
        rememberSessionUser({
          prenom: p.prenom,
          nom: p.nom,
          nom_complet: p.nom_complet,
          email: p.email,
          telephone: p.telephone,
          image_profil: p.image_profil,
        });
        if (!dirtyRef.current) {
          setPrenom(p.prenom ?? '');
          setNom(p.nom ?? '');
          setEmail(p.email ?? '');
          setTelephone(p.telephone ?? '');
          setPhoto(displayPhoto(p.image_profil));
        }
      })
      .catch((e) => alive && setErr(alertApiError(e, 'livreur-load')));
    return () => {
      alive = false;
    };
  }, [reloadKey, refreshTick]);

  // Helper save : réalise le traitement métier associé.
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const mail = email.trim();
      if (mail && !/^\S+@\S+\.\S+$/.test(mail)) {
        toast.error(tx("Adresse e-mail invalide."));
        return;
      }
      const phoneChanged = !samePhoneNumber(telephone, profile?.telephone);
      const phoneCheck = phoneChanged
        ? validatePhoneNumber(telephone, { beninPrefix01: true })
        : { valid: true, normalized: profile?.telephone ?? '' };
      if (!phoneCheck.valid) {
        toast.error(phoneCheck.error || tx("Numéro de téléphone invalide."));
        return;
      }
      const emailChanged = Boolean(mail && mail !== (profile?.email ?? '').trim());
      const otherChanged =
        prenom.trim() !== (profile?.prenom ?? '').trim() ||
        nom.trim() !== (profile?.nom ?? '').trim() ||
        phoneChanged ||
        photo !== displayPhoto(profile?.image_profil);
      const nomComplet = [prenom.trim(), nom.trim()].filter(Boolean).join(' ');
      const serverPhoto = photo && !photo.startsWith('data:') && photo.length <= 500 ? photo : undefined;
      const res = await authApi.updateProfile({
        prenom: prenom.trim(),
        nom: nom.trim(),
        ...(prenom.trim() && nom.trim() ? {} : { nom_complet: nomComplet }),
        ...(emailChanged ? { email: mail } : {}),
        ...(phoneChanged && phoneCheck.normalized ? { telephone: phoneCheck.normalized } : {}),
        ...(photo ? (serverPhoto ? { image_profil: serverPhoto } : {}) : { image_profil: null }),
      });
      const updated = unwrap(res) as { email?: string; telephone?: string; image_profil?: string | null };
      if (photo?.startsWith('data:')) writeLocalPhoto(photo);
      else if (!photo) writeLocalPhoto(null);
      rememberSessionUser({
        ...(updated && typeof updated === 'object' ? updated : {}),
        prenom: prenom.trim(),
        nom: nom.trim(),
        nom_complet: nomComplet,
        email: updated?.email || profile?.email || mail,
        telephone: updated?.telephone || (phoneChanged ? phoneCheck.normalized : profile?.telephone) || undefined,
        image_profil: updated?.image_profil ?? serverPhoto ?? null,
      });
      forgetLivreurProfile();
      dirtyRef.current = false;
      const emailRejectedByServer = Boolean(emailChanged && updated?.email && updated.email !== mail);
      if (emailRejectedByServer) {
        toast.error(tx("La modification de l’adresse e-mail n’est pas encore prise en charge par le serveur."));
      }
      if (!emailRejectedByServer || otherChanged) {
        toast.success(res?.message ?? tx("Profil mis à jour avec succès."));
      }
      if (photo?.startsWith('data:')) {
        toast(tx("Cette photo reste affichée sur cet appareil : le serveur ne garde qu’un lien court."));
      }
      setReloadKey((k) => k + 1);
    } catch (error) {
      alertApiError(error, 'livreur-profile');
    } finally {
      setSaving(false);
    }
  };

  // Helper logout : réalise le traitement métier associé.
  const logout = async () => {
    await authApi.logout();
    toast.success(tx("Déconnexion effectuée"));
    navigate({ to: '/connexion' });
  };

  const nomAffiche = [profile?.prenom, profile?.nom].filter(Boolean).join(' ').trim() || profile?.nom_complet || tx("Livreur");
  const inputCls =
    'w-full rounded-[10px] border border-border-default bg-bg-card px-md py-sm font-body text-body text-text-main transition-all focus:bg-primary-tint/30 focus:outline-none';

  // Retourne le rendu JSX du composant.
  return (
    <LivreurLayout>
      <div className="w-full bg-bg-app p-lg">
        <div className="flex w-full flex-col">
          <div className="flex flex-col justify-between gap-md pb-lg md:flex-row md:items-center">
            <div>
              <div className="mb-xs flex items-center gap-xs text-micro uppercase tracking-wider text-text-secondary">
                <MIcon name="tune" className="text-[16px] text-primary-container" />
                <span>{tx("Espace Livreur • Préférences opérationnelles")}</span>
              </div>
              <h1 className="font-h1 text-h1 font-bold text-text-main">{tx("Paramètres du compte")}</h1>
              <p className="mt-xs font-body text-secondary text-text-secondary">{tx("Gérez vos informations personnelles.")}</p>
            </div>
            {profile && (
              <div className="flex items-center gap-md self-start rounded-[14px] bg-bg-card px-md py-sm shadow-sm md:self-auto">
                <div className="flex flex-col">
                  <span className="text-micro font-semibold uppercase text-text-secondary">{tx("Statut opérationnel")}</span>
                  <div className="mt-xs flex items-center gap-xs">
                    <span className={profile.disponible ? 'h-2.5 w-2.5 animate-pulse rounded-full bg-success' : 'h-2.5 w-2.5 rounded-full bg-text-tertiary'} />
                    <span className="text-label font-bold text-text-main">
                      {profile.disponible == null ? 'Statut inconnu' : profile.disponible ? 'En service' : 'Hors service'}
                      {profile.zone ? ` - ${profile.zone}` : ''}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="mb-lg">
            <ParametresPanel desktopColumns />
          </div>

          {err && !profile ? (
            <ApiErrorState
              title={tx("Impossible de charger votre profil")}
              message={err}
              onRetry={() => setReloadKey((k) => k + 1)}
              className="rounded-[14px] bg-bg-card px-md shadow-sm"
            />
          ) : !profile ? (
            <LoadingState variant="livreur-settings" label={tx("Chargement de votre profil…")} />
          ) : (
            <div className="grid grid-cols-1 gap-lg lg:grid-cols-12">
              <form onSubmit={save} className="flex flex-col gap-md rounded-[14px] bg-bg-card p-lg shadow-sm lg:col-span-7">
                <div className="flex items-center justify-between pb-sm">
                  <div className="flex items-center gap-sm">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-tint text-primary-container">
                      <MIcon name="badge" className="text-[20px]" />
                    </div>
                    <div>
                      <h2 className="font-h2 text-h2 font-semibold text-text-main">{tx("Profil & Identité")}</h2>
                      <p className="font-secondary text-micro text-text-secondary">{tx("Identifiants et zone géographique assignée")}</p>
                    </div>
                  </div>
                </div>
                <ProfilePhotoField
                  name={nomAffiche}
                  photo={photo}
                  onChange={(value) => { dirtyRef.current = true; setPhoto(value); }}
                  onClear={() => { dirtyRef.current = true; setPhoto(null); }}
                />
                <div className="flex items-center gap-md rounded-xl bg-bg-secondary p-md">
                  <div className="flex flex-1 flex-col gap-xs">
                    <div className="flex items-center gap-xs">
                      <span className="font-h3 text-h3 font-bold text-text-main">{nomAffiche}</span>
                      {profile.id != null && <span className="text-micro text-text-tertiary">#LIV-{profile.id}</span>}
                    </div>
                    <p className="font-secondary text-micro text-text-secondary">{profile.zone ? `Zone ${profile.zone}` : tx("Zone non attribuée")}</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-md sm:grid-cols-2">
                  <label className="flex flex-col gap-xs">
                    <span className="font-secondary text-secondary text-text-secondary">{tx("Prénom")}</span>
                    <input className={inputCls} type="text" value={prenom} onChange={(e) => { dirtyRef.current = true; setPrenom(e.target.value); }} maxLength={80} />
                  </label>
                  <label className="flex flex-col gap-xs">
                    <span className="font-secondary text-secondary text-text-secondary">{tx("Nom")}</span>
                    <input className={inputCls} type="text" value={nom} onChange={(e) => { dirtyRef.current = true; setNom(e.target.value); }} maxLength={80} />
                  </label>
                  <label className="flex flex-col gap-xs">
                    <span className="font-secondary text-secondary text-text-secondary">{tx("Téléphone direct")}</span>
                    <input className={inputCls} type="tel" value={telephone} onChange={(e) => { dirtyRef.current = true; setTelephone(e.target.value); }} maxLength={20} />
                  </label>
                  <label className="flex flex-col gap-xs">
                    <span className="font-secondary text-secondary text-text-secondary">{tx("Adresse e-mail")}</span>
                    <input className={inputCls} type="email" value={email} onChange={(e) => { dirtyRef.current = true; setEmail(e.target.value); }} autoComplete="email" maxLength={150} />
                  </label>
                  <label className="flex flex-col gap-xs sm:col-span-2">
                    <span className="font-secondary text-secondary text-text-secondary">{tx("Zone principale assignée")}</span>
                    <input
                      className={`${inputCls} opacity-70`}
                      type="text"
                      value={profile.zone ?? tx("Non attribuée")}
                      readOnly
                      title={tx("Attribuée par l'administration")}
                    />
                  </label>
                </div>
                <div className="flex justify-end pt-xs">
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex items-center gap-xs rounded-[10px] bg-primary-container px-md py-sm font-label text-label font-medium text-on-primary shadow-sm transition-all hover:bg-primary-hover active:scale-95 disabled:opacity-60"
                  >
                    <MIcon name="save" className="text-[18px]" />
                    {saving ? 'Enregistrement…' : tx("Mettre à jour le profil")}
                  </button>
                </div>
              </form>

              <StaffPayoutProfileCard className="lg:col-span-12" />

              <div className="flex flex-col gap-sm lg:hidden">
                <Link to="/" className="flex items-center justify-center gap-sm rounded-[10px] border border-border-default bg-bg-card py-sm font-label text-label font-semibold text-primary">
                  <MIcon name="storefront" className="text-[18px]" />
                  {tx("Espace client")}
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  className="flex items-center justify-center gap-sm rounded-[10px] border border-border-default bg-bg-card py-sm font-label text-label font-semibold text-error"
                >
                  <MIcon name="logout" className="text-[18px]" />
                  {tx("Déconnexion")}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </LivreurLayout>
  );
}
