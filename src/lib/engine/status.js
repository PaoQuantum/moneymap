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

function totals(txs) {
  const o = { income: 0, spending: 0, sentToPeople: 0, cardPayments: 0, byCategory: {}, byMerchant: {}, count: txs.length, provisional: 0 };
  for (const t of txs) {
    if (t.provisional) o.provisional++;
    if (t.kind === 'income') o.income += t.amount;
    if (t.kind === 'transfer_out' && t.amount < 0) o.sentToPeople -= t.amount;
    if (t.kind === 'card_payment' && t.amount < 0) o.cardPayments -= t.amount;
    if (SPENDING_KINDS.has(t.kind) && t.amount < 0) {
      o.spending -= t.amount;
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

// Meses con información "completa": tienen al menos un extracto de cuenta
export function monthsWithStatements(docs) {
  return [...new Set(docs.filter(d => /cuenta/i.test(d.product || '')).map(d => d.period).filter(Boolean))].sort();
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
  const projected = isCurrent && day > 3 ? Math.round(cur.spending / day * dim) : cur.spending;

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
    if (!budgets?.[cat] && a && v > a * 1.3 && v - a > 50000) {
      advice.push({ level: 'info', text: `${cat} va en ${fmt(v)}, ${fmt(v - a)} por encima de lo normal para un mes completo (${fmt(a)}).` });
    }
  }
  const income = cur.income || avg('income') || 0;
  if (!isCurrent && income > 0) {
    const free = income - cur.spending - cur.sentToPeople;
    if (free > 0) advice.push({ level: 'good', text: `Te quedaron cerca de ${fmt(free)} libres este mes. Si apartas ${fmt(Math.round(free * 0.5 / 10000) * 10000)} apenas te paguen, ahorras sin sentirlo.` });
  }
  if (cur.cardPayments && !docs.some(d => /tarjeta/i.test(d.product || '') && d.period === m && /bancolombia/i.test(d.bank || ''))) {
    advice.push({ level: 'info', text: `Pagaste ${fmt(cur.cardPayments)} a tarjetas este mes. Sin el extracto de esas tarjetas no sé en qué se fue esa plata.` });
  }

  const top = (obj, n) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);
  return {
    month: m,
    day, daysInMonth: dim, isCurrent,
    income: cur.income, spending: cur.spending, sentToPeople: cur.sentToPeople, cardPayments: cur.cardPayments,
    projectedSpending: projected,
    averageSpending: avgSpend, averageIncome: avg('income'), comparedWith: refMonths,
    byCategory: top(cur.byCategory, 20).map(([category, total]) => ({ category, total, average: avgCat[category] ? Math.round(avgCat[category]) : null, budget: budgets?.[category] || null })),
    topMerchants: Object.values(cur.byMerchant).sort((a, b) => b.total - a.total).slice(0, 8),
    movements: cur.count, provisionalMovements: cur.provisional,
    hasStatement: covered.has(m),
    advice,
  };
}
