/**
 * P2 Regime 2.0 + Market Breadth Test Suite
 */

import assert from 'node:assert/strict';
import { buildRegime2Series } from '../src/engine/regimeEngine';
import { SwingEngine } from '../src/engine/swingEngine';
import { OFFLINE_AUDIT_FIXTURES } from './fixtures/offlineAuditFixtures';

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

console.log('\n=== P2 Regime 2.0 + Breadth Tests ===\n');

test('1. Breadth denominator strictly excludes stocks with < 200 bars as of date t', () => {
  const nifty = SwingEngine.parseChronologicalCandles(OFFLINE_AUDIT_FIXTURES[0].candles);
  const fullUniverse = OFFLINE_AUDIT_FIXTURES.map((f) => ({
    symbol: f.symbol,
    candles: SwingEngine.parseChronologicalCandles(f.candles),
  }));
  // Add a short 100-bar IPO stock at the end
  const shortIpo = {
    symbol: 'NEW_IPO',
    candles: nifty.slice(-100),
  };

  const series = buildRegime2Series({
    niftyCandles: nifty,
    universeCandles: [...fullUniverse, shortIpo],
  });

  // At bar 150, no stock has >= 200 bars -> breadthDenominator must be 0
  const earlySnap = series.get(nifty[150].date);
  assert.equal(earlySnap?.breadthDenominator, 0);

  // At bar 250, the 5 full stocks have >= 200 bars, shortIpo (< 200 bars total) is excluded -> denominator = 5
  const lateSnap = series.get(nifty[250].date);
  assert.equal(lateSnap?.breadthDenominator, 5);
});

test('2. VIX crisis (>= 25) forces RISK_OFF and blocks all H1-H4 entries', () => {
  const nifty = SwingEngine.parseChronologicalCandles(OFFLINE_AUDIT_FIXTURES[0].candles);
  const vixCrisis = nifty.map((c) => ({ ...c, close: 28.5 }));

  const series = buildRegime2Series({
    niftyCandles: nifty,
    vixCandles: vixCrisis,
    universeCandles: [],
  });

  const lastSnap = series.get(nifty[nifty.length - 1].date);
  assert.equal(lastSnap?.state, 'RISK_OFF');
  assert.equal(lastSnap?.allowH1, false);
  assert.equal(lastSnap?.allowH2, false);
  assert.equal(lastSnap?.allowH3, false);
  assert.equal(lastSnap?.allowH4, false);
  assert.equal(lastSnap?.riskMultiplier, 0);
});

test('3. Zero-lookahead prefix invariance: Regime2 snapshot on date t is identical when future candles are removed', () => {
  const nifty = SwingEngine.parseChronologicalCandles(OFFLINE_AUDIT_FIXTURES[0].candles);
  const universe = OFFLINE_AUDIT_FIXTURES.map((f) => ({
    symbol: f.symbol,
    candles: SwingEngine.parseChronologicalCandles(f.candles),
  }));

  const cutoff = 220;
  const cutoffDate = nifty[cutoff].date;

  const fullSeries = buildRegime2Series({ niftyCandles: nifty, universeCandles: universe });
  const prefixSeries = buildRegime2Series({
    niftyCandles: nifty.slice(0, cutoff + 1),
    universeCandles: universe.map((u) => ({ symbol: u.symbol, candles: u.candles.slice(0, cutoff + 1) })),
  });

  assert.deepEqual(fullSeries.get(cutoffDate), prefixSeries.get(cutoffDate));
});

console.log(`\nP2 Test Summary: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) process.exit(1);
