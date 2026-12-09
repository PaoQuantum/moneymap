import { processLines } from './parsers/index.js';

/**
 * Datos de ejemplo 100 % inventados, para probar MoneyMap sin subir extractos reales
 * (y para las capturas del README). Se arman como texto de extracto y pasan por los
 * mismos lectores y comprobaciones que un PDF de verdad.
 */

const fmt = n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const L = arr => arr.map((text, i) => ({ page: 1 + Math.floor(i / 45), text }));
const pad = n => String(n).padStart(2, '0');

// Cuenta de ahorros BBVA: cada fila con su saldo, para que el extracto cuadre
function cuenta(month, opening, moves) {
  const mm = pad(month);
  let bal = opening;
  const rows = moves.map(([day, desc, amount], i) => {
    bal += amount;
    const d = `${pad(day)}-${mm}-2026`;
    return `${i + 1} ${d} ${d} ${desc}   ${fmt(Math.abs(amount))}   ${fmt(bal)}`;
  });
  return L([
    'CUENTA DE AHORROS',
    `PERIODO DESDE: 01-${mm}-2026 HASTA: 30-${mm}-2026`,
    `SALDO CIERRE MES ANTERIOR ${fmt(opening)}`,
    ...rows,
    `SALDO FINAL ${fmt(bal)}`,
  ]);
}

// Tarjeta de crédito BBVA (formato de "MOVIMIENTOS DE ESTE MES")
function tarjeta(month, rows) {
  const mm = pad(month);
  const next = pad(month + 1);
  const line = ([day, desc, value, cuotas, card]) => {
    const d = `${pad(day)}${mm}2026`;
    if (value < 0) return { card, text: `${d}   000000   ${desc}   -   ${fmt(-value)}` };
    if (desc.startsWith('CUOTA DE MANEJO')) return { card, text: `${d}   000000   ${desc}   1.00   01 DE 01   ${fmt(value)}   ${fmt(value)}   0.00` };
    if (desc.startsWith('COBRO PRIMA SEGURO')) return { card, text: `${d}   000000   ${desc}    .00   01 DE 01   ${fmt(value)}   ${fmt(value)}   ${fmt(value)}   0.00` };
    return { card, text: `${d}   000000   ${desc}   28.76   00 DE ${pad(cuotas)}   ${fmt(value)}   ${fmt(value)}   0.00   ${fmt(value)}` };
  };
  // Resumen como el del extracto real: saldo anterior, compras del mes, [cupo  intereses], [x  x], pagos, saldo nuevo
  const charges = rows.filter(r => r[2] > 0).reduce((a, r) => a + r[2], 0);
  const credits = rows.filter(r => r[2] < 0).reduce((a, r) => a - r[2], 0);
  const out = ['ESTADO DE CUENTA', `FECHA DE CORTE 30-${mm}-2026   PAGO HASTA 18-${next}-2026`, 'TASA MAXIMA 28.76% E.A.',
    fmt(credits), fmt(charges), `${fmt(5_000_000)}   ${fmt(0)}`, `${fmt(0)}   0`, fmt(credits), fmt(charges),
    'MOVIMIENTOS DE ESTE MES'];
  for (const card of ['1111', '2222']) {
    const mine = rows.map(line).filter(r => r.card === card);
    if (!mine.length) continue;
    out.push(`TARJETA 450000******${card}`, ...mine.map(r => r.text));
  }
  return L(out);
}

const STATEMENTS = [
  {
    filename: 'ejemplo-cuenta-septiembre.pdf',
    lines: cuenta(9, 1_200_000, [
      [1, 'NC ABONO NOMINAS EMPRESA DEMO', 5_200_000],
      [2, 'PAGO POR PSE A GOU PAYMENTS S.', -350_000],
      [3, 'COMPRA EN MERCAR SEDE NORTE', -186_400],
      [5, 'PAGO DE TARJETA DE CREDITO *1111', -900_000],
      [6, 'COMPRA EN RAPPI COLOMBIA', -64_900],
      [8, 'COMPRA EN UBER TRIP', -18_300],
      [10, 'PAGO POR PSE A GASES DE OCCIDE', -32_100],
      [12, 'COMPRA EN SURTIFAMILIAR SEDE SUR', -142_800],
      [15, 'CARGO DEBITO AUTOMATICO NETFLIX', -38_900],
      [18, 'COMPRA EN BODYTECH', -170_000],
      [20, 'CARGO CLIENTE PRIM SEG. SEGURO VIVIENDA', -41_000],
      [22, 'COMPRA EN FARMATODO', -54_300],
      [25, 'COMPRA EN JUAN VALDEZ', -21_500],
      [28, 'ENVIO POR BRE-B A LLAVE DEMO', -120_000],
    ]),
  },
  {
    filename: 'ejemplo-tarjeta-septiembre.pdf',
    lines: tarjeta(9, [
      [4, 'MERCAR SEDE NORTE', 132_500, 36, '1111'],
      [7, 'HOMECENTER DEMO', 389_000, 24, '1111'],
      [11, 'COBRO PRIMA SEGURO INDIVIDU', 4_800, 1, '1111'],
      [14, 'CUOTA DE MANEJO AL 09-2026', 34_700, 1, '1111'],
      [14, 'CUOTA DE MANEJO AL 09-2026', 17_350, 1, '2222'],
      [19, 'SPOTIFY', 26_900, 1, '1111'],
      [21, 'PAGO TARJETA DE CRED', -900_000, 0, '1111'],
    ]),
  },
  {
    filename: 'ejemplo-cuenta-octubre.pdf',
    lines: cuenta(10, 2_948_800, [
      [1, 'NC ABONO NOMINAS EMPRESA DEMO', 5_200_000],
      [2, 'PAGO POR PSE A GOU PAYMENTS S.', -350_000],
      [4, 'COMPRA EN MERCAR SEDE NORTE', -201_300],
      [5, 'PAGO DE TARJETA DE CREDITO *1111', -700_000],
      [7, 'COMPRA EN RAPPI COLOMBIA', -88_200],
      [9, 'COMPRA EN DIDI RIDES', -24_600],
      [10, 'PAGO POR PSE A GASES DE OCCIDE', -29_800],
      [13, 'COMPRA EN SURTIFAMILIAR SEDE SUR', -133_900],
      [15, 'CARGO DEBITO AUTOMATICO NETFLIX', -38_900],
      [18, 'COMPRA EN BODYTECH', -170_000],
      [20, 'CARGO CLIENTE PRIM SEG. SEGURO VIVIENDA', -41_000],
      [23, 'COMPRA EN CREPES Y WAFFLES', -96_000],
      [26, 'PAGO POR PSE A INVERSIONES ETORO', -500_000],
      [29, 'COMPRA EN RAPPI COLOMBIA', -57_300],
    ]),
  },
  {
    filename: 'ejemplo-tarjeta-octubre.pdf',
    lines: tarjeta(10, [
      [3, 'MERCAR SEDE NORTE', 118_900, 36, '1111'],
      [8, 'SHEIN COM', 214_000, 12, '1111'],
      [11, 'COBRO PRIMA SEGURO INDIVIDU', 4_800, 1, '1111'],
      [13, 'CUOTA DE MANEJO AL 10-2026', 34_700, 1, '1111'],
      [13, 'CUOTA DE MANEJO AL 10-2026', 17_350, 1, '2222'],
      [19, 'SPOTIFY', 26_900, 1, '1111'],
      [24, 'CINE COLOMBIA', 48_000, 1, '1111'],
      [25, 'PAGO TARJETA DE CRED', -700_000, 0, '1111'],
    ]),
  },
  {
    filename: 'ejemplo-amex-octubre.pdf',
    lines: L([
      'Bancolombia',
      'Tarjeta: ****9999',
      'Periodo facturado 15 sep - 15 oct. 2026',
      'Pagar antes de oct. 31, 2026',
      'Compras del mes $ 361.740,00',
      'Intereses de mora $ 18.450,00',
      'Moneda: PESOS',
      'Nuevos movimientos',
      '000000 15/09/2026 CUOTA DE MANEJO   $ 50.960,00   1/1   $ 0,00',
      '123456 18/09/2026 FALABELLA DEMO   $ 289.900,00   1/6   1,90 %   25,34 %   $ 48.316,67',
      '123457 27/09/2026 TERPEL DEMO   $ 71.840,00   1/1   $ 0,00',
      '000000 02/10/2026 ABONO SUCURSAL VIRTUAL   $ -300.000,00',
      '000000 15/10/2026 INTERESES MORA   $ 18.450,00',
    ]),
  },
];

/** Procesa los extractos de ejemplo con los mismos lectores que un PDF real. */
export async function buildDemo() {
  const results = [];
  for (const st of STATEMENTS) {
    const r = await processLines({
      lines: st.lines,
      pages: 1,
      filename: st.filename,
      origin: { type: 'demo' },
    });
    if (r.ok) results.push(r);
  }
  return results;
}
