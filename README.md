# ForexFunView — web app (v0.1)

Live charting for crypto, forex and stocks, built so every data feed is swappable.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # indicator + parser unit tests
npm run build      # production build in dist/
```

## Data feeds

| Market | Feed | Key needed | Notes |
|---|---|---|---|
| Crypto | Binance public market data (`data-api.binance.vision`) | No | Real-time candles over WebSocket |
| Forex, world stocks, ETFs, indices | Twelve Data | Yes (Settings ⚙) | WebSocket on plans that allow it, else polls every 15 s |
| Anything, offline | Demo simulator | No | Automatic fallback when a feed fails or no key is set |

The status bar under the toolbar always says which feed is live, or that the data is simulated.

**Before public launch:** move API keys to a backend (the next milestone). Also buy a data plan that permits
*display to the public*: free tiers are licensed for internal use only.

## Structure

```
src/
  engine/               ForexFunView chart engine (chart.ts renderer, scale.ts math + tests)
  types.ts              Bar, Instrument, DataProvider interface
  data/                 binance.ts, twelvedata.ts, demo.ts, index.ts (provider routing + catalog/search)
  indicators.ts         SMA, EMA, RSI (Wilder), Bollinger, MACD — pure functions, unit-tested
  components/           Chart (on our engine), Watchlist, SymbolSearch, Settings, AdSlot
  settings.ts           Persisted settings (watchlist, indicators, premium flag, API key)
  App.tsx               Layout and data flow
```

To add a feed, implement `DataProvider` and add it to `PROVIDERS` in `src/data/index.ts`.

## Monetisation hooks

- `AdSlot` renders placeholder units (top banner + sidebar). Replace them with AdSense (web) and AdMob (mobile).
- `settings.premium` hides all ads. For now it's a test switch; RevenueCat/Stripe billing replaces it later.

## Chart engine

The charts use ForexFunView's own engine in `src/engine/`, written from scratch: no third-party charting
library and no attribution requirement. It draws candles, lines and histograms on one canvas, with panes,
auto-scaled price axes, a smart time axis, crosshair, price lines, mouse-wheel/pinch zoom, drag-to-pan and
double-click to fit. The math (`scale.ts`) is unit-tested.

## Roadmap

1. **Backend:** Node + WebSocket fan-out, keys server-side, user accounts, saved layouts, server-side alerts
2. **Mobile:** Expo (React Native) app for iOS/Android sharing `types`, `indicators` and `data`
3. **Pro features:** more drawing tools (trendline, fib, rectangle), multi-chart layouts, alerts with push,
   a no-code strategy backtester, an AI chart assistant, a trade journal
4. **Billing + ads:** RevenueCat (in-app purchases) and Stripe (web), AdMob/AdSense
5. **Store release:** EAS builds, store listings, privacy policy, review checklist
