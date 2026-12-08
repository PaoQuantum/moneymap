/**
 * Lee los correos de alerta de los bancos (compras, pagos PSE, transferencias, Bre-B)
 * y los convierte en un movimiento provisional. El extracto del mes, cuando llegue,
 * es el que manda: las alertas solo sirven para estar al día entre extracto y extracto.
 *
 * Devuelve null si el correo no es una alerta de movimiento (publicidad, inicio de sesión…).
 * Nunca guarda el nombre completo de otra persona: de Bre-B solo queda la llave enmascarada.
 */

// "$25,400.00" (formato gringo de BBVA) o "$ 1.175.000,00" (formato colombiano)
export function parseMoney(raw) {
  if (!raw) return null;
  const s = String(raw).replace(/[^\d.,]/g, '');
  if (!s) return null;
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
  let n;
  if (lastComma > lastDot && s.length - lastComma === 3) n = Number(s.replace(/\./g, '').replace(',', '.'));
  else if (lastDot > lastComma && s.length - lastDot === 3) n = Number(s.replace(/,/g, ''));
  else n = Number(s.replace(/[.,]/g, ''));
  return Number.isFinite(n) ? n : null;
}

// Quita la tabla del correo (| y *) y deja el texto en una sola línea
export function cleanText(text) {
  return String(text || '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[|*]/g, ' ')
    .replace(/&lt;|&gt;|[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Valor que sigue a una etiqueta: "Valor: $25,400.00" → "$25,400.00"
function field(t, label, stop = 40) {
  const m = t.match(new RegExp(`${label}\\s*:?\\s*(.{1,${stop}}?)(?=\\s+[A-ZÁÉÍÓÚ][a-záéíóúñ]+(?:\\s[a-záéíóúñ]+){0,4}\\s*:|$)`));
  return m ? m[1].trim() : null;
}

const iso = (d, m, y) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

function dateFrom(t) {
  let m = t.match(/(20\d{2})[-/](\d{2})[-/](\d{2})/);
  if (m) return iso(m[3], m[2], m[1]);
  m = t.match(/(\d{2})\/(\d{2})\/(20\d{2})/);
  if (m) return iso(m[1], m[2], m[3]);
  return null;
}
function timeFrom(t) {
  const m = t.match(/\b(\d{1,2}):(\d{2})(?:\s*([ap])\.?\s*m\.?)?/i);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]?.toLowerCase() === 'p' && h < 12) h += 12;
  if (m[3]?.toLowerCase() === 'a' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}
const last4 = s => (s && (s.match(/(\d{4})(?!.*\d)/) || [])[1]) || null;
const maskKey = k => (k ? '*' + String(k).replace(/^@/, '').slice(-4) : '');

function make({ date, time, amount, description, product, source }) {
  if (!date || !amount) return null;
  return { date, time: time || null, amount, description: description.replace(/\s+/g, ' ').trim(), product: product || null, source };
}

function bbva(subject, t) {
  const valor = parseMoney(field(t, 'Valor'));
  const date = dateFrom(field(t, 'Fecha de la operación') || field(t, 'Fecha y hora') || t);
  const time = timeFrom((t.match(/Hora\s*:\s*(\d{1,2}:\d{2})/) || [])[1] || '');

  if (/Compra Exitosa/i.test(subject)) {
    const est = field(t, 'Establecimiento', 60);
    const card = last4(field(t, 'Tarjeta terminada en'));
    return make({ date, time, amount: -valor, description: `COMPRA EN ${est}`, product: card && `Tarjeta débito *${card}`, source: 'BBVA' });
  }
  if (/Pagos PSE|Pago PSE/i.test(subject) || /Tipo de transacción:\s*Pago PSE/i.test(t)) {
    const est = field(t, 'Establecimiento', 60);
    const acc = last4(field(t, 'Cuenta terminada en'));
    return make({ date, time, amount: -valor, description: `PAGO POR PSE A ${est}`, product: acc && `Cuenta *${acc}`, source: 'BBVA' });
  }
  if (/Notificación de Transferencias/i.test(subject)) {
    const acc = last4(field(t, 'Cuenta terminada en'));
    const dest = last4(field(t, 'Cuenta destino terminada en'));
    return make({ date, time, amount: -valor, description: `TRANSFERENCIA A CUENTA *${dest || '????'}`, product: acc && `Cuenta *${acc}`, source: 'BBVA' });
  }
  if (/Recibiste una transferencia/i.test(subject)) {
    const v = parseMoney((t.match(/Valor\s+(\$\s*[\d.,]+)/i) || [])[1]);
    const from = (t.match(/Desde donde se envía\s+(.+?)\s+Donde lo recibiste/i) || [])[1];
    const ref = (t.match(/Referencia\s+(.+?)\s+(Solo con|Con el fin|$)/i) || [])[1];
    const acc = last4((t.match(/Donde lo recibiste\s+(.+?)\s+Fecha/i) || [])[1]);
    const fh = (t.match(/Fecha y hora\s+(.+?)\s+Referencia/i) || [])[1] || t;
    return make({ date: dateFrom(fh), time: timeFrom(fh), amount: v, description: `RECIBISTE TRANSFERENCIA DE ${from || 'otro banco'}${ref ? ' · ' + ref : ''}`, product: acc && `Cuenta *${acc}`, source: 'BBVA' });
  }
  if (/envío con llave fue exitoso|Bre-B/i.test(subject + ' ' + t) && /Valor enviado/i.test(t)) {
    const v = parseMoney((t.match(/Valor enviado\s+(\$\s*[\d.,]+)/i) || [])[1]);
    const llave = (t.match(/La llave\s+(\S+)\s+recibió/i) || [])[1];
    const bank = (t.match(/Entidad que recibe\s+(.+?)\s+Tipo de llave/i) || [])[1];
    const acc = last4((t.match(/Cuenta origen\s+(\S+)/i) || [])[1]);
    const fh = (t.match(/Fecha y hora\s+(\S+\s+\S+)/i) || [])[1] || t;
    return make({ date: dateFrom(fh), time: timeFrom(fh), amount: -v, description: `ENVIO POR BRE-B A LLAVE ${maskKey(llave)}${bank ? ' (' + bank + ')' : ''}`, product: acc && `Cuenta *${acc}`, source: 'BBVA' });
  }
  return null;
}

// Bancolombia y Amex de Bancolombia: alertas de una sola frase
function bancolombia(t) {
  const date = dateFrom(t);
  const time = timeFrom(t.replace(/\d{2}\/\d{2}\/\d{4}/, ''));
  const prod = t.match(/(T\.?\s?Cred|T\.?\s?Deb|tarjeta|cuenta|producto)\s*\*?\s*(\d{4})/i);
  const product = prod ? `${/cred/i.test(prod[1]) ? 'Tarjeta crédito' : /deb|tarjeta/i.test(prod[1]) ? 'Tarjeta débito' : 'Cuenta'} *${prod[2]}` : null;
  const money = '\\$\\s*([\\d.,]+)';
  let m;
  if ((m = t.match(new RegExp(`(?:Compraste|Compra por)\\s*${money}\\s+en\\s+(.+?)(?:\\s+con tu|\\s+\\d{1,2}:\\d{2}|,|\\.\\s)`, 'i')))) {
    return make({ date, time, amount: -parseMoney(m[1]), description: `COMPRA EN ${m[2]}`, product, source: 'Bancolombia' });
  }
  if ((m = t.match(new RegExp(`Pagaste\\s*${money}\\s+(?:a|en)\\s+(.+?)(?:\\s+desde|\\s+con|,|\\.\\s)`, 'i')))) {
    return make({ date, time, amount: -parseMoney(m[1]), description: `PAGO A ${m[2]}`, product, source: 'Bancolombia' });
  }
  if ((m = t.match(new RegExp(`Transferiste\\s*${money}.*?a la cuenta\\s*\\*?(\\d{4})`, 'i')))) {
    return make({ date, time, amount: -parseMoney(m[1]), description: `TRANSFERENCIA A CUENTA *${m[2]}`, product, source: 'Bancolombia' });
  }
  if ((m = t.match(new RegExp(`Retiraste\\s*${money}`, 'i')))) {
    return make({ date, time, amount: -parseMoney(m[1]), description: 'RETIRO EN CAJERO', product, source: 'Bancolombia' });
  }
  if ((m = t.match(new RegExp(`Recibiste\\s+(?:un pago|una transferencia).*?(?:por)?\\s*${money}`, 'i')))) {
    return make({ date, time, amount: parseMoney(m[1]), description: 'RECIBISTE TRANSFERENCIA', product, source: 'Bancolombia' });
  }
  return null;
}

export function parseAlert({ from = '', subject = '', text = '' }) {
  const t = cleanText(text);
  const f = from.toLowerCase();
  if (/bbva/.test(f)) return bbva(subject, t);
  if (/bancolombia/.test(f)) return bancolombia(t);
  return null;
}
