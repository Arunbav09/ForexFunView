import { useState } from 'react';
import type { Settings as S } from '../settings';
import { TWELVE_DATA_ENABLED } from '../data/twelvedata';

export function Settings({ settings, onSave, onClose }: { settings: S; onSave: (p: Partial<S>) => void; onClose: () => void }) {
  const [key, setKey] = useState(settings.twelveDataKey);
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Settings</h3>
        <label>Twelve Data API key <small>(forex + world stocks)</small></label>
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste your key from twelvedata.com" />
        <p className="hint">Crypto streams free from Binance. Without a key, forex and stocks use simulated demo data.</p>
        {!TWELVE_DATA_ENABLED && <p className="hint">Twelve Data is switched off in .env.local, so forex and stocks use demo data.</p>}
        <h3>Plan</h3>
        <p className="hint">{settings.premium ? 'Premium — no ads.' : 'Free — with ads.'} (Billing isn’t connected yet; this switch is for testing.)</p>
        <button className="btn ghost" onClick={() => onSave({ premium: !settings.premium })}>
          {settings.premium ? 'Switch to Free' : 'Try Premium'}
        </button>
        <div className="row-end">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={() => { onSave({ twelveDataKey: key.trim() }); onClose(); }}>Save</button>
        </div>
      </div>
    </div>
  );
}
