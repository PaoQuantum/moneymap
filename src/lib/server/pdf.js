import { extractWithPasswords, PdfPasswordError } from '../pdf/extract.js';
import { processLines } from '../parsers/index.js';

/**
 * Abre y lee un extracto en el servidor, con las claves que guardaste en Vercel
 * (MM_PDF_PASSWORD; si tienes varias, sepáralas con coma). El PDF no se guarda: solo los movimientos.
 */
let pdfjs = null;
async function lib() {
  if (!pdfjs) pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}

export function pdfPasswords() {
  return String(process.env.MM_PDF_PASSWORD || '').split(',').map(s => s.trim()).filter(Boolean);
}

export async function readStatement({ bytes, filename, origin }) {
  const head = new TextDecoder().decode(bytes.slice(0, 1024));
  if (!head.includes('%PDF')) return { ok: false, reason: 'not_pdf' };
  let ex;
  try {
    ex = await extractWithPasswords(await lib(), bytes, pdfPasswords());
  } catch (e) {
    if (e instanceof PdfPasswordError) return { ok: false, reason: 'password' };
    return { ok: false, reason: 'unreadable' };
  }
  return processLines({ lines: ex.lines, pages: ex.pages, filename, origin });
}
