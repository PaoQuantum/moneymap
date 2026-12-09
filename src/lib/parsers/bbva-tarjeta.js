import { parseUSNumber, toISODate } from './utils.js';

/**
 * BBVA · Tarjeta de crédito
 * Formato de cada movimiento: ddmmaaaa  autorización  descripción  [tasa]  [NN DE NN]  valor ...
 * Un mismo extracto puede traer varias tarjetas (titular y amparadas).
 */
export const bbvaTarjeta = {
  id: 'bbva-tarjeta',
  bank: 'BBVA',
  product: 'Tarjeta de crédito',

  detect(lines) {
    const t = lines.map(l => l.text).join('\n');
    return /MOVIMIENTOS DE ESTE MES/.test(t) && /TARJETA\s+\d{6}\*{6}\d{4}/.test(t);
  },

  parse(lines) {
    const transactions = [];
    const cards = [];
    let currentCard = null;
    const headerDates = [];
    let rates = [];
    let inMovements = false;
    let thisMonth = false;
    const header = [];
    let monthCharges = 0, monthCredits = 0;

    for (const line of lines) {
      const text = line.text.trim();
      if (/MOVIMIENTOS DE ESTE MES/.test(text)) { thisMonth = true; continue; }
      if (/MOVIMIENTOS ANTERIORES/.test(text)) { thisMonth = false; continue; }
      const card = text.match(/TARJETA\s+\d{6}\*{6}(\d{4})/);
      if (card) {
        currentCard = card[1];
        if (!cards.includes(currentCard)) cards.push(currentCard);
        inMovements = true;
        continue;
      }
      if (!inMovements) {
        header.push(text);
        for (const d of text.matchAll(/\b(\d{2})-(\d{2})-(\d{4})\b/g)) headerDates.push(toISODate(d[1], d[2], d[3]));
        const r = text.match(/(\d{1,2}\.\d{2})%\s*E\.A\./);
        if (r) rates.push(Number(r[1]));
        continue;
      }

      const m = text.match(/^(\d{2})(\d{2})(\d{4})\s+\d{6}\s+(.+)$/);
      if (!m) continue;
      const [, d, mo, y, rest] = m;
      const parts = rest.split(/\s{2,}/).map(s => s.trim()).filter(Boolean);
      const description = parts.shift();
      const tail = parts.join('   ');

      const isCredit = /^-\s|^-$|\s-\s/.test(tail) || /^-/.test(tail);
      const inst = tail.match(/(\d{2})\s+DE\s+(\d{2})/);
      let rate = null;
      let amountStr;
      if (inst) {
        const before = tail.slice(0, inst.index).match(/([\d.]+)\s*$/);
        rate = before ? Number(before[1]) : null;
        amountStr = tail.slice(inst.index + inst[0].length).match(/[\d,]+\.\d{2}/)?.[0];
      } else {
        const nums = tail.match(/[\d,]*\.\d{2}/g) || [];
        amountStr = nums[nums.length - 1];
        if (nums.length > 1) rate = Number(nums[0]);
      }
      const amount = parseUSNumber(amountStr);
      if (amount == null) continue;
      if (thisMonth) { if (isCredit) monthCredits += amount; else monthCharges += amount; }

      transactions.push({
        date: toISODate(d, mo, y),
        description,
        // En la tarjeta: negativo = cargo (lo debes), positivo = pago o devolución a tu favor
        amount: isCredit ? amount : -amount,
        currency: 'COP',
        card: currentCard,
        installments: inst ? { current: Number(inst[1]), total: Number(inst[2]) } : null,
        rate: rate || null,
        page: line.page,
        line: text,
      });
    }

    const validDates = headerDates.filter(Boolean).sort();
    const corte = validDates.length ? validDates[validDates.length - 2] || validDates[0] : null;
    const due = validDates.length ? validDates[validDates.length - 1] : null;

    // Resumen del extracto: "saldo anterior  fecha de corte", luego compras del mes, [x  intereses], [x  x], pagos, saldo nuevo
    const totals = summary(header);
    const near = (a, b) => Math.abs(a - b) < 1;
    const ok = !!totals
      && near(monthCharges, totals.charges) && near(monthCredits, totals.credits)
      && near(totals.previous + totals.charges + totals.interest - totals.credits, totals.balance);

    return {
      accountLast4: cards[0] || null,
      cards,
      // Aproximado: del día siguiente al corte del mes anterior hasta este corte
      periodStart: corte ? (() => { const [y, m, d] = corte.split('-').map(Number); return new Date(Date.UTC(y, m - 2, d + 1)).toISOString().slice(0, 10); })() : null,
      periodEnd: corte,
      dueDate: due !== corte ? due : null,
      transactions,
      check: {
        ok,
        label: ok
          ? `Los cargos del mes suman las compras del resumen y el saldo anterior más cargos e intereses, menos pagos, da el nuevo saldo (${cards.map(c => '*' + c).join(', ')}).`
          : totals
            ? 'Los movimientos no cuadran con el resumen del extracto: puede faltar una línea. Revisa este documento.'
            : `Leí ${transactions.length} movimientos, pero no encontré el resumen del extracto para comprobarlos.`,
      },
      facts: totals ? { openingBalance: totals.previous, closingBalance: totals.balance, interest: totals.interest } : undefined,
      facts: { rateEA: rates.length ? Math.max(...rates) : null },
    };
  },
};

function summary(header) {
  // Ancla: la línea "x  intereses" (dos valores, sin fecha). Antes: saldo anterior y compras del mes. Después: una línea, pagos y saldo nuevo.
  const money = /[\d,]+\.\d{2}/g;
  const num = t => { const m = String(t || '').match(/(-)?\s*([\d,]+\.\d{2})/); return m ? (m[1] ? -1 : 1) * parseUSNumber(m[2]) : null; };
  const k = header.findIndex(t => /^[\d,]+\.\d{2}\s+[\d,]+\.\d{2}$/.test(t));
  if (k < 2 || header.length < k + 4) return null;
  const previous = num(header[k - 2]);
  const charges = num(header[k - 1]);
  const interest = parseUSNumber(header[k].match(money)[1]);
  const credits = num(header[k + 2]);
  const balance = num(header[k + 3]);
  if ([previous, charges, interest, credits, balance].some(v => v == null)) return null;
  return { previous, charges, interest, credits, balance };
}
