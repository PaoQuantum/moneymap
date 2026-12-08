// El modo demo usa los mismos lectores que un PDF real: todo debe cuadrar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDemo } from '../src/lib/demo.js';
import { buildInsights } from '../src/lib/engine/insights.js';

test('los extractos de ejemplo se leen y cuadran con sus totales', async () => {
  const rs = await buildDemo();
  assert.equal(rs.length, 5);
  for (const r of rs) assert.ok(r.doc.check.ok, `${r.doc.name}: ${r.doc.check.label}`);
});

test('el ejemplo muestra hallazgos para reclamar', async () => {
  const rs = await buildDemo();
  const ins = buildInsights(rs.flatMap(r => r.transactions), rs.map(r => r.doc));
  assert.ok(ins.some(f => f.type === 'recover' && /manejo/i.test(f.title)));
  assert.ok(ins.some(f => /mora/i.test(f.title)));
});
