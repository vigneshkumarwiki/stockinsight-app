/**
 * P0.2 Walk-Forward & Out-of-Sample Quantitative Validation Engine
 *
 * Strict Invariants:
 * 1. Zero-lookahead: Every fold [oosStart, oosEnd] replays strictly on prefix candles <= oosEnd.
 * 2. Preserves frozen H1-H4 strategy parameters, PESSIMISTIC intrabar fills, and FeeEngine costs.
 * 3. Excludes trades overlapping flagged CorporateActionWarning dates without inventing split factors.
 * 4. Deterministic aggregation of Win%, Scratch%, Stop%, Profit Factor, Expectancy (R), and Max Drawdown (R).
 */

import { Candle, HistoricalTrade, SwingEngine, SwingHorizon } from './swingEngine';
import { CorporateActionWarning } from './historicalDataValidator';

export interface WalkForwardFoldSpec {
  foldIndex: number;
  inSampleStart: string;
  inSampleEnd: string;
  oosStart: string;
  oosEnd: string;
}

export interface WalkForwardMetrics {
  trades: number;
  wins: number;
  losses: number;
  scratches: number;
  stops: number;
  winRatePct: number;
  scratchRatePct: number;
  stopRatePct: number;
  profitFactor: number;
  expectancyR: number;
  netR: number;
  maxDrawdownR: number;
  excludedCorporateActionTrades: number;
}

export interface WalkForwardFoldResult {
  fold: WalkForwardFoldSpec;
  horizon: SwingHorizon;
  inSample: WalkForwardMetrics;
  outOfSample: WalkForwardMetrics;
}

export interface WalkForwardHorizonSummary {
  horizon: SwingHorizon;
  folds: WalkForwardFoldResult[];
  combinedOos: WalkForwardMetrics;
  combinedInSample: WalkForwardMetrics;
  stabilityRatio: number | null;
}

function addMonthsUtc(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

function addDaysUtc(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function buildWalkForwardFolds(params: {
  startDate: string;
  endDate: string;
  inSampleMonths?: number;
  outOfSampleMonths?: number;
  stepMonths?: number;
  anchored?: boolean;
}): WalkForwardFoldSpec[] {
  const {
    startDate,
    endDate,
    inSampleMonths = 36,
    outOfSampleMonths = 12,
    stepMonths = 12,
    anchored = false,
  } = params;

  const folds: WalkForwardFoldSpec[] = [];
  let cursorStart = startDate;
  let foldIndex = 1;

  while (true) {
    const inSampleStart = anchored ? startDate : cursorStart;
    const inSampleEnd = addDaysUtc(addMonthsUtc(cursorStart, inSampleMonths), -1);
    const oosStart = addDaysUtc(inSampleEnd, 1);
    const rawOosEnd = addDaysUtc(addMonthsUtc(oosStart, outOfSampleMonths), -1);
    const oosEnd = rawOosEnd <= endDate ? rawOosEnd : endDate;

    if (oosStart > endDate) break;

    folds.push({
      foldIndex,
      inSampleStart,
      inSampleEnd,
      oosStart,
      oosEnd,
    });

    if (oosEnd >= endDate) break;
    cursorStart = addMonthsUtc(cursorStart, stepMonths);
    foldIndex++;
  }

  return folds;
}

export function aggregateWalkForwardTrades(
  trades: HistoricalTrade[],
  excludedCorporateActionTrades = 0
): WalkForwardMetrics {
  const total = trades.length;
  if (total === 0) {
    return {
      trades: 0,
      wins: 0,
      losses: 0,
      scratches: 0,
      stops: 0,
      winRatePct: 0,
      scratchRatePct: 0,
      stopRatePct: 0,
      profitFactor: 0,
      expectancyR: 0,
      netR: 0,
      maxDrawdownR: 0,
      excludedCorporateActionTrades,
    };
  }

  // Sort chronologically by exitDate then entryDate for deterministic equity/drawdown curve
  const sorted = [...trades].sort(
    (a, b) => a.exitDate.localeCompare(b.exitDate) || a.entryDate.localeCompare(b.entryDate)
  );

  let wins = 0;
  let losses = 0;
  let scratches = 0;
  let stops = 0;
  let grossGainR = 0;
  let grossLossR = 0;
  let totalNetR = 0;
  let equityR = 0;
  let peakR = 0;
  let maxDD = 0;

  for (const t of sorted) {
    if (t.netR > 0) wins++;
    else losses++;

    if (
      Math.abs(t.netR) <= 0.05 ||
      (t.exitReason && (t.exitReason.includes('BE') || t.exitReason.includes('BREAKEVEN')))
    ) {
      scratches++;
    }

    if (
      t.exitReason &&
      t.exitReason.includes('STOP') &&
      !t.exitReason.includes('BE') &&
      !t.exitReason.includes('BREAKEVEN')
    ) {
      stops++;
    }

    if (t.netR > 0) grossGainR += t.netR;
    else if (t.netR < 0) grossLossR += Math.abs(t.netR);

    totalNetR += t.netR;
    equityR += t.netR;
    if (equityR > peakR) peakR = equityR;
    const dd = peakR - equityR;
    if (dd > maxDD) maxDD = dd;
  }

  return {
    trades: total,
    wins,
    losses,
    scratches,
    stops,
    winRatePct: Number(((wins / total) * 100).toFixed(1)),
    scratchRatePct: Number(((scratches / total) * 100).toFixed(1)),
    stopRatePct: Number(((stops / total) * 100).toFixed(1)),
    profitFactor:
      grossLossR > 0 ? Number((grossGainR / grossLossR).toFixed(2)) : grossGainR > 0 ? 9.99 : 0,
    expectancyR: Number((totalNetR / total).toFixed(2)),
    netR: Number(totalNetR.toFixed(2)),
    maxDrawdownR: Number(maxDD.toFixed(2)),
    excludedCorporateActionTrades,
  };
}

function tradeOverlapsCorporateAction(
  trade: HistoricalTrade,
  warnings: CorporateActionWarning[] | undefined
): boolean {
  if (!warnings || warnings.length === 0) return false;
  return warnings.some((w) => w.date >= trade.entryDate && w.date <= trade.exitDate);
}

export function runWalkForwardValidation(params: {
  stockCandles: Array<{
    symbol: string;
    candles: Candle[];
    corporateActionWarnings?: CorporateActionWarning[];
  }>;
  horizons?: SwingHorizon[];
  folds: WalkForwardFoldSpec[];
  policy?: 'PESSIMISTIC' | 'OPTIMISTIC' | 'LEGACY';
  regime2Series?: Map<string, { allowH1: boolean; allowH2: boolean; allowH3: boolean; allowH4: boolean }>;
  enableRoomToResistance?: boolean;
  enableVolumeMicrostructure?: boolean;
  enableH1H2TrendFilter?: boolean;
  h1BullishReversal?: boolean;
  h2RequireStrongTrend?: boolean;
  h2WiderAtrStop?: boolean;
}): WalkForwardHorizonSummary[] {
  const {
    stockCandles,
    horizons = ['H1', 'H2', 'H3', 'H4'],
    folds,
    policy = 'PESSIMISTIC',
    regime2Series,
    enableRoomToResistance,
    enableVolumeMicrostructure,
    enableH1H2TrendFilter,
    h1BullishReversal,
    h2RequireStrongTrend,
    h2WiderAtrStop,
  } = params;
  const summaries: WalkForwardHorizonSummary[] = [];

  for (const horizon of horizons) {
    const foldResults: WalkForwardFoldResult[] = [];
    const allIsTrades: HistoricalTrade[] = [];
    const allOosTrades: HistoricalTrade[] = [];
    let totalIsExcluded = 0;
    let totalOosExcluded = 0;

    for (const fold of folds) {
      const isTrades: HistoricalTrade[] = [];
      const oosTrades: HistoricalTrade[] = [];
      let isExcluded = 0;
      let oosExcluded = 0;

      for (const stock of stockCandles) {
        // Strict zero-lookahead: never pass candles beyond fold.oosEnd to the replay engine
        const prefixCandles = stock.candles.filter((c) => c.date <= fold.oosEnd);
        if (prefixCandles.length < 60) continue;

        const replay = SwingEngine.replayStockHistory(prefixCandles, horizon, 'BULLISH', [], {
          policy,
          regime2Series,
          enableRoomToResistance,
          enableVolumeMicrostructure,
          enableH1H2TrendFilter,
          h1BullishReversal,
          h2RequireStrongTrend,
          h2WiderAtrStop,
        });
        for (const t of replay.trades) {
          if (t.entryDate >= fold.inSampleStart && t.exitDate <= fold.inSampleEnd) {
            if (tradeOverlapsCorporateAction(t, stock.corporateActionWarnings)) {
              isExcluded++;
            } else {
              isTrades.push(t);
            }
          } else if (t.entryDate >= fold.oosStart && t.exitDate <= fold.oosEnd) {
            if (tradeOverlapsCorporateAction(t, stock.corporateActionWarnings)) {
              oosExcluded++;
            } else {
              oosTrades.push(t);
            }
          }
        }
      }

      allIsTrades.push(...isTrades);
      allOosTrades.push(...oosTrades);
      totalIsExcluded += isExcluded;
      totalOosExcluded += oosExcluded;

      foldResults.push({
        fold,
        horizon,
        inSample: aggregateWalkForwardTrades(isTrades, isExcluded),
        outOfSample: aggregateWalkForwardTrades(oosTrades, oosExcluded),
      });
    }

    const combinedInSample = aggregateWalkForwardTrades(allIsTrades, totalIsExcluded);
    const combinedOos = aggregateWalkForwardTrades(allOosTrades, totalOosExcluded);
    const stabilityRatio =
      combinedInSample.expectancyR > 0
        ? Number((combinedOos.expectancyR / combinedInSample.expectancyR).toFixed(2))
        : null;

    summaries.push({
      horizon,
      folds: foldResults,
      combinedOos,
      combinedInSample,
      stabilityRatio,
    });
  }

  return summaries;
}
