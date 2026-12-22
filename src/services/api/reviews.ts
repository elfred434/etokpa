// Appels API des avis clients sur les produits.
import { apiClient } from './client';

export interface ApiProductReview {
  id: number;
  note: number;
  commentaire?: string | null;
  images?: string[];
  can_edit?: boolean;
  edit_deadline?: string | null;
  auteur?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ProductReviewPayload {
  note: number;
  commentaire?: string | null;
  images?: File[];
  replaceImages?: boolean;
}

export interface ProductReviewsPage {
  data: ApiProductReview[];
  meta?: {
    current_page?: number;
    last_page?: number;
    per_page?: number;
    total?: number;
  };
}

export const MAX_REVIEW_IMAGES = 5;
export const REVIEW_EDIT_WINDOW_MS = 5 * 60 * 1000;

export const reviewsApi = {
  list: async (productId: number | string, page = 1): Promise<ProductReviewsPage> => {
    const response = await apiClient.get(`/products/${productId}/reviews`, { params: { page } });
    return response.data;
  },

  create: async (
    productId: number | string,
    payload: ProductReviewPayload,
  ): Promise<{ data?: ApiProductReview } & Partial<ApiProductReview>> => {
    const files = (payload.images ?? []).slice(0, MAX_REVIEW_IMAGES);
    if (files.length > 0) {
      const form = new FormData();
      form.append('note', String(payload.note));
      if (payload.commentaire != null && payload.commentaire.trim() !== '') {
        form.append('commentaire', payload.commentaire.trim());
      }
      for (const file of files) {
        form.append('images[]', file);
      }
      const response = await apiClient.post(`/products/${productId}/reviews`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000,
      });
      return response.data;
    }

    const response = await apiClient.post(`/products/${productId}/reviews`, {
      note: payload.note,
      commentaire: payload.commentaire ?? null,
    });
    return response.data;
  },

  update: async (
    productId: number | string,
    reviewId: number | string,
    payload: Partial<ProductReviewPayload>,
  ): Promise<{ data?: ApiProductReview } & Partial<ApiProductReview>> => {
    const files = (payload.images ?? []).slice(0, MAX_REVIEW_IMAGES);
    if (files.length > 0) {
      const form = new FormData();
      form.append('_method', 'PUT');
      if (payload.note !== undefined) {
        form.append('note', String(payload.note));
      }
      if (payload.commentaire !== undefined) {
        form.append('commentaire', payload.commentaire ?? '');
      }
      for (const file of files) {
        form.append('images[]', file);
      }
      const response = await apiClient.post(`/products/${productId}/reviews/${reviewId}`, form, {
        headers: {
          'Content-Type': 'multipart/form-data',
          'X-HTTP-Method-Override': 'PUT',
        },
        timeout: 60000,
      });
      return response.data;
    }

    const body: Record<string, unknown> = {};
    if (payload.note !== undefined) body.note = payload.note;
    if (payload.commentaire !== undefined) body.commentaire = payload.commentaire;
    if (payload.replaceImages) body.images = [];

    const response = await apiClient.put(`/products/${productId}/reviews/${reviewId}`, body);
    return response.data;
  },

  remove: async (productId: number | string, reviewId: number | string): Promise<{ message?: string }> => {
    const response = await apiClient.delete(`/products/${productId}/reviews/${reviewId}`);
    return response.data;
  },
};
