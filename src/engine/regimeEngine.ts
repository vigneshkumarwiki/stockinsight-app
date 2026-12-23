/**
 * P2 Regime 2.0 + Market Breadth Engine
 *
 * Combines:
 * 1. Nifty 50 trend & slope (Close vs EMA20, SMA50, SMA200)
 * 2. India VIX volatility state (level + 20-day baseline)
 * 3. Nifty 100 Market Breadth (% of stocks > SMA50 and > SMA200)
 *    with strict >= 200-bar historical denominator guard on date t (zero IPO/future bias).
 *
 * Strict Invariant: 100% causal (uses only closed bars <= date t).
 */

import { Candle, MarketRegime, SwingEngine, SwingHorizon } from './swingEngine';

export type Regime2State = 'RISK_ON' | 'VOLATILE_BULL' | 'CHOP' | 'RISK_OFF';

export interface Regime2DaySnapshot {
  date: string;
  state: Regime2State;
  legacyRegime: MarketRegime;
  niftyClose: number;
  niftyEma20: number | null;
  niftySma50: number | null;
  niftySma200: number | null;
  vixClose: number | null;
  pctAboveSma50: number | null;
  pctAboveSma200: number | null;
  breadthDenominator: number;
  riskMultiplier: number; // 1.0, 0.75, 0.5, or 0.0
  allowH1: boolean;
  allowH2: boolean;
  allowH3: boolean;
  allowH4: boolean;
}

export function isHorizonAllowedByRegime2(snap: Regime2DaySnapshot | undefined, horizon: SwingHorizon): boolean {
  if (!snap) return true;
  if (horizon === 'H1') return snap.allowH1;
  if (horizon === 'H2') return snap.allowH2;
  if (horizon === 'H3') return snap.allowH3;
  return snap.allowH4;
}

export function buildRegime2Series(params: {
  niftyCandles: Candle[];
  vixCandles?: Candle[];
  universeCandles: Array<{ symbol: string; candles: Candle[] }>;
}): Map<string, Regime2DaySnapshot> {
  const { niftyCandles, vixCandles = [], universeCandles } = params;
  const result = new Map<string, Regime2DaySnapshot>();
  if (niftyCandles.length === 0) return result;

  const niftyCloses = niftyCandles.map((c) => c.close);
  const niftyEma20 = SwingEngine.calculateEMASeries(niftyCloses, 20);
  const niftySma50 = SwingEngine.calculateSMASeries(niftyCloses, 50);
  const niftySma200 = SwingEngine.calculateSMASeries(niftyCloses, 200);

  // Map India VIX by date (forward-fill up to 2 sessions if 1-day gap)
  const vixByDate = new Map<string, number>();
  for (const c of vixCandles) {
    if (c.close > 0) vixByDate.set(c.date, c.close);
  }

  // Precompute causal SMA50 & SMA200 per universe stock indexed by date
  // Only dates where stock has >= 200 bars on or before that date are included in breadth denominator!
  const breadthStatsByDate = new Map<string, { above50: number; above200: number; total: number }>();

  for (const stock of universeCandles) {
    if (stock.candles.length < 200) continue;
    const closes = stock.candles.map((c) => c.close);
    const s50 = SwingEngine.calculateSMASeries(closes, 50);
    const s200 = SwingEngine.calculateSMASeries(closes, 200);

    for (let i = 199; i < stock.candles.length; i++) {
      const sma50Val = s50[i];
      const sma200Val = s200[i];
      if (sma50Val === null || sma200Val === null) continue;

      const d = stock.candles[i].date;
      const entry = breadthStatsByDate.get(d) ?? { above50: 0, above200: 0, total: 0 };
      entry.total += 1;
      if (closes[i] > sma50Val) entry.above50 += 1;
      if (closes[i] > sma200Val) entry.above200 += 1;
      breadthStatsByDate.set(d, entry);
    }
  }

  let lastKnownVix: number | null = null;
  const recentVix: number[] = [];

  for (let i = 0; i < niftyCandles.length; i++) {
    const c = niftyCandles[i];
    const d = c.date;
    const vixRaw = vixByDate.get(d);
    if (vixRaw !== undefined) {
      lastKnownVix = vixRaw;
      recentVix.push(vixRaw);
      if (recentVix.length > 20) recentVix.shift();
    }

    const vixClose = lastKnownVix;
    const vixSma20 = recentVix.length >= 10 ? recentVix.reduce((a, b) => a + b, 0) / recentVix.length : null;
    const e20 = niftyEma20[i];
    const s50 = niftySma50[i];
    const s200 = niftySma200[i];
    const s50Prev10 = i >= 10 ? niftySma50[i - 10] : null;

    const breadth = breadthStatsByDate.get(d);
    const breadthDenominator = breadth?.total ?? 0;
    const pctAboveSma50 =
      breadth && breadth.total >= 10 ? Number(((breadth.above50 / breadth.total) * 100).toFixed(1)) : null;
    const pctAboveSma200 =
      breadth && breadth.total >= 10 ? Number(((breadth.above200 / breadth.total) * 100).toFixed(1)) : null;

    const vixCrisis = vixClose !== null && vixClose >= 25;
    const vixElevated = vixClose !== null && (vixClose >= 20 || (vixSma20 !== null && vixClose > vixSma20 * 1.18));

    let state: Regime2State = 'CHOP';

    if (s50 === null || e20 === null) {
      state = 'CHOP';
    } else {
      const aboveSma50 = c.close > s50;
      const aboveSma200 = s200 === null || c.close > s200;
      const sma50Rising = s50Prev10 === null || s50 >= s50Prev10;
      const healthyBreadth = pctAboveSma50 === null || pctAboveSma50 >= 50;
      const weakBreadth = pctAboveSma50 !== null && pctAboveSma50 < 40;

      if (vixCrisis || (!aboveSma50 && (weakBreadth || !aboveSma200))) {
        state = 'RISK_OFF';
      } else if (aboveSma50 && aboveSma200 && e20 >= s50 * 0.995 && sma50Rising && healthyBreadth && !vixElevated) {
        state = 'RISK_ON';
      } else if (aboveSma50 && !weakBreadth && (vixElevated || !healthyBreadth)) {
        state = 'VOLATILE_BULL';
      } else {
        state = 'CHOP';
      }
    }

    const legacyRegime: MarketRegime =
      state === 'RISK_ON' ? 'BULLISH' : state === 'RISK_OFF' ? 'DEFENSIVE' : 'CAUTION';

    // Horizon permissions per Regime 2.0 state:
    // - RISK_ON: Full H1-H4 allowed
    // - VOLATILE_BULL: H1, H3, H4 allowed (75% risk), H2 blocked (avoids catching dips into VIX spikes)
    // - CHOP: Selective H1 only (50% risk), H2/H3/H4 blocked (avoids sideways dip & breakout bleed)
    // - RISK_OFF: All new longs blocked (0% risk)
    const allowH1 = state === 'RISK_ON' || state === 'VOLATILE_BULL' || state === 'CHOP';
    const allowH2 = state === 'RISK_ON';
    const allowH3 = state === 'RISK_ON' || state === 'VOLATILE_BULL';
    const allowH4 = state === 'RISK_ON' || state === 'VOLATILE_BULL';
    const riskMultiplier =
      state === 'RISK_ON' ? 1.0 : state === 'VOLATILE_BULL' ? 0.75 : state === 'CHOP' ? 0.5 : 0.0;

    result.set(d, {
      date: d,
      state,
      legacyRegime,
      niftyClose: c.close,
      niftyEma20: e20,
      niftySma50: s50,
      niftySma200: s200,
      vixClose,
      pctAboveSma50,
      pctAboveSma200,
      breadthDenominator,
      riskMultiplier,
      allowH1,
      allowH2,
      allowH3,
      allowH4,
    });
  }

  return result;
}
