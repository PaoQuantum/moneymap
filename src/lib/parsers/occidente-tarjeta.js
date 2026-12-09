import { parseUSNumber, toISODate } from './utils.js';

/**
 * Banco de Occidente · Tarjeta de crédito (Credencial)
 *
 * Cada fila: DESCRIPCIÓN · COMPROBANTE · (CIUDAD) · DÍA/MES · VALOR COMPRA · CARGOS Y ABONOS · SALDO DIFERIDO · PLAZO · CUOTAS · TASA
 * Las compras cuentan por su VALOR COMPRA; los pagos y cargos del banco (seguro, 4x1000) por CARGOS Y ABONOS.
 * Se comprueba: TOTAL CARGOS DEL MES = compras + cargos + intereses corrientes, y
 * saldo anterior + total cargos + pagos = nuevo saldo.
 */
const NUM = '(-?[\\d,]+\\.\\d{2})';
const ROW = new RegExp(`^(.+?)\\s+(\\d{5,7})\\s+(?:(.+?)\\s+)?(\\d{2})\\/(\\d{2})\\s+${NUM}\\s+${NUM}\\s+${NUM}\\s+\\d+\\s+\\d+\\s+\\d+\\s+[\\d.]+$`);
const money = label => new RegExp(`${label}\\s*\\$\\s*${NUM}`, 'i');

export const occidenteTarjeta = {
  id: 'occidente-tarjeta',
  bank: 'Banco de Occidente',
  product: 'Tarjeta de crédito',

  detect(lines) {
    const t = lines.map(l => l.text).join('\n');
    return /OCCIDENTE/i.test(t) && /TARJETA No\./i.test(t) && /NUEVOS CONSUMOS FACTURADOS/i.test(t);
  },

  parse(lines) {
    const text = lines.map(l => l.text).join('\n');
    const corte = text.match(/FECHA DE CORTE\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/i);
    const card = text.match(/TARJETA No\.\s*([\d*-]+)/i);
    const cMonth = corte ? Number(corte[2]) : null;
    const cYear = corte ? Number(corte[3]) : null;
    const dateFor = (d, m) => {
      if (!cMonth) return null;
      const y = Number(m) > cMonth ? cYear - 1 : cYear;
      return toISODate(d, m, y);
    };

    const transactions = [];
    for (const line of lines) {
      const m = line.text.trim().match(ROW);
      if (!m) continue;
      const [, desc, , city, d, mo, compraStr, cargoStr] = m;
      const compra = parseUSNumber(compraStr) || 0;
      const cargo = parseUSNumber(cargoStr) || 0;
      // Compra: se cuenta completa una sola vez (aunque se difiera). Pago o cargo del banco: lo que dice la columna de cargos.
      const amount = compra > 0 ? -compra : -cargo;
      if (!amount) continue;
      transactions.push({
        date: dateFor(d, mo),
        description: [desc.trim(), city?.trim()].filter(Boolean).join(' · '),
        amount,
        currency: 'COP',
        page: line.page,
        line: line.text.trim(),
      });
    }

    const get = label => { const x = text.match(money(label)); return x ? parseUSNumber(x[1]) : null; };
    const prev = get('SALDO ANTERIOR');
    const totCargos = get('TOTAL CARGOS DEL MES');
    const pagos = get('PAGOS Y CREDITOS');
    const intereses = get('INTERESES CORRIENTES') || 0;
    const nuevo = get('NUEVO SALDO');
    const charges = -transactions.filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0);
    const near = (a, b) => Math.abs(a - b) < 0.015;
    const totalsOk = totCargos != null && near(charges + intereses, totCargos);
    const balanceOk = prev != null && nuevo != null && pagos != null && near(prev + totCargos + pagos, nuevo);
    const ok = totalsOk && balanceOk;

    return {
      accountLast4: card ? card[1].replace(/\D/g, '').slice(-4) || null : null,
      // El periodo va del día siguiente al corte anterior hasta este corte
      periodStart: corte ? (() => { const dt = new Date(Date.UTC(cYear, cMonth - 2, Number(corte[1]) + 1)); return dt.toISOString().slice(0, 10); })() : null,
      periodEnd: corte ? toISODate(corte[1], corte[2], corte[3]) : null,
      transactions,
      check: {
        ok,
        label: ok
          ? 'Las compras y cargos suman el total de cargos del mes, y el saldo anterior más cargos menos pagos da el nuevo saldo.'
          : 'Los movimientos no cuadran con el resumen del extracto. Puede faltar una línea: revisa este documento.',
      },
      facts: { openingBalance: prev, closingBalance: nuevo, interest: intereses },
    };
  },
};
