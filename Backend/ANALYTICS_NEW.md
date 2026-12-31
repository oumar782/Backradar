# Analytics ajouté à Mon Radar

- Route Express `routes/analytics.js`, montée sous `/api/v1/commerces` et protégée par `requireAuth` + `withTenant`; accessible à tous les membres actifs du commerce, quel que soit leur rôle.
- Calcul backend par période pour ventes payées, panier moyen, croissance, clients récurrents/concentration, COGS, résultat estimé, stock, campagnes, charges/dépenses et alertes/récommandations de base.
- Score pondéré sur six piliers, maximum 100; le score global reste indisponible quand un pilier n’a pas de sources suffisantes, et la réponse indique sa couverture ainsi que les données manquantes.
- Snapshots journaliers avec isolation RLS. Le premier accès au résumé du jour les enregistre; POST de recalcul permet de forcer une mise à jour.
- API: `GET /:commerceId/analytics/overview`, `/history`, `/finance`, `/ventes`, `/stocks`, `/marketing`, `/fournisseurs`, `/charges`, `/croisements`, `/predictions`, `/alerts`, `/recommendations`; `POST /:commerceId/analytics/recalculate`.
- Frontend: lien « Santé du commerce » dans la navigation desktop/mobile, widget du tableau de bord d’accueil, vue générale (jauge, radar, alertes, recommandations, prévisions, historique) et vues par pilier.

Le coût d’acquisition, la valeur vie client et les performances fournisseurs ne sont pas estimés sans données de coût d’acquisition, d’achat et de livraison dans le schéma de production.
