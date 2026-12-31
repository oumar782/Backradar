# Radar — santé du commerce

## Déjà présent et réutilisé

- Dashboard métier, graphique de CA, top produits, signaux de stock et échéances.
- Centre d’alertes, protections tenant/RLS, gestion des rôles.
- Schéma PostgreSQL réel avec produits, ventes, lignes de vente, clients, fournisseurs, dépenses, charges, campagnes, performances marketing, objectifs et alertes.
- Les tables `scores_commerce` existaient déjà mais avec une définition de piliers différente; elles ne sont pas réutilisées comme si elles représentaient le nouveau score.

## Ajouts

- API analytics tenant-scopée et migration RLS pour l’historique journalier.
- Accès analytics contrôlé par appartenance active au commerce, sans filtre de rôle; un privilège DB manquant sur les snapshots laisse les KPI disponibles et présente un état vide explicite pour l’historique.
- Page « Santé du commerce », détails par pilier, radar, alertes, recommandations de base, estimations sur 30 jours et historique.
- Widget compact ajouté au dashboard existant et entrées desktop/mobile dans la navigation.

## Mesures qui restent indisponibles

Le schéma n’enregistre pas les livraisons fournisseurs, les achats par fournisseur, les coûts marketing attribués par client ni la date des paiements de vente. Ponctualité, dépendance fournisseur, CAC, LTV, taux de conversion par cible et délais d’encaissement ne peuvent donc pas être calculés. L’API renvoie `missing_data`, laisse le pilier fournisseur non noté et ne présente pas de score global définitif tant que la couverture requise est incomplète.

## Déploiement et vérification

1. Appliquer `migrations/20261219_analytics_snapshots.sql` sur l’environnement de base de données après validation du rôle `monradar_api`.
2. Appliquer `migrations/20261219_analytics_snapshot_runtime_grants.sql` avec un rôle propriétaire/admin pour accorder les droits au rôle runtime `app_user` (ou `monradar_api`).
3. Déployer/redémarrer la nouvelle route Express.
4. Ouvrir `/app/:commerceId/sante` en session et consulter les réponses via les endpoints listés dans `ANALYTICS_NEW.md`.

L’accès à un vrai environnement Supabase n’est pas effectué par cette livraison; aucune donnée réelle n’a été créée ou modifiée en dehors des snapshots créés lors d’une consultation analytics.
