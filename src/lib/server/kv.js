/**
 * Upstash Redis por REST, sin dependencias.
 * Acepta los nombres de variables que crea la integración de Vercel (KV_REST_API_*)
 * y los de Upstash directo (UPSTASH_REDIS_REST_*).
 * Para probar en el computador: MM_DEV_MEMORY=1 guarda todo en la memoria del proceso.
 */
const url = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const tok = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const devMem = () => process.env.MM_DEV_MEMORY === '1' || process.env.INBOX_DEV_MEMORY === '1';

export function kvConfigured() {
  return !!(url() && tok()) || devMem();
}

const mem = globalThis.__mmKv || (globalThis.__mmKv = new Map());

export async function kv(cmd) {
  if (!(url() && tok())) {
    if (!devMem()) throw new Error('storage_not_configured');
    const [op, key, ...rest] = cmd;
    switch (op.toUpperCase()) {
      case 'GET': return mem.has(key) ? mem.get(key) : null;
      case 'SET': mem.set(key, rest[0]); return 'OK';
      case 'DEL': mem.delete(key); return 1;
      case 'INCR': { const v = Number(mem.get(key) || 0) + 1; mem.set(key, String(v)); return v; }
      case 'EXPIRE': return 1;
      case 'RPUSH': { const l = mem.get(key) || []; l.push(...rest); mem.set(key, l); return l.length; }
      case 'LRANGE': return (mem.get(key) || []).slice(rest[0], rest[1] === -1 ? undefined : rest[1] + 1);
      case 'LTRIM': { const l = mem.get(key) || []; mem.set(key, l.slice(rest[0], rest[1] === -1 ? undefined : rest[1] + 1)); return 'OK'; }
      case 'LREM': { const l = (mem.get(key) || []); const i = l.indexOf(rest[1]); if (i >= 0) l.splice(i, 1); return i >= 0 ? 1 : 0; }
      default: throw new Error('op_not_supported_in_memory');
    }
  }
  const res = await fetch(url(), {
    method: 'POST',
    headers: { authorization: `Bearer ${tok()}`, 'content-type': 'application/json' },
    body: JSON.stringify(cmd),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error('storage_error');
  return (await res.json()).result;
}
