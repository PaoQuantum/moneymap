import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAlert, parseMoney } from '../src/lib/alerts/parse.js';
import { classify } from '../src/lib/engine/classify.js';

// Correos de ejemplo con la misma forma que mandan los bancos (datos inventados)
const BBVA_COMPRA = `| *Ref:00000001* En BBVA nos transformamos para poner en tus manos todas las oportunidades del mundo. A continuación encuentras el comprobante de la transacción que realizaste. *Detalles de la operación:* |\n\n| * *Tarjeta terminada en:* *1111* *Fecha de la operación:* 2026-11-04* *Establecimiento:* Bold*cafe demo* *Valor:* $25,400.00* *Hora:* 09:32 |\n\n| Gracias por utilizar nuestros Canales Transaccionales.`;
const BBVA_PSE = `| Ref: 00000001 |\n| *Tipo de transacción:* |\n\n| |\n| Pago PSE |\n| *Cuenta terminada en:* |\n| *2222 |\n| *Fecha de la operación:* |\n| 2026-12-01 |\n| *Establecimiento:* |\n| Empresa Demo S.A |\n| *Valor:* |\n| $97,881.00 |\n| *Hora:* |\n| 13:23 |\n| *Recuerda que:* Nunca te contactaremos`;
const BBVA_TRANSF = `| *Tipo de transacción:* |\n| Transferencia de BBVA a BBVA |\n| *Cuenta terminada en:* |\n| *2222 |\n| *Cuenta destino terminada en:* |\n| *3333 |\n| *Fecha de la operación:* |\n| 2026-12-07 |\n| *Valor:* |\n| $38,000.00 |\n| *Hora:* |\n| 11:03 |\n| *Recuerda que:*`;
const BBVA_RECIBIDA = `| * Te enviaron una transferencia desde BANCO DEMO.* La verás reflejada en tu Cuenta de ahorro terminada en *2222. |\n| *Detalles de la transferencia * |\n| Valor |\n| *$ 1.175.000,00 * |\n| Desde donde se envía |\n| *BANCO DEMO * |\n| Donde lo recibiste |\n| *Cuenta de ahorro *2222 * |\n| Fecha y hora |\n| *09/11/2026 08:13 a.m. * |\n| Referencia |\n| *PAGO DE PROVEEDORES * |\n| Solo con el número de celular`;
const BBVA_BREB = `Tu envío con llave fue exitoso\n| Fulana , tu envío a través de Bre-B fue exitoso. La llave @DEMOLLAVE77 recibió el valor que le enviaste. |\n| *Detalles de la operación* |\n| Fecha y hora |\n| *2026/11/25 10:37* |\n| Valor enviado |\n| *$ 508.000,00* |\n| Persona que recibe |\n| *NOMBRE COMPLETO INVENTADO* |\n| Entidad que recibe |\n| *Banco Demo* |\n| Tipo de llave |\n| *Alfanumérica* |\n| Cuenta origen |\n| ******2222* |`;

test('parseMoney entiende los dos formatos', () => {
  assert.equal(parseMoney('$25,400.00'), 25400);
  assert.equal(parseMoney('$ 1.175.000,00'), 1175000);
  assert.equal(parseMoney('$ 508.000,00'), 508000);
  assert.equal(parseMoney('$97,881.00'), 97881);
});

test('BBVA: compra con tarjeta', () => {
  const a = parseAlert({ from: 'BBVA@bbvanet.com.co', subject: 'Compra Exitosa', text: BBVA_COMPRA });
  assert.deepEqual([a.date, a.time, a.amount, a.product], ['2026-11-04', '09:32', -25400, 'Tarjeta débito *1111']);
  assert.match(a.description, /^COMPRA EN Bold.cafe demo$/);
  assert.equal(classify(a).kind, 'expense');
});

test('BBVA: pago PSE', () => {
  const a = parseAlert({ from: 'BBVA@bbvanet.com.co', subject: 'BBVA Net - Pagos PSE', text: BBVA_PSE });
  assert.deepEqual([a.date, a.time, a.amount, a.description, a.product], ['2026-12-01', '13:23', -97881, 'PAGO POR PSE A Empresa Demo S.A', 'Cuenta *2222']);
});

test('BBVA: transferencia enviada', () => {
  const a = parseAlert({ from: 'BBVA@bbvanet.com.co', subject: 'BBVA Móvil - Notificación de Transferencias', text: BBVA_TRANSF });
  assert.deepEqual([a.date, a.amount, a.description], ['2026-12-07', -38000, 'TRANSFERENCIA A CUENTA *3333']);
  assert.equal(classify(a).kind, 'transfer_out');
});

test('BBVA: transferencia recibida', () => {
  const a = parseAlert({ from: 'BBVA@bbvanet.com.co', subject: 'Recibiste una transferencia', text: BBVA_RECIBIDA });
  assert.deepEqual([a.date, a.time, a.amount], ['2026-11-09', '08:13', 1175000]);
  assert.match(a.description, /BANCO DEMO · PAGO DE PROVEEDORES/);
  assert.equal(classify(a).kind, 'income');
});

test('BBVA: envío Bre-B sin el nombre de quien recibe', () => {
  const a = parseAlert({ from: 'notificacionesBreB@bbva.com', subject: 'Tu envío con llave fue exitoso', text: BBVA_BREB });
  assert.deepEqual([a.date, a.time, a.amount], ['2026-11-25', '10:37', -508000]);
  assert.equal(a.description, 'ENVIO POR BRE-B A LLAVE *VE77 (Banco Demo)');
  assert.doesNotMatch(JSON.stringify(a), /INVENTADO/);
  assert.equal(classify(a).kind, 'transfer_out');
});

test('Bancolombia: compra con tarjeta de crédito', () => {
  const a = parseAlert({ from: 'alertasynotificaciones@an.notificacionesbancolombia.com', subject: 'Alertas y Notificaciones', text: 'Bancolombia: Compraste $45.900,00 en TIENDA DEMO con tu T.Cred *4444, el 05/12/2026 a las 19:20. Si tienes dudas, llámanos.' });
  assert.deepEqual([a.date, a.time, a.amount, a.description, a.product], ['2026-12-05', '19:20', -45900, 'COMPRA EN TIENDA DEMO', 'Tarjeta crédito *4444']);
});

test('Correos que no son movimientos se ignoran', () => {
  assert.equal(parseAlert({ from: 'bbva@bbvanet.com.co', subject: 'Importante: Confirmación de ingreso en nuestros canales digitales.', text: 'Ingresaste a la app' }), null);
  assert.equal(parseAlert({ from: 'bbva@bbvanet.com.co', subject: 'Tu nómina llegó con beneficios', text: 'Conoce los beneficios' }), null);
});
