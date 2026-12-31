# Compte rendu du projet backend Mon Radar

**Date :** 4 décembre 2026  
**Périmètre :** dépôt `Backend/`, code et tests locaux  
**Conclusion :** une première tranche SaaS multitenant est implémentée et testée localement. Le backend n’est pas encore prêt pour une mise en production ni pour un parcours métier complet contre Supabase réel; les prérequis sont listés dans la section 8.

## 1. Synthèse

Le projet utilise Node.js 24 localement, Express 5, PostgreSQL (`pg`) et Supabase Auth. L’API SaaS est montée sous `/api/v1`; les routes de démonstration sont conservées et désactivées par défaut (`ENABLE_DEMO_API=true` pour les activer).

La livraison couvre l’authentification de base, le contexte de compte/commerce, produits, stock, ventes, fournisseurs, clients, dépenses, charges, campagnes, objectifs, alertes et un dashboard initial. Les autres fonctions produit ne sont pas déclarées comme présentes.

## 2. Routes fonctionnelles présentes

### Authentification et compte

| Méthode | Route | Accès et usage |
|---|---|---|
| `POST` | `/api/v1/auth/signup` | Public; inscription Supabase Auth, email et mot de passe |
| `POST` | `/api/v1/auth/login` | Public; connexion email/mot de passe; retourne la session Supabase |
| `POST` | `/api/v1/auth/refresh` | Public avec refresh token; renouvelle la session |
| `POST` | `/api/v1/auth/password/forgot` | Public; demande de réinitialisation avec réponse anti-énumération |
| `POST` | `/api/v1/auth/verify` | Public; vérification Supabase OTP avec `token_hash` et `type` |
| `POST` | `/api/v1/auth/logout` | Authentifié; déconnexion globale Supabase |
| `GET` | `/api/v1/auth/profile` | Authentifié; crée/résout le profil local à partir du `sub` signé |
| `PATCH` | `/api/v1/auth/profile` | Authentifié; modifie prénom, nom, téléphone |
| `PUT` | `/api/v1/auth/password` | Authentifié; change le mot de passe via Supabase |

Le bearer Supabase vérifie signature, issuer, audience et expiration. Par défaut, les clés JWKS sont utilisées; `SUPABASE_JWT_SECRET` n’est prévu que pour les projets utilisant encore HS256.

### Commerce, produits, stock et ventes

| Méthode | Route | Accès et logique principale |
|---|---|---|
| `GET` | `/api/v1/commerces` | Authentifié; liste les commerces accessibles et les rôles réels |
| `POST` | `/api/v1/commerces` | Authentifié; crée le commerce et son membre propriétaire dans une transaction |
| `GET` | `/api/v1/commerces/{commerceId}` | Membre actif; lecture du commerce après contrôle d’appartenance |
| `PATCH` | `/api/v1/commerces/{commerceId}` | Propriétaire; modifie les paramètres permis |
| `GET`, `POST` | `/api/v1/commerces/{commerceId}/produits` | Lecture paginée/recherche; création sans écriture directe du stock initial |
| `GET`, `PATCH` | `/api/v1/commerces/{commerceId}/produits/{productId}` | Lecture et mise à jour objet tenant-scopées |
| `GET`, `POST` | `/api/v1/commerces/{commerceId}/mouvements-stock` | Historique paginé; entrée, sortie, ajustement ou retour via RPC verrouillée |
| `GET`, `POST` | `/api/v1/commerces/{commerceId}/ventes` | Liste paginée; vente transactionnelle, prix et coûts relus depuis les produits |
| `POST` | `/api/v1/commerces/{commerceId}/ventes/{saleId}/annuler` | Propriétaire/gérant; annule ventes en attente ou confirmées, refuse une vente encaissée |

Une vente payée déduit le stock atomiquement. Une vente en attente ne le modifie pas. Les mouvements directs sont interdits au rôle DB; le stock négatif est rejeté.

### Opérations

Les ressources suivantes ont `GET` liste paginée, `POST` création, `GET` par identifiant et `PATCH` par identifiant, sous `/api/v1/commerces/{commerceId}/` :

| Ressource | Rôles d’écriture |
|---|---|
| `fournisseurs` | Propriétaire, gérant |
| `clients` | Propriétaire, gérant, responsable commercial |
| `depenses` | Propriétaire, gérant, comptable |
| `charges` | Propriétaire, gérant, comptable |
| `campagnes` | Propriétaire, gérant, responsable commercial |
| `objectifs` | Propriétaire, gérant |

Routes additionnelles :

| Méthode | Route | Détail |
|---|---|---|
| `POST` | `/api/v1/commerces/{commerceId}/charges/{chargeId}/paiements` | Crée paiement et dépense et avance l’échéance dans la même transaction |
| `GET` | `/api/v1/commerces/{commerceId}/alertes` | Liste paginée, tri prioritaire |
| `PATCH` | `/api/v1/commerces/{commerceId}/alertes/{alertId}` | Change le statut et journalise l’action |
| `GET` | `/api/v1/commerces/{commerceId}/dashboard` | KPI ventes du jour et stock; données financières selon rôle |

Les listes sont bornées à 100 résultats par page. Les rôles opérationnels ne voient pas les coûts d’achat; les dépenses/charges sont réservées aux rôles financiers autorisés. Les permissions explicites de refus priment sur l’accès par rôle.

### Diagnostics et démonstration

- `GET /` : informations générales du serveur.
- `GET /api/health` : vérifie PostgreSQL; peut échouer tant que TLS n’est pas configuré.
- `GET /api/config` : indique des booléens de configuration, sans révéler les clés.
- Les routes `/api/demo/...` sont optionnelles et désactivées par défaut. Ne pas les confondre avec l’API SaaS.

## 3. Exemple de parcours de données

Après `signup` et `login`, le token de réponse est envoyé dans `Authorization: Bearer <access_token>` pour les routes privées.

1. Créer un commerce `Épicerie Test`, devise `MAD`, fuseau `Africa/Casablanca`.
2. Créer un fournisseur `Grossiste Atlas`.
3. Créer `Café moulu 250g`, référence unique, prix de vente 50 MAD, prix d’achat 20 MAD, TVA 20 %.
4. Ajouter 10 unités via un mouvement `entree` de quantité `10`.
5. Créer un client test avec ses consentements de communication à `false`.
6. Créer une vente payée d’une unité. Le montant calculé attendu est 60 MAD TTC et le stock passe de 10 à 9.
7. Créer une dépense de 25 MAD; créer une charge récurrente de 100 MAD, puis payer une période une seule fois.
8. Créer une campagne et un objectif, lire les alertes disponibles, puis consulter le dashboard.

La collection Postman remplit automatiquement `commerceId`, `productId`, `supplierId`, `clientId` et les autres IDs après les créations. Le guide E2E contient les corps JSON prêts à l’emploi.

## 4. Sécurité et données

- JWT Supabase vérifié avant les routes privées.
- Contexte utilisateur interne, commerce, adhésion, rôle et permissions résolu en base pour chaque requête.
- `commerce_id` fourni par le client sert seulement à choisir le contexte; il ne constitue jamais une autorisation.
- Filtrage SQL tenant-scopé, vérification des relations enfant-parent et réponses 403 génériques pour les accès refusés.
- Helmet, CORS par allowlist, limites globales/auth, taille de body bornée et identifiant de requête.
- TLS PostgreSQL vérifié; `DATABASE_SSL_CA_PATH` permet de fournir la CA Supabase. Ne pas désactiver la validation.
- Les secrets locaux doivent rester dans `.env.local`, ignoré par Git. Ne pas utiliser ou exposer de clé service role côté client.

## 5. Migration et base

`migrations/20261202_multitenant_core.sql` déclare le schéma métier, enums, extensions, index, références composites, RLS forcée, policies séparées, vues `security_invoker`, helpers d’identité et RPC stock/vente. La migration s’arrête si certaines tables existantes ne possèdent pas `commerce_id`, afin d’éviter leur remplacement silencieux.

Le rôle `monradar_api` est déclaré `NOSUPERUSER NOBYPASSRLS`. Les opérations critiques de vente et de stock passent par des fonctions transactionnelles; les mouvements sont immuables pour le rôle applicatif.

**Important :** la migration a été exécutée dans PGlite isolé, et non appliquée au projet Supabase réel. Avant staging/prod, comparer au DDL existant, résoudre les dépendances/extensions, configurer le rôle `monradar_api` avec un secret neuf et vérifier les policies sous ce rôle.

## 6. Tests et preuves

Dernière validation rapportée le 4 décembre 2026 :

- `npm test` : **22 tests réussis**, incluant JWT, validation HTTP, autorisation middleware, migration PGlite à deux commerces, refus RLS d’accès croisé, objet produit/client étranger, modification de policy et stock atomique.
- `npm run check` : syntaxe JavaScript des modules vérifiée.
- `npm audit` : **0 vulnérabilité**.
- Postman : collection de 50 requêtes et environnement local; guide contenant 13 payloads JSON parsables.
- Smoke test HTTP local : route profil sans bearer répond `401` comme attendu.
- Auth Supabase : endpoint public de configuration a répondu `200` avec les variables locales présentes.

Ces preuves ne constituent pas encore un test métier contre la base Supabase réelle.

## 7. Postman

Fichiers à importer :

- `postman/MonRadar.postman_collection.json`
- `postman/MonRadar.local.postman_environment.json`
- Guide pas-à-pas : `postman/GUIDE_TEST_E2E.md`

Sélectionner **Mon Radar Local**, renseigner l’email de test et un mot de passe localement, puis exécuter les requêtes une par une dans l’ordre. Le signup peut nécessiter la confirmation email selon les paramètres Supabase. Les requêtes métier créent de vraies données dans la base configurée; utiliser un projet de staging réservé aux tests.

## 8. Blocages avant parcours E2E complet / production

1. **Credential DB divulgué dans la conversation :** révoquer/réinitialiser ce mot de passe et vérifier les connexions récentes. Le compte indiqué était `postgres`, incompatible avec le refus des connexions superuser par le middleware.
2. Télécharger la CA racine Supabase et définir `DATABASE_SSL_CA_PATH` dans `.env.local`.
3. Provisionner le rôle `monradar_api` sans `BYPASSRLS`, avec secret stocké localement/secret manager; construire `DATABASE_URL` pour ce rôle selon le mode de pooler adapté.
4. Appliquer et tester la migration sur staging réel après revue des schémas déjà présents.
5. Le domaine `api.monradar.app` n’est pas vérifié/déployé par ce dépôt; utiliser `localhost` ou un domaine staging effectivement configuré.

## 9. Fonctionnalités non implémentées

Invitations et administration des membres/permissions, suppression/transfert de compte ou commerce, remboursements/retours, achats/commandes fournisseur, pièces jointes, exports, imports de fichiers, analyses/forecasts détaillés, recommandations/actions, rapports/PDF/partage, WhatsApp/SMS/email client, assistant IA, secrets d’intégration chiffrés, jobs/workers/crons et sauvegarde/restauration dédiée ne sont pas implémentés. Elles ne doivent pas être présentées comme des routes utilisables.
