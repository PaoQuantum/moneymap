'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import s from './app.module.css';
import Importer from '../components/Importer.js';
import Summary from '../components/Summary.js';
import HomeView from '../components/Home.js';
import Transactions from '../components/Transactions.js';
import Documents from '../components/Documents.js';
import { loadData, saveData, addDocument, removeDocument, updateTransaction, setMerchantRule, removeMerchantRule, setClaim, clearAll, restoreData } from '../lib/store.js';
import { buildInsights, monthlySummary } from '../lib/engine/insights.js';
import { periodLabel } from '../lib/parsers/utils.js';
import { encryptBackup, decryptBackup } from '../lib/backup.js';
import { listInbox } from '../lib/inbox.js';
import { buildDemo } from '../lib/demo.js';
import AlDia from '../components/AlDia.js';
import { liveTransactions, addManual } from '../lib/ledger.js';
import { monthStatus } from '../lib/engine/status.js';
import { getCloudKey, setCloudKey, pullLedger, pushLedger, addManualRemote } from '../lib/cloud.js';

export default function Page() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('home');
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const restoreRef = useRef(null);
  const [inboxCount, setInboxCount] = useState(0);
  const [autoInbox, setAutoInbox] = useState(false);
  // Conexión con tu servidor: since = versión del libro que tenemos; fromServer evita reenviar lo que acaba de llegar
  const [cloud, setCloud] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const since = useRef(0);
  const fromServer = useRef(false);

  function takeServer(ledger) {
    fromServer.current = true;
    since.current = ledger.rev || 0;
    setData(ledger);
  }

  useEffect(() => {
    const d = loadData();
    setData(d);
    // ?demo abre la app con datos de ejemplo (para probarla sin extractos reales)
    const wantsDemo = new URLSearchParams(window.location.search).has('demo');
    if (wantsDemo && !Object.keys(d.docs).length) loadDemo();
    else if (!Object.keys(d.docs).length && !getCloudKey()) setAdding(true);
    if (getCloudKey()) {
      setSyncMsg('Trayendo tus datos…');
      pullLedger().then(l => { takeServer(l); setCloud(true); setSyncMsg(''); setAdding(false); })
        .catch(e => { setSyncMsg(e.message); if (e.code === 'unauthorized') setCloudKey(null); });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!data) return;
    saveData(data);
    if (!cloud || data.settings?.demo) return;
    if (fromServer.current) { fromServer.current = false; return; }
    // Guarda en el servidor un momento después del último cambio
    const t = setTimeout(() => {
      pushLedger(data, since.current).then(takeServer).catch(e => setSyncMsg(e.message));
    }, 1200);
    return () => clearTimeout(t);
  }, [data, cloud]);

  async function connectCloud() {
    const k = prompt('Pega tu llave de MoneyMap (la que guardaste en Vercel como MM_ACCESS_KEY). Queda guardada solo en este navegador.');
    if (!k) return;
    setCloudKey(k.trim());
    try {
      const server = await pullLedger();
      const hasLocal = Object.keys(data.docs).length && !data.settings?.demo;
      // Primera vez: si el servidor está vacío, sube lo que hay en este navegador
      const l = hasLocal && !Object.keys(server.docs || {}).length ? await pushLedger(data, server.rev || 0) : server;
      takeServer(l); setCloud(true); setSyncMsg(''); setAdding(false);
    } catch (e) {
      setCloudKey(null); alert(e.message);
    }
  }

  async function addOwn(m) {
    if (cloud) {
      try { takeServer(await addManualRemote(m)); } catch (e) { alert(e.message); }
    } else setData(d => addManual(d, m).ledger);
  }
  // Al abrir la app, mira si llegaron extractos nuevos al buzón
  const inboxToken = data?.settings?.inboxToken;
  useEffect(() => {
    if (!inboxToken) return;
    listInbox(inboxToken).then(items => setInboxCount((items || []).filter(i => i.kind === 'pdf').length)).catch(() => {});
  }, [inboxToken]);

  const docs = useMemo(() => (data ? Object.values(data.docs) : []), [data]);
  const transactions = useMemo(() => (data ? liveTransactions(data) : []), [data]);
  const [statusMonth, setStatusMonth] = useState(null);
  const status = useMemo(() => (data ? monthStatus({ transactions, docs: Object.values(data.docs), budgets: data.settings?.budgets, month: statusMonth || undefined, today: new Date(Date.now() - 5 * 3600e3) }) : null), [data, transactions, statusMonth]);
  const statusMonths = useMemo(() => [...new Set(transactions.map(t => (t.date || '').slice(0, 7)).filter(Boolean))].sort(), [transactions]);
  const pending = useMemo(() => transactions.filter(t => t.origin === 'alert' || t.origin === 'manual').sort((a, b) => (b.date || '').localeCompare(a.date || '')), [transactions]);
  const docById = useMemo(() => Object.fromEntries(docs.map(d => [d.id, d])), [docs]);
  const txById = useMemo(() => Object.fromEntries(transactions.map(t => [t.id, t])), [transactions]);
  const insights = useMemo(() => buildInsights(transactions, docs), [transactions, docs]);
  const months = useMemo(() => monthlySummary(transactions), [transactions]);
  const periodText = useMemo(() => {
    const ps = docs.map(d => d.period).filter(Boolean).sort();
    if (!ps.length) return '';
    return ps[0] === ps[ps.length - 1] ? periodLabel(ps[0]) : `de ${periodLabel(ps[0])} a ${periodLabel(ps[ps.length - 1])}`;
  }, [docs]);

  async function loadDemo() {
    const results = await buildDemo();
    setData(prev => {
      let d = prev || loadData();
      for (const r of results) d = addDocument(d, r).data;
      return { ...d, settings: { ...d.settings, demo: true } };
    });
    setAdding(false);
    setTab('home');
  }

  function exitDemo() {
    clearAll();
    setData(loadData());
    setAdding(true);
    window.history.replaceState(null, '', window.location.pathname);
  }

  if (!data) return null;

  function onImported(res) {
    let replaced = false;
    setData(prev => {
      const r = addDocument(prev, res);
      replaced = r.replaced;
      const o = res.doc.origin;
      if (o?.messageId) r.data.processedMessages = { ...r.data.processedMessages, [`${o.messageId}:${res.doc.filename}`]: res.doc.id };
      return r.data;
    });
    return replaced;
  }

  // Corrección de un movimiento. Si viene merchantKey, se guarda como regla para todo ese comercio.
  function onEdit(id, patch, merchantKey, removeRule) {
    setData(d => {
      if (removeRule) return removeMerchantRule(d, merchantKey);
      if (merchantKey && (patch.kind || patch.category)) {
        const rule = {};
        if (patch.kind) rule.kind = patch.kind;
        if (patch.category) rule.category = patch.category;
        return setMerchantRule(d, merchantKey, rule);
      }
      return updateTransaction(d, id, patch);
    });
  }

  async function exportData() {
    const pass = prompt('Elige una contraseña para proteger tu copia. La vas a necesitar para restaurarla (no se puede recuperar si la olvidas).');
    if (!pass) return;
    const blob = new Blob([await encryptBackup(data, pass)], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `moneymap-copia-${new Date().toISOString().slice(0, 10)}.mmap`;
    a.click();
  }

  async function importBackup(file) {
    const pass = prompt('Contraseña de la copia');
    if (!pass) return;
    try {
      const restored = await decryptBackup(await file.text(), pass);
      if (Object.keys(data.docs).length && !confirm('Esto reemplaza lo que tienes ahora en este navegador por la copia. ¿Seguir?')) return;
      setData(restoreData(restored));
      setAdding(false); setTab('home');
    } catch (e) {
      alert(e.message || 'No pude abrir la copia.');
    }
  }

  const hasData = docs.length > 0;
  const pendingClaims = insights.filter(f => f.claim && (data.claims[f.id]?.status || 'todo') === 'todo').length;

  return (
    <main className={s.shell}>
      <header className={s.header}>
        <div className={s.brand}>
          <div className={s.logo}>M</div>
          <div>
            <div className={s.brandName}>MoneyMap</div>
            <div className={s.brandTag}>Recupera lo que el banco te cobró de más</div>
          </div>
        </div>
        {hasData && !adding && <button className={`${s.btn} ${s.btnPrimary}`} onClick={() => setAdding(true)}>+ Agregar extractos</button>}
        {hasData && adding && <button className={s.btn} onClick={() => setAdding(false)}>Ver mis resultados</button>}
      </header>

      {adding && <Importer data={data} onImported={onImported} compact={hasData} autoInbox={autoInbox} onDemo={loadDemo}
        onSettings={patch => setData(d => ({ ...d, settings: { ...d.settings, ...patch } }))}
        onDone={() => { setAdding(false); setAutoInbox(false); setInboxCount(0); setTab('home'); window.scrollTo(0, 0); }} />}

      {data.settings?.demo && hasData && (
        <div className={s.demoBanner}>
          <span>👀 Estás viendo <b>datos de ejemplo</b> inventados. Nada de esto es de una persona real.</span>
          <button className={`${s.btn} ${s.btnPrimary}`} onClick={exitDemo}>Usar mis extractos</button>
        </div>
      )}

      {!adding && inboxCount > 0 && (
        <button className={s.inboxBanner} onClick={() => { setAutoInbox(true); setAdding(true); }}>
          📮 Llegaron {inboxCount} extracto{inboxCount > 1 ? 's' : ''} nuevo{inboxCount > 1 ? 's' : ''} a tu buzón · Importar →
        </button>
      )}

      {!adding && hasData && (
        <>
          <nav className={s.tabs}>
            {[
              ['home', 'Inicio', pendingClaims],
              ['spending', 'Tus gastos'],
              ['movements', 'Movimientos'],
              ['docs', 'Extractos', docs.length],
            ].map(([id, label, count]) => (
              <button key={id} className={`${s.tab} ${tab === id ? s.tabActive : ''}`} onClick={() => { setTab(id); if (id === 'movements') setQuery(''); }}>
                {label}{count ? <span className={s.badge}>{count}</span> : null}
              </button>
            ))}
          </nav>

          {tab === 'home' && status && <AlDia status={status} pending={pending} onAdd={addOwn} cloud={cloud} months={statusMonths} onMonth={setStatusMonth} />}
          {tab === 'home' && <HomeView insights={insights} txById={txById} docById={docById} claims={data.claims} docsCount={docs.length} periodText={periodText} onClaim={(id, patch) => setData(d => setClaim(d, id, patch))} />}
          {tab === 'spending' && <Summary months={months} onMerchant={name => { setQuery(name); setTab('movements'); }} />}
          {tab === 'movements' && <Transactions transactions={transactions} docById={docById} rules={data.settings.rules} onEdit={onEdit} initialQuery={query} />}
          {tab === 'docs' && <Documents docs={docs} onRemove={id => setData(d => removeDocument(d, id))} onAdd={() => setAdding(true)} />}
        </>
      )}

      <footer className={`${s.footer} no-print`}>
        <span>{cloud ? '☁️ Conectado a tu servidor: lo que llega por correo entra solo.' : '🔐 Tus extractos y movimientos están guardados solo en este navegador.'}{syncMsg ? ` · ${syncMsg}` : ''}</span>
        <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!cloud && <button className={`${s.btn} ${s.btnGhost}`} onClick={connectCloud}>Conectar mi servidor</button>}
          {cloud && <button className={`${s.btn} ${s.btnGhost}`} onClick={() => { setCloudKey(null); setCloud(false); }}>Desconectar</button>}
          {hasData && <button className={`${s.btn} ${s.btnGhost}`} onClick={exportData}>Descargar copia cifrada</button>}
          <button className={`${s.btn} ${s.btnGhost}`} onClick={() => restoreRef.current?.click()}>Restaurar copia</button>
          <input ref={restoreRef} type="file" accept=".mmap" hidden onChange={e => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; }} />
          {hasData && !cloud && <button className={`${s.btn} ${s.btnGhost} ${s.btnDanger}`} onClick={() => { if (confirm('¿Borrar todos tus extractos y movimientos de este navegador? No se puede deshacer.')) { clearAll(); setData(loadData()); setAdding(true); } }}>Borrar todo</button>}
        </span>
      </footer>
    </main>
  );
}
