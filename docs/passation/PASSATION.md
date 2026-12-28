# Passation — frontend TOKPa

**Mise à jour : 23 décembre 2026**

## État des dépôts

- **Frontend (`etokpa_front`)** : branche `main`, commit `3c663de` (`fix(payouts): format batch scheduled date and label blocked items accurately before execution`), poussé sur `https://github.com/elfred434/etokpa.git`, arbre de travail propre.
- **Backend (`etokpa_back`)** : branche `main`, commit local `f637ed2` (`bbc8d5f` *retrait de la condition sur la route de log laravel* + merge `f637ed2`), **strictement en lecture seule** (aucun commit ni push).
- Identité Git frontend : `elfred434 <elfred434@gmail.com>`.
- Déploiement frontend vérifié : `https://etokpa-frontend.vercel.app/` (proxy `/api/*`).

## Synthèse des livrables (novembre – décembre 2026)

1. **Négociations, commandes, messagerie & temps réel** (`0a72c3d` → `080c3c5`) :
   - Contre-propositions admin/client (`PUT /budget-proposals/{id}`, `POST /budget-proposals/accept_contre-propose/{id}`), règle panier 12h (`db12ed3`), ciblage exact par `orderId` dans la messagerie client/livreur, verrouillage des discussions sur commandes livrées/annulées, et déballage unifié des enveloppes API.
2. **Catalogue grand volume, cartes & conformité recette** (`910ed07` → `fe9f424`) :
   - Support > 1 000 produits par chargement progressif par lots, restauration des filtres/page au retour depuis `/produit/:id`, carte du Bénin ciblée par zone active + passerelle Organic Maps + garde de démontage Leaflet, validation téléphone Bénin (`abaf833`), masquage des codes HTTP techniques côté utilisateur (`2fbb767`), et retrait de toute mention interne `F-10`.
3. **Avis produits, litiges multi-preuves & actualisation intelligente** (`addd7fe` → `eb14211`) :
   - Avis produits dédupliqués (jusqu’à 5 images, verrou d’édition 5 min), galerie multi-preuves avec aperçu avant/après upload et visionneuse lightbox sur les litiges, pause de l’auto-refresh pendant l’inactivité/saisie utilisateur (60 s), et session « Se souvenir de moi » 30 jours.
4. **Administration, thème sombre & maintenance globale** (`1fa2e0d` → `f36b938`) :
   - Simplification de `/admin/parametres` (commissions unifiées, retrait des blocs obsolètes/doublons), restriction de la section DevOps (`AdminSidebar`) au rôle `super_admin`, visibilité des interrupteurs en mode clair/sombre (`8ce92ac`), et intégration complète du contrat backend `a328cf9` (modèles d’email, diffusion email, paramètres de négociation).
   - **Mode maintenance global (`a4dc25c`, `f36b938`)** : `maintenanceStore` synchronisé sur `/api/maintenance/status` et toute réponse HTTP `503` (`{ maintenance: true, message }`), `MaintenanceGate` + `MaintenancePage` plein écran, édition du message dans `/admin/parametres` sans date/heure figée ni note technique d’endpoint.
5. **Paie mensuelle par lot FedaPay (`/admin/payouts`)** (`dc1168e`, `3c663de`) :
   - Suppression complète de l’ancien client fictif `/admin/payouts`, du repli `localStorage` et de **tout bouton de paiement individuel** (`Payer via FedaPay` / `Payer la sélection`).
   - Connexion stricte aux routes backend réelles : `GET/PUT /api/admin/payroll/settings` (`salary_livreur`, `salary_manager`, `payment_day` 1–28), `GET /api/admin/payroll-batches`, `POST /api/admin/payroll-batches/prepare` (retourne `409` tant que le jour du mois < `payment_day`), `GET /api/admin/payroll-batches/{id}`, `POST /api/admin/payroll-batches/{id}/refresh`, `POST /api/admin/payroll-batches/{id}/confirm` (confirmation sécurisée mot de passe + phrase `PAYER AAAA-MM` + montant total exact + 2FA récente), et self-service `/api/me/payout-profile` + `/api/me/payout-history` (`StaffPayoutProfileCard`).
   - Onglet **« Effectif éligible »** en lecture seule sans aucune action de paiement unitaire.
6. **Synchronisation backend `8e3dc2b` → `f637ed2`** :
   - Documentation publique `/documentation` + `/openapi.json` (`268402d`) et ouverture de `GET /api/logs/laravel` (`bbc8d5f`) vérifiées : aucune adaptation frontend requise (le frontend n’appelle pas les routes de diagnostic public `/api/logs/*` ni `/api/health/smtp`, et les écrans DevOps `super_admin` restent statiques).

## Configuration locale & Mailpit

- **Backend (`etokpa_back`)** : copier `.env.example` vers `.env`, puis définir `MAIL_MAILER=smtp`, `MAIL_HOST=127.0.0.1`, `MAIL_PORT=1025`, `MAIL_USERNAME=null`, `MAIL_PASSWORD=null`.
  - En local sans Redis, utiliser `QUEUE_CONNECTION=sync`, `SESSION_DRIVER=file`, `CACHE_STORE=file`.
  - Avec Redis (`QUEUE_CONNECTION=redis`), démarrer impérativement le worker : `php artisan queue:work --queue=emails,webhooks,default,notifications`.
- **Mailpit** : lancer Mailpit (`docker run -d -p 1025:1025 -p 8025:8025 axllent/mailpit`, `mailpit` ou `C:\tools\mailpit\mailpit.exe` via `demarrer-tokpa.bat`), puis consulter les codes OTP 2FA et emails sur `http://localhost:8025`.
- **Frontend (`etokpa_front`)** : copier `.env.example` vers `.env.local` (`VITE_API_BASE_URL=http://localhost:8000/api`), exécuter `npm ci && npm run dev`.

## Vérifications exécutées sur `3c663de`

- `npx tsc --noEmit` : **0 erreur**.
- `npm run build` : **réussi** (avertissement non bloquant de chunk principal > 500 kB et police Material Symbols).
- `npx vitest run` : **94/94 fichiers passés — 501 tests réussis, 10 E2E ignorés** (`tests/e2e-cycle.test.ts` nécessitant opt-in + Mailpit).
- Tests Playwright en direct vérifiés :
  - Environnement local (`:5173` / `:8000`) : mode maintenance ON/OFF + exemption admin, préparation de lot `409` avant `payment_day` puis `200` le jour J avec numéro masqué (`••••1122`).
  - Déploiement Vercel (`https://etokpa-frontend.vercel.app/`, compte `super_admin`) : connexion 2FA, mise à jour de `payment_day` à `23` (`200`), préparation du lot `2026-12` pour 8 bénéficiaires (`200`), actualisation des profils (`200`), aucun bouton de paiement individuel.

## Sécurité et credentials

- Les identifiants GitHub sont conservés **hors dépôt** dans les fichiers `CREDENTIALS_GITHUB*.md` du workspace (jamais dans Git, `.git/config`, URLs, logs ou archives).
- Le backend reste strictement en lecture seule ; ne jamais exposer publiquement `/api/logs/laravel` en production sans garde `auth:sanctum` / `APP_EXPOSE_DIAGNOSTICS`.
