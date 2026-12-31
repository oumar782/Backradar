const WEEKDAY_NAMES = ['', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

function num(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Compute comparison metrics and direction status between a current and previous value.
 */
export function buildComparison(actuel, precedent, { inverse = false } = {}) {
  const current = num(actuel, 0);
  const previous = num(precedent, 0);
  const delta = current - previous;
  const evolutionPct = previous > 0 ? (delta / previous) * 100 : null;

  let statut = 'donnees_insuffisantes';
  if (previous > 0 || current > 0) {
    if (previous === 0) {
      statut = current > 0 ? (inverse ? 'baisse' : 'croissance') : 'stable';
    } else if (Math.abs(delta / previous) < 0.01) {
      statut = 'stable';
    } else if (delta > 0) {
      statut = inverse ? 'baisse' : 'croissance';
    } else {
      statut = inverse ? 'croissance' : 'baisse';
    }
  }

  return {
    actuel: current,
    precedent: previous,
    delta,
    evolution_pct: evolutionPct,
    statut,
    tendance: delta > 0 ? 'hausse' : delta < 0 ? 'baisse' : 'stable'
  };
}

/**
 * Enrich a time-series array (daily, weekly, or monthly) with gross and net profit and basket size.
 */
export function formatTrendSeries(rows, periodKey) {
  const items = (rows || []).map(row => {
    const ca = num(row.ca);
    const cogs = num(row.cogs);
    const depenses = num(row.depenses);
    const charges = num(row.charges);
    const transactions = Math.trunc(num(row.transactions));
    const beneficeBrut = ca - cogs;
    const totalCouts = depenses + charges;
    const beneficeNet = beneficeBrut - totalCouts;
    return {
      [periodKey]: row[periodKey],
      ca,
      cogs,
      depenses,
      charges,
      total_couts: totalCouts,
      benefice_brut: beneficeBrut,
      benefice_net: beneficeNet,
      transactions,
      panier_moyen: transactions > 0 ? ca / transactions : 0
    };
  });

  const last = items.at(-1);
  const prev = items.length >= 2 ? items.at(-2) : null;

  const summarize = (field, inverse = false) =>
    prev ? buildComparison(last[field], prev[field], { inverse }) : buildComparison(last?.[field] ?? 0, 0, { inverse });

  return {
    items,
    resumes: {
      ca: summarize('ca'),
      depenses: summarize('depenses', true),
      charges: summarize('charges', true),
      benefice_net: summarize('benefice_net')
    }
  };
}

/**
 * Build current vs previous month and week comparisons across key financial indicators.
 */
export function buildPeriodComparisons(periodStats) {
  const s = periodStats || {};
  const monthBasketCurr = num(s.mois_actuel_ventes) > 0 ? num(s.mois_actuel_ca) / num(s.mois_actuel_ventes) : 0;
  const monthBasketPrev = num(s.mois_precedent_ventes) > 0 ? num(s.mois_precedent_ca) / num(s.mois_precedent_ventes) : 0;
  const weekBasketCurr = num(s.semaine_actuelle_ventes) > 0 ? num(s.semaine_actuelle_ca) / num(s.semaine_actuelle_ventes) : 0;
  const weekBasketPrev = num(s.semaine_precedente_ventes) > 0 ? num(s.semaine_precedente_ca) / num(s.semaine_precedente_ventes) : 0;

  const monthProfitCurr = num(s.mois_actuel_ca) - num(s.mois_actuel_cogs) - num(s.mois_actuel_depenses) - num(s.mois_actuel_charges);
  const monthProfitPrev = num(s.mois_precedent_ca) - num(s.mois_precedent_cogs) - num(s.mois_precedent_depenses) - num(s.mois_precedent_charges);
  const weekProfitCurr = num(s.semaine_actuelle_ca) - num(s.semaine_actuelle_cogs) - num(s.semaine_actuelle_depenses) - num(s.semaine_actuelle_charges);
  const weekProfitPrev = num(s.semaine_precedente_ca) - num(s.semaine_precedente_cogs) - num(s.semaine_precedente_depenses) - num(s.semaine_precedente_charges);

  const caMois = buildComparison(s.mois_actuel_ca, s.mois_precedent_ca);
  const caSemaine = buildComparison(s.semaine_actuelle_ca, s.semaine_precedente_ca);

  return {
    mois: {
      label: 'Mois en cours vs mois précédent',
      statut_croissance_ca: caMois.statut,
      ca: caMois,
      ventes: buildComparison(s.mois_actuel_ventes, s.mois_precedent_ventes),
      panier_moyen: buildComparison(monthBasketCurr, monthBasketPrev),
      depenses: buildComparison(s.mois_actuel_depenses, s.mois_precedent_depenses, { inverse: true }),
      charges: buildComparison(s.mois_actuel_charges, s.mois_precedent_charges, { inverse: true }),
      benefice_net: buildComparison(monthProfitCurr, monthProfitPrev)
    },
    semaine: {
      label: 'Semaine en cours vs semaine précédente',
      statut_croissance_ca: caSemaine.statut,
      ca: caSemaine,
      ventes: buildComparison(s.semaine_actuelle_ventes, s.semaine_precedente_ventes),
      panier_moyen: buildComparison(weekBasketCurr, weekBasketPrev),
      depenses: buildComparison(s.semaine_actuelle_depenses, s.semaine_precedente_depenses, { inverse: true }),
      charges: buildComparison(s.semaine_actuelle_charges, s.semaine_precedente_charges, { inverse: true }),
      benefice_net: buildComparison(weekProfitCurr, weekProfitPrev)
    }
  };
}

/**
 * Compute per-product sales rates and top-5 rankings across revenue, margin, volume, categories, and customers.
 */
export function buildProductInsights(productRows, totalRevenue, days) {
  const safeDays = Math.max(1, num(days, 30));
  const totalQty = (productRows || []).reduce((sum, item) => sum + num(item.quantite_vendue), 0);

  const enriched = (productRows || []).map(row => {
    const ca = num(row.ca);
    const marge = num(row.marge);
    const qty = Math.trunc(num(row.quantite_vendue));
    const stock = Math.trunc(num(row.quantite_stock));
    const denom = qty + Math.max(0, stock);
    return {
      produit_id: row.produit_id,
      nom: row.nom,
      categorie: row.categorie || 'Sans catégorie',
      quantite_stock: stock,
      quantite_vendue: qty,
      ventes: Math.trunc(num(row.ventes)),
      ca,
      marge,
      marge_pct: ca > 0 ? (marge / ca) * 100 : null,
      part_ca_pct: totalRevenue > 0 ? (ca / totalRevenue) * 100 : 0,
      part_quantite_pct: totalQty > 0 ? (qty / totalQty) * 100 : 0,
      taux_vente_jour: qty / safeDays,
      taux_ecoulement_pct: denom > 0 ? (qty / denom) * 100 : 0
    };
  });

  const sold = enriched.filter(item => item.quantite_vendue > 0 || item.ca > 0);
  const byCa = [...sold].sort((a, b) => b.ca - a.ca).slice(0, 5);
  const byMarge = [...sold].sort((a, b) => b.marge - a.marge).slice(0, 5);
  const byQty = [...sold].sort((a, b) => b.quantite_vendue - a.quantite_vendue).slice(0, 5);

  return {
    taux_vente_produits: enriched,
    top_5_produits: {
      par_ca: byCa,
      par_marge: byMarge,
      par_quantite: byQty
    }
  };
}

/**
 * Format hourly, weekday, and channel sales performance breakdowns.
 */
export function buildTimePerformance(hourlyRows, weekdayRows, channelRows, totalRevenue) {
  const hourMap = new Map((hourlyRows || []).map(row => [Number(row.heure), row]));
  const parHeure = Array.from({ length: 24 }, (_, hour) => {
    const row = hourMap.get(hour);
    const ca = num(row?.ca);
    const transactions = Math.trunc(num(row?.transactions));
    return {
      heure: hour,
      label: `${String(hour).padStart(2, '0')}h`,
      transactions,
      ca,
      panier_moyen: transactions > 0 ? ca / transactions : 0,
      part_ca_pct: totalRevenue > 0 ? (ca / totalRevenue) * 100 : 0
    };
  });

  const heurePic = parHeure.reduce((best, curr) => (curr.ca > best.ca ? curr : best), parHeure[0]);

  const dayMap = new Map((weekdayRows || []).map(row => [Number(row.jour_index), row]));
  const parJourSemaine = Array.from({ length: 7 }, (_, idx) => {
    const dayIndex = idx + 1;
    const row = dayMap.get(dayIndex);
    const ca = num(row?.ca);
    const transactions = Math.trunc(num(row?.transactions));
    return {
      jour_index: dayIndex,
      jour: WEEKDAY_NAMES[dayIndex],
      transactions,
      ca,
      panier_moyen: transactions > 0 ? ca / transactions : 0,
      part_ca_pct: totalRevenue > 0 ? (ca / totalRevenue) * 100 : 0
    };
  });

  const parCanal = (channelRows || []).map(row => {
    const ca = num(row.ca);
    const transactions = Math.trunc(num(row.transactions));
    return {
      canal: row.canal,
      transactions,
      ca,
      panier_moyen: transactions > 0 ? ca / transactions : 0,
      part_ca_pct: totalRevenue > 0 ? (ca / totalRevenue) * 100 : 0
    };
  }).sort((a, b) => b.ca - a.ca);

  return {
    heure_pic: heurePic.ca > 0 ? heurePic : null,
    par_heure: parHeure,
    par_jour_semaine: parJourSemaine,
    par_canal: parCanal
  };
}

const CUSTOMER_CATEGORIES = {
  champion: {
    label: 'Clients Champions / VIP',
    description: 'Achètent régulièrement et génèrent une forte part du chiffre d’affaires.',
    action_recommandee: 'Récompenser leur fidélité et proposer des offres exclusives.'
  },
  fidele: {
    label: 'Clients Fidèles',
    description: 'Achats récents et répétés sur la période.',
    action_recommandee: 'Encourager la montée en panier avec des ventes croisées.'
  },
  potentiel: {
    label: 'Clients à Potentiel',
    description: 'Nouveaux acheteurs récents ou inscrits récents à convertir en clients réguliers.',
    action_recommandee: 'Relancer rapidement après le 1er achat avec une offre ciblée.'
  },
  a_risque: {
    label: 'Clients à Risque',
    description: 'Ont déjà acheté mais n’ont pas commandé depuis 46 à 90 jours.',
    action_recommandee: 'Envoyer une campagne de réactivation (WhatsApp/SMS) avant perte.'
  },
  inactif: {
    label: 'Clients Inactifs',
    description: 'Aucune commande payée depuis plus de 90 jours.',
    action_recommandee: 'Tester une offre de reconquête à forte valeur perçue.'
  },
  prospect: {
    label: 'Inscrits sans achat',
    description: 'Enregistrés dans la base sans vente payée associée.',
    action_recommandee: 'Proposer une première offre de bienvenue.'
  }
};

/**
 * Classify customers into behavioral RFM categories and build monthly retention cohorts.
 */
export function buildCustomerAnalytics(clientRows, cohortSizeRows, cohortActivityRows) {
  const buyers = (clientRows || []).filter(c => num(c.nb_achats) > 0);
  const avgSpend = buyers.length > 0
    ? buyers.reduce((sum, c) => sum + num(c.total_depense), 0) / buyers.length
    : 0;

  const classified = (clientRows || []).map(row => {
    const nbAchats = Math.trunc(num(row.nb_achats));
    const totalDepense = num(row.total_depense);
    const joursInactivite = row.jours_inactivite == null ? null : Math.trunc(num(row.jours_inactivite));
    const joursDepuisInscription = row.jours_inscription == null ? null : Math.trunc(num(row.jours_inscription));

    let categorie = 'prospect';
    if (nbAchats === 0) {
      categorie = joursDepuisInscription != null && joursDepuisInscription <= 30 ? 'potentiel' : 'prospect';
    } else if (joursInactivite != null && joursInactivite > 90) {
      categorie = 'inactif';
    } else if (joursInactivite != null && joursInactivite > 45) {
      categorie = 'a_risque';
    } else if (nbAchats >= 3 && (totalDepense >= avgSpend || row.segment === 'vip')) {
      categorie = 'champion';
    } else if (nbAchats >= 2) {
      categorie = 'fidele';
    } else {
      categorie = 'potentiel';
    }

    return {
      id: row.id,
      nom_complet: row.nom_complet || `Client #${row.id}`,
      segment_declare: row.segment,
      categorie,
      categorie_label: CUSTOMER_CATEGORIES[categorie].label,
      nb_achats: nbAchats,
      total_depense: totalDepense,
      panier_moyen: nbAchats > 0 ? totalDepense / nbAchats : 0,
      premier_achat: row.premier_achat,
      dernier_achat: row.dernier_achat,
      jours_inactivite: joursInactivite
    };
  });

  const totalClients = classified.length;
  const classification = Object.entries(CUSTOMER_CATEGORIES).map(([key, meta]) => {
    const group = classified.filter(c => c.categorie === key);
    const caTotal = group.reduce((sum, c) => sum + c.total_depense, 0);
    const totalOrders = group.reduce((sum, c) => sum + c.nb_achats, 0);
    return {
      categorie: key,
      label: meta.label,
      description: meta.description,
      action_recommandee: meta.action_recommandee,
      nombre_clients: group.length,
      pct_clients: totalClients > 0 ? (group.length / totalClients) * 100 : 0,
      ca_total: caTotal,
      panier_moyen: totalOrders > 0 ? caTotal / totalOrders : 0
    };
  });

  const top5Clients = [...classified]
    .filter(c => c.nb_achats > 0)
    .sort((a, b) => b.total_depense - a.total_depense)
    .slice(0, 5);

  const activityByCohort = new Map();
  for (const act of cohortActivityRows || []) {
    const key = String(act.cohorte);
    if (!activityByCohort.has(key)) activityByCohort.set(key, new Map());
    activityByCohort.get(key).set(Number(act.mois_index), act);
  }

  const maxMois = 5;
  const cohortItems = (cohortSizeRows || [])
    .map(c => {
      const cohorte = String(c.cohorte);
      const taille = Math.trunc(num(c.taille_cohorte));
      const map = activityByCohort.get(cohorte) || new Map();
      const retention = Array.from({ length: maxMois + 1 }, (_, idx) => {
        const entry = map.get(idx);
        const actifs = entry ? Math.trunc(num(entry.clients_actifs)) : 0;
        const ca = entry ? num(entry.ca) : 0;
        return {
          mois_index: idx,
          clients_actifs: actifs,
          retention_pct: taille > 0 ? Math.round((actifs * 1000) / taille) / 10 : 0,
          ca
        };
      });
      return { cohorte, taille_cohorte: taille, retention };
    })
    .sort((a, b) => a.cohorte.localeCompare(b.cohorte));

  const countOf = key => classified.filter(c => c.categorie === key).length;

  return {
    resume: {
      total_clients: totalClients,
      clients_champions: countOf('champion'),
      clients_fideles: countOf('fidele'),
      clients_potentiel: countOf('potentiel'),
      clients_a_risque: countOf('a_risque'),
      clients_inactifs: countOf('inactif'),
      prospects_sans_achat: countOf('prospect')
    },
    classification,
    top_5_clients: top5Clients,
    clients: [...classified].sort((a, b) => b.total_depense - a.total_depense).slice(0, 50),
    cohortes: {
      max_mois: maxMois,
      items: cohortItems
    }
  };
}

/**
 * Generate concrete, prioritized business suggestions from financial, product, hourly, and client insights.
 */
export function buildSmartSuggestions({ comparaisons, productInsights, timePerformance, clientele, finance }) {
  const suggestions = [];

  if (comparaisons.mois.ca.statut === 'baisse' && comparaisons.mois.ca.evolution_pct != null) {
    suggestions.push({
      type: 'croissance',
      priorite: 1,
      titre: 'Relancer le chiffre d’affaires mensuel',
      detail: `Le CA du mois en cours est en baisse de ${Math.abs(comparaisons.mois.ca.evolution_pct).toFixed(1)} % par rapport au mois précédent.`
    });
  } else if (comparaisons.mois.ca.statut === 'croissance' && comparaisons.mois.ca.evolution_pct != null) {
    suggestions.push({
      type: 'croissance',
      priorite: 3,
      titre: 'Capitaliser sur la dynamique du mois',
      detail: `Croissance mensuelle de +${comparaisons.mois.ca.evolution_pct.toFixed(1)} %. Sécurise le stock des produits moteurs.`
    });
  }

  if (comparaisons.semaine.depenses.statut === 'baisse' && comparaisons.semaine.depenses.evolution_pct != null) {
    suggestions.push({
      type: 'depenses',
      priorite: 1,
      titre: 'Surveiller la hausse des dépenses hebdomadaires',
      detail: `Les dépenses variables augmentent de +${comparaisons.semaine.depenses.evolution_pct.toFixed(1)} % par rapport à la semaine précédente.`
    });
  }

  if (clientele.resume.clients_a_risque > 0) {
    suggestions.push({
      type: 'clientele',
      priorite: 1,
      titre: `Réactiver ${clientele.resume.clients_a_risque} client(s) à risque`,
      detail: 'Ces clients ont déjà acheté mais sont inactifs depuis 46 à 90 jours. Une relance ciblée protège la rétention.'
    });
  }

  if (clientele.resume.clients_potentiel > 0) {
    suggestions.push({
      type: 'clientele',
      priorite: 2,
      titre: `Convertir ${clientele.resume.clients_potentiel} client(s) à potentiel`,
      detail: 'Propose un deuxième achat rapide pour améliorer la rétention dès le mois +1 de la cohorte.'
    });
  }

  if (timePerformance.heure_pic) {
    suggestions.push({
      type: 'horaires',
      priorite: 2,
      titre: `Renforcer l’activité autour de ${timePerformance.heure_pic.label}`,
      detail: `C’est votre créneau le plus rentable (${timePerformance.heure_pic.transactions} vente(s), ${timePerformance.heure_pic.part_ca_pct.toFixed(1)} % du CA).`
    });
  }

  const lowStockTop = productInsights.top_5_produits.par_ca.find(p => p.quantite_stock <= 5);
  if (lowStockTop) {
    suggestions.push({
      type: 'produits',
      priorite: 1,
      titre: `Réapprovisionner "${lowStockTop.nom}"`,
      detail: `Produit du Top 5 CA avec seulement ${lowStockTop.quantite_stock} unité(s) restante(s).`
    });
  }

  if (num(finance.marge_nette_pct, 0) > 0 && num(finance.marge_nette_pct, 0) < 10) {
    suggestions.push({
      type: 'rentabilite',
      priorite: 2,
      titre: 'Améliorer la marge nette',
      detail: `La marge nette est à ${num(finance.marge_nette_pct).toFixed(1)} %. Mets en avant les produits du Top 5 par marge.`
    });
  }

  return suggestions;
}
