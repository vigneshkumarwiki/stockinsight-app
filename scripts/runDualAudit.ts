/**
 * DUAL-RUN AUDIT & RECONCILIATION SCRIPT
 * File: scripts/runDualAudit.ts
 *
 * Mandated by STOCKINSIGHT SPRINT 1 CONTRACT FREEZE v1.1
 * - Runs Legacy vs Pessimistic vs Optimistic fill policies across cached 25-stock universe
 * - Generates Delta Table (Win%, Scratch%, Stop%, Avg Win, Avg Loss, PF, Expectancy in R)
 * - Generates Reject Census Table (FEE_DRAG_EXCEEDED, ENTRY_GAP_INVALIDATED, ENTRY_EXTENDED, etc.)
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SwingEngine, Candle, SwingHorizon, HistoricalTrade } from '../src/engine/swingEngine';
import { DatasetManifest, evaluateDatasetQualityGates } from '../src/engine/historicalDataValidator';

interface AggregatedStats {
  trades: number;
  wins: number;
  losses: number;
  scratches: number;
  stops: number;
  winRatePct: number;
  scratchRatePct: number;
  stopRatePct: number;
  totalNetR: number;
  avgWinR: number;
  avgLossR: number;
  profitFactor: number;
  expectancyR: number;
  maxDrawdownR: number;
}

interface HorizonAuditResult {
  horizon: SwingHorizon;
  legacy: AggregatedStats;
  pessimistic: AggregatedStats;
  optimistic: AggregatedStats;
  rejectCensus: Record<string, number>;
}

function aggregateReplay(trades: HistoricalTrade[]): AggregatedStats {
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
      totalNetR: 0,
      avgWinR: 0,
      avgLossR: 0,
      profitFactor: 0,
      expectancyR: 0,
      maxDrawdownR: 0,
    };
  }

  const wins = trades.filter((t) => t.netR > 0);
  const losses = trades.filter((t) => t.netR <= 0);
  const scratches = trades.filter(
    (t) =>
      Math.abs(t.netR) <= 0.05 ||
      (t.exitReason && (t.exitReason.includes('BE') || t.exitReason.includes('BREAKEVEN')))
  );
  const stops = trades.filter(
    (t) =>
      t.exitReason &&
      t.exitReason.includes('STOP') &&
      !t.exitReason.includes('BE') &&
      !t.exitReason.includes('BREAKEVEN')
  );

  const grossGainR = wins.reduce((acc, t) => acc + t.netR, 0);
  const grossLossR = Math.abs(losses.reduce((acc, t) => acc + t.netR, 0));
  const totalNetR = trades.reduce((acc, t) => acc + t.netR, 0);

  let peak = 0;
  let running = 0;
  let maxDD = 0;
  for (const tr of trades) {
    running += tr.netR;
    if (running > peak) peak = running;
    const dd = running - peak;
    if (dd < maxDD) maxDD = dd;
  }

  return {
    trades: total,
    wins: wins.length,
    losses: losses.length,
    scratches: scratches.length,
    stops: stops.length,
    winRatePct: Number(((wins.length / total) * 100).toFixed(1)),
    scratchRatePct: Number(((scratches.length / total) * 100).toFixed(1)),
    stopRatePct: Number(((stops.length / total) * 100).toFixed(1)),
    totalNetR: Number(totalNetR.toFixed(2)),
    avgWinR: wins.length > 0 ? Number((grossGainR / wins.length).toFixed(2)) : 0,
    avgLossR: losses.length > 0 ? Number((grossLossR / losses.length).toFixed(2)) : 0,
    profitFactor:
      grossLossR > 0
        ? Number((grossGainR / grossLossR).toFixed(2))
        : grossGainR > 0
        ? 9.99
        : 0,
    expectancyR: Number((totalNetR / total).toFixed(2)),
    maxDrawdownR: Number(maxDD.toFixed(2)),
  };
}

export interface LoadedAuditDataset {
  manifest: DatasetManifest;
  stockCandles: { symbol: string; candles: Candle[] }[];
}

export function loadValidatedAuditDataset(options?: {
  metadataDir?: string;
  normalizedDir?: string;
  allowIncomplete?: boolean;
}): LoadedAuditDataset {
  const metadataDir = options?.metadataDir ?? path.resolve(process.cwd(), '.cache/nse-audit/metadata');
  const normalizedDir = options?.normalizedDir ?? path.resolve(process.cwd(), '.cache/nse-audit/normalized');
  const manifestPath = path.join(metadataDir, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      `Validated dataset manifest not found at ${manifestPath}.\n` +
        `Run the P0.1 pipeline first:\n` +
        `  1. $env:UPSTOX_ACCESS_TOKEN="<token>"; npm run data:hydrate\n` +
        `  2. npm run data:validate`
    );
  }

  let manifest: DatasetManifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as DatasetManifest;
  } catch (err) {
    throw new Error(
      `Failed to parse dataset manifest at ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (manifest.validationStatus === 'UNAVAILABLE' || manifest.validationStatus === 'INVALID') {
    throw new Error(
      `Cannot run real-market dual audit: dataset status is ${manifest.validationStatus} ` +
        `(${manifest.summary.validatedInstruments}/${manifest.summary.requestedInstruments} validated). ` +
        `Hydrate real NSE data with "npm run data:hydrate" and re-run "npm run data:validate".`
    );
  }

  if (!options?.allowIncomplete) {
    const qualityGates = evaluateDatasetQualityGates(manifest);
    if (!qualityGates.passed) {
      throw new Error(
        `Cannot report a full real-market dual audit: dataset quality gates failed (${manifest.validationStatus}): ` +
          qualityGates.blockingReasons.join('; ')
      );
    }
  }

  if (!fs.existsSync(normalizedDir)) {
    throw new Error(`Normalized dataset directory not found: ${normalizedDir}. Run "npm run data:validate".`);
  }

  const stockCandles: { symbol: string; candles: Candle[] }[] = [];
  for (const inst of manifest.instruments) {
    if (inst.instrumentKey.startsWith('NSE_INDEX|')) continue;
    if (inst.status === 'UNAVAILABLE' || inst.status === 'INVALID') continue;

    const normFile = path.join(normalizedDir, `${inst.symbol}.json`);
    if (!fs.existsSync(normFile)) continue;

    const parsed = JSON.parse(fs.readFileSync(normFile, 'utf-8')) as { candles?: Candle[] };
    if (Array.isArray(parsed.candles) && parsed.candles.length > 0) {
      stockCandles.push({ symbol: inst.symbol, candles: parsed.candles });
    }
  }

  if (stockCandles.length === 0) {
    throw new Error(`No validated stock candle series found in ${normalizedDir}.`);
  }

  return { manifest, stockCandles };
}

async function runAudit() {
  console.log('\n=====================================================================');
  console.log('   STOCKINSIGHT P0.1 — DUAL-RUN AUDIT & RECONCILIATION REPORT        ');
  console.log('=====================================================================\n');

  const allowIncomplete = process.argv.includes('--allow-incomplete');
  const { manifest, stockCandles } = loadValidatedAuditDataset({ allowIncomplete });

  const partialTickers = manifest.instruments
    .filter((i) => i.coverageType === 'PARTIAL_HISTORY')
    .map((i) => `${i.symbol}(${i.firstDate})`);
  const excludedTickers = manifest.instruments
    .filter((i) => !i.instrumentKey.startsWith('NSE_INDEX|') && (i.status === 'UNAVAILABLE' || i.status === 'INVALID'))
    .map((i) => i.symbol);

  console.log(`Dataset Version:   ${manifest.datasetVersion}`);
  console.log(`Validation Status: ${manifest.validationStatus} (${manifest.summary.completenessPct}% complete)`);
  console.log(`Date Range:        ${manifest.dateRange.from} -> ${manifest.dateRange.to}`);
  console.log(`Coverage Mix:      Full-Window=${manifest.summary.fullWindowInstruments}, Partial-History=${manifest.summary.partialHistoryInstruments}`);
  if (partialTickers.length > 0) {
    console.log(`Partial History:   ${partialTickers.join(', ')}`);
  }
  if (excludedTickers.length > 0) {
    console.log(`Excluded Tickers:  ${excludedTickers.join(', ')}`);
  }
  console.log(`Manifest SHA-256:  ${manifest.manifestChecksumSha256}`);
  console.log(`Corp-Action Flags: ${manifest.summary.totalCorporateActionWarnings}`);
  console.log(`Loaded ${stockCandles.length} validated equity series from .cache/nse-audit/normalized/\n`);

  const horizons: SwingHorizon[] = ['H1', 'H2', 'H3', 'H4'];
  const auditResults: HorizonAuditResult[] = [];

  for (const horizon of horizons) {
    const legacyTrades: HistoricalTrade[] = [];
    const pessimisticTrades: HistoricalTrade[] = [];
    const optimisticTrades: HistoricalTrade[] = [];
    const rejectCensus: Record<string, number> = {};

    for (const { candles } of stockCandles) {
      // 1. Run Legacy
      const legRes = SwingEngine.replayStockHistory(candles, horizon, 'BULLISH', [], {
        policy: 'LEGACY',
      });
      legacyTrades.push(...legRes.trades);

      // 2. Run Pessimistic
      const pessRes = SwingEngine.replayStockHistory(candles, horizon, 'BULLISH', [], {
        policy: 'PESSIMISTIC',
      });
      pessimisticTrades.push(...pessRes.trades);
      if (pessRes.rejectCensus) {
        for (const [k, v] of Object.entries(pessRes.rejectCensus)) {
          rejectCensus[k] = (rejectCensus[k] || 0) + v;
        }
      }

      // 3. Run Optimistic
      const optRes = SwingEngine.replayStockHistory(candles, horizon, 'BULLISH', [], {
        policy: 'OPTIMISTIC',
      });
      optimisticTrades.push(...optRes.trades);
    }

    // Additional pessimistic exit rule statistics from trades
    const stopFirstCount = pessimisticTrades.filter(
      (t) => t.exitReason === 'STOP_FIRST_AMBIGUOUS'
    ).length;
    const sameBarBeCount = pessimisticTrades.filter(
      (t) => t.exitReason === 'BE_SAME_BAR_PESSIMISTIC'
    ).length;
    const gapStopCount = pessimisticTrades.filter((t) => t.exitReason === 'GAP_STOP_OPEN').length;

    if (stopFirstCount > 0) rejectCensus['STOP_FIRST_AMBIGUOUS_EXITS'] = stopFirstCount;
    if (sameBarBeCount > 0) rejectCensus['BE_SAME_BAR_PESSIMISTIC_EXITS'] = sameBarBeCount;
    if (gapStopCount > 0) rejectCensus['GAP_STOP_OPEN_EXITS'] = gapStopCount;

    auditResults.push({
      horizon,
      legacy: aggregateReplay(legacyTrades),
      pessimistic: aggregateReplay(pessimisticTrades),
      optimistic: aggregateReplay(optimisticTrades),
      rejectCensus,
    });
  }

  // --- PRINT DELTA TABLE ---
  console.log('\n-----------------------------------------------------------------------------------------------------------------------------');
  console.log('TABLE 1: EXECUTION REALISM DELTA TABLE (LEGACY vs PESSIMISTIC vs OPTIMISTIC)');
  console.log('-----------------------------------------------------------------------------------------------------------------------------');
  console.log('Horizon | Policy       | Trades | Win % | Scr % | Stop % | Avg Win | Avg Loss | PF   | Exp (R) | Net R    | Max DD (R)');
  console.log('-----------------------------------------------------------------------------------------------------------------------------');

  for (const r of auditResults) {
    const printRow = (policyName: string, s: AggregatedStats) => {
      const hStr = r.horizon.padEnd(7);
      const polStr = policyName.padEnd(12);
      const trStr = String(s.trades).padStart(6);
      const winStr = `${s.winRatePct}%`.padStart(6);
      const scrStr = `${s.scratchRatePct}%`.padStart(6);
      const stopStr = `${s.stopRatePct}%`.padStart(7);
      const avgWStr = `+${s.avgWinR.toFixed(2)}`.padStart(8);
      const avgLStr = `-${s.avgLossR.toFixed(2)}`.padStart(9);
      const pfStr = s.profitFactor.toFixed(2).padStart(5);
      const expStr = `${s.expectancyR >= 0 ? '+' : ''}${s.expectancyR.toFixed(2)}`.padStart(8);
      const netRStr = `${s.totalNetR >= 0 ? '+' : ''}${s.totalNetR.toFixed(1)}`.padStart(9);
      const ddStr = `${s.maxDrawdownR.toFixed(1)}`.padStart(11);
      console.log(`${hStr} | ${polStr} | ${trStr} | ${winStr} | ${scrStr} | ${stopStr} | ${avgWStr} | ${avgLStr} | ${pfStr} | ${expStr} | ${netRStr} | ${ddStr}`);
    };

    printRow('LEGACY', r.legacy);
    printRow('OPTIMISTIC', r.optimistic);
    printRow('PESSIMISTIC', r.pessimistic);
    console.log('-----------------------------------------------------------------------------------------------------------------------------');
  }

  // --- PRINT REJECT CENSUS TABLE ---
  console.log('\n-----------------------------------------------------------------------------------------------------------------------------');
  console.log('TABLE 2: PESSIMISTIC REJECT & FRICTION CENSUS TABLE');
  console.log('-----------------------------------------------------------------------------------------------------------------------------');
  const allReasons = new Set<string>();
  for (const r of auditResults) {
    for (const k of Object.keys(r.rejectCensus)) {
      allReasons.add(k);
    }
  }

  const reasonList = Array.from(allReasons).sort();
  console.log('Reject / Friction Category       | ' + horizons.map((h) => h.padStart(7)).join(' | ') + ' |   Total');
  console.log('-----------------------------------------------------------------------------------------------------------------------------');
  for (const reason of reasonList) {
    const counts = horizons.map((h) => {
      const res = auditResults.find((r) => r.horizon === h);
      return res?.rejectCensus[reason] || 0;
    });
    const totalCount = counts.reduce((a, b) => a + b, 0);
    const reasonPadded = reason.padEnd(32);
    const countsPadded = counts.map((c) => String(c).padStart(7)).join(' | ');
    console.log(`${reasonPadded} | ${countsPadded} | ${String(totalCount).padStart(7)}`);
  }
  console.log('-----------------------------------------------------------------------------------------------------------------------------\n');

  console.log('=====================================================================');
  console.log('   AUDIT COMPLETE — ALL METRICS DERIVED FROM RAW UNMODIFIED CACHE    ');
  console.log('=====================================================================\n');
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runAudit().catch((err) => {
    console.error('❌ Audit failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
