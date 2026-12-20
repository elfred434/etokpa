// Tableau de bord du livreur affichant les courses assignées et les statistiques du jour.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import LivreurLayout from '../../../components/layout/livreur/LivreurLayout';
import MIcon from '../../../components/shared/MIcon';
import ApiErrorState from '../../../components/shared/ApiErrorState';
import LoadingState from '../../../components/shared/LoadingState';
import { authApi, livreurApi } from '../../../services/api';
import { fmtFcfa, listOf } from '../../../services/api/unwrap';
import { alertApiError } from '../../../utils/apiError';
import { currentUserName, initialsOf } from '../../../routes/authGuard';
import { useLanguage } from '../../../context/LanguageContext';
import { tr, tx } from '../../../i18n/tx';
import { useGlobalRefreshTick } from '../../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../../services/refresh/refreshBus';

import LivreurDecisionButtons from '../LivreurDecisionButtons';
import {
  articlesCount,
  dateHeure,
  destination,
  fetchDeliveries,
  fetchLivreurProfile,
  isDeliveryAccepted,
  statutLabel,
  tokRef,
  unwrapOrder,
  type LivreurOrder,
  type LivreurProfile,
} from '../livreurData';

// Composant de la page LivreurDashboard : gère le chargement des données et le rendu.
export default function LivreurDashboardPage() {
  useLanguage();
  const navigate = useNavigate();
  const nom = currentUserName();
  const [deliveries, setDeliveries] = useState<LivreurOrder[] | null>(null);
  const [delivErr, setDelivErr] = useState<string | null>(null);
  const [dash, setDash] = useState<{ commandes: number; en_cours: number } | null>(null);
  const [recent, setRecent] = useState<LivreurOrder[] | null>(null);
  const [histTotal, setHistTotal] = useState<number | null>(null);
  const [histErr, setHistErr] = useState<string | null>(null);
  const [profile, setProfile] = useState<LivreurProfile | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const prevTickRef = useRef(refreshTick);
  const retry = () => setReloadKey((k) => k + 1);

  // Charge ou synchronise les données depuis l’API au montage ou lors d’un changement de dépendance.
  useEffect(() => {
    let alive = true;
    const isTick = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    const isBackground = isTick && refreshIsBackground;
    if (!isBackground) {
      setDelivErr(null);
      setHistErr(null);
    }
    fetchDeliveries()
      .then((l) => {
        if (!alive) return;
        setDeliveries(l);
        setDelivErr(null);
      })
      .catch((e) => {
        if (!alive || isBackground) return;
        setDelivErr(alertApiError(e, 'livreur-load'));
      });
    authApi
      .getDashboard()
      .then((d) => alive && setDash({ commandes: Number(d?.commandes ?? 0), en_cours: Number(d?.en_cours ?? 0) }))
      .catch((e) => {
        if (!alive || isBackground) return;
        alertApiError(e, 'livreur-load');
      });
    livreurApi
      .getHistory(1)
      .then((res: { meta?: { total?: number } }) => {
        if (!alive) return;
        setRecent(listOf(res).map(unwrapOrder).slice(0, 5));
        setHistTotal(Number(res?.meta?.total ?? 0));
        setHistErr(null);
      })
      .catch((e) => {
        if (!alive || isBackground) return;
        setHistErr(alertApiError(e, 'livreur-load'));
      });
    fetchLivreurProfile(true)
      .then((p) => alive && setProfile(p))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [reloadKey, refreshTick, refreshIsBackground]);

  const active = deliveries?.find((o) => o.statut === 'en_livraison') ?? null;
  const pending = (deliveries ?? []).filter((o) => o.statut !== 'en_livraison');
  const terminees = dash ? dash.commandes - dash.en_cours : null;
  const succes = terminees && terminees > 0 && histTotal != null ? Math.round((histTotal / terminees) * 100) : null;

  const drop = (id: number) => setDeliveries((l) => (l ?? []).filter((x) => x.id !== id));

  // Retourne le rendu JSX du composant.
  return (
    <LivreurLayout>
      <div className="mx-auto max-w-[1280px] space-y-lg p-4 sm:p-lg">
        <div className="grid grid-cols-1 gap-md lg:grid-cols-4">
          <div className="flex flex-col justify-between rounded-lg border border-border-default bg-bg-card p-md shadow-sm lg:col-span-1">
            <div className="mb-md flex items-center justify-between">
              {profile?.disponible != null ? (
                <div
                  className={
                    profile.disponible
                      ? 'flex items-center gap-xs rounded-full bg-success-light px-sm py-xs text-success'
                      : 'flex items-center gap-xs rounded-full bg-bg-secondary px-sm py-xs text-text-secondary'
                  }
                >
                  <div className={profile.disponible ? 'h-2 w-2 rounded-full bg-success' : 'h-2 w-2 rounded-full bg-text-tertiary'} />
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    {profile.disponible ? tx("Disponible") : 'Indisponible'}
                  </span>
                </div>
              ) : (
                <span />
              )}
            </div>
            <div className="flex flex-col items-center py-sm">
              <div className="mb-sm flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border-4 border-primary-light bg-primary-tint text-2xl font-bold text-primary">
                {initialsOf(nom, 'LV')}
              </div>
              <h2 className="text-center font-h2 text-h2 text-text-main">{nom ?? tx("Livreur")}</h2>
              <p className="font-secondary text-secondary">{profile?.zone ? `Zone ${profile.zone}` : tx("Zone non attribuée")}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-md md:grid-cols-3 lg:col-span-3">
            <div className="flex items-center gap-md rounded-lg border border-border-default bg-bg-card p-lg shadow-sm">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary-tint text-primary">
                <MIcon name="motorcycle" className="text-3xl" />
              </div>
              <div>
                <p className="font-label text-text-secondary">{tx("Courses")}</p>
                <h3 className="font-h1 text-h1 text-primary">{dash ? String(dash.commandes).padStart(2, '0') : '—'}</h3>
                <p className="text-[11px] font-bold text-text-secondary">{tx("Assignées depuis le début")}</p>
              </div>
            </div>
            <div className="flex items-center gap-md rounded-lg border border-border-default bg-bg-card p-lg shadow-sm">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-success-light text-success">
                <MIcon name="task_alt" className="text-3xl" />
              </div>
              <div>
                <p className="font-label text-text-secondary">{tx("Succès")}</p>
                <h3 className="font-h1 text-h1 text-success">{succes != null ? `${succes}%` : '—'}</h3>
                <p className="text-[11px] font-bold text-text-secondary">
                  {terminees ? `${histTotal ?? 0} livrées sur ${terminees} terminées` : tx("Aucune course terminée")}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-md rounded-lg border border-border-default bg-bg-card p-lg shadow-sm">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-light text-amber-text">
                <MIcon name="pending_actions" className="text-3xl" />
              </div>
              <div>
                <p className="font-label text-text-secondary">{tx("En cours")}</p>
                <h3 className="font-h1 text-h1 text-on-surface">{dash ? String(dash.en_cours) : '—'}</h3>
                <p className="text-[11px] font-bold text-text-secondary">{tx("À préparer ou à livrer")}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-lg lg:grid-cols-2">
          <section className="space-y-md">
            <h3 className="flex items-center gap-sm font-h2 text-h2 text-text-main">
              <MIcon name="speed" className="text-primary" />
              {tx("En livraison")}
            </h3>
            {delivErr && deliveries === null ? (
              <ApiErrorState
                title={tx("Impossible de charger vos courses")}
                message={delivErr}
                onRetry={retry}
                className="rounded-lg border border-border-default bg-bg-card px-md"
              />
            ) : deliveries === null ? (
              <LoadingState variant="livreur-active" label={tx("Chargement de vos courses…")} />
            ) : active ? (
              <div className="rounded-lg border-l-4 border-primary bg-bg-card p-lg shadow-sm">
                <div className="mb-md flex items-start justify-between gap-md">
                  <div>
                    <span className="rounded bg-primary-tint px-sm py-1 text-xs font-bold text-primary">{tokRef(active.id)}</span>
                    <h4 className="mt-sm font-h3 text-h3">{active.landmark?.nom ?? tx("Point de repère non renseigné")}</h4>
                    <p className="text-sm text-secondary">
                      {tr(`${articlesCount(active)} article(s)`, `${articlesCount(active)} item(s)`)} · {statutLabel(active.statut)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-price text-primary">{fmtFcfa(active.montant_total)}</p>
                    <p className="text-[11px] text-text-secondary">{tr(`Livraison : ${fmtFcfa(active.frais_livraison)}`, `Delivery: ${fmtFcfa(active.frais_livraison)}`)}</p>
                  </div>
                </div>
                <div className="mb-lg flex items-center gap-md rounded-lg bg-bg-secondary p-md">
                  <MIcon name="location_on" className="text-text-secondary" />
                  <div className="flex-1">
                    <p className="text-xs font-bold uppercase text-text-secondary">{tx("Destination")}</p>
                    <p className="text-sm">{destination(active)}</p>
                  </div>
                </div>
                <div className="flex flex-col gap-sm sm:flex-row">
                  <Link
                    to="/livreur/course"
                    search={{ commande: active.id }}
                    className="block flex-1 rounded-xl bg-[#F97316] py-3.5 text-center text-[15px] font-bold text-white shadow-lg shadow-orange-500/20 transition-all hover:bg-[#EA580C] active:scale-95"
                  >
                    {tx("Voir la course active")}
                  </Link>
                  <Link
                    to="/livreur/messagerie"
                    search={{ commande: active.id }}
                    className="inline-flex items-center justify-center gap-xs rounded-xl border border-border-default bg-bg-app px-4 py-3.5 text-[15px] font-bold text-text-main transition-colors hover:border-primary hover:bg-primary-tint"
                  >
                    <MIcon name="chat_bubble" className="text-primary text-[18px]" />
                    {tx("Chat")}
                  </Link>
                </div>
                {!isDeliveryAccepted(active) && (
                  <div className="mt-3">
                    <LivreurDecisionButtons
                      orderId={active.id}
                      accepted={Boolean(active.accepted)}
                      decisionStatut={active.decisionStatut}
                      orderStatus={active.statut}
                      layout="stack"
                      onAccepted={() => navigate({ to: '/livreur/course', search: { commande: active.id } })}
                      onRefused={() => drop(active.id)}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-border-default bg-bg-card p-lg text-center text-secondary text-text-secondary shadow-sm">
                {tx("Aucune livraison en cours pour le moment.")}
              </div>
            )}
          </section>

          <section className="space-y-md">
            <h3 className="flex items-center justify-between font-h2 text-h2 text-text-main">
              <span className="flex items-center gap-sm">
                <MIcon name="pending_actions" className="text-secondary-container" />
                En attente ({pending.length})
              </span>
              <Link to="/livreur/course" className="text-sm font-bold text-primary hover:underline">
                {tx("Voir tout")}
              </Link>
            </h3>
            <div className="space-y-md">
              {deliveries !== null && pending.length === 0 && (
                <div className="rounded-lg border border-border-default bg-bg-card p-lg text-center text-secondary text-text-secondary shadow-sm">
                  {tx("Aucune course en attente.")}
                </div>
              )}
              {pending.map((o) => (
                <div
                  key={o.id}
                  className="flex flex-col justify-between gap-md rounded-lg border border-border-default bg-bg-card p-md shadow-sm transition-all hover:border-primary/30 md:flex-row md:items-center"
                >
                  <div className="flex items-center gap-md">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-container">
                      <MIcon name="inventory_2" className="text-on-surface-variant" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-h3 text-h3">{o.landmark?.nom ?? tx("Point de repère non renseigné")}</h4>
                        {isDeliveryAccepted(o) && (
                          <span className="rounded-full bg-success-light px-2 py-0.5 text-[11px] font-bold text-success-dark">
                            {tx("Acceptée")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-secondary">
                        {tokRef(o.id)} • {tr(`${articlesCount(o)} article(s)`, `${articlesCount(o)} item(s)`)} • {statutLabel(o.statut)}
                      </p>
                    </div>
                  </div>
                  <div className="ml-auto flex items-center gap-sm">
                    <div className="mr-sm text-right">
                      <p className="font-price text-lg text-on-surface">{fmtFcfa(o.montant_total)}</p>
                    </div>
                    {isDeliveryAccepted(o) ? (
                      <Link
                        to="/livreur/course"
                        search={{ commande: o.id }}
                        className="rounded-lg bg-primary px-md py-sm text-xs font-bold text-white transition-colors hover:bg-primary-hover"
                      >
                        {tx("Ouvrir la course")}
                      </Link>
                    ) : (
                      <LivreurDecisionButtons
                        orderId={o.id}
                        accepted={Boolean(o.accepted)}
                        decisionStatut={o.decisionStatut}
                        orderStatus={o.statut}
                        onAccepted={() => navigate({ to: '/livreur/course', search: { commande: o.id } })}
                        onRefused={() => drop(o.id)}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <section className="space-y-md">
          <h3 className="flex items-center gap-sm font-h2 text-h2 text-text-main">
            <MIcon name="event_available" className="text-success" />
            {tx("Dernières livraisons")}
          </h3>
          {histErr && recent === null ? (
            <ApiErrorState
              title={tx("Impossible de charger l'historique")}
              message={histErr}
              onRetry={retry}
              className="rounded-lg border border-border-default bg-bg-card px-md"
            />
          ) : recent === null ? (
            <LoadingState variant="table" label={tx("Chargement de l'historique…")} />
          ) : recent.length === 0 ? (
            <div className="rounded-lg border border-border-default bg-bg-card p-lg text-center text-secondary text-text-secondary shadow-sm">
              {tx("Aucune livraison effectuée pour le moment.")}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border-default bg-bg-card shadow-sm">
              <table className="w-full border-collapse text-left">
                <thead className="bg-bg-secondary">
                  <tr>
                    <th className="px-lg py-md font-label text-xs uppercase tracking-wider text-text-secondary">{tx("ID Course")}</th>
                    <th className="px-lg py-md font-label text-xs uppercase tracking-wider text-text-secondary">{tx("Destination")}</th>
                    <th className="px-lg py-md font-label text-xs uppercase tracking-wider text-text-secondary">{tx("Commande du")}</th>
                    <th className="px-lg py-md font-label text-xs uppercase tracking-wider text-text-secondary">{tx("Frais de livraison")}</th>
                    <th className="px-lg py-md font-label text-xs uppercase tracking-wider text-text-secondary">{tx("Statut")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {recent.map((o) => (
                    <tr key={o.id} className="transition-colors hover:bg-bg-secondary">
                      <td className="px-lg py-md font-bold text-primary">{tokRef(o.id)}</td>
                      <td className="px-lg py-md">
                        <p className="text-sm font-medium">{o.landmark?.nom ?? '—'}</p>
                        <p className="text-xs text-text-secondary">{o.description_lieu || `${tr(`${articlesCount(o)} article(s)`, `${articlesCount(o)} item(s)`)}`}</p>
                      </td>
                      <td className="px-lg py-md text-sm">{dateHeure(o.created_at)}</td>
                      <td className="px-lg py-md font-price text-sm">{fmtFcfa(o.frais_livraison)}</td>
                      <td className="px-lg py-md">
                        <span className="rounded-full bg-success-light px-sm py-1 text-[10px] font-bold uppercase text-success">
                          {statutLabel(o.statut)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </LivreurLayout>
  );
}
