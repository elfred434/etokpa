// Messagerie du livreur pour échanger avec le client sur une commande en cours.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearch } from '@tanstack/react-router';
import LivreurLayout from '../../../components/layout/livreur/LivreurLayout';
import MIcon from '../../../components/shared/MIcon';
import { SkeletonBlock } from '../../../components/shared/Skeleton';
import { isConversationClosed, type ConversationItem } from '../../../services/api/chat';
import { livreurApi } from '../../../services/api/livreur';
import { useGlobalRefreshTick } from '../../../hooks/useRefresh';
import { isLastRefreshBackground } from '../../../services/refresh/refreshBus';
import { subscribeRealtimeRefresh } from '../../../hooks/useRealtimeNotifications';
import { windowEcho } from '../../../services/realtime/echo';
import { currentUserId } from '../../../routes/authGuard';
import { extractApiError, formatApiError } from '../../../utils/apiError';
import { tr, tx } from '../../../i18n/tx';

interface UiMessage {
  id: string | number;
  senderId: number;
  contenu: string;
  createdAt?: string;
  pending?: boolean;
}

// Vérifie qu’une valeur est un objet dictionnaire exploitable (hors tableaux).
function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

// Helper rowsFrom : réalise le traitement métier associé.
function rowsFrom(response: unknown): Record<string, unknown>[] {
  if (Array.isArray(response)) return response.map((row) => asRecord(row)).filter((row): row is Record<string, unknown> => row !== null);
  const root = asRecord(response);
  const data = root?.data;
  if (Array.isArray(data)) return data.map((row) => asRecord(row)).filter((row): row is Record<string, unknown> => row !== null);
  const page = asRecord(data);
  if (Array.isArray(page?.data)) return page.data.map((row) => asRecord(row)).filter((row): row is Record<string, unknown> => row !== null);
  return [];
}

// Helper toUiMessage : réalise le traitement métier associé.
function toUiMessage(row: Record<string, unknown>): UiMessage | null {
  if (typeof row.contenu !== 'string') return null;
  const senderId = Number(row.sender_id);
  if (!Number.isFinite(senderId)) return null;
  const id = typeof row.id === 'number' || typeof row.id === 'string' ? row.id : `msg-${Date.now()}`;
  return {
    id,
    senderId,
    contenu: row.contenu,
    createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
  };
}

// Helper timeLabel : réalise le traitement métier associé.
function timeLabel(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// Composant de la page LivreurMessaging : gère le chargement des données et le rendu.
export default function LivreurMessagingPage() {
  const { commande: commandeRecherche } = useSearch({ from: '/livreur/messagerie' });
  const refreshTick = useGlobalRefreshTick();
  const refreshIsBackground = isLastRefreshBackground();
  const userId = currentUserId();
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const prevTickRef = useRef(refreshTick);
  const prevConvIdRef = useRef<number | null>(null);

  const loadConversations = useCallback(async (silent = false) => {
    if (!userId) {
      setLoadingConversations(false);
      return;
    }
    if (!silent) {
      setLoadingConversations(true);
      setProblem(null);
    }
    try {
      const response = await livreurApi.getConversations();
      const list = rowsFrom(response) as unknown as ConversationItem[];
      setConversations(list);
      setProblem(null);
      setActiveConversationId((previous) => {
        if (commandeRecherche) {
          const requested = list.find((conversation) => Number(conversation.order_id) === Number(commandeRecherche));
          return requested ? Number(requested.id) : null;
        }
        if (previous && list.some((conversation) => Number(conversation.id) === previous)) return previous;
        return list[0] ? Number(list[0].id) : null;
      });
    } catch (error) {
      if (!silent) {
        setProblem(formatApiError(extractApiError(error)));
      }
    } finally {
      if (!silent) {
        setLoadingConversations(false);
      }
    }
  }, [commandeRecherche, userId]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    const isTick = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    void loadConversations(isTick);
  }, [loadConversations, refreshTick]);

  // Abonne la messagerie aux événements temps réel sans ré-écouter à chaque tick.
  useEffect(() => {
    return subscribeRealtimeRefresh(['orders'], (event) => {
      if (event.scope === 'orders') void loadConversations(true);
    });
  }, [loadConversations]);

  // Exécute l’effet de bord React lors du montage ou de la mise à jour des dépendances.
  useEffect(() => {
    if (!activeConversationId) {
      prevConvIdRef.current = null;
      setMessages([]);
      return;
    }
    const convChanged = prevConvIdRef.current !== activeConversationId;
    prevConvIdRef.current = activeConversationId;
    let alive = true;
    if (convChanged) {
      setLoadingMessages(true);
      setMessages([]);
    }
    livreurApi
      .getMessages(activeConversationId)
      .then((response) => {
        if (!alive) return;
        setMessages(rowsFrom(response).map(toUiMessage).filter((message): message is UiMessage => message !== null));
      })
      .catch((error) => {
        if (!alive) return;
        if (convChanged || !refreshIsBackground) {
          setProblem(formatApiError(extractApiError(error)));
        }
      })
      .finally(() => {
        if (alive && convChanged) setLoadingMessages(false);
      });
    return () => {
      alive = false;
    };
  }, [activeConversationId, refreshTick, refreshIsBackground]);

  // Abonne le composant au canal temps réel Reverb et nettoie l’écoute au démontage.
  useEffect(() => {
    if (!activeConversationId || !userId) return undefined;
    const echo = windowEcho();
    if (!echo) return undefined;
    try {
      const channel = echo.private(`chat.${activeConversationId}`);
      const handler = (payload: { id?: number; sender_id?: number; contenu?: string; created_at?: string }) => {
        if (!payload.contenu || Number(payload.sender_id) === userId) return;
        const incoming: UiMessage = {
          id: payload.id ?? `rt-${Date.now()}`,
          senderId: Number(payload.sender_id ?? 0),
          contenu: payload.contenu,
          createdAt: payload.created_at,
        };
        setMessages((previous) => previous.some((message) => String(message.id) === String(incoming.id))
          ? previous
          : [...previous, incoming]);
      };
      channel.listen('message.sent', handler);
      return () => {
        channel.stopListening('message.sent', handler);
      };
    } catch {
      return undefined;
    }
  }, [activeConversationId, userId]);

  const activeConversation = conversations.find((conversation) => Number(conversation.id) === activeConversationId) ?? null;
  const activeClosed = isConversationClosed(activeConversation);
  const requestedConversationMissing = Boolean(
    commandeRecherche &&
    !loadingConversations &&
    !conversations.some((conversation) => Number(conversation.order_id) === Number(commandeRecherche)),
  );

  // Valide et transmet l’action sendMessage.
  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = input.trim();
    if (!content || !activeConversationId || !userId || sending || activeClosed) return;

    const temporaryId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: UiMessage = {
      id: temporaryId,
      senderId: userId,
      contenu: content,
      createdAt: new Date().toISOString(),
      pending: true,
    };
    setMessages((previous) => [...previous, optimistic]);
    setInput('');
    setSending(true);
    setProblem(null);
    try {
      const response = await livreurApi.sendMessage(activeConversationId, content);
      const savedRow = asRecord(asRecord(response)?.data);
      const saved = savedRow ? toUiMessage(savedRow) : null;
      setMessages((previous) => previous.map((message) => message.id === temporaryId
        ? (saved ?? { ...message, pending: false })
        : message));
    } catch (error) {
      setMessages((previous) => previous.filter((message) => message.id !== temporaryId));
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status === 423) {
        setConversations((previous) => previous.map((conversation) => (
          Number(conversation.id) === activeConversationId
            ? { ...conversation, statut: 'fermee' }
            : conversation
        )));
      }
      setProblem(formatApiError(extractApiError(error)));
    } finally {
      setSending(false);
    }
  };

  // Retourne le rendu JSX du composant.
  return (
    <LivreurLayout>
      <main className="mx-auto flex w-full max-w-[1280px] flex-col gap-4 p-3 sm:p-lg">
        <header className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="font-h2 text-h2 font-bold text-text-main">{tr('Messagerie', 'Messages')}</h1>
            <p className="mt-1 text-label text-text-secondary">{tr('Échangez avec le client au sujet de la livraison.', 'Chat with the customer about the delivery.')}</p>
          </div>
          {activeConversation && (
            <span className="rounded-full bg-primary-tint px-3 py-1 text-xs font-bold text-primary-container">
              #TOK-{activeConversation.order_id}
            </span>
          )}
        </header>

        {problem && (
          <div role="alert" className="rounded-lg border border-error bg-error-container p-3 text-label text-on-error-container">
            {problem}
          </div>
        )}
        {requestedConversationMissing && (
          <div role="status" className="rounded-lg border border-border-default bg-bg-secondary p-3 text-sm text-text-secondary">
            {tr(
              `Aucune conversation n’est encore associée à la commande #TOK-${commandeRecherche}.`,
              `No conversation is linked to order #TOK-${commandeRecherche} yet.`,
            )}
          </div>
        )}

        <section
          aria-label={tr('Messagerie client-livreur', 'Customer-rider messaging')}
          className="flex min-h-[420px] overflow-hidden rounded-2xl border border-border-default bg-bg-card shadow-sm"
          style={{ height: 'min(68dvh, 720px)' }}
        >
          <aside className={`${activeConversationId ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-border-default bg-bg-card md:w-[320px]`}>
            <div className="border-b border-border-default px-4 py-3">
              <h2 className="font-h3 text-h3 font-bold">{tr('Conversations', 'Conversations')}</h2>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {loadingConversations ? (
                <div className="space-y-3 p-4" aria-busy="true" aria-label={tx('Chargement des conversations…')}>
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="flex items-center gap-3">
                      <SkeletonBlock className="h-10 w-10 rounded-full shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <SkeletonBlock className="h-4 w-32" />
                        <SkeletonBlock className="h-3 w-20" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : conversations.length === 0 ? (
                <div className="p-4 text-sm text-text-secondary">
                  {tr('Aucune conversation assignée pour le moment.', 'No assigned conversations yet.')}
                </div>
              ) : conversations.map((conversation) => {
                const rowClosed = isConversationClosed(conversation);
                return (
                <button
                  type="button"
                  key={conversation.id}
                  aria-pressed={activeConversationId === Number(conversation.id)}
                  onClick={() => setActiveConversationId(Number(conversation.id))}
                  className={`flex w-full items-center gap-3 border-b border-border-default px-4 py-3 text-left transition-colors ${activeConversationId === Number(conversation.id) ? 'bg-primary-tint' : 'hover:bg-bg-secondary'}`}
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-container text-white">
                    <MIcon name="person" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-semibold">{tr('Client', 'Customer')} #{conversation.client_id}</span>
                      {rowClosed && (
                        <span className="rounded-full border border-border-default bg-bg-secondary px-2 py-0.5 text-[10px] font-semibold text-text-secondary">
                          {tr('Fermée', 'Closed')}
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-text-secondary">#TOK-{conversation.order_id}</span>
                  </span>
                  <MIcon name="chevron_right" className="text-text-tertiary" />
                </button>
                );
              })}
            </div>
          </aside>

          <div className={`${activeConversationId ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col bg-bg-app`}>
            {activeConversation ? (
              <>
                <header className="flex items-center gap-3 border-b border-border-default bg-bg-card px-3 py-3 sm:px-5">
                  <button
                    type="button"
                    className="rounded-lg p-1 text-text-secondary md:hidden"
                    aria-label={tx('Retour')}
                    onClick={() => setActiveConversationId(null)}
                  >
                    <MIcon name="arrow_back" />
                  </button>
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-container text-white">
                    <MIcon name="person" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate font-h3 text-h3 font-bold">{tr('Client', 'Customer')} #{activeConversation.client_id}</h2>
                    <p className="text-xs text-text-secondary">
                      {tr('Commande', 'Order')} #TOK-{activeConversation.order_id}
                      {activeClosed ? ` · ${tr('Conversation fermée', 'Conversation closed')}` : ''}
                    </p>
                  </div>
                </header>

                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-4 sm:px-5" aria-live="polite">
                  {loadingMessages ? (
                    <div className="space-y-3 p-2" aria-busy="true" aria-label={tx('Chargement des messages…')}>
                      <SkeletonBlock className="h-10 w-56 rounded-2xl" />
                      <SkeletonBlock className="ml-auto h-10 w-48 rounded-2xl" />
                      <SkeletonBlock className="h-12 w-64 max-w-full rounded-2xl" />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="m-auto max-w-sm text-center text-text-secondary">
                      <MIcon name="chat_bubble_outline" className="mb-2 text-4xl" />
                      <p className="font-semibold">{tr('Début de la conversation', 'Start of conversation')}</p>
                      <p className="mt-1 text-sm">{tr('Écrivez au client pour préciser le lieu de livraison.', 'Message the customer to clarify the delivery location.')}</p>
                    </div>
                  ) : messages.map((message) => {
                    const mine = message.senderId === userId;
                    return (
                      <div key={message.id} className={`flex max-w-[85%] flex-col gap-1 sm:max-w-[70%] ${mine ? 'self-end items-end' : 'self-start items-start'}`}>
                        <div className={`break-words rounded-2xl px-4 py-2.5 text-sm shadow-sm ${mine ? 'bg-primary-container text-white' : 'border border-border-default bg-bg-card text-text-main'} ${message.pending ? 'opacity-70' : ''}`}>
                          {message.contenu}
                        </div>
                        <span className="px-1 text-[11px] text-text-tertiary">
                          {timeLabel(message.createdAt)}{message.pending ? ` · ${tx('Envoi…')}` : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {activeClosed && (
                  <div
                    role="status"
                    className="flex items-center gap-2 border-t border-border-default bg-bg-secondary px-4 py-2.5 text-xs font-medium text-text-secondary sm:px-5"
                  >
                    <MIcon name="lock" className="shrink-0 text-[16px] text-text-tertiary" />
                    <span>
                      {tr(
                        'Cette conversation est fermée car la commande est livrée ou annulée.',
                        'This conversation is closed because the order is delivered or cancelled.',
                      )}
                    </span>
                  </div>
                )}

                <form onSubmit={sendMessage} className="flex items-center gap-2 border-t border-border-default bg-bg-card p-3 sm:px-5">
                  <input
                    aria-label={tr('Écrire un message', 'Write a message')}
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    maxLength={1000}
                    disabled={activeClosed}
                    placeholder={
                      activeClosed
                        ? tr('Conversation fermée — lecture seule', 'Conversation closed — read only')
                        : tx('Écrire un message...')
                    }
                    className="min-w-0 flex-1 rounded-full border border-border-default bg-bg-app px-4 py-2.5 text-sm outline-none focus:border-primary-container focus:ring-1 focus:ring-primary-container disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    aria-label={tr('Envoyer', 'Send')}
                    disabled={!input.trim() || sending || activeClosed}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-container text-white transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <MIcon name="send" />
                  </button>
                </form>
              </>
            ) : (
              <div className="m-auto max-w-sm p-6 text-center text-text-secondary">
                <MIcon name="chat_bubble_outline" className="mb-3 text-5xl text-text-tertiary" />
                <p className="font-semibold">{tr('Sélectionnez une conversation.', 'Select a conversation.')}</p>
              </div>
            )}
          </div>
        </section>
      </main>
    </LivreurLayout>
  );
}
