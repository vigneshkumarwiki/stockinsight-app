import {
  HistoricalTrade,
  ReplayOptions,
  SwingEngine,
  SwingHorizon,
} from './swingEngine';

export type Regime2GateMap = Map<
  string,
  { allowH1: boolean; allowH2: boolean; allowH3: boolean; allowH4: boolean }
>;

export interface ProvenReplayConfig {
  options: ReplayOptions;
  filterLabel: string;
  universeBenchmark: {
    pf: string;
    exp: string;
    label: string;
  };
}

/**
 * Returns the audited 10-year NSE out-of-sample ReplayOptions and plain-English labels
 * for a given swing horizon without mutating frozen defaults.
 */
export function getProvenReplayConfig(
  horizon: SwingHorizon,
  regime2Series?: Regime2GateMap
): ProvenReplayConfig {
  const base: ReplayOptions = {
    policy: 'PESSIMISTIC',
    regime2Series: regime2Series && regime2Series.size > 0 ? regime2Series : undefined,
  };

  if (horizon === 'H4') {
    return {
      options: { ...base, enableVolumeMicrostructure: true },
      filterLabel: 'Market Climate + Volume Dry-Up',
      universeBenchmark: { pf: '1.77', exp: '+0.19R', label: 'H4: PF 1.77 • +0.19R' },
    };
  }
  if (horizon === 'H3') {
    return {
      options: { ...base, enableRoomToResistance: true },
      filterLabel: 'Market Climate + Clear Overhead Room',
      universeBenchmark: { pf: '1.28', exp: '+0.09R', label: 'H3: PF 1.28 • +0.09R' },
    };
  }
  if (horizon === 'H2') {
    return {
      options: { ...base, h2RequireStrongTrend: true, h2WiderAtrStop: true },
      filterLabel: 'Market Climate + Strong Trend + Wide Stop',
      universeBenchmark: { pf: '1.00', exp: '0.00R', label: 'H2: PF 1.00 • 0.00R' },
    };
  }
  return {
    options: { ...base, enableVolumeMicrostructure: true },
    filterLabel: 'Market Climate + Volume Dry-Up',
    universeBenchmark: { pf: '0.96', exp: '-0.01R', label: 'H1: PF 0.96 • -0.01R' },
  };
}

export interface EquityCurvePoint {
  index: number;
  entryDate: string;
  exitDate: string;
  tradeNetR: number;
  cumR: number;
  drawdownR: number;
  exitReason: string;
}

export interface EquityCurveSummary {
  points: EquityCurvePoint[];
  finalCumR: number;
  maxDrawdownR: number;
}

/**
 * Derives a deterministic cumulative R equity curve and running peak-to-trough
 * drawdown series sorted chronologically by exitDate.
 */
export function buildEquityCurveAndDrawdown(trades: HistoricalTrade[]): EquityCurveSummary {
  if (trades.length === 0) {
    return { points: [], finalCumR: 0, maxDrawdownR: 0 };
  }

  const sorted = [...trades].sort((a, b) => {
    const exitCmp = a.exitDate.localeCompare(b.exitDate);
    if (exitCmp !== 0) return exitCmp;
    return a.entryDate.localeCompare(b.entryDate);
  });

  let cumR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;

  const points: EquityCurvePoint[] = sorted.map((t, index) => {
    const tradeNetR = Number.isFinite(t.netR) ? t.netR : 0;
    cumR = Number((cumR + tradeNetR).toFixed(4));
    if (cumR > peakR) {
      peakR = cumR;
    }
    const drawdownR = Number((cumR - peakR).toFixed(4));
    if (drawdownR < maxDrawdownR) {
      maxDrawdownR = drawdownR;
    }
    return {
      index,
      entryDate: t.entryDate,
      exitDate: t.exitDate,
      tradeNetR,
      cumR,
      drawdownR,
      exitReason: t.exitReason,
    };
  });

  return {
    points,
    finalCumR: Number(cumR.toFixed(2)),
    maxDrawdownR: Number(maxDrawdownR.toFixed(2)),
  };
}

export interface OutcomeOddsSummary {
  sampleSize: number;
  targetReachedPct: number;
  stopHitPct: number;
  timeOrBreakevenPct: number;
  expectedNetR: number;
  isSmallSample: boolean;
}

/**
 * Computes mutually exclusive, collectively exhaustive outcome probabilities
 * summing cleanly to 100% via largest-remainder integer rounding.
 */
export function computeOutcomeOdds(trades: HistoricalTrade[]): OutcomeOddsSummary {
  const n = trades.length;
  if (n === 0) {
    return {
      sampleSize: 0,
      targetReachedPct: 0,
      stopHitPct: 0,
      timeOrBreakevenPct: 0,
      expectedNetR: 0,
      isSmallSample: true,
    };
  }

  let targetCount = 0;
  let stopCount = 0;
  let timeBeCount = 0;
  let totalNetR = 0;

  for (const t of trades) {
    totalNetR += Number.isFinite(t.netR) ? t.netR : 0;
    const reason = (t.exitReason || '').toUpperCase();

    if (reason.includes('HARD_STOP') || reason.includes('TIGHTENED_STOP')) {
      stopCount += 1;
    } else if (
      reason.includes('TARGET') ||
      reason.includes('T1_LOCK') ||
      reason.includes('GREEN_PIVOT') ||
      reason.includes('5_SMA') ||
      reason.includes('SMA5') ||
      reason.includes('EMA10')
    ) {
      targetCount += 1;
    } else {
      timeBeCount += 1;
    }
  }

  // Largest-remainder rounding so the three buckets always sum to 100
  const raw = [
    (targetCount / n) * 100,
    (stopCount / n) * 100,
    (timeBeCount / n) * 100,
  ];
  const floored = raw.map((v) => Math.floor(v));
  let remainder = 100 - (floored[0] + floored[1] + floored[2]);
  const order = raw
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);

  for (let i = 0; i < remainder; i++) {
    floored[order[i % 3].idx] += 1;
  }

  return {
    sampleSize: n,
    targetReachedPct: floored[0],
    stopHitPct: floored[1],
    timeOrBreakevenPct: floored[2],
    expectedNetR: Number((totalNetR / n).toFixed(2)),
    isSmallSample: n < 30,
  };
}

export interface GttBlueprintInput {
  symbol: string;
  horizon: SwingHorizon;
  horizonTitle: string;
  entryPrice: number;
  chaseLimitPrice?: number;
  stopPrice: number;
  t1Price: number;
  t2Price?: number;
  qty: number;
  totalCapitalNeeded: number;
  maxLossRupees: number;
}

/**
 * Formats a clean, broker-ready plain-text GTT execution blueprint.
 */
export function formatGttBlueprintText(input: GttBlueprintInput): string {
  const sym = input.symbol.toUpperCase().trim();
  const chasePrice =
    input.chaseLimitPrice ??
    SwingEngine.roundToNSETick(input.entryPrice * 1.015, 'FLOOR');
  const feeClearedBreakeven = SwingEngine.roundToNSETick(
    input.entryPrice * 1.003,
    'CEIL'
  );

  const lines = [
    `${sym} — ${input.horizon} ${input.horizonTitle}`,
    `Buy Zone / Limit: ₹${input.entryPrice.toFixed(2)} (Chase Limit: ₹${chasePrice.toFixed(2)})`,
    `Quantity: ${input.qty} shares | Capital Needed: ₹${Math.round(input.totalCapitalNeeded).toLocaleString('en-IN')}`,
    `Safety Stop-Loss: ₹${input.stopPrice.toFixed(2)} | Max Loss if Stopped: ₹${Math.round(input.maxLossRupees).toLocaleString('en-IN')}`,
  ];

  if (input.horizon === 'H1') {
    lines.push(
      `Profit Plan: Target ₹${input.t1Price.toFixed(2)} or intraday 5-SMA touch (7-bar time stop)`
    );
  } else {
    const t2Part = input.t2Price ? ` | T2 Runner (40%): ₹${input.t2Price.toFixed(2)}` : '';
    lines.push(
      `Profit Plan: Sell 60% at T1 (₹${input.t1Price.toFixed(2)}), move 40% runner stop to fee-cleared breakeven (₹${feeClearedBreakeven.toFixed(2)})${t2Part}`
    );
  }

  return lines.join('\n');
}
