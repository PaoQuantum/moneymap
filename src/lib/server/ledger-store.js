import { timingSafeEqual } from 'node:crypto';
import { kv, kvConfigured } from './kv.js';
import { emptyLedger, addAlert } from '../ledger.js';
import { addDocument } from '../store.js';

/**
 * Tu libro de finanzas en el servidor (un solo usuario: tú).
 * Lo que llega por correo entra a una cola (RPUSH), así dos correos al mismo tiempo no se pisan.
 * Al leer, se aplica lo que falte de la cola (el libro recuerda hasta dónde la leyó, en `queued`).
 * Aplicar dos veces lo mismo no duplica nada: alertas y extractos tienen id fijo.
 */
const LEDGER = 'mm:ledger';
const QUEUE = 'mm:queue';

export const ledgerConfigured = () => kvConfigured() && !!process.env.MM_ACCESS_KEY;

export function checkKey(given) {
  const real = process.env.MM_ACCESS_KEY;
  if (!real || !given) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(real);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function keyFrom(req) {
  const h = req.headers.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7) : req.headers.get('x-mm-key');
}

export async function enqueue(item) {
  await kv(['RPUSH', QUEUE, JSON.stringify({ ...item, at: new Date().toISOString() })]);
}

function apply(ledger, item) {
  if (item.type === 'alert') return addAlert(ledger, item.alert, { messageId: item.messageId }).ledger;
  if (item.type === 'doc') {
    const rev = ledger.rev + 1;
    const res = { ...item.result, doc: { ...item.result.doc, addedRev: rev } };
    const { data } = addDocument(ledger, res);
    return { ...data, rev };
  }
  if (item.type === 'note') {
    const notes = [{ at: item.at, from: item.from, subject: item.subject, text: item.text }, ...(ledger.notes || [])].slice(0, 20);
    return { ...ledger, notes };
  }
  return ledger;
}

// Lee el libro y aplica lo que llegó por correo desde la última vez
export async function loadLedger() {
  const raw = await kv(['GET', LEDGER]);
  let ledger = raw ? { ...emptyLedger(), ...(typeof raw === 'string' ? JSON.parse(raw) : raw) } : emptyLedger();
  const from = ledger.queued || 0;
  const queue = (await kv(['LRANGE', QUEUE, from, -1])) || [];
  for (const q of queue) {
    try { ledger = apply(ledger, typeof q === 'string' ? JSON.parse(q) : q); } catch { /* un correo raro no tumba el libro */ }
  }
  if (queue.length) {
    ledger = { ...ledger, queued: from + queue.length };
    await saveLedger(ledger);
  }
  return ledger;
}

export async function saveLedger(ledger) {
  await kv(['SET', LEDGER, JSON.stringify(ledger)]);
}
