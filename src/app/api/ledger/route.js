import { ledgerConfigured, checkKey, keyFrom, loadLedger, saveLedger } from '../../../lib/server/ledger-store.js';
import { mergeFromClient, addManual } from '../../../lib/ledger.js';

/**
 * Tu libro de finanzas guardado en el servidor. Todo pide tu llave (MM_ACCESS_KEY).
 *  GET   → el libro completo (con lo que haya llegado por correo)
 *  PUT   → la app guarda sus cambios: { data, since }
 *  POST  → anotar un movimiento a mano { manual: { date, amount, description, category } }
 *          o fijar presupuestos { budgets: { Mercado: 600000 } }
 */
const noStore = { 'cache-control': 'no-store' };

function guard(req) {
  if (!ledgerConfigured()) return Response.json({ error: 'not_configured' }, { status: 501, headers: noStore });
  if (!checkKey(keyFrom(req))) return Response.json({ error: 'unauthorized' }, { status: 401, headers: noStore });
  return null;
}

export async function GET(req) {
  const bad = guard(req); if (bad) return bad;
  return Response.json({ ledger: await loadLedger() }, { headers: noStore });
}

export async function PUT(req) {
  const bad = guard(req); if (bad) return bad;
  const { data, since } = await req.json();
  if (!data?.docs || !data?.transactions) return Response.json({ error: 'bad_request' }, { status: 400, headers: noStore });
  const merged = mergeFromClient(await loadLedger(), data, Number(since) || 0);
  await saveLedger(merged);
  return Response.json({ ledger: merged }, { headers: noStore });
}

export async function POST(req) {
  const bad = guard(req); if (bad) return bad;
  const body = await req.json();
  let ledger = await loadLedger();
  if (body.manual) {
    const { date, amount, description, category } = body.manual;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number(amount) || !description) {
      return Response.json({ error: 'bad_request' }, { status: 400, headers: noStore });
    }
    ledger = addManual(ledger, { date, amount: Number(amount), description: String(description).slice(0, 120), category }).ledger;
  }
  if (body.budgets && typeof body.budgets === 'object') {
    const budgets = { ...ledger.settings?.budgets };
    for (const [k, v] of Object.entries(body.budgets)) { if (Number(v) > 0) budgets[k] = Number(v); else delete budgets[k]; }
    ledger = { ...ledger, rev: ledger.rev + 1, settings: { ...ledger.settings, budgets } };
  }
  await saveLedger(ledger);
  return Response.json({ ledger }, { headers: noStore });
}
