'use client';
import { useState } from 'react';
import s from '../app/app.module.css';
import { fmt, fmtDate } from '../lib/engine/insights.js';
import { periodLabel } from '../lib/parsers/utils.js';

const LEVEL = { alert: '🔴', warn: '🟠', info: '🔵', good: '🟢' };
const CATS = ['Mercado', 'Restaurantes y salidas', 'Domicilios', 'Transporte', 'Salud', 'Hogar', 'Compras en línea', 'Entretenimiento', 'Otros gastos'];

/**
 * "¿Cómo voy este mes?": gasto, ritmo, consejos y lo que llegó por alertas
 * (aún sin extracto). Desde aquí también se anota un gasto en efectivo o Nequi.
 */
export default function AlDia({ status, pending, onAdd, cloud, months = [], onMonth }) {
  const [form, setForm] = useState(() => ({ amount: '', description: '', category: 'Mercado', date: new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10) }));
  const [open, setOpen] = useState(false);
  const all = [...new Set([...months, status.month])].sort();
  const i = all.indexOf(status.month);
  const prevM = i > 0 ? all[i - 1] : null;
  const nextM = i < all.length - 1 ? all[i + 1] : null;

  function submit(e) {
    e.preventDefault();
    const amount = -Math.abs(Number(String(form.amount).replace(/[^\d]/g, '')));
    if (!amount || !form.description.trim()) return;
    onAdd({ date: form.date, amount, description: form.description.trim(), category: form.category });
    setForm(f => ({ ...f, amount: '', description: '' }));
    setOpen(false);
  }

  return (
    <div className={s.card} style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <div>
          <div className={s.tileLabel} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {onMonth && <button className={`${s.btn} ${s.btnGhost}`} style={{ padding: '2px 8px' }} aria-label="Mes anterior" disabled={!prevM} onClick={() => onMonth(prevM)}>‹</button>}
            <span>{status.isCurrent ? 'Al día' : 'Mes'} · {periodLabel(status.month)}{status.isCurrent ? ` (día ${status.day} de ${status.daysInMonth})` : ''}</span>
            {onMonth && <button className={`${s.btn} ${s.btnGhost}`} style={{ padding: '2px 8px' }} aria-label="Mes siguiente" disabled={!nextM} onClick={() => onMonth(nextM)}>›</button>}
          </div>
          <div className={s.homeBig}>{fmt(status.spending)}</div>
          <div className={s.small}>
            gastado{status.averageSpending ? ` · tu promedio es ${fmt(status.averageSpending)} al mes` : ''}
            {status.isCurrent && status.projectedSpending !== status.spending ? ` · a este ritmo cerrarías en ${fmt(status.projectedSpending)}` : ''}
          </div>
          <div className={s.small} style={{ marginTop: 4 }}>
            Fijos {fmt(status.fixedSpending)} · variables {fmt(status.variableSpending)}
          </div>
          {(status.sentToPeople > 0 || status.income > 0) && (
            <div className={s.small} style={{ marginTop: 4 }}>
              {status.income > 0 && <>Ingresos {fmt(status.income)}{status.salary ? ` (salario ${fmt(status.salary)})` : ''} · </>}
              {status.sentToPeople > 0 && <>Envíos a personas {fmt(status.sentToPeople)}</>}
            </div>
          )}
        </div>
        <button className={`${s.btn} ${s.btnPrimary}`} onClick={() => setOpen(o => !o)}>+ Anotar gasto</button>
      </div>

      {open && (
        <form onSubmit={submit} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
          <input className={s.input} inputMode="numeric" placeholder="Valor" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} style={{ width: 120 }} />
          <input className={s.input} placeholder="¿En qué? (ej. almuerzo, Nequi a…)" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} style={{ flex: 1, minWidth: 160 }} />
          <select className={s.input} value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} style={{ width: 'auto' }}>{CATS.map(c => <option key={c}>{c}</option>)}</select>
          <input className={s.input} type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} style={{ width: 'auto' }} />
          <button className={`${s.btn} ${s.btnPrimary}`} type="submit">Guardar</button>
        </form>
      )}

      {status.advice.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '14px 0 0', display: 'grid', gap: 6 }}>
          {status.advice.map((a, i) => <li key={i} className={s.small} style={{ fontSize: 14 }}>{LEVEL[a.level]} {a.text}</li>)}
        </ul>
      )}

      {status.statements?.length > 0 && (
        <p className={s.small} style={{ marginTop: 12 }}>
          ✓ Cuadrado contra extractos: {status.statements.join(' · ')}
        </p>
      )}

      {pending.length > 0 && status.isCurrent && (
        <details style={{ marginTop: 14 }}>
          <summary className={s.small} style={{ cursor: 'pointer' }}>{pending.length} movimiento{pending.length > 1 ? 's' : ''} de alertas o anotados, aún sin extracto</summary>
          <table className={s.table} style={{ marginTop: 8 }}>
            <tbody>
              {pending.slice(0, 40).map(t => (
                <tr key={t.id}>
                  <td className={s.small}>{fmtDate(t.date)}{t.time ? ` ${t.time}` : ''}</td>
                  <td>{t.merchant || t.description}<div className={s.small}>{t.category || t.kind} · {t.origin === 'manual' ? 'anotado' : `alerta ${t.source || ''}`}</div></td>
                  <td style={{ textAlign: 'right' }} className={t.amount > 0 ? s.pos : ''}>{fmt(t.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {!cloud && <p className={s.small} style={{ marginTop: 12 }}>Para que las alertas del banco lleguen solas, conecta tu servidor (abajo, “Conectar mi servidor”).</p>}
    </div>
  );
}
