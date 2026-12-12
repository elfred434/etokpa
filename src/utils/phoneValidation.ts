// Validation et normalisation des numéros de téléphone (Bénin + format international).
import { tr } from '../i18n/tx';

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function validatePhoneNumber(raw: string, { required = false } = {}): PhoneValidationResult {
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

  // Format béninois avec indicatif +229 (8 chiffres historiques ou 10 chiffres 01XXXXXXXX)
  if (normalized.startsWith('+229') || (!normalized.startsWith('+') && normalized.startsWith('229') && normalized.length >= 11)) {
    const local = normalized.startsWith('+229') ? normalized.slice(4) : normalized.slice(3);
    if (!/^\d{8}$|^\d{10}$/.test(local)) {
      return {
        valid: false,
        normalized,
        error: tr(
          'Numéro de téléphone invalide. Au Bénin, saisissez 8 ou 10 chiffres après +229 (ex. +229 01 97 00 00 00).',
          'Invalid phone number. Enter 8 or 10 digits after +229.',
        ),
      };
    }
    return { valid: true, normalized: `+229${local}` };
  }

  // Format national sans indicatif
  if (!normalized.startsWith('+')) {
    if (!/^\d{8}$|^\d{10}$/.test(normalized)) {
      return {
        valid: false,
        normalized,
        error: tr(
          'Numéro de téléphone invalide. Saisissez 8 ou 10 chiffres (ex. 0197000000).',
          'Invalid phone number. Enter 8 or 10 digits.',
        ),
      };
    }
    return { valid: true, normalized };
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
