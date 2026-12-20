// Messagerie temps réel client ↔ livreur liée aux commandes assignées.
import { useEffect, useRef, useState } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import ClientNavbar from '../../../components/layout/client/ClientNavbar';
import ClientBottomNav from '../../../components/layout/client/ClientBottomNav';
import MIcon from '../../../components/shared/MIcon';
import { MessagingShellSkeleton } from '../../../components/shared/Skeleton';
import { alertApiError, apiErrorStatus } from '../../../utils/apiError';
import { useLanguage } from '../../../context/LanguageContext';
import { useAuthGuard } from '../../../hooks/useAuthGuard';
import { subscribeRealtimeRefresh } from '../../../hooks/useRealtimeNotifications';
import { useGlobalRefreshTick } from '../../../hooks/useRefresh';
import { windowEcho } from '../../../services/realtime/echo';
import { chatApi, isConversationClosed, ordersApi, type ConversationItem, type MessageItem } from '../../../services/api';
import { tx } from '../../../i18n/tx';

interface UIConversation {
  id: number;
  orderId: number | null;
  statut?: string | null;
  closedAt?: string | null;
  orderStatut?: string | null;
  riderName: string;
  riderInitials: string;
  orderCode: string;
  lastMessage: string;
  time: string;
}

interface UIMessage {
  id: string | number;
  text: string;
  sender: 'client' | 'rider';
  time: string;
}

interface ActiveOrderInfo {
  orderId: number;
  riderName: string;
  riderInitials: string;
  phone: string;
  total: number;
  statut: string;
  nbItems: number;
}

const STATUT_LABELS: Record<string, string> = {
  en_attente: 'En attente',
  en_preparation: 'En préparation',
  en_livraison: 'En livraison',
  livre: 'Livrée',
  annule: 'Annulée',
};

// Formate une date ISO en heure lisible (HH:MM).
const fmtTime = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';

// Formate un montant numérique en francs CFA (FCFA).
const fmtFCFA = (v: number) => `${Math.round(v).toLocaleString('fr-FR')} FCFA`;

// Extrait deux initiales à partir d’un nom complet.
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || 'LK';

// Composant de la page Messaging : gère le chargement des données et le rendu.
export default function MessagingPage() {
  const { isFr } = useLanguage();
  const { isAuthenticated, isLoading } = useAuthGuard('/connexion');
  const { commande: commandeRecherche } = useSearch({ from: '/messagerie' });
  const refreshTick = useGlobalRefreshTick();

  const [conversations, setConversations] = useState<UIConversation[]>([]);
  const [conversationsLoaded, setConversationsLoaded] = useState(false);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [activeOrder, setActiveOrder] = useState<ActiveOrderInfo | null>(null);
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const appliedQueryOrderRef = useRef<number | undefined>(undefined);
  const prevConvIdRef = useRef<number | null>(null);

  const currentUserId = (() => {
    const raw = localStorage.getItem('tokpa_user');
    try {
      return raw ? (JSON.parse(raw) as { id?: number }).id : null;
    } catch {
      return null;
    }
  })();

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    if (!isAuthenticated) return;

    const load = () => {
      chatApi
        .getConversations()
        .then((res) => {
          const list = (res?.data || (Array.isArray(res) ? res : [])) as Array<
            ConversationItem & { order?: { id?: number; statut?: string | null } | null }
          >;
          if (Array.isArray(list) && list.length > 0) {
            const mapped: UIConversation[] = list.map((c) => {
              const orderId = c.order_id ?? c.order?.id ?? null;
              const closed = isConversationClosed(c);
              return {
                id: c.id,
                orderId,
                statut: c.statut ?? null,
                closedAt: c.closed_at ?? null,
                orderStatut: c.order?.statut ?? null,
                riderName: isFr ? 'Livreur TOKPa' : 'TOKPa Rider',
                riderInitials: 'LK',
                orderCode: orderId ? `#TOK-${orderId}` : '—',
                lastMessage: closed
                  ? (isFr ? 'Conversation fermée' : 'Conversation closed')
                  : (isFr ? 'Discussion en cours…' : 'Ongoing discussion…'),
                time: fmtTime(c.updated_at),
              };
            });
            setConversations((prev) => {
              return mapped.map((m) => {
                const known = prev.find((p) => p.id === m.id);
                return known ? { ...m, riderName: known.riderName, riderInitials: known.riderInitials } : m;
              });
            });
            const shouldApplyQueryOrder =
              commandeRecherche != null && appliedQueryOrderRef.current !== commandeRecherche;
            if (shouldApplyQueryOrder) {
              appliedQueryOrderRef.current = commandeRecherche;
            }
            setActiveConvId((prev) => {
              if (shouldApplyQueryOrder) {
                const targeted = mapped.find((m) => Number(m.orderId) === Number(commandeRecherche));
                return targeted ? targeted.id : null;
              }
              if (prev && mapped.some((m) => m.id === prev)) return prev;
              return mapped[0]?.id ?? null;
            });
          } else {
            setConversations([]);
            setActiveConvId(null);
          }
          setConversationsLoaded(true);
        })
        .catch((err) => {
          setConversationsLoaded(true);
          alertApiError(err, 'chat-conversations');
        });
    };

    load();
    return subscribeRealtimeRefresh(['orders'], (event) => {
      if (event.scope === 'orders') load();
    });
  }, [isAuthenticated, isFr, commandeRecherche, refreshTick]);

  const activeConv = conversations.find((c) => c.id === activeConvId) ?? null;
  const activeConvOrderId = activeConv?.orderId ?? null;

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    if (!isAuthenticated || !activeConvId || !activeConvOrderId) {
      setActiveOrder(null);
      return;
    }

    let alive = true;
    setActiveOrder((prev) => (prev && Number(prev.orderId) === Number(activeConvOrderId) ? prev : null));

    ordersApi
      .getOrder(activeConvOrderId)
      .then((res) => {
        if (!alive) return;
        const o = res?.data ?? res;
        if (!o) return;
        const livreur = (o.livreur ?? {}) as { nom_complet?: string; telephone?: string };
        const riderName = livreur.nom_complet || (isFr ? 'Livreur TOKPa' : 'TOKPa Rider');
        const items = Array.isArray(o.items) ? o.items : [];
        const info: ActiveOrderInfo = {
          orderId: o.id ?? activeConvOrderId,
          riderName,
          riderInitials: initials(riderName),
          phone: livreur.telephone || '',
          total: Number(o.montant_total ?? 0),
          statut: o.statut ?? '',
          nbItems: items.length,
        };
        setActiveOrder(info);
        const riderInitials = initials(riderName);
        setConversations((prev) => {
          let changed = false;
          const next = prev.map((c) => {
            if (c.id !== activeConvId || (c.riderName === riderName && c.riderInitials === riderInitials)) return c;
            changed = true;
            return { ...c, riderName, riderInitials };
          });
          return changed ? next : prev;
        });
      })
      .catch((err) => {
        if (!alive) return;
        alertApiError(err, 'chat-order');
      });

    return () => {
      alive = false;
    };
  }, [isAuthenticated, activeConvId, activeConvOrderId, isFr, refreshTick]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    if (!isAuthenticated || !activeConvId) {
      prevConvIdRef.current = null;
      setMessages([]);
      return;
    }

    const convChanged = prevConvIdRef.current !== activeConvId;
    prevConvIdRef.current = activeConvId;
    let alive = true;
    if (convChanged) {
      setMessages([]);
    }

    chatApi
      .getMessages(activeConvId)
      .then((res) => {
        if (!alive) return;
        const msgs = (res?.data?.data || res?.data || (Array.isArray(res) ? res : [])) as MessageItem[];
        if (Array.isArray(msgs)) {
          setMessages(
            msgs.map((m) => ({
              id: m.id,
              text: m.contenu,
              sender: m.sender_id === currentUserId ? 'client' : 'rider',
              time: fmtTime(m.created_at),
            })),
          );
        }
      })
      .catch((err) => {
        if (!alive) return;
        alertApiError(err, 'chat-messages');
      });

    return () => {
      alive = false;
    };
  }, [isAuthenticated, activeConvId, currentUserId, refreshTick]);

  // Abonne le composant au canal temps réel Reverb et nettoie l’écoute au démontage.
  useEffect(() => {
    if (!isAuthenticated || !activeConvId || !currentUserId) return;
    const echo = windowEcho();
    if (!echo) return;

    const channel = echo.private(`chat.${activeConvId}`);
    const handler = (data: { sender_id: number; contenu: string; created_at?: string; id?: number }) => {
      if (data.sender_id === currentUserId) return;
      setMessages((prev) => [
        ...prev,
        {
          id: data.id ?? `rt_${Date.now()}`,
          text: data.contenu,
          sender: 'rider',
          time: fmtTime(data.created_at),
        },
      ]);
    };
    channel.listen('message.sent', handler);
    return () => {
      channel.stopListening('message.sent', handler);
    };
  }, [isAuthenticated, activeConvId, currentUserId]);

  if (isLoading || !isAuthenticated) {
    return (
      <div className="flex h-[100dvh] flex-col overflow-hidden bg-bg-app font-body text-text-main">
        <ClientNavbar />
        <MessagingShellSkeleton label={tx('Chargement de la messagerie…')} />
        <ClientBottomNav />
      </div>
    );
  }

  const scopedOrder =
    activeOrder && activeConvOrderId != null && Number(activeOrder.orderId) === Number(activeConvOrderId)
      ? activeOrder
      : null;
  const isClosed = isConversationClosed(
    activeConv
      ? {
          statut: activeConv.statut,
          closed_at: activeConv.closedAt,
          order: { statut: scopedOrder?.statut ?? activeConv.orderStatut },
        }
      : null,
    scopedOrder?.statut,
  );

  // Gère l’action utilisateur SendMessage.
  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const currentText = inputText.trim();
    if (!currentText || !activeConvId || isClosed) return;

    setInputText('');
    setEmojiOpen(false);
    const optimisticMsg: UIMessage = {
      id: `msg_${Date.now()}`,
      text: currentText,
      sender: 'client',
      time: fmtTime(new Date().toISOString()),
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      await chatApi.sendMessage(activeConvId, currentText);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticMsg.id));
      if (apiErrorStatus(err) === 423) {
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConvId ? { ...c, statut: 'fermee', lastMessage: isFr ? 'Conversation fermée' : 'Conversation closed' } : c)),
        );
      } else {
        setInputText(currentText);
      }
      alertApiError(err, 'chat-send');
    }
  };
  const trackOrderId = activeConvOrderId ?? scopedOrder?.orderId ?? null;
  const riderName = scopedOrder?.riderName ?? activeConv?.riderName ?? (isFr ? 'Livreur TOKPa' : 'TOKPa Rider');
  const riderInitials = scopedOrder?.riderInitials ?? activeConv?.riderInitials ?? 'LK';
  const requestedConversationMissing = Boolean(
    commandeRecherche &&
    conversationsLoaded &&
    !conversations.some((c) => Number(c.orderId) === Number(commandeRecherche)),
  );

  // Retourne le rendu JSX du composant.
  return (
    <div className="bg-bg-app font-body text-text-main flex h-[100dvh] flex-col overflow-hidden pb-20 lg:pb-0">
      <ClientNavbar />

      <main className="mt-[52px] flex min-h-0 flex-1">
        <aside className={`${activeConvId ? 'hidden lg:flex' : 'flex'} h-full w-full flex-col border-r border-border-default bg-bg-card lg:w-[320px]`}>
          <div className="p-md flex justify-between items-center">
            <h2 className="font-h2 text-h2 text-text-main font-bold">{isFr ? 'Messages' : 'Messages'}</h2>
            <Link
              to="/commandes"
              aria-label={isFr ? tx("Voir mes commandes") : 'View my orders'}
              title={isFr ? tx("Ouvrir une discussion depuis une commande") : 'Open chat from an order'}
              className="text-primary-container hover:bg-primary-tint p-sm rounded-lg transition-all active:scale-[0.97] cursor-pointer"
            >
              <MIcon name="edit_square" />
            </Link>
          </div>

          <div className="flex-1 overflow-y-auto">
            {conversations.length === 0 ? (
              <div className="p-md">
                <div className="bg-bg-app border border-border-default rounded-lg p-md text-center">
                  <MIcon name="chat_bubble_outline" className="text-3xl text-text-tertiary mb-2" />
                  <p className="font-label text-label text-text-secondary font-bold">
                    {isFr ? tx("Aucune conversation") : 'No conversation'}
                  </p>
                  <p className="text-xs text-text-tertiary mt-1">
                    {isFr
                      ? 'Le chat s\u2019ouvre dès qu\u2019un livreur est assigné à l\u2019une de vos commandes.'
                      : 'Chat opens once a rider is assigned to one of your orders.'}
                  </p>
                </div>
              </div>
            ) : (
              conversations.map((c) => {
                const rowClosed = isConversationClosed({
                  statut: c.statut,
                  closed_at: c.closedAt,
                  order: { statut: c.orderStatut },
                });
                return (
                <div
                  key={c.id}
                  onClick={() => setActiveConvId(c.id)}
                  className={clsx('p-md flex gap-md cursor-pointer transition-all border-b border-border-default/50', {
                    'bg-primary-tint border-l-[3px] border-primary-container': activeConvId === c.id,
                    'hover:bg-bg-secondary': activeConvId !== c.id,
                  })}
                >
                  <div className="relative shrink-0">
                    <div className="w-12 h-12 rounded-full bg-success-dark flex items-center justify-center text-white font-bold text-h3">
                      {c.riderInitials}
                    </div>
                    <div className={clsx('absolute bottom-0 right-0 w-3 h-3 border-2 border-white rounded-full', rowClosed ? 'bg-text-tertiary' : 'bg-success')} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-center mb-xs">
                      <h3 className="font-h3 text-h3 text-text-main truncate font-bold">{c.riderName}</h3>
                      <span className="font-micro text-micro text-text-tertiary">{c.time}</span>
                    </div>
                    <p className={clsx('font-secondary text-secondary truncate mb-sm font-medium', rowClosed ? 'text-text-tertiary' : 'text-primary-dark')}>
                      {c.lastMessage}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-sm py-[2px] bg-primary-container text-white text-micro font-bold rounded-full inline-block">
                        {c.orderCode}
                      </span>
                      {rowClosed && (
                        <span className="px-sm py-[2px] bg-bg-secondary text-text-secondary border border-border-default text-micro font-semibold rounded-full inline-block">
                          {isFr ? 'Fermée' : 'Closed'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                );
              })
            )}
          </div>
        </aside>

        <section className={`${activeConvId ? 'flex' : 'hidden lg:flex'} relative h-full min-w-0 flex-1 flex-col bg-bg-app`}>
          <header className="z-10 flex h-[64px] items-center justify-between gap-2 border-b border-border-default bg-bg-card px-3 sm:px-lg">
            <div className="flex min-w-0 items-center gap-2 sm:gap-md">
              <button
                type="button"
                className="shrink-0 rounded-lg p-1 text-text-secondary lg:hidden"
                aria-label={tx("Retour")}
                onClick={() => setActiveConvId(null)}
              >
                <MIcon name="arrow_back" />
              </button>
              <div className="w-10 h-10 rounded-full bg-success-dark flex items-center justify-center text-white font-bold">
                {riderInitials}
              </div>
              <div className="min-w-0">
                <h2 className="truncate font-h3 text-h3 font-bold leading-none text-text-main">{riderName}</h2>
                <div className="flex items-center gap-xs mt-1">
                  <span className={clsx('w-2 h-2 rounded-full inline-block', isClosed ? 'bg-text-tertiary' : 'bg-success')} />
                  <span className={clsx('text-secondary font-label text-xs font-semibold', isClosed ? 'text-text-tertiary' : 'text-success')}>
                    {isClosed
                      ? (isFr ? 'Conversation fermée' : 'Conversation closed')
                      : (isFr ? 'Livreur TOKPa' : 'TOKPa Rider')}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-sm">
              {scopedOrder?.phone && (
                <a
                  href={`tel:${scopedOrder.phone.replace(/\s/g, '')}`}
                  className="p-sm text-text-secondary hover:bg-primary-tint hover:text-primary-container rounded-lg transition-all"
                >
                  <MIcon name="call" />
                </a>
              )}
              {trackOrderId && scopedOrder?.statut !== 'annule' && (
                <Link
                  to="/commandes/suivi"
                  search={{ order: String(trackOrderId) }}
                  className="p-sm text-text-secondary hover:bg-primary-tint hover:text-primary-container rounded-lg transition-all"
                >
                  <MIcon name="map" />
                </Link>
              )}
            </div>
          </header>

          {trackOrderId && (
            <div className="m-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary-light bg-primary-tint px-3 py-2 sm:m-md sm:px-md">
              <div className="flex min-w-0 items-center gap-sm">
                <MIcon name="shopping_bag" className="shrink-0 text-primary-container" />
                <span className="font-label text-label text-text-main break-words">
                  {isFr ? tx("Commande") : 'Order'}{' '}
                  <strong className="text-primary-container">#TOK-{trackOrderId}</strong>
                  {scopedOrder ? (
                    <>
                      {' '}· {fmtFCFA(scopedOrder.total)} · {STATUT_LABELS[scopedOrder.statut] ?? scopedOrder.statut}
                    </>
                  ) : null}
                </span>
              </div>
              {scopedOrder?.statut !== 'annule' && (
                <Link
                  to="/commandes/suivi"
                  search={{ order: String(trackOrderId) }}
                  className="text-primary-container font-bold text-label hover:underline"
                >
                  {isFr ? tx("Suivre") : 'Track'}
                </Link>
              )}
            </div>
          )}

          <div className="flex flex-1 flex-col gap-md overflow-y-auto px-3 pb-xl sm:px-lg">
            {requestedConversationMissing && (
              <div role="status" className="mt-3 rounded-lg border border-border-default bg-bg-card p-3 text-sm text-text-secondary">
                {isFr
                  ? `Aucune conversation n’est encore associée à la commande #TOK-${commandeRecherche}.`
                  : `No conversation is linked to order #TOK-${commandeRecherche} yet.`}
              </div>
            )}
            {!activeConvId ? (
              <div className="m-auto text-center">
                <MIcon name="chat_bubble_outline" className="text-5xl text-text-tertiary mb-3" />
                <p className="font-label text-label text-text-secondary font-bold">
                  {isFr ? 'Sélectionnez une conversation' : 'Select a conversation'}
                </p>
              </div>
            ) : messages.length === 0 ? (
              <div className="m-auto text-center">
                <MIcon name="chat" className="text-5xl text-text-tertiary mb-3" />
                <p className="font-label text-label text-text-secondary font-bold">
                  {isFr ? tx("Début de la conversation") : 'Start of the conversation'}
                </p>
                <p className="text-xs text-text-tertiary mt-1">
                  {isFr
                    ? tx("Écrivez au livreur pour préciser le lieu de livraison.")
                    : 'Message the rider to clarify the delivery spot.'}
                </p>
              </div>
            ) : (
              <>
                <div className="flex justify-center my-md">
                  <span className="px-md py-1 bg-border-default rounded-full text-text-secondary text-micro font-bold">
                    {isFr ? "AUJOURD'HUI" : 'TODAY'}
                  </span>
                </div>
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={clsx('flex flex-col gap-xs max-w-[70%]', {
                      'items-start self-start': msg.sender === 'rider',
                      'items-end self-end': msg.sender === 'client',
                    })}
                  >
                    <div
                      className={clsx('p-md shadow-sm text-body rounded-xl', {
                        'bg-bg-card bubble-received text-text-main border border-border-default/50':
                          msg.sender === 'rider',
                        'bg-primary-container bubble-sent text-white shadow-md': msg.sender === 'client',
                      })}
                    >
                      {msg.text}
                    </div>
                    <span className="text-micro text-text-tertiary px-1">{msg.time}</span>
                  </div>
                ))}
              </>
            )}
          </div>

          {activeConvId && isClosed && (
            <div
              role="status"
              className="flex items-center gap-2 border-t border-border-default bg-bg-secondary px-4 py-2.5 text-xs font-medium text-text-secondary sm:px-lg"
            >
              <MIcon name="lock" className="text-[16px] shrink-0 text-text-tertiary" />
              <span>
                {isFr
                  ? 'Cette conversation est fermée car la commande est livrée ou annulée.'
                  : 'This conversation is closed because the order is delivered or cancelled.'}
              </span>
            </div>
          )}

          <footer className="relative flex items-center gap-2 border-t border-border-default bg-bg-card p-3 sm:gap-md sm:px-lg">
            {emojiOpen && !isClosed && (
              <div className="absolute bottom-full right-14 mb-2 flex items-center gap-1 rounded-xl border border-border-default bg-bg-card p-2 shadow-lg z-20">
                {['👋', '👍', '🙏', '✅', '📍', '🚚', '📦', '😊'].map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => {
                      setInputText((prev) => `${prev}${em}`);
                      setEmojiOpen(false);
                      inputRef.current?.focus();
                    }}
                    className="rounded-lg p-1.5 text-lg hover:bg-bg-secondary cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              disabled={!activeConvId || isClosed}
              aria-label={isFr ? tx("Insérer la référence de commande") : 'Insert order reference'}
              title={isFr ? tx("Insérer la référence de commande") : 'Insert order reference'}
              onClick={() => {
                if (activeConvOrderId) {
                  setInputText((prev) => (prev ? `${prev} #TOK-${activeConvOrderId}` : `Commande #TOK-${activeConvOrderId} : `));
                  inputRef.current?.focus();
                } else {
                  toast(isFr ? tx("Seuls les messages texte sont pris en charge.") : 'Only text messages are supported.');
                }
              }}
              className="text-text-tertiary hover:text-text-secondary transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
            >
              <MIcon name="attach_file" />
            </button>
            <form onSubmit={handleSendMessage} className="flex min-w-0 flex-1 items-center rounded-full bg-bg-app px-3 sm:px-md">
              <input
                ref={inputRef}
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                disabled={!activeConvId || isClosed}
                placeholder={
                  isClosed
                    ? (isFr ? 'Conversation fermée — lecture seule' : 'Conversation closed — read only')
                    : (isFr ? tx("Écrire un message...") : 'Type a message...')
                }
                className="bg-transparent border-none focus:ring-0 text-body py-[10px] w-full text-sm outline-none disabled:cursor-not-allowed disabled:opacity-60"
              />
              <button
                type="button"
                disabled={!activeConvId || isClosed}
                aria-label={isFr ? tx("Ajouter un emoji") : 'Add emoji'}
                onClick={() => setEmojiOpen((o) => !o)}
                className="text-text-tertiary hover:text-primary-container transition-colors ml-sm cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
              >
                <MIcon name="mood" />
              </button>
            </form>
            <button
              type="button"
              onClick={() => handleSendMessage()}
              disabled={!activeConvId || isClosed}
              aria-label={isFr ? tx("Envoyer le message") : 'Send message'}
              className="w-10 h-10 bg-primary-container text-white rounded-full flex items-center justify-center shadow-lg hover:bg-primary-hover active:scale-95 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
            >
              <MIcon name="send" style={{ fontVariationSettings: "'FILL' 1" }} />
            </button>
          </footer>
        </section>
      </main>

      <ClientBottomNav />
    </div>
  );
}
