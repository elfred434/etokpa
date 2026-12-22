// Carte de gestion du profil de paiement Mobile Money et historique de salaires (Livreurs & Managers).
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import MIcon from '../shared/MIcon';
import {
  PAYROLL_OPERATORS,
  staffPayoutApi,
  type PayrollOperator,
  type StaffPayoutHistoryItem,
  type StaffPayoutProfile,
} from '../../services/api/payouts';
import { fmtFcfa, listOf } from '../../services/api/unwrap';
import { apiErrorStatus, extractApiError, formatApiError } from '../../utils/apiError';
import { useLanguage } from '../../context/LanguageContext';
import { tr } from '../../i18n/tx';

const BENIN_8_DIGIT_REGEX = /^(?:\+?229)?[0-9]{8}$/;

function itemStatusBadge(status: string) {
  switch (status) {
    case 'sent':
      return { cls: 'bg-success-light text-success-dark', label: tr('Versé', 'Sent') };
    case 'pending':
      return { cls: 'bg-bg-secondary text-text-secondary', label: tr('Préparé', 'Pending') };
    case 'processing':
      return { cls: 'bg-info-light text-info-dark', label: tr('En cours', 'Processing') };
    case 'blocked':
      return { cls: 'bg-amber-light text-amber-text', label: tr('Bloqué (profil requis)', 'Blocked') };
    case 'requires_reconciliation':
      return { cls: 'bg-error-light text-error-dark', label: tr('À rapprocher', 'Reconciliation') };
    case 'failed':
    default:
      return { cls: 'bg-error-light text-error-dark', label: tr('Échoué', 'Failed') };
  }
}

function operatorName(op?: string | null): string {
  return PAYROLL_OPERATORS.find((o) => o.id === op)?.label ?? op ?? '—';
}

export default function StaffPayoutProfileCard({ className = '' }: { className?: string }) {
  useLanguage();
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<StaffPayoutProfile | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [operatorInput, setOperatorInput] = useState<PayrollOperator>('mtn_open');
  const [currentPassword, setCurrentPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [history, setHistory] = useState<StaffPayoutHistoryItem[]>([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);

  const loadData = useCallback(async (targetPage: number) => {
    setLoading(true);
    try {
      const [prof, histRes] = await Promise.all([
        staffPayoutApi.getProfile(),
        staffPayoutApi.getHistory(targetPage),
      ]);
      setForbidden(false);
      setProfile(prof);
      if (prof.payout_operator) {
        setOperatorInput(prof.payout_operator);
      }
      const rows = listOf(histRes) as StaffPayoutHistoryItem[];
      setHistory(rows);
      const metaLast = Number(histRes?.last_page ?? histRes?.meta?.last_page ?? 1);
      setLastPage(Number.isFinite(metaLast) && metaLast >= 1 ? metaLast : 1);
    } catch (err) {
      if (apiErrorStatus(err) === 403) {
        setForbidden(true);
      } else {
        toast.error(formatApiError(extractApiError(err)));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(page);
  }, [loadData, page]);

  if (forbidden) {
    return null;
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const cleanPhone = phoneInput.replace(/\s+/g, '');
    if (!BENIN_8_DIGIT_REGEX.test(cleanPhone)) {
      toast.error(
        tr(
          'Numéro Mobile Money invalide (8 chiffres béninois, ex: +22997000001 ou 97000001).',
          'Invalid Benin Mobile Money number (8 digits, optional +229 prefix).',
        ),
      );
      return;
    }
    if (!currentPassword) {
      toast.error(tr('Veuillez saisir votre mot de passe actuel.', 'Please enter your current password.'));
      return;
    }

    setSaving(true);
    try {
      const updated = await staffPayoutApi.updateProfile({
        payout_phone: cleanPhone,
        payout_operator: operatorInput,
        current_password: currentPassword,
      });
      setProfile(updated);
      setPhoneInput('');
      setCurrentPassword('');
      toast.success(tr('Coordonnées Mobile Money enregistrées.', 'Mobile Money payout profile saved.'));
    } catch (err) {
      toast.error(formatApiError(extractApiError(err)));
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    'w-full rounded-[10px] border border-border-default bg-bg-secondary px-md py-sm font-body text-body text-text-main focus:border-primary focus:outline-none';

  return (
    <div className={`space-y-6 ${className}`}>
      <section className="rounded-[14px] border border-border-default bg-bg-card p-lg shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-tint text-primary-container">
              <MIcon name="account_balance_wallet" className="text-[20px]" />
            </div>
            <div>
              <h2 className="font-h2 text-h2 font-semibold text-text-main">
                {tr('Compte Mobile Money de Salaire', 'Salary Mobile Money Wallet')}
              </h2>
              <p className="font-secondary text-micro text-text-secondary">
                {tr(
                  'Numéro utilisé pour vos versements mensuels de paie via FedaPay.',
                  'Phone number used for monthly salary payouts via FedaPay.',
                )}
              </p>
            </div>
          </div>

          {!loading && profile && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                profile.configured ? 'bg-success-light text-success-dark' : 'bg-amber-light text-amber-text'
              }`}
            >
              <MIcon name={profile.configured ? 'verified' : 'warning'} className="text-[15px]" />
              {profile.configured
                ? `${profile.payout_phone ?? ''} · ${operatorName(profile.payout_operator)}`
                : tr('Non configuré', 'Not configured')}
            </span>
          )}
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-1 gap-md sm:grid-cols-3 items-end">
          <label className="flex flex-col gap-xs">
            <span className="font-secondary text-secondary text-text-secondary">
              {tr('Numéro Mobile Money (Bénin)', 'Mobile Money Number (Benin)')}
            </span>
            <input
              type="tel"
              required
              placeholder="+22997000001"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="flex flex-col gap-xs">
            <span className="font-secondary text-secondary text-text-secondary">
              {tr('Opérateur', 'Operator')}
            </span>
            <select
              value={operatorInput}
              onChange={(e) => setOperatorInput(e.target.value as PayrollOperator)}
              className={inputCls}
            >
              {PAYROLL_OPERATORS.map((op) => (
                <option key={op.id} value={op.id}>
                  {op.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-xs">
            <span className="font-secondary text-secondary text-text-secondary">
              {tr('Mot de passe actuel (requis)', 'Current password (required)')}
            </span>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className={inputCls}
            />
          </label>

          <div className="sm:col-span-3 flex items-center justify-between gap-3 pt-xs">
            <span className="text-xs text-text-secondary">
              {profile?.configured
                ? tr(
                    `Actuellement configuré : ${profile.payout_phone ?? '—'} (${operatorName(profile.payout_operator)})`,
                    `Currently set: ${profile.payout_phone ?? '—'} (${operatorName(profile.payout_operator)})`,
                  )
                : tr(
                    'Format requis : 8 chiffres (ex: 97000001 ou +22997000001).',
                    'Required format: 8 digits (e.g., 97000001 or +22997000001).',
                  )}
            </span>
            <button
              type="submit"
              disabled={saving || loading}
              className="inline-flex items-center gap-xs rounded-[10px] bg-primary-container px-md py-sm font-label text-label font-semibold text-on-primary shadow-sm transition-all hover:bg-primary-hover disabled:opacity-60 cursor-pointer"
            >
              <MIcon name={saving ? 'sync' : 'save'} className={`text-[18px] ${saving ? 'animate-spin' : ''}`} />
              {saving ? tr('Enregistrement…', 'Saving…') : tr('Enregistrer le wallet', 'Save wallet')}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-[14px] border border-border-default bg-bg-card p-lg shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-h3 text-h3 font-semibold text-text-main">
            {tr('Historique de mes versements mensuels', 'My Monthly Salary History')}
          </h3>
          {lastPage > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-border-default bg-bg-secondary px-2.5 py-1 font-semibold text-text-main disabled:opacity-50 cursor-pointer"
              >
                {tr('Précédent', 'Prev')}
              </button>
              <span className="text-text-secondary">
                {page} / {lastPage}
              </span>
              <button
                type="button"
                disabled={page >= lastPage || loading}
                onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
                className="rounded-lg border border-border-default bg-bg-secondary px-2.5 py-1 font-semibold text-text-main disabled:opacity-50 cursor-pointer"
              >
                {tr('Suivant', 'Next')}
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <p className="text-xs text-text-secondary">{tr('Chargement de l’historique…', 'Loading payout history…')}</p>
        ) : history.length === 0 ? (
          <p className="text-xs text-text-secondary">
            {tr('Aucun versement de salaire enregistré pour le moment.', 'No salary payouts recorded yet.')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-border-default text-sm">
              <thead className="bg-bg-secondary text-left text-xs uppercase text-text-secondary">
                <tr>
                  <th className="px-3 py-2 font-semibold">{tr('Période', 'Period')}</th>
                  <th className="px-3 py-2 font-semibold">{tr('Montant', 'Amount')}</th>
                  <th className="px-3 py-2 font-semibold">{tr('Opérateur', 'Operator')}</th>
                  <th className="px-3 py-2 font-semibold">{tr('Statut', 'Status')}</th>
                  <th className="px-3 py-2 font-semibold">{tr('Référence', 'Reference')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {history.map((item) => {
                  const badge = itemStatusBadge(item.status);
                  return (
                    <tr key={item.id}>
                      <td className="px-3 py-2 font-mono font-semibold text-text-main">
                        {item.batch?.period ?? '—'}
                      </td>
                      <td className="px-3 py-2 font-bold text-text-main">{fmtFcfa(item.amount)}</td>
                      <td className="px-3 py-2 text-xs text-text-secondary">{operatorName(item.payout_operator)}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {item.provider_reference ? (
                          <span className="font-mono text-text-main">{item.provider_reference}</span>
                        ) : item.failure_reason ? (
                          <span className="text-error">{item.failure_reason}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
