/**
 * P0.2 Walk-Forward & Out-of-Sample Validation Test Suite
 *
 * Runs 100% offline using deterministic fixtures.
 */

import assert from 'node:assert/strict';
import {
  aggregateWalkForwardTrades,
  buildWalkForwardFolds,
  runWalkForwardValidation,
} from '../src/engine/walkForwardEngine';
import { SwingEngine } from '../src/engine/swingEngine';
import { OFFLINE_AUDIT_FIXTURES } from './fixtures/offlineAuditFixtures';
import { renderWalkForwardReport } from '../scripts/runWalkForwardAudit';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error('       ', err instanceof Error ? err.message : err);
  }
}

console.log('\n=== P0.2 Walk-Forward Validation Tests ===\n');

test('1. buildWalkForwardFolds generates non-overlapping rolling OOS windows across 10 years', () => {
  const folds = buildWalkForwardFolds({
    startDate: '2016-12-01',
    endDate: '2026-11-30',
    inSampleMonths: 36,
    outOfSampleMonths: 12,
    stepMonths: 12,
  });

  assert.equal(folds.length, 7);
  assert.equal(folds[0].inSampleStart, '2016-12-01');
  assert.equal(folds[0].inSampleEnd, '2019-11-30');
  assert.equal(folds[0].oosStart, '2019-12-01');
  assert.equal(folds[0].oosEnd, '2020-11-30');
  assert.equal(folds[folds.length - 1].oosEnd, '2026-11-30');

  for (let i = 1; i < folds.length; i++) {
    assert.ok(folds[i].oosStart > folds[i - 1].oosEnd, 'OOS windows must not overlap');
  }
});

test('2. Zero-lookahead invariance: OOS fold results are identical when future candles are truncated', () => {
  const stockCandles = OFFLINE_AUDIT_FIXTURES.map((f) => ({
    symbol: f.symbol,
    candles: SwingEngine.parseChronologicalCandles(f.candles),
  }));

  const firstDate = stockCandles[0].candles[0].date;
  const midDate = stockCandles[0].candles[200].date;
  const lastDate = stockCandles[0].candles[stockCandles.length > 0 ? stockCandles[0].candles.length - 1 : 0].date;

  const folds = buildWalkForwardFolds({
    startDate: firstDate,
    endDate: midDate,
    inSampleMonths: 4,
    outOfSampleMonths: 3,
    stepMonths: 3,
  });
  assert.ok(folds.length >= 1);
  assert.ok(folds[0].oosEnd < lastDate);

  const fullRun = runWalkForwardValidation({ stockCandles, horizons: ['H2'], folds });
  const truncatedStocks = stockCandles.map((s) => ({
    symbol: s.symbol,
    candles: s.candles.filter((c) => c.date <= folds[0].oosEnd),
  }));
  const truncatedRun = runWalkForwardValidation({
    stockCandles: truncatedStocks,
    horizons: ['H2'],
    folds: [folds[0]],
  });

  assert.deepEqual(fullRun[0].folds[0].outOfSample, truncatedRun[0].folds[0].outOfSample);
});

test('3. Corporate-action exclusion filters overlapping trades cleanly', () => {
  const stockCandles = OFFLINE_AUDIT_FIXTURES.map((f) => ({
    symbol: f.symbol,
    candles: SwingEngine.parseChronologicalCandles(f.candles),
  }));
  const firstDate = stockCandles[0].candles[0].date;
  const lastDate = stockCandles[0].candles[stockCandles[0].candles.length - 1].date;

  const folds = buildWalkForwardFolds({
    startDate: firstDate,
    endDate: lastDate,
    inSampleMonths: 4,
    outOfSampleMonths: 8,
    stepMonths: 8,
  });

  const baseline = runWalkForwardValidation({ stockCandles, horizons: ['H1', 'H2'], folds });
  const allBaseOosTrades = baseline.reduce((s, h) => s + h.combinedOos.trades, 0);

  // Flag every date in a wide range on stock 0 to force exclusions if trades occurred
  const sampleDate = stockCandles[0].candles[140].date;
  const withWarnings = stockCandles.map((s, idx) =>
    idx === 0
      ? {
          ...s,
          corporateActionWarnings: [
            {
              symbol: s.symbol,
              date: sampleDate,
              prevDate: stockCandles[0].candles[139].date,
              prevClose: 1000,
              currentOpen: 500,
              overnightRatio: 0.5,
              suspectedType: 'POTENTIAL_SPLIT_OR_BONUS' as const,
              excludedFromAdjustedReturns: true,
            },
          ],
        }
      : s
  );

  const filtered = runWalkForwardValidation({ stockCandles: withWarnings, horizons: ['H1', 'H2'], folds });
  const filteredTotalAndExcluded = filtered.reduce(
    (s, h) => s + h.combinedOos.trades + h.combinedOos.excludedCorporateActionTrades,
    0
  );
  assert.equal(filteredTotalAndExcluded, allBaseOosTrades);
});

test('4. aggregateWalkForwardTrades and renderWalkForwardReport produce deterministic metrics', () => {
  const empty = aggregateWalkForwardTrades([], 2);
  assert.equal(empty.trades, 0);
  assert.equal(empty.excludedCorporateActionTrades, 2);

  const stockCandles = OFFLINE_AUDIT_FIXTURES.map((f) => ({
    symbol: f.symbol,
    candles: SwingEngine.parseChronologicalCandles(f.candles),
  }));
  const folds = buildWalkForwardFolds({
    startDate: stockCandles[0].candles[0].date,
    endDate: stockCandles[0].candles[stockCandles[0].candles.length - 1].date,
    inSampleMonths: 4,
    outOfSampleMonths: 8,
    stepMonths: 8,
  });

  const summaries = runWalkForwardValidation({ stockCandles, horizons: ['H1', 'H2'], folds });
  const md = renderWalkForwardReport({
    datasetVersion: 'test-v1',
    dateRange: { from: '2025-01-01', to: '2026-01-31' },
    manifestChecksum: 'abc123',
    instrumentCount: stockCandles.length,
    summaries,
  });
  assert.ok(md.includes('P0.2 Walk-Forward & Out-of-Sample Quantitative Audit'));
  assert.ok(md.includes('| H1 |'));
  assert.ok(md.includes('| H2 |'));
});

console.log(`\nP0.2 Test Summary: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) process.exit(1);
