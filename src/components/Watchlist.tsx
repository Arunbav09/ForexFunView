import { useEffect, useState } from 'react';
import type { Instrument } from '../types';
import { instrumentById, providerFor } from '../data';
import { demoProvider } from '../data/demo';
import { digitsFor } from '../format';

interface Quote { last: number; change: number }

/** null = the live provider has no data for this symbol (e.g. not on your plan). */
async function quote(inst: Instrument): Promise<Quote | null> {
  const provider = providerFor(inst);
  let bars;
  try {
    bars = await provider.history(inst, '1D', 2, { priority: 'low' });
  } catch {
    // Demo mode may fall back to simulated prices; a real feed must not fake them.
    if (provider !== demoProvider) return null;
    bars = await demoProvider.history(inst, '1D', 2);
  }
  if (!bars.length) return null;
  const [prev, cur] = bars.length > 1 ? bars : [bars[0], bars[0]];
  return { last: cur.close, change: ((cur.close - prev.close) / prev.close) * 100 };
}

export function Watchlist({ ids, active, onSelect, onRemove, onAdd }: {
  ids: string[]; active: string; onSelect: (id: string) => void; onRemove: (id: string) => void; onAdd: () => void;
}) {
  const [quotes, setQuotes] = useState<Record<string, Quote | null>>({});

  const idsKey = ids.join(',');
  useEffect(() => {
    let alive = true;
    const load = () => idsKey.split(',').filter(Boolean).forEach((id) => quote(instrumentById(id)).then((q) => alive && setQuotes((s) => ({ ...s, [id]: q }))).catch(() => {}));
    load();
    const t = setInterval(load, 60000);
    return () => { alive = false; clearInterval(t); };
  }, [idsKey]);

  return (
    <aside className="watchlist">
      <div className="wl-head"><span>Watchlist</span><button className="icon" title="Add symbol" onClick={onAdd}>＋</button></div>
      <ul>
        {ids.map((id) => {
          const inst = instrumentById(id), q = quotes[id];
          return (
            <li key={id} className={id === active ? 'on' : ''} onClick={() => onSelect(id)}>
              <div className="sym"><b>{inst.symbol}</b><small>{inst.exchange}</small></div>
              <div className="px">
                <span title={q === null ? 'No data for this symbol on your data plan' : undefined}>{q ? q.last.toFixed(digitsFor(inst, q.last)) : '—'}</span>
                {q && <small className={q.change >= 0 ? 'up' : 'down'}>{q.change >= 0 ? '+' : ''}{q.change.toFixed(2)}%</small>}
              </div>
              <button className="icon rm" title="Remove" onClick={(e) => { e.stopPropagation(); onRemove(id); }}>×</button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
