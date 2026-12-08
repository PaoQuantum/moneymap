'use client';
/**
 * Conexión con tu servidor de MoneyMap (tu libro en Vercel).
 * La llave (MM_ACCESS_KEY) se guarda solo en este navegador.
 */
const KEY = 'moneymap:cloudKey';

export const getCloudKey = () => (typeof window === 'undefined' ? null : window.localStorage.getItem(KEY));
export const setCloudKey = k => (k ? window.localStorage.setItem(KEY, k) : window.localStorage.removeItem(KEY));

async function call(method, body) {
  const res = await fetch('/api/ledger', {
    method,
    headers: { authorization: `Bearer ${getCloudKey()}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  if (res.status === 401) throw Object.assign(new Error('La llave no es correcta.'), { code: 'unauthorized' });
  if (res.status === 501) throw Object.assign(new Error('El servidor todavía no tiene base de datos o llave configuradas en Vercel.'), { code: 'not_configured' });
  if (!res.ok) throw new Error('No pude hablar con el servidor.');
  return (await res.json()).ledger;
}

export const pullLedger = () => call('GET');
export const pushLedger = (data, since) => call('PUT', { data, since });
export const addManualRemote = manual => call('POST', { manual });
