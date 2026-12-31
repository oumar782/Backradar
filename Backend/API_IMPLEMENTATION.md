# API Mon Radar - implementation actuelle

Ce document décrit les routes présentes dans ce dépôt. Les endpoints qui ne figurent pas dans le tableau ne sont pas implémentés. Le serveur cible `api.monradar.app` n’est pas vérifié/déployé par ce dépôt; `openapi.yaml` documente actuellement un sous-ensemble des routes.

La collection d’essai ordonnée est [MonRadar.postman_collection.json](postman/MonRadar.postman_collection.json); l’environnement local sans secret est [MonRadar.local.postman_environment.json](postman/MonRadar.local.postman_environment.json). La collection enchaîne signup/connexion, profil, commerce, fournisseurs/produits, stock, client/ventes, finances, campagnes, objectifs, alertes et dashboard. Les variables de compte doivent être saisies localement dans Postman.

Le [guide de test E2E avec données d’exemple](postman/GUIDE_TEST_E2E.md) donne les bodies JSON, réponses attendues, ordre d’exécution et valeurs de stock/vente calculées.

## Authentification et compte

Toutes les routes privées utilisent un access token Supabase Auth signé, avec vérification de l’issuer, de l’audience, de l’expiration et de la signature via JWKS (ou HS256 uniquement si `SUPABASE_JWT_SECRET` est configuré).

| Endpoint | Rôle | Comportement |
|---|---|---|
| `POST /api/v1/auth/signup` | Public | Crée un compte Supabase Auth, vérification email selon configuration Supabase |
| `POST /api/v1/auth/login` | Public | Connexion email/mot de passe |
| `POST /api/v1/auth/refresh` | Public avec refresh token | Rafraîchit la session Supabase |
| `POST /api/v1/auth/password/forgot` | Public | Demande un lien; réponse 202 anti-énumération |
| `POST /api/v1/auth/verify` | Public avec token_hash | Vérification OTP signup/recovery/email/SMS |
| `POST /api/v1/auth/logout` | Authentifié | Révoque les sessions Supabase globales |
| `GET /api/v1/auth/profile` | Authentifié | Résout/crée le profil local à partir du `sub` signé |
| `PATCH /api/v1/auth/profile` | Authentifié | Modifie prénom, nom, téléphone uniquement |
| `PUT /api/v1/auth/password` | Authentifié | Modifie le mot de passe via Supabase Auth |

Le token access/refresh est retourné au client lors des flux d’authentification; il n’est jamais écrit dans les logs.

## Commerces et membres

| Endpoint | Rôle | Comportement |
|---|---|---|
| `GET /api/v1/commerces` | Authentifié | Liste uniquement les commerces dont l’utilisateur est propriétaire ou membre actif, avec rôle réel |
| `POST /api/v1/commerces` | Authentifié | Crée le commerce et son adhésion propriétaire dans une transaction |
| `GET /api/v1/commerces/{commerceId}` | Membre actif | Vérifie l’appartenance et renvoie le rôle réel |
| `PATCH /api/v1/commerces/{commerceId}` | Propriétaire | Modifie les paramètres autorisés |

Le paramètre commerce sélectionne le contexte; le middleware vérifie toujours l’adhésion et le rôle en PostgreSQL. Un refus retourne `403` et `Accès non autorisé à cette ressource.`

## Opérations métier présentes

| Endpoint | Rôle | Comportement |
|---|---|---|
| `GET /api/v1/commerces/{commerceId}/produits?page=1&limit=50&search=...` | Tous les rôles membres | Liste tenant-scopée, pagination bornée; le coût d’achat est masqué au responsable commercial |
| `POST /api/v1/commerces/{commerceId}/produits` | Propriétaire, gérant | Crée un produit. Le stock initial n’est pas modifiable via ce CRUD; passer par un mouvement |
| `GET /api/v1/commerces/{commerceId}/produits/{productId}` | Tous les rôles membres | Lecture objet avec contrôle tenant; coût d’achat soumis au rôle |
| `PATCH /api/v1/commerces/{commerceId}/produits/{productId}` | Propriétaire, gérant | Mise à jour stricte; suppression physique non accordée au rôle DB |
| `GET /api/v1/commerces/{commerceId}/mouvements-stock` | Tous les rôles membres | Historique paginé et jointure composite commerce/produit |
| `POST /api/v1/commerces/{commerceId}/mouvements-stock` | Propriétaire, gérant | Appelle la fonction PostgreSQL verrouillée; signe/type cohérents, stock non négatif |
| `GET /api/v1/commerces/{commerceId}/ventes` | Propriétaire, gérant, responsable commercial, comptable | Liste paginée; coût de ligne masqué au responsable commercial |
| `POST /api/v1/commerces/{commerceId}/ventes` | Propriétaire, gérant, responsable commercial | Crée vente et lignes transactionnellement; prix/TVA/coûts relus en base; vente payée déduit le stock |
| `POST /api/v1/commerces/{commerceId}/ventes/{saleId}/annuler` | Propriétaire, gérant | Annule une vente en attente ou confirmée; une vente encaissée est refusée jusqu’à l’implémentation du remboursement |
| `GET /api/v1/commerces/{commerceId}/fournisseurs` | Propriétaire, gérant, responsable commercial | Liste/recherche paginée |
| `POST /api/v1/commerces/{commerceId}/fournisseurs` | Propriétaire, gérant | Création avec journal d’audit |
| `GET/PATCH /api/v1/commerces/{commerceId}/fournisseurs/{id}` | Membres autorisés / propriétaire, gérant | Lecture et mise à jour tenant-scopées |
| `GET/POST /api/v1/commerces/{commerceId}/clients` | Propriétaire, gérant, responsable commercial | Liste paginée, recherche et CRUD; consentements communication stockés |
| `GET/PATCH /api/v1/commerces/{commerceId}/clients/{id}` | Rôles commerciaux | Lecture et mise à jour avec audit |
| `GET/POST /api/v1/commerces/{commerceId}/depenses` | Propriétaire, gérant, comptable | Liste paginée et CRUD des dépenses |
| `GET/PATCH /api/v1/commerces/{commerceId}/depenses/{id}` | Rôles financiers | Lecture et mise à jour avec audit |
| `GET/POST /api/v1/commerces/{commerceId}/charges` | Propriétaire, gérant, comptable | Liste paginée et CRUD de charges récurrentes; aucune dépense créée avant paiement |
| `GET/PATCH /api/v1/commerces/{commerceId}/charges/{id}` | Rôles financiers | Lecture et mise à jour |
| `POST /api/v1/commerces/{commerceId}/charges/{chargeId}/paiements` | Propriétaire, gérant, comptable | Verrouille la charge, crée paiement + dépense, avance l’échéance et journalise dans une transaction |
| `GET/POST /api/v1/commerces/{commerceId}/campagnes` | Propriétaire, gérant, responsable commercial | Liste et CRUD des campagnes |
| `GET/PATCH /api/v1/commerces/{commerceId}/campagnes/{id}` | Rôles commerciaux | Lecture et mise à jour |
| `GET/POST /api/v1/commerces/{commerceId}/objectifs` | Propriétaire, gérant | Liste et CRUD d’objectifs |
| `GET/PATCH /api/v1/commerces/{commerceId}/objectifs/{id}` | Propriétaire, gérant | Lecture et mise à jour |
| `GET /api/v1/commerces/{commerceId}/alertes` | Propriétaire, gérant, responsable commercial, comptable | Liste paginée; les alertes de charges sont masquées au responsable commercial |
| `PATCH /api/v1/commerces/{commerceId}/alertes/{alertId}` | Propriétaire, gérant, responsable commercial, comptable | Mise à jour auditée; le responsable commercial ne peut pas modifier les alertes de charges |
| `GET /api/v1/commerces/{commerceId}/dashboard?days=7|30|90` | Propriétaire, gérant, responsable commercial, comptable | Agrégats tenant-scopés sur périodes terminées; détails financiers masqués selon le rôle |

## Dashboard et alertes opérationnelles

### Fenêtres et indicateurs

Le dashboard accepte `days=7`, `days=30` ou `days=90` (défaut 30). Par défaut, la fenêtre courante est `[current_date - days, current_date)`: elle contient uniquement des jours civils complets et exclut aujourd’hui. `include_today=true` décale les deux bornes d’un jour pour inclure aujourd’hui tout en conservant une fenêtre de même durée; la fenêtre précédente est décalée de la même façon. Les mini tableaux de bord des modules utilisent ce mode. La variation de CA est `null` si le CA de la période précédente est nul.

- `ventes.ca_ttc`: somme de `montant_total_ttc - montant_rembourse` pour les ventes de statut `confirmee` ou `payee`. Le panier moyen divise ce CA net par le nombre de ces ventes; `ventes_jour` est une mesure distincte limitée à aujourd’hui.
- `series`: une ligne par jour complet, y compris les jours à zéro vente; montants nets des remboursements.
- `top_products`: classement par `lignes_vente.montant_total_ligne`, donc TTC enregistré aux lignes avant remboursements. Les remboursements ne sont pas alloués aux produits dans le schéma actuel.
- `stock` et `produits_critiques`: état du stock actuel, pas un état historique de la période. La valeur financière du stock n’est incluse que pour propriétaire, gérant et comptable.
- `modules.clients.nouveaux`: clients actifs créés dans la période; `actifs` et `vip` sont des instantanés actuels. `modules.fournisseurs.delai_moyen_jours` est la moyenne des délais renseignés chez les fournisseurs actifs.
- `modules.charges`: charges actives avec échéance passée ou dans les sept prochains jours, et somme de leurs montants. Ces données ne sont retournées qu’aux rôles finance.
- `modules.campagnes.roas`: CA attribué enregistré divisé par la dépense enregistrée dans `performances_campagnes` sur la période; `null` si aucune dépense n’est saisie.
- `modules.objectifs.total` et `echeances_7j`: nombre d’objectifs et échéances enregistrées dans les sept jours. Le statut est un champ texte sans enum; la requête ne suppose pas une liste de statuts. Aucun progrès n’est calculé à partir d’unités d’objectifs différentes.
- `finances`, `modules.depenses` et `ventes.marge_brute` sont réservés au propriétaire, gérant et comptable. La marge est la somme des marges de ligne avant remboursements et avant charges.

### Accès et isolation

Toutes les requêtes incluent `commerce_id` et passent par `withTenant`, qui établit une transaction et une adhésion active vérifiée par commerce; le RLS PostgreSQL reste actif. Le propriétaire et le gérant reçoivent les synthèses d’objectifs; le responsable commercial reçoit les synthèses clients, fournisseurs et campagnes; le comptable reçoit les synthèses financières mais pas les campagnes, clients, fournisseurs ou objectifs. Les synthèses de ventes, stock et alertes sont disponibles aux quatre rôles autorisés sur la route.

### Alertes

`GET /api/v1/commerces/{commerceId}/alertes?statut=ouvertes` synchronise les règles puis retourne les alertes dont le statut est `nouvelle`, `vue` ou `en_cours`; la réponse paginée inclut le total. Les états acceptés par le PATCH sont `vue`, `en_cours`, `resolue` et `ignoree`. Une alerte automatique résolue/ignorée reste close tant que son état métier n’a pas quitté la condition; elle peut être recréée lorsque la condition disparaît puis revient. Les alertes stock sont instantanées avec les triggers de la migration `20261218_dashboard_radar_alerts.sql`; les échéances datées sont synchronisées lors des lectures du dashboard/centre d’alertes.

### Exemple de réponse (forme)

```json
{
  "success": true,
  "data": {
    "period_days": "<7|30|90>",
    "generated_at": "<horodatage ISO généré par le serveur>",
    "ventes": {
      "ca_ttc": "<somme TTC nette des remboursements>",
      "nombre_ventes": "<nombre de ventes confirmées ou payées>",
      "ca_precedent": "<somme de la période précédente>",
      "ventes_precedentes": "<nombre de ventes de la période précédente>",
      "evolution_pct": "<pourcentage ou null si le CA précédent est nul>",
      "panier_moyen": "<CA net divisé par le nombre de ventes>"
    },
    "ventes_jour": { "ca_ttc": "<CA net du jour>", "nombre_ventes": "<ventes du jour>" },
    "stock": {
      "produits_actifs": "<compte>",
      "produits_critiques": "<compte au seuil ou dessous>",
      "produits_en_rupture": "<compte à quantité zéro>",
      "produits_suivis": "<compte>",
      "quantite_totale": "<quantité totale suivie>",
      "produits_expirant_30j": "<compte>"
    },
    "series": [{ "date": "<YYYY-MM-DD>", "ca_ttc": "<montant net>", "nombre_ventes": "<compte>" }],
    "top_products": [{ "id": "<id réel>", "nom": "<nom réel>", "quantite": "<quantité>", "ca_ttc": "<TTC des lignes avant remboursement>" }],
    "produits_critiques": [],
    "alertes": { "ouvertes": "<compte>", "critiques": "<compte>", "elevees": "<compte>" },
    "modules": { "ventes": {}, "stock": {}, "alertes": {} }
  }
}
```

Les nombres entre chevrons décrivent les champs retournés par les requêtes; ils ne sont pas des données de démonstration. Les champs dépendant du rôle sont omis lorsqu’ils ne sont pas accessibles.
Les listes renvoient `{ success, data, pagination: { page, limit } }`. Les créations renvoient `201`; les validations `400`; les accès non autorisés `403` sans distinguer un objet inexistant d’un objet étranger; doublons `409`; violations d’invariants `422`.

## Isolation en base

La migration `migrations/20261202_multitenant_core.sql` crée le schéma métier manquant de façon additive, avec garde d’arrêt si des tables existantes ne possèdent pas `commerce_id`. Elle ajoute clés étrangères composites, RLS forcée, policies par opération, vues `security_invoker`, fonction d’identité dérivée du claim JWT posé par le middleware et RPC transactionnelles de stock/vente.

Le rôle `monradar_api` est `NOSUPERUSER NOBYPASSRLS`. Les opérations critiques de vente et stock n’accordent pas d’écriture directe sur leurs tables; elles passent par les fonctions PostgreSQL. Les mouvements de stock sont immuables pour l’API.

## Configuration et mise en service

1. **Révoquer maintenant le mot de passe DB divulgué dans la conversation**, en générer un nouveau dans Supabase et vérifier les connexions récentes. Ne pas le copier ici ni dans Git.
2. Provisionner le mot de passe du rôle `monradar_api` par un mécanisme de secrets d’exploitation. Ne pas connecter l’application au rôle Supabase `postgres`, au rôle service ou à tout rôle `BYPASSRLS`.
3. Copier `.env.example` vers une configuration locale ignorée par Git et fournir `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` et l’allowlist `CORS_ORIGINS` via un gestionnaire de secrets en production.
4. Appliquer la migration d’abord en local/staging avec le CLI Supabase après sauvegarde. Examiner les tables existantes et prévoir une migration de compatibilité si le précontrôle échoue; ne pas relancer contre la production avant revue.
5. Activer `ENABLE_DEMO_API=true` uniquement si la démo est requise; elle est désactivée par défaut dans tous les environnements.
6. Configurer `TRUST_PROXY=true` uniquement derrière le proxy d’exploitation connu afin que le rate limiter utilise correctement l’IP client.
7. Configurer les URLs de redirection et confirmations email/téléphone dans Supabase Auth. La suppression de compte, invitations/membres, transfert de propriété et changement de téléphone restent à implémenter.

## Diagnostic de configuration

- `Configuration Supabase manquante côté serveur` (`503`): renseigner `SUPABASE_URL` et `SUPABASE_ANON_KEY` côté serveur, redémarrer l’API, puis retenter. Ne pas ajouter de clé service role à Postman.
- `SELF_SIGNED_CERT_IN_CHAIN`: télécharger le certificat racine depuis Supabase Dashboard > Database Settings > SSL Configuration, l’enregistrer en PEM puis configurer `DATABASE_SSL_CA_PATH` vers ce fichier. La validation TLS reste activée; ne pas désactiver `rejectUnauthorized`.
- Les routes `/api/demo` et son nettoyage périodique ne démarrent que lorsque `ENABLE_DEMO_API=true`.

## Vérification

`npm test` inclut les tests JWT, HTTP de validation, middleware tenant et un test PGlite qui applique la migration dans une base isolée et vérifie l’isolation de deux commerces, refus d’insertion/modification/suppression, refus de modification des policies, vues, produit/client étranger et stock atomique.

`npm run check` valide la syntaxe JavaScript. Le test PGlite retire uniquement les instructions `CREATE EXTENSION` et index `pg_trgm` non fournis par son build embarqué; il ne remplace pas l’application de la migration sur une instance Supabase de staging.

## Fonctions encore absentes

Les invitations et permissions administrables, transfert/suppression de commerce, archivage/réactivation, remboursements/retours, commandes fournisseur, import/export et fichiers, analyses détaillées/prévisions, actions/recommandations, rapports/PDF/partage, WhatsApp/SMS/email client, assistant IA, clés d’intégration chiffrées, workers/cron, annulation de jobs, sauvegarde/restauration dédiée et suppression de compte ne sont pas encore implémentés. Le dépôt ne contient pas les fournisseurs externes ni contrats nécessaires pour les activer de façon réelle.


## Application de la migration des alertes

La migration `20261218_dashboard_radar_alerts.sql` dépend du schéma déjà posé par `20261202_multitenant_core.sql`. Applique-la d’abord en développement/préproduction, après sauvegarde, en ciblant explicitement le projet voulu. Ne l’exécute pas en production sans autorisation.

Dans Supabase, ouvrir le projet de développement ou de préproduction, puis **SQL Editor**; ouvrir `migrations/20261218_dashboard_radar_alerts.sql`, copier tout le contenu dans une nouvelle requête et l’exécuter. Vérifier ensuite la présence de `alertes_automatiques_ouvertes_unique_idx`, `produits_alerte_seuil_stock_insert`, `produits_alerte_seuil_stock_update` et `surveiller_seuil_stock_produit()`.

Depuis PowerShell, avec `psql` installé et `DATABASE_URL` déjà défini pour la base de développement voulue :

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f .\migrations\20261218_dashboard_radar_alerts.sql
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f .\migrations\20261222_financial_anomaly_alerts.sql
```

Cette commande cible exactement l’URL de `DATABASE_URL`; vérifie le projet et l’environnement avant l’exécution. La migration marque les doublons automatiques ouverts comme résolus, ajoute l’index anti-doublon et installe les triggers d’alerte immédiate du stock.


## Alertes d’anomalies financières

Les alertes financières opérationnelles sont recalculées lors d’une lecture du dashboard ou du centre d’alertes par un propriétaire, gérant ou comptable. Les signaux de santé financière sont persistés lors du calcul de Santé financière, de l’overview, du pilier Finance et de l’analyse des alertes. Ils sont dédupliqués par commerce, indicateur et durée de période, puis résolus quand le signal disparaît. Chaque signal stocke un lien vers le module concerné. Les alertes résolues/ignorées ne sont pas rouvertes tant que la condition n’a pas cessé puis réapparu.

Les indicateurs de santé financière qui ouvrent une alerte sont les mêmes seuils déjà exposés par `buildAnalysis`: bénéfice net négatif, part conservée sous 5 %, charges fixes au-dessus de 50 % du chiffre d’affaires, baisse des ventes supérieure à 10 %, ventes en attente au-dessus de 20 %, et retour des campagnes inférieur à 2 fois les dépenses. Les indicateurs insuffisants faute de données, l’absence de campagne active et les dépenses non catégorisées restent des constats ou recommandations et ne créent pas d’alerte de menace financière.

Les performances positives sont enregistrées séparément sous `performance_positive`, avec un niveau `information`, et affichées dans leur propre section du centre d’alertes. Les seuils sont volontairement stricts: hausse du CA d’au moins 20 % face à une période précédente de même durée, bénéfice net positif avec marge nette d’au moins 50 %, ou ROAS d’au moins 3 avec dépenses de campagne strictement positives. Chaque performance est dédupliquée par indicateur et durée de période, résolue si le seuil n’est plus atteint, et mène au module source.

La marge nette est calculée comme `(CA - coût des produits vendus - charges fixes proratisées - dépenses variables) / CA`. Si le CA est nul ou si un coût requis manque, aucun pourcentage ni alerte de seuil n’est inventé. Une marge nette sous 50 % du CA crée un signal de risque; une marge d’au moins 50 % avec bénéfice positif crée une performance positive distincte.

- `depense_atypique`: dépense de statut `normal` dans les 30 derniers jours, aujourd’hui inclus, supérieure à la médiane des dépenses normales antérieures du commerce plus trois écarts-types robustes (`1,4826 × MAD`). La référence est glissante sur les 120 jours précédant chaque dépense; les dépenses du même jour sont comparées dans l’ordre de leur identifiant. Il faut au moins une dépense antérieure. Lorsque le MAD est nul, la règle utilise trois fois la médiane comme garde-fou. L’alerte porte le montant et la médiane, mais l’impact de marge utilise l’écart par rapport à cette médiane; ce n’est pas une perte comptable confirmée. La synchronisation est lancée après création ou modification d’une dépense.
- `vente_marge_negative`: vente confirmée ou payée des 30 derniers jours complets dont la somme des `lignes_vente.marge_ligne` est négative. L’impact est l’opposé de cette somme. La marge est calculée avant remboursement et avant charges.
- `campagne_roas_sous_1`: dans les performances saisies des 30 derniers jours complets, dépenses de campagne strictement positives et CA attribué inférieur aux dépenses. Le ROAS est `CA attribué / dépenses`; l’écart des deux est un indicateur à vérifier, car il dépend de l’exhaustivité de l’attribution enregistrée.

Les alertes sont synchronisées à la consultation; une tâche planifiée n’est pas requise pour qu’elles apparaissent dans ces interfaces, mais aucun envoi externe (courriel/SMS) n’est déclenché par ces règles.

Après installation de `20261218_dashboard_radar_alerts.sql`, appliquer aussi `20261222_financial_anomaly_alerts.sql` pour étendre l’index unique de déduplication. Exécuter chaque fichier en développement/préproduction d’abord, dans l’ordre, puis redémarrer le backend.
