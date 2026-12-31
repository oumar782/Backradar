BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gin;

DO $$ BEGIN CREATE TYPE public.role_utilisateur AS ENUM ('proprietaire','gerant','responsable_commercial','comptable'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.statut_membre AS ENUM ('actif','en_attente','suspendu','retire'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.statut_produit AS ENUM ('actif','archive'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.type_mouvement_stock AS ENUM ('entree','sortie','ajustement','vente','retour'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.statut_vente AS ENUM ('en_attente','confirmee','payee','annulee','remboursee','partiellement_remboursee'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.canal_vente AS ENUM ('boutique','site_web','marketplace','telephone','autre'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.type_depense AS ENUM ('fixe','variable'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.statut_depense AS ENUM ('en_attente','normal','annulee'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.frequence_charge AS ENUM ('hebdomadaire','mensuel','trimestriel','annuel'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.statut_charge AS ENUM ('active','suspendue','terminee'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.niveau_alerte AS ENUM ('information','faible','moyen','eleve','critique'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.statut_alerte AS ENUM ('nouvelle','vue','en_cours','resolue','ignoree'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.type_campagne AS ENUM ('facebook','instagram','tiktok','google','email','sms','autre'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.statut_campagne AS ENUM ('brouillon','active','terminee','archivee'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.segment_client AS ENUM ('nouveau','regulier','fidele','inactif','vip'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.statut_import AS ENUM ('en_cours','valide','termine','echec','annule'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Refuse une conversion silencieuse d'une table existante dont le tenant n'est pas démontré.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fournisseurs','produits','clients','ventes','lignes_vente','depenses','charges','paiements_charges','mouvements_stock','retours_stock','campagnes_marketing','performances_campagnes','alertes','recommandations','actions','taches','objectifs','scores_commerce','anomalies','previsions','imports','lignes_import','erreurs_import','rapports','preferences_notifications','messages_whatsapp','journal_audit'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name='commerce_id'
    ) THEN
      RAISE EXCEPTION 'Table public.% existe sans commerce_id; migration annulée, migration de compatibilité requise', t;
    END IF;
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS public.utilisateurs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
 email varchar(255) NOT NULL UNIQUE, prenom varchar(100) NOT NULL, nom varchar(100) NOT NULL,
 telephone varchar(30), role_global public.role_utilisateur NOT NULL DEFAULT 'proprietaire', actif boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id)
);
CREATE TABLE IF NOT EXISTS public.commerces (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, proprietaire_id bigint NOT NULL REFERENCES public.utilisateurs(id),
 nom varchar(255) NOT NULL, slug varchar(255) NOT NULL UNIQUE, secteur varchar(100), type_commerce varchar(50), adresse text,
 ville varchar(100), pays varchar(100) DEFAULT 'Maroc', date_creation date, nombre_employes integer NOT NULL DEFAULT 0 CHECK(nombre_employes>=0),
 horaires_ouverture text, devise varchar(3) NOT NULL DEFAULT 'MAD', fuseau_horaire varchar(64) NOT NULL DEFAULT 'Africa/Casablanca',
 objectif_principal varchar(100), actif boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id)
);
CREATE TABLE IF NOT EXISTS public.membres_commerce (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), utilisateur_id bigint NOT NULL REFERENCES public.utilisateurs(id),
 role public.role_utilisateur NOT NULL DEFAULT 'gerant', statut public.statut_membre NOT NULL DEFAULT 'actif', invite_par bigint REFERENCES public.utilisateurs(id),
 date_invitation timestamptz, date_acceptation timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(commerce_id,utilisateur_id), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.permissions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), utilisateur_id bigint NOT NULL REFERENCES public.utilisateurs(id),
 permission varchar(100) NOT NULL, autorise boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,utilisateur_id,permission)
);
CREATE TABLE IF NOT EXISTS public.invitations_utilisateurs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), email varchar(255) NOT NULL,
 role public.role_utilisateur NOT NULL, token_hash text NOT NULL UNIQUE, invite_par bigint NOT NULL REFERENCES public.utilisateurs(id),
 expire_at timestamptz NOT NULL, acceptee_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,email)
);

CREATE TABLE IF NOT EXISTS public.fournisseurs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), nom varchar(255) NOT NULL,
 personne_contact varchar(255), telephone varchar(30), email varchar(255), adresse text, delai_livraison_jours integer CHECK(delai_livraison_jours>=0),
 actif boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.produits (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), fournisseur_id bigint,
 nom varchar(255) NOT NULL, reference_produit varchar(100) NOT NULL, code_barres varchar(100), categorie varchar(100),
 quantite_stock integer NOT NULL DEFAULT 0 CHECK(quantite_stock>=0), seuil_alerte integer NOT NULL DEFAULT 10 CHECK(seuil_alerte>=0),
 stock_securite integer NOT NULL DEFAULT 0 CHECK(stock_securite>=0), prix_vente numeric(14,2) NOT NULL DEFAULT 0 CHECK(prix_vente>=0),
 prix_achat numeric(14,2) NOT NULL DEFAULT 0 CHECK(prix_achat>=0), taux_tva numeric(5,2) NOT NULL DEFAULT 20 CHECK(taux_tva BETWEEN 0 AND 100),
 type_produit varchar(30) NOT NULL DEFAULT 'produit', suit_stock boolean NOT NULL DEFAULT true,
 date_entree date NOT NULL DEFAULT current_date, date_expiration date, emplacement varchar(100), statut public.statut_produit NOT NULL DEFAULT 'actif',
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,reference_produit), UNIQUE(commerce_id,id),
 FOREIGN KEY(commerce_id,fournisseur_id) REFERENCES public.fournisseurs(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.clients (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), prenom varchar(100), nom varchar(100),
 email varchar(255), telephone varchar(30), adresse text, ville varchar(100), segment public.segment_client NOT NULL DEFAULT 'nouveau',
 consentement_whatsapp boolean NOT NULL DEFAULT false, consentement_sms boolean NOT NULL DEFAULT false, consentement_email boolean NOT NULL DEFAULT false,
 actif boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.segments_clients (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), nom varchar(100) NOT NULL,
 criteres jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,nom), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.ventes (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), client_id bigint,
 reference_vente varchar(50) NOT NULL, date_vente date NOT NULL DEFAULT current_date, heure_vente timestamptz NOT NULL DEFAULT now(),
 canal public.canal_vente NOT NULL DEFAULT 'boutique', statut public.statut_vente NOT NULL DEFAULT 'en_attente',
 montant_total_ht numeric(14,2) NOT NULL DEFAULT 0 CHECK(montant_total_ht>=0), montant_tva numeric(14,2) NOT NULL DEFAULT 0 CHECK(montant_tva>=0),
 montant_total_ttc numeric(14,2) NOT NULL DEFAULT 0 CHECK(montant_total_ttc>=0), montant_remise numeric(14,2) NOT NULL DEFAULT 0 CHECK(montant_remise>=0),
 frais_livraison numeric(14,2) NOT NULL DEFAULT 0 CHECK(frais_livraison>=0), montant_encaisse numeric(14,2) NOT NULL DEFAULT 0 CHECK(montant_encaisse>=0),
 montant_rembourse numeric(14,2) NOT NULL DEFAULT 0 CHECK(montant_rembourse>=0), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(commerce_id,reference_vente), UNIQUE(commerce_id,id), FOREIGN KEY(commerce_id,client_id) REFERENCES public.clients(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.lignes_vente (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, vente_id bigint NOT NULL, produit_id bigint NOT NULL, commerce_id bigint NOT NULL REFERENCES public.commerces(id),
 quantite integer NOT NULL CHECK(quantite>0), prix_unitaire_vente numeric(14,2) NOT NULL CHECK(prix_unitaire_vente>=0),
 prix_unitaire_achat numeric(14,2) NOT NULL DEFAULT 0 CHECK(prix_unitaire_achat>=0), taux_tva numeric(5,2) NOT NULL DEFAULT 20,
 remise_ligne numeric(14,2) NOT NULL DEFAULT 0 CHECK(remise_ligne>=0), montant_total_ligne numeric(14,2) NOT NULL CHECK(montant_total_ligne>=0),
 marge_ligne numeric(14,2) NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(vente_id,produit_id), UNIQUE(commerce_id,id),
 FOREIGN KEY(commerce_id,vente_id) REFERENCES public.ventes(commerce_id,id), FOREIGN KEY(commerce_id,produit_id) REFERENCES public.produits(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.depenses (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), reference_depense varchar(50) NOT NULL,
 libelle varchar(255) NOT NULL, categorie varchar(100), montant numeric(14,2) NOT NULL CHECK(montant>0), type public.type_depense NOT NULL DEFAULT 'variable',
 date_depense date NOT NULL DEFAULT current_date, statut public.statut_depense NOT NULL DEFAULT 'normal', fournisseur_id bigint,
 fichier_justificatif text, commentaire text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,reference_depense), UNIQUE(commerce_id,id),
 FOREIGN KEY(commerce_id,fournisseur_id) REFERENCES public.fournisseurs(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.charges (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), reference_charge varchar(50) NOT NULL,
 libelle varchar(255) NOT NULL, categorie varchar(100), montant numeric(14,2) NOT NULL CHECK(montant>0), type public.type_depense NOT NULL DEFAULT 'fixe',
 frequence public.frequence_charge NOT NULL DEFAULT 'mensuel', date_debut date NOT NULL DEFAULT current_date, prochaine_echeance date,
 statut public.statut_charge NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(commerce_id,reference_charge), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.paiements_charges (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), charge_id bigint NOT NULL, depense_id bigint,
 periode date NOT NULL, montant numeric(14,2) NOT NULL CHECK(montant>0), date_paiement date, statut public.statut_depense NOT NULL DEFAULT 'en_attente',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(charge_id,periode), UNIQUE(commerce_id,id),
 FOREIGN KEY(commerce_id,charge_id) REFERENCES public.charges(commerce_id,id), FOREIGN KEY(commerce_id,depense_id) REFERENCES public.depenses(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.mouvements_stock (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), produit_id bigint NOT NULL, vente_id bigint,
 utilisateur_id bigint REFERENCES public.utilisateurs(id), type_mouvement public.type_mouvement_stock NOT NULL, quantite integer NOT NULL CHECK(quantite<>0),
 quantite_avant integer NOT NULL CHECK(quantite_avant>=0), quantite_apres integer NOT NULL CHECK(quantite_apres>=0), motif text,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id), FOREIGN KEY(commerce_id,produit_id) REFERENCES public.produits(commerce_id,id),
 FOREIGN KEY(commerce_id,vente_id) REFERENCES public.ventes(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.retours_stock (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), vente_id bigint NOT NULL, produit_id bigint NOT NULL,
 quantite_retournee integer NOT NULL CHECK(quantite_retournee>0), retour_physique boolean NOT NULL DEFAULT false, remis_en_stock boolean NOT NULL DEFAULT false,
 motif text, montant_rembourse numeric(14,2) NOT NULL DEFAULT 0 CHECK(montant_rembourse>=0), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id),
 FOREIGN KEY(commerce_id,vente_id) REFERENCES public.ventes(commerce_id,id), FOREIGN KEY(commerce_id,produit_id) REFERENCES public.produits(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.campagnes_marketing (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), nom varchar(255) NOT NULL,
 canal public.type_campagne NOT NULL DEFAULT 'facebook', budget numeric(14,2) NOT NULL DEFAULT 0 CHECK(budget>=0), date_debut date, date_fin date,
 objectif varchar(100), produits_cibles text[], segments_cibles text[], statut public.statut_campagne NOT NULL DEFAULT 'brouillon',
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id), CHECK(date_fin IS NULL OR date_debut IS NULL OR date_fin>=date_debut)
);
CREATE TABLE IF NOT EXISTS public.performances_campagnes (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), campagne_id bigint NOT NULL,
 date_performance date NOT NULL, impressions bigint NOT NULL DEFAULT 0, clics bigint NOT NULL DEFAULT 0, leads bigint NOT NULL DEFAULT 0,
 conversions bigint NOT NULL DEFAULT 0, depense numeric(14,2) NOT NULL DEFAULT 0, chiffre_affaires_attribue numeric(14,2) NOT NULL DEFAULT 0,
 marge_attribuee numeric(14,2) NOT NULL DEFAULT 0, nouveaux_clients integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(campagne_id,date_performance), FOREIGN KEY(commerce_id,campagne_id) REFERENCES public.campagnes_marketing(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.alertes (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), type_alerte varchar(100) NOT NULL,
 niveau public.niveau_alerte NOT NULL DEFAULT 'information', titre varchar(255) NOT NULL, description text, donnees_contexte jsonb NOT NULL DEFAULT '{}',
 impact_chiffre_affaires numeric(14,2), impact_marge numeric(14,2), niveau_confiance varchar(20), recommandation text, action_recommandee varchar(255),
 url_action text, statut public.statut_alerte NOT NULL DEFAULT 'nouvelle', date_detection timestamptz NOT NULL DEFAULT now(), date_resolution timestamptz,
 resolu_par bigint REFERENCES public.utilisateurs(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.recommandations (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), domaine varchar(50) NOT NULL,
 titre varchar(255) NOT NULL, constat text, cause_probable text, donnees_utilisees jsonb NOT NULL DEFAULT '{}', impact_chiffre_affaires numeric(14,2),
 impact_marge numeric(14,2), niveau_confiance varchar(20), priorite integer NOT NULL DEFAULT 50 CHECK(priorite BETWEEN 0 AND 100),
 action_recommandee text, statut varchar(30) NOT NULL DEFAULT 'proposee', date_expiration timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.actions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), recommandation_id bigint, alerte_id bigint,
 titre varchar(255) NOT NULL, description text, type_action varchar(50), priorite integer NOT NULL DEFAULT 50 CHECK(priorite BETWEEN 0 AND 100),
 impact_chiffre_affaires numeric(14,2), impact_marge numeric(14,2), effort_estime varchar(20), date_echeance date, assigne_a bigint REFERENCES public.utilisateurs(id),
 statut varchar(30) NOT NULL DEFAULT 'a_faire', date_realisation timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(commerce_id,id), FOREIGN KEY(commerce_id,recommandation_id) REFERENCES public.recommandations(commerce_id,id), FOREIGN KEY(commerce_id,alerte_id) REFERENCES public.alertes(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.taches (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), type_tache varchar(80) NOT NULL,
 payload jsonb NOT NULL DEFAULT '{}', statut varchar(30) NOT NULL DEFAULT 'en_attente', idempotency_key varchar(200) NOT NULL,
 annulee_at timestamptz, commencee_at timestamptz, terminee_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,idempotency_key), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.objectifs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), titre varchar(255) NOT NULL,
 type_objectif varchar(50) NOT NULL, valeur_cible numeric(14,2) NOT NULL DEFAULT 0, valeur_actuelle numeric(14,2) NOT NULL DEFAULT 0,
 date_debut date NOT NULL, date_fin date NOT NULL, statut varchar(30) NOT NULL DEFAULT 'en_cours', created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id), CHECK(date_fin>=date_debut)
);
CREATE TABLE IF NOT EXISTS public.scores_commerce (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), date_calcul date NOT NULL DEFAULT current_date,
 score_global numeric(5,2) NOT NULL DEFAULT 0 CHECK(score_global BETWEEN 0 AND 100), score_croissance numeric(5,2) NOT NULL DEFAULT 0 CHECK(score_croissance BETWEEN 0 AND 100),
 score_rentabilite numeric(5,2) NOT NULL DEFAULT 0 CHECK(score_rentabilite BETWEEN 0 AND 100), score_stock numeric(5,2) NOT NULL DEFAULT 0 CHECK(score_stock BETWEEN 0 AND 100),
 score_marketing numeric(5,2) NOT NULL DEFAULT 0 CHECK(score_marketing BETWEEN 0 AND 100), score_fidelisation numeric(5,2) NOT NULL DEFAULT 0 CHECK(score_fidelisation BETWEEN 0 AND 100),
 score_tresorerie numeric(5,2) NOT NULL DEFAULT 0 CHECK(score_tresorerie BETWEEN 0 AND 100), score_qualite_donnees numeric(5,2) NOT NULL DEFAULT 0 CHECK(score_qualite_donnees BETWEEN 0 AND 100),
 details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,date_calcul), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.anomalies (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), domaine varchar(50) NOT NULL,
 type_anomalie varchar(100) NOT NULL, titre varchar(255) NOT NULL, description text, donnees_contexte jsonb NOT NULL DEFAULT '{}',
 ecart_detecte numeric(14,2), impact_estime numeric(14,2), niveau_confiance varchar(20), statut varchar(30) NOT NULL DEFAULT 'detectee',
 date_detection timestamptz NOT NULL DEFAULT now(), date_resolution timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.previsions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), type_prevision varchar(50) NOT NULL,
 horizon_jours integer NOT NULL CHECK(horizon_jours>0), date_debut date NOT NULL, date_fin date NOT NULL, valeur_prevue numeric(14,2) NOT NULL DEFAULT 0,
 valeur_basse numeric(14,2), valeur_haute numeric(14,2), niveau_confiance varchar(20), facteurs jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(commerce_id,id), CHECK(date_fin>=date_debut)
);
CREATE TABLE IF NOT EXISTS public.imports (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), utilisateur_id bigint REFERENCES public.utilisateurs(id),
 type_import varchar(50) NOT NULL, nom_fichier varchar(255), url_fichier text, taille_fichier bigint, empreinte_fichier varchar(128), statut public.statut_import NOT NULL DEFAULT 'en_cours',
 nombre_lignes_total integer NOT NULL DEFAULT 0, nombre_lignes_valides integer NOT NULL DEFAULT 0, nombre_erreurs integer NOT NULL DEFAULT 0, nombre_doublons integer NOT NULL DEFAULT 0,
 rapport jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,empreinte_fichier), UNIQUE(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.lignes_import (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), import_id bigint NOT NULL,
 numero_ligne integer NOT NULL CHECK(numero_ligne>0), donnees_brutes jsonb NOT NULL DEFAULT '{}', donnees_validees jsonb, statut varchar(30) NOT NULL DEFAULT 'a_traiter',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id), FOREIGN KEY(commerce_id,import_id) REFERENCES public.imports(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.erreurs_import (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), import_id bigint NOT NULL, ligne_import_id bigint,
 colonne varchar(100), type_erreur varchar(50) NOT NULL, message_erreur text NOT NULL, valeur_recue text, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(commerce_id,import_id) REFERENCES public.imports(commerce_id,id), FOREIGN KEY(commerce_id,ligne_import_id) REFERENCES public.lignes_import(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.rapports (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), type_rapport varchar(50) NOT NULL,
 titre varchar(255) NOT NULL, periode_debut date NOT NULL, periode_fin date NOT NULL, contenu jsonb NOT NULL DEFAULT '{}', url_pdf text,
 statut varchar(30) NOT NULL DEFAULT 'genere', genere_par bigint REFERENCES public.utilisateurs(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id), CHECK(periode_fin>=periode_debut)
);
CREATE TABLE IF NOT EXISTS public.preferences_notifications (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), utilisateur_id bigint NOT NULL,
 whatsapp_active boolean NOT NULL DEFAULT true, email_active boolean NOT NULL DEFAULT true, frequence varchar(30) NOT NULL DEFAULT 'quotidien',
 heure_envoi time NOT NULL DEFAULT '08:00', alertes_critiques boolean NOT NULL DEFAULT true, alertes_opportunites boolean NOT NULL DEFAULT true,
 rapports_financiers boolean NOT NULL DEFAULT true, rapports_stock boolean NOT NULL DEFAULT true, rapports_marketing boolean NOT NULL DEFAULT true,
 rapports_clients boolean NOT NULL DEFAULT true, langue varchar(10) NOT NULL DEFAULT 'fr', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(commerce_id,utilisateur_id), FOREIGN KEY(commerce_id,utilisateur_id) REFERENCES public.membres_commerce(commerce_id,utilisateur_id)
);
CREATE TABLE IF NOT EXISTS public.messages_whatsapp (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), utilisateur_id bigint REFERENCES public.utilisateurs(id), client_id bigint,
 type_message varchar(50) NOT NULL, template_name varchar(100), contenu text, numero_destinataire varchar(30), statut varchar(30) NOT NULL DEFAULT 'en_attente',
 message_id_whatsapp varchar(100), date_envoi timestamptz, date_livraison timestamptz, date_lecture timestamptz, erreur text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(commerce_id,id),
 FOREIGN KEY(commerce_id,client_id) REFERENCES public.clients(commerce_id,id)
);
CREATE TABLE IF NOT EXISTS public.journal_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, commerce_id bigint NOT NULL REFERENCES public.commerces(id), utilisateur_id bigint REFERENCES public.utilisateurs(id),
 action varchar(100) NOT NULL, table_concernee varchar(100) NOT NULL, enregistrement_id bigint, donnees_avant jsonb, donnees_apres jsonb,
 adresse_ip inet, user_agent text, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ventes_commerce_date_idx ON public.ventes(commerce_id,date_vente);
CREATE INDEX IF NOT EXISTS ventes_commerce_statut_idx ON public.ventes(commerce_id,statut);
CREATE INDEX IF NOT EXISTS depenses_commerce_date_idx ON public.depenses(commerce_id,date_depense);
CREATE INDEX IF NOT EXISTS charges_commerce_echeance_idx ON public.charges(commerce_id,prochaine_echeance);
CREATE INDEX IF NOT EXISTS performances_commerce_date_idx ON public.performances_campagnes(commerce_id,date_performance);
CREATE INDEX IF NOT EXISTS alertes_commerce_date_idx ON public.alertes(commerce_id,date_detection);
CREATE INDEX IF NOT EXISTS recommandations_commerce_priorite_idx ON public.recommandations(commerce_id,priorite);
CREATE INDEX IF NOT EXISTS actions_commerce_priorite_idx ON public.actions(commerce_id,priorite);
CREATE INDEX IF NOT EXISTS scores_commerce_date_idx ON public.scores_commerce(commerce_id,date_calcul);
CREATE INDEX IF NOT EXISTS imports_commerce_created_idx ON public.imports(commerce_id,created_at);
CREATE INDEX IF NOT EXISTS rapports_commerce_created_idx ON public.rapports(commerce_id,created_at);
CREATE INDEX IF NOT EXISTS messages_commerce_created_idx ON public.messages_whatsapp(commerce_id,created_at);
CREATE INDEX IF NOT EXISTS audit_commerce_created_idx ON public.journal_audit(commerce_id,created_at);
CREATE INDEX IF NOT EXISTS produits_nom_trgm_idx ON public.produits USING gin(nom gin_trgm_ops);
CREATE INDEX IF NOT EXISTS clients_nom_trgm_idx ON public.clients USING gin(nom gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.auth_user_courant() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
CREATE OR REPLACE FUNCTION public.utilisateur_courant_id() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT id FROM public.utilisateurs WHERE auth_user_id = public.auth_user_courant() AND actif
$$;
CREATE OR REPLACE FUNCTION public.est_membre_commerce(p_commerce_id bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM public.membres_commerce m WHERE m.commerce_id=p_commerce_id AND m.utilisateur_id=public.utilisateur_courant_id() AND m.statut='actif')
   OR EXISTS (SELECT 1 FROM public.commerces c WHERE c.id=p_commerce_id AND c.proprietaire_id=public.utilisateur_courant_id())
$$;
CREATE OR REPLACE FUNCTION public.est_proprietaire(p_commerce_id bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM public.commerces c WHERE c.id=p_commerce_id AND c.proprietaire_id=public.utilisateur_courant_id())
$$;
CREATE OR REPLACE FUNCTION public.a_le_role(p_commerce_id bigint,p_roles public.role_utilisateur[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM public.membres_commerce m WHERE m.commerce_id=p_commerce_id AND m.utilisateur_id=public.utilisateur_courant_id() AND m.statut='actif' AND m.role=ANY(p_roles))
   OR (public.est_proprietaire(p_commerce_id) AND 'proprietaire'=ANY(p_roles))
$$;
CREATE OR REPLACE FUNCTION public.definir_date_modification() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;

CREATE OR REPLACE FUNCTION public.ajouter_mouvement_stock(p_commerce_id bigint,p_produit_id bigint,p_type public.type_mouvement_stock,p_quantite integer,p_motif text,p_vente_id bigint DEFAULT NULL,p_utilisateur_id bigint DEFAULT NULL) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE q_avant integer; q_apres integer; mouvement_id bigint; utilisateur_reel bigint; suit_stock_reel boolean; type_produit_reel text;
BEGIN
 IF NOT public.est_membre_commerce(p_commerce_id) THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 IF p_quantite=0 OR (p_type IN ('entree','retour') AND p_quantite<0) OR (p_type IN ('sortie','vente') AND p_quantite>0) THEN
  RAISE EXCEPTION 'Quantité incompatible avec le type de mouvement.' USING ERRCODE='22023';
 END IF;
 IF (p_type='vente' AND NOT public.a_le_role(p_commerce_id,ARRAY['proprietaire','gerant','responsable_commercial']::public.role_utilisateur[]))
   OR (p_type<>'vente' AND NOT public.a_le_role(p_commerce_id,ARRAY['proprietaire','gerant']::public.role_utilisateur[]))
 THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 utilisateur_reel:=public.utilisateur_courant_id();
 IF p_utilisateur_id IS NOT NULL AND p_utilisateur_id<>utilisateur_reel THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 IF p_type='vente' AND (p_vente_id IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.ventes v JOIN public.lignes_vente l ON l.vente_id=v.id AND l.commerce_id=v.commerce_id
   WHERE v.id=p_vente_id AND v.commerce_id=p_commerce_id AND v.statut='payee' AND l.produit_id=p_produit_id AND l.quantite=abs(p_quantite)
 )) THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 SELECT quantite_stock,suit_stock,type_produit INTO q_avant,suit_stock_reel,type_produit_reel
 FROM public.produits WHERE id=p_produit_id AND commerce_id=p_commerce_id AND statut='actif' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 IF NOT suit_stock_reel OR lower(type_produit_reel)='service' THEN RAISE EXCEPTION 'Ce produit ne suit pas le stock.' USING ERRCODE='22023'; END IF;
 q_apres:=q_avant+p_quantite;
 IF q_apres<0 THEN RAISE EXCEPTION 'Stock insuffisant.' USING ERRCODE='23514'; END IF;
 UPDATE public.produits SET quantite_stock=q_apres,updated_at=now() WHERE id=p_produit_id AND commerce_id=p_commerce_id;
 INSERT INTO public.mouvements_stock(commerce_id,produit_id,vente_id,utilisateur_id,type_mouvement,quantite,quantite_avant,quantite_apres,motif)
 VALUES(p_commerce_id,p_produit_id,p_vente_id,utilisateur_reel,p_type,p_quantite,q_avant,q_apres,p_motif) RETURNING id INTO mouvement_id;
 RETURN mouvement_id;
END $$;

CREATE OR REPLACE FUNCTION public.creer_vente(p_commerce_id bigint,p_client_id bigint,p_reference_vente text,p_canal public.canal_vente,p_statut public.statut_vente,p_remise numeric,p_frais_livraison numeric,p_lignes jsonb,p_utilisateur_id bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_user bigint; v_sale bigint; v_item jsonb; v_product record; v_qty integer; v_discount numeric; v_line_ht numeric; v_line_tax numeric;
 v_total_ht numeric:=0; v_total_tax numeric:=0; v_total_discount numeric:=0; v_total numeric;
BEGIN
 v_user:=public.utilisateur_courant_id();
 IF NOT public.est_membre_commerce(p_commerce_id) OR p_utilisateur_id IS DISTINCT FROM v_user
   OR NOT public.a_le_role(p_commerce_id,ARRAY['proprietaire','gerant']::public.role_utilisateur[])
 THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 IF p_reference_vente IS NULL OR length(btrim(p_reference_vente)) NOT BETWEEN 1 AND 50 OR p_statut IS NULL
   OR p_statut NOT IN ('en_attente','confirmee','payee') OR p_remise IS NULL OR p_remise<0 OR p_frais_livraison IS NULL OR p_frais_livraison<0
   OR COALESCE(jsonb_typeof(p_lignes),'')<>'array' OR jsonb_array_length(p_lignes)=0 OR jsonb_array_length(p_lignes)>200
 THEN RAISE EXCEPTION 'Données de vente invalides.' USING ERRCODE='22023'; END IF;
 IF p_client_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.clients WHERE id=p_client_id AND commerce_id=p_commerce_id AND actif)
 THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 INSERT INTO public.ventes(commerce_id,client_id,reference_vente,canal,statut,frais_livraison,montant_remise)
 VALUES(p_commerce_id,p_client_id,btrim(p_reference_vente),p_canal,p_statut,p_frais_livraison,p_remise) RETURNING id INTO v_sale;
 FOR v_item IN SELECT value FROM jsonb_array_elements(p_lignes) ORDER BY (value->>'produit_id')::bigint LOOP
  IF (v_item->>'quantite') IS NULL OR (v_item->>'produit_id') IS NULL THEN RAISE EXCEPTION 'Ligne de vente invalide.' USING ERRCODE='22023'; END IF;
  v_qty:=(v_item->>'quantite')::integer;
  IF v_qty<=0 THEN RAISE EXCEPTION 'Quantité invalide.' USING ERRCODE='22023'; END IF;
  SELECT id,prix_vente,prix_achat,taux_tva,suit_stock,type_produit,statut INTO v_product
    FROM public.produits WHERE id=(v_item->>'produit_id')::bigint AND commerce_id=p_commerce_id FOR UPDATE;
  IF NOT FOUND OR v_product.statut<>'actif' THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
  v_discount:=COALESCE((v_item->>'remise_ligne')::numeric,0);
  IF v_discount<0 OR v_discount>v_qty*v_product.prix_vente THEN RAISE EXCEPTION 'Remise de ligne invalide.' USING ERRCODE='22023'; END IF;
  v_line_ht:=round(v_qty*v_product.prix_vente-v_discount,2); v_line_tax:=round(v_line_ht*v_product.taux_tva/100,2);
  INSERT INTO public.lignes_vente(commerce_id,vente_id,produit_id,quantite,prix_unitaire_vente,prix_unitaire_achat,taux_tva,remise_ligne,montant_total_ligne,marge_ligne)
  VALUES(p_commerce_id,v_sale,v_product.id,v_qty,v_product.prix_vente,v_product.prix_achat,v_product.taux_tva,v_discount,v_line_ht+v_line_tax,v_line_ht-v_qty*v_product.prix_achat);
  v_total_ht:=v_total_ht+v_line_ht; v_total_tax:=v_total_tax+v_line_tax; v_total_discount:=v_total_discount+v_discount;
  IF p_statut='payee' AND v_product.suit_stock AND lower(v_product.type_produit)<>'service' THEN
   PERFORM public.ajouter_mouvement_stock(p_commerce_id,v_product.id,'vente',-v_qty,'Vente '||p_reference_vente,v_sale,v_user);
  END IF;
 END LOOP;
 IF p_remise>v_total_ht+v_total_tax THEN RAISE EXCEPTION 'Remise totale invalide.' USING ERRCODE='22023'; END IF;
 v_total:=round(v_total_ht+v_total_tax-p_remise+p_frais_livraison,2);
 UPDATE public.ventes SET montant_total_ht=v_total_ht,montant_tva=v_total_tax,montant_total_ttc=v_total,
   montant_remise=p_remise+v_total_discount,montant_encaisse=CASE WHEN p_statut='payee' THEN v_total ELSE 0 END,updated_at=now()
 WHERE id=v_sale AND commerce_id=p_commerce_id;
 RETURN v_sale;
END $$;

CREATE OR REPLACE FUNCTION public.annuler_vente(p_commerce_id bigint,p_vente_id bigint,p_utilisateur_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_user bigint; v_sale public.ventes%ROWTYPE;
BEGIN
 v_user:=public.utilisateur_courant_id();
 IF NOT public.est_membre_commerce(p_commerce_id) OR p_utilisateur_id IS DISTINCT FROM v_user
   OR NOT public.a_le_role(p_commerce_id,ARRAY['proprietaire','gerant','responsable_commercial']::public.role_utilisateur[])
 THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_sale FROM public.ventes WHERE id=p_vente_id AND commerce_id=p_commerce_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Accès non autorisé à cette ressource.' USING ERRCODE='42501'; END IF;
 IF v_sale.statut='annulee' THEN RETURN; END IF;
 IF v_sale.statut NOT IN ('en_attente','confirmee') THEN RAISE EXCEPTION 'Une vente encaissée doit passer par un remboursement avant toute restitution de stock.' USING ERRCODE='22023'; END IF;
 UPDATE public.ventes SET statut='annulee',updated_at=now() WHERE id=p_vente_id AND commerce_id=p_commerce_id;
END $$;

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM information_schema.views WHERE table_schema='public' AND table_name='vue_indicateurs_stock') THEN
  ALTER VIEW public.vue_indicateurs_stock SET (security_invoker=true);
 ELSE
  CREATE VIEW public.vue_indicateurs_stock WITH (security_invoker=true) AS
   SELECT commerce_id,count(*) AS nombre_produits,sum(quantite_stock) AS quantite_totale,sum(quantite_stock*prix_achat) AS valeur_stock,
   count(*) FILTER(WHERE quantite_stock<=seuil_alerte) AS produits_critiques FROM public.produits WHERE statut='actif' GROUP BY commerce_id;
 END IF;
END $$;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM information_schema.views WHERE table_schema='public' AND table_name='vue_indicateurs_ventes') THEN
  ALTER VIEW public.vue_indicateurs_ventes SET (security_invoker=true);
 ELSE
  CREATE VIEW public.vue_indicateurs_ventes WITH (security_invoker=true) AS
   SELECT commerce_id,date_vente,count(*) AS nombre_ventes,sum(montant_total_ttc) AS chiffre_affaires,sum(montant_rembourse) AS remboursements
   FROM public.ventes WHERE statut<>'annulee' GROUP BY commerce_id,date_vente;
 END IF;
END $$;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM information_schema.views WHERE table_schema='public' AND table_name='vue_indicateurs_charges') THEN
  ALTER VIEW public.vue_indicateurs_charges SET (security_invoker=true);
 ELSE
  CREATE VIEW public.vue_indicateurs_charges WITH (security_invoker=true) AS
   SELECT commerce_id,statut,count(*) AS nombre_charges,sum(montant) AS montant_total FROM public.charges GROUP BY commerce_id,statut;
 END IF;
END $$;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM information_schema.views WHERE table_schema='public' AND table_name='vue_indicateurs_depenses') THEN
  ALTER VIEW public.vue_indicateurs_depenses SET (security_invoker=true);
 ELSE
  CREATE VIEW public.vue_indicateurs_depenses WITH (security_invoker=true) AS
   SELECT commerce_id,date_trunc('month',date_depense::timestamp)::date AS periode,categorie,sum(montant) AS montant_total,count(*) AS nombre_depenses
   FROM public.depenses WHERE statut='normal' GROUP BY commerce_id,date_trunc('month',date_depense::timestamp)::date,categorie;
 END IF;
END $$;

DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='monradar_api') THEN
  CREATE ROLE monradar_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
 END IF;
END $$;
ALTER ROLE monradar_api NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO monradar_api;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

DO $$
DECLARE t text; p text; seq_name text;
 tables text[]:=ARRAY['fournisseurs','produits','clients','segments_clients','ventes','lignes_vente','depenses','charges','paiements_charges','mouvements_stock','retours_stock','campagnes_marketing','performances_campagnes','alertes','recommandations','actions','taches','objectifs','scores_commerce','anomalies','previsions','imports','lignes_import','erreurs_import','rapports','preferences_notifications','messages_whatsapp','journal_audit'];
BEGIN
 FOREACH t IN ARRAY tables LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO monradar_api',t);
  FOREACH p IN ARRAY ARRAY['select','insert','update','delete'] LOOP EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_'||p,t); END LOOP;
  EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO monradar_api USING (public.est_membre_commerce(commerce_id))',t||'_select',t);
  IF t='mouvements_stock' THEN
   EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO monradar_api WITH CHECK (false)',t||'_insert',t);
   EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO monradar_api USING (false) WITH CHECK (false)',t||'_update',t);
   EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO monradar_api USING (false)',t||'_delete',t);
  ELSIF t='journal_audit' THEN
  EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO monradar_api WITH CHECK (public.est_membre_commerce(commerce_id))',t||'_insert',t);
   EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO monradar_api USING (false) WITH CHECK (false)',t||'_update',t);
   EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO monradar_api USING (false)',t||'_delete',t);
  ELSE
   EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO monradar_api WITH CHECK (public.est_membre_commerce(commerce_id))',t||'_insert',t);
   EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO monradar_api USING (public.est_membre_commerce(commerce_id)) WITH CHECK (public.est_membre_commerce(commerce_id))',t||'_update',t);
   EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO monradar_api USING (public.est_membre_commerce(commerce_id))',t||'_delete',t);
  END IF;
  seq_name:=pg_get_serial_sequence(format('public.%I',t),'id');
  IF seq_name IS NOT NULL THEN EXECUTE format('GRANT USAGE,SELECT ON SEQUENCE %s TO monradar_api',seq_name); END IF;
 END LOOP;
END $$;

REVOKE INSERT,UPDATE,DELETE ON public.ventes,public.lignes_vente,public.mouvements_stock FROM monradar_api;
REVOKE INSERT,UPDATE ON public.produits FROM monradar_api;
REVOKE DELETE ON public.produits FROM monradar_api;
GRANT INSERT(commerce_id,fournisseur_id,nom,reference_produit,code_barres,categorie,seuil_alerte,stock_securite,prix_vente,prix_achat,taux_tva,date_entree,date_expiration,emplacement,statut,type_produit,suit_stock)
 ON public.produits TO monradar_api;
GRANT UPDATE(fournisseur_id,nom,reference_produit,code_barres,categorie,seuil_alerte,stock_securite,prix_vente,prix_achat,taux_tva,date_expiration,emplacement,statut,type_produit,suit_stock,updated_at)
 ON public.produits TO monradar_api;

ALTER TABLE public.utilisateurs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.utilisateurs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS utilisateurs_self_select ON public.utilisateurs;
DROP POLICY IF EXISTS utilisateurs_self_insert ON public.utilisateurs;
DROP POLICY IF EXISTS utilisateurs_self_update ON public.utilisateurs;
CREATE POLICY utilisateurs_self_select ON public.utilisateurs FOR SELECT TO monradar_api USING (auth_user_id=public.auth_user_courant());
CREATE POLICY utilisateurs_self_insert ON public.utilisateurs FOR INSERT TO monradar_api WITH CHECK (auth_user_id=public.auth_user_courant());
CREATE POLICY utilisateurs_self_update ON public.utilisateurs FOR UPDATE TO monradar_api USING (auth_user_id=public.auth_user_courant()) WITH CHECK (auth_user_id=public.auth_user_courant());
GRANT SELECT,INSERT,UPDATE ON public.utilisateurs TO monradar_api;
GRANT EXECUTE ON FUNCTION public.auth_user_courant(),public.utilisateur_courant_id(),public.est_membre_commerce(bigint),public.est_proprietaire(bigint),public.a_le_role(bigint,public.role_utilisateur[]) TO monradar_api;
GRANT EXECUTE ON FUNCTION public.ajouter_mouvement_stock(bigint,bigint,public.type_mouvement_stock,integer,text,bigint,bigint) TO monradar_api;
GRANT EXECUTE ON FUNCTION public.creer_vente(bigint,bigint,text,public.canal_vente,public.statut_vente,numeric,numeric,jsonb,bigint),public.annuler_vente(bigint,bigint,bigint) TO monradar_api;
GRANT SELECT ON public.vue_indicateurs_stock,public.vue_indicateurs_ventes,public.vue_indicateurs_charges,public.vue_indicateurs_depenses TO monradar_api;
REVOKE ALL ON FUNCTION public.auth_user_courant(),public.utilisateur_courant_id(),public.est_membre_commerce(bigint),public.est_proprietaire(bigint),public.a_le_role(bigint,public.role_utilisateur[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ajouter_mouvement_stock(bigint,bigint,public.type_mouvement_stock,integer,text,bigint,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.creer_vente(bigint,bigint,text,public.canal_vente,public.statut_vente,numeric,numeric,jsonb,bigint),public.annuler_vente(bigint,bigint,bigint) FROM PUBLIC;

DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['commerces','membres_commerce','permissions','invitations_utilisateurs'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE ON public.commerces,public.membres_commerce,public.permissions,public.invitations_utilisateurs TO monradar_api;
DROP POLICY IF EXISTS commerces_select ON public.commerces;
DROP POLICY IF EXISTS commerces_insert ON public.commerces;
DROP POLICY IF EXISTS commerces_update ON public.commerces;
DROP POLICY IF EXISTS commerces_delete ON public.commerces;
CREATE POLICY commerces_select ON public.commerces FOR SELECT TO monradar_api USING (public.est_membre_commerce(id));
CREATE POLICY commerces_insert ON public.commerces FOR INSERT TO monradar_api WITH CHECK (proprietaire_id=public.utilisateur_courant_id());
CREATE POLICY commerces_update ON public.commerces FOR UPDATE TO monradar_api USING (public.est_proprietaire(id)) WITH CHECK (public.est_proprietaire(id));
CREATE POLICY commerces_delete ON public.commerces FOR DELETE TO monradar_api USING (public.est_proprietaire(id));
DROP POLICY IF EXISTS membres_select ON public.membres_commerce;
DROP POLICY IF EXISTS membres_insert ON public.membres_commerce;
DROP POLICY IF EXISTS membres_update ON public.membres_commerce;
DROP POLICY IF EXISTS membres_delete ON public.membres_commerce;
CREATE POLICY membres_select ON public.membres_commerce FOR SELECT TO monradar_api USING (public.est_membre_commerce(commerce_id));
CREATE POLICY membres_insert ON public.membres_commerce FOR INSERT TO monradar_api WITH CHECK (public.est_proprietaire(commerce_id));
CREATE POLICY membres_update ON public.membres_commerce FOR UPDATE TO monradar_api USING (public.est_proprietaire(commerce_id)) WITH CHECK (public.est_proprietaire(commerce_id));
CREATE POLICY membres_delete ON public.membres_commerce FOR DELETE TO monradar_api USING (public.est_proprietaire(commerce_id));
DO $$ DECLARE t text; p text; BEGIN
 FOREACH t IN ARRAY ARRAY['permissions','invitations_utilisateurs'] LOOP
  FOREACH p IN ARRAY ARRAY['select','insert','update','delete'] LOOP EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_'||p,t); END LOOP;
  EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO monradar_api USING (public.est_membre_commerce(commerce_id))',t||'_select',t);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO monradar_api WITH CHECK (public.est_proprietaire(commerce_id))',t||'_insert',t);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO monradar_api USING (public.est_proprietaire(commerce_id)) WITH CHECK (public.est_proprietaire(commerce_id))',t||'_update',t);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO monradar_api USING (public.est_proprietaire(commerce_id))',t||'_delete',t);
 END LOOP;
END $$;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO monradar_api;

COMMIT;
