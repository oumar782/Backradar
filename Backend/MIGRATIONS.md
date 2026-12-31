# Migrations Analytics

## `migrations/20261219_analytics_snapshots.sql`

Ajoute `analytics_snapshots` avec score général et six scores de pilier, alertes et KPI JSON, clé unique par commerce et date, index chronologique et politiques RLS. Le serveur utilise le rôle existant `monradar_api` et la fonction d’appartenance `est_membre_commerce`.

Aucune colonne métier n’est ajoutée : les données de ventes, stock, dépenses, charges, campagnes, clients et produits suffisent aux indicateurs effectivement exposés. Les événements de réception/commandes fournisseurs, CAC/LTV, et encaissements datés sont absents; l’API les signale au lieu d’en fabriquer.

Appliquer après la migration `20261202_multitenant_core.sql`. Aucun seed de démonstration n’est exécuté sur les données d’un commerce.

## `migrations/20261219_analytics_snapshot_runtime_grants.sql`

Accorde les droits SELECT/INSERT/UPDATE et l’usage de la séquence au rôle runtime réellement configuré (`app_user` ou `monradar_api`). À appliquer avec le rôle propriétaire/admin de la base; le rôle HTTP `app_user` ne peut pas s’accorder ces privilèges lui-même.
