-- Déduplication des anomalies financières automatiques par commerce et entité.
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY commerce_id,type_alerte,
             COALESCE(donnees_contexte->>'produit_id',donnees_contexte->>'charge_id',donnees_contexte->>'campagne_id',donnees_contexte->>'depense_id',donnees_contexte->>'vente_id')
           ORDER BY date_detection,id
         ) AS rn
  FROM public.alertes
  WHERE type_alerte IN ('stock_bas','expiration_produit','echeance_charge','fin_campagne','depense_atypique','vente_marge_negative','campagne_roas_sous_1')
    AND statut IN ('nouvelle','vue','en_cours')
    AND COALESCE(donnees_contexte->>'produit_id',donnees_contexte->>'charge_id',donnees_contexte->>'campagne_id',donnees_contexte->>'depense_id',donnees_contexte->>'vente_id') IS NOT NULL
)
UPDATE public.alertes 
SET statut='resolue',date_resolution=COALESCE(date_resolution,now()),updated_at=now()
FROM ranked r WHERE r.id=a.id AND r.rn>1;

DROP INDEX IF EXISTS public.alertes_automatiques_ouvertes_unique_idx;
CREATE UNIQUE INDEX alertes_automatiques_ouvertes_unique_idx
ON public.alertes (
  commerce_id,
  type_alerte,
  (COALESCE(donnees_contexte->>'produit_id',donnees_contexte->>'charge_id',donnees_contexte->>'campagne_id',donnees_contexte->>'depense_id',donnees_contexte->>'vente_id'))
)
WHERE type_alerte IN ('stock_bas','expiration_produit','echeance_charge','fin_campagne','depense_atypique','vente_marge_negative','campagne_roas_sous_1')
 AND statut IN ('nouvelle','vue','en_cours');

