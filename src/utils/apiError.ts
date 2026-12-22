// Extrait, formate en français et affiche les erreurs HTTP/validation renvoyées par Axios.
import toast from 'react-hot-toast';
import { tr, tx } from '../i18n/tx';
import { backgroundRefreshActive } from '../services/refresh/refreshBus';
import { isBackgroundRefreshApiError } from '../services/refresh/refreshRequestContext';
import { captureFrontendError } from '../services/errors/frontendErrorReporter';
import { getDevelopmentErrorMessage } from './developmentErrorMessage';

export interface ApiErrorInfo {
  status: number | null;
  message: string;
  fieldErrors: Record<string, string[]>;
  reference?: string;
  timeout?: boolean;
}

type ApiErrorLike = {
  response?: {
    status?: number;
    data?: { message?: unknown; errors?: unknown; maintenance?: unknown };
  };
  message?: unknown;
  code?: unknown;
};

// Helper safeText : réalise le traitement métier associé.
function safeText(value: unknown, maxLength = 240): string {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/\bBearer\s*:?\s*[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:ghp|github_pat|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{16,}\b/gi, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gi, '[redacted]')
    .replace(/\b(password|token|secret|authorization|api[_ -]?key|client[_ -]?secret|access[_ -]?token|refresh[_ -]?token|app[_ -]?key|private[_ -]?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/\b[A-Za-z0-9_-]{48,}\b/g, '[redacted]')
    .replace(/https?:\/\/[^\s]+/gi, '[URL]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLength);
  const technicalPatterns = [
    /\b(?:SQLSTATE|PDOException|QueryException|Stack trace|Traceback|Fatal error|Parse error|Uncaught|Call to undefined|Undefined (?:variable|index|array key|property)|vendor\/|node_modules\/|Illuminate|Symfony|SQL query)\b/i,
    /\b[A-Z][A-Za-z0-9_]*(?:Exception|Error)\b/,
    /\bSELECT\b.+\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\b.+\bSET\b|\bDELETE\s+FROM\b/i,
    /\bat\s+(?:\/|[A-Za-z_$][\w$.]*\s*\()/i,
    /\/(?:app|etc|home|opt|root|srv|tmp|usr|var|workspace)\//i,
    /\b(?:[A-Za-z0-9-]+\.)+(?:internal|local|lan|test)\b/i,
    /\b(?:localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/i,
    /\b(?:[A-Za-z]:\\\\|\\\\\\\\[A-Za-z0-9_.-]+\\\\)/,
  ];
  return technicalPatterns.some((pattern) => pattern.test(text)) ? '' : text;
}

// Helper validationErrors : réalise le traitement métier associé.
function validationErrors(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string[]> = {};
  for (const [field, rawMessages] of Object.entries(value).slice(0, 20)) {
    const safeField = field.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
    if (!safeField) continue;
    const values = Array.isArray(rawMessages) ? rawMessages : [rawMessages];
    const messages = values
      .filter((message): message is string => typeof message === 'string')
      .map((message) => getDevelopmentErrorMessage(message) ?? safeText(message))
      .filter(Boolean)
      .slice(0, 3);
    if (messages.length) result[safeField] = messages;
  }
  return result;
}

// Vérifie la condition métier isTimeout.
function isTimeout(error: ApiErrorLike): boolean {
  const code = typeof error.code === 'string' ? error.code : '';
  const message = typeof error.message === 'string' ? error.message : '';
  return code === 'ECONNABORTED' || code === 'ETIMEDOUT' || /timeout/i.test(message);
}

// Vérifie la condition métier isExpectedCancellation.
function isExpectedCancellation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as ApiErrorLike & { name?: unknown };
  const name = typeof value.name === 'string' ? value.name : '';
  const code = typeof value.code === 'string' ? value.code : '';
  return name === 'AbortError' || name === 'CanceledError' || code === 'ERR_CANCELED';
}

// Fournit un message lisible par l’utilisateur quand le serveur ne renvoie pas de détail exploitable.
function defaultStatusMessage(status: number): string {
  switch (status) {
    case 400:
    case 422:
      return tr('Certaines informations saisies sont invalides.', 'Some of the provided information is invalid.');
    case 401:
      return tr('Votre session a expiré. Reconnectez-vous.', 'Your session has expired. Please sign in again.');
    case 403:
      return tr('Vous n’avez pas l’autorisation d’effectuer cette action.', 'You do not have permission to perform this action.');
    case 404:
      return tr('L’élément demandé est introuvable.', 'The requested item could not be found.');
    case 409:
      return tr('Cette action entre en conflit avec l’état actuel.', 'This action conflicts with the current state.');
    case 419:
      return tr('Session expirée. Rechargez la page et réessayez.', 'Session expired. Reload the page and try again.');
    case 423:
      return tr('Cette conversation est fermée car la commande est livrée ou annulée.', 'This conversation is closed because the order is delivered or cancelled.');
    case 429:
      return tr('Trop de tentatives. Patientez quelques instants.', 'Too many attempts. Please wait a moment.');
    default:
      return tr('La demande n’a pas pu aboutir.', 'The request could not be completed.');
  }
}

// Transforme ou formate les données via extractApiError.
export function extractApiError(err: unknown): ApiErrorInfo {
  const error = (err && typeof err === 'object' ? err : {}) as ApiErrorLike;
  const response = error.response;
  const rawStatus = response?.status;
  const status = typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599
    ? rawStatus
    : null;
  const developmentMessage = getDevelopmentErrorMessage(response?.data?.message);
  const rawMessage = developmentMessage ?? safeText(response?.data?.message);
  const timeout = status === null && isTimeout(error);
  const cancelled = status === null && isExpectedCancellation(error);

  if (status === 503 && response?.data?.maintenance === true) {
    return {
      status,
      message:
        rawMessage ||
        tr(
          'La plateforme est actuellement en maintenance. Veuillez réessayer plus tard.',
          'The platform is currently under maintenance. Please try again later.',
        ),
      fieldErrors: {},
    };
  }

  if (status !== null && status >= 500) {
    const reference = captureFrontendError(err, { source: 'api', status }).reference;
    return {
      status,
      message: tr('Une erreur interne est survenue. Réessayez plus tard.', 'An internal error occurred. Please try again later.'),
      fieldErrors: {},
      reference,
    };
  }

  if (status === null) {
    const reference = cancelled ? undefined : captureFrontendError(err, { source: 'api' }).reference;
    const developmentNetworkMessage = cancelled ? undefined : getDevelopmentErrorMessage(err);
    return {
      status: null,
      message: developmentNetworkMessage ?? (timeout
        ? tr('Le service met trop de temps à répondre.', 'The service is taking too long to respond.')
        : tr('Le service est momentanément indisponible.', 'The service is temporarily unavailable.')),
      fieldErrors: {},
      reference,
      timeout,
    };
  }

  const fieldErrors = status === 422 ? validationErrors(response?.data?.errors) : {};
  const message = status === 419
    ? defaultStatusMessage(419)
    : rawMessage || defaultStatusMessage(status);
  return { status, message, fieldErrors };
}

// Transforme ou formate les données via formatApiError.
export function formatApiError(info: ApiErrorInfo): string {
  let text = info.message;
  if (info.timeout) {
    text += tr(' Réessayez dans quelques instants.', ' Please try again in a moment.');
  }
  if (info.status === 422) {
    const fields = Object.entries(info.fieldErrors ?? {}).map(([field, messages]) =>
      `${field} : ${messages.join(' ')}`,
    );
    if (fields.length) text += ` — ${fields.join(' • ')}`;
  }
  return text;
}

const FIELD_LABELS_FR: Record<string, string> = {
  nom: 'Nom',
  prenom: 'Prénom',
  nom_complet: 'Nom complet',
  email: 'Adresse e-mail',
  telephone: 'Téléphone',
  password: 'Mot de passe',
  password_confirmation: 'Confirmation du mot de passe',
  prix: 'Prix',
  prix_minimum: 'Prix minimum',
  categorie_id: 'Catégorie',
  description: 'Description',
  landmark_id: 'Point de repère',
  description_lieu: 'Description du lieu',
  km_prix: 'Frais de livraison',
  quantite: 'Quantité',
};

function humanizeFieldName(field: string): string {
  if (FIELD_LABELS_FR[field]) return FIELD_LABELS_FR[field];
  return field.replace(/_/g, ' ');
}

export function simplifyValidationMessage(raw: string): string {
  const msg = raw.trim();
  if (!msg) return msg;

  if (/email has already been taken/i.test(msg)) {
    return tr('Cette adresse e-mail est déjà utilisée.', 'This email address is already in use.');
  }
  if (/telephone has already been taken/i.test(msg)) {
    return tr('Ce numéro de téléphone est déjà utilisé.', 'This phone number is already in use.');
  }
  if (/already been taken/i.test(msg)) {
    return tr('Cette information est déjà utilisée.', 'This value is already in use.');
  }
  if (/given data was invalid|validation failed/i.test(msg)) {
    return tr('Certaines informations saisies ne sont pas valides.', 'Some of the provided information is invalid.');
  }
  if (/valid email address/i.test(msg)) {
    return tr('Veuillez saisir une adresse e-mail valide.', 'Please enter a valid email address.');
  }
  if (/prix.?minimum.*(less than or equal|inf[ée]rieur|<=|greater than prix)/i.test(msg)) {
    return tr('Le prix minimum doit être inférieur ou égal au prix.', 'Minimum price must be less than or equal to the price.');
  }
  if (/must be at least 0|greater than or equal to 0|must be positive|n[ée]gatif|n[ée]gative/i.test(msg)) {
    return tr('La valeur doit être positive (0 ou plus).', 'The value must be 0 or greater.');
  }
  if (/must be greater than 0/i.test(msg)) {
    return tr('La valeur doit être supérieure à zéro.', 'The value must be greater than zero.');
  }
  if (/field is required|is required/i.test(msg)) {
    return tr('Ce champ est obligatoire.', 'This field is required.');
  }
  if (/must be a number|must be an integer/i.test(msg)) {
    return tr('Veuillez saisir un nombre valide.', 'Please enter a valid number.');
  }
  if (/unauthenticated/i.test(msg)) {
    return tr('Votre session a expiré. Reconnectez-vous.', 'Your session has expired. Please sign in again.');
  }
  if (/this action is unauthorized/i.test(msg)) {
    return tr('Vous n’avez pas l’autorisation d’effectuer cette action.', 'You do not have permission to perform this action.');
  }
  if (/too many attempts/i.test(msg)) {
    return tr('Trop de tentatives. Patientez quelques instants.', 'Too many attempts. Please wait a moment.');
  }
  return msg;
}

// Helper formatSimpleApiError : formate l'erreur en français très simple pour l'utilisateur final.
export function formatSimpleApiError(err: unknown): string {
  const info = extractApiError(err);
  let text = simplifyValidationMessage(tx(info.message));
  if (info.timeout) {
    text += tr(' Réessayez dans quelques instants.', ' Please try again in a moment.');
  }
  if (info.status === 422) {
    const fields = Object.entries(info.fieldErrors ?? {}).map(([field, messages]) => {
      const simplified = messages.map((m) => simplifyValidationMessage(tx(m))).join(' ');
      return `${humanizeFieldName(field)} : ${simplified}`;
    });
    if (fields.length) {
      const onlyFieldMessages = Object.entries(info.fieldErrors ?? {}).flatMap(([, m]) =>
        m.map((x) => simplifyValidationMessage(tx(x))),
      );
      if (
        onlyFieldMessages.length === 1 &&
        (/Certaines informations/.test(text) || text === onlyFieldMessages[0])
      ) {
        return `${humanizeFieldName(Object.keys(info.fieldErrors)[0])} : ${onlyFieldMessages[0]}`;
      }
      text += ` — ${fields.join(' • ')}`;
    }
  }
  return text;
}

// Helper messageApi : réalise le traitement métier associé.
export function messageApi(err: unknown): string {
  return formatSimpleApiError(err);
}

// Helper apiErrorStatus : réalise le traitement métier associé.
export function apiErrorStatus(err: unknown): number | null {
  return extractApiError(err).status;
}

// Helper alertApiError : réalise le traitement métier associé.
export function alertApiError(err: unknown, toastId?: string): string {
  const info = extractApiError(err);
  const text = formatSimpleApiError(err);
  if (!isExpectedCancellation(err) && info.status !== 401 && !backgroundRefreshActive() && !isBackgroundRefreshApiError(err)) {
    toast.error(text, toastId ? { id: toastId } : undefined);
  }
  return text;
}
