// Appels API du module Litiges (client, livreur, manager, admin).
import { apiClient } from './client';

export type LitigeStatut =
  | 'attente_declaration_livreur'
  | 'en_mediation'
  | 'resolu'
  | 'rejete';

export type LitigeItemType = 'declaration' | 'preuve' | 'message' | 'decision' | 'systeme';

export interface LitigePersonne {
  id: number;
  nom?: string | null;
  prenom?: string | null;
  telephone?: string | null;
}

export interface LitigeFilePayload {
  nom: string;
  mime?: string | null;
  taille?: number | null;
  url?: string | null;
}

export interface ApiLitigeItem {
  id: number;
  type: LitigeItemType;
  contenu?: string | null;
  sender?: LitigePersonne | null;
  fichier?: LitigeFilePayload | null;
  created_at?: string | null;
}

export interface ApiLitigeSummary {
  id: number;
  titre: string;
  statut: LitigeStatut;
  commande_id: number;
  client?: LitigePersonne | null;
  livreur?: LitigePersonne | null;
  gestionnaire?: LitigePersonne | null;
  created_at?: string | null;
  contact_started_at?: string | null;
}

export interface LitigeOrderSnapshot {
  commande?: {
    id: number;
    statut?: string;
    montant_total?: number;
    frais_livraison?: number;
    description_lieu?: string | null;
    created_at?: string | null;
    updated_at?: string | null;
  } | null;
  client?: LitigePersonne | null;
  livreur?: LitigePersonne | null;
  lieu?: {
    id: number;
    nom: string;
    zone?: string | null;
  } | null;
  articles?: Array<{
    id: number;
    nom?: string | null;
    quantite: number;
    prix_unitaire: number;
    product_id?: number | null;
  }>;
  paiement?: {
    id: number;
    montant?: number;
    methode?: string;
    statut?: string;
    created_at?: string | null;
  } | null;
  historique_livraison?: Array<{
    type?: string;
    date?: string | null;
    statut?: string;
    latitude?: number | string;
    longitude?: number | string;
  }>;
  audit?: Array<{
    type?: string;
    date?: string | null;
    action?: string;
    ressource?: string;
    details?: unknown;
  }>;
  chronologie?: Array<{
    type?: string;
    date?: string | null;
    statut?: string;
    action?: string;
    ressource?: string;
    latitude?: number | string;
    longitude?: number | string;
  }>;
}

export interface ApiLitigeDetail extends ApiLitigeSummary {
  declaration_client: string;
  declaration_livreur?: string | null;
  decision?: string | null;
  resolved_at?: string | null;
  order_snapshot?: LitigeOrderSnapshot | null;
  items?: ApiLitigeItem[];
}

export interface CreateLitigePayload {
  commande_id: number;
  declaration: string;
  titre?: string;
  preuves?: File[];
}

export interface AddLitigeItemPayload {
  type: 'preuve' | 'message';
  contenu?: string;
  fichier?: File | null;
}

export interface DecideLitigePayload {
  statut: 'resolu' | 'rejete';
  decision: string;
}

export function formatLitigePersonne(p?: LitigePersonne | null): string {
  if (!p) return '—';
  const full = [p.prenom, p.nom].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
  return full || `#${p.id}`;
}

export function unwrapLitigePaginator<T>(raw: unknown): {
  rows: T[];
  currentPage: number;
  lastPage: number;
  total: number;
} {
  const top = raw as Record<string, unknown> | null | undefined;
  const inner = (top && typeof top === 'object' && 'data' in top ? top.data : top) as
    | Record<string, unknown>
    | T[]
    | null
    | undefined;

  if (Array.isArray(inner)) {
    return { rows: inner, currentPage: 1, lastPage: 1, total: inner.length };
  }
  if (inner && typeof inner === 'object') {
    const obj = inner as Record<string, unknown>;
    const list = Array.isArray(obj.data) ? (obj.data as T[]) : [];
    const meta = (obj.meta as Record<string, unknown> | undefined) ?? obj;
    return {
      rows: list,
      currentPage: Number(meta.current_page ?? 1) || 1,
      lastPage: Math.max(1, Number(meta.last_page ?? 1) || 1),
      total: Number(meta.total ?? list.length) || list.length,
    };
  }
  return { rows: [], currentPage: 1, lastPage: 1, total: 0 };
}

export const litigesApi = {
  list: async (params?: { statut?: LitigeStatut | ''; page?: number }) => {
    const cleanParams = {
      ...(params?.statut ? { statut: params.statut } : {}),
      ...(params?.page && params.page > 1 ? { page: params.page } : {}),
    };
    const response = await apiClient.get('/litiges', { params: cleanParams });
    return response.data;
  },

  get: async (litigeId: number | string): Promise<ApiLitigeDetail> => {
    const response = await apiClient.get(`/litiges/${litigeId}`);
    return (response.data?.data ?? response.data) as ApiLitigeDetail;
  },

  create: async (payload: CreateLitigePayload): Promise<ApiLitigeDetail> => {
    const form = new FormData();
    form.append('commande_id', String(payload.commande_id));
    form.append('declaration', payload.declaration);
    if (payload.titre?.trim()) {
      form.append('titre', payload.titre.trim());
    }
    for (const file of payload.preuves ?? []) {
      form.append('preuves[]', file);
    }
    const response = await apiClient.post('/litiges', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return (response.data?.data ?? response.data) as ApiLitigeDetail;
  },

  addLivreurDeclaration: async (litigeId: number | string, declaration: string): Promise<ApiLitigeDetail> => {
    const response = await apiClient.post(`/litiges/${litigeId}/declaration-livreur`, { declaration });
    return (response.data?.data ?? response.data) as ApiLitigeDetail;
  },

  startMediation: async (litigeId: number | string): Promise<ApiLitigeDetail> => {
    const response = await apiClient.post(`/litiges/${litigeId}/contacter-parties`);
    return (response.data?.data ?? response.data) as ApiLitigeDetail;
  },

  listItems: async (litigeId: number | string, page = 1) => {
    const response = await apiClient.get(`/litiges/${litigeId}/items`, { params: { page } });
    return response.data;
  },

  addItem: async (litigeId: number | string, payload: AddLitigeItemPayload): Promise<ApiLitigeItem> => {
    const form = new FormData();
    form.append('type', payload.type);
    if (payload.contenu?.trim()) {
      form.append('contenu', payload.contenu.trim());
    }
    if (payload.fichier) {
      form.append('fichier', payload.fichier);
    }
    const response = await apiClient.post(`/litiges/${litigeId}/items`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return (response.data?.data ?? response.data) as ApiLitigeItem;
  },

  decide: async (litigeId: number | string, payload: DecideLitigePayload): Promise<ApiLitigeDetail> => {
    const response = await apiClient.patch(`/litiges/${litigeId}/decision`, payload);
    return (response.data?.data ?? response.data) as ApiLitigeDetail;
  },

  downloadItem: async (itemId: number | string): Promise<Blob> => {
    const response = await apiClient.get(`/litige-items/${itemId}/download`, {
      responseType: 'blob',
    });
    return response.data as Blob;
  },
};
