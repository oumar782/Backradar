import { Router } from 'express';
import { withTenant } from '../tenant.js';
import { synchronizeOperationalAlerts } from './operations.js';
import { synchronizeSalesDashboardAlerts } from './sales-alerts.js';
import {
  buildCustomerAnalytics,
  buildPeriodComparisons,
  buildProductInsights,
  buildSmartSuggestions,
  buildTimePerformance,
  formatTrendSeries
} from '../analytics-insights.js';

const router = Router();
const MAX_DAYS = 365;

function boundedDays(value, fallback = 30) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) ? Math.min(MAX_DAYS, Math.max(1, parsed)) : fallback;
}

function n(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  return Number(value);
}

function divide(a, b) { return b > 0 ? a / b : null; }

function buildAnalysis(data) {
  const missing = [];
  const revenue = n(data.finance.ca) ?? 0;
  const cogs = n(data.finance.cogs) ?? 0;
  const fixed = n(data.finance.charges_fixes) ?? 0;
  const expenses = n(data.finance.depenses_variables) ?? 0;
  const gross = revenue - cogs;
  const net = gross - fixed - expenses;
  const grossRate = divide(gross, revenue);
  const netRate = divide(net, revenue);
  const fixedRatio = divide(fixed, revenue);
  const expenseRatio = divide(expenses, revenue);
  const days = Math.max(1, Number(data.period_days) || 30);
  const cashEstimate = n(data.finance.encaissements) == null ? null : n(data.finance.encaissements) - (fixed + expenses);
  const transactions = Number(data.sales.transactions) || 0;
  const averageBasket = divide(revenue, transactions);
  const stockValue = n(data.stock.valeur_stock) ?? 0;
  const stockoutRate = divide(Number(data.stock.ruptures) || 0, Number(data.stock.suivis) || 0);
  const lowRate = divide(Number(data.stock.sous_seuil) || 0, Number(data.stock.suivis) || 0);
  const dormantRate = divide(Number(data.stock.dormants) || 0, Number(data.stock.suivis) || 0);
  const repeatRate = n(data.sales.taux_retour_client);
  const growth = n(data.sales.croissance_ca);
  const pendingRate = n(data.sales.taux_ventes_attente);
  const campaignSpend = n(data.marketing.depense) ?? 0;
  const campaignRevenue = n(data.marketing.ca_attribue) ?? 0;
  const roas = divide(campaignRevenue, campaignSpend);
  const activeCampaigns = Number(data.marketing.campagnes_actives) || 0;
  const uncategorizedRate = n(data.expenses.non_categorisees_pct);

  if (n(data.finance.ca) == null) missing.push('ventes payées');
  if (n(data.finance.cogs) == null) missing.push('coût d’achat des produits vendus');
  if (n(data.finance.charges_fixes) == null) missing.push('charges fixes');
  if (n(data.finance.encaissements) == null) missing.push('encaissements');
  missing.push('date de paiement pour mesurer le délai d’encaissement');
  if (data.sales.prior_ca == null) missing.push('historique de ventes comparable');
  if (data.marketing.depense == null) missing.push('dépenses de campagnes');
  if (n(data.marketing.cac) == null) missing.push('nouveaux clients attribués pour calculer le coût d’acquisition');
  missing.push('valeur vie client et durée de vie estimée');
  missing.push('envois et réponses WhatsApp pour mesurer l’engagement');
  if (data.stock.valeur_stock == null) missing.push('valeur du stock');

  const financeScore = (netRate == null ? 0 : netRate >= .15 ? 8 : netRate >= .05 ? 5 : netRate > 0 ? 2 : 0)
    + (fixedRatio == null ? 0 : fixedRatio < .3 ? 6 : fixedRatio < .5 ? 3 : 0)
    + (cashEstimate == null ? 0 : cashEstimate > fixed ? 6 : cashEstimate > fixed / 2 ? 3 : 0)
    + (revenue > 0 && gross > 0 && net >= 0 ? 5 : 0);
  const salesScore = (growth == null ? 0 : growth > .1 ? 6 : growth > 0 ? 4 : growth > -.1 ? 2 : 0)
    + (averageBasket == null ? 0 : 2)
    + (repeatRate == null ? 0 : repeatRate > .3 ? 5 : repeatRate > .15 ? 3 : 0)
    + (n(data.sales.top_client_share) == null ? 0 : data.sales.top_client_share < .3 ? 5 : data.sales.top_client_share < .5 ? 2 : 0);
  const stockScore = (stockoutRate == null ? 0 : stockoutRate === 0 ? 6 : stockoutRate < .05 ? 3 : 0)
    + (Number(data.stock.sous_seuil) === 0 ? 5 : lowRate != null && lowRate < .1 ? 2 : 0)
    + (n(data.stock.rotation) == null ? 0 : data.stock.rotation > 4 ? 5 : data.stock.rotation > 2 ? 3 : 0)
    + (Number(data.stock.expirant_30j) === 0 ? 4 : Number(data.stock.expirant_30j) < 3 ? 2 : 0);
  const marketingScoreRaw = (roas == null ? 0 : roas > 3 ? 5 : roas > 1 ? 3 : 0)
    + (n(data.marketing.ltv_cac) == null ? 0 : data.marketing.ltv_cac > 3 ? 4 : data.marketing.ltv_cac > 1 ? 2 : 0)
    + (activeCampaigns > 0 ? 3 : 0)
    + (Number(data.marketing.campagnes_roi_negatif) === 0 ? 3 : 0);
  const marketingScore = marketingScoreRaw;
  // The current schema has no receipt dates or supplier purchase totals.
  // Do not turn the number of active suppliers into a fake performance score.
  const supplierScore = null;
  missing.push('historique des commandes, achats et réceptions fournisseurs');
  const chargesScore = (fixedRatio == null ? 0 : fixedRatio < .3 ? 4 : fixedRatio < .5 ? 2 : 0)
    + (n(data.expenses.evolution) == null ? 0 : data.expenses.evolution < .05 ? 3 : data.expenses.evolution < .1 ? 1 : 0)
    + (Number(data.expenses.non_categorisees) === 0 ? 3 : 0);
  const scoredPillars = [financeScore, salesScore, stockScore, marketingScore, supplierScore, chargesScore];
  const weights = [25, 20, 20, n(data.marketing.ltv_cac) == null ? 11 : 15, 0, 10];
  const scoreCoverage = weights.reduce((sum, weight, index) => sum + (scoredPillars[index] == null ? 0 : weight), 0);
  const partialScore = financeScore + salesScore + stockScore + marketingScore + chargesScore;

  const scores = {
    finance: { score: financeScore, max: 25 }, ventes: { score: salesScore, max: 20 },
    stocks: { score: stockScore, max: 20 }, marketing: { score: marketingScore, max: 15, coverage: weights[3] },
    fournisseurs: { score: supplierScore, max: 10 }, charges: { score: chargesScore, max: 10 },
  };
  const score = scoreCoverage > 0 ? partialScore / scoreCoverage * 100 : null;
  const alerts = [];
  const addAlert = (level, message, action, metric_name, metric_value) => alerts.push({ level, message, action, metric_name, metric_value });
  if (net < 0) addAlert('red', 'Tu dépenses plus que tu gagnes sur la période.', 'Regarde les charges et dépenses récentes pour trouver le premier levier.', 'Bénéfice net', net);
  const netMarginInputsAvailable = n(data.finance.ca) > 0 && n(data.finance.cogs) != null && n(data.finance.charges_fixes) != null && n(data.finance.depenses_variables) != null;
  if (netMarginInputsAvailable && netRate != null && netRate < .5) addAlert('orange', `La marge nette est de ${(netRate * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % du CA, sous l’objectif de 50 %.`, 'Examiner le coût d’achat, les prix de vente, les dépenses variables et les charges fixes.', 'Marge nette / CA', netRate * 100);
  if (fixedRatio != null && fixedRatio > .5) addAlert('red', 'Tes charges fixes prennent plus de la moitié de tes ventes.', 'Vérifie les postes récurrents et leur fréquence.', 'Charges fixes / ventes', fixedRatio * 100);
  if (growth != null && growth < -.1) addAlert('red', 'Tes ventes reculent nettement par rapport à la période précédente.', 'Regarde quels produits ou canaux expliquent le recul.', 'Évolution des ventes', growth * 100);
  if (pendingRate != null && pendingRate > .2) addAlert('orange', 'Plusieurs ventes restent en attente de paiement.', 'Vérifie leur statut et relance les clients concernés.', 'Ventes en attente', pendingRate * 100);
  if (Number(data.stock.ruptures) > 0) addAlert('red', `${data.stock.ruptures} produit(s) suivi(s) sont en rupture.`, 'Vérifie les ventes récentes et planifie le réapprovisionnement.', 'Produits en rupture', Number(data.stock.ruptures));
  if (Number(data.stock.expirant_30j) > 0) addAlert('orange', `${data.stock.expirant_30j} produit(s) approchent de leur date limite.`, 'Examine les dates enregistrées et prépare leur écoulement.', 'Dates dans les 30 jours', Number(data.stock.expirant_30j));
  if (activeCampaigns === 0) addAlert('orange', 'Aucune campagne n’est active actuellement.', 'Consulte tes campagnes si tu prévois de relancer l’acquisition.', 'Campagnes actives', 0);
  if (roas != null && roas < 2) addAlert('orange', 'Tes campagnes rapportent moins de deux fois leur coût.', 'Compare les campagnes et leurs résultats avant d’ajuster le budget.', 'Retour par unité dépensée', roas);
  if (Number(data.expenses.non_categorisees) > 0) addAlert('orange', `${data.expenses.non_categorisees} dépense(s) n’ont pas de catégorie.`, 'Classe-les pour mieux comprendre où part l’argent.', 'Dépenses sans catégorie', Number(data.expenses.non_categorisees));

  const recommendations = [];
  if (Number(data.stock.sous_seuil) > 0) recommendations.push({ title: 'Vérifie les produits sous leur seuil', description: `${data.stock.sous_seuil} produit(s) suivi(s) demandent une vérification de stock.`, impact_fcfa: null, priority: 1, category: 'stocks', action_label: 'Ouvrir le stock', action_route: 'stock' });
  if (Number(data.expenses.non_categorisees) > 0) recommendations.push({ title: 'Classe les dépenses sans catégorie', description: `${data.expenses.non_categorisees} dépense(s) restent à classer.`, impact_fcfa: null, priority: 2, category: 'charges', action_label: 'Voir les dépenses', action_route: 'depenses' });
  if (Number(data.stock.dormants) > 0) recommendations.push({ title: 'Fais le point sur le stock qui ne bouge pas', description: `${data.stock.dormants} produit(s) en stock n’ont pas été vendus sur la période observée.`, impact_fcfa: null, priority: 3, category: 'stocks', action_label: 'Voir les produits', action_route: 'produits' });
  if (pendingRate != null && pendingRate > .2) recommendations.push({ title: 'Fais le suivi des ventes en attente', description: `${(pendingRate * 100).toFixed(0)} % des ventes sur la période sont encore en attente.`, impact_fcfa: null, priority: 2, category: 'ventes', action_label: 'Voir les ventes', action_route: 'ventes' });

  const previous = n(data.sales.prior_ca);
  const predictionTrend = n(data.predictions.tendance);
  const dailyProfit = net / days;
  const predictions = {
    tendance: predictionTrend,
    tendance_label: predictionTrend == null ? null : predictionTrend > 1.1 ? 'Les ventes récentes accélèrent' : predictionTrend < .9 ? 'Les ventes récentes ralentissent' : 'Les ventes récentes restent stables',
    benefice_j30: n(data.finance.ca) == null ? null : dailyProfit * 30,
    tresorerie_j30: cashEstimate == null ? null : cashEstimate + dailyProfit * 30 - fixed,
  };
  const toFinancePeriodRow = (item, key) => ({
    periode: item[key],
    chiffre_affaires: item.ca,
    encaissements: item.ca,
    transactions: item.transactions,
    cout_produits: item.cogs,
    depenses_variables: item.depenses,
    charges_fixes_estimees: item.charges,
    benefice_net_estime: item.benefice_net
  });
  const top3Months = [...(data.tendances?.mensuelle?.items || [])]
    .filter(m => m.ca > 0 || m.transactions > 0)
    .sort((a, b) => b.benefice_net - a.benefice_net)
    .slice(0, 3)
    .map(m => ({ mois: m.mois, benefice_net_estime: m.benefice_net }));

  const financeKpis = {
    ...data.finance,
    benefice_brut: gross,
    benefice_net: net,
    marge_brute_pct: grossRate == null ? null : grossRate * 100,
    marge_nette_pct: netRate == null ? null : netRate * 100,
    panier_moyen: averageBasket,
    point_mort: grossRate > 0 ? fixed / grossRate : null,
    tresorerie_estimee: cashEstimate,
    ratio_depenses_ca_pct: expenseRatio == null ? null : expenseRatio * 100,
    ratio_charges_fixes_ca_pct: fixedRatio == null ? null : fixedRatio * 100,
    benefice_journalier_moyen: net / days,
    jours_pour_couvrir_charges: net > 0 ? fixed / (net / days) : null,
    total_charges_et_depenses: fixed + expenses + (Number(data.expenses?.fixes_directes) || 0),
    tendance_journaliere: (data.tendances?.journaliere?.items || []).map(item => toFinancePeriodRow(item, 'jour')),
    tendance_hebdomadaire: (data.tendances?.hebdomadaire?.items || []).map(item => toFinancePeriodRow(item, 'semaine')),
    tendance_mensuelle: (data.tendances?.mensuelle?.items || []).map(item => toFinancePeriodRow(item, 'mois')),
    top_3_mois_benefice: top3Months
  };
  const ventesKpis = {
    ...data.sales,
    ventes_par_heure: (data.timePerformance?.par_heure || [])
      .filter(h => h.transactions > 0 || h.ca > 0)
      .map(h => ({ heure: h.label, ca: h.ca, transactions: h.transactions })),
    profils_clients: (data.clientele?.classification || [])
      .filter(c => c.nombre_clients > 0)
      .map(c => ({
        segment: c.label,
        clients: c.nombre_clients,
        chiffre_affaires: c.ca_total,
        ventes: c.panier_moyen > 0 ? Math.round(c.ca_total / c.panier_moyen) : 0
      })),
    cohortes: (data.clientele?.cohortes?.items || []).flatMap(coh =>
      coh.retention
        .filter(r => r.clients_actifs > 0)
        .map(r => {
          const [y, m] = coh.cohorte.split('-').map(Number);
          const periodDate = new Date(Date.UTC(y, m - 1 + r.mois_index, 1));
          return {
            cohorte: coh.cohorte,
            periode: `${periodDate.getUTCFullYear()}-${String(periodDate.getUTCMonth() + 1).padStart(2, '0')}`,
            clients: r.clients_actifs,
            taille_cohorte: coh.taille_cohorte
          };
        })
    )
  };
  const suggestions = buildSmartSuggestions({
    comparaisons: data.comparaisons,
    productInsights: data.productInsights,
    timePerformance: data.timePerformance,
    clientele: data.clientele,
    finance: financeKpis
  });
  return {
    score_global: score,
    score_partiel: partialScore,
    score_couverture_pct: scoreCoverage,
    interpretation: score == null ? 'donnees_insuffisantes' : score >= 80 ? 'excellent' : score >= 60 ? 'sain' : score >= 40 ? 'risque' : score >= 20 ? 'danger' : 'critique',
    scores,
    kpis: {
      finance: financeKpis,
      ventes: ventesKpis,
      stocks: data.stock,
      marketing: { ...data.marketing, roas },
      fournisseurs: data.suppliers,
      charges: data.expenses,
      exploration: data.exploration
    },
    comparaisons: data.comparaisons,
    tendances: data.tendances,
    top_5: {
      produits_par_ca: data.productInsights.top_5_produits.par_ca,
      produits_par_marge: data.productInsights.top_5_produits.par_marge,
      produits_par_quantite: data.productInsights.top_5_produits.par_quantite,
      clients: data.clientele.top_5_clients,
      categories: data.top_categories
    },
    taux_vente_produits: data.productInsights.taux_vente_produits,
    performances_horaires: data.timePerformance,
    clientele: data.clientele,
    suggestions,
    alerts, recommendations, predictions, missing_data: [...new Set(missing)], generated_at: new Date().toISOString(),
    period_days: days,
  };
}

const financialThreatsByMetric = {
  'Bénéfice net': { niveau: 'critique', route: 'sante/finance' },
  'Marge nette / CA': { niveau: 'eleve', route: 'sante/finance' },
  'Charges fixes / ventes': { niveau: 'critique', route: 'charges' },
  'Évolution des ventes': { niveau: 'eleve', route: 'ventes' },
  'Ventes en attente': { niveau: 'moyen', route: 'ventes' },
  'Retour par unité dépensée': { niveau: 'moyen', route: 'campagnes' },
};

export async function synchronizeFinancialHealthAlerts(client, commerceId, analysis) {
  const days = analysis.period_days;
  const signals = (analysis.alerts || []).flatMap(alert => {
    const rule = financialThreatsByMetric[alert.metric_name];
    if (!rule) return [];
    return [{
      indicateur: alert.metric_name,
      niveau: rule.niveau,
      titre: `Risque financier : ${alert.metric_name}`,
      description: `${alert.message} Valeur mesurée : ${Number(alert.metric_value).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} · période : ${days} jours.`,
      recommandation: alert.action,
      url_action: `/app/${commerceId}/${rule.route}`,
      metric_value: alert.metric_value,
    }];
  });
  const activeIndicators = signals.map(signal => signal.indicateur);

  await client.query(
    `UPDATE public.alertes a
     SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,
         date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,
         donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='sante_financiere'
       AND a.donnees_contexte->>'period_days'=$2::text
       AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT (a.donnees_contexte->>'indicateur'=ANY($3::text[]))`,
    [commerceId, days, activeIndicators]
  );

  await client.query(
    `WITH signaux AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(
         indicateur text,niveau text,titre text,description text,recommandation text,url_action text,metric_value numeric
       )
     )
     INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,recommandation,url_action)
     SELECT $1,'sante_financiere',s.niveau::public.niveau_alerte,s.titre,s.description,
       jsonb_build_object('indicateur',s.indicateur,'metric_value',s.metric_value,'period_days',$3::int,'condition_active',true),
       s.recommandation,s.url_action
     FROM signaux s
     WHERE NOT EXISTS(
       SELECT 1 FROM public.alertes a WHERE a.commerce_id=$1 AND a.type_alerte='sante_financiere'
         AND a.donnees_contexte->>'indicateur'=s.indicateur AND a.donnees_contexte->>'period_days'=($3::int)::text
         AND (a.statut::text IN ('nouvelle','vue','en_cours') OR
              (a.statut::text IN ('resolue','ignoree') AND COALESCE(a.donnees_contexte->>'condition_active','true')<>'false'))
     )
     ON CONFLICT DO NOTHING`,
    [commerceId, JSON.stringify(signals), days]
  );
}

export async function synchronizePositivePerformanceAlerts(client, commerceId, analysis) {
  const days = analysis.period_days;
  const finance = analysis.kpis?.finance || {};
  const sales = analysis.kpis?.ventes || {};
  const marketing = analysis.kpis?.marketing || {};
  const signals = [];

  const salesGrowth = Number(sales.croissance_ca);
  if (Number.isFinite(salesGrowth) && salesGrowth >= 0.2) {
    signals.push({
      indicateur: 'croissance_ca', fenetre: 'periode',
      titre: 'Forte progression du chiffre d’affaires',
      description: `Le chiffre d’affaires progresse de ${(salesGrowth * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % par rapport à la période précédente de ${days} jours.`,
      recommandation: 'Repérer les produits et canaux qui tirent cette progression pour consolider ce qui fonctionne.',
      url_action: `/app/${commerceId}/ventes`, metric_value: salesGrowth * 100,
    });
  }

  const net = Number(finance.benefice_net);
  const netMargin = Number(finance.marge_nette_pct);
  if (Number.isFinite(net) && Number.isFinite(netMargin) && net > 0 && netMargin >= 50) {
    signals.push({
      indicateur: 'marge_nette_forte', fenetre: 'periode',
      titre: 'Objectif de marge nette atteint',
      description: `Le bénéfice net est positif et la marge nette atteint ${netMargin.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % du CA, au-dessus de l’objectif de 50 % sur ${days} jours.`,
      recommandation: 'Identifier les produits et décisions qui contribuent à cette marge et suivre leur évolution.',
      url_action: `/app/${commerceId}/sante/finance`, metric_value: netMargin,
    });
  }

  const roas = Number(marketing.roas);
  const spend = Number(marketing.depense);
  if (Number.isFinite(roas) && Number.isFinite(spend) && spend > 0 && roas >= 3) {
    signals.push({
      indicateur: 'roas_eleve', fenetre: 'periode',
      titre: 'Campagnes à rendement élevé',
      description: `Les campagnes attribuent ${roas.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} MAD de chiffre d’affaires par MAD dépensé sur ${days} jours.`,
      recommandation: 'Vérifier les campagnes les plus contributrices avant de reconduire ou d’augmenter leur budget.',
      url_action: `/app/${commerceId}/campagnes`, metric_value: roas,
    });
  }

  const indicators = signals.map(signal => signal.indicateur);
  await client.query(
    `UPDATE public.alertes a
     SET statut=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN 'resolue'::public.statut_alerte ELSE a.statut END,
         date_resolution=CASE WHEN a.statut::text IN ('nouvelle','vue','en_cours') THEN COALESCE(a.date_resolution,now()) ELSE a.date_resolution END,
         donnees_contexte=jsonb_set(a.donnees_contexte,'{condition_active}','false'::jsonb,true),updated_at=now()
     WHERE a.commerce_id=$1 AND a.type_alerte='performance_positive'
       AND a.donnees_contexte->>'period_days'=$2::text AND a.donnees_contexte->>'fenetre'='periode'
       AND a.statut::text IN ('nouvelle','vue','en_cours','resolue','ignoree')
       AND NOT (a.donnees_contexte->>'indicateur'=ANY($3::text[]))`,
    [commerceId, days, indicators]
  );
  await client.query(
    `WITH signaux AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(
         indicateur text,fenetre text,titre text,description text,recommandation text,url_action text,metric_value numeric
       )
     )
     INSERT INTO public.alertes(commerce_id,type_alerte,niveau,titre,description,donnees_contexte,recommandation,url_action)
     SELECT $1,'performance_positive','information'::public.niveau_alerte,s.titre,s.description,
       jsonb_build_object('indicateur',s.indicateur,'fenetre',s.fenetre,'metric_value',s.metric_value,'period_days',$3::int,'condition_active',true),
       s.recommandation,s.url_action
     FROM signaux s
     WHERE NOT EXISTS(
       SELECT 1 FROM public.alertes a WHERE a.commerce_id=$1 AND a.type_alerte='performance_positive'
         AND a.donnees_contexte->>'indicateur'=s.indicateur AND a.donnees_contexte->>'fenetre'=s.fenetre
         AND a.donnees_contexte->>'period_days'=($3::int)::text
         AND (a.statut::text IN ('nouvelle','vue','en_cours') OR
              (a.statut::text IN ('resolue','ignoree') AND COALESCE(a.donnees_contexte->>'condition_active','true')<>'false'))
     )
     ON CONFLICT DO NOTHING`,
    [commerceId, JSON.stringify(signals), days]
  );
}

async function calculate(client, commerceId, days = 30) {
  const result = await client.query(`
    WITH params AS (SELECT $2::int AS days), current_sales AS (
      SELECT v.* FROM public.ventes v, params p
      WHERE v.commerce_id=$1 AND v.date_vente >= current_date-p.days AND v.date_vente < current_date+1
    ), paid AS (SELECT * FROM current_sales WHERE statut IN ('confirmee','payee')),
    prior AS (SELECT COALESCE(sum(v.montant_total_ttc-v.montant_rembourse),0) ca FROM public.ventes v CROSS JOIN params p WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente>=current_date-2*p.days AND v.date_vente<current_date-p.days),
    period_growth AS (SELECT
      COALESCE(sum(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente>=date_trunc('month',current_date)::date),0) mois_actuel,
      COALESCE(sum(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente>=date_trunc('month',current_date)::date-interval '1 month' AND date_vente<date_trunc('month',current_date)::date),0) mois_precedent,
      COALESCE(sum(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente>=date_trunc('week',current_date)::date),0) semaine_actuelle,
      COALESCE(sum(montant_total_ttc-montant_rembourse) FILTER(WHERE date_vente>=date_trunc('week',current_date)::date-7 AND date_vente<date_trunc('week',current_date)::date),0) semaine_precedente
      FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee')),
    returns AS (SELECT count(*)::int nombre,COALESCE(sum(montant_rembourse),0)::numeric montant FROM public.retours_stock WHERE commerce_id=$1 AND created_at>=now()-($2::text||' days')::interval),
    sales_kpi AS (
      SELECT COALESCE(sum(montant_total_ttc-montant_rembourse) FILTER(WHERE statut IN ('confirmee','payee')),0) ca,
        COALESCE(sum(montant_encaisse),0) encaissements, count(*) FILTER(WHERE statut IN ('confirmee','payee'))::int transactions,
        count(*) FILTER(WHERE statut='en_attente')::int en_attente,
        count(*)::int total_ventes,
        count(DISTINCT client_id) FILTER(WHERE client_id IS NOT NULL)::int clients_uniques
      FROM current_sales
    ),
    sales_channels AS (SELECT canal::text canal, sum(montant_total_ttc-montant_rembourse)::numeric ca, count(*)::int transactions FROM paid GROUP BY canal),
    sales_segments AS (SELECT COALESCE(c.segment::text,'non_renseigne') segment, sum(v.montant_total_ttc-v.montant_rembourse)::numeric ca, count(*)::int transactions FROM paid v LEFT JOIN public.clients c ON c.id=v.client_id AND c.commerce_id=v.commerce_id GROUP BY COALESCE(c.segment::text,'non_renseigne')),
    sales_daily AS (SELECT date_vente::text jour, sum(montant_total_ttc-montant_rembourse)::numeric ca, count(*)::int transactions FROM paid GROUP BY date_vente ORDER BY date_vente),
    product_sales AS (SELECT p.id produit_id,p.nom,COALESCE(p.categorie,'Sans catégorie') categorie,COALESCE(p.type_produit,'non_renseigne') type_produit,sum(l.quantite)::int quantite,count(DISTINCT l.vente_id)::int ventes,sum(l.montant_total_ligne)::numeric ca,sum(l.marge_ligne)::numeric marge FROM public.lignes_vente l JOIN paid v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id JOIN public.produits p ON p.id=l.produit_id AND p.commerce_id=l.commerce_id WHERE l.commerce_id=$1 GROUP BY p.id,p.nom,p.categorie,p.type_produit),
    product_categories AS (SELECT COALESCE(p.categorie,'Sans catégorie') categorie,count(*)::int nombre_produits,COALESCE(sum(p.quantite_stock),0)::int unites_en_stock,COALESCE(sum(p.quantite_stock*p.prix_achat),0)::numeric valeur_stock,COALESCE(sum(ps.ca),0)::numeric chiffre_affaires,COALESCE(sum(ps.ventes),0)::int nombre_ventes FROM public.produits p LEFT JOIN product_sales ps ON ps.produit_id=p.id WHERE p.commerce_id=$1 AND p.statut='actif' GROUP BY COALESCE(p.categorie,'Sans catégorie')),
    product_types AS (SELECT COALESCE(p.type_produit,'non_renseigne') type_produit,count(*)::int nombre_produits,COALESCE(sum(p.quantite_stock),0)::int unites_en_stock,COALESCE(sum(p.quantite_stock*p.prix_achat),0)::numeric valeur_stock,COALESCE(sum(ps.ca),0)::numeric chiffre_affaires,COALESCE(sum(ps.ventes),0)::int nombre_ventes FROM public.produits p LEFT JOIN product_sales ps ON ps.produit_id=p.id WHERE p.commerce_id=$1 AND p.statut='actif' GROUP BY COALESCE(p.type_produit,'non_renseigne')),
    expiration_buckets AS (SELECT CASE WHEN date_expiration IS NULL THEN 'Date non renseignée' WHEN date_expiration<current_date THEN 'Expirés' WHEN date_expiration<=current_date+7 THEN '0 à 7 jours' WHEN date_expiration<=current_date+30 THEN '8 à 30 jours' WHEN date_expiration<=current_date+90 THEN '31 à 90 jours' ELSE 'Plus de 90 jours' END echeance,count(*)::int nombre_produits,COALESCE(sum(quantite_stock),0)::int unites_en_stock,COALESCE(sum(quantite_stock*prix_achat),0)::numeric valeur_stock FROM public.produits WHERE commerce_id=$1 AND statut='actif' AND suit_stock GROUP BY 1),
    movement_types AS (SELECT type_mouvement::text type_mouvement,count(*)::int nombre_mouvements,count(DISTINCT produit_id)::int nombre_produits,COALESCE(sum(abs(quantite)),0)::int quantite_mouvementee FROM public.mouvements_stock WHERE commerce_id=$1 AND created_at>=current_date-(SELECT days FROM params) GROUP BY type_mouvement),
    movement_daily AS (SELECT created_at::date::text jour,type_mouvement::text type_mouvement,count(*)::int nombre_mouvements,COALESCE(sum(abs(quantite)),0)::int quantite_mouvementee FROM public.mouvements_stock WHERE commerce_id=$1 AND created_at>=current_date-(SELECT days FROM params) GROUP BY created_at::date,type_mouvement),
    movement_daily_totals AS (SELECT created_at::date::text jour,count(*)::int nombre_mouvements,COALESCE(sum(abs(quantite)),0)::int quantite_mouvementee FROM public.mouvements_stock WHERE commerce_id=$1 AND created_at>=current_date-(SELECT days FROM params) GROUP BY created_at::date),
    ranked_products AS (SELECT *,row_number() OVER(ORDER BY ca DESC) rang,sum(ca) OVER(ORDER BY ca DESC ROWS UNBOUNDED PRECEDING) cumule FROM product_sales),
    charge_categories AS (SELECT COALESCE(categorie,'Sans catégorie') categorie, sum(montant*CASE frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END)::numeric montant_mensuel FROM public.charges WHERE commerce_id=$1 AND statut='active' AND date_debut<=current_date GROUP BY COALESCE(categorie,'Sans catégorie')),
    campaign_rows AS (SELECT cm.id,cm.nom,COALESCE(cm.canal::text,'autre') canal,COALESCE(cm.budget,0)::numeric budget,cm.date_debut::text date_debut,cm.date_fin::text date_fin,cm.objectif,COALESCE(cm.produits_cibles,ARRAY[]::text[]) produits_cibles,COALESCE(cm.segments_cibles,ARRAY[]::text[]) segments_cibles,COALESCE(cm.statut::text,'brouillon') statut,cm.created_at::text created_at,COALESCE(sum(pc.depense),0)::numeric depense,COALESCE(sum(pc.chiffre_affaires_attribue),0)::numeric chiffre_affaires,COALESCE(sum(pc.marge_attribuee),0)::numeric marge,COALESCE(sum(pc.conversions),0)::int conversions,COALESCE(sum(pc.clics),0)::int clics,COALESCE(sum(pc.nouveaux_clients),0)::int nouveaux_clients FROM public.campagnes_marketing cm LEFT JOIN public.performances_campagnes pc ON pc.campagne_id=cm.id AND pc.commerce_id=cm.commerce_id AND pc.date_performance>=current_date-(SELECT days FROM params) WHERE cm.commerce_id=$1 GROUP BY cm.id,cm.nom,cm.canal,cm.budget,cm.date_debut,cm.date_fin,cm.objectif,cm.produits_cibles,cm.segments_cibles,cm.statut,cm.created_at),
    objectives AS (SELECT id,titre,type_objectif,valeur_cible,valeur_actuelle,date_debut,date_fin,CASE WHEN valeur_cible>0 THEN round(valeur_actuelle*100/valeur_cible,1) ELSE NULL END progression_pct FROM public.objectifs WHERE commerce_id=$1 AND statut='en_cours' AND date_debut<=current_date AND date_fin>=current_date),
    paid_cogs AS (SELECT COALESCE(sum(l.quantite*l.prix_unitaire_achat),0) cogs FROM public.lignes_vente l JOIN paid v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1),
    repeat_clients AS (SELECT count(*)::int total, count(*) FILTER(WHERE nb>1)::int recurrents FROM (SELECT v.client_id,count(*) nb FROM public.ventes v,params p WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.client_id IS NOT NULL AND v.date_vente>=current_date-p.days AND v.date_vente<current_date+1 GROUP BY v.client_id) c),
    top_customer AS (SELECT max(part) part FROM (SELECT sum(montant_total_ttc-montant_rembourse)/NULLIF((SELECT sum(montant_total_ttc-montant_rembourse) FROM paid),0) part FROM paid WHERE client_id IS NOT NULL GROUP BY client_id) t),
    stock AS (SELECT count(*) FILTER(WHERE statut='actif' AND suit_stock)::int suivis,
      count(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock=0)::int ruptures,
      count(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock<=seuil_alerte)::int sous_seuil,
      count(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock>2*GREATEST(stock_securite,1))::int surstocks,
      count(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock>0 AND date_expiration<current_date)::int expires,
      count(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock>0 AND date_expiration BETWEEN current_date AND current_date+30)::int expirant_30j,
      count(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock>0 AND COALESCE((SELECT sum(l.quantite) FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=p.commerce_id AND l.produit_id=p.id AND v.statut IN ('confirmee','payee') AND v.date_vente>=current_date-60),0)=0)::int dormants,
      COALESCE(sum(quantite_stock*prix_achat) FILTER(WHERE statut='actif' AND suit_stock),0) valeur_stock,
      COALESCE(sum(GREATEST(quantite_stock-2*GREATEST(stock_securite,1),0)*prix_achat) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock>2*GREATEST(stock_securite,1)),0) valeur_surstock,
      count(*) FILTER(WHERE statut='actif' AND suit_stock AND quantite_stock>=stock_securite)::int stock_securite_respecte,
      (SELECT sum(pv.quantite_stock)::numeric/NULLIF(sum(sv.ventes_jour),0) FROM public.produits pv LEFT JOIN (SELECT l.produit_id,sum(l.quantite)/30.0 ventes_jour FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente>=current_date-30 GROUP BY l.produit_id) sv ON sv.produit_id=pv.id WHERE pv.commerce_id=$1 AND pv.statut='actif' AND pv.suit_stock) jours_couverture,
      (SELECT COALESCE(json_agg(json_build_object('id',id,'nom',nom,'quantite',quantite_stock,'date_expiration',date_expiration)),'[]'::json) FROM public.produits pe WHERE pe.commerce_id=$1 AND pe.statut='actif' AND pe.suit_stock AND pe.quantite_stock>0 AND pe.date_expiration<current_date) produits_expires,
      (SELECT COALESCE(json_agg(json_build_object('id',id,'nom',nom,'quantite',quantite_stock,'date_expiration',date_expiration,'jours_restants',date_expiration-current_date)),'[]'::json) FROM public.produits pe WHERE pe.commerce_id=$1 AND pe.statut='actif' AND pe.suit_stock AND pe.quantite_stock>0 AND pe.date_expiration BETWEEN current_date AND current_date+30) produits_expirant
      FROM public.produits p WHERE commerce_id=$1),
    marketing AS (SELECT COALESCE(sum(pc.depense) FILTER(WHERE pc.id IS NOT NULL),0) depense,
      COALESCE(sum(pc.chiffre_affaires_attribue) FILTER(WHERE pc.id IS NOT NULL),0) ca_attribue,
      COALESCE(sum(pc.nouveaux_clients) FILTER(WHERE pc.id IS NOT NULL),0)::int nouveaux_clients,
      count(DISTINCT cm.id) FILTER(WHERE cm.statut='active' AND (cm.date_fin IS NULL OR cm.date_fin>=current_date))::int campagnes_actives,
      count(DISTINCT cm.id) FILTER(WHERE pc.id IS NOT NULL AND pc.chiffre_affaires_attribue<pc.depense)::int campagnes_roi_negatif
      FROM public.campagnes_marketing cm LEFT JOIN public.performances_campagnes pc ON pc.campagne_id=cm.id AND pc.commerce_id=cm.commerce_id AND pc.date_performance>=current_date-(SELECT days FROM params) WHERE cm.commerce_id=$1),
    expenses AS (SELECT COALESCE(sum(montant) FILTER(WHERE type='variable' AND statut='normal' AND date_depense>=current_date-(SELECT days FROM params)),0) variables,
      COALESCE(sum(montant) FILTER(WHERE type='fixe' AND statut='normal' AND (commentaire IS NULL OR commentaire NOT LIKE 'Paiement de charge %') AND date_depense>=current_date-(SELECT days FROM params)),0) fixes_directes,
      COALESCE(sum(montant) FILTER(WHERE type='variable' AND statut='normal' AND date_depense>=current_date-2*(SELECT days FROM params) AND date_depense<current_date-(SELECT days FROM params)),0) previous,
      count(*) FILTER(WHERE statut='normal' AND categorie IS NULL)::int non_categorisees,
      count(*) FILTER(WHERE statut='normal' AND categorie IS NULL)::int non_categorisees_pct_count,
      count(*) FILTER(WHERE statut='en_attente')::int en_attente
      FROM public.depenses WHERE commerce_id=$1),
    fixed AS (SELECT COALESCE(sum(montant * CASE frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END),0) mensuel FROM public.charges WHERE commerce_id=$1 AND statut='active' AND date_debut<=current_date),
    suppliers AS (SELECT count(*) FILTER(WHERE actif)::int actifs, count(*)::int total FROM public.fournisseurs WHERE commerce_id=$1),
    period_comparison AS (
      SELECT
        COALESCE((SELECT sum(montant_total_ttc-montant_rembourse) FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente>=date_trunc('month',current_date)::date),0) mois_actuel_ca,
        COALESCE((SELECT sum(montant_total_ttc-montant_rembourse) FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente>=date_trunc('month',current_date)::date-interval '1 month' AND date_vente<date_trunc('month',current_date)::date),0) mois_precedent_ca,
        COALESCE((SELECT count(*) FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente>=date_trunc('month',current_date)::date),0)::int mois_actuel_ventes,
        COALESCE((SELECT count(*) FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente>=date_trunc('month',current_date)::date-interval '1 month' AND date_vente<date_trunc('month',current_date)::date),0)::int mois_precedent_ventes,
        COALESCE((SELECT sum(l.quantite*l.prix_unitaire_achat) FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente>=date_trunc('month',current_date)::date),0) mois_actuel_cogs,
        COALESCE((SELECT sum(l.quantite*l.prix_unitaire_achat) FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente>=date_trunc('month',current_date)::date-interval '1 month' AND v.date_vente<date_trunc('month',current_date)::date),0) mois_precedent_cogs,
        COALESCE((SELECT sum(montant) FROM public.depenses WHERE commerce_id=$1 AND statut='normal' AND (commentaire IS NULL OR commentaire NOT LIKE 'Paiement de charge %') AND date_depense>=date_trunc('month',current_date)::date),0) mois_actuel_depenses,
        COALESCE((SELECT sum(montant) FROM public.depenses WHERE commerce_id=$1 AND statut='normal' AND (commentaire IS NULL OR commentaire NOT LIKE 'Paiement de charge %') AND date_depense>=date_trunc('month',current_date)::date-interval '1 month' AND date_depense<date_trunc('month',current_date)::date),0) mois_precedent_depenses,
        COALESCE((SELECT sum(montant * CASE frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END) FROM public.charges WHERE commerce_id=$1 AND statut='active' AND date_debut<=current_date),0) mois_actuel_charges,
        COALESCE((SELECT sum(montant * CASE frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END) FROM public.charges WHERE commerce_id=$1 AND statut='active' AND date_debut<date_trunc('month',current_date)::date),0) mois_precedent_charges,
        COALESCE((SELECT sum(montant_total_ttc-montant_rembourse) FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente>=date_trunc('week',current_date)::date),0) semaine_actuelle_ca,
        COALESCE((SELECT sum(montant_total_ttc-montant_rembourse) FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente>=date_trunc('week',current_date)::date-7 AND date_vente<date_trunc('week',current_date)::date),0) semaine_precedente_ca,
        COALESCE((SELECT count(*) FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente>=date_trunc('week',current_date)::date),0)::int semaine_actuelle_ventes,
        COALESCE((SELECT count(*) FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND date_vente>=date_trunc('week',current_date)::date-7 AND date_vente<date_trunc('week',current_date)::date),0)::int semaine_precedente_ventes,
        COALESCE((SELECT sum(l.quantite*l.prix_unitaire_achat) FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente>=date_trunc('week',current_date)::date),0) semaine_actuelle_cogs,
        COALESCE((SELECT sum(l.quantite*l.prix_unitaire_achat) FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente>=date_trunc('week',current_date)::date-7 AND v.date_vente<date_trunc('week',current_date)::date),0) semaine_precedente_cogs,
        COALESCE((SELECT sum(montant) FROM public.depenses WHERE commerce_id=$1 AND statut='normal' AND (commentaire IS NULL OR commentaire NOT LIKE 'Paiement de charge %') AND date_depense>=date_trunc('week',current_date)::date),0) semaine_actuelle_depenses,
        COALESCE((SELECT sum(montant) FROM public.depenses WHERE commerce_id=$1 AND statut='normal' AND (commentaire IS NULL OR commentaire NOT LIKE 'Paiement de charge %') AND date_depense>=date_trunc('week',current_date)::date-7 AND date_depense<date_trunc('week',current_date)::date),0) semaine_precedente_depenses,
        COALESCE((SELECT sum(montant * CASE frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END) * 7.0/30.0 FROM public.charges WHERE commerce_id=$1 AND statut='active' AND date_debut<=current_date),0) semaine_actuelle_charges,
        COALESCE((SELECT sum(montant * CASE frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END) * 7.0/30.0 FROM public.charges WHERE commerce_id=$1 AND statut='active' AND date_debut<date_trunc('week',current_date)::date),0) semaine_precedente_charges
    ),
    daily_series AS (
      SELECT gs::date::text AS jour,
        COALESCE((SELECT sum(v.montant_total_ttc-v.montant_rembourse) FROM public.ventes v WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente=gs::date),0) ca,
        COALESCE((SELECT count(*) FROM public.ventes v WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente=gs::date),0)::int transactions,
        COALESCE((SELECT sum(l.quantite*l.prix_unitaire_achat) FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND v.date_vente=gs::date),0) cogs,
        COALESCE((SELECT sum(d.montant) FROM public.depenses d WHERE d.commerce_id=$1 AND d.statut='normal' AND (d.commentaire IS NULL OR d.commentaire NOT LIKE 'Paiement de charge %') AND d.date_depense=gs::date),0) depenses,
        COALESCE((SELECT sum(c.montant * CASE c.frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END) / 30.0 FROM public.charges c WHERE c.commerce_id=$1 AND c.statut='active' AND c.date_debut<=gs::date),0) charges
      FROM generate_series(current_date - ($2::int - 1), current_date, interval '1 day') gs
      ORDER BY gs::date
    ),
    weekly_series AS (
      SELECT gs::date::text AS semaine,
        COALESCE((SELECT sum(v.montant_total_ttc-v.montant_rembourse) FROM public.ventes v WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND date_trunc('week',v.date_vente)::date=gs::date),0) ca,
        COALESCE((SELECT count(*) FROM public.ventes v WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND date_trunc('week',v.date_vente)::date=gs::date),0)::int transactions,
        COALESCE((SELECT sum(l.quantite*l.prix_unitaire_achat) FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND date_trunc('week',v.date_vente)::date=gs::date),0) cogs,
        COALESCE((SELECT sum(d.montant) FROM public.depenses d WHERE d.commerce_id=$1 AND d.statut='normal' AND (d.commentaire IS NULL OR d.commentaire NOT LIKE 'Paiement de charge %') AND date_trunc('week',d.date_depense)::date=gs::date),0) depenses,
        COALESCE((SELECT sum(c.montant * CASE c.frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END) * 7.0/30.0 FROM public.charges c WHERE c.commerce_id=$1 AND c.statut='active' AND c.date_debut<=gs::date+6),0) charges
      FROM generate_series(date_trunc('week',current_date)::date - 77, date_trunc('week',current_date)::date, interval '7 days') gs
      ORDER BY gs::date
    ),
    monthly_series AS (
      SELECT to_char(gs::date, 'YYYY-MM') AS mois,
        COALESCE((SELECT sum(v.montant_total_ttc-v.montant_rembourse) FROM public.ventes v WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND date_trunc('month',v.date_vente)::date=gs::date),0) ca,
        COALESCE((SELECT count(*) FROM public.ventes v WHERE v.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND date_trunc('month',v.date_vente)::date=gs::date),0)::int transactions,
        COALESCE((SELECT sum(l.quantite*l.prix_unitaire_achat) FROM public.lignes_vente l JOIN public.ventes v ON v.id=l.vente_id AND v.commerce_id=l.commerce_id WHERE l.commerce_id=$1 AND v.statut IN ('confirmee','payee') AND date_trunc('month',v.date_vente)::date=gs::date),0) cogs,
        COALESCE((SELECT sum(d.montant) FROM public.depenses d WHERE d.commerce_id=$1 AND d.statut='normal' AND (d.commentaire IS NULL OR d.commentaire NOT LIKE 'Paiement de charge %') AND date_trunc('month',d.date_depense)::date=gs::date),0) depenses,
        COALESCE((SELECT sum(c.montant * CASE c.frequence WHEN 'hebdomadaire' THEN 4.345 WHEN 'trimestriel' THEN 1.0/3 WHEN 'annuel' THEN 1.0/12 ELSE 1 END) FROM public.charges c WHERE c.commerce_id=$1 AND c.statut='active' AND c.date_debut<=(gs::date + interval '1 month' - interval '1 day')::date),0) charges
      FROM generate_series((date_trunc('month',current_date) - interval '11 months')::date, date_trunc('month',current_date)::date, interval '1 month') gs
      ORDER BY gs::date
    ),
    hourly_sales AS (
      SELECT EXTRACT(HOUR FROM heure_vente)::int AS heure, count(*)::int AS transactions, COALESCE(sum(montant_total_ttc-montant_rembourse),0)::numeric AS ca
      FROM paid WHERE heure_vente IS NOT NULL GROUP BY 1 ORDER BY 1
    ),
    weekday_sales AS (
      SELECT EXTRACT(ISODOW FROM date_vente)::int AS jour_index, count(*)::int AS transactions, COALESCE(sum(montant_total_ttc-montant_rembourse),0)::numeric AS ca
      FROM paid GROUP BY 1 ORDER BY 1
    ),
    all_products_sales AS (
      SELECT p.id AS produit_id, p.nom, COALESCE(p.categorie,'Sans catégorie') AS categorie, COALESCE(p.quantite_stock,0)::int AS quantite_stock,
        COALESCE(ps.quantite,0)::int AS quantite_vendue, COALESCE(ps.ventes,0)::int AS ventes, COALESCE(ps.ca,0)::numeric AS ca, COALESCE(ps.marge,0)::numeric AS marge
      FROM public.produits p LEFT JOIN product_sales ps ON ps.produit_id=p.id
      WHERE p.commerce_id=$1 AND COALESCE(p.statut::text,'actif') NOT IN ('inactif','archive')
    ),
    client_rfm AS (
      SELECT c.id, COALESCE(NULLIF(trim(concat_ws(' ', c.prenom, c.nom)), ''), 'Client #' || c.id::text) AS nom_complet, COALESCE(c.segment::text,'non_renseigne') AS segment,
        (current_date - c.created_at::date)::int AS jours_inscription,
        count(v.id)::int AS nb_achats,
        COALESCE(sum(v.montant_total_ttc-v.montant_rembourse),0)::numeric AS total_depense,
        min(v.date_vente)::text AS premier_achat,
        max(v.date_vente)::text AS dernier_achat,
        CASE WHEN max(v.date_vente) IS NOT NULL THEN (current_date - max(v.date_vente))::int ELSE NULL END AS jours_inactivite
      FROM public.clients c
      LEFT JOIN public.ventes v ON v.client_id=c.id AND v.commerce_id=c.commerce_id AND v.statut IN ('confirmee','payee')
      WHERE c.commerce_id=$1
      GROUP BY c.id, c.prenom, c.nom, c.segment, c.created_at
    ),
    first_purchase AS (
      SELECT client_id, date_trunc('month', min(date_vente))::date AS cohorte_mois
      FROM public.ventes WHERE commerce_id=$1 AND statut IN ('confirmee','payee') AND client_id IS NOT NULL
      GROUP BY client_id
    ),
    recent_cohorts AS (
      SELECT DISTINCT cohorte_mois FROM first_purchase ORDER BY cohorte_mois DESC LIMIT 6
    ),
    cohort_sizes AS (
      SELECT to_char(fp.cohorte_mois, 'YYYY-MM') AS cohorte, count(*)::int AS taille_cohorte
      FROM first_purchase fp JOIN recent_cohorts rc ON rc.cohorte_mois=fp.cohorte_mois
      GROUP BY fp.cohorte_mois
    ),
    cohort_activity AS (
      SELECT to_char(fp.cohorte_mois, 'YYYY-MM') AS cohorte,
        ((EXTRACT(YEAR FROM age(date_trunc('month', v.date_vente)::date, fp.cohorte_mois)) * 12) + EXTRACT(MONTH FROM age(date_trunc('month', v.date_vente)::date, fp.cohorte_mois)))::int AS mois_index,
        count(DISTINCT v.client_id)::int AS clients_actifs,
        COALESCE(sum(v.montant_total_ttc-v.montant_rembourse),0)::numeric AS ca
      FROM first_purchase fp
      JOIN recent_cohorts rc ON rc.cohorte_mois=fp.cohorte_mois
      JOIN public.ventes v ON v.client_id=fp.client_id AND v.commerce_id=$1 AND v.statut IN ('confirmee','payee')
      WHERE v.date_vente >= fp.cohorte_mois
      GROUP BY fp.cohorte_mois, 2
      HAVING ((EXTRACT(YEAR FROM age(date_trunc('month', v.date_vente)::date, fp.cohorte_mois)) * 12) + EXTRACT(MONTH FROM age(date_trunc('month', v.date_vente)::date, fp.cohorte_mois)))::int BETWEEN 0 AND 5
    )
    SELECT (SELECT row_to_json(sales_kpi) FROM sales_kpi) sales,
      (SELECT row_to_json(paid_cogs) FROM paid_cogs) finance_cogs,
      (SELECT row_to_json(prior) FROM prior) prior,
      (SELECT row_to_json(repeat_clients) FROM repeat_clients) repeat_clients,
      (SELECT row_to_json(top_customer) FROM top_customer) top_customer,
      (SELECT json_build_object('channels',COALESCE((SELECT json_agg(sales_channels) FROM sales_channels),'[]'::json),'segments',COALESCE((SELECT json_agg(sales_segments) FROM sales_segments),'[]'::json),'daily',COALESCE((SELECT json_agg(sales_daily ORDER BY jour) FROM sales_daily),'[]'::json),'top_products',COALESCE((SELECT json_agg(ranked_products ORDER BY rang) FROM ranked_products WHERE rang<=5),'[]'::json),'charge_categories',COALESCE((SELECT json_agg(charge_categories ORDER BY montant_mensuel DESC) FROM charge_categories),'[]'::json),'campaigns',COALESCE((SELECT json_agg(campaign_rows ORDER BY chiffre_affaires DESC) FROM campaign_rows),'[]'::json),'objectives',COALESCE((SELECT json_agg(objectives) FROM objectives),'[]'::json),'product_categories',COALESCE((SELECT json_agg(product_categories ORDER BY chiffre_affaires DESC) FROM product_categories),'[]'::json),'product_types',COALESCE((SELECT json_agg(product_types ORDER BY nombre_produits DESC) FROM product_types),'[]'::json),'expiration_buckets',COALESCE((SELECT json_agg(expiration_buckets ORDER BY CASE echeance WHEN 'Expirés' THEN 1 WHEN '0 à 7 jours' THEN 2 WHEN '8 à 30 jours' THEN 3 WHEN '31 à 90 jours' THEN 4 WHEN 'Plus de 90 jours' THEN 5 ELSE 6 END) FROM expiration_buckets),'[]'::json),'movement_types',COALESCE((SELECT json_agg(movement_types ORDER BY nombre_mouvements DESC) FROM movement_types),'[]'::json),'movement_daily',COALESCE((SELECT json_agg(movement_daily ORDER BY jour,type_mouvement) FROM movement_daily),'[]'::json),'movement_daily_totals',COALESCE((SELECT json_agg(movement_daily_totals ORDER BY jour) FROM movement_daily_totals),'[]'::json),'sales_by_product',COALESCE((SELECT json_agg(ranked_products ORDER BY ca DESC) FROM ranked_products),'[]'::json))) detail_data,
      (SELECT row_to_json(period_growth) FROM period_growth) period_growth,
      (SELECT row_to_json(returns) FROM returns) returns,
      (SELECT row_to_json(stock) FROM stock) stock,
      (SELECT row_to_json(marketing) FROM marketing) marketing,
      (SELECT row_to_json(expenses) FROM expenses) expenses,
      (SELECT row_to_json(fixed) FROM fixed) fixed,
      (SELECT row_to_json(suppliers) FROM suppliers) suppliers,
      (SELECT row_to_json(period_comparison) FROM period_comparison) period_comparison,
      (SELECT json_build_object(
        'daily_series', COALESCE((SELECT json_agg(daily_series) FROM daily_series),'[]'::json),
        'weekly_series', COALESCE((SELECT json_agg(weekly_series) FROM weekly_series),'[]'::json),
        'monthly_series', COALESCE((SELECT json_agg(monthly_series) FROM monthly_series),'[]'::json),
        'hourly_sales', COALESCE((SELECT json_agg(hourly_sales) FROM hourly_sales),'[]'::json),
        'weekday_sales', COALESCE((SELECT json_agg(weekday_sales) FROM weekday_sales),'[]'::json),
        'all_products_sales', COALESCE((SELECT json_agg(all_products_sales) FROM all_products_sales),'[]'::json),
        'client_rfm', COALESCE((SELECT json_agg(client_rfm) FROM client_rfm),'[]'::json),
        'cohort_sizes', COALESCE((SELECT json_agg(cohort_sizes) FROM cohort_sizes),'[]'::json),
        'cohort_activity', COALESCE((SELECT json_agg(cohort_activity) FROM cohort_activity),'[]'::json)
      )) sante_finance_raw
  `, [commerceId, days]);
  const row = result.rows[0];
  const sales = row.sales;
  const currentCa = Number(sales.ca);
  const priorCa = Number(row.prior.ca);
  const variableExpenses = Number(row.expenses.variables);
  const monthlyFixedCharges = Number(row.fixed.mensuel);
  const fixedCharges = monthlyFixedCharges * days / 30;
  const currentGrowth = priorCa > 0 ? (currentCa - priorCa) / priorCa : null;
  const repeat = Number(row.repeat_clients.total) > 0 ? Number(row.repeat_clients.recurrents) / Number(row.repeat_clients.total) : null;
  const stockoutValue = Number(row.stock.ruptures);
  const stockCount = Number(row.stock.suivis);
  const spending = row.marketing.depense == null ? null : Number(row.marketing.depense);
  const spendPrevious = Number(row.expenses.previous || 0);
  const encaissements = Number(sales.encaissements);
  const trend = currentCa > 0 && priorCa > 0 ? (currentCa / days) / (priorCa / days) : null;
  const rawSf = row.sante_finance_raw || {};
  const comparaisons = buildPeriodComparisons(row.period_comparison);
  const tendances = {
    journaliere: formatTrendSeries(rawSf.daily_series, 'jour'),
    hebdomadaire: formatTrendSeries(rawSf.weekly_series, 'semaine'),
    mensuelle: formatTrendSeries(rawSf.monthly_series, 'mois')
  };
  const productInsights = buildProductInsights(rawSf.all_products_sales, currentCa, days);
  const timePerformance = buildTimePerformance(rawSf.hourly_sales, rawSf.weekday_sales, row.detail_data.channels, currentCa);
  const clientele = buildCustomerAnalytics(rawSf.client_rfm, rawSf.cohort_sizes, rawSf.cohort_activity);
  const topCategories = (row.detail_data.product_categories || []).slice(0, 5);
  return buildAnalysis({
    period_days: days,
    finance: { ca: sales.ca, cogs: row.finance_cogs.cogs, charges_fixes: fixedCharges, depenses_variables: variableExpenses, encaissements },
    sales: { ...sales, croissance_ca: currentGrowth, croissance_mois: Number(row.period_growth.mois_precedent) > 0 ? (Number(row.period_growth.mois_actuel)-Number(row.period_growth.mois_precedent))/Number(row.period_growth.mois_precedent) : null, croissance_semaine: Number(row.period_growth.semaine_precedente) > 0 ? (Number(row.period_growth.semaine_actuelle)-Number(row.period_growth.semaine_precedente))/Number(row.period_growth.semaine_precedente) : null, remboursements: Number(row.returns.montant), nombre_retours: Number(row.returns.nombre), taux_retour_ventes: Number(sales.transactions) ? Number(row.returns.nombre)/Number(sales.transactions) : null, prior_ca: priorCa, taux_retour_client: repeat, taux_ventes_attente: Number(sales.total_ventes) ? Number(sales.en_attente) / Number(sales.total_ventes) : null, top_client_share: row.top_customer.part == null ? null : Number(row.top_customer.part), frequence_vente_jour: Number(sales.transactions) / days, canaux: row.detail_data.channels, segments: row.detail_data.segments, ventes_journalieres: row.detail_data.daily, top_produits: row.detail_data.top_products.map((product) => ({ ...product, part_ca_pct: currentCa > 0 ? Number(product.ca) / currentCa * 100 : null, cumul_ca_pct: currentCa > 0 ? Number(product.cumule) / currentCa * 100 : null })), panier_moyen_client: Number(sales.clients_uniques) ? currentCa / Number(sales.clients_uniques) : null },
    exploration: { par_categorie: row.detail_data.product_categories, par_type: row.detail_data.product_types, par_expiration: row.detail_data.expiration_buckets, par_mouvement: row.detail_data.movement_types, mouvements_journaliers: row.detail_data.movement_daily_totals, mouvements_par_jour_et_type: row.detail_data.movement_daily, ventes_par_produit: row.detail_data.sales_by_product.map((product) => ({ produit_id: product.produit_id, nom: product.nom, categorie: product.categorie, quantite: product.quantite, ventes: product.ventes, chiffre_affaires: product.ca, marge: product.marge, part_ca_pct: currentCa > 0 ? Number(product.ca) / currentCa * 100 : null })) },
    stock: { ...row.stock, rotation: stockCount && Number(row.stock.valeur_stock) > 0 ? Number(row.finance_cogs.cogs) * 365 / days / Number(row.stock.valeur_stock) : null, taux_sous_seuil: stockCount ? Number(row.stock.sous_seuil) / stockCount : null, taux_surstock: stockCount ? Number(row.stock.surstocks) / stockCount : null, valeur_surstock: Number(row.stock.valeur_surstock), taux_securite_respecte: stockCount ? Number(row.stock.stock_securite_respecte) / stockCount : null, jours_de_stock: row.stock.jours_couverture == null ? null : Number(row.stock.jours_couverture) },
    marketing: { ...row.marketing, depense: spending, ca_attribue: Number(row.marketing.ca_attribue), cac: Number(row.marketing.nouveaux_clients) > 0 ? Number(row.marketing.depense) / Number(row.marketing.nouveaux_clients) : null, ltv_cac: null, campagnes: row.detail_data.campaigns.map((campaign) => ({ ...campaign, roas: Number(campaign.depense) > 0 ? Number(campaign.chiffre_affaires) / Number(campaign.depense) : null, roi_pct: Number(campaign.depense) > 0 ? (Number(campaign.chiffre_affaires) - Number(campaign.depense)) / Number(campaign.depense) * 100 : null, cac: Number(campaign.nouveaux_clients) > 0 ? Number(campaign.depense) / Number(campaign.nouveaux_clients) : null, conversion_pct: Number(campaign.clics) > 0 ? Number(campaign.conversions) / Number(campaign.clics) * 100 : null })), part_ca_pct: currentCa > 0 ? Number(row.marketing.ca_attribue) / currentCa * 100 : null },
    suppliers: { ...row.suppliers, concentration: null, punctuality: null, ruptures: null },
    expenses: { ...row.expenses, evolution: spendPrevious > 0 ? (variableExpenses-spendPrevious)/spendPrevious : null, non_categorisees_pct: Number(row.expenses.non_categorisees) ? 100 : 0, charges_mensuelles: monthlyFixedCharges, repartition_charges: row.detail_data.charge_categories, objectifs: row.detail_data.objectives },
    predictions: { tendance: trend },
    comparaisons,
    tendances,
    productInsights,
    timePerformance,
    clientele,
    top_categories: topCategories
  });
}

async function saveDailySnapshot(client, commerceId, analysis) {
  const s = analysis.scores;
  await client.query(`INSERT INTO public.analytics_snapshots(commerce_id,snapshot_date,score_global,score_finance,score_ventes,score_stocks,score_marketing,score_fournisseurs,score_charges,alerts,kpis)
    VALUES($1,current_date,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)
    ON CONFLICT(commerce_id,snapshot_date) DO UPDATE SET score_global=EXCLUDED.score_global,score_finance=EXCLUDED.score_finance,score_ventes=EXCLUDED.score_ventes,score_stocks=EXCLUDED.score_stocks,score_marketing=EXCLUDED.score_marketing,score_fournisseurs=EXCLUDED.score_fournisseurs,score_charges=EXCLUDED.score_charges,alerts=EXCLUDED.alerts,kpis=EXCLUDED.kpis`, [commerceId,analysis.score_global,s.finance.score,s.ventes.score,s.stocks.score,s.marketing.score,s.fournisseurs.score,s.charges.score,JSON.stringify(analysis.alerts),JSON.stringify(analysis.kpis)]);
}

async function trySaveSnapshot(client, commerceId, analysis) {
  await client.query('SAVEPOINT analytics_snapshot');
  try {
    await saveDailySnapshot(client, commerceId, analysis);
    return true;
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT analytics_snapshot').catch(() => {});
    if (error.code !== '42501') throw error;
    return false;
  }
}

router.get('/:commerceId/analytics/overview', withTenant([], async ({ client, commerceId, role }, req) => {
  await synchronizeOperationalAlerts(client, commerceId, { financeAllowed: ['proprietaire','gerant','comptable'].includes(role) });
  const days = boundedDays(req.query.days);
  const body = await calculate(client, commerceId, days);
  await synchronizeSalesDashboardAlerts(client, commerceId, { financeAllowed: ['proprietaire','gerant','comptable'].includes(role) });
  if (['proprietaire','gerant','comptable'].includes(role)) {
    await synchronizeFinancialHealthAlerts(client, commerceId, body);
    await synchronizePositivePerformanceAlerts(client, commerceId, body);
  }
  console.log('[ANALYTICS overview]', {
    commerceId,
    days,
    ca: body.kpis?.finance?.ca,
    monthlyPts: body.tendances?.mensuelle?.items?.length,
    products: body.taux_vente_produits?.length
  });
  const dailySnapshot = days === 30 ? body : await calculate(client, commerceId, 30);
  body.history_available = await trySaveSnapshot(client, commerceId, dailySnapshot);
  if (!body.history_available) {
    body.missing_data.push('droits de lecture et d’écriture de l’historique analytique');
  }
  return { success: true, data: body };
}));

router.get('/:commerceId/analytics/history', withTenant([], async ({ client, commerceId }, req) => {
  const days = boundedDays(req.query.days, 30);
  await client.query('SAVEPOINT analytics_history');
  try {
    const result = await client.query(`SELECT snapshot_date,score_global,score_finance,score_ventes,score_stocks,score_marketing,score_fournisseurs,score_charges,kpis FROM public.analytics_snapshots WHERE commerce_id=$1 AND snapshot_date>=current_date-$2::int+1 ORDER BY snapshot_date`, [commerceId, days]);
    return { success: true, data: { items: result.rows, days, history_available: true, missing_data: result.rows.length ? [] : ['historique quotidien en cours de constitution'] } };
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT analytics_history').catch(() => {});
    if (error.code !== '42501') throw error;
    return { success: true, data: { items: [], days, history_available: false, missing_data: ['droits de lecture sur l’historique analytique'] } };
  }
}));

router.post('/:commerceId/analytics/recalculate', withTenant([], async ({ client, commerceId, role }) => {
  await synchronizeOperationalAlerts(client, commerceId, { financeAllowed: ['proprietaire','gerant','comptable'].includes(role) });
  const analysis = await calculate(client, commerceId);
  if (['proprietaire','gerant','comptable'].includes(role)) {
    await synchronizeFinancialHealthAlerts(client, commerceId, analysis);
    await synchronizePositivePerformanceAlerts(client, commerceId, analysis);
  }
  analysis.history_available = await trySaveSnapshot(client, commerceId, analysis);
  if (!analysis.history_available) {
    analysis.missing_data.push('droits de lecture et d’écriture de l’historique analytique');
  }
  return { success: true, data: analysis };
}));

router.get('/:commerceId/analytics/sante-finance', withTenant([], async ({ client, commerceId, role }, req) => {
  await synchronizeOperationalAlerts(client, commerceId, { financeAllowed: ['proprietaire','gerant','comptable'].includes(role) });
  const analysis = await calculate(client, commerceId, boundedDays(req.query.days));
  await synchronizeSalesDashboardAlerts(client, commerceId, { financeAllowed: ['proprietaire','gerant','comptable'].includes(role) });
  if (['proprietaire','gerant','comptable'].includes(role)) {
    await synchronizeFinancialHealthAlerts(client, commerceId, analysis);
    await synchronizePositivePerformanceAlerts(client, commerceId, analysis);
  }
  return {
    success: true,
    data: {
      score_global: analysis.score_global,
      interpretation: analysis.interpretation,
      scores: analysis.scores,
      finance: analysis.kpis.finance,
      comparaisons: analysis.comparaisons,
      tendances: analysis.tendances,
      top_5: analysis.top_5,
      taux_vente_produits: analysis.taux_vente_produits,
      performances_horaires: analysis.performances_horaires,
      clientele: analysis.clientele,
      suggestions: analysis.suggestions,
      alerts: analysis.alerts,
      recommendations: analysis.recommendations,
      predictions: analysis.predictions,
      period_days: analysis.period_days,
      generated_at: analysis.generated_at
    }
  };
}));

for (const pillar of ['finance','ventes','stocks','marketing','fournisseurs','charges','exploration','croisements','predictions','alerts','recommendations']) {
  router.get(`/:commerceId/analytics/${pillar}`, withTenant([], async ({ client, commerceId, role }, req) => {
    if (pillar === 'finance' || pillar === 'alerts') await synchronizeOperationalAlerts(client, commerceId, { financeAllowed: ['proprietaire','gerant','comptable'].includes(role) });
    const analysis = await calculate(client, commerceId, boundedDays(req.query.days));
    if (pillar === 'ventes' || pillar === 'alerts') await synchronizeSalesDashboardAlerts(client, commerceId, { financeAllowed: ['proprietaire','gerant','comptable'].includes(role) });
    if ((pillar === 'finance' || pillar === 'alerts') && ['proprietaire','gerant','comptable'].includes(role)) {
      await synchronizeFinancialHealthAlerts(client, commerceId, analysis);
      await synchronizePositivePerformanceAlerts(client, commerceId, analysis);
    }
    if (pillar === 'alerts') return { success: true, data: { items: analysis.alerts, generated_at: analysis.generated_at } };
    if (pillar === 'recommendations') return { success: true, data: { items: analysis.recommendations, generated_at: analysis.generated_at } };
    const key = pillar === 'predictions' ? 'predictions' : pillar === 'croisements' ? 'alerts' : pillar;
    return {
      success: true,
      data: {
        kpis: analysis.kpis[key] || {},
        score: analysis.scores[pillar]?.score ?? null,
        score_max: analysis.scores[pillar]?.max ?? null,
        alerts: analysis.alerts.filter(a => pillar === 'croisements' || a.metric_name),
        recommendations: analysis.recommendations.filter(r => !r.category || r.category === pillar),
        ...(pillar === 'finance' ? {
          comparaisons: analysis.comparaisons,
          tendances: analysis.tendances,
          top_5: analysis.top_5,
          taux_vente_produits: analysis.taux_vente_produits,
          performances_horaires: analysis.performances_horaires,
          clientele: analysis.clientele,
          suggestions: analysis.suggestions
        } : {}),
        chart_data: {},
        missing_data: analysis.missing_data,
        generated_at: analysis.generated_at
      }
    };
  }));
}

export default router;
