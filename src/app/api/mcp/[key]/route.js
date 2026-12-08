import { ledgerConfigured, checkKey } from '../../../../lib/server/ledger-store.js';
import { TOOLS, callTool } from '../../../../lib/server/mcp-tools.js';

/**
 * Conector MCP (Streamable HTTP, sin estado) para que Claude consulte tus finanzas.
 * La dirección lleva tu llave: /api/mcp/<MM_ACCESS_KEY>. No la compartas.
 */
const PROTOCOL = '2025-06-18';
const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg) {
  const { id, method, params } = msg || {};
  if (id === undefined || id === null) return null; // notificación: no lleva respuesta
  switch (method) {
    case 'initialize':
      return rpc(id, {
        protocolVersion: params?.protocolVersion || PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'moneymap', title: 'MoneyMap — mis finanzas', version: '1.0.0' },
        instructions: 'Finanzas personales de la dueña de este MoneyMap, en pesos colombianos. Los extractos son la fuente confiable; las alertas del banco son provisionales hasta que llega el extracto. Revisa estado_de_los_datos antes de afirmar que falta o no existe algo.',
      });
    case 'ping':
      return rpc(id, {});
    case 'tools/list':
      return rpc(id, { tools: TOOLS });
    case 'tools/call':
      try {
        const out = await callTool(params?.name, params?.arguments || {});
        return rpc(id, { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: Array.isArray(out) ? { items: out } : out });
      } catch (e) {
        return rpc(id, { content: [{ type: 'text', text: e.message || 'Algo falló' }], isError: true });
      }
    default:
      return rpcError(id, -32601, `Método no soportado: ${method}`);
  }
}

export async function POST(req, { params }) {
  const { key } = await params;
  if (!ledgerConfigured()) return Response.json(rpcError(null, -32000, 'MoneyMap no tiene base de datos configurada'), { status: 501 });
  if (!checkKey(key)) return Response.json(rpcError(null, -32001, 'Llave incorrecta'), { status: 401 });
  let body;
  try { body = await req.json(); } catch { return Response.json(rpcError(null, -32700, 'JSON inválido'), { status: 400 }); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(handle))).filter(Boolean);
    return out.length ? Response.json(out) : new Response(null, { status: 202 });
  }
  const out = await handle(body);
  return out ? Response.json(out, { headers: { 'cache-control': 'no-store' } }) : new Response(null, { status: 202 });
}

// Este conector no abre flujos por GET
export function GET() {
  return new Response(null, { status: 405, headers: { allow: 'POST' } });
}
