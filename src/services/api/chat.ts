// Appels API de messagerie client ↔ livreur (conversations et messages).
import { apiClient } from './client';

export interface ConversationItem {
  id: number;
  order_id: number;
  client_id: number;
  livreur_id: number;
  statut?: 'ouverte' | 'fermee' | string | null;
  closed_at?: string | null;
  created_at: string;
  updated_at: string;
  order?: ({ id?: number; statut?: string | null } & Record<string, unknown>) | null;
}

export interface MessageItem {
  id: number;
  conversation_id: number;
  sender_id: number;
  contenu: string;
  lu: boolean;
  created_at: string;
  sender?: {
    id: number;
    nom: string;
    prenom: string;
    nom_complet: string;
  };
}

export function isConversationClosed(
  conversation?: {
    statut?: string | null;
    closed_at?: string | null;
    order?: { statut?: string | null } | null;
  } | null,
  orderStatus?: string | null,
): boolean {
  if (!conversation && !orderStatus) return false;
  if (conversation?.statut === 'fermee' || Boolean(conversation?.closed_at)) return true;
  const st = String(orderStatus ?? conversation?.order?.statut ?? '').toLowerCase();
  return st === 'livre' || st === 'annule';
}

// Regroupe les appels API du module chat.
export const chatApi = {
  // Appelle GET /conversations via le client API.
  getConversations: async () => {
    const response = await apiClient.get<{ data: ConversationItem[] }>('/conversations');
    return response.data;
  },

  // Appelle GET /conversations/${conversationId}/messages via le client API.
  getMessages: async (conversationId: number | string, page = 1) => {
    const response = await apiClient.get(`/conversations/${conversationId}/messages`, {
      params: { page },
    });
    return response.data;
  },

  // Appelle POST /conversations/${conversationId}/messages via le client API.
  sendMessage: async (conversationId: number | string, contenu: string) => {
    const response = await apiClient.post<{ data: MessageItem }>(
      `/conversations/${conversationId}/messages`,
      { contenu }
    );
    return response.data;
  },
};
