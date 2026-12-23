/**
 * Deterministic Offline Audit Fixtures (P0.1)
 *
 * Used strictly by automated unit/QA tests when .cache/upstox-random-25 is not hydrated.
 * Never used by production scripts (npm run audit:dual) or presented as real NSE market data.
 */

import { UpstoxCandle } from '../../src/engine/swingEngine';
import { isNseTradingDay } from '../../src/engine/historicalDataValidator';

export interface OfflineFixtureSeries {
  symbol: string;
  instrumentKey: string;
  candles: UpstoxCandle[];
}

function generateDeterministicSeries(params: {
  seed: number;
  startPrice: number;
  drift: number;
  volScale: number;
  count: number;
  startDate?: string;
}): UpstoxCandle[] {
  const { seed, startPrice, drift, volScale, count, startDate = '2025-01-01' } = params;
  const candles: UpstoxCandle[] = [];
  let state = seed >>> 0;
  const nextRand = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  let price = startPrice;
  const [y, m, d] = startDate.split('-').map(Number);
  const cursor = new Date(Date.UTC(y, m - 1, d));

  while (candles.length < count) {
    const dateStr = cursor.toISOString().slice(0, 10);
    if (isNseTradingDay(dateStr)) {
      const r1 = nextRand() - 0.48;
      const open = Number((price * (1 + (nextRand() - 0.5) * 0.006)).toFixed(2));
      const move = drift + r1 * volScale;
      const close = Number(Math.max(10, open * (1 + move)).toFixed(2));
      const wickUp = Math.abs(nextRand() * volScale * 0.6);
      const wickDown = Math.abs(nextRand() * volScale * 0.6);
      const high = Number((Math.max(open, close) * (1 + wickUp)).toFixed(2));
      const low = Number(Math.max(5, Math.min(open, close) * (1 - wickDown)).toFixed(2));
      const volume = Math.round(250000 + nextRand() * 1800000);

      candles.push([`${dateStr}T00:00:00+05:30`, open, high, low, close, volume, 0]);
      price = close;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return candles;
}

export const OFFLINE_AUDIT_FIXTURES: OfflineFixtureSeries[] = [
  {
    symbol: 'FIXTURE_RELIANCE',
    instrumentKey: 'NSE_EQ|INE002A01018',
    candles: generateDeterministicSeries({ seed: 101, startPrice: 1280, drift: 0.0008, volScale: 0.022, count: 260 }),
  },
  {
    symbol: 'FIXTURE_ICICIBANK',
    instrumentKey: 'NSE_EQ|INE090A01021',
    candles: generateDeterministicSeries({ seed: 202, startPrice: 1120, drift: 0.0006, volScale: 0.019, count: 260 }),
  },
  {
    symbol: 'FIXTURE_INFY',
    instrumentKey: 'NSE_EQ|INE009A01021',
    candles: generateDeterministicSeries({ seed: 303, startPrice: 1640, drift: 0.0005, volScale: 0.024, count: 260 }),
  },
  {
    symbol: 'FIXTURE_LT',
    instrumentKey: 'NSE_EQ|INE018A01030',
    candles: generateDeterministicSeries({ seed: 404, startPrice: 3420, drift: 0.0009, volScale: 0.021, count: 260 }),
  },
  {
    symbol: 'FIXTURE_SUNPHARMA',
    instrumentKey: 'NSE_EQ|INE044A01036',
    candles: generateDeterministicSeries({ seed: 505, startPrice: 1750, drift: 0.0007, volScale: 0.018, count: 260 }),
  },
];
