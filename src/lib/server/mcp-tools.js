import { liveTransactions, addManual } from '../ledger.js';
import { monthStatus, monthsWithStatements } from '../engine/status.js';
import { uniqueTransactions } from '../engine/insights.js';
import { loadLedger, saveLedger } from './ledger-store.js';

/**
 * Herramientas que Claude puede usar para consultar tus finanzas (conector MCP).
 * Responden con datos, no con opiniones: los consejos salen del mismo motor que usa la app.
 */
const today = () => new Date(Date.now() - 5 * 3600 * 1000); // hora de Colombia
const monthArg = { type: 'string', description: 'Mes en formato AAAA-MM. Si no se da, el mes actual.', pattern: '^\\d{4}-\\d{2}$' };

export const TOOLS = [
  {
    name: 'como_voy',
    description: 'Estado de las finanzas de un mes: ingresos, gastos, gastos por categoría contra el promedio, proyección al cierre, presupuestos y consejos concretos. Úsala para "¿cómo voy?", "¿cuánto he gastado?" o antes de dar un consejo de plata.',
    inputSchema: { type: 'object', properties: { mes: monthArg } },
  },
  {
    name: 'movimientos',
    description: 'Lista los movimientos (extractos, alertas del banco y anotados a mano). Filtra por mes, categoría o texto.',
    inputSchema: { type: 'object', properties: { mes: monthArg, categoria: { type: 'string' }, buscar: { type: 'string', description: 'Texto a buscar en el comercio o la descripción' }, limite: { type: 'integer', minimum: 1, maximum: 200 } } },
  },
  {
    name: 'resumen_meses',
    description: 'Ingresos y gastos de cada mes registrado, para ver la tendencia.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'estado_de_los_datos',
    description: 'Qué extractos hay por mes y banco, cuándo llegó la última alerta y qué falta para tener la información completa. Úsala antes de afirmar que algo no existe.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'anotar_movimiento',
    description: 'Anota un movimiento que no llega por correo (efectivo, Nequi). Valor negativo = gasto, positivo = ingreso.',
    inputSchema: {
      type: 'object',
      required: ['valor', 'descripcion'],
      properties: {
        valor: { type: 'number', description: 'En pesos. Negativo para gastos.' },
        descripcion: { type: 'string' },
        fecha: { type: 'string', description: 'AAAA-MM-DD. Si no se da, hoy.' },
        categoria: { type: 'string', description: 'Por ejemplo Mercado, Restaurantes y salidas, Transporte, Salud' },
      },
    },
  },
  {
    name: 'fijar_presupuesto',
    description: 'Fija (o quita con 0) el presupuesto mensual de una categoría de gasto.',
    inputSchema: { type: 'object', required: ['categoria', 'valor_mensual'], properties: { categoria: { type: 'string' }, valor_mensual: { type: 'number' } } },
  },
];

const slim = t => ({
  fecha: t.date, valor: t.amount, descripcion: t.description, comercio: t.merchant, categoria: t.category, tipo: t.kind,
  fuente: t.origin === 'alert' ? 'alerta del banco (provisional)' : t.origin === 'manual' ? 'anotado a mano' : 'extracto',
});

export async function callTool(name, args = {}) {
  let ledger = await loadLedger();
  const docs = Object.values(ledger.docs || {});
  const txs = liveTransactions(ledger);

  switch (name) {
    case 'como_voy':
      return monthStatus({ transactions: txs, docs, budgets: ledger.settings?.budgets, month: args.mes, today: today() });

    case 'movimientos': {
      let list = uniqueTransactions(txs).filter(t => t.date);
      if (args.mes) list = list.filter(t => t.date.startsWith(args.mes));
      if (args.categoria) list = list.filter(t => (t.category || '').toLowerCase().includes(args.categoria.toLowerCase()));
      if (args.buscar) { const q = args.buscar.toLowerCase(); list = list.filter(t => `${t.description} ${t.merchant}`.toLowerCase().includes(q)); }
      list.sort((a, b) => b.date.localeCompare(a.date));
      return { total: list.length, movimientos: list.slice(0, args.limite || 60).map(slim) };
    }

    case 'resumen_meses': {
      const months = [...new Set(txs.map(t => (t.date || '').slice(0, 7)).filter(Boolean))].sort();
      const withStmt = new Set(monthsWithStatements(docs));
      return months.map(m => {
        const s = monthStatus({ transactions: txs, docs, month: m, today: today() });
        return { mes: m, ingresos: s.income, gastos: s.spending, envios_a_personas: s.sentToPeople, pagos_a_tarjetas: s.cardPayments, tiene_extracto_de_cuenta: withStmt.has(m) };
      });
    }

    case 'estado_de_los_datos': {
      const byMonth = {};
      for (const d of docs) (byMonth[d.period] = byMonth[d.period] || []).push(`${d.bank} · ${d.product}${d.accountLast4 ? ' *' + d.accountLast4 : ''}${d.check?.ok ? '' : ' (no cuadró)'}`);
      const alerts = Object.values(ledger.alerts || {}).sort((a, b) => (b.receivedAt || '').localeCompare(a.receivedAt || ''));
      return {
        extractos_por_mes: Object.fromEntries(Object.entries(byMonth).sort()),
        ultima_alerta: alerts[0] ? { recibida: alerts[0].receivedAt, movimiento: slim(alerts[0]) } : null,
        alertas_sin_extracto: txs.filter(t => t.origin === 'alert').length,
        anotados_a_mano: Object.keys(ledger.manual || {}).length,
        notas_recientes: (ledger.notes || []).slice(0, 5),
      };
    }

    case 'anotar_movimiento': {
      const date = args.fecha || today().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number(args.valor) || !args.descripcion) throw new Error('Faltan datos: valor (distinto de 0), descripción y fecha AAAA-MM-DD.');
      const r = addManual(ledger, { date, amount: Number(args.valor), description: String(args.descripcion).slice(0, 120), category: args.categoria });
      await saveLedger(r.ledger);
      return { anotado: slim(r.ledger.manual[r.id]) };
    }

    case 'fijar_presupuesto': {
      const budgets = { ...ledger.settings?.budgets };
      if (Number(args.valor_mensual) > 0) budgets[args.categoria] = Number(args.valor_mensual); else delete budgets[args.categoria];
      ledger = { ...ledger, rev: ledger.rev + 1, settings: { ...ledger.settings, budgets } };
      await saveLedger(ledger);
      return { presupuestos: budgets };
    }

    default:
      throw new Error(`No conozco la herramienta ${name}`);
  }
}
