# Audit du backend Mon Radar

## Portée et conclusion

Audit du contenu présent dans `Backend/` au 2 décembre 2026. Le dépôt conserve son API Express 5 de démonstration et fournit maintenant une première tranche SaaS: Auth Supabase, commerce/contexte membre, produits, mouvements de stock, ventes, fournisseurs, clients, dépenses, charges, campagnes, objectifs, alertes et dashboard. Le catalogue par route et les limites sont dans `API_IMPLEMENTATION.md`.

La version locale vérifiée est Node.js 24.12.0. `package.json` fixe Node >=20 et déclare `npm test`, `npm run check`, `npm start` et `npm run dev`.

Une migration additive `migrations/20261202_multitenant_core.sql` crée le schéma métier décrit ici avec contraintes composites, RLS forcée, vues invoker-safe, fonctions transactionnelles et rôle applicatif `monradar_api`. Elle s’arrête si une table métier préexistante n’a pas `commerce_id`. Elle a été exécutée dans PGlite isolé avec les extensions/index trigram exclus de ce build; elle n’a pas été appliquée ni vérifiée sur l’instance Supabase réelle. Le DDL préexistant déployé, les données, les grants et la configuration du rôle doivent être revus en staging avant toute mise en production.

Le domaine `https://api.monradar.app` est celui du cahier des charges, pas un domaine de déploiement vérifié. Les routes SaaS sont montées sous `/api/v1`; les routes `/api/demo` et leur nettoyeur sont désactivés par défaut et démarrent seulement si `ENABLE_DEMO_API=true`.

## Architecture constatée

| Élément | État | Risque | Correction recommandée | Priorité |
|---|---|---|---|---|
| Framework | Express `^5.3.0`, module ES | Faible | Fixer la version Node prise en charge et documenter les commandes | Faible |
| Entrée et routage | `server.js`; routeurs Auth, commerces, opérations et démo | Moyen | Compléter les domaines métier absents et compléter OpenAPI | Élevée |
| Authentification métier | JWT Supabase vérifié via JWKS ou secret legacy explicite; profil interne résolu par `sub` signé | Élevé avant staging | Tester contre les clés JWKS et réglages Auth du vrai projet; provisionner secrets | Critique |
| Isolation | Contexte transactionnel, appartenance/rôle/permissions, filtres SQL et RLS forcée; accès refusé si la connexion DB est superuser ou BYPASSRLS | Élevé jusqu’au déploiement | Utiliser le rôle `monradar_api`, appliquer migration en staging et tester le schéma réel | Critique |
| Base de données | `pg.Pool` direct avec `DATABASE_URL`; aucun repository ou contexte de transaction partagé | Élevé | Utiliser un rôle applicatif sans `BYPASSRLS`, des requêtes paramétrées et des transactions de service | Élevée |
| TLS PostgreSQL | Vérification du certificat activée par défaut et forcée en production après correction de cet audit | Élevé, corrigé | Ne pas définir `DATABASE_SSL_REJECT_UNAUTHORIZED=false` en production | Critique |
| Migrations visibles | Migration métier additive, clés étrangères composites, RLS et RPC | Élevé avant application | Appliquer sur staging avec DDL/données réels et migration de compatibilité si précontrôle échoue | Critique |
| Validation | Zod strict pour les routes SaaS présentes, pagination max 100, IDs bigint en chaîne | Moyen | Étendre les schémas et tests aux routes/domaines manquants | Élevée |
| Erreurs | Quelques routes renvoyaient les messages DB; réponses 500 désormais génériques dans les chemins concernés | Élevé, corrigé | Utiliser un logger structuré et un identifiant de corrélation; ne jamais sérialiser l’erreur DB | Élevée |
| CORS | Allowlist via `CORS_ORIGINS`; fermée si absente en production | Moyen | Configurer domaines exacts en déploiement; configurer trust proxy uniquement si connu | Moyenne |
| Headers/rate limit | Helmet et limites globales/auth ajoutés | Moyen | Ajouter limites dédiées import, prévisions et intégrations à leur implémentation | Moyenne |
| Listes et analytics | Routes présentes paginées; dashboard basique; analyses détaillées absentes | Moyen | Implémenter analyses/exports avec plages bornées et tâches asynchrones | Moyenne |
| Uploads, exports, jobs, IA, intégrations | Aucun chemin correspondant trouvé dans les fichiers du backend | Élevé | Concevoir ces modules autour du tenant vérifié et des permissions avant leur activation | Élevée |
| Tests | JWT, routes HTTP, middleware tenant et PGlite multi-tenant/RLS; aucun job ni Supabase réel | Élevé avant production | Tester staging réel, workers et toutes les routes absentes | Critique |
| OpenAPI | `openapi.yaml` partiel; catalogue routes complet courant dans `API_IMPLEMENTATION.md` | Moyen | Documenter les routeurs opérations restants dans OpenAPI | Moyenne |

### Risques importants détaillés

| Problème | Risque | Solution/impact | Priorité |
|---|---|---|---|
| Les routes de démonstration sont les seules routes métier montées. Elles n’authentifient pas un utilisateur Supabase et ne résolvent ni `utilisateur_id`, ni rôle, ni permissions. | Les exigences multi-commerces de production ne sont pas satisfaites par ce serveur. | Ajouter une API métier distincte avec identité vérifiée, appartenance et permission par requête; protéger aussi les données en RLS. | Critique |
| Le schéma métier et ses policies ne sont pas présents dans le dépôt audité. | Impossible de prouver l’isolation au niveau PostgreSQL ou l’intégrité des relations. | Obtenir les migrations/schéma déployés et vérifier chaque policy, rôle et contrainte avant déploiement. | Critique |
| Le mouvement de stock vérifie le type de mouvement et le produit, mais ne calcule pas le stock résultant et ne verrouille pas le produit. La migration visible ne vérifie pas le stock négatif. | Stock négatif ou course entre opérations, sauf contrainte/trigger additionnel non fourni. | Vérifier le schéma complet; implémenter une fonction transactionnelle avec verrouillage et invariant non négatif, puis tester la concurrence. | Élevée |
| Des analytics associaient des lignes par identifiant seul. | Une relation mal formée entre lignes, ventes et produits peut fausser les agrégats d’un magasin. | Jointures corrigées pour imposer l’égalité `store_id`; ajouter des clés étrangères composites afin que ces états incohérents soient impossibles. | Élevée |
| Le client PostgreSQL désactivait la validation TLS du certificat. | Un intermédiaire réseau pouvait usurper le serveur DB. | Validation activée par défaut, obligatoirement en production. Une désactivation locale explicite reste possible en développement seulement. | Critique, corrigé |
| Des erreurs SQL pouvaient être renvoyées dans des réponses d’erreur. | Divulgation de détails internes et de la structure DB. | Réponses 500 génériques; erreur conservée uniquement dans les logs serveur. | Élevée, corrigé |

## API effectivement disponibles

Toutes les API ci-dessous sont des API de démonstration, protégées par `X-Demo-Token` sauf le démarrage. Elles ne sont ni des API de commerce authentifiées ni des endpoints d’administration. Les exemples sont schématiques et ne remplacent pas un contrat OpenAPI. Les codes 500 sont maintenant génériques; Express 5 transmet les rejets async non interceptés au gestionnaire global.

### Démo — Démarrer une session

**Endpoint :** `POST /api/demo/demo/start`  
**Lien complet :** `https://api.monradar.app/api/demo/demo/start`  
**Description :** Crée un magasin de démonstration et une session de 15 minutes. Un cookie d’appareil permanent empêche une nouvelle démo sur le même navigateur.  
**Rôle autorisé :** Aucun rôle applicatif; public.  
**Authentification :** Publique.  
**Paramètres :** Cookie `monradar_demo_device` facultatif; aucun body requis.  
**Validation :** Pas de schéma de body; unicité de l’empreinte appareil garantie par la base.  
**Logique métier :** Génère un identifiant d’appareil si nécessaire, ne stocke que les hashes appareil/token, crée le magasin et la session dans une transaction.  
**Règles de sécurité :** Token aléatoire, hash en base, expiration 15 minutes; cookie HttpOnly, Secure en production. Cette session n’établit aucune identité Supabase.  
**Réponse succès :** `{"success":true,"token":"<bearer>","expires_at":"<ISO-8601>","expires_in":"15 minutes"}`.  
**Réponse erreur :** `{"success":false,"code":"DEMO_ALREADY_USED","message":"Cette démonstration a déjà été utilisée sur cet appareil."}`.  
**Codes HTTP :** 200, 403, 500.  
**Impact analytique :** Aucun; initialise un jeu de démonstration vide.  
**Tests obligatoires :** Création unique, collision concurrente, token hashé, expiration, cookie Secure/HttpOnly et rollback si insertion partielle.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`, migration `20261119_isolate_demo_sessions.sql`.  
**Priorité :** Moyenne.  
**Statut :** Existant; ce n’est pas l’inscription SaaS.

### Démo — Lire le magasin

**Endpoint :** `GET /api/demo/stores`  
**Lien complet :** `https://api.monradar.app/api/demo/stores`  
**Description :** Lit le magasin associé à la session de démonstration.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Header `X-Demo-Token`; aucun paramètre URL/body.  
**Validation :** Token hashé recherché avec expiration future.  
**Logique métier :** Sélectionne `stores` par l’identifiant lié à la session.  
**Règles de sécurité :** Filtre par `store_id`; pas d’identité utilisateur ni contrôle RLS démontré.  
**Réponse succès :** `{"success":true,"data":[{"id":"<id>","name":"<nom>","timezone":"Europe/Paris"}]}`.  
**Réponse erreur :** 401 si token absent; 403 si session invalide; 500 générique en cas d’erreur interne.  
**Codes HTTP :** 200, 401, 403, 500.  
**Impact analytique :** Fournit le contexte d’affichage de la démo, sans agrégat.  
**Tests obligatoires :** Token absent/invalide/expiré et preuve qu’un token ne lit que son magasin.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`.  
**Priorité :** Critique avant toute adaptation en route métier.  
**Statut :** Existant pour la démo uniquement.

### Démo — Modifier le magasin

**Endpoint :** `POST /api/demo/stores`  
**Lien complet :** `https://api.monradar.app/api/demo/stores`  
**Description :** Modifie le nom et le fuseau horaire du magasin de démonstration. Le verbe POST est utilisé pour une mise à jour.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Headers `X-Demo-Token`, `Content-Type`; body facultatif `{ "name": "...", "timezone": "..." }`.  
**Validation :** Aucune validation de format, longueur ou champs inconnus constatée.  
**Logique métier :** Met à jour les champs fournis via `COALESCE`, selon l’identifiant lié au token.  
**Règles de sécurité :** Mise à jour limitée au `store_id` de session; ajouter un schéma strict et un PATCH sémantiquement adapté.  
**Réponse succès :** `{"success":true,"data":{"id":"<id>","name":"<nom>","timezone":"<timezone>"}}`.  
**Réponse erreur :** 401/403 pour la session; 500 générique si erreur interne.  
**Codes HTTP :** 201 actuellement, 401, 403, 500.  
**Impact analytique :** Aucun direct.  
**Tests obligatoires :** Champs inconnus, timezone invalide, valeurs vides et isolation de deux tokens.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`.  
**Priorité :** Moyenne.  
**Statut :** Existant; validation et sémantique HTTP à améliorer.

### Démo — Lister les produits

**Endpoint :** `GET /api/demo/products`  
**Lien complet :** `https://api.monradar.app/api/demo/products`  
**Description :** Liste tous les produits du magasin de démo.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Header `X-Demo-Token`.  
**Validation :** Aucune pagination, limite ou filtre.  
**Logique métier :** Sélection `products` filtrée par `store_id`, triée par nom.  
**Règles de sécurité :** Filtre tenant de démo présent; les colonnes retournées sont `*`.  
**Réponse succès :** `{"success":true,"data":[{"id":"<id>","store_id":"<id>","name":"<nom>"}]}`.  
**Réponse erreur :** 401/403 pour la session; 500 générique sinon.  
**Codes HTTP :** 200, 401, 403, 500.  
**Impact analytique :** Les produits alimentent l’analyse de marge et de stock.  
**Tests obligatoires :** Filtre magasin, pagination/limite, projection des champs et token invalide.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`.  
**Priorité :** Élevée.  
**Statut :** Existant pour la démo; pas de CRUD métier complet.

### Démo — Créer un produit

**Endpoint :** `POST /api/demo/products`  
**Lien complet :** `https://api.monradar.app/api/demo/products`  
**Description :** Crée un produit de démonstration avec coût de référence obligatoire.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Header `X-Demo-Token`; body `sku`, `name`, `category`, `product_type`, `unit_label`, `tracks_stock`, `reference_cost`.  
**Validation :** Nom non vide, type requis, coût fini et positif ou nul; le reste n’est pas validé strictement.  
**Logique métier :** Insère le produit avec le `store_id` issu de la session, jamais du body. Les services ne suivent pas le stock par défaut.  
**Règles de sécurité :** Tenant déterminé côté serveur; ajouter validation stricte, bornes et unicité tenant des références si la base le prévoit.  
**Réponse succès :** `{"success":true,"data":{"id":"<id>","store_id":"<session>","name":"<nom>"}}`.  
**Réponse erreur :** 400 si nom/type/coût invalide; 401/403 session; 500 générique sinon.  
**Codes HTTP :** 201, 400, 401, 403, 500.  
**Impact analytique :** Coût de référence utilisé lorsque le coût de ligne est absent.  
**Tests obligatoires :** Types et bornes, propriété forcée du magasin, produit service, champs inconnus et insertions simultanées.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`.  
**Priorité :** Élevée.  
**Statut :** Existant pour la démo.

### Démo — Lister les ventes

**Endpoint :** `GET /api/demo/sales`  
**Lien complet :** `https://api.monradar.app/api/demo/sales`  
**Description :** Liste les ventes et agrège leurs lignes et noms de produits.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Header `X-Demo-Token`.  
**Validation :** Aucune pagination, période ou limite.  
**Logique métier :** Jointure ventes/lignes/produits par identifiants et `store_id`; tri chronologique décroissant.  
**Règles de sécurité :** Tenant filtré explicitement dans la requête; projection partielle des champs de ligne, mais `s.*`; ajouter pagination/projection explicite.  
**Réponse succès :** `{"success":true,"store_id":"<id>","data":[{"id":"<id>","items":[]}]}`.  
**Réponse erreur :** 401/403 session; 500 générique sinon.  
**Codes HTTP :** 200, 401, 403, 500.  
**Impact analytique :** Source des ventes de la démonstration.  
**Tests obligatoires :** Relations composites, isolement deux magasins, ventes sans lignes et limites de pagination.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`.  
**Priorité :** Élevée.  
**Statut :** Existant pour la démo.

### Démo — Créer une vente

**Endpoint :** `POST /api/demo/sales`  
**Lien complet :** `https://api.monradar.app/api/demo/sales`  
**Description :** Enregistre la vente et ses lignes via `persistSale`; le trigger visible génère les mouvements liés aux ventes terminées.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Body `sale_reference`, `status`, `currency`, `items[]` avec `product_id`, `quantity`, `unit_price`.  
**Validation :** Lignes non vides; quantités finies strictement positives; prix fini positif ou nul; devise de trois lettres; coût de référence présent. Le statut et les limites de lignes ne sont pas validés strictement.  
**Logique métier :** Transaction, verrou sur le magasin, contrôle devise, création de la vente, vérification que chaque produit est du même magasin, snapshot du coût, création des lignes.  
**Règles de sécurité :** `store_id` provient du token; requêtes paramétrées; les erreurs 500 sont génériques. Le code visible ne garantit pas à lui seul un stock non négatif.  
**Réponse succès :** `{"success":true,"data":{"id":"<id>","store_id":"<id>","status":"completed"}}`.  
**Réponse erreur :** 400 pour lignes invalides; 403 `{"error":"Accès non autorisé à cette ressource."}` si un produit n’appartient pas au magasin; 409 pour devise incohérente; 422 pour coût absent; erreur interne générique pour les autres échecs.  
**Codes HTTP :** 201, 400, 401, 403, 409, 422, 500.  
**Impact analytique :** CA, coûts, marges, vélocité et mouvements de stock du magasin.  
**Tests obligatoires :** Rollback, produit d’un autre magasin, statut inconnu, quantité fractionnaire selon règle métier, devise, stock concurrent/négatif et idempotence.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`, `sales.js`, migrations de trigger.  
**Priorité :** Critique avant usage de données réelles.  
**Statut :** Existant pour la démo; à renforcer pour le stock.

### Démo — Lister les mouvements de stock

**Endpoint :** `GET /api/demo/stock-movements`  
**Lien complet :** `https://api.monradar.app/api/demo/stock-movements`  
**Description :** Liste les mouvements et le nom/référence du produit associé.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Header `X-Demo-Token`.  
**Validation :** Aucune pagination ou filtre.  
**Logique métier :** Jointure mouvement-produit par `product_id` et `store_id`, tri décroissant.  
**Règles de sécurité :** Filtre explicite par le magasin de session; ajouter pagination et projection explicite.  
**Réponse succès :** `{"success":true,"store_id":"<id>","data":[{"id":"<id>","product_name":"<nom>"}]}`.  
**Réponse erreur :** 401/403 session; 500 générique sinon.  
**Codes HTTP :** 200, 401, 403, 500.  
**Impact analytique :** Stock disponible, pertes et vitesse d’écoulement.  
**Tests obligatoires :** Isolement, relation produit/mouvement, pagination et token invalide.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`.  
**Priorité :** Élevée.  
**Statut :** Existant pour la démo.

### Démo — Créer un mouvement de stock

**Endpoint :** `POST /api/demo/stock-movements`  
**Lien complet :** `https://api.monradar.app/api/demo/stock-movements`  
**Description :** Ajoute un mouvement d’entrée, sortie ou ajustement pour un produit suivi.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Body `product_id`, `movement_type`, `quantity_delta`, `unit_cost`, `occurred_at`, `notes`.  
**Validation :** Types autorisés: `opening_balance`, `purchase`, `adjustment`, `loss`, `customer_return`, `supplier_return`; quantité non nulle et signe contrôlé pour les entrées/sorties; produit existant et non service.  
**Logique métier :** Transaction; vérifie l’appartenance au magasin et le suivi de stock, puis insère un mouvement horodaté.  
**Règles de sécurité :** Magasin fixé par le token, SQL paramétré. Aucune vérification du stock résultant, verrou de produit ou idempotence visible.  
**Réponse succès :** `{"success":true,"data":{"id":"<id>","store_id":"<id>","quantity_delta":-1}}`.  
**Réponse erreur :** 400 type/quantité invalide; 403 `{"message":"Accès non autorisé à cette ressource."}` si le produit n’appartient pas au magasin; 422 service/non suivi; 500 générique.  
**Codes HTTP :** 201, 400, 401, 403, 422, 500.  
**Impact analytique :** Quantités, pertes, surstock et rotation.  
**Tests obligatoires :** Stock jamais négatif sous concurrence, produit étranger, services, signe, valeurs invalides, rollback et audit du motif.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`, fonction/trigger de stock après audit du schéma réel.  
**Priorité :** Critique avant usage opérationnel.  
**Statut :** Existant; invariant de stock non prouvé.

### Démo — Analytics complet

**Endpoint :** `GET /api/demo/analytics/complete`  
**Lien complet :** `https://api.monradar.app/api/demo/analytics/complete`  
**Description :** Calcule des KPI, marges, Pareto, tendances, mouvements, stock dormant et observations à partir des ventes terminées du magasin de démo. Ce n’est pas un assistant IA.  
**Rôle autorisé :** Porteur du token de démo valide.  
**Authentification :** Protégée par `X-Demo-Token`.  
**Paramètres :** Header `X-Demo-Token`; aucun filtre période.  
**Validation :** Détecte les devises mélangées et les coûts manquants; aucun contrôle de période ou taille de résultat.  
**Logique métier :** Exécute de nombreuses requêtes PostgreSQL; inclut des métriques calculées et des limites explicites (pas de CLV ni de seuil complet sans charges). Les jointures ventes/lignes/produits vérifient désormais `store_id`.  
**Règles de sécurité :** Chaque requête d’analyse doit rester filtrée par le magasin de session; données issues de PostgreSQL, pas de données de production prouvées. Les erreurs internes retournent un message générique.  
**Réponse succès :** `{"success":true,"scope_confirmed":true,"store_id":"<id>","source":"PostgreSQL","data":{"executive_summary":{},"product_profitability":[]}}`.  
**Réponse erreur :** 401/403 session; 409 devise mélangée/coûts absents; 500 `{"success":false,"message":"Erreur lors de l'analyse des données."}`.  
**Codes HTTP :** 200, 401, 403, 409, 500.  
**Impact analytique :** Analyse interne de démonstration; aucune donnée des tables métier françaises n’est interrogée.  
**Tests obligatoires :** Magasins croisés, relations incohérentes, coûts/devises, résultats sans données, valeurs nulles et requêtes lentes.  
**Fichiers à créer ou modifier :** `Gestiondemo/demo.js`.  
**Priorité :** Élevée.  
**Statut :** Existant pour la démo; analytics métier à créer.

## API manquantes

Les routes ci-dessous restent absentes ou partielles. Les endpoints implémentés et leurs contrats sont détaillés dans [API_IMPLEMENTATION.md](API_IMPLEMENTATION.md); l’existence d’un module ne signifie pas que toutes les opérations de sa liste produit sont disponibles.

| Domaine demandé | Ressources/opérations absentes | Priorité |
|---|---|---|
| Authentification et compte | Suppression de compte, vérification téléphone par émission OTP, changement email/téléphone; les flows de base Supabase existent | Élevée |
| Commerces | Archivage/réactivation/suppression, fuseau et horaires, score/résumé, transfert propriété | Élevée |
| Membres et permissions | Invitations, accept/refus, gestion rôles/suspension/retrait/transfert, API d’administration des overrides | Critique |
| Produits | Archivage dédié, suppression métier, import/export, historique et analyses de performance | Élevée |
| Stock | Réapprovisionnement, fournisseurs/commandes/réception, inventaires, expiration et analyses de stock | Élevée |
| Fournisseurs | Produits fournisseur, historiques achats, comparaison prix et indicateurs délai | Moyenne |
| Clients | Fusion, historique achat, segments, CLV/churn, relances et communications consenties | Élevée |
| Ventes | Modification en attente, statut payé dédié, remboursements/retours, exports et analyses période/produit/canal | Élevée |
| Dépenses | Justificatifs, agrégats, anomalies et exports | Élevée |
| Charges | Vues échéance/retard et garantie d’idempotence de paiement à éprouver sous concurrence | Élevée |
| Marketing | Performances, ROI/ROAS/CAC, comparaison, recommandations | Moyenne |
| Tableau de bord | Comparaisons de périodes, séries, alertes/actions et rapport intelligent | Moyenne |
| Analyses automatiques | Analyses détaillées, cohorte/panier/churn, cash-flow, prévisions et anomalies | Élevée |
| Alertes | Détail individuel, filtre, assignation, historique, déduplication/actions | Moyenne |
| Recommandations/actions | Liste, décision, CRUD actions, assignation, complétion, impact et plans temporels | Moyenne |
| Assistant intelligent | Questions/réponses, analyses contextualisées et génération de messages/contenu | Élevée |
| Rapports | Génération, liste/détail, PDF, partage, programmation et suppression | Élevée |
| WhatsApp | Connexion, préférences, synthèses, messages, historique/statut, consentement et désabonnement | Élevée |
| Imports | Upload CSV/Excel, mapping, aperçu/validation, erreurs/doublons, confirmation/annulation et rapport qualité | Élevée |
| Objectifs | Progression, comparaison, alertes d’écart et recommandations | Moyenne |
| Exports/fichiers | Exports métier, stockage par tenant, téléchargement et liens signés temporaires | Critique |
| Jobs et intégrations | Workers/crons, tâches annulables/idempotentes, connexions externes, clés chiffrées par tenant | Élevée |

## Contrôles en place et exigences restantes

1. Le middleware valide le JWT Supabase, résout l’utilisateur local, vérifie l’appartenance/rôle et les permissions explicites; il pose le claim signé dans une transaction PostgreSQL.
2. Les requêtes métier présentes filtrent par `commerce_id`, vérifient les relations et répondent 403 générique.
3. La migration ajoute RLS forcée, policies par opération, contraintes composites et fonctions `SECURITY DEFINER`; le compte app doit rester `NOBYPASSRLS`.
4. Les tests PGlite couvrent deux commerces, vues, refus d’écriture, suppression, politique, relation produit/client et invariant stock. Les tests staging Supabase et charges réelles restent nécessaires.
5. Les exports/fichiers, rapports, messages, IA, intégrations et jobs absents doivent respecter les mêmes invariants avant création.

## Exemples de contrats implémentés

Ces exemples indiquent une direction REST et ne sont pas des API utilisables tant que l’identité, le schéma et les permissions n’ont pas été validés.

```http
GET /api/v1/commerces
Authorization: Bearer <supabase-access-token>
```

```http
GET /api/v1/commerces/{commerceId}/produits?page=1&limit=50
Authorization: Bearer <supabase-access-token>
```

```json
{
  "data": [],
  "pagination": { "page": 1, "limit": 50, "total": 0 }
}
```

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Accès non autorisé à cette ressource."
  }
}
```

La route de vente appelle `creer_vente` sous transaction; le test d’intégration local vérifie le snapshot des prix/coûts, la relation de tenant et le mouvement stock atomique. L’annulation est limitée aux ventes non encaissées; remboursements et retours restent absents.

## Plan priorisé

| Étape | Travail | Critère de sortie |
|---|---|---|
| P0 | Révoquer le credential DB divulgué, provisionner `monradar_api` via secret manager, appliquer migration en staging | Auth DB réelle sans superuser/BYPASSRLS; policies et contraintes vérifiées sur Supabase |
| P0 | Ajouter tests d’intégration réels Supabase, concurrency et droits effectifs | Même matrice RLS que PGlite confirmée contre staging |
| P0 | Compléter invitation/membres/permissions et cycle de vie du commerce | Contrôle propriétaire, élévation de rôle interdite et journalisation |
| P1 | Compléter ventes (statut, remboursement, retours), stock (réception, inventaire) et exports | Fonctionnalités et tests tenant-scopés, idempotents et atomiques |
| P1 | Étendre OpenAPI à toutes les routes réellement présentes | Schémas d’entrée/sortie et codes vérifiés sur l’implémentation |
| P1 | Configurer domaines CORS, trust proxy et limites en environnement de production | Tests d’en-têtes, 429, erreurs génériques et absence de secrets dans les logs |
| P2 | Rapports, analytics, alertes, recommandations et objectifs | Requêtes tenant-scopées, plages temporelles, cohérence des agrégats et tests multi-tenant |
| P2 | Imports, exports, fichiers, WhatsApp, partages, intégrations et jobs | Stockage/secret par commerce, consentements, liens signés limités, tâches annulables/idempotentes |
| P3 | Optimisation, cache tenant-scopé, index et vues matérialisées si mesures à l’appui | Tests de charge et plans SQL documentés |

## Modifications et vérifications de cet audit

- `db.js`: validation TLS activée par défaut; production la force. L’exception `DATABASE_SSL_REJECT_UNAUTHORIZED=false` ne doit servir qu’en développement local.
- `server.js`: le health check et le gestionnaire global ne renvoient plus les détails d’erreurs DB/stack au client.
- `Gestiondemo/demo.js`: erreurs internes génériques dans les chemins stock/vente/analytics; jointures analytiques corrigées pour imposer l’égalité `store_id` entre vente, ligne et produit.
- Tests exécutés: PGlite applique la migration et vérifie l’isolation de deux commerces; suite complète relancée en validation finale. Pas de connexion au projet Supabase réel; les extensions trigram/index correspondants sont exclus uniquement du test PGlite.

## Informations requises avant de poursuivre l’implémentation

Avant déploiement, confronter la migration au DDL/migrations déjà appliqués, configurer `monradar_api` sans partager son secret, renouveler le credential divulgué, puis valider les Auth URLs, JWKS, grants et extensions sur Supabase staging. Ne pas transmettre de mot de passe, clé service role ou secret dans le dépôt ou le chat.