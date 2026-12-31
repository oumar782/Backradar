-- Alertes opérationnelles dédupliquées et seuil de stock réactif.
WITH ranked AS (
  SELECT id,row_number() OVER (
    PARTITION BY commerce_id,type_alerte,COALESCE(donnees_contexte->>'produit_id',donnees_contexte->>'charge_id',donnees_contexte->>'campagne_id')
    ORDER BY date_detection,id
  ) AS rn
  FROM public.alertes
  WHERE type_alerte IN ('stock_bas','expiration_produit','echeance_charge','fin_campagne')
    AND statut IN ('nouvelle','vue','en_cours')
    AND COALESCE(donnees_contexte->>'produit_id',donnees_contexte->>'charge_id',donnees_contexte->>'campagne_id') IS NOT NULL
)
UPDATE public.alertes a
SET statut='resolue',date_resolution=now(),updated_at=now()
FROM ranked r WHERE r.id=a.id AND r.rn>1;

CREATE UNIQUE INDEX IF NOT EXISTS alertes_automatiques_ouvertes_unique_idx
ON public.alertes (
  commerce_id,
  type_alerte,
  (COALESCE(donnees_contexte->>'produit_id',donnees_contexte->>'charge_id',donnees_contexte->>'campagne_id'))
)
WHERE type_alerte IN ('stock_bas','expiration_produit','echeance_charge','fin_campagne')
  AND statut IN ('nouvelle','vue','en_cours');

CREATE OR REPLACE FUNCTION public.surveiller_seuil_stock_produit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_niveau public.niveau_alerte;
BEGIN
  IF NEW.statut::text='actif' AND NEW.suit_stock AND NEW.quantite_stock<=NEW.seuil_alerte THEN
    v_niveau:=CASE WHEN NEW.quantite_stock=0 THEN 'critique'::public.niveau_alerte ELSE 'eleve'::public.niveau_alerte END;
    UPDATE public.alertes
    SET niveau=v_niveau,
        titre=CASE WHEN NEW.quantite_stock=0 THEN 'Rupture de stock : '||NEW.nom ELSE 'Seuil de stock atteint : '||NEW.nom END,
        description='Stock actuel : '||NEW.quantite_stock||' · seuil configuré : '||NEW.seuil_alerte,
        donnees_contexte=jsonb_build_object('produit_id',NEW.id,'quantite_stock',NEW.quantite_stock,'seuil_alerte',NEW.seuil_alerte),
        recommandation='Vérifier les ventes récentes et planifier un réapprovisionnement.',updated_at=now()
    WHERE commerce_id=NEW.commerce_id AND type_alerte='stock_bas'
      AND donnees_contexte->>'produit_id'=NEW.id::text AND statut IN ('nouvelle','vue','en_cours');
    IF NOT FOUND AND NOT EXISTS (
      SELECT 1 FROM public.alertes a
      WHERE a.commerce_id=NEW.commerce_id AND a.type_alerte='stock_bas'
        AND a.donnees_contexte->>'produit_id'=NEW.id::text
        AND a.statut::text IN ('resolue','ignoree')
        AND COALESCE(a.donnees_contexte->>'condition_active','true')<>'false'
    ) THEN
      INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,recommandation)
      VALUES(NEW.commerce_id,'stock_bas',v_niveau,
        CASE WHEN NEW.quantite_stock=0 THEN 'Rupture de stock : '||NEW.nom ELSE 'Seuil de stock atteint : '||NEW.nom END,
        'Stock actuel : '||NEW.quantite_stock||' · seuil configuré : '||NEW.seuil_alerte,
        jsonb_build_object('produit_id',NEW.id,'quantite_stock',NEW.quantite_stock,'seuil_alerte',NEW.seuil_alerte),
        'Vérifier les ventes récentes et planifier un réapprovisionnement.')
      ON CONFLICT DO NOTHING;
    END IF;
  ELSE
    UPDATE public.alertes a
    SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,
        date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,
        donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
    WHERE a.commerce_id=NEW.commerce_id AND a.type_alerte='stock_bas'
      AND a.donnees_contexte->>'produit_id'=NEW.id::text
      AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS produits_alerte_seuil_stock_insert ON public.produits;
CREATE TRIGGER produits_alerte_seuil_stock_insert
AFTER INSERT ON public.produits
FOR EACH ROW EXECUTE FUNCTION public.surveiller_seuil_stock_produit();

DROP TRIGGER IF EXISTS produits_alerte_seuil_stock_update ON public.produits;
CREATE TRIGGER produits_alerte_seuil_stock_update
AFTER UPDATE OF quantite_stock,seuil_alerte,suit_stock,statut,nom ON public.produits
FOR EACH ROW EXECUTE FUNCTION public.surveiller_seuil_stock_produit();
