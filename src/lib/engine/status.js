import { SPENDING_KINDS } from './classify.js';
import { uniqueTransactions, fmt } from './insights.js';

/**
 * ¿Cómo voy este mes? Calcula ingresos, gastos, ritmo y consejos concretos.
 * Lo usan la app y el conector de Claude (MCP), así ambos dicen lo mismo.
 */

const monthOf = t => (t.date || '').slice(0, 7);
const daysIn = m => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
const prevMonths = (m, n) => {
  const out = [];
  let [y, mo] = m.split('-').map(Number);
  for (let i = 0; i < n; i++) { mo--; if (!mo) { mo = 12; y--; } out.push(`${y}-${String(mo).padStart(2, '0')}`); }
  return out;
};

// Gastos fijos: llegan una vez al mes, no siguen el "ritmo diario"
const FIXED_CATEGORIES = new Set(['Administración', 'Débitos automáticos', 'Servicios del hogar', 'Seguros', 'Cuota de crédito', 'Cuota de manejo']);
const isFixed = t => ['loan_payment', 'insurance', 'fee', 'interest'].includes(t.kind) || FIXED_CATEGORIES.has(t.category);

function totals(txs) {
  const o = { income: 0, salary: 0, spending: 0, fixed: 0, variable: 0, sentToPeople: 0, toNequi: 0, cardPayments: 0, byCategory: {}, byMerchant: {}, count: txs.length, provisional: 0 };
  for (const t of txs) {
    if (t.provisional) o.provisional++;
    if (t.kind === 'income') { o.income += t.amount; if (t.category === 'Salario') o.salary += t.amount; }
    if (t.kind === 'transfer_own' && t.amount < 0 && /NEQUI/i.test(t.description)) o.toNequi -= t.amount;
    if (t.kind === 'transfer_out' && t.amount < 0) o.sentToPeople -= t.amount;
    if (t.kind === 'card_payment' && t.amount < 0) o.cardPayments -= t.amount;
    if (SPENDING_KINDS.has(t.kind) && t.amount < 0) {
      o.spending -= t.amount;
      if (isFixed(t)) o.fixed -= t.amount; else o.variable -= t.amount;
      o.byCategory[t.category] = (o.byCategory[t.category] || 0) - t.amount;
      if (t.kind === 'expense') {
        const k = t.merchantKey || t.description;
        const mm = o.byMerchant[k] = o.byMerchant[k] || { name: t.merchant || t.description, total: 0, count: 0 };
        mm.total -= t.amount; mm.count++;
      }
    }
  }
  return o;
}

const acct = d => `${d.bank} · ${d.product}${d.accountLast4 ? ' *' + d.accountLast4 : ''}`;
const isLoan = d => /cr[ée]dito de consumo|hipotecario|libre inversi/i.test(d.product || '');

/**
 * ¿Qué extractos tiene un mes y cuáles faltan?
 * Un producto "debería" tener extracto en un mes si hay extractos suyos antes y después
 * (o es el último mes y el producto ya venía llegando). Los créditos no cuentan: sus cuotas salen de la cuenta.
 */
export function coverage(docs, month) {
  const byAcct = new Map();
  for (const d of docs) {
    if (!d.period || isLoan(d)) continue;
    const k = acct(d);
    if (!byAcct.has(k)) byAcct.set(k, new Set());
    byAcct.get(k).add(d.period);
  }
  const have = [], missing = [];
  for (const [k, periods] of byAcct) {
    const sorted = [...periods].sort();
    if (periods.has(month)) have.push(k);
    else if (sorted[0] < month && sorted[sorted.length - 1] > month) missing.push(k);
  }
  return { have, missing, complete: have.length > 0 && missing.length === 0 };
}

// Meses con información completa: ningún producto conocido le falta su extracto
export function monthsWithStatements(docs) {
  const months = [...new Set(docs.map(d => d.period).filter(Boolean))].sort();
  return months.filter(m => coverage(docs, m).complete);
}

const neighbors = m => { const [y, mo] = m.split('-').map(Number); const f = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}`; return [mo === 1 ? f(y - 1, 12) : f(y, mo - 1), m, mo === 12 ? f(y + 1, 1) : f(y, mo + 1)]; };
const CARD_BANKS = [[/BANCOLOMBIA/i, 'Bancolombia'], [/OCCIDE/i, 'Banco de Occidente'], [/BBVA|PAGO (DE )?TARJETA DE CRED/i, 'BBVA'], [/DAVIVIENDA/i, 'Davivienda'], [/BOGOTA/i, 'Banco de Bogotá']];

export function unknownCardPayments(monthTxs, docs, m) {
  // Lo que pagas en un mes corresponde al extracto que cortó ese mes o el anterior
  const near = new Set(neighbors(m).slice(0, 2));
  const byBank = {};
  for (const t of monthTxs) {
    if (t.kind !== 'card_payment' || t.amount >= 0) continue;
    const bank = (CARD_BANKS.find(([re]) => re.test(t.description)) || [])[1];
    if (!bank) continue;
    const has = docs.some(d => /tarjeta/i.test(d.product || '') && (d.bank || '').toLowerCase().includes(bank.toLowerCase()) && near.has(d.period));
    if (!has) byBank[bank] = (byBank[bank] || 0) - t.amount;
  }
  return Object.entries(byBank).map(([bank, total]) => ({ bank, total }));
}

export function monthStatus({ transactions, docs = [], budgets = {}, month, today = new Date() }) {
  const txs = uniqueTransactions(transactions).filter(t => t.date && (t.currency || 'COP') === 'COP' && !t.previousPeriod);
  const todayIso = today.toISOString().slice(0, 10);
  const m = month || todayIso.slice(0, 7);
  const cur = totals(txs.filter(t => monthOf(t) === m));

  // Promedio de los meses anteriores que sí tienen extracto
  const covered = new Set(monthsWithStatements(docs));
  const refMonths = prevMonths(m, 6).filter(x => covered.has(x)).slice(0, 3);
  const ref = refMonths.map(x => totals(txs.filter(t => monthOf(t) === x)));
  const avg = key => (ref.length ? ref.reduce((s, r) => s + r[key], 0) / ref.length : null);
  const avgCat = {};
  for (const r of ref) for (const [c, v] of Object.entries(r.byCategory)) avgCat[c] = (avgCat[c] || 0) + v / ref.length;

  const isCurrent = m === todayIso.slice(0, 7);
  const day = isCurrent ? Number(todayIso.slice(8, 10)) : daysIn(m);
  const dim = daysIn(m);
  // Proyección: lo variable al ritmo de los días que van; lo fijo, lo que ya se pagó o el promedio si aún no ha llegado
  const avgFixed = avg('fixed');
  const projected = isCurrent && day > 3
    ? Math.round(cur.variable / day * dim + Math.max(cur.fixed, avgFixed || 0))
    : cur.spending;

  const advice = [];
  const avgSpend = avg('spending');
  if (isCurrent && avgSpend && projected > avgSpend * 1.15) {
    advice.push({ level: 'warn', text: `A este ritmo cerrarías el mes en ${fmt(projected)} de gastos, ${Math.round((projected / avgSpend - 1) * 100)}% más que tu promedio (${fmt(avgSpend)}). Frena lo que no sea fijo.` });
  }
  for (const [cat, limit] of Object.entries(budgets || {})) {
    const spent = cur.byCategory[cat] || 0;
    if (!limit) continue;
    const pct = spent / limit;
    const expectedPct = day / dim;
    if (pct >= 1) advice.push({ level: 'alert', text: `Llegaste al límite de ${cat}: llevas ${fmt(spent)} de ${fmt(limit)}.` });
    else if (pct >= 0.8 || (isCurrent && pct > expectedPct + 0.25)) advice.push({ level: 'warn', text: `Cuidado con ${cat}: llevas ${fmt(spent)} de ${fmt(limit)} (${Math.round(pct * 100)}%) y vamos en el día ${day} de ${dim}.` });
  }
  for (const [cat, v] of Object.entries(cur.byCategory)) {
    const a = avgCat[cat];
    // Solo gastos variables: los fijos (cuotas, administración) cambian por la fecha en que se pagan, no por gastar más
    if (!budgets?.[cat] && !FIXED_CATEGORIES.has(cat) && a && v > a * 1.3 && v - a > 50000) {
      advice.push({ level: 'info', text: `${cat} va en ${fmt(v)}, ${fmt(v - a)} por encima de tu promedio de un mes completo (${fmt(a)}).` });
    }
  }
  if (cur.toNequi > 0) {
    advice.push({ level: 'info', text: `Pasaste ${fmt(cur.toNequi)} a Nequi. Lo que gastes desde Nequi no me llega: anótalo con "Anotar gasto" para que cuente.` });
  }
  // Pagos a tarjetas cuyo extracto no tengo: esa plata se gastó, pero no sé en qué
  const unknown = unknownCardPayments(txs.filter(t => monthOf(t) === m), docs, m);
  for (const u of unknown) {
    advice.push({ level: 'info', text: `Pagaste ${fmt(u.total)} a la tarjeta de ${u.bank} y no tengo su extracto: esos gastos no aparecen en las categorías. Súbelo para verlos.` });
  }

  const cov = coverage(docs, m);
  // Lo que sobró: solo en meses cerrados y completos, y descontando lo que se fue a tarjetas sin extracto y a Nequi
  const unknownTotal = unknown.reduce((a, u) => a + u.total, 0);
  if (!isCurrent && cov.complete && cur.income > 0) {
    const free = cur.income - cur.spending - cur.sentToPeople - unknownTotal - cur.toNequi;
    if (free > 0) advice.push({ level: 'good', text: `Te quedaron cerca de ${fmt(free)} libres este mes. Si apartas ${fmt(Math.round(free * 0.5 / 10000) * 10000)} apenas te paguen, ahorras sin sentirlo.` });
    else advice.push({ level: 'warn', text: `Este mes salió más plata (${fmt(cur.spending + cur.sentToPeople + unknownTotal + cur.toNequi)}) de la que entró (${fmt(cur.income)}).` });
  }
  const notOk = docs.filter(d => d.period === m && !d.check?.ok).map(acct);
  if (notOk.length) advice.unshift({ level: 'alert', text: `El extracto de ${notOk.join(', ')} no cuadra con sus totales: sus números pueden estar mal. Revísalo antes de confiar en este mes.` });
  if (cov.missing.length) {
    advice.unshift({ level: 'warn', text: `A este mes le falta el extracto de ${cov.missing.join(', ')}. Los totales están incompletos hasta que lo subas.` });
  }

  const top = (obj, n) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);
  return {
    month: m,
    day, daysInMonth: dim, isCurrent,
    income: cur.income, salary: cur.salary, spending: cur.spending, fixedSpending: cur.fixed, variableSpending: cur.variable, toNequi: cur.toNequi, sentToPeople: cur.sentToPeople, cardPayments: cur.cardPayments,
    projectedSpending: projected,
    averageSpending: avgSpend, averageIncome: avg('income'), comparedWith: refMonths,
    byCategory: top(cur.byCategory, 20).map(([category, total]) => ({ category, total, average: avgCat[category] ? Math.round(avgCat[category]) : null, budget: budgets?.[category] || null })),
    topMerchants: Object.values(cur.byMerchant).sort((a, b) => b.total - a.total).slice(0, 8),
    movements: cur.count, provisionalMovements: cur.provisional,
    hasStatement: covered.has(m),
    statements: cov.have.filter(a => !notOk.includes(a)), notReconciled: notOk, missingStatements: cov.missing, unknownCardPayments: unknown,
    advice,
  };
}
