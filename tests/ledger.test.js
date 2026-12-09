import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDemo } from '../src/lib/demo.js';
import { emptyLedger, addAlert, addManual, liveTransactions, mergeFromClient, isCovered } from '../src/lib/ledger.js';
import { addDocument } from '../src/lib/store.js';
import { monthStatus } from '../src/lib/engine/status.js';

process.env.MM_DEV_MEMORY = '1';
process.env.MM_ACCESS_KEY = 'llave-de-prueba-larga-123456';

async function demoLedger() {
  let l = emptyLedger();
  for (const r of await buildDemo()) l = addDocument(l, r).data;
  return l;
}

test('una alerta cubierta por un extracto no se cuenta dos veces', async () => {
  let l = await demoLedger();
  const doc = Object.values(l.docs).find(d => /cuenta/i.test(d.product) && d.period === '2026-10');
  const inside = { date: doc.periodStart.slice(0, 8) + '15', amount: -20000, description: 'COMPRA EN MERCAR DEMO', product: 'Tarjeta débito *1111', source: 'BBVA' };
  const after = { ...inside, date: '2026-12-02' };
  l = addAlert(l, inside).ledger;
  l = addAlert(l, after).ledger;
  assert.equal(addAlert(l, after).added, false, 'la misma alerta dos veces no se duplica');
  assert.equal(isCovered(inside, Object.values(l.docs)), true);
  const live = liveTransactions(l).filter(t => t.origin === 'alert');
  assert.equal(live.length, 1);
  assert.equal(live[0].date, '2026-12-02');
  assert.equal(live[0].category, 'Mercado');
});

test('lo que llegó por correo mientras la app estaba abierta no se pierde', async () => {
  let server = await demoLedger();
  const since = server.rev;
  const client = structuredClone(server);
  server = addAlert(server, { date: '2026-12-03', amount: -5000, description: 'COMPRA EN TIENDA', source: 'BBVA' }).ledger;
  server = addManual(server, { date: '2026-12-03', amount: -8000, description: 'Almuerzo en efectivo' }).ledger;
  const merged = mergeFromClient(server, client, since);
  assert.equal(Object.keys(merged.alerts).length, 1);
  assert.equal(Object.keys(merged.manual).length, 1);
  assert.ok(merged.rev > server.rev - 1);
});

test('el estado del mes da ritmo, promedio y consejos', async () => {
  let l = await demoLedger();
  l = addManual(l, { date: '2026-11-05', amount: -900000, description: 'Compra grande en efectivo', category: 'Hogar' }).ledger;
  const s = monthStatus({ transactions: liveTransactions(l), docs: Object.values(l.docs), budgets: { Hogar: 500000 }, month: '2026-11', today: new Date('2026-11-10T12:00:00Z') });
  assert.equal(s.isCurrent, true);
  assert.equal(s.day, 10);
  assert.ok(s.spending >= 900000);
  assert.ok(s.advice.some(a => /límite de Hogar/.test(a.text)));
});

test('el conector MCP responde y anota movimientos', async () => {
  const { POST } = await import('../src/app/api/mcp/[key]/route.js');
  const call = async (body, key = process.env.MM_ACCESS_KEY) => {
    const res = await POST(new Request('http://x/api/mcp/' + key, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ key }) });
    return { status: res.status, json: res.status === 202 ? null : await res.json() };
  };
  assert.equal((await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, 'mala')).status, 401);
  const init = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.json.result.serverInfo.name, 'moneymap');
  assert.equal((await call({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const list = await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(list.json.result.tools.some(t => t.name === 'como_voy'));
  const add = await call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'anotar_movimiento', arguments: { valor: -15000, descripcion: 'Taxi en efectivo', fecha: '2026-12-01', categoria: 'Transporte' } } });
  assert.equal(add.json.result.structuredContent.anotado.categoria, 'Transporte');
  const mov = await call({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'movimientos', arguments: { mes: '2026-12' } } });
  assert.equal(mov.json.result.structuredContent.total, 1);
  const st = await call({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'como_voy', arguments: { mes: '2026-12' } } });
  assert.equal(st.json.result.structuredContent.spending, 15000);
});

test('el buzón convierte una alerta reenviada en movimiento', async () => {
  process.env.INBOUND_SECRET = 'secreto';
  const { POST } = await import('../src/app/api/inbound/route.js');
  const body = { MessageID: 'm1', From: 'BBVA@bbvanet.com.co', Subject: 'Compra Exitosa', TextBody: '| * *Tarjeta terminada en:* *1111* *Fecha de la operación:* 2026-12-04* *Establecimiento:* RAPPI DEMO* *Valor:* $40,100.00* *Hora:* 20:10 | Gracias' };
  const res = await POST(new Request('http://x/api/inbound?secret=secreto', { method: 'POST', body: JSON.stringify(body) }));
  assert.deepEqual(await res.json(), { ok: true, alerts: 1, statements: 0, skipped: [] });
  const { GET } = await import('../src/app/api/ledger/route.js');
  const r = await GET(new Request('http://x/api/ledger', { headers: { authorization: 'Bearer ' + process.env.MM_ACCESS_KEY } }));
  const { ledger } = await r.json();
  const a = Object.values(ledger.alerts).find(x => x.messageId === 'm1');
  assert.equal(a.amount, -40100);
  assert.equal(a.category, 'Domicilios');
});

test('al restaurar una copia con alertas, el servidor las conserva', async () => {
  const server = emptyLedger();
  let client = await demoLedger();
  client = addAlert(client, { date: '2026-12-07', amount: -38000, description: 'TRANSFERENCIA A CUENTA *3333', source: 'BBVA' }).ledger;
  const merged = mergeFromClient(server, client, 0);
  assert.equal(Object.keys(merged.alerts).length, 1);
  assert.equal(liveTransactions(merged).filter(t => t.origin === 'alert').length, 1);
});

test('dos movimientos iguales en el mismo extracto cuentan dos veces; la misma cuota en dos extractos, una', async () => {
  const { uniqueTransactions } = await import('../src/lib/engine/insights.js');
  const base = { date: '2026-10-31', amount: 500, currency: 'COP', description: 'ABONO BRE-B' };
  const same = uniqueTransactions([{ ...base, id: 'a', docId: 'd1' }, { ...base, id: 'b', docId: 'd1' }]);
  assert.equal(same.length, 2);
  const cuota = { date: '2026-06-03', amount: -4992000, currency: 'COP', description: 'AVANCE', card: '1111' };
  const across = uniqueTransactions([{ ...cuota, id: 'x', docId: 'jun' }, { ...cuota, id: 'y', docId: 'jul' }, { ...cuota, id: 'z', docId: 'ago' }]);
  assert.equal(across.length, 1);
});

test('el mes avisa cuando le falta un extracto y cuando hay pagos a tarjetas sin extracto', async () => {
  const { coverage, unknownCardPayments } = await import('../src/lib/engine/status.js');
  const docs = [
    { bank: 'BBVA', product: 'Cuenta de ahorros', accountLast4: '2222', period: '2026-06' },
    { bank: 'BBVA', product: 'Cuenta de ahorros', accountLast4: '2222', period: '2026-09' },
    { bank: 'BBVA', product: 'Crédito hipotecario', accountLast4: '3333', period: '2026-09' },
  ];
  assert.deepEqual(coverage(docs, '2026-07').missing, ['BBVA · Cuenta de ahorros *2222']);
  assert.equal(coverage(docs, '2026-09').complete, true);
  assert.equal(coverage(docs, '2026-12').missing.length, 0, 'el mes en curso no exige extracto que aún no llega');
  const tx = [{ kind: 'card_payment', amount: -2_000_000, description: 'PAGO POR PSE A Bancolombia S.A', date: '2026-09-04' }];
  assert.deepEqual(unknownCardPayments(tx, docs, '2026-09'), [{ bank: 'Bancolombia', total: 2_000_000 }]);
});

test('"Gracias por su pago" en la tarjeta es un pago, no una devolución', async () => {
  const { classify } = await import('../src/lib/engine/classify.js');
  assert.equal(classify({ description: 'GRACIAS POR SU PAGO', amount: 255259 }).kind, 'card_payment');
});

test('tarjeta de Occidente: cuadra compras, cargos e intereses contra el resumen', async () => {
  const { occidenteTarjeta } = await import('../src/lib/parsers/occidente-tarjeta.js');
  const L = a => a.map((text, i) => ({ text, page: 1, y: i }));
  const lines = L([
    'BANCO DE OCCIDENTE', 'TARJETA No. 4000-****-****-1234', 'FECHA DE CORTE : 16/09/2026',
    'NUEVOS CONSUMOS FACTURADOS',
    'GRACIAS POR SU PAGO   123456   02/09   0.00   -100,000.00   0.00   0   0   0   0.00',
    'SERVICIO DEMO   234567   BOGOTA   05/09   18,500.00   18,500.00   0.00   1   1   1   0.00',
    'SEGURO VIDA DEUDOR   345678   16/09   2,250.00   2,250.00   0.00   1   1   1   0.00',
    'SALDO ANTERIOR $ 100,000.00', 'TOTAL CARGOS DEL MES $ 21,183.71', 'PAGOS Y CREDITOS $ -100,000.00',
    'INTERESES CORRIENTES $ 433.71', 'NUEVO SALDO $ 21,183.71',
  ]);
  assert.equal(occidenteTarjeta.detect(lines), true);
  const r = occidenteTarjeta.parse(lines);
  assert.equal(r.transactions.length, 3);
  assert.equal(r.check.ok, true);
  assert.equal(r.periodStart, '2026-08-17');
});
