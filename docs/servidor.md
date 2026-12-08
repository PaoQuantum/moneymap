# MoneyMap con servidor: que se alimente solo

Por defecto MoneyMap guarda todo en el navegador. Con el modo servidor, tu libro vive en tu propia cuenta de Vercel y se llena solo con lo que llega por correo.

## Qué entra y cómo

| Fuente | Cómo llega | Qué tan confiable |
| --- | --- | --- |
| Extractos en PDF | Reenvío automático de Gmail → buzón → el servidor los abre con tu clave | La verdad: cuadran contra los totales del banco |
| Alertas del banco (compras, PSE, transferencias, Bre-B) | Reenvío automático de Gmail → buzón | Provisionales: desaparecen cuando llega el extracto que las cubre |
| Efectivo, Nequi | “Anotar gasto” en la app, o pidiéndoselo a Claude | Lo que tú digas |

## Configuración (una sola vez)

1. **Base de datos**: en Vercel, *Storage* → **Upstash Redis** → conectar al proyecto. Crea `KV_REST_API_URL` y `KV_REST_API_TOKEN`.
2. **Variables** (Settings → Environment Variables, tipo *Sensitive*):
   - `MM_ACCESS_KEY`: tu llave (mínimo 20 caracteres). La pide la app y va en la dirección del conector de Claude.
   - `MM_PDF_PASSWORD`: la clave de tus extractos. Si tienes varias, sepáralas con coma.
   - `INBOUND_SECRET`: una cadena al azar que protege el buzón.
3. **Buzón**: en Postmark, crea un *Inbound stream* con la URL `https://<tu-app>/api/inbound?secret=<INBOUND_SECRET>`.
4. **Gmail**: agrega la dirección de Postmark como dirección de reenvío (el código de confirmación aparece en la app, en las notas) y crea un filtro con los remitentes de tus bancos que reenvíe a esa dirección.
5. **App**: abre MoneyMap → *Conectar mi servidor* → pega tu llave. Lo que tengas en el navegador sube la primera vez.

## Claude (conector MCP)

En Claude: *Settings → Connectors → Add custom connector* con la URL `https://<tu-app>/api/mcp/<MM_ACCESS_KEY>`.

Herramientas: `como_voy`, `movimientos`, `resumen_meses`, `estado_de_los_datos`, `anotar_movimiento`, `fijar_presupuesto`.

La URL lleva tu llave: no la compartas. Si se filtra, cambia `MM_ACCESS_KEY` en Vercel y vuelve a desplegar.
