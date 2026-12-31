const OPEN_STATUSES = ['nouvelle', 'vue', 'en_cours'];

const formatPct = value => `${Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;

async function reconcileSignals(client, commerceId, type, signals) {
  const keys = signals.map(signal => signal.alert_key);
  await client.query(
    `UPDATE public.alertes a
     SET statut=CASE WHEN a.statut::text=ANY($4::text[]) THEN 'resolue'::public.statut_alerte ELSE a.statut END,
         date_resolution=CASE WHEN a.statut::text=ANY($4::text[]) THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,
         donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte=$2
       AND a.donnees_contexte->>'source'='sales_dashboard'
       AND a.donnees_contexte->>'period_days'=$3::text
       AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT (a.donnees_contexte->>'alert_key'=ANY($5::text[]))`,
    [commerceId, type, 30, OPEN_STATUSES, keys]
  );

  await client.query(
    `WITH signaux AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(
         alert_key text,indicateur text,niveau text,titre text,description text,recommandation text,url_action text,metric_value numeric
       )
     )
     UPDATE public.alertes a
     SET niveau=s.niveau::public.niveau_alerte,titre=s.titre,description=s.description,
         recommandation=s.recommandation,url_action=s.url_action,
         donnees_contexte=a.donnees_contexte||jsonb_build_object('metric_value',s.metric_value,'condition_active',true),updated_at=now()
     FROM signaux s
     WHERE a.commerce_id=$1 AND a.type_alerte=$3::varchar AND a.donnees_contexte->>'source'='sales_dashboard'
       AND a.donnees_contexte->>'alert_key'=s.alert_key AND a.donnees_contexte->>'period_days'='30'
       AND a.statut::text IN ('nouvelle','vue','en_cours')`,
    [commerceId, JSON.stringify(signals), type]
  );

  await client.query(
    `WITH signaux AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(
         alert_key text,indicateur text,niveau text,titre text,description text,recommandation text,url_action text,metric_value numeric
       )
     )
     INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,recommandation,url_action)
     SELECT $1,$3::varchar,s.niveau::public.niveau_alerte,s.titre,s.description,
       jsonb_build_object('source','sales_dashboard','alert_key',s.alert_key,'indicateur',s.indicateur,'metric_value',s.metric_value,'period_days',30,'condition_active',true),
       s.recommandation,s.url_action
     FROM signaux s
     WHERE NOT EXISTS(
       SELECT 1 FROM public.alertes a WHERE a.commerce_id=$1 AND a.type_alerte=$3::varchar
         AND a.donnees_contexte->>'source'='sales_dashboard'
         AND a.donnees_contexte->>'alert_key'=s.alert_key AND a.donnees_contexte->>'period_days'='30'
         AND (a.statut::text IN ('nouvelle','vue','en_cours') OR
              (a.statut::text IN ('resolue','ignoree') AND COALESCE(a.donnees_contexte->>'condition_active','true')<>'false'))
     )`,
    [commerceId, JSON.stringify(signals), type]
  );
}

export async function synchronizeSalesDashboardAlerts(client, commerceId, { financeAllowed = false } = {}) {
  await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [commerceId]);
  const [summaryResult, productResult, monthResult, marginResult] = await Promise.all([
    client.query(
      `SELECT COUNT(DISTINCT v.id)::int AS ventes,
         COUNT(DISTINCT v.id) FILTER(WHERE v.client_id IS NULL)::int AS sans_client,
         COALESCE(MAX(l.quantite),0)::numeric AS quantite_max,
         percentile_cont(0.5) WITHIN GROUP(ORDER BY l.quantite)::numeric AS quantite_mediane
       FROM public.ventes v LEFT JOIN public.lignes_vente l ON l.vente_id=v.id AND l.commerce_id=v.commerce_id
       WHERE v.commerce_id=$1 AND v.date_vente>=current_date-30 AND v.date_vente<current_date+1`, [commerceId]),
    client.query(
      `SELECT p.id AS produit_id,p.nom,
         COUNT(*) FILTER(WHERE v.statut::text='en_attente')::int AS attente,
         COUNT(*) FILTER(WHERE v.statut::text='annulee')::int AS annulee,
         COUNT(*)::int AS total
       FROM public.ventes v
       JOIN public.lignes_vente l ON l.vente_id=v.id AND l.commerce_id=v.commerce_id
       JOIN public.produits p ON p.id=l.produit_id AND p.commerce_id=l.commerce_id
       WHERE v.commerce_id=$1 AND v.date_vente>=current_date-30 AND v.date_vente<current_date+1
       GROUP BY p.id,p.nom`, [commerceId]),
    client.query(
      `WITH mois AS (
         SELECT generate_series(date_trunc('month',current_date)::date-interval '6 months',
                                date_trunc('month',current_date)::date-interval '1 month',interval '1 month')::date AS debut
       ), volumes AS (
         SELECT date_trunc('month',v.date_vente)::date AS debut,COALESCE(SUM(l.quantite),0)::numeric AS volume
         FROM public.ventes v JOIN public.lignes_vente l ON l.vente_id=v.id AND l.commerce_id=v.commerce_id
         WHERE v.commerce_id=$1 AND v.date_vente>=date_trunc('month',current_date)::date-interval '6 months'
           AND v.date_vente<date_trunc('month',current_date)::date
         GROUP BY 1
       ) SELECT mois.debut,COALESCE(volumes.volume,0)::numeric AS volume FROM mois LEFT JOIN volumes USING(debut) ORDER BY mois.debut`, [commerceId]),
    financeAllowed ? client.query(
      `SELECT p.id AS produit_id,p.nom,
         COALESCE(SUM(l.marge_ligne) FILTER(WHERE v.statut::text IN ('confirmee','payee')),0)::numeric AS marge
       FROM public.ventes v JOIN public.lignes_vente l ON l.vente_id=v.id AND l.commerce_id=v.commerce_id
       JOIN public.produits p ON p.id=l.produit_id AND p.commerce_id=l.commerce_id
       WHERE v.commerce_id=$1 AND v.date_vente>=current_date-30 AND v.date_vente<current_date+1
       GROUP BY p.id,p.nom`, [commerceId]) : Promise.resolve({ rows: [] })
  ]);

  const summary = summaryResult.rows[0] || {};
  const saleCount = Number(summary.ventes || 0);
  const missingClientPct = saleCount ? Number(summary.sans_client || 0) / saleCount * 100 : 0;
  const median = Number(summary.quantite_mediane || 0);
  const maxMedianRatio = median > 0 ? Number(summary.quantite_max || 0) / median : null;
  const anomalySignals = [];
  const financialSignals = [];
  if (missingClientPct > 30) anomalySignals.push({
    alert_key: 'client_non_renseigne', indicateur: 'client_non_renseigne', niveau: 'eleve',
    titre: 'Ventes sans client identifié',
    description: `${formatPct(missingClientPct)} des ventes des 30 derniers jours n’ont pas de client associé. L’analyse de concentration et de fidélité est incomplète.`,
    recommandation: 'Renseigner le client lors de la création ou de la mise à jour des ventes.',
    url_action: `/app/${commerceId}/ventes`, metric_value: missingClientPct
  });
  if (maxMedianRatio != null && maxMedianRatio > 50) anomalySignals.push({
    alert_key: 'quantite_max_mediane', indicateur: 'quantite_max_mediane', niveau: 'moyen',
    titre: 'Quantité de vente à vérifier',
    description: `Le rapport quantité maximale / médiane atteint ${maxMedianRatio.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}, au-dessus du seuil de 50.`,
    recommandation: 'Vérifier la vente la plus volumineuse et confirmer qu’il ne s’agit pas d’une erreur de saisie.',
    url_action: `/app/${commerceId}/ventes`, metric_value: maxMedianRatio
  });
  for (const product of productResult.rows) {
    const total = Number(product.total || 0);
    if (!total) continue;
    const waitingPct = Number(product.attente || 0) / total * 100;
    const cancelledPct = Number(product.annulee || 0) / total * 100;
    if (waitingPct > 70) anomalySignals.push({
      alert_key: `produit:${product.produit_id}:attente`, indicateur: 'produit_ventes_en_attente', niveau: 'eleve',
      titre: `Ventes en attente : ${product.nom}`,
      description: `${formatPct(waitingPct)} des ventes du produit sont en attente sur 30 jours (${product.attente}/${total}).`,
      recommandation: 'Vérifier le statut des ventes et contacter les clients concernés.',
      url_action: `/app/${commerceId}/ventes`, metric_value: waitingPct
    });
    if (cancelledPct > 30) anomalySignals.push({
      alert_key: `produit:${product.produit_id}:annulee`, indicateur: 'produit_ventes_annulees', niveau: 'eleve',
      titre: `Annulations élevées : ${product.nom}`,
      description: `${formatPct(cancelledPct)} des ventes du produit sont annulées sur 30 jours (${product.annulee}/${total}).`,
      recommandation: 'Examiner les motifs d’annulation avant d’attribuer une cause au stock, au prix ou au paiement.',
      url_action: `/app/${commerceId}/ventes`, metric_value: cancelledPct
    });
  }
  for (const product of marginResult.rows) if (Number(product.marge) < 0) financialSignals.push({
    alert_key: `produit:${product.produit_id}:marge_negative`, indicateur: 'vente_a_perte', niveau: 'critique',
    titre: `Marge brute négative : ${product.nom}`,
    description: `La somme des marges enregistrées pour ce produit sur 30 jours est de ${Number(product.marge).toLocaleString('fr-FR', { maximumFractionDigits: 2 })}. Vérifier les prix et coûts source.`,
    recommandation: 'Contrôler le prix, le coût d’achat et les remises enregistrées sur les lignes concernées.',
    url_action: `/app/${commerceId}/sante/ventes`, metric_value: Number(product.marge)
  });

  const monthVolumes = monthResult.rows.map(row => Number(row.volume || 0));
  const performanceSignals = [];
  if (monthVolumes.length === 6) {
    const last = monthVolumes[5];
    const previous = monthVolumes[4];
    const m1Pct = previous > 0 ? (last - previous) / previous * 100 : null;
    if (m1Pct != null && m1Pct < -20) anomalySignals.push({
      alert_key: 'volume_baisse_m1', indicateur: 'volume_baisse_m1', niveau: 'eleve',
      titre: 'Baisse brutale du volume des ventes',
      description: `Le volume du dernier mois complet baisse de ${formatPct(Math.abs(m1Pct))} par rapport au mois précédent.`,
      recommandation: 'Examiner le mix de canaux et de produits ainsi que les statuts de vente avant de rechercher une cause.',
      url_action: `/app/${commerceId}/sante/ventes`, metric_value: m1Pct
    });
    if (monthVolumes[2] > monthVolumes[3] && monthVolumes[3] > monthVolumes[4] && monthVolumes[4] > monthVolumes[5]) anomalySignals.push({
      alert_key: 'volume_baisse_3_mois', indicateur: 'volume_baisse_3_mois', niveau: 'critique',
      titre: 'Tendance négative des ventes',
      description: 'Le volume des ventes diminue sur trois mois complets consécutifs.',
      recommandation: 'Comparer l’évolution par canal et par produit, puis documenter les changements commerciaux intervenus.',
      url_action: `/app/${commerceId}/sante/ventes`, metric_value: monthVolumes[5] - monthVolumes[2]
    });
    const positiveVolumes = monthVolumes.filter(value => value > 0);
    if (positiveVolumes.length >= 2) {
      const spreadPct = (Math.max(...positiveVolumes) - Math.min(...positiveVolumes)) / Math.min(...positiveVolumes) * 100;
      if (spreadPct > 40) anomalySignals.push({
        alert_key: 'volume_amplitude_mensuelle', indicateur: 'volume_amplitude_mensuelle', niveau: 'moyen',
        titre: 'Forte amplitude mensuelle des ventes',
        description: `L’écart entre le mois le plus fort et le plus faible parmi les mois non nuls atteint ${formatPct(spreadPct)}. Six mois ne suffisent pas à confirmer une saisonnalité.`,
        recommandation: 'Comparer plusieurs années et vérifier les promotions, ruptures et mois partiels avant de conclure à une saisonnalité.',
        url_action: `/app/${commerceId}/sante/ventes`, metric_value: spreadPct
      });
    }
    const priorAverage = monthVolumes.slice(0, 3).reduce((sum, value) => sum + value, 0) / 3;
    const recentAverage = monthVolumes.slice(3, 6).reduce((sum, value) => sum + value, 0) / 3;
    const growthPct = priorAverage > 0 ? (recentAverage - priorAverage) / priorAverage * 100 : null;
    if (growthPct != null && growthPct > 10) performanceSignals.push({
      alert_key: 'volume_croissance_moyenne_3m', indicateur: 'volume_croissance_3m', niveau: 'information',
      titre: 'Progression durable du volume de ventes',
      description: `Le volume moyen mensuel des trois derniers mois complets progresse de ${formatPct(growthPct)} par rapport aux trois mois précédents. Ce signal porte sur les quantités, pas sur le chiffre d’affaires.`,
      recommandation: 'Comparer les canaux et produits contributeurs, puis vérifier que la progression est répartie et confirmée.',
      url_action: `/app/${commerceId}/sante/ventes`, metric_value: growthPct
    });
  }
  await reconcileSignals(client, commerceId, 'anomalie_ventes', anomalySignals);
  if (financeAllowed) await reconcileSignals(client, commerceId, 'sante_financiere', financialSignals);
  await reconcileSignals(client, commerceId, 'performance_positive', performanceSignals);
  return { anomalies: anomalySignals.length, performances: performanceSignals.length };
}
