import test from 'node:test';
import assert from 'node:assert/strict';
import { synchronizeSalesDashboardAlerts } from '../routes/sales-alerts.js';

function fakeClient({ financeAllowed = true } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      const text = String(sql);
      calls.push({ text, values });
      if (text.includes('percentile_cont(0.5)')) return { rows: [{ ventes: 100, sans_client: 35, quantite_max: 200, quantite_mediane: 2 }] };
      if (text.includes('COUNT(*) FILTER(WHERE v.statut::text=\'en_attente\')')) return { rows: [{ produit_id: '7', nom: 'Produit témoin', attente: 8, annulee: 1, total: 10 }] };
      if (text.includes('WITH mois AS')) return { rows: [100,100,100,120,130,150].map((volume,index)=>({ debut: `2026-${String(index+6).padStart(2,'0')}-01`, volume })) };
      if (text.includes('marge_ligne')) return financeAllowed ? { rows: [{ produit_id: '7', nom: 'Produit témoin', marge: -25 }] } : { rows: [] };
      return { rows: [] };
    }
  };
}

test('sales dashboard anomalies and positive volume performance are persisted idempotently', async () => {
  const client = fakeClient();
  const result = await synchronizeSalesDashboardAlerts(client, '4', { financeAllowed: true });
  assert.ok(result.anomalies >= 4);
  assert.equal(result.performances, 1);
  const inserts = client.calls.filter(call => call.text.startsWith('WITH signaux AS') && call.text.includes('INSERT INTO public.alertes'));
  assert.ok(inserts.some(call => call.values[2] === 'anomalie_ventes'));
  assert.ok(inserts.some(call => call.values[2] === 'sante_financiere'));
  assert.ok(inserts.some(call => call.values[2] === 'performance_positive'));
  assert.ok(inserts.every(call => call.text.includes('NOT EXISTS')));
  const anomalyPayload = JSON.parse(inserts.find(call => call.values[2] === 'anomalie_ventes').values[1]);
  assert.ok(anomalyPayload.some(signal => signal.alert_key === 'client_non_renseigne'));
  assert.ok(anomalyPayload.some(signal => signal.alert_key === 'produit:7:attente'));
  assert.ok(anomalyPayload.some(signal => signal.alert_key === 'quantite_max_mediane'));
});

test('commercial role sync does not read or expose cost/margin alerts', async () => {
  const client = fakeClient({ financeAllowed: false });
  await synchronizeSalesDashboardAlerts(client, '4', { financeAllowed: false });
  assert.equal(client.calls.some(call => call.text.includes('marge_ligne')), false);
  assert.equal(client.calls.some(call => call.text.startsWith('WITH signaux AS') && call.values[2] === 'sante_financiere'), false);
  assert.ok(client.calls.some(call => call.text.startsWith('WITH signaux AS') && call.values[2] === 'performance_positive'));
});
