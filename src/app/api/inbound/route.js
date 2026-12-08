import { inboxConfigured, putItem, validToken, MAX_BYTES } from '../../../lib/server/inbox-store.js';
import { ledgerConfigured, enqueue } from '../../../lib/server/ledger-store.js';
import { parseAlert, cleanText } from '../../../lib/alerts/parse.js';
import { readStatement, pdfPasswords } from '../../../lib/server/pdf.js';

/**
 * Recibe los correos reenviados (webhook de entrada de Postmark).
 *
 * Con tu libro en el servidor (MM_ACCESS_KEY + base de datos):
 *  - extractos en PDF: se abren aquí con tu clave guardada en Vercel y entran como movimientos
 *  - alertas del banco: entran como movimientos provisionales
 *  - cualquier otro correo (por ejemplo, el código de confirmación de Gmail): queda como nota
 * Sin libro en el servidor: se usa el buzón temporal de antes (el navegador abre los PDF).
 */
export const maxDuration = 60;

export async function POST(req) {
  const secret = process.env.INBOUND_SECRET;
  if (!secret || new URL(req.url).searchParams.get('secret') !== secret) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const mail = await req.json();
  const base = {
    messageId: String(mail.MessageID || ''),
    from: String(mail.FromFull?.Email || mail.From || '').slice(0, 200),
    subject: String(mail.Subject || '').slice(0, 300),
    date: mail.Date ? new Date(mail.Date).toISOString() : new Date().toISOString(),
  };
  const pdfs = (mail.Attachments || []).filter(a => (/pdf/i.test(a.ContentType || '') || /\.pdf$/i.test(a.Name || '')) && a.Content);

  if (ledgerConfigured()) {
    const result = { alerts: 0, statements: 0, skipped: [] };
    for (const a of pdfs) {
      const bytes = Uint8Array.from(Buffer.from(a.Content, 'base64'));
      if (bytes.length > MAX_BYTES) { result.skipped.push('too_big'); continue; }
      const r = await readStatement({ bytes, filename: String(a.Name || 'extracto.pdf').slice(0, 150), origin: { type: 'email', from: base.from, messageId: base.messageId } });
      if (r.ok) { await enqueue({ type: 'doc', result: r }); result.statements++; }
      else {
        result.skipped.push(r.reason);
        await enqueue({ type: 'note', ...base, text: r.reason === 'password' && !pdfPasswords().length
          ? `Llegó el extracto "${a.Name}" pero falta tu clave en Vercel (MM_PDF_PASSWORD).`
          : `Llegó "${a.Name}" pero no lo pude leer (${r.reason || r.message}).` });
      }
    }
    if (!pdfs.length) {
      const text = mail.TextBody || mail.HtmlBody?.replace(/<[^>]+>/g, ' ') || '';
      const alert = parseAlert({ from: base.from, subject: base.subject, text });
      if (alert) { await enqueue({ type: 'alert', alert, messageId: base.messageId }); result.alerts++; }
      else await enqueue({ type: 'note', ...base, text: cleanText(text).slice(0, 600) });
    }
    return Response.json({ ok: true, ...result });
  }

  // --- Buzón temporal (sin libro en el servidor) ---
  if (!inboxConfigured()) return Response.json({ error: 'not_configured' }, { status: 501 });
  const token = String(mail.MailboxHash || '').toLowerCase();
  // Respondemos 200 aunque el token no sirva, para que el proveedor no reintente sin fin
  if (!validToken(token)) return Response.json({ ok: true, stored: 0 });
  let stored = 0;
  for (const [i, a] of pdfs.entries()) {
    const size = Number(a.ContentLength) || Math.floor((a.Content || '').length * 0.75);
    if (size > MAX_BYTES) continue;
    const id = `${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 8)}`;
    await putItem(token, { ...base, id, kind: 'pdf', filename: String(a.Name || 'extracto.pdf').slice(0, 150), size }, a.Content);
    stored++;
  }
  if (!stored) {
    const text = String(mail.TextBody || mail.StrippedTextReply || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    const id = `${Date.now().toString(36)}m${Math.random().toString(36).slice(2, 8)}`;
    await putItem(token, { ...base, id, kind: 'message', text }, null);
  }
  return Response.json({ ok: true, stored });
}
