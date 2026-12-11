import { useEffect, useRef, useState } from 'react';
import type { AssetClass, Instrument } from '../types';
import { searchInstruments, CATALOG } from '../data';

const FILTERS: (AssetClass | 'all')[] = ['all', 'crypto', 'forex', 'stock', 'etf', 'index'];

export function SymbolSearch({ onPick, onClose, hasKey }: { onPick: (i: Instrument) => void; onClose: () => void; hasKey: boolean }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<AssetClass | 'all'>('all');
  const [results, setResults] = useState<Instrument[]>(CATALOG);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    // Debounced: remote search costs API credits.
    const t = setTimeout(() => searchInstruments(q).then(setResults), 450);
    return () => clearTimeout(t);
  }, [q]);

  const shown = results.filter((r) => filter === 'all' || r.type === filter);
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal search" onMouseDown={(e) => e.stopPropagation()}>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search symbol or company — e.g. EURUSD, AAPL, BTC"
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && shown[0]) onPick(shown[0]); }} />
        <div className="chips">
          {FILTERS.map((f) => <button key={f} className={f === filter ? 'chip on' : 'chip'} onClick={() => setFilter(f)}>{f}</button>)}
        </div>
        {!hasKey && <p className="hint">Add a Twelve Data API key in Settings to search every stock, ETF and index worldwide.</p>}
        <ul className="results">
          {shown.map((r) => (
            <li key={r.id} onClick={() => onPick(r)}>
              <b>{r.symbol}</b><span className="name">{r.name}</span>
              <span className="tag">{r.type}</span><span className="exch">{r.exchange}</span>
            </li>
          ))}
          {shown.length === 0 && <li className="empty">No matches</li>}
        </ul>
      </div>
    </div>
  );
}
