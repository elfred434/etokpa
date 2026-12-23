// Client API de paie mensuelle par lot FedaPay (/admin/payroll/*, /admin/payroll-batches/*) et profil staff (/me/payout-*).
import { apiClient } from './client';
import { unwrap } from './unwrap';

export type PayoutBeneficiaryRole = 'livreur' | 'manager';
export type PayrollOperator = 'mtn_open' | 'moov' | 'sbin';

export type PayrollBatchStatus =
  | 'awaiting_confirmation'
  | 'processing'
  | 'completed'
  | 'partially_failed'
  | 'failed'
  | 'reconciliation_required'
  | 'partial_reconciliation_required';

export type PayrollItemStatus =
  | 'blocked'
  | 'pending'
  | 'processing'
  | 'sent'
  | 'failed'
  | 'requires_reconciliation';

export interface PayrollSettings {
  salary_livreur: number;
  salary_manager: number;
  payment_day: number;
}

export interface PayrollBatchItem {
  id: number;
  employee_name: string;
  employee_email?: string | null;
  employee_role: PayoutBeneficiaryRole;
  amount: number;
  payout_phone?: string | null;
  payout_operator?: PayrollOperator | string | null;
  status: PayrollItemStatus | string;
  provider_status?: string | null;
  provider_reference?: string | null;
  failure_reason?: string | null;
  sent_at?: string | null;
}

export interface PayrollBatchSummary {
  id: number;
  period: string;
  scheduled_for?: string | null;
  status: PayrollBatchStatus | string;
  recipient_count: number;
  total_amount: number;
  confirmed_at?: string | null;
  failure_summary?: string | null;
  sent_count?: number;
  failed_count?: number;
  blocked_count?: number;
  items?: PayrollBatchItem[];
}

export interface StaffPayoutProfile {
  payout_phone: string | null;
  payout_operator: PayrollOperator | null;
  configured: boolean;
}

export interface StaffPayoutHistoryItem {
  id: number;
  amount: number;
  payout_operator?: PayrollOperator | string | null;
  status: PayrollItemStatus | string;
  provider_status?: string | null;
  provider_reference?: string | null;
  merchant_reference?: string | null;
  failure_reason?: string | null;
  sent_at?: string | null;
  created_at?: string | null;
  batch?: {
    id: number;
    period: string;
    scheduled_for?: string | null;
    status: string;
  } | null;
}

export const PAYROLL_OPERATORS: Array<{ id: PayrollOperator; label: string }> = [
  { id: 'mtn_open', label: 'MTN Bénin (MoMo)' },
  { id: 'moov', label: 'Moov Bénin (Moov Money)' },
  { id: 'sbin', label: 'Celtiis Bénin (SBIN)' },
];

export function payrollOperatorLabel(operator?: string | null): string {
  return PAYROLL_OPERATORS.find((o) => o.id === operator)?.label ?? operator ?? '—';
}

export const payrollApi = {
  getSettings: async (): Promise<PayrollSettings> => {
    const response = await apiClient.get('/admin/payroll/settings');
    const data = unwrap(response.data) as Partial<PayrollSettings>;
    return {
      salary_livreur: Number(data?.salary_livreur ?? 0),
      salary_manager: Number(data?.salary_manager ?? 0),
      payment_day: Number(data?.payment_day ?? 28),
    };
  },

  updateSettings: async (payload: PayrollSettings): Promise<PayrollSettings> => {
    const response = await apiClient.put('/admin/payroll/settings', payload);
    const data = unwrap(response.data) as Partial<PayrollSettings>;
    return {
      salary_livreur: Number(data?.salary_livreur ?? payload.salary_livreur),
      salary_manager: Number(data?.salary_manager ?? payload.salary_manager),
      payment_day: Number(data?.payment_day ?? payload.payment_day),
    };
  },

  listBatches: async (params?: { period?: string; page?: number }) => {
    const response = await apiClient.get('/admin/payroll-batches', { params });
    return response.data;
  },

  prepareBatch: async (): Promise<PayrollBatchSummary> => {
    const response = await apiClient.post('/admin/payroll-batches/prepare');
    return unwrap(response.data) as PayrollBatchSummary;
  },

  getBatch: async (batchId: number | string): Promise<PayrollBatchSummary> => {
    const response = await apiClient.get(`/admin/payroll-batches/${batchId}`);
    return unwrap(response.data) as PayrollBatchSummary;
  },

  refreshBatch: async (batchId: number | string): Promise<PayrollBatchSummary> => {
    const response = await apiClient.post(`/admin/payroll-batches/${batchId}/refresh`);
    return unwrap(response.data) as PayrollBatchSummary;
  },

  confirmBatch: async (
    batchId: number | string,
    payload: { password: string; confirmation_phrase: string; total_confirmation: number },
  ) => {
    const response = await apiClient.post(`/admin/payroll-batches/${batchId}/confirm`, payload);
    return response.data as {
      success?: boolean;
      message?: string;
      data?: { batch_id?: number; status?: string };
    };
  },
};

export const staffPayoutApi = {
  getProfile: async (): Promise<StaffPayoutProfile> => {
    const response = await apiClient.get('/me/payout-profile');
    const data = unwrap(response.data) as Partial<StaffPayoutProfile>;
    return {
      payout_phone: data?.payout_phone ?? null,
      payout_operator: (data?.payout_operator as PayrollOperator | null) ?? null,
      configured: Boolean(data?.configured),
    };
  },

  updateProfile: async (payload: {
    payout_phone: string;
    payout_operator: PayrollOperator;
    current_password: string;
  }): Promise<StaffPayoutProfile> => {
    const response = await apiClient.put('/me/payout-profile', payload);
    const data = unwrap(response.data) as Partial<StaffPayoutProfile>;
    return {
      payout_phone: data?.payout_phone ?? null,
      payout_operator: (data?.payout_operator as PayrollOperator | null) ?? null,
      configured: Boolean(data?.configured),
    };
  },

  getHistory: async (page = 1) => {
    const response = await apiClient.get('/me/payout-history', { params: { page } });
    return response.data;
  },
};
