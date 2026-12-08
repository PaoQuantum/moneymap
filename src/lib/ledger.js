import { classify } from './engine/classify.js';
import { normalizeMerchant, applyRule } from './engine/merchant.js';

/**
 * El "libro" de MoneyMap cuando vive en tu servidor.
 * Junta tres fuentes, de la más confiable a la menos:
 *  1. Extractos (la verdad: cuadran contra los totales del banco)
 *  2. Movimientos que anotas tú (efectivo, Nequi)
 *  3. Alertas del banco por correo (provisionales: desaparecen cuando llega el extracto que las cubre)
 */

export const emptyLedger = () => ({
  rev: 0, docs: {}, transactions: {}, processedMessages: {}, claims: {},
  settings: { names: [], rules: {}, budgets: {} }, alerts: {}, manual: {},
});

export function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function enrich(tx, rules) {
  const c = classify(tx);
  const m = normalizeMerchant(tx.description);
  return applyRule({ ...c, merchant: m.name, merchantKey: m.key }, rules || {});
}

// Agrega una alerta. Si ya estaba (el mismo correo llegó dos veces), no la duplica.
export function addAlert(ledger, alert, meta = {}) {
  const id = 'al' + hash([alert.source, alert.date, alert.time, alert.amount, alert.description].join('|'));
  if (ledger.alerts?.[id]) return { ledger, added: false, id };
  const item = {
    ...enrich({ ...alert, currency: 'COP' }, ledger.settings?.rules),
    id, provisional: true, origin: 'alert', messageId: meta.messageId || null,
    receivedAt: new Date().toISOString(), addedRev: (ledger.rev || 0) + 1,
  };
  return { ledger: { ...ledger, rev: (ledger.rev || 0) + 1, alerts: { ...(ledger.alerts || {}), [id]: item } }, added: true, id };
}

// Movimiento anotado a mano (efectivo, Nequi, algo que no tiene correo)
export function addManual(ledger, { date, amount, description, category }) {
  const id = 'mn' + hash([date, amount, description, Date.now()].join('|'));
  let item = enrich({ date, amount, description, currency: 'COP' }, ledger.settings?.rules);
  if (category) item = { ...item, category, kind: amount < 0 ? 'expense' : item.kind };
  item = { ...item, id, origin: 'manual', addedRev: (ledger.rev || 0) + 1, createdAt: new Date().toISOString() };
  return { ledger: { ...ledger, rev: (ledger.rev || 0) + 1, manual: { ...(ledger.manual || {}), [id]: item } }, id };
}

// ¿Ya llegó un extracto que cubre la fecha y el producto de esta alerta?
export function isCovered(alert, docs) {
  const wantsCard = /cr[ée]dito/i.test(alert.product || '');
  return docs.some(d => {
    if (!d.periodStart || !d.periodEnd) return false;
    if (alert.source && !String(d.bank || '').toLowerCase().includes(alert.source.toLowerCase())) return false;
    const isCard = /tarjeta/i.test(d.product || '');
    if (wantsCard !== isCard) return false;
    return alert.date >= d.periodStart && alert.date <= d.periodEnd;
  });
}

// Todos los movimientos que cuentan hoy: extractos + manuales + alertas aún sin extracto
export function liveTransactions(ledger) {
  const docs = Object.values(ledger.docs || {});
  const stmt = Object.values(ledger.transactions || {});
  const manual = Object.values(ledger.manual || {});
  const alerts = Object.values(ledger.alerts || {}).filter(a => !a.dismissed && !isCovered(a, docs));
  return [...stmt, ...manual, ...alerts];
}

/**
 * La app manda lo que tiene. Si mientras tanto el servidor recibió cosas nuevas
 * (extractos o alertas que llegaron por correo), esas se conservan.
 * `since` es la versión que la app había leído.
 */
export function mergeFromClient(server, client, since) {
  const out = {
    ...emptyLedger(),
    ...server,
    docs: { ...client.docs },
    transactions: { ...client.transactions },
    claims: client.claims || server.claims || {},
    settings: { ...server.settings, ...client.settings, budgets: server.settings?.budgets || {} },
    processedMessages: { ...server.processedMessages, ...client.processedMessages },
    // Alertas que trae la app (por ejemplo, de una copia restaurada) se suman a las del servidor
    alerts: { ...(client.alerts || {}), ...(server.alerts || {}) },
    manual: { ...(client.manual || server.manual) },
  };
  // Lo que el servidor agregó después de la última lectura de la app
  for (const d of Object.values(server.docs || {})) {
    if ((d.addedRev || 0) > since && !out.docs[d.id]) {
      out.docs[d.id] = d;
      for (const t of Object.values(server.transactions || {})) if (t.docId === d.id) out.transactions[t.id] = t;
    }
  }
  for (const m of Object.values(server.manual || {})) if ((m.addedRev || 0) > since && !out.manual[m.id]) out.manual[m.id] = m;
  // Presupuestos y alertas los maneja el servidor; la app solo puede descartar alertas
  for (const [id, a] of Object.entries(client.alerts || {})) if (a.dismissed && out.alerts[id]) out.alerts[id] = { ...out.alerts[id], dismissed: true };
  out.rev = Math.max(server.rev || 0, since) + 1;
  return out;
}
