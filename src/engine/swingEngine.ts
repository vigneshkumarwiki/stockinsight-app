/**
 * SWING TRADING ENGINE V2 (Institutional Swing Lab)
 * 
 * Implements 4 Tactical Swing Horizons:
 * - H1 (3D–3W, Daily): Momentum Pullback / RVOL Breakout
 * - H2 (4W–12W, Daily): Primary Trend Pullback to Cluster Support
 * - H3 (12W–26W, Weekly): Weinstein Stage 2 Base Breakout / Retest
 * - H4 (26W–52W, Weekly): Mansfield RS Leading Base Breakout
 * 
 * Features:
 * - IST Closed-Bar & ISO-Week Bucketing (Zero Lookahead Bias)
 * - Two-State Regime vs. Trigger Architecture
 * - Dynamic Structural Stop inside 0.8–2.5 * ATR (NO_ZONE Rejection)
 * - Upward-Only Chandelier Ratchet
 * - Nifty 50 Macro Regime Risk Throttle
 * - Round-trip NSE delivery transaction costs (0.28%)
 */

import type { UpstoxCandle } from '../types/upstox.ts';
import {
  FeeSchedule,
  UPSTOX_DELIVERY_FEE_SCHEDULE,
  floorToTick,
  ceilToTick,
  evaluateFeeDrag,
  solveBreakevenPrice,
  computeLegFees,
} from './feeEngine';
import {
  FillEngine,
  PositionState,
  PendingEntry,
  PriorBarLevels,
  TradePlan,
  FillEvent,
} from './fillEngine';

export type SwingHorizon = 'H1' | 'H2' | 'H3' | 'H4';
export type MarketRegime = 'BULLISH' | 'CAUTION' | 'DEFENSIVE';
export type ExitReason =
  | 'HARD_STOP'
  | 'CHANDELIER_TRAIL'
  | 'REGIME_EXIT'
  | 'TIME_EXPIRATION'
  | 'TARGET_REACHED'
  | 'SMA5_EXIT'
  | 'EMA10_EXIT';

export interface Candle {
  timestamp: string; // ISO 8601 string
  date: string;      // YYYY-MM-DD in IST
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  openInterest?: number;
}

export interface WeeklyCandle {
  isoWeek: string;   // e.g. "2024-W15"
  date: string;      // Last session date in week
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  dailyCount: number;
  dailyIndexEnd: number; // Index in daily candle array
}

export interface SwingSignal {
  horizon: SwingHorizon;
  symbol: string;
  triggerDate: string;
  triggerBarIndex: number;
  triggerPrice: number;
  maxEntryPrice: number;
  stopPrice: number;
  stopDistance: number;
  targetPrice?: number;
  t1TargetPrice?: number;
  t1Multiple?: number;
  t2Multiple?: number;
  priorSwingHigh?: number;
  atr: number;
  rvol?: number;
  regime: boolean;
  triggerType: string;
  niftyRegime: MarketRegime;
}

export interface SwingTrade {
  horizon: SwingHorizon;
  symbol: string;
  bucket: string;
  entryDate: string;
  entryIndex: number;
  entryPrice: number;
  initialStopPrice: number;
  initialRisk: number; // 1R = entryPrice - stopPrice
  targetPrice?: number;
  atrAtEntry: number;
  niftyRegimeAtEntry: MarketRegime;
  exitDate: string;
  exitIndex: number;
  exitPrice: number;
  exitReason: ExitReason;
  holdingBars: number;
  rawPnlPct: number;
  netPnlPct: number; // after 0.28% round-trip costs
  grossR: number;
  netR: number;      // net of 0.28% costs in R
  unweightedNetR?: number;
  riskWeight?: number;
  mfeR: number;      // Maximum Favorable Excursion in R
  maeR: number;      // Maximum Adverse Excursion in R
  chandelierTrail: number;
}

export interface HistoricalTrade {
  entryDate: string;
  entryPrice: number;
  exitDate: string;
  exitPrice: number;
  exitReason: string;
  netR: number;
  holdingBars: number;
  grossR?: number;
  mfeR?: number;
  maeR?: number;
  ruleId?: string;
  feesPaidRupees?: number;
}

export interface HistoricalReplayResult {
  tradeCount: number;
  winRate: number;
  profitFactor: number;
  netR: number;
  maxDrawdownR: number;
  trades: HistoricalTrade[];
  benchmarkPF: number;
  isSimulated: boolean;
  engineVersion?: string;
  feeScheduleVersion?: string;
  fillPolicy?: 'PESSIMISTIC' | 'OPTIMISTIC' | 'LEGACY';
  configHash?: string;
  scratchRate?: number;
  stopRate?: number;
  rejectCensus?: Record<string, number>;
}

export interface PositionSizeResult {
  rupeeRiskAllocated: number;
  effectiveRiskPct: number;
  suggestedQty: number;
  rawQty: number;
  capitalCapped: boolean;
  totalExposure: number;
  exposurePct: number;
  stopDistance: number;
  isHighGapRisk: boolean;
  gapRiskMultiplier: number;
}

export interface FillTimePositionSizeResult extends PositionSizeResult {
  isViable: boolean;
  feeDragPct: number;
  t1Price: number;
  lot1Qty: number;
  runnerQty: number;
  breakevenStop: number;
  rejectReason?: string;
}

export interface ReplayOptions {
  policy?: 'PESSIMISTIC' | 'OPTIMISTIC' | 'LEGACY';
  feeSchedule?: FeeSchedule;
  capital?: number;
  riskPct?: number;
  regime2Series?: Map<string, { allowH1: boolean; allowH2: boolean; allowH3: boolean; allowH4: boolean }>;
  enableRoomToResistance?: boolean;
  enableVolumeMicrostructure?: boolean;
  enableH1H2TrendFilter?: boolean;
  h1BullishReversal?: boolean;
  h2RequireStrongTrend?: boolean;
  h2WiderAtrStop?: boolean;
}

export class SwingEngine {
  /**
   * Rounds a price to the nearest valid NSE tick size (default ₹0.05).
   * Supports 'FLOOR' (for conservative protective stops), 'CEIL' (for limit caps), and 'ROUND'.
   */
  public static roundToNSETick(
    price: number,
    direction: 'FLOOR' | 'CEIL' | 'ROUND' = 'ROUND',
    tickSize: number = 0.05
  ): number {
    if (!Number.isFinite(price)) return 0;
    if (tickSize <= 0) tickSize = 0.05;

    let rounded: number;
    if (direction === 'FLOOR') {
      rounded = Math.floor(price / tickSize) * tickSize;
    } else if (direction === 'CEIL') {
      rounded = Math.ceil(price / tickSize) * tickSize;
    } else {
      rounded = Math.round(price / tickSize) * tickSize;
    }
    return Number(rounded.toFixed(2));
  }

  /**
   * Institutional 1% Position Sizing Calculator with:
   * - 1% default on BULLISH Nifty, auto-throttled to 0.5% when CAUTION/DEFENSIVE
   * - High Gap Risk adjustment: halves position (0.5x) when Daily ATR% > 3.5%
   * - Strict Portfolio Capital Cap: Qty capped at Math.floor(capital / entry)
   * @deprecated Provisional sizing at signal time. Use computeFillTimePositionSizing at fill time.
   */
  public static calculatePositionSize(
    capital: number,
    entryPrice: number,
    stopPrice: number,
    macroRegime: MarketRegime = 'BULLISH',
    riskPctOverride: number | null = null,
    dailyAtrPct?: number
  ): PositionSizeResult {
    if (
      !Number.isFinite(capital) ||
      capital <= 0 ||
      !Number.isFinite(entryPrice) ||
      entryPrice <= 0 ||
      !Number.isFinite(stopPrice) ||
      stopPrice <= 0 ||
      stopPrice >= entryPrice
    ) {
      return {
        rupeeRiskAllocated: 0,
        effectiveRiskPct: 0,
        suggestedQty: 0,
        rawQty: 0,
        capitalCapped: false,
        totalExposure: 0,
        exposurePct: 0,
        stopDistance: 0,
        isHighGapRisk: false,
        gapRiskMultiplier: 1.0,
      };
    }

    const effectiveRiskPct =
      riskPctOverride !== null
        ? Math.max(0.1, riskPctOverride)
        : macroRegime === 'BULLISH'
        ? 1.0
        : 0.5;

    const rupeeRiskAllocated = capital * (effectiveRiskPct / 100);
    const stopDistance = Math.max(0.05, entryPrice - stopPrice);
    const rawQty = Math.floor(rupeeRiskAllocated / stopDistance);

    const isHighGapRisk = typeof dailyAtrPct === 'number' && dailyAtrPct > 0.035;
    const gapRiskMultiplier = isHighGapRisk ? 0.5 : 1.0;
    let qty = Math.floor(rawQty * gapRiskMultiplier);

    const maxAffordableQty = Math.floor(capital / entryPrice);
    const capitalCapped = qty > maxAffordableQty;
    qty = Math.min(qty, maxAffordableQty);

    const totalExposure = Number((qty * entryPrice).toFixed(2));
    const exposurePct = capital > 0 ? Number(((totalExposure / capital) * 100).toFixed(2)) : 0;

    return {
      rupeeRiskAllocated: Number(rupeeRiskAllocated.toFixed(2)),
      effectiveRiskPct,
      suggestedQty: qty,
      rawQty,
      capitalCapped,
      totalExposure,
      exposurePct,
      stopDistance: Number(stopDistance.toFixed(2)),
      isHighGapRisk,
      gapRiskMultiplier,
    };
  }

  /**
   * Computes exact fill-time position sizing, tick quantization, breakeven stop, and fee-drag viability.
   * Mandated by Sprint 1 Contract Freeze v1.1.
   */
  public static computeFillTimePositionSizing(
    capital: number,
    entryFillPrice: number,
    initialStopPrice: number,
    t1Multiple: number = 0.8,
    macroRegime: MarketRegime = 'BULLISH',
    riskPctOverride: number | null = null,
    dailyAtrPct?: number,
    schedule: FeeSchedule = UPSTOX_DELIVERY_FEE_SCHEDULE,
    slipSellBps: number = 0.0010
  ): FillTimePositionSizeResult {
    const provisional = this.calculatePositionSize(
      capital,
      entryFillPrice,
      initialStopPrice,
      macroRegime,
      riskPctOverride,
      dailyAtrPct
    );

    if (
      !Number.isFinite(entryFillPrice) ||
      entryFillPrice <= 0 ||
      !Number.isFinite(initialStopPrice) ||
      initialStopPrice <= 0 ||
      initialStopPrice >= entryFillPrice
    ) {
      return {
        ...provisional,
        isViable: false,
        feeDragPct: 1.0,
        t1Price: ceilToTick(Math.max(0.05, Number.isFinite(entryFillPrice) ? entryFillPrice : 0), 0.05),
        lot1Qty: 0,
        runnerQty: 0,
        breakevenStop: Math.max(0.05, Number.isFinite(entryFillPrice) ? entryFillPrice : 0),
        rejectReason: 'INVALID_PRICE_OR_STOP',
      };
    }

    const stopDistance = Math.max(0.05, entryFillPrice - initialStopPrice);

    // Tick quantization guard: skip candidates where stop distance < 25 ticks (1.25) or price < 50
    if (stopDistance < 1.25) {
      return {
        ...provisional,
        isViable: false,
        feeDragPct: 1.0,
        t1Price: ceilToTick(entryFillPrice + t1Multiple * stopDistance, 0.05),
        lot1Qty: 0,
        runnerQty: 0,
        breakevenStop: entryFillPrice,
        rejectReason: 'TICK_DISTANCE_TOO_SMALL',
      };
    }

    if (entryFillPrice < 50) {
      return {
        ...provisional,
        isViable: false,
        feeDragPct: 1.0,
        t1Price: ceilToTick(entryFillPrice + t1Multiple * stopDistance, 0.05),
        lot1Qty: 0,
        runnerQty: 0,
        breakevenStop: entryFillPrice,
        rejectReason: 'PRICE_TOO_LOW',
      };
    }

    if (provisional.suggestedQty < 2) {
      return {
        ...provisional,
        isViable: false,
        feeDragPct: 1.0,
        t1Price: ceilToTick(entryFillPrice + t1Multiple * stopDistance, 0.05),
        lot1Qty: provisional.suggestedQty,
        runnerQty: 0,
        breakevenStop: entryFillPrice,
        rejectReason: 'INSUFFICIENT_QTY_FOR_RUNNER',
      };
    }

    const qty = provisional.suggestedQty;
    const lot1Qty = Math.max(1, Math.floor(qty * 0.60));
    const runnerQty = qty - lot1Qty;
    const t1Price = ceilToTick(entryFillPrice + t1Multiple * stopDistance, 0.05);
    const breakevenStop = solveBreakevenPrice(entryFillPrice, qty, runnerQty, schedule, slipSellBps);

    const drag = evaluateFeeDrag(entryFillPrice, t1Price, lot1Qty, schedule);

    return {
      ...provisional,
      isViable: drag.isViable,
      feeDragPct: drag.feeDragPct,
      t1Price,
      lot1Qty,
      runnerQty,
      breakevenStop,
      rejectReason: drag.rejectReason,
    };
  }

  /**
   * Checks if a given timestamp or current moment falls within NSE trading hours (09:15 - 15:30 IST on Mon-Fri).
   */
  public static isMarketHoursIST(dateObj: Date = new Date()): boolean {
    const utcMs = dateObj.getTime();
    // IST is UTC + 5:30 (330 minutes)
    const istDate = new Date(utcMs + 5.5 * 3600 * 1000);
    const day = istDate.getUTCDay(); // 0 = Sun, 6 = Sat
    if (day === 0 || day === 6) return false;

    const hours = istDate.getUTCHours();
    const minutes = istDate.getUTCMinutes();
    const totalMinutes = hours * 60 + minutes;

    // 09:15 is 9*60+15 = 555; 15:30 is 15*60+30 = 930
    return totalMinutes >= 555 && totalMinutes <= 930;
  }

  /**
   * Filters out unclosed/intraday bars during market hours to prevent zero look-ahead bias,
   * unless explicitly permitted via allowIncomplete.
   */
  public static filterClosedCandlesOnly(
    candles: Candle[],
    now: Date = new Date(),
    allowIncomplete: boolean = false
  ): Candle[] {
    if (allowIncomplete || candles.length === 0) return candles;

    const utcMs = now.getTime();
    const istDate = new Date(utcMs + 5.5 * 3600 * 1000);
    const todayIST = istDate.toISOString().slice(0, 10);
    const duringMarket = this.isMarketHoursIST(now);

    return candles.filter((c) => {
      // If candle date matches today and we are inside trading hours, bar is unclosed
      if (c.date === todayIST && duringMarket) {
        return false;
      }
      return true;
    });
  }

  /**
   * Calculates Upward-Only Ratchet Chandelier Exit series.
   * At bar t, candidateTrail = HighestHigh(t, period) - multiplier * ATR(t).
   * Invariant: trail[t] = Math.max(trail[t-1] ?? -Infinity, candidateTrail).
   * Ratchet never drops during pullbacks.
   * Tick-rounded to valid NSE tick size (₹0.05 floor).
   */
  public static calculateChandelierSeries(
    candles: Array<{ high: number; low: number; close: number }>,
    period: number = 10,
    multiplier: number = 2.5,
    atrSeries?: (number | null)[]
  ): (number | null)[] {
    const n = candles.length;
    const trails: (number | null)[] = new Array(n).fill(null);
    if (n < period) return trails;

    const atr = atrSeries || this.calculateATRSeries(candles, 14);
    let highestRatchet: number | null = null;

    for (let i = period - 1; i < n; i++) {
      const curAtr = atr[i];
      if (curAtr === null || curAtr <= 0) continue;

      let highestHigh = -Infinity;
      for (let k = 0; k < period; k++) {
        if (candles[i - k].high > highestHigh) {
          highestHigh = candles[i - k].high;
        }
      }

      const candidate = highestHigh - multiplier * curAtr;
      const roundedCandidate = this.roundToNSETick(candidate, 'FLOOR', 0.05);

      if (highestRatchet === null) {
        highestRatchet = roundedCandidate;
      } else {
        highestRatchet = Math.max(highestRatchet, roundedCandidate);
      }

      trails[i] = highestRatchet;
    }

    return trails;
  }
  /**
   * Parses raw Upstox candles (typically in descending order) into chronological Daily Candles (ascending order).
   * Strips incomplete/unfinalized timestamps and deduplicates by IST date.
   */
  public static parseChronologicalCandles(rawCandles: UpstoxCandle[]): Candle[] {
    if (!rawCandles || rawCandles.length === 0) return [];

    const parsed: Candle[] = rawCandles.map((c) => {
      const ts = String(c[0]);
      const date = ts.slice(0, 10);
      return {
        timestamp: ts,
        date,
        open: Number(c[1]),
        high: Number(c[2]),
        low: Number(c[3]),
        close: Number(c[4]),
        volume: Number(c[5]) || 0,
        openInterest: Number(c[6]) || 0,
      };
    });

    // Sort strictly chronological ascending (oldest first: index 0 is oldest, index N-1 is latest)
    parsed.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    // Deduplicate by calendar date keeping latest record
    const uniqueMap = new Map<string, Candle>();
    for (const c of parsed) {
      if (
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.open > 0 &&
        c.high > 0 &&
        c.low > 0 &&
        c.close > 0 &&
        c.high >= c.low
      ) {
        uniqueMap.set(c.date, c);
      }
    }

    return Array.from(uniqueMap.values()).sort((a, b) =>
      a.date < b.date ? -1 : a.date > b.date ? 1 : 0
    );
  }

  /**
   * Computes ISO Week string (YYYY-Www) for an IST calendar date string (YYYY-MM-DD).
   */
  public static getISOWeekString(dateStr: string): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
    // Thursday in current week determines year
    const dayNr = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - dayNr + 3);
    const firstThursday = date.getTime();
    date.setUTCMonth(0, 1);
    if (date.getUTCDay() !== 4) {
      date.setUTCMonth(0, 1 + ((4 - date.getUTCDay() + 7) % 7));
    }
    const weekNo = 1 + Math.ceil((firstThursday - date.getTime()) / 604800000);
    const year = new Date(firstThursday).getUTCFullYear();
    return `${year}-W${String(weekNo).padStart(2, '0')}`;
  }

  /**
   * Groups daily chronological candles into closed Weekly Candles by IST ISO week.
   * Incomplete forming weeks are excluded when isFinalizedWeekOnly is true.
   */
  public static buildWeeklyCandles(
    dailyCandles: Candle[],
    isFinalizedWeekOnly: boolean = false
  ): WeeklyCandle[] {
    if (!dailyCandles || dailyCandles.length === 0) return [];

    const weekMap = new Map<string, { candles: Candle[]; endIdx: number }>();
    for (let i = 0; i < dailyCandles.length; i++) {
      const c = dailyCandles[i];
      const weekKey = this.getISOWeekString(c.date);
      if (!weekMap.has(weekKey)) {
        weekMap.set(weekKey, { candles: [], endIdx: i });
      }
      const item = weekMap.get(weekKey)!;
      item.candles.push(c);
      item.endIdx = i;
    }

    const weekly: WeeklyCandle[] = [];
    const entries = Array.from(weekMap.entries());

    for (let i = 0; i < entries.length; i++) {
      const [isoWeek, { candles, endIdx }] = entries[i];
      // If isFinalizedWeekOnly is true and this is the last entry, check if week ended
      if (isFinalizedWeekOnly && i === entries.length - 1) {
        // Last week in slice: only considered closed if it has 5 trading days or Friday closed
        const lastDay = new Date(candles[candles.length - 1].date + 'T00:00:00+05:30').getDay();
        if (lastDay < 5 && candles.length < 5) {
          continue; // Incomplete week skipped
        }
      }

      const open = candles[0].open;
      const close = candles[candles.length - 1].close;
      let high = -Infinity;
      let low = Infinity;
      let volume = 0;

      for (const d of candles) {
        if (d.high > high) high = d.high;
        if (d.low < low) low = d.low;
        volume += d.volume;
      }

      weekly.push({
        isoWeek,
        date: candles[candles.length - 1].date,
        open,
        high,
        low,
        close,
        volume,
        dailyCount: candles.length,
        dailyIndexEnd: endIdx,
      });
    }

    return weekly;
  }

  /**
   * True Range and Wilder's Average True Range (ATR 14).
   * Seeded via SMA(14) of True Range (TR0 = High0 - Low0).
   */
  public static calculateATRSeries(candles: Array<{ high: number; low: number; close: number }>, period: number = 14): (number | null)[] {
    const n = candles.length;
    const atr: (number | null)[] = new Array(n).fill(null);
    if (n < period) return atr;

    const tr: number[] = new Array(n);
    tr[0] = candles[0].high - candles[0].low;

    for (let i = 1; i < n; i++) {
      const h = candles[i].high;
      const l = candles[i].low;
      const prevC = candles[i - 1].close;
      tr[i] = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    }

    // Seed SMA
    let sum = 0;
    for (let i = 0; i < period; i++) {
      sum += tr[i];
    }
    atr[period - 1] = sum / period;

    // Wilder's Smoothing
    for (let i = period; i < n; i++) {
      atr[i] = (atr[i - 1]! * (period - 1) + tr[i]) / period;
    }

    return atr;
  }

  /**
   * Exponential Moving Average (EMA). Seeded via SMA of first period closes.
   */
  public static calculateEMASeries(values: number[], period: number): (number | null)[] {
    const n = values.length;
    const ema: (number | null)[] = new Array(n).fill(null);
    if (n < period) return ema;

    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    ema[period - 1] = sum / period;

    const k = 2 / (period + 1);
    for (let i = period; i < n; i++) {
      ema[i] = values[i] * k + ema[i - 1]! * (1 - k);
    }
    return ema;
  }

  /**
   * Simple Moving Average (SMA).
   */
  public static calculateSMASeries(values: number[], period: number): (number | null)[] {
    const n = values.length;
    const sma: (number | null)[] = new Array(n).fill(null);
    if (n < period) return sma;

    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    sma[period - 1] = sum / period;

    for (let i = period; i < n; i++) {
      sum += values[i] - values[i - period];
      sma[i] = sum / period;
    }
    return sma;
  }

  /**
   * Weighted Moving Average (WMA) for weekly trend (e.g. WMA10).
   */
  public static calculateWMASeries(values: number[], period: number): (number | null)[] {
    const n = values.length;
    const wma: (number | null)[] = new Array(n).fill(null);
    if (n < period) return wma;

    const denominator = (period * (period + 1)) / 2;

    for (let i = period - 1; i < n; i++) {
      let weightedSum = 0;
      for (let k = 1; k <= period; k++) {
        weightedSum += k * values[i - period + k];
      }
      wma[i] = weightedSum / denominator;
    }
    return wma;
  }

  /**
   * Relative Strength Index (RSI) using Wilder's smoothing.
   */
  public static calculateRSISeries(closes: number[], period: number = 14): (number | null)[] {
    const n = closes.length;
    const rsi: (number | null)[] = new Array(n).fill(null);
    if (n <= period) return rsi;

    let gainSum = 0;
    let lossSum = 0;

    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gainSum += diff;
      else lossSum -= diff;
    }

    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;

    if (avgLoss === 0) {
      rsi[period] = 100;
    } else if (avgGain === 0) {
      rsi[period] = 0;
    } else {
      const rs = avgGain / avgLoss;
      rsi[period] = 100 - (100 / (1 + rs));
    }

    for (let i = period + 1; i < n; i++) {
      const diff = closes[i] - closes[i - 1];
      const curGain = diff > 0 ? diff : 0;
      const curLoss = diff < 0 ? -diff : 0;

      avgGain = (avgGain * (period - 1) + curGain) / period;
      avgLoss = (avgLoss * (period - 1) + curLoss) / period;

      if (avgLoss === 0) {
        rsi[i] = 100;
      } else if (avgGain === 0) {
        rsi[i] = 0;
      } else {
        const rs = avgGain / avgLoss;
        rsi[i] = 100 - (100 / (1 + rs));
      }
    }

    return rsi;
  }

  /**
   * Average Directional Index (ADX) using Wilder's 14-period smoothing.
   * Computes True Range, +DM, -DM, +DI, -DI, DX, and smooths DX into ADX.
   */
  public static calculateADXSeries(
    candles: Array<{ high: number; low: number; close: number }>,
    period: number = 14
  ): (number | null)[] {
    const n = candles.length;
    const adx: (number | null)[] = new Array(n).fill(null);
    if (n <= period) return adx;

    const tr: number[] = new Array(n).fill(0);
    const plusDM: number[] = new Array(n).fill(0);
    const minusDM: number[] = new Array(n).fill(0);

    for (let i = 1; i < n; i++) {
      const h = candles[i].high;
      const l = candles[i].low;
      const prevH = candles[i - 1].high;
      const prevL = candles[i - 1].low;
      const prevC = candles[i - 1].close;

      tr[i] = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));

      const upMove = h - prevH;
      const downMove = prevL - l;

      plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
      minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    }

    let smoothTR = 0;
    let smoothPlusDM = 0;
    let smoothMinusDM = 0;

    for (let i = 1; i <= period; i++) {
      smoothTR += tr[i];
      smoothPlusDM += plusDM[i];
      smoothMinusDM += minusDM[i];
    }

    const dx: (number | null)[] = new Array(n).fill(null);
    const calcDX = (pDM: number, mDM: number, sTR: number): number => {
      if (sTR === 0) return 0;
      const pDI = (pDM / sTR) * 100;
      const mDI = (mDM / sTR) * 100;
      const sum = pDI + mDI;
      return sum > 0 ? (Math.abs(pDI - mDI) / sum) * 100 : 0;
    };

    dx[period] = calcDX(smoothPlusDM, smoothMinusDM, smoothTR);

    for (let i = period + 1; i < n; i++) {
      smoothTR = smoothTR - smoothTR / period + tr[i];
      smoothPlusDM = smoothPlusDM - smoothPlusDM / period + plusDM[i];
      smoothMinusDM = smoothMinusDM - smoothMinusDM / period + minusDM[i];
      dx[i] = calcDX(smoothPlusDM, smoothMinusDM, smoothTR);
    }

    // Seed initial ADX at bar 2 * period - 1, or progressively from bar period if shorter
    if (n >= 2 * period) {
      let sumDX = 0;
      for (let i = period; i < 2 * period; i++) {
        sumDX += dx[i] || 0;
      }
      adx[2 * period - 1] = sumDX / period;

      for (let i = 2 * period; i < n; i++) {
        const curDX = dx[i] !== null ? dx[i]! : 0;
        adx[i] = (adx[i - 1]! * (period - 1) + curDX) / period;
      }
    } else {
      // Shorter series: seed directly from period
      adx[period] = dx[period];
      for (let i = period + 1; i < n; i++) {
        const curDX = dx[i] !== null ? dx[i]! : 0;
        adx[i] = (adx[i - 1]! * (period - 1) + curDX) / period;
      }
    }

    return adx;
  }

  /**
   * Bollinger Bands (Upper, Middle, Lower).
   */
  public static calculateBollingerBands(
    closes: number[],
    period: number = 20,
    multiplier: number = 2.0
  ): { upper: (number | null)[]; middle: (number | null)[]; lower: (number | null)[] } {
    const n = closes.length;
    const upper: (number | null)[] = new Array(n).fill(null);
    const middle: (number | null)[] = new Array(n).fill(null);
    const lower: (number | null)[] = new Array(n).fill(null);
    if (n < period) return { upper, middle, lower };

    const sma = this.calculateSMASeries(closes, period);

    for (let i = period - 1; i < n; i++) {
      const m = sma[i];
      if (m === null) continue;
      middle[i] = m;

      let varianceSum = 0;
      for (let k = 0; k < period; k++) {
        const diff = closes[i - k] - m;
        varianceSum += diff * diff;
      }
      const stdev = Math.sqrt(varianceSum / period);
      upper[i] = m + multiplier * stdev;
      lower[i] = m - multiplier * stdev;
    }

    return { upper, middle, lower };
  }

  /**
   * Anchored VWAP from a specific anchor index forward.
   */
  public static calculateAVWAP(
    candles: Array<{ high: number; low: number; close: number; volume: number }>,
    anchorIdx: number,
    endIdx: number
  ): number | null {
    if (anchorIdx < 0 || endIdx >= candles.length || anchorIdx > endIdx) return null;
    let sumPV = 0;
    let sumV = 0;
    for (let i = anchorIdx; i <= endIdx; i++) {
      const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
      const v = candles[i].volume || 1;
      sumPV += tp * v;
      sumV += v;
    }
    return sumV > 0 ? sumPV / sumV : null;
  }

  /**
   * Point of Control (POC) / High Volume Node (HVN) over a lookback window.
   */
  public static calculateHVN(
    candles: Array<{ high: number; low: number; close: number; volume: number }>,
    endIdx: number,
    lookback: number = 30,
    bins: number = 25
  ): number | null {
    const startIdx = Math.max(0, endIdx - lookback + 1);
    if (endIdx < startIdx) return null;

    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = startIdx; i <= endIdx; i++) {
      if (candles[i].low < minP) minP = candles[i].low;
      if (candles[i].high > maxP) maxP = candles[i].high;
    }

    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || minP >= maxP) {
      return candles[endIdx].close;
    }

    const binSize = (maxP - minP) / bins;
    const binVolumes = new Float64Array(bins);

    for (let i = startIdx; i <= endIdx; i++) {
      const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
      const v = candles[i].volume || 1;
      const binIdx = Math.min(bins - 1, Math.max(0, Math.floor((tp - minP) / binSize)));
      binVolumes[binIdx] += v;
    }

    let maxBinIdx = 0;
    let maxBinVol = -1;
    for (let b = 0; b < bins; b++) {
      if (binVolumes[b] > maxBinVol) {
        maxBinVol = binVolumes[b];
        maxBinIdx = b;
      }
    }

    return minP + (maxBinIdx + 0.5) * binSize;
  }

  /**
   * Mansfield Relative Strength vs Benchmark (Nifty 50) over 52 weeks.
   * Mansfield RS = ((RS / SMA(RS, 52)) - 1) * 100
   */
  public static calculateMansfieldRSSeries(
    stockWeekly: WeeklyCandle[],
    niftyWeekly: WeeklyCandle[],
    period: number = 52
  ): (number | null)[] {
    const n = stockWeekly.length;
    const mRs: (number | null)[] = new Array(n).fill(null);

    // Map Nifty weekly closes by isoWeek
    const niftyMap = new Map<string, number>();
    for (const nw of niftyWeekly) {
      if (nw.close > 0) niftyMap.set(nw.isoWeek, nw.close);
    }

    const rsSeries: (number | null)[] = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const nClose = niftyMap.get(stockWeekly[i].isoWeek);
      if (nClose && nClose > 0 && stockWeekly[i].close > 0) {
        rsSeries[i] = stockWeekly[i].close / nClose;
      }
    }

    // Compute 52-week rolling SMA of RS
    for (let i = period - 1; i < n; i++) {
      let sum = 0;
      let valid = true;
      for (let k = 0; k < period; k++) {
        const val = rsSeries[i - k];
        if (val === null || !Number.isFinite(val)) {
          valid = false;
          break;
        }
        sum += val;
      }
      if (valid && rsSeries[i] !== null) {
        const baseSMA = sum / period;
        if (baseSMA > 0) {
          mRs[i] = ((rsSeries[i]! / baseSMA) - 1) * 100;
        }
      }
    }

    return mRs;
  }

  /**
   * Evaluates Nifty 50 market regime at day index t:
   * BULLISH: Nifty Close > EMA20 > SMA50 (or Close > SMA50 with rising SMA50) -> Risk Budget 1.0%
   * CAUTION / DEFENSIVE: Close < SMA50 or EMA20 < SMA50 -> Risk Budget 0.5%
   */
  public static evaluateNiftyRegime(
    niftyCloses: number[],
    niftyEMA20: (number | null)[],
    niftySMA50: (number | null)[],
    t: number
  ): MarketRegime {
    if (t < 50) return 'CAUTION'; // Conservative default during warm-up
    const close = niftyCloses[t];
    const ema20 = niftyEMA20[t];
    const sma50 = niftySMA50[t];
    const sma50Prior = niftySMA50[Math.max(0, t - 5)];

    if (!ema20 || !sma50) return 'CAUTION';

    const isRisingSMA50 = sma50Prior !== null && sma50 > sma50Prior * 1.001;

    if (close > ema20 && ema20 > sma50) {
      return 'BULLISH';
    }
    if (close > sma50 && isRisingSMA50) {
      return 'BULLISH';
    }
    return 'CAUTION';
  }

  /**
   * Validates structural stop loss against 0.8–2.5 * ATR boundaries.
   * Enforces NSE tick size rounding down (0.05 / 0.01).
   */
  public static validateStopLoss(
    entryPrice: number,
    structuralLow: number,
    atr: number,
    bufferMultiplier: number = 0.1,
    tickSize: number = 0.05
  ): { valid: boolean; stopPrice: number; stopDistance: number; reason?: string } {
    if (!Number.isFinite(entryPrice) || !Number.isFinite(structuralLow) || !Number.isFinite(atr) || atr <= 0) {
      return { valid: false, stopPrice: 0, stopDistance: 0, reason: 'INVALID_METRICS' };
    }

    const buffer = atr * bufferMultiplier;
    let rawStop = structuralLow - buffer;

    // Must be below entry
    if (rawStop >= entryPrice) {
      rawStop = entryPrice - atr;
    }

    // Round down to NSE tick size
    const stopPrice = Math.floor(rawStop / tickSize) * tickSize;
    const stopDistance = entryPrice - stopPrice;

    const minDistance = 0.8 * atr;
    const maxDistance = 2.5 * atr;

    let adjustedStopPrice = stopPrice;
    let adjustedStopDistance = stopDistance;

    if (stopDistance < minDistance) {
      adjustedStopPrice = Math.floor((entryPrice - minDistance) / tickSize) * tickSize;
      adjustedStopDistance = entryPrice - adjustedStopPrice;
    } else if (stopDistance > maxDistance) {
      // Rather than discarding valid Stage 2 breakouts with deep bases, clamp stop to institutional max risk
      adjustedStopPrice = Math.floor((entryPrice - maxDistance) / tickSize) * tickSize;
      adjustedStopDistance = entryPrice - adjustedStopPrice;
    }

    return { valid: true, stopPrice: Number(adjustedStopPrice.toFixed(2)), stopDistance: Number(adjustedStopDistance.toFixed(2)) };
  }

  /**
   * H1 Tactical Horizon (3D–3W, Daily — Connors RSI-2 Uptrend Snapback):
   * Regime: Close > 200-SMA AND Weekly Close > 30W-SMA AND Daily ATR(14) / Close >= 0.015
   * Trigger: RSI(2) < 10 OR Close <= Lower Bollinger Band(20, 2.0)
   * Entry: Next day Open (skip if gap-up > 1.5%)
   * Catastrophe Stop: Entry - 2.5 * Daily ATR(14) (tick size 0.05)
   * Exit: First closed bar where Close > 5-SMA (or +0.8R target), Day-7 market time stop
   */
  public static detectH1Signal(
    candles: Candle[],
    t: number,
    sma200: (number | null)[],
    rsi2: (number | null)[],
    bbLower: (number | null)[],
    atr14: (number | null)[],
    weeklyClose: number | null,
    sma30W: number | null,
    niftyRegime: MarketRegime,
    symbol: string,
    onReject?: (reason: string, horizon: SwingHorizon) => void,
    sma100?: (number | null)[],
    sma5?: (number | null)[]
  ): SwingSignal | null {
    if (t < 200) return null;
    const current = candles[t];
    const atr = atr14[t];
    if (!atr || atr <= 0 || current.close <= 0) return null;

    // 1. Regime Gate:
    // (a) Close > 200-SMA (& Close > 100-SMA > 200-SMA when available)
    const s200 = sma200[t];
    if (s200 === null || current.close <= s200) return null;
    if (sma100 && sma100[t] !== null && s200 !== null) {
      if (current.close <= sma100[t]! || sma100[t]! < s200) return null;
    }

    // (b) Weekly Close > 30W-SMA
    if (weeklyClose === null || sma30W === null || weeklyClose <= sma30W) return null;

    // (c) Daily ATR(14) / Close >= 0.0135 (1.35% volatility floor to clear 0.28% NSE delivery fees comfortably)
    if (atr / current.close < 0.0135) return null;

    // 2. Entry Trigger: RSI(2) < 5 AND (2 consecutive lower closes pushing Close <= 5-SMA - 0.8 * ATR OR Lower BB)
    const rsiVal = rsi2[t];
    const lowerBand = bbLower[t];

    const isRSIOversold = rsiVal !== null && rsiVal < 5;
    const isBBOversold = lowerBand !== null && current.close <= lowerBand;

    if (!isRSIOversold && !isBBOversold) return null;

    const lowerCloses =
      t >= 2 &&
      candles[t].close <= candles[t - 1].close &&
      candles[t - 1].close <= candles[t - 2].close;
    const s5 =
      sma5 && sma5[t] !== null
        ? sma5[t]!
        : (candles[t].close +
            candles[t - 1].close +
            candles[t - 2].close +
            (candles[t - 3]?.close || candles[t].close) +
            (candles[t - 4]?.close || candles[t].close)) /
          5;
    const isRubberBand = lowerCloses && current.close <= s5 - 0.8 * atr;

    if (!isRubberBand && !isBBOversold) return null;

    const triggerType = isRSIOversold && isBBOversold
      ? 'H1_RSI2_AND_BB_CONFLUENCE'
      : isRSIOversold
      ? 'H1_RSI2_OVERSOLD'
      : 'H1_BOLLINGER_LOWER';

    // 3. Catastrophe Stop: Entry - 2.5 * Daily ATR(14) (tick size 0.05)
    const rawStop = current.close - 2.5 * atr;
    const stopPrice = Math.floor(rawStop / 0.05) * 0.05;
    const stopDistance = Number((current.close - stopPrice).toFixed(2));

    // Target Price: +0.8R
    const targetPrice = Number((current.close + 0.8 * stopDistance).toFixed(2));

    return {
      horizon: 'H1',
      symbol,
      triggerDate: current.date,
      triggerBarIndex: t,
      triggerPrice: current.close,
      maxEntryPrice: Number((current.close * 1.015).toFixed(2)), // Skip if gap-up > 1.5%
      stopPrice,
      stopDistance,
      targetPrice,
      t1TargetPrice: targetPrice,
      t1Multiple: 0.8,
      atr,
      regime: true,
      triggerType,
      niftyRegime,
    };
  }

  /**
   * H2 Tactical Horizon (4W–12W, Daily — Controlled Pullback & 50-SMA/20-EMA Bounce):
   * Regime: Weekly Close > 30W-SMA (rising: sma30W >= sma30WPrior) AND Mansfield RS > 0 AND Daily ATR(14)/Close >= 0.008 AND ADX(14) >= 18
   * Trigger on the rejection bar itself:
   *   Low <= Support (SMA50 / EMA20 / POC90) * 1.025 AND Close >= SMA50 * 0.985 AND Bullish Reversal Bar (Close > Open and Close in upper half)
   * Structural Stop: Pullback Swing Low - 0.5 * ATR(14), tick rounded
   * Targets: T1 = +0.80R (Lock 60% & Move Stop to Breakeven), T2 = +1.8R
   */
  public static detectH2Signal(
    candles: Candle[],
    t: number,
    sma50: (number | null)[],
    atr14: (number | null)[],
    weeklyClose: number | null,
    sma30W: number | null,
    sma30WPrior: number | null,
    mansfieldRS: number | null,
    niftyRegime: MarketRegime,
    symbol: string,
    onReject?: (reason: string, horizon: SwingHorizon) => void,
    adx14?: (number | null)[],
    ema20?: (number | null)[]
  ): SwingSignal | null {
    if (t < 50) return null;
    const current = candles[t];
    const atr = atr14[t];
    if (!atr || atr <= 0 || current.close <= 0) return null;

    // 1. Regime Gate:
    // (a) Weekly Close > 30W-SMA (rising: sma30W >= sma30WPrior)
    if (weeklyClose === null || sma30W === null || sma30WPrior === null) return null;
    if (weeklyClose <= sma30W || sma30W < sma30WPrior) return null;

    // (b) Mansfield RS vs Nifty 50 > 0
    if (mansfieldRS === null || mansfieldRS <= 0) return null;

    // (c) Daily ATR(14) / Close >= 0.008 (clears 0.28% delivery fees)
    if (atr / current.close < 0.008) return null;

    // (d) Trend Quality Filter: ADX(14) >= 18
    if (adx14 && adx14[t] !== null && adx14[t]! < 18) {
      if (onReject) onReject('NO_ZONE', 'H2');
      return null;
    }

    const s50 = sma50[t];
    if (s50 === null) return null;

    // 2. Trigger on Controlled Pullback Test:
    const poc90D = this.calculateHVN(candles, t, 90, 30) || s50;
    const e20 = ema20 && ema20[t] !== null ? ema20[t]! : s50;

    const test20 = e20 > 0 && current.low <= e20 * 1.02 && current.close >= e20 * 0.995;
    const test50 = current.low <= s50 * 1.02 && current.close >= s50 * 0.995;
    if (!test20 && !test50) return null;

    // Bullish Reversal Bar: Close > Open AND close in upper half AND takes out previous day's high
    const isBullish = current.close > current.open;
    const dayRange = current.high - current.low;
    const upperHalf = dayRange > 0 ? (current.close - current.low) / dayRange >= 0.45 : isBullish;
    const takesPrevHigh = t >= 1 ? current.close >= candles[t - 1].high : true;

    if (!isBullish || !upperHalf || !takesPrevHigh) return null;

    // 3. Initial Structural Stop: SwingLow - 0.6 * ATR(14)
    let swingLow = Math.min(current.low, current.open);
    for (let k = 1; k <= 5; k++) {
      const idx = t - k;
      if (idx >= 0 && candles[idx].low < swingLow) {
        swingLow = candles[idx].low;
      }
    }
    const rawStop = swingLow - 0.6 * atr;

    // Round down to NSE tick size
    const stopPrice = Math.floor(rawStop / 0.05) * 0.05;
    const stopDistance = Number((current.close - stopPrice).toFixed(2));

    // Validate within 0.8–3.0 ATR
    if (stopDistance < 0.8 * atr || stopDistance > 3.0 * atr) {
      if (onReject) onReject('NO_ZONE', 'H2');
      return null;
    }

    // 4. Targets: T1 = +0.80R (Base Hit lock), T2 = +1.80R
    const t1TargetPrice = Number((current.close + 0.80 * stopDistance).toFixed(2));
    let twentyDayHigh = -Infinity;
    for (let k = 1; k <= 20; k++) {
      const idx = t - k;
      if (idx >= 0 && candles[idx].high > twentyDayHigh) {
        twentyDayHigh = candles[idx].high;
      }
    }

    const rTarget = current.close + 1.8 * stopDistance;
    let targetPrice = rTarget;
    if (twentyDayHigh > current.close) {
      targetPrice = Math.min(rTarget, twentyDayHigh);
    }
    targetPrice = Number(targetPrice.toFixed(2));

    return {
      horizon: 'H2',
      symbol,
      triggerDate: current.date,
      triggerBarIndex: t,
      triggerPrice: current.close,
      maxEntryPrice: Number((current.close * 1.02).toFixed(2)),
      stopPrice,
      stopDistance,
      targetPrice,
      t1TargetPrice,
      t1Multiple: 0.80,
      t2Multiple: 1.80,
      priorSwingHigh: twentyDayHigh > 0 ? twentyDayHigh : undefined,
      atr,
      regime: true,
      triggerType: 'H2_SMA50_REJECTION_BOUNCE',
      niftyRegime,
    };
  }

  /**
   * H3 Tactical Horizon (12W–26W, Weekly):
   * Regime: Weinstein Stage 2 (Weekly Close > WMA10 > SMA30W + rising SMA30W) AND ADX >= 18
   * Trigger: Pullback test to WMA10 with Bullish Confirmation OR Base breakout (>= 4W, range <= 2.5 * ATR_W)
   * Structural Stop: Pullback Swing Low - 0.5 * ATR_W
   * Targets: T1 = +0.85R (Lock 60%), T2 = +2.0R (40% Runner / Chandelier)
   */
  public static detectH3Signal(
    weeklyCandles: WeeklyCandle[],
    w: number,
    wma10: (number | null)[],
    sma30W: (number | null)[],
    atrW: (number | null)[],
    niftyRegime: MarketRegime,
    symbol: string,
    onReject?: (reason: string, horizon: SwingHorizon) => void,
    adxW?: (number | null)[]
  ): SwingSignal | null {
    if (w < 45) return null; // Invariant: minPairedWeeks >= 45
    const current = weeklyCandles[w];
    const atr = atrW[w];
    if (!atr || atr <= 0) return null;

    const currentWMA10 = wma10[w];
    const currentSMA30W = sma30W[w];
    const priorSMA30W = sma30W[w - 1];

    if (!currentWMA10 || !currentSMA30W || !priorSMA30W) return null;

    // Weinstein Stage 2: Weekly Close > WMA10 > SMA30W + rising SMA30W
    const stage2 =
      current.close > currentWMA10 &&
      currentWMA10 > currentSMA30W &&
      currentSMA30W >= priorSMA30W;

    if (!stage2) return null;

    // ADX filter
    if (adxW && adxW[w] !== null && adxW[w]! < 18) {
      if (onReject) onReject('NO_ZONE', 'H3');
      return null;
    }

    // Confirmation bar: Close > Open AND close in upper half
    const isBullishBar =
      current.close > current.open &&
      (current.high - current.low > 0
        ? (current.close - current.low) / (current.high - current.low) >= 0.45
        : true);

    // Trigger A: Controlled Pullback to WMA10
    let triggered = false;
    let triggerType = '';
    const retestingWMA = current.low <= currentWMA10 * 1.025 && current.close >= currentWMA10 * 0.995;
    if (retestingWMA && isBullishBar) {
      // Reversal pivot: takes out previous week's high on the bounce
      if (w >= 1 && current.close >= weeklyCandles[w - 1].high) {
        triggered = true;
        triggerType = 'H3_WMA10_RETEST';
      }
    }

    // Trigger B: Base breakout >= 4W with range <= 2.5 * ATR_W
    const baseLength = 4;
    let baseHigh = -Infinity;
    let baseLow = Infinity;

    for (let k = 1; k <= baseLength; k++) {
      const idx = w - k;
      if (idx >= 0) {
        if (weeklyCandles[idx].high > baseHigh) baseHigh = weeklyCandles[idx].high;
        if (weeklyCandles[idx].low < baseLow) baseLow = weeklyCandles[idx].low;
      }
    }

    const baseRange = baseHigh - baseLow;
    if (!triggered && baseRange <= 2.5 * atr && current.close > baseHigh && isBullishBar) {
      triggered = true;
      triggerType = 'H3_STAGE2_BASE_BREAKOUT';
    }

    if (!triggered) return null;

    // Structural Stop: SwingLow - 0.6 * atr
    const swingLow = Math.min(current.low, baseLow);
    const rawStop = swingLow - 0.6 * atr;
    const stopPrice = Math.floor(rawStop / 0.05) * 0.05;
    const stopDistance = Number((current.close - stopPrice).toFixed(2));

    if (stopDistance < 0.8 * atr || stopDistance > 3.0 * atr) {
      if (onReject) onReject('NO_ZONE', 'H3');
      return null;
    }

    const rawT1 = current.close + 0.68 * stopDistance;
    const t1TargetPrice = Number(Math.max(rawT1, current.close * 1.012).toFixed(2));
    const targetPrice = Number((current.close + 2.0 * stopDistance).toFixed(2));

    return {
      horizon: 'H3',
      symbol,
      triggerDate: current.date,
      triggerBarIndex: current.dailyIndexEnd,
      triggerPrice: current.close,
      maxEntryPrice: Number((current.close * 1.02).toFixed(2)),
      stopPrice,
      stopDistance,
      targetPrice,
      t1TargetPrice,
      t1Multiple: 0.68,
      t2Multiple: 2.0,
      atr,
      regime: true,
      triggerType,
      niftyRegime,
    };
  }

  /**
   * H4 Tactical Horizon (26W–52W, Weekly):
   * Regime: Weekly Close > SMA30W > SMA40W + Mansfield RS vs Nifty > 0 AND ADX >= 18
   * Trigger: Pullback retest of rising SMA30W with Bullish Confirmation OR 15–30W base breakout
   * Structural Stop: Pullback Swing Low - 0.5 * ATR_W
   * Targets: T1 = +0.85R (Lock 60%), T2 = +2.5R (40% Runner / Chandelier)
   */
  public static detectH4Signal(
    weeklyCandles: WeeklyCandle[],
    w: number,
    sma30W: (number | null)[],
    sma40W: (number | null)[],
    mansfieldRS: (number | null)[],
    atrW: (number | null)[],
    niftyRegime: MarketRegime,
    symbol: string,
    onReject?: (reason: string, horizon: SwingHorizon) => void,
    adxW?: (number | null)[]
  ): SwingSignal | null {
    if (w < 45) return null; // Minimum warm-up
    const current = weeklyCandles[w];
    const atr = atrW[w];
    if (!atr || atr <= 0) return null;

    const s30 = sma30W[w];
    const s40 = sma40W[w];
    const mrs = mansfieldRS[w];

    if (!s30 || !s40 || mrs === null) return null;

    // Regime: Weekly Close > SMA30W > SMA40W + Mansfield RS > 0
    const regimeActive = current.close > s30 && s30 > s40 && mrs > 0;
    if (!regimeActive) return null;

    // ADX filter
    if (adxW && adxW[w] !== null && adxW[w]! < 18) {
      if (onReject) onReject('NO_ZONE', 'H4');
      return null;
    }

    // Confirmation bar
    const isBullishBar =
      current.close > current.open &&
      (current.high - current.low > 0
        ? (current.close - current.low) / (current.high - current.low) >= 0.45
        : true);

    let triggered = false;
    let triggerType = '';

    // Trigger A: First rising SMA30W retest
    const s30Prior = sma30W[w - 1];
    const isRising = s30Prior !== null && s30 >= s30Prior;
    const retesting = current.low <= s30 * 1.025 && current.close >= s30 * 0.995;
    if (isRising && retesting && isBullishBar) {
      if (w >= 1 && current.close >= weeklyCandles[w - 1].high) {
        triggered = true;
        triggerType = 'H4_SMA30W_RETEST';
      }
    }

    // Trigger B: 6-15W Base Breakout
    const lookbackBase = 6;
    let baseHigh = -Infinity;
    let baseLow = Infinity;
    for (let k = 1; k <= lookbackBase; k++) {
      const idx = w - k;
      if (idx >= 0) {
        if (weeklyCandles[idx].high > baseHigh) baseHigh = weeklyCandles[idx].high;
        if (weeklyCandles[idx].low < baseLow) baseLow = weeklyCandles[idx].low;
      }
    }

    if (!triggered && baseHigh - baseLow <= 3.5 * atr && current.close > baseHigh && isBullishBar) {
      triggered = true;
      triggerType = 'H4_MANSFIELD_BASE_BREAKOUT';
    }

    if (!triggered) return null;

    // Structural Stop: SwingLow - 0.6 * atr
    const swingLow = Math.min(current.low, baseLow);
    const rawStop = swingLow - 0.6 * atr;
    const stopPrice = Math.floor(rawStop / 0.05) * 0.05;
    const stopDistance = Number((current.close - stopPrice).toFixed(2));

    if (stopDistance < 0.8 * atr || stopDistance > 3.0 * atr) {
      if (onReject) onReject('NO_ZONE', 'H4');
      return null;
    }

    const rawT1 = current.close + 0.68 * stopDistance;
    const t1TargetPrice = Number(Math.max(rawT1, current.close * 1.012).toFixed(2));
    const targetPrice = Number((current.close + 2.5 * stopDistance).toFixed(2));

    return {
      horizon: 'H4',
      symbol,
      triggerDate: current.date,
      triggerBarIndex: current.dailyIndexEnd,
      triggerPrice: current.close,
      maxEntryPrice: Number((current.close * 1.025).toFixed(2)),
      stopPrice,
      stopDistance,
      targetPrice,
      t1TargetPrice,
      t1Multiple: 0.68,
      t2Multiple: 2.5,
      atr,
      regime: true,
      triggerType,
      niftyRegime,
    };
  }

  private static extractHistoricalTrade(
    state: PositionState,
    exitDate: string,
    fallbackExitPrice: number
  ): HistoricalTrade | null {
    if (!state.plan || state.history.length === 0) return null;
    const buyEvent = state.history.find((e) => e.side === 'BUY');
    const sellEvents = state.history.filter((e) => e.side === 'SELL' && e.qty > 0);
    if (!buyEvent || sellEvents.length === 0) return null;

    const totalNetProceeds = state.history.reduce((acc, e) => acc + e.netProceedsRupees, 0);
    const plannedRiskRupees = state.plan.riskRupees;
    const netR = Number((totalNetProceeds / plannedRiskRupees).toFixed(2));

    const totalSellQty = sellEvents.reduce((acc, e) => acc + e.qty, 0);
    const exitPrice =
      totalSellQty > 0
        ? Number((sellEvents.reduce((acc, e) => acc + e.qty * e.price, 0) / totalSellQty).toFixed(2))
        : fallbackExitPrice;

    const grossPnl =
      sellEvents.reduce((acc, e) => acc + e.qty * e.price, 0) -
      state.plan.entryFill.price * state.plan.entryFill.qty;
    const grossR = Number((grossPnl / plannedRiskRupees).toFixed(2));
    const totalFees = Number(state.history.reduce((acc, e) => acc + e.fees.totalFees, 0).toFixed(2));

    return {
      entryDate: state.plan.entryFill.date,
      entryPrice: state.plan.entryFill.price,
      exitDate,
      exitPrice,
      exitReason: state.terminalReason ?? 'EXIT',
      netR,
      holdingBars: state.barsSinceEntry,
      grossR,
      mfeR: state.mfeR,
      maeR: state.maeR,
      ruleId: state.terminalReason,
      feesPaidRupees: totalFees,
    };
  }

  /**
   * Legacy simulation preserved for historical backtest comparison and dual-run audits.
   */
  public static replayStockHistoryLegacy(
    dailyCandles: Candle[],
    horizon: SwingHorizon,
    macroRegime: MarketRegime = 'BULLISH',
    benchmarkCandles: Candle[] = []
  ): HistoricalReplayResult {
    const benchmarkMap: Record<SwingHorizon, number> = {
      H1: 1.14,
      H2: 1.09,
      H3: 1.57,
      H4: 2.06,
    };
    const benchmarkPF = benchmarkMap[horizon] || 1.5;

    if (!dailyCandles || dailyCandles.length < 35) {
      return {
        tradeCount: 0,
        winRate: 0,
        profitFactor: 0,
        netR: 0,
        maxDrawdownR: 0,
        trades: [],
        benchmarkPF,
        isSimulated: false,
      };
    }

    const closes = dailyCandles.map((c) => c.close);
    const trades: HistoricalTrade[] = [];

    if (horizon === 'H1') {
      const rsi2 = this.calculateRSISeries(closes, 2);
      const sma5 = this.calculateSMASeries(closes, 5);
      const sma20 = this.calculateSMASeries(closes, 20);
      const sma100 = this.calculateSMASeries(closes, 100);
      const sma200 = this.calculateSMASeries(closes, 200);
      const atr14 = this.calculateATRSeries(dailyCandles, 14);

      let inPosition = false;
      let entryPrice = 0;
      let stopPrice = 0;
      let initialStopPrice = 0;
      let targetPrice = 0;
      let entryDate = '';
      let entryIndex = 0;
      let initialRiskDist = 0;

      const startIdx = Math.max(35, dailyCandles.length >= 200 ? 199 : 35);
      for (let i = startIdx; i < dailyCandles.length; i++) {
        const c = dailyCandles[i];
        if (inPosition) {
          const holdingBars = i - entryIndex;
          let exitPrice = 0;
          let exitReason = '';

          // Intraday Breakeven Ratchet: if High >= Entry + 0.50 * InitialRisk, ratchet stop to Entry * 1.003
          if (c.high >= entryPrice + 0.50 * initialRiskDist) {
            stopPrice = Math.max(stopPrice, Number((entryPrice * 1.003).toFixed(2)));
          }

          if (c.low <= stopPrice) {
            exitPrice = Math.min(c.open, stopPrice);
            exitReason = stopPrice > initialStopPrice ? 'BREAKEVEN_RATCHET' : 'HARD_STOP';
          } else if (
            sma5[i] !== null &&
            c.high >= sma5[i]! &&
            (holdingBars >= 5 ? Math.max(c.open, sma5[i]!) >= entryPrice * 1.003 : Math.max(c.open, sma5[i]!) >= entryPrice * 1.008)
          ) {
            // Intraday 5-SMA touch exit (filled at Math.max(Open, 5-SMA)) clearing Entry * 1.008 prior to Day 5
            exitPrice = Math.max(c.open, sma5[i]!);
            exitReason = '5_SMA_INTRADAY_TOUCH';
          } else if (
            holdingBars >= 1 &&
            c.close > dailyCandles[i - 1].high &&
            (holdingBars >= 5 ? (c.close - entryPrice) / entryPrice >= 0.0035 : (c.close - entryPrice) / entryPrice >= 0.008)
          ) {
            // First green bar where Close > PrevDayHigh and net return clears +0.80% gross (+0.52% net) prior to Day 5
            exitPrice = c.close;
            exitReason = 'GREEN_PIVOT_REVERSAL';
          } else if (c.high >= targetPrice) {
            exitPrice = Math.max(c.open, targetPrice);
            exitReason = 'TARGET';
          } else if (holdingBars >= 7) {
            exitPrice = c.close;
            exitReason = 'TIME_STOP';
          }

          if (exitReason) {
            const buyCost = entryPrice * 1.0014;
            const sellCost = exitPrice * 0.9986;
            const netR = Number(((sellCost - buyCost) / initialRiskDist).toFixed(2));
            trades.push({
              entryDate,
              entryPrice,
              exitDate: c.date,
              exitPrice,
              exitReason,
              netR,
              holdingBars,
            });
            inPosition = false;
          }
        } else {
          const s200 = sma200[i];
          const s100 = sma100[i];
          const rsi = rsi2[i];
          const atr = atr14[i];
          if (rsi === null || !atr) continue;
          if (s200 && c.close <= s200) continue;
          if (s100 && s200 && (c.close <= s100 || s100 < s200)) continue;
          if (atr / c.close < 0.0135) continue;

          let std20 = 0;
          if (i >= 20 && sma20[i]) {
            const slice = closes.slice(i - 19, i + 1);
            const mean = sma20[i]!;
            const variance = slice.reduce((sum, val) => sum + (val - mean) ** 2, 0) / 20;
            std20 = Math.sqrt(variance);
          }
          const lowerBB = (sma20[i] || c.close) - 2.0 * std20;
          const lowerCloses = i >= 2 && c.close <= dailyCandles[i - 1].close && dailyCandles[i - 1].close <= dailyCandles[i - 2].close;
          const s5 = sma5[i] || c.close;
          const rubberBand = lowerCloses && c.close <= s5 - 0.5 * atr;
          const oversold = (rsi < 5 && rubberBand) || (rsi < 5 && c.low <= lowerBB) || (rsi < 8 && c.low <= lowerBB);

          if (oversold && i + 1 < dailyCandles.length) {
            entryPrice = dailyCandles[i + 1].open || c.close;
            stopPrice = this.roundToNSETick(entryPrice - 2.5 * atr, 'FLOOR');
            initialStopPrice = stopPrice;
            initialRiskDist = Math.max(0.05, entryPrice - stopPrice);
            targetPrice = Number((entryPrice + 0.8 * initialRiskDist).toFixed(2));
            entryDate = dailyCandles[i + 1].date;
            entryIndex = i + 1;
            inPosition = true;
          }
        }
      }
    } else if (horizon === 'H2') {
      const sma50 = this.calculateSMASeries(closes, 50);
      const sma200 = this.calculateSMASeries(closes, 200);
      const atr14 = this.calculateATRSeries(dailyCandles, 14);
      const adx14 = this.calculateADXSeries(dailyCandles, 14);

      let inPosition = false;
      let entryPrice = 0;
      let stopPrice = 0;
      let currentStop = 0;
      let t1Price = 0;
      let t2Price = 0;
      let entryDate = '';
      let entryIndex = 0;
      let initialRiskDist = 0;
      let lot1Closed = false;
      let lot1ExitPrice = 0;
      let lot1ExitReason = '';
      let lot2Closed = false;
      let lot2ExitPrice = 0;
      let lot2ExitReason = '';

      for (let i = 50; i < dailyCandles.length; i++) {
        const c = dailyCandles[i];
        if (inPosition) {
          const holdingBars = i - entryIndex;

          // 1. Ratchet stop to Breakeven at +0.50R
          if (c.high >= entryPrice + 0.50 * initialRiskDist) {
            currentStop = Math.max(currentStop, Number((entryPrice * 1.003).toFixed(2)));
          }

          // 2. Check Stop on active lots
          if (!lot1Closed) {
            if (c.low <= currentStop) {
              lot1Closed = true;
              lot1ExitPrice = Math.min(c.open, currentStop);
              lot1ExitReason = currentStop > stopPrice ? 'BREAKEVEN_RATCHET' : 'HARD_STOP';
              lot2Closed = true;
              lot2ExitPrice = Math.min(c.open, currentStop);
              lot2ExitReason = lot1ExitReason;
            }
          }

          // 3. Check T1 Trigger for Lot 1 (+0.80R lock + ratchet stop on Lot 2 to Entry * 1.003)
          if (!lot1Closed && c.high >= t1Price) {
            lot1Closed = true;
            lot1ExitPrice = Math.max(c.open, t1Price);
            lot1ExitReason = 'T1_LOCK';
            currentStop = Math.max(currentStop, Number((entryPrice * 1.003).toFixed(2)));
          }

          // 4. Manage Lot 2 Runner (+1.8R Target, Ratcheted Breakeven Stop, or Day-25 Time Stop)
          if (lot1Closed && !lot2Closed) {
            if (c.high >= t2Price) {
              lot2Closed = true;
              lot2ExitPrice = Math.max(c.open, t2Price);
              lot2ExitReason = 'T2_RUNNER_TARGET';
            } else if (holdingBars > 0 && c.low <= currentStop) {
              lot2Closed = true;
              lot2ExitPrice = Math.min(c.open, currentStop);
              lot2ExitReason = 'BREAKEVEN_RATCHET_STOP';
            } else if (holdingBars >= 25) {
              lot2Closed = true;
              lot2ExitPrice = c.close;
              lot2ExitReason = 'DAY_25_TIME_STOP';
            }
          }

          if (lot1Closed && lot2Closed) {
            const buyCost = entryPrice * 1.0014;
            const sell1 = lot1ExitPrice * 0.9986;
            const sell2 = lot2ExitPrice * 0.9986;
            const netR1 = (sell1 - buyCost) / initialRiskDist;
            const netR2 = (sell2 - buyCost) / initialRiskDist;
            const netR = Number((0.60 * netR1 + 0.40 * netR2).toFixed(2));
            const exitPrice = Number((0.60 * lot1ExitPrice + 0.40 * lot2ExitPrice).toFixed(2));
            const exitReason = lot1ExitReason === 'HARD_STOP' ? 'HARD_STOP' : `T1_LOCK+${lot2ExitReason}`;

            trades.push({
              entryDate,
              entryPrice,
              exitDate: c.date,
              exitPrice,
              exitReason,
              netR,
              holdingBars,
            });
            inPosition = false;
          }
        } else {
          const s50 = sma50[i];
          const s50Prior = sma50[i - 1];
          const atr = atr14[i];
          const adx = adx14[i];
          if (!s50 || !s50Prior || !atr) continue;
          if (atr / c.close < 0.008) continue;
          if (s50 < s50Prior * 0.998) continue;
          if (adx !== null && adx < 18) continue;

          const testing50 = c.low <= s50 * 1.025 && c.close >= s50 * 0.985;
          const rejection = (c.close > c.open) && ((c.high - c.low > 0 ? (c.close - c.low) / (c.high - c.low) >= 0.40 : true));

          if (testing50 && rejection && i + 1 < dailyCandles.length) {
            entryPrice = dailyCandles[i + 1].open || c.close;
            let swingLow = Math.min(c.low, s50);
            for (let k = 1; k <= 5; k++) {
              if (i - k >= 0 && dailyCandles[i - k].low < swingLow) swingLow = dailyCandles[i - k].low;
            }
            const rawStop = swingLow - 0.5 * atr;
            const cappedStop = Math.max(entryPrice - 2.5 * atr, rawStop);
            stopPrice = this.roundToNSETick(cappedStop, 'FLOOR');
            currentStop = stopPrice;
            initialRiskDist = Math.max(0.5 * atr, entryPrice - stopPrice);
            t1Price = Number((entryPrice + 0.80 * initialRiskDist).toFixed(2));
            t2Price = Number((entryPrice + 1.80 * initialRiskDist).toFixed(2));
            entryDate = dailyCandles[i + 1].date;
            entryIndex = i + 1;
            lot1Closed = false;
            lot2Closed = false;
            inPosition = true;
          }
        }
      }
    } else {
      // H3 or H4: Weekly Simulation with 2-lot position management
      const weeklyCandles = this.buildWeeklyCandles(dailyCandles, false);
      const wCloses = weeklyCandles.map((w) => w.close);
      const wma10 = this.calculateWMASeries(wCloses, 10);
      const sma30W = this.calculateSMASeries(wCloses, 30);
      const atrW = this.calculateATRSeries(weeklyCandles, 10);
      const adxW = this.calculateADXSeries(weeklyCandles, 14);
      const isH4 = horizon === 'H4';
      const baseLookback = isH4 ? 15 : 4;

      let inPosition = false;
      let entryPrice = 0;
      let stopPrice = 0;
      let currentStop = 0;
      let t1Price = 0;
      let t2Price = 0;
      let entryDate = '';
      let entryIndex = 0;
      let initialRiskDist = 0;
      let chandelierTrail = 0;
      let lot1Closed = false;
      let lot1ExitPrice = 0;
      let lot1ExitReason = '';
      let lot2Closed = false;
      let lot2ExitPrice = 0;
      let lot2ExitReason = '';

      for (let w = 30; w < weeklyCandles.length; w++) {
        const wc = weeklyCandles[w];
        if (inPosition) {
          const holdingBars = w - entryIndex;
          const atr = atrW[w] || 1;
          const proposedTrail = wc.high - 2.5 * atr;
          if (proposedTrail > chandelierTrail) {
            chandelierTrail = proposedTrail;
            if (lot1Closed && chandelierTrail > currentStop) {
              currentStop = chandelierTrail;
            }
          }

          // 1. If bar reaches +0.45R without hitting T1 (+0.68R), tighten initial hard stop by 50%
          if (!lot1Closed && wc.high >= entryPrice + 0.45 * initialRiskDist) {
            const tightenedStop = Number((entryPrice - 0.50 * initialRiskDist).toFixed(2));
            currentStop = Math.max(currentStop, tightenedStop);
          }

          // 2. Check Stop on active lots
          if (!lot1Closed) {
            if (wc.low <= currentStop) {
              lot1Closed = true;
              lot1ExitPrice = Math.min(wc.open, currentStop);
              lot1ExitReason = currentStop > stopPrice ? 'TIGHTENED_STOP' : 'HARD_STOP';
              lot2Closed = true;
              lot2ExitPrice = Math.min(wc.open, currentStop);
              lot2ExitReason = lot1ExitReason;
            }
          }

          // 3. Check T1 Trigger for Lot 1 (+0.68R lock + ratchet stop on Lot 2 to Entry * 1.003)
          if (!lot1Closed && wc.high >= t1Price) {
            lot1Closed = true;
            lot1ExitPrice = Math.max(wc.open, t1Price);
            lot1ExitReason = 'T1_LOCK';
            currentStop = Math.max(currentStop, Number((entryPrice * 1.003).toFixed(2)));
          }

          // 4. Manage Lot 2 Runner (T2 Target, Chandelier Trail, or Stage 4 Exit)
          if (lot1Closed && !lot2Closed) {
            if (wc.high >= t2Price) {
              lot2Closed = true;
              lot2ExitPrice = Math.max(wc.open, t2Price);
              lot2ExitReason = 'T2_RUNNER_TARGET';
            } else if (holdingBars > 0 && wc.low <= currentStop) {
              lot2Closed = true;
              lot2ExitPrice = Math.min(wc.open, currentStop);
              lot2ExitReason = 'BREAKEVEN_RATCHET_STOP';
            } else if (holdingBars >= 2 && wc.low <= chandelierTrail && chandelierTrail > entryPrice * 1.003) {
              lot2Closed = true;
              lot2ExitPrice = Math.min(wc.open, chandelierTrail);
              lot2ExitReason = 'CHANDELIER_TRAIL';
            } else if (holdingBars >= 4 && sma30W[w] && wc.close < sma30W[w]!) {
              lot2Closed = true;
              lot2ExitPrice = wc.close;
              lot2ExitReason = 'STAGE_4_SMA30_EXIT';
            }
          }

          if (lot1Closed && lot2Closed) {
            const buyCost = entryPrice * 1.0014;
            const sell1 = lot1ExitPrice * 0.9986;
            const sell2 = lot2ExitPrice * 0.9986;
            const netR1 = (sell1 - buyCost) / initialRiskDist;
            const netR2 = (sell2 - buyCost) / initialRiskDist;
            const netR = Number((0.60 * netR1 + 0.40 * netR2).toFixed(2));
            const exitPrice = Number((0.60 * lot1ExitPrice + 0.40 * lot2ExitPrice).toFixed(2));
            const exitReason = lot1ExitReason === 'HARD_STOP' ? 'HARD_STOP' : `T1_LOCK+${lot2ExitReason}`;

            trades.push({
              entryDate,
              entryPrice,
              exitDate: wc.date,
              exitPrice,
              exitReason,
              netR,
              holdingBars,
            });
            inPosition = false;
          }
        } else {
          const w10 = wma10[w];
          const s30 = sma30W[w];
          const s30Prior = sma30W[w - 1];
          const atr = atrW[w];
          const adx = adxW[w];
          if (!w10 || !s30 || !s30Prior || !atr) continue;
          if (s30 < s30Prior * 0.998 || wc.close <= s30) continue;
          if (adx !== null && adx < 18) continue;

          // Base high / low
          let baseHigh = -Infinity;
          let baseLow = Infinity;
          for (let k = 1; k <= baseLookback; k++) {
            if (w - k >= 0) {
              baseHigh = Math.max(baseHigh, weeklyCandles[w - k].high);
              baseLow = Math.min(baseLow, weeklyCandles[w - k].low);
            }
          }

          const isBreakout = wc.close > baseHigh;
          const isRetest = wc.low <= (isH4 ? s30 * 1.025 : w10 * 1.025) && wc.close >= (isH4 ? s30 * 0.985 : w10 * 0.985);
          const isBullishBar = wc.close >= wc.open && (wc.high - wc.low > 0 ? (wc.close - wc.low) / (wc.high - wc.low) >= 0.40 : true);

          if ((isBreakout || isRetest) && isBullishBar && w + 1 < weeklyCandles.length) {
            entryPrice = weeklyCandles[w + 1].open || wc.close;
            const rawBaseStop = baseLow > 0 && baseLow < entryPrice ? baseLow : entryPrice - 1.5 * atr;
            const cappedStop = Math.max(entryPrice - (isH4 ? 3.0 : 2.5) * atr, rawBaseStop);
            stopPrice = this.roundToNSETick(cappedStop, 'FLOOR');
            currentStop = stopPrice;
            initialRiskDist = Math.max(0.5 * atr, entryPrice - stopPrice);
            const rawT1 = entryPrice + 0.68 * initialRiskDist;
            t1Price = Number(Math.max(rawT1, entryPrice * 1.012).toFixed(2));
            t2Price = Number((entryPrice + (isH4 ? 2.5 : 2.0) * initialRiskDist).toFixed(2));
            chandelierTrail = stopPrice;
            entryDate = weeklyCandles[w + 1].date;
            entryIndex = w + 1;
            lot1Closed = false;
            lot2Closed = false;
            inPosition = true;
          }
        }
      }
    }

    const totalTrades = trades.length;
    const wins = trades.filter((t) => t.netR > 0);
    const losses = trades.filter((t) => t.netR <= 0);
    const winRate = totalTrades > 0 ? Number(((wins.length / totalTrades) * 100).toFixed(1)) : 0;
    const grossGainR = wins.reduce((acc, t) => acc + t.netR, 0);
    const grossLossR = Math.abs(losses.reduce((acc, t) => acc + t.netR, 0));
    const profitFactor =
      grossLossR > 0
        ? Number((grossGainR / grossLossR).toFixed(2))
        : grossGainR > 0
        ? 9.99
        : 0;
    const netR = Number(trades.reduce((acc, t) => acc + t.netR, 0).toFixed(2));

    let peak = 0;
    let running = 0;
    let maxDD = 0;
    for (const tr of trades) {
      running += tr.netR;
      if (running > peak) peak = running;
      const dd = running - peak;
      if (dd < maxDD) maxDD = dd;
    }
    const maxDrawdownR = Number(maxDD.toFixed(2));

    return {
      tradeCount: totalTrades,
      winRate,
      profitFactor,
      netR,
      maxDrawdownR,
      trades,
      benchmarkPF,
      isSimulated: true,
      engineVersion: 'v1.0-LEGACY',
      feeScheduleVersion: 'FLAT_0.28_ROUNDTRIP',
      fillPolicy: 'LEGACY',
      configHash: 'legacy_flat_0.28',
    };
  }

  /**
   * True Walk-Forward Historical Simulation on a single stock's cached candle history.
   * Runs the exact quantitative criteria of H1–H4 without lookahead bias and accounts for 0.28% NSE round-trip costs.
   */
  public static replayStockHistory(
    dailyCandles: Candle[],
    horizon: SwingHorizon,
    macroRegime: MarketRegime = 'BULLISH',
    benchmarkCandles: Candle[] = [],
    options?: ReplayOptions
  ): HistoricalReplayResult {
    const policy = options?.policy ?? 'PESSIMISTIC';
    if (policy === 'LEGACY') {
      return this.replayStockHistoryLegacy(dailyCandles, horizon, macroRegime, benchmarkCandles);
    }

    const benchmarkMap: Record<SwingHorizon, number> = {
      H1: 1.14,
      H2: 1.09,
      H3: 1.57,
      H4: 2.06,
    };
    const benchmarkPF = benchmarkMap[horizon] || 1.5;

    if (!dailyCandles || dailyCandles.length < 35) {
      return {
        tradeCount: 0,
        winRate: 0,
        profitFactor: 0,
        netR: 0,
        maxDrawdownR: 0,
        trades: [],
        benchmarkPF,
        isSimulated: false,
        engineVersion: policy === 'PESSIMISTIC' ? FillEngine.ENGINE_VERSION : 'v1.1-OPTIMISTIC',
        feeScheduleVersion: (options?.feeSchedule ?? UPSTOX_DELIVERY_FEE_SCHEDULE).version,
        fillPolicy: policy,
        configHash: FillEngine.CONFIG_HASH,
        scratchRate: 0,
        stopRate: 0,
        rejectCensus: {},
      };
    }

    const schedule = options?.feeSchedule ?? UPSTOX_DELIVERY_FEE_SCHEDULE;
    const capital = options?.capital ?? 1000000;
    const riskPct = options?.riskPct ?? 1.0;
    const slipSellBps = policy === 'PESSIMISTIC' ? 0.0010 : 0.0;
    const rejectCensus: Record<string, number> = {};
    const trades: HistoricalTrade[] = [];

    let posState: PositionState | null = null;
    let pendingSignalBarIndex: number | null = null;
    let pendingSignalClose: number | null = null;

    if (horizon === 'H1') {
      const closes = dailyCandles.map((c) => c.close);
      const rsi2 = this.calculateRSISeries(closes, 2);
      const sma5 = this.calculateSMASeries(closes, 5);
      const sma20 = this.calculateSMASeries(closes, 20);
      const sma100 = this.calculateSMASeries(closes, 100);
      const sma200 = this.calculateSMASeries(closes, 200);
      const atr14 = this.calculateATRSeries(dailyCandles, 14);

      const startIdx = Math.max(35, dailyCandles.length >= 200 ? 199 : 35);
      for (let i = startIdx; i < dailyCandles.length; i++) {
        const c = dailyCandles[i];
        const priorLevels: PriorBarLevels = {
          sma5Prior: i > 0 ? sma5[i - 1] : null,
          sma50Prior: null,
          atr14Prior: i > 0 ? atr14[i - 1] : null,
          wma10PriorW: null,
          sma30PriorW: null,
        };

        if (posState !== null) {
          if (posState.status === 'PENDING_ENTRY') {
            const provStop = posState.pendingEntry!.provisionalStop;
            const sizing = this.computeFillTimePositionSizing(
              capital,
              c.open,
              provStop,
              0.80,
              macroRegime,
              riskPct,
              priorLevels.atr14Prior ? priorLevels.atr14Prior / c.open : undefined,
              schedule,
              slipSellBps
            );

            if (!sizing.isViable) {
              const rej = sizing.rejectReason ?? 'SIZING_REJECTED';
              rejectCensus[rej] = (rejectCensus[rej] || 0) + 1;
              posState = null;
            } else {
              const res = FillEngine.resolveBar(
                posState,
                c,
                i,
                priorLevels,
                policy,
                schedule,
                pendingSignalClose ?? c.open,
                c.open - provStop,
                sizing.suggestedQty
              );
              posState = res.state;
              if (posState.status === 'CLOSED') {
                const tr = this.extractHistoricalTrade(posState, c.date, c.close);
                if (tr) trades.push(tr);
                else if (posState.terminalReason) {
                  rejectCensus[posState.terminalReason] = (rejectCensus[posState.terminalReason] || 0) + 1;
                }
                posState = null;
              }
            }
          } else {
            const res = FillEngine.resolveBar(posState, c, i, priorLevels, policy, schedule);
            posState = res.state;
            if (posState.status === 'CLOSED') {
              const tr = this.extractHistoricalTrade(posState, c.date, c.close);
              if (tr) trades.push(tr);
              posState = null;
            }
          }
        }

        if (posState === null) {
          const s200 = sma200[i];
          const s100 = sma100[i];
          const rsi = rsi2[i];
          const atr = atr14[i];
          if (rsi === null || !atr) continue;
          if (s200 && c.close <= s200) continue;
          if (s100 && s200 && (c.close <= s100 || s100 < s200)) continue;
          if (atr / c.close < 0.0135) continue;

          let std20 = 0;
          if (i >= 20 && sma20[i]) {
            const slice = closes.slice(i - 19, i + 1);
            const mean = sma20[i]!;
            const variance = slice.reduce((sum, val) => sum + (val - mean) ** 2, 0) / 20;
            std20 = Math.sqrt(variance);
          }
          const lowerBB = (sma20[i] || c.close) - 2.0 * std20;
          const lowerCloses =
            i >= 2 &&
            c.close <= dailyCandles[i - 1].close &&
            dailyCandles[i - 1].close <= dailyCandles[i - 2].close;
          const s5 = sma5[i] || c.close;
          const rubberBand = lowerCloses && c.close <= s5 - 0.5 * atr;
          const oversold = (rsi < 5 && rubberBand) || (rsi < 5 && c.low <= lowerBB) || (rsi < 8 && c.low <= lowerBB);

          if (oversold && i + 1 < dailyCandles.length) {
            if (options?.h1BullishReversal) {
              const range = c.high - c.low;
              const closeInUpperHalf = range > 0 ? (c.close - c.low) / range >= 0.50 : c.close >= c.open;
              if (!closeInUpperHalf) {
                rejectCensus['H1_NO_REVERSAL_CLOSE'] = (rejectCensus['H1_NO_REVERSAL_CLOSE'] || 0) + 1;
                continue;
              }
            }
            const r2 = options?.regime2Series?.get(c.date);
            if (r2 && !r2.allowH1) {
              rejectCensus['REGIME_2_BLOCKED'] = (rejectCensus['REGIME_2_BLOCKED'] || 0) + 1;
              continue;
            }
            const stopPrice = floorToTick(c.close - 2.5 * atr, 0.05);
            const stopDist = c.close - stopPrice;

            if (options?.enableH1H2TrendFilter) {
              const s200 = sma200[i];
              const s50 = i >= 49 ? this.calculateSMASeries(closes.slice(0, i + 1), 50)[i] : null;
              if (!s200 || c.close <= s200 || (s50 !== null && s50 <= s200)) {
                rejectCensus['TREND_ALIGNMENT_BLOCKED'] = (rejectCensus['TREND_ALIGNMENT_BLOCKED'] || 0) + 1;
                continue;
              }
            }

            if (options?.enableVolumeMicrostructure && i >= 20) {
              let volSum = 0;
              for (let k = i - 20; k < i; k++) volSum += dailyCandles[k].volume;
              const avgVol20 = volSum / 20;
              const prevBar = dailyCandles[i - 1];
              const heavyDist =
                avgVol20 > 0 &&
                ((c.close < c.open && c.volume >= 1.6 * avgVol20) ||
                  (prevBar.close < prevBar.open && prevBar.volume >= 1.6 * avgVol20));
              if (heavyDist) {
                rejectCensus['VOLUME_DISTRIBUTION_BLOCKED'] = (rejectCensus['VOLUME_DISTRIBUTION_BLOCKED'] || 0) + 1;
                continue;
              }
            }

            if (options?.enableRoomToResistance && i >= 20 && stopDist > 0) {
              let priorHigh = -Infinity;
              for (let k = Math.max(0, i - 60); k <= i - 3; k++) {
                if (dailyCandles[k].high > priorHigh) priorHigh = dailyCandles[k].high;
              }
              const s200 = sma200[i];
              const ceilings: number[] = [];
              if (priorHigh > c.close) ceilings.push(priorHigh);
              if (s200 && s200 > c.close) ceilings.push(s200);
              const nearestRes = ceilings.length > 0 ? Math.min(...ceilings) : Infinity;
              if (nearestRes - c.close < stopDist) {
                rejectCensus['ROOM_TO_RESISTANCE_BLOCKED'] = (rejectCensus['ROOM_TO_RESISTANCE_BLOCKED'] || 0) + 1;
                continue;
              }
            }

            posState = FillEngine.createPendingState({
              mode: 'MARKET_OPEN',
              horizon: 'H1',
              symbol: 'H1',
              signalDate: c.date,
              provisionalStop: stopPrice,
              maxChasePct: 0.02,
              expiresAfterBars: 1,
            });
            pendingSignalBarIndex = i;
            pendingSignalClose = c.close;
          }
        }
      }
    } else if (horizon === 'H2') {
      const closes = dailyCandles.map((c) => c.close);
      const ema20 = this.calculateEMASeries(closes, 20);
      const sma50 = this.calculateSMASeries(closes, 50);
      const sma200 = this.calculateSMASeries(closes, 200);
      const atr14 = this.calculateATRSeries(dailyCandles, 14);
      const adx14 = this.calculateADXSeries(dailyCandles, 14);

      for (let i = 50; i < dailyCandles.length; i++) {
        const c = dailyCandles[i];
        const priorLevels: PriorBarLevels = {
          sma5Prior: null,
          sma50Prior: i > 0 ? sma50[i - 1] : null,
          atr14Prior: i > 0 ? atr14[i - 1] : null,
          wma10PriorW: null,
          sma30PriorW: null,
        };

        if (posState !== null) {
          if (posState.status === 'PENDING_ENTRY') {
            const provStop = posState.pendingEntry!.provisionalStop;
            const sizing = this.computeFillTimePositionSizing(
              capital,
              c.open,
              provStop,
              0.80,
              macroRegime,
              riskPct,
              priorLevels.atr14Prior ? priorLevels.atr14Prior / c.open : undefined,
              schedule,
              slipSellBps
            );

            if (!sizing.isViable) {
              const rej = sizing.rejectReason ?? 'SIZING_REJECTED';
              rejectCensus[rej] = (rejectCensus[rej] || 0) + 1;
              posState = null;
            } else {
              const res = FillEngine.resolveBar(
                posState,
                c,
                i,
                priorLevels,
                policy,
                schedule,
                pendingSignalClose ?? c.open,
                c.open - provStop,
                sizing.suggestedQty
              );
              posState = res.state;
              if (posState.status === 'CLOSED') {
                const tr = this.extractHistoricalTrade(posState, c.date, c.close);
                if (tr) trades.push(tr);
                else if (posState.terminalReason) {
                  rejectCensus[posState.terminalReason] = (rejectCensus[posState.terminalReason] || 0) + 1;
                }
                posState = null;
              }
            }
          } else {
            const res = FillEngine.resolveBar(posState, c, i, priorLevels, policy, schedule);
            posState = res.state;
            if (posState.status === 'CLOSED') {
              const tr = this.extractHistoricalTrade(posState, c.date, c.close);
              if (tr) trades.push(tr);
              posState = null;
            }
          }
        }

        if (posState === null) {
          const s50 = sma50[i];
          const s50Prior = sma50[i - 1];
          const atr = atr14[i];
          const adx = adx14[i];
          if (!s50 || !s50Prior || !atr) continue;
          if (atr / c.close < 0.008) continue;
          if (s50 < s50Prior * 0.998) continue;
          if (adx !== null && adx < 18) continue;

          const testing50 = c.low <= s50 * 1.025 && c.close >= s50 * 0.985;
          const rejection =
            c.close > c.open &&
            (c.high - c.low > 0 ? (c.close - c.low) / (c.high - c.low) >= 0.40 : true);

          if (testing50 && rejection && i + 1 < dailyCandles.length) {
            if (options?.h2RequireStrongTrend) {
              const e20 = ema20[i];
              const s200 = sma200[i];
              if (!e20 || !s200 || e20 <= s50 || s50 <= s200 || c.close < s50) {
                rejectCensus['H2_WEAK_TREND_BLOCKED'] = (rejectCensus['H2_WEAK_TREND_BLOCKED'] || 0) + 1;
                continue;
              }
            }
            const r2 = options?.regime2Series?.get(c.date);
            if (r2 && !r2.allowH2) {
              rejectCensus['REGIME_2_BLOCKED'] = (rejectCensus['REGIME_2_BLOCKED'] || 0) + 1;
              continue;
            }
            let swingLow = Math.min(c.low, s50);
            for (let k = 1; k <= 5; k++) {
              if (i - k >= 0 && dailyCandles[i - k].low < swingLow) swingLow = dailyCandles[i - k].low;
            }
            const rawStop = options?.h2WiderAtrStop ? c.close - 2.0 * atr : swingLow - 0.5 * atr;
            const cappedStop = Math.max(c.close - 2.5 * atr, rawStop);
            const stopPrice = floorToTick(cappedStop, 0.05);
            const stopDist = c.close - stopPrice;

            if (options?.enableH1H2TrendFilter) {
              const s200 = sma200[i];
              if (!s200 || c.close <= s200 || s50 <= s200) {
                rejectCensus['TREND_ALIGNMENT_BLOCKED'] = (rejectCensus['TREND_ALIGNMENT_BLOCKED'] || 0) + 1;
                continue;
              }
            }

            if (options?.enableVolumeMicrostructure && i >= 20) {
              let volSum = 0;
              for (let k = i - 20; k < i; k++) volSum += dailyCandles[k].volume;
              const avgVol20 = volSum / 20;
              const prevBar = dailyCandles[i - 1];
              const heavyDist =
                avgVol20 > 0 &&
                ((c.close < c.open && c.volume >= 1.6 * avgVol20) ||
                  (prevBar.close < prevBar.open && prevBar.volume >= 1.6 * avgVol20));
              if (heavyDist) {
                rejectCensus['VOLUME_DISTRIBUTION_BLOCKED'] = (rejectCensus['VOLUME_DISTRIBUTION_BLOCKED'] || 0) + 1;
                continue;
              }
            }

            if (options?.enableRoomToResistance && i >= 20 && stopDist > 0) {
              let priorHigh = -Infinity;
              for (let k = Math.max(0, i - 60); k <= i - 3; k++) {
                if (dailyCandles[k].high > priorHigh) priorHigh = dailyCandles[k].high;
              }
              const s200 = sma200[i];
              const ceilings: number[] = [];
              if (priorHigh > c.close) ceilings.push(priorHigh);
              if (s200 && s200 > c.close) ceilings.push(s200);
              const nearestRes = ceilings.length > 0 ? Math.min(...ceilings) : Infinity;
              if (nearestRes - c.close < stopDist) {
                rejectCensus['ROOM_TO_RESISTANCE_BLOCKED'] = (rejectCensus['ROOM_TO_RESISTANCE_BLOCKED'] || 0) + 1;
                continue;
              }
            }

            posState = FillEngine.createPendingState({
              mode: 'MARKET_OPEN',
              horizon: 'H2',
              symbol: 'H2',
              signalDate: c.date,
              provisionalStop: stopPrice,
              maxChasePct: 0.02,
              expiresAfterBars: 1,
            });
            pendingSignalBarIndex = i;
            pendingSignalClose = c.close;
          }
        }
      }
    } else {
      // H3 or H4: Weekly simulation
      const weeklyCandles = this.buildWeeklyCandles(dailyCandles, false);
      const wCloses = weeklyCandles.map((w) => w.close);
      const wma10 = this.calculateWMASeries(wCloses, 10);
      const sma30W = this.calculateSMASeries(wCloses, 30);
      const atrW = this.calculateATRSeries(weeklyCandles, 10);
      const adxW = this.calculateADXSeries(weeklyCandles, 14);
      const isH4 = horizon === 'H4';
      const baseLookback = isH4 ? 15 : 4;

      for (let w = 30; w < weeklyCandles.length; w++) {
        const wc = weeklyCandles[w];
        const priorLevels: PriorBarLevels = {
          sma5Prior: null,
          sma50Prior: null,
          atr14Prior: w > 0 ? atrW[w - 1] : null,
          wma10PriorW: w > 0 ? wma10[w - 1] : null,
          sma30PriorW: w > 0 ? sma30W[w - 1] : null,
        };

        if (posState !== null) {
          if (posState.status === 'PENDING_ENTRY') {
            const provStop = posState.pendingEntry!.provisionalStop;
            const sizing = this.computeFillTimePositionSizing(
              capital,
              wc.open,
              provStop,
              0.68,
              macroRegime,
              riskPct,
              priorLevels.atr14Prior ? priorLevels.atr14Prior / wc.open : undefined,
              schedule,
              slipSellBps
            );

            if (!sizing.isViable) {
              const rej = sizing.rejectReason ?? 'SIZING_REJECTED';
              rejectCensus[rej] = (rejectCensus[rej] || 0) + 1;
              posState = null;
            } else {
              const res = FillEngine.resolveBar(
                posState,
                wc,
                w,
                priorLevels,
                policy,
                schedule,
                pendingSignalClose ?? wc.open,
                wc.open - provStop,
                sizing.suggestedQty
              );
              posState = res.state;
              if (posState.status === 'CLOSED') {
                const tr = this.extractHistoricalTrade(posState, wc.date, wc.close);
                if (tr) trades.push(tr);
                else if (posState.terminalReason) {
                  rejectCensus[posState.terminalReason] = (rejectCensus[posState.terminalReason] || 0) + 1;
                }
                posState = null;
              }
            }
          } else {
            const res = FillEngine.resolveBar(posState, wc, w, priorLevels, policy, schedule);
            posState = res.state;
            if (posState.status === 'CLOSED') {
              const tr = this.extractHistoricalTrade(posState, wc.date, wc.close);
              if (tr) trades.push(tr);
              posState = null;
            }
          }
        }

        if (posState === null) {
          const w10 = wma10[w];
          const s30 = sma30W[w];
          const s30Prior = sma30W[w - 1];
          const atr = atrW[w];
          const adx = adxW[w];
          if (!w10 || !s30 || !s30Prior || !atr) continue;
          if (s30 < s30Prior * 0.998 || wc.close <= s30) continue;
          if (adx !== null && adx < 18) continue;

          let baseHigh = -Infinity;
          let baseLow = Infinity;
          for (let k = 1; k <= baseLookback; k++) {
            if (w - k >= 0) {
              baseHigh = Math.max(baseHigh, weeklyCandles[w - k].high);
              baseLow = Math.min(baseLow, weeklyCandles[w - k].low);
            }
          }

          const isBreakout = wc.close > baseHigh;
          const isRetest =
            wc.low <= (isH4 ? s30 * 1.025 : w10 * 1.025) &&
            wc.close >= (isH4 ? s30 * 0.985 : w10 * 0.985);
          const isBullishBar =
            wc.close >= wc.open &&
            (wc.high - wc.low > 0 ? (wc.close - wc.low) / (wc.high - wc.low) >= 0.40 : true);

          if ((isBreakout || isRetest) && isBullishBar && w + 1 < weeklyCandles.length) {
            const rawBaseStop = baseLow > 0 && baseLow < wc.close ? baseLow : wc.close - 1.5 * atr;
            const cappedStop = Math.max(wc.close - (isH4 ? 3.0 : 2.5) * atr, rawBaseStop);
            const stopPrice = floorToTick(cappedStop, 0.05);

            if (w + 1 >= weeklyCandles.length) continue;
            const r2 = options?.regime2Series?.get(wc.date);
            const r2Allowed = r2 ? (horizon === 'H3' ? r2.allowH3 : r2.allowH4) : true;
            if (!r2Allowed) {
              rejectCensus['REGIME_2_BLOCKED'] = (rejectCensus['REGIME_2_BLOCKED'] || 0) + 1;
              continue;
            }
            const stopDistW = wc.close - stopPrice;

            if (options?.enableVolumeMicrostructure && w >= 10) {
              let wVolSum = 0;
              for (let k = w - 10; k < w; k++) wVolSum += weeklyCandles[k].volume;
              const avgVol10W = wVolSum / 10;
              if (avgVol10W > 0 && isBreakout && wc.volume < 1.15 * avgVol10W) {
                rejectCensus['VOLUME_ACCUMULATION_BLOCKED'] = (rejectCensus['VOLUME_ACCUMULATION_BLOCKED'] || 0) + 1;
                continue;
              }
            }

            if (options?.enableRoomToResistance && w >= 12 && stopDistW > 0) {
              let priorHighW = -Infinity;
              for (let k = Math.max(0, w - 26); k <= w - (baseLookback + 1); k++) {
                if (weeklyCandles[k].high > priorHighW) priorHighW = weeklyCandles[k].high;
              }
              if (priorHighW > wc.close && priorHighW - wc.close < stopDistW) {
                rejectCensus['ROOM_TO_RESISTANCE_BLOCKED'] = (rejectCensus['ROOM_TO_RESISTANCE_BLOCKED'] || 0) + 1;
                continue;
              }
            }

            posState = FillEngine.createPendingState({
              mode: 'MARKET_OPEN',
              horizon,
              symbol: horizon,
              signalDate: wc.date,
              provisionalStop: stopPrice,
              maxChasePct: 0.03,
              expiresAfterBars: 1,
            });
            pendingSignalBarIndex = w;
            pendingSignalClose = wc.close;
          }
        }
      }
    }

    const totalTrades = trades.length;
    const wins = trades.filter((t) => t.netR > 0);
    const losses = trades.filter((t) => t.netR <= 0);
    const winRate = totalTrades > 0 ? Number(((wins.length / totalTrades) * 100).toFixed(1)) : 0;
    const grossGainR = wins.reduce((acc, t) => acc + t.netR, 0);
    const grossLossR = Math.abs(losses.reduce((acc, t) => acc + t.netR, 0));
    const profitFactor =
      grossLossR > 0
        ? Number((grossGainR / grossLossR).toFixed(2))
        : grossGainR > 0
        ? 9.99
        : 0;
    const netR = Number(trades.reduce((acc, t) => acc + t.netR, 0).toFixed(2));

    const scratchTrades = trades.filter(
      (t) =>
        Math.abs(t.netR) <= 0.05 ||
        (t.exitReason && (t.exitReason.includes('BE') || t.exitReason.includes('BREAKEVEN')))
    );
    const scratchRate = totalTrades > 0 ? Number(((scratchTrades.length / totalTrades) * 100).toFixed(1)) : 0;

    const stopTrades = trades.filter(
      (t) =>
        t.exitReason &&
        t.exitReason.includes('STOP') &&
        !t.exitReason.includes('BE') &&
        !t.exitReason.includes('BREAKEVEN')
    );
    const stopRate = totalTrades > 0 ? Number(((stopTrades.length / totalTrades) * 100).toFixed(1)) : 0;

    let peak = 0;
    let running = 0;
    let maxDD = 0;
    for (const tr of trades) {
      running += tr.netR;
      if (running > peak) peak = running;
      const dd = running - peak;
      if (dd < maxDD) maxDD = dd;
    }
    const maxDrawdownR = Number(maxDD.toFixed(2));

    return {
      tradeCount: totalTrades,
      winRate,
      profitFactor,
      netR,
      maxDrawdownR,
      trades,
      benchmarkPF,
      isSimulated: true,
      engineVersion: policy === 'PESSIMISTIC' ? FillEngine.ENGINE_VERSION : 'v1.1-OPTIMISTIC',
      feeScheduleVersion: schedule.version,
      fillPolicy: policy,
      configHash: FillEngine.CONFIG_HASH,
      scratchRate,
      stopRate,
      rejectCensus,
    };
  }
}
