// Validation et normalisation des numéros de téléphone (Bénin + format international).
import { tr } from '../i18n/tx';

export const BENIN_ALLOWED_PREFIXES = [
  '21', '40', '51', '52', '53', '54', '56', '58',
  '60', '61', '62', '64', '66', '67', '69',
  '90', '91', '94', '95', '96', '97',
] as const;

const BENIN_PREFIX_SET = new Set<string>(BENIN_ALLOWED_PREFIXES);

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

function canonicalDigits(raw?: string | null): string {
  const cleaned = String(raw ?? '').trim().replace(/[\s().-]+/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned.slice(1);
  if (cleaned.startsWith('00')) return cleaned.slice(2);
  return cleaned;
}

export function samePhoneNumber(a?: string | null, b?: string | null): boolean {
  return canonicalDigits(a) === canonicalDigits(b);
}

function validateBeninLocal(local: string, beninPrefix01: boolean): PhoneValidationResult {
  if (/^\d{10}$/.test(local)) {
    if (!local.startsWith('01')) {
      return {
        valid: false,
        normalized: local,
        error: tr(
          'Un numéro béninois à 10 chiffres doit commencer par 01 (ex. +229 01 97 00 00 00).',
          'A 10-digit Benin phone number must start with 01 (e.g. +229 01 97 00 00 00).',
        ),
      };
    }
    const prefix = local.slice(2, 4);
    if (!BENIN_PREFIX_SET.has(prefix)) {
      return {
        valid: false,
        normalized: `+229${local}`,
        error: tr(
          `Les deux premiers chiffres après +22901 (${prefix}) ne sont pas autorisés.`,
          `The two digits after +22901 (${prefix}) are not allowed.`,
        ),
      };
    }
    return { valid: true, normalized: `+229${local}` };
  }

  if (/^\d{8}$/.test(local)) {
    const prefix = local.slice(0, 2);
    if (!BENIN_PREFIX_SET.has(prefix)) {
      return {
        valid: false,
        normalized: `+229${local}`,
        error: tr(
          `L’indicatif opérateur (${prefix}) n’est pas reconnu pour un numéro béninois.`,
          `Operator prefix (${prefix}) is not recognized for a Benin phone number.`,
        ),
      };
    }
    return {
      valid: true,
      normalized: beninPrefix01 ? `+22901${local}` : `+229${local}`,
    };
  }

  return {
    valid: false,
    normalized: local,
    error: tr(
      'Numéro de téléphone invalide. Au Bénin, saisissez 8 ou 10 chiffres après +229 (ex. +229 01 97 00 00 00).',
      'Invalid phone number. Enter 8 or 10 digits after +229.',
    ),
  };
}

export function validatePhoneNumber(
  raw: string,
  { required = false, beninPrefix01 = false } = {},
): PhoneValidationResult {
  const cleaned = raw.trim().replace(/[\s().-]+/g, '');
  if (!cleaned) {
    return required
      ? {
          valid: false,
          normalized: '',
          error: tr('Veuillez saisir un numéro de téléphone.', 'Please enter a phone number.'),
        }
      : { valid: true, normalized: '' };
  }

  if (!/^\+?\d+$/.test(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      error: tr(
        'Le numéro de téléphone contient des caractères invalides.',
        'The phone number contains invalid characters.',
      ),
    };
  }

  const normalized = cleaned.startsWith('00') ? `+${cleaned.slice(2)}` : cleaned;

  // Format béninois avec indicatif +229 ou 229 (8 chiffres historiques ou 10 chiffres 01XXXXXXXX)
  if (
    normalized.startsWith('+229') ||
    (!normalized.startsWith('+') && normalized.startsWith('229') && normalized.length >= 11)
  ) {
    const local = normalized.startsWith('+229') ? normalized.slice(4) : normalized.slice(3);
    return validateBeninLocal(local, beninPrefix01);
  }

  // Format national sans indicatif
  if (!normalized.startsWith('+')) {
    return validateBeninLocal(normalized, beninPrefix01);
  }

  // Format international E.164 (8 à 15 chiffres après '+')
  const digits = normalized.slice(1);
  if (digits.length < 8 || digits.length > 15) {
    return {
      valid: false,
      normalized,
      error: tr(
        'Numéro de téléphone invalide. Vérifiez le nombre de chiffres.',
        'Invalid phone number. Please check the number of digits.',
      ),
    };
  }

  return { valid: true, normalized };
}
