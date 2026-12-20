// Appels API des avis clients sur les produits.
import { apiClient } from './client';

export interface ApiProductReview {
  id: number;
  note: number;
  commentaire?: string | null;
  auteur?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ProductReviewPayload {
  note: number;
  commentaire?: string | null;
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

export const reviewsApi = {
  list: async (productId: number | string, page = 1): Promise<ProductReviewsPage> => {
    const response = await apiClient.get(`/products/${productId}/reviews`, { params: { page } });
    return response.data;
  },

  create: async (productId: number | string, payload: ProductReviewPayload): Promise<{ data?: ApiProductReview } & Partial<ApiProductReview>> => {
    const response = await apiClient.post(`/products/${productId}/reviews`, payload);
    return response.data;
  },

  update: async (
    productId: number | string,
    reviewId: number | string,
    payload: Partial<ProductReviewPayload>,
  ): Promise<{ data?: ApiProductReview } & Partial<ApiProductReview>> => {
    const response = await apiClient.put(`/products/${productId}/reviews/${reviewId}`, payload);
    return response.data;
  },

  remove: async (productId: number | string, reviewId: number | string): Promise<{ message?: string }> => {
    const response = await apiClient.delete(`/products/${productId}/reviews/${reviewId}`);
    return response.data;
  },
};
