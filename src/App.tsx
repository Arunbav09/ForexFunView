import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Bar, DataProvider, Instrument, Timeframe } from './types';
import { TIMEFRAMES } from './types';
import { instrumentById, providerFor, rememberInstrument } from './data';
import { demoProvider } from './data/demo';
import { getSettings, saveSettings, type Settings as S } from './settings';
import { INDICATORS } from './indicators';
import { digitsFor } from './format';
import { Chart } from './components/Chart';
import { Watchlist } from './components/Watchlist';
import { SymbolSearch } from './components/SymbolSearch';
import { Settings } from './components/Settings';
import { AdSlot } from './components/AdSlot';

type Status = { kind: 'loading' | 'live' | 'demo' | 'error'; note?: string };

/** Merge a streamed candle into the series: replace the last bar or append a new one. */
export function mergeBar(bars: Bar[], bar: Bar): Bar[] {
  const last = bars[bars.length - 1];
  if (!last || bar.time > last.time) return [...bars, bar];
  if (bar.time === last.time) return [...bars.slice(0, -1), bar];
  return bars; // stale tick
}

export default function App() {
  const [settings, setSettings] = useState<S>(getSettings);
  const [symbolId, setSymbolId] = useState(settings.lastSymbol);
  const [tf, setTf] = useState<Timeframe>(settings.lastTimeframe as Timeframe);
  // Bars are stored with the symbol|timeframe they belong to, so the chart never
  // mixes one symbol's candles with another's while a new one loads.
  const [series, setSeries] = useState<{ key: string; bars: Bar[] }>({ key: '', bars: [] });
  const bars = series.bars;
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [search, setSearch] = useState<null | 'chart' | 'watchlist'>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showInd, setShowInd] = useState(false);
  const [drawMode, setDrawMode] = useState<'none' | 'hline'>('none');
  const [lines, setLines] = useState<Record<string, number[]>>({});

  const update = useCallback((p: Partial<S>) => setSettings(saveSettings(p)), []);
  const inst = useMemo(() => instrumentById(symbolId), [symbolId]);

  useEffect(() => {
    let alive = true;
    let unsub = () => {};
    setStatus({ kind: 'loading' });
    const start = async () => {
      let provider: DataProvider = providerFor(inst);
      let data: Bar[];
      try {
        data = await provider.history(inst, tf, 500);
        if (!data.length) throw new Error('No data returned');
      } catch (e) {
        provider = demoProvider;
        data = await demoProvider.history(inst, tf, 500);
        if (alive) setStatus({ kind: 'demo', note: `Live feed unavailable (${(e as Error).message}) — showing simulated data.` });
      }
      if (!alive) return;
      const key = `${symbolId}|${tf}`;
      setSeries({ key, bars: data });
      if (provider === demoProvider) setStatus((s) => s.kind === 'demo' ? s : { kind: 'demo', note: 'Demo data — add a Twelve Data key in Settings for live forex & stocks.' });
      else setStatus({ kind: 'live', note: provider.name });
      unsub = provider.subscribe(inst, tf, (bar) => alive && setSeries((s) => s.key === key ? { key, bars: mergeBar(s.bars, bar) } : s));
    };
    start();
    update({ lastSymbol: symbolId, lastTimeframe: tf });
    return () => { alive = false; unsub(); };
  }, [inst, symbolId, tf, settings.twelveDataKey, update]);

  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const digits = last ? digitsFor(inst, last.close) : 2;
  const chg = last && prev ? last.close - prev.close : 0;

  const pick = (i: Instrument) => {
    rememberInstrument(i);
    if (search === 'watchlist') {
      if (!settings.watchlist.includes(i.id)) update({ watchlist: [...settings.watchlist, i.id] });
    } else setSymbolId(i.id);
    setSearch(null);
  };

  const toggleInd = (id: string) =>
    update({ indicators: settings.indicators.includes(id) ? settings.indicators.filter((x) => x !== id) : [...settings.indicators, id] });

  return (
    <div className="app">
      <header className="top">
        <div className="brand"><span className="logo">◆</span> ForexFunView</div>
        <button className="symbol-btn" onClick={() => setSearch('chart')}>
          <b>{inst.symbol}</b> <small>{inst.exchange}</small> <span className="caret">⌄</span>
        </button>
        <div className="tfs">
          {TIMEFRAMES.map((t) => <button key={t} className={t === tf ? 'tf on' : 'tf'} onClick={() => setTf(t)}>{t}</button>)}
        </div>
        <div className="dropdown">
          <button className="btn ghost" onClick={() => setShowInd((v) => !v)}>ƒx Indicators</button>
          {showInd && (
            <div className="menu" onMouseLeave={() => setShowInd(false)}>
              {INDICATORS.map((i) => (
                <label key={i.id}><input type="checkbox" checked={settings.indicators.includes(i.id)} onChange={() => toggleInd(i.id)} /> {i.id}</label>
              ))}
            </div>
          )}
        </div>
        <button className={drawMode === 'hline' ? 'btn ghost on' : 'btn ghost'} title="Click the chart to place a horizontal line"
          onClick={() => setDrawMode((m) => (m === 'hline' ? 'none' : 'hline'))}>─ Line</button>
        {(lines[symbolId]?.length ?? 0) > 0 && <button className="btn ghost" onClick={() => setLines((l) => ({ ...l, [symbolId]: [] }))}>Clear lines</button>}
        <div className="spacer" />
        {last && (
          <div className="quote">
            <b>{last.close.toFixed(digits)}</b>
            <span className={chg >= 0 ? 'up' : 'down'}>{chg >= 0 ? '+' : ''}{chg.toFixed(digits)} ({prev ? ((chg / prev.close) * 100).toFixed(2) : '0.00'}%)</span>
          </div>
        )}
        {!settings.premium && <button className="btn premium" onClick={() => update({ premium: true })}>Go Premium</button>}
        <button className="icon" title="Settings" onClick={() => setShowSettings(true)}>⚙</button>
      </header>

      <AdSlot premium={settings.premium} variant="banner" onUpgrade={() => update({ premium: true })} />

      <main className="body">
        <section className="main">
          <div className={`status ${status.kind}`}>
            <span className="dot" />
            {status.kind === 'loading' ? 'Loading…' : status.kind === 'live' ? `Live · ${status.note}` : status.note}
            <span className="inst-name">{inst.name}</span>
          </div>
          <Chart bars={bars} dataKey={series.key} indicators={settings.indicators} digits={digits}
            drawMode={drawMode} lines={lines[symbolId] ?? []}
            onAddLine={(p) => { setLines((l) => ({ ...l, [symbolId]: [...(l[symbolId] ?? []), p] })); setDrawMode('none'); }} />
        </section>
        <div className="side">
          <Watchlist ids={settings.watchlist} active={symbolId} onSelect={setSymbolId} onAdd={() => setSearch('watchlist')}
            onRemove={(id) => update({ watchlist: settings.watchlist.filter((x) => x !== id) })} />
          <AdSlot premium={settings.premium} variant="side" onUpgrade={() => update({ premium: true })} />
        </div>
      </main>

      {search && <SymbolSearch hasKey={!!settings.twelveDataKey} onPick={pick} onClose={() => setSearch(null)} />}
      {showSettings && <Settings settings={settings} onSave={update} onClose={() => setShowSettings(false)} />}
    </div>
  );
}
