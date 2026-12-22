// Client API de gestion des payouts FedaPay (versements aux livreurs et managers).
import { apiClient } from './client';
import { apiErrorStatus } from '../../utils/apiError';
import { listOf, unwrap } from './unwrap';

export type PayoutBeneficiaryRole = 'livreur' | 'manager';
export type FedaPayPayoutChannel = 'mtn_open' | 'moov' | 'fedapay';
export type PayoutStatus = 'approved' | 'sent' | 'pending' | 'failed';

export interface AdminPayoutRecord {
  id: string;
  beneficiary_id: number;
  beneficiary_name: string;
  beneficiary_role: PayoutBeneficiaryRole;
  phone: string;
  email?: string | null;
  zone_name?: string | null;
  amount: number;
  currency: 'XOF';
  channel: FedaPayPayoutChannel;
  status: PayoutStatus;
  fedapay_ref: string;
  mode: 'api' | 'sandbox_fallback';
  note?: string;
  created_at: string;
}

export interface CreateAdminPayoutPayload {
  beneficiary_id: number;
  beneficiary_name: string;
  beneficiary_role: PayoutBeneficiaryRole;
  phone: string;
  email?: string | null;
  zone_name?: string | null;
  amount: number;
  channel: FedaPayPayoutChannel;
  note?: string;
}

const PAYOUTS_STORAGE_KEY = 'tokpa_admin_payouts_v1';

export const FEDAPAY_CHANNELS: { id: FedaPayPayoutChannel; label: string; hint: string }[] = [
  { id: 'mtn_open', label: 'MTN Mobile Money (Bénin)', hint: 'Versement instantané FedaPay → MoMo' },
  { id: 'moov', label: 'Moov Money (Bénin)', hint: 'Versement instantané FedaPay → Flooz' },
  { id: 'fedapay', label: 'Compte FedaPay', hint: 'Transfert direct portefeuille FedaPay' },
];

export function channelLabel(channel: FedaPayPayoutChannel | string): string {
  return FEDAPAY_CHANNELS.find((c) => c.id === channel)?.label ?? 'FedaPay';
}

export function normalizeBeninPhone(phone: string): string {
  const digits = phone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('229')) return `+${digits}`;
  if (digits.length === 8 || digits.length === 10) return `+229${digits}`;
  return `+${digits}`;
}

export function readStoredPayouts(): AdminPayoutRecord[] {
  try {
    const raw = localStorage.getItem(PAYOUTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AdminPayoutRecord[]) : [];
  } catch {
    return [];
  }
}

function writeStoredPayouts(rows: AdminPayoutRecord[]): void {
  try {
    localStorage.setItem(PAYOUTS_STORAGE_KEY, JSON.stringify(rows.slice(0, 500)));
  } catch {
    // ignore quota errors
  }
}

function isRouteUnavailable(err: unknown): boolean {
  const status = apiErrorStatus(err);
  return status === 404 || status === 405 || status === 501;
}

function normalizeServerPayout(raw: Record<string, unknown>, fallback?: CreateAdminPayoutPayload): AdminPayoutRecord {
  const roleRaw = String(raw.beneficiary_role ?? raw.role ?? fallback?.beneficiary_role ?? 'livreur');
  const beneficiary_role: PayoutBeneficiaryRole = roleRaw === 'manager' ? 'manager' : 'livreur';
  const statusRaw = String(raw.status ?? raw.statut ?? 'approved').toLowerCase();
  const status: PayoutStatus =
    statusRaw === 'sent' || statusRaw === 'envoye'
      ? 'sent'
      : statusRaw === 'pending' || statusRaw === 'en_attente'
        ? 'pending'
        : statusRaw === 'failed' || statusRaw === 'echoue'
          ? 'failed'
          : 'approved';
  const channelRaw = String(raw.channel ?? raw.mode ?? fallback?.channel ?? 'mtn_open');
  const channel: FedaPayPayoutChannel =
    channelRaw === 'moov' ? 'moov' : channelRaw === 'fedapay' ? 'fedapay' : 'mtn_open';

  return {
    id: String(raw.id ?? `po_${Date.now()}`),
    beneficiary_id: Number(raw.beneficiary_id ?? raw.user_id ?? fallback?.beneficiary_id ?? 0),
    beneficiary_name: String(raw.beneficiary_name ?? raw.nom_complet ?? fallback?.beneficiary_name ?? 'Bénéficiaire'),
    beneficiary_role,
    phone: String(raw.phone ?? raw.telephone ?? fallback?.phone ?? ''),
    email: (raw.email as string | null | undefined) ?? fallback?.email ?? null,
    zone_name: (raw.zone_name as string | null | undefined) ?? fallback?.zone_name ?? null,
    amount: Math.round(Number(raw.amount ?? raw.montant ?? fallback?.amount ?? 0)),
    currency: 'XOF',
    channel,
    status,
    fedapay_ref: String(raw.fedapay_ref ?? raw.reference ?? `FDP-PO-${Date.now()}`),
    mode: 'api',
    note: (raw.note as string | undefined) ?? fallback?.note,
    created_at: String(raw.created_at ?? new Date().toISOString()),
  };
}

let inflightList: Promise<{ rows: AdminPayoutRecord[]; source: 'api' | 'sandbox_fallback' }> | null = null;

export const payoutsApi = {
  list: async (): Promise<{ rows: AdminPayoutRecord[]; source: 'api' | 'sandbox_fallback' }> => {
    if (inflightList) return inflightList;
    inflightList = (async () => {
      try {
        const response = await apiClient.get('/admin/payouts');
        const rawList = listOf(unwrap(response.data)) as Record<string, unknown>[];
        const rows = rawList.map((r) => normalizeServerPayout(r));
        writeStoredPayouts(rows);
        return { rows, source: 'api' as const };
      } catch (err) {
        if (isRouteUnavailable(err)) {
          return { rows: readStoredPayouts(), source: 'sandbox_fallback' as const };
        }
        throw err;
      } finally {
        inflightList = null;
      }
    })();
    return inflightList;
  },

  sendViaFedaPay: async (payload: CreateAdminPayoutPayload): Promise<AdminPayoutRecord> => {
    const cleanAmount = Math.round(Number(payload.amount));
    if (!Number.isFinite(cleanAmount) || cleanAmount < 100) {
      throw new Error('Le montant minimum d’un payout FedaPay est de 100 FCFA.');
    }
    const normalizedPhone = normalizeBeninPhone(payload.phone);
    if (normalizedPhone.replace(/\D+/g, '').length < 8) {
      throw new Error('Numéro Mobile Money Bénin invalide.');
    }

    try {
      const response = await apiClient.post('/admin/payouts', {
        beneficiary_id: payload.beneficiary_id,
        beneficiary_role: payload.beneficiary_role,
        amount: cleanAmount,
        currency: 'XOF',
        channel: payload.channel,
        mode: payload.channel,
        phone: normalizedPhone,
        note: payload.note?.trim() || undefined,
      });
      const raw = unwrap(response.data) as Record<string, unknown>;
      const record = normalizeServerPayout(raw ?? {}, { ...payload, amount: cleanAmount, phone: normalizedPhone });
      const existing = readStoredPayouts().filter((r) => r.id !== record.id);
      writeStoredPayouts([record, ...existing]);
      return record;
    } catch (err) {
      if (!isRouteUnavailable(err)) {
        throw err;
      }
      const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
      const record: AdminPayoutRecord = {
        id: `po_${Date.now()}_${rand}`,
        beneficiary_id: payload.beneficiary_id,
        beneficiary_name: payload.beneficiary_name,
        beneficiary_role: payload.beneficiary_role,
        phone: normalizedPhone,
        email: payload.email ?? null,
        zone_name: payload.zone_name ?? null,
        amount: cleanAmount,
        currency: 'XOF',
        channel: payload.channel,
        status: 'approved',
        fedapay_ref: `FDP-SBX-${Date.now().toString().slice(-6)}-${rand}`,
        mode: 'sandbox_fallback',
        note: payload.note?.trim() || undefined,
        created_at: new Date().toISOString(),
      };
      const existing = readStoredPayouts();
      writeStoredPayouts([record, ...existing]);
      return record;
    }
  },
};
