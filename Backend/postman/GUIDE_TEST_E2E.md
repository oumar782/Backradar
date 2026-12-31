# Parcours Postman Mon Radar avec données d’exemple

Ce guide teste seulement les routes réellement implémentées. Les exemples ci-dessous sont synthétiques. Ne colle pas de mot de passe, clé Supabase ou URL de connexion DB dans un export Postman.

## État préalable

Le test de bout en bout métier exige :

- Le serveur local lancé depuis `Backend/` avec `npm start` et `http://localhost:5000` disponible.
- `SUPABASE_URL` et `SUPABASE_ANON_KEY` définis dans `.env.local`.
- La CA racine téléchargée depuis Supabase Database Settings > SSL Configuration, et `DATABASE_SSL_CA_PATH` renseigné. La vérification TLS doit rester active.
- La migration appliquée en staging/local, ainsi que `DATABASE_URL` connecté au rôle non-bypass `monradar_api`.

Si la CA ou le rôle DB n’est pas prêt, les appels Supabase Auth peuvent fonctionner mais `GET /profile`, les commerces et les routes métier ne constituent pas encore un test complet. Le health check interroge la DB; un statut unhealthy indique d’abord un problème DB/TLS, pas nécessairement Auth.

## Import et variables

Importer `MonRadar.postman_collection.json` et `MonRadar.local.postman_environment.json`, puis choisir l’environnement **Mon Radar Local**. Renseigner localement :

- `baseUrl`: `http://localhost:5000`
- `email`: une adresse réelle à laquelle tu peux accéder pour confirmer Supabase Auth
- `password`: un mot de passe de test conforme aux exigences Auth
- `newPassword`: facultatif, uniquement pour tester le changement de mot de passe
- `tokenHash`: uniquement lorsqu’une vérification email/OTP est nécessaire
- `period` et `paymentDate`: dates valides; utilise une période de paiement jamais utilisée pour cette charge

Les variables `accessToken`, `refreshToken`, `commerceId`, `productId`, `clientId`, `supplierId`, `saleId`, etc. sont des variables de collection et sont remplies par les scripts Postman à la suite des créations.

## 1. Créer le compte et ouvrir une session

### Signup

`POST /api/v1/auth/signup`

```json
{
  "email": "ton-adresse-accessible@example.com",
  "password": "MotDePasseDeTest-Solide-2026",
  "prenom": "Test",
  "nom": "Postman"
}
```

Résultat attendu : `201` avec `success: true` et un utilisateur. Selon le réglage de confirmation email, `session` peut être `null`. Si un email de confirmation est activé, récupère son token selon le template configuré dans Supabase, mets-le dans `tokenHash`, puis lance `POST /api/v1/auth/verify` avec `{"token_hash":"{{tokenHash}}","type":"signup"}`. Sinon, lance directement la connexion.

### Login et profil

`POST /api/v1/auth/login` avec :

```json
{
  "email": "ton-adresse-accessible@example.com",
  "password": "MotDePasseDeTest-Solide-2026"
}
```

Résultat attendu : `200`, une `session.access_token` et un `session.refresh_token`. Le script enregistre les deux. Lance ensuite `GET /api/v1/auth/profile`; attendu `200` et le profil utilisateur local.

## 2. Créer le commerce

`POST /api/v1/commerces`

```json
{
  "nom": "Commerce Postman",
  "slug": "commerce-postman-unique",
  "secteur": "Commerce",
  "type_commerce": "detail",
  "ville": "Casablanca",
  "pays": "Maroc",
  "devise": "MAD",
  "fuseau_horaire": "Africa/Casablanca"
}
```

Attendu : `201`, rôle `proprietaire`. Le script sauvegarde `commerceId`. `slug` doit être unique; si tu rejoues le test, change-le. Vérifie ensuite `GET /api/v1/commerces` et `GET /api/v1/commerces/{{commerceId}}`.

## 3. Fournisseur et produit

Crée un fournisseur avec `POST /api/v1/commerces/{{commerceId}}/fournisseurs` :

```json
{
  "nom": "Fournisseur Test",
  "email": "fournisseur@example.test",
  "delai_livraison_jours": 3
}
```

Attendu : `201`; `supplierId` est mémorisé.

Crée ensuite un produit avec `POST /api/v1/commerces/{{commerceId}}/produits` :

```json
{
  "nom": "Café test 250g",
  "reference_produit": "CAFE-POSTMAN-UNIQUE",
  "categorie": "Épicerie",
  "fournisseur_id": "{{supplierId}}",
  "seuil_alerte": 2,
  "prix_vente": 50,
  "prix_achat": 20,
  "taux_tva": 20,
  "type_produit": "produit",
  "suit_stock": true
}
```

Attendu : `201`; `productId` est mémorisé. La création ne change pas la quantité de stock. Pour rejouer, utilise une nouvelle `reference_produit`.

Teste `GET /produits?page=1&limit=50&search=Café`, `GET /produits/{{productId}}`, puis `PATCH /produits/{{productId}}` avec `{"seuil_alerte":4,"emplacement":"A1"}`.

## 4. Stock

Ajoute 10 unités via `POST /mouvements-stock` :

```json
{
  "produit_id": "{{productId}}",
  "type_mouvement": "entree",
  "quantite": 10,
  "motif": "Réception de test Postman"
}
```

Attendu : `201` avec un identifiant de mouvement. Une sortie doit avoir une quantité négative : `type_mouvement: sortie`, `quantite: -1`. `GET /mouvements-stock?page=1&limit=50` vérifie l’historique.

## 5. Client et ventes

Crée un client avec `POST /clients` :

```json
{
  "prenom": "Client",
  "nom": "Postman",
  "email": "client-test@example.test",
  "consentement_whatsapp": false,
  "consentement_sms": false,
  "consentement_email": false
}
```

Attendu : `201`; `clientId` est mémorisé. Vérifie ensuite `GET /clients/{{clientId}}`, `PATCH /clients/{{clientId}}` avec un téléphone de test, puis `GET /clients?page=1&limit=50&search=Postman`.

Crée une vente en attente avec `POST /ventes` :

```json
{
  "client_id": "{{clientId}}",
  "reference_vente": "ATT-POSTMAN-UNIQUE",
  "canal": "boutique",
  "statut": "en_attente",
  "remise": 0,
  "frais_livraison": 0,
  "lignes": [
    { "produit_id": "{{productId}}", "quantite": 1, "remise_ligne": 0 }
  ]
}
```

Le serveur calcule prix/TVA/coût depuis le produit. Pour le produit ci-dessus, le montant de ligne TTC attendu est `60.00 MAD`; une vente en attente ne doit pas déduire le stock. `saleId` est mémorisé et peut être annulé via `/ventes/{{saleId}}/annuler` (propriétaire/gérant uniquement).

Pour tester une vente payée, utilise une autre référence, `statut: payee` et un produit qui a du stock. Attendu : `201`, montant calculé côté serveur et quantité réduite d’une unité. N’essaie pas d’annuler cette vente : le remboursement n’est pas encore implémenté.

## 6. Dépenses, charges et paiement

Créer une dépense avec `POST /depenses` :

```json
{
  "reference_depense": "DEP-POSTMAN-UNIQUE",
  "libelle": "Frais de test",
  "categorie": "autre",
  "montant": 25,
  "type": "variable",
  "date_depense": "{{paymentDate}}",
  "statut": "normal"
}
```

Attendu `201`; `expenseId` est mémorisé. Teste `GET /depenses/{{expenseId}}`, `PATCH /depenses/{{expenseId}}` avec `{"commentaire":"Vérifiée"}`, et la liste.

Créer une charge via `POST /charges` :

```json
{
  "reference_charge": "CH-POSTMAN-UNIQUE",
  "libelle": "Abonnement de test",
  "categorie": "abonnement",
  "montant": 100,
  "type": "fixe",
  "frequence": "mensuel",
  "date_debut": "{{period}}",
  "prochaine_echeance": "{{period}}",
  "statut": "active"
}
```

Attendu `201`; `chargeId` est mémorisé. Teste GET/PATCH par ID avant paiement si nécessaire.

Paiement via `POST /charges/{{chargeId}}/paiements` :

```json
{
  "periode": "{{period}}",
  "date_paiement": "{{paymentDate}}"
}
```

Attendu `201` : une dépense et un paiement créés ensemble, puis l’échéance avancée. La contrainte `UNIQUE(charge_id, periode)` empêche de payer deux fois la même période; utilise une nouvelle période pour un second essai.

## 7. Campagne, objectif, alertes et dashboard

Campagne, `POST /campagnes` :

```json
{
  "nom": "Campagne de test",
  "canal": "facebook",
  "budget": 100,
  "date_debut": "{{period}}",
  "date_fin": "{{paymentDate}}",
  "objectif": "Notoriété",
  "statut": "brouillon"
}
```

Attendu `201`; teste ensuite `GET /campagnes/{{campaignId}}` et `PATCH` avec `{"budget":120}`.

Objectif, `POST /objectifs` :

```json
{
  "titre": "CA de test",
  "type_objectif": "chiffre_affaires",
  "valeur_cible": 10000,
  "date_debut": "{{period}}",
  "date_fin": "{{paymentDate}}",
  "statut": "en_cours"
}
```

Attendu `201`; teste GET/PATCH par `goalId`.

`GET /alertes?page=1&limit=50` renvoie les alertes existantes. Si la liste est vide, le PATCH n’est pas testable sans alerte créée par les traitements métier. Si elle contient une alerte, la collection mémorise `alertId`; `PATCH /alertes/{{alertId}}` avec `{"statut":"vue"}` doit renvoyer `200`.

`GET /dashboard` renvoie ventes du jour et stock; la valeur financière de stock/dépenses dépend du rôle. Vérifie aussi `GET /ventes` pour la vente créée.

## Codes attendus et diagnostic

- `200`: lecture ou mise à jour réussie.
- `201`: création réussie.
- `400`: body ou paramètres invalides.
- `401`: token absent/invalide.
- `403`: commerce non accessible, rôle insuffisant, ou objet d’un autre commerce.
- `409`: doublon ou conflit d’état.
- `422`: invariant métier (stock insuffisant, produit service, charge inactive).
- `503 Configuration Supabase manquante`: variables serveur Auth absentes.
- `SELF_SIGNED_CERT_IN_CHAIN`: configurer `DATABASE_SSL_CA_PATH` avec le certificat racine PEM Supabase; ne pas désactiver la validation TLS.

La collection ne teste pas les invitations, remboursements/retours, imports/exports, rapports, WhatsApp, assistant IA ni jobs, car ces routes ne sont pas encore implémentées. Toute création utilise Supabase/base réelle si tu pointes sur ton projet; préfère un staging avec données de test.
