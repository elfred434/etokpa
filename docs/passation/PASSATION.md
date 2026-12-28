# Passation — frontend TOKPa

**Mise à jour : 28 décembre 2026**  
*(Couvre l’intégralité des travaux depuis la précédente passation du 16–18 novembre 2026, `249babb` → `HEAD`.)*

## État des dépôts

- **Frontend (`etokpa_front`)** : branche `main` sur `https://github.com/elfred434/etokpa.git`, code applicatif vérifié à `3c663de` et documentation de passation à jour.
- **Backend (`etokpa_back`)** : branche `main`, commit local `f637ed2` (25 décembre 2026 — `bbc8d5f` *retrait de la condition sur la route de log laravel* + merge `f637ed2`), **strictement en lecture seule** (aucun commit ni push).
- Identité Git frontend : `elfred434 <elfred434@gmail.com>`.
- Déploiement frontend vérifié : `https://etokpa-frontend.vercel.app/` (proxy `/api/*`).

## Synthèse chronologique complète (18 novembre – 28 décembre 2026)

1. **Responsive mobile, tiroirs filtres & identité dynamique (18 nov., `9f63175` → `26c30a6`)** :
   - Tiroirs filtres mobile (`MobileFilterDrawer`), décodage des entités HTML littérales (`f3f8254`), correction des débordements/barres mobiles (`d249150`, `8b33c03`), nom/initiales dynamiques dans tous les layouts + accès direct `/profil` (`4445be2`, `79fd3b9`), normalisation des séparateurs Windows en test (`26c30a6`).
2. **Sécurité, reçus, assignation, cartes & suivi (21 nov., `e7ed049` → `b1164f9`)** :
   - Promotion client/manager → admin (`e7ed049`), persistance du compte à rebours/tentatives 2FA entre rechargements (`3e5822d`).
   - Reçus PDF masqués tant que la commande n’est pas en livraison avec livreur assigné (`ec08408`), coordonnées client & séparateur de milliers (`42cdfe7`).
   - Normalisation `?order=%2256%22` sans flash (`cd2866f`), câblage assignation sur `/admin/livreurs`, `/admin/commandes`, `/manager/commandes` (`b86e5b2`, `9c11c90`), squelettes adaptatifs par page (`f798c65`).
   - Cartes sans clé API (`OSM France`, `81b81c8`, `d968e64`) + garde coordonnées terre/mer Cotonou (`e4456bd`), durcissement sécurité (`69fe7a3` : CSP, zéro `eval`/`innerHTML`, garde redirections, blocage SVG, protection formules CSV, WSS), et masquage du prix minimum côté client (`b1164f9`).
3. **Négociations 12h, messagerie ciblée & mobile (21–26 nov., `0a72c3d` → `a182f68`)** :
   - Contre-propositions admin/client + `POST /budget-proposals/accept_contre-propose/{id}`, règle d’expiration panier/négociation 12h (`db12ed3`), ciblage exact par `orderId` (`?commande=`), redirection `/login`, nettoyage commentaires FR (`7b17834` → `04fc821`), et corrections mobile (`a182f68`).
4. **Recette, catalogue > 1 000 produits & cartes PWA Bénin (10–17 déc., `2fbb767` → `fe9f424`)** :
   - Masquage des codes HTTP techniques (`2fbb767`), implémentation des recommandations du cahier de recette (`910ed07`), validation téléphone Bénin `+22901` (`b23ee44`).
   - Carte hors-ligne PWA (`sw-maps.js`, `manifest.webmanifest`) restreinte à la zone active + passerelle Organic Maps (`a28f1d1`, `8a6e32a`, `7ae0746`).
   - Support > 1 000 produits (`7b57f08`), restauration de page/filtres au retour sur `/catalogue` (`fe9f424`), verrouillage chats livrés/annulés & masquage boutons accept/refuse déjà décidés (`0551978`, `080c3c5`), retrait des mentions internes `F-10` (`7613877`, `0501044`).
5. **Avis, litiges multi-preuves, perf & admin (20–22 déc., `addd7fe` → `eb14211`)** :
   - Avis produits dédupliqués (5 images max, verrou édition 5 min), litiges multi-preuves avec galerie/lightbox (`addd7fe`, `680aa12`, `000f757`), pause auto-refresh 60s sur inactivité (`682b395`), fetch paginé par lots & restriction DevOps `super_admin` (`bc37eff`), simplification `/admin/parametres` (`1fa2e0d` → `0c45825`), session « Se souvenir de moi » 30j (`eb14211`), et fix StrictMode `LivreurRecapPage` + favicon (`812ebdc`).
6. **Sync `a328cf9`, thème sombre, maintenance 503 & paie par lot (22–28 déc., `e63d84c` → `HEAD`)** :
   - Intégration backend `a328cf9` (`e63d84c` : commissions, expiration/auto-acceptation négos, templates email, broadcast email, profils wallet self-service `StaffPayoutProfileCard`).
   - Visibilité des switchs en mode clair/sombre (`8ce92ac`), mode maintenance global `503` (`a4dc25c`, `f36b938`) avec message éditable sans date figée ni note API.
   - Refonte stricte de `/admin/payouts` (`dc1168e`, `3c663de`) : retrait total de l’ancien client fictif `/admin/payouts`, du repli `localStorage` et de **tout bouton de paiement individuel** ; branchement exclusif sur `/api/admin/payroll/settings` et `/api/admin/payroll-batches*` (avec contrôle `409` avant `payment_day`, onglet `Effectif éligible` en lecture seule).
   - Vérification du backend `8e3dc2b` (`/documentation`, `/openapi.json`) et `f637ed2` (`bbc8d5f` sur `/api/logs/laravel`) : aucune adaptation frontend requise.

## Configuration locale & Mailpit

- **Mailpit** : `127.0.0.1:1025` (SMTP) et `http://localhost:8025` (interface web).
- **Backend (`etokpa_back/.env`)** : `MAIL_MAILER=smtp`, `MAIL_HOST=127.0.0.1`, `MAIL_PORT=1025`, `MAIL_USERNAME=null`, `MAIL_PASSWORD=null`. Utiliser `QUEUE_CONNECTION=sync` (sans Redis) ou lancer `php artisan queue:work --queue=emails,webhooks,default,notifications`.
- **Frontend (`etokpa_front/.env.local`)** : `VITE_API_BASE_URL=http://localhost:8000/api`, puis `npm ci && npm run dev`.

## Vérifications exécutées

- `npx tsc --noEmit` : **0 erreur**.
- `npm run build` : **réussi** (avertissement non bloquant chunk > 500 kB et police Material Symbols).
- `npx vitest run` : **94/94 fichiers passés — 501 tests réussis, 10 E2E ignorés**.
- **Playwright en direct** :
  - Local (`:5173` / `:8000`) : mode maintenance ON/OFF, wallet livreur (`200`), préparation paie `409` avant `payment_day` puis `200` le jour J avec numéro masqué `••••1122`.
  - Déploiement Vercel (`https://etokpa-frontend.vercel.app/`, compte `super_admin`) : 2FA OTP, mise à jour `payment_day = 23` (`200`), préparation lot `2026-12` pour 8 bénéficiaires (`200`), actualisation profils (`200`), zéro bouton de paiement individuel.

## Sécurité et credentials

- Credentials conservés **hors dépôt** dans `/home/user/uploads/CREDENTIALS_GITHUB*.md`. Jamais de jeton dans Git, `.git/config`, URLs, logs ou archives.
- Backend en lecture seule ; réactiver la garde `abort_unless` / `auth:sanctum` sur `GET /api/logs/laravel` côté backend avant toute mise en production publique.
