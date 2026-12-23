import assert from 'node:assert/strict';
import { HistoricalTrade } from '../src/engine/swingEngine';
import {
  buildEquityCurveAndDrawdown,
  computeOutcomeOdds,
  formatGttBlueprintText,
  getProvenReplayConfig,
} from '../src/engine/swingReplayAnalytics';

function makeTrade(overrides: Partial<HistoricalTrade>): HistoricalTrade {
  return {
    entryDate: '2024-01-02',
    entryPrice: 1000,
    exitDate: '2024-01-10',
    exitPrice: 1050,
    exitReason: 'T1_LOCK+T2_RUNNER_TARGET',
    netR: 1.2,
    holdingBars: 6,
    ...overrides,
  };
}

let passed = 0;
function runTest(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  PASS  ${passed}. ${name}`);
}

console.log('\n=== Swing Replay Analytics & GTT Blueprint Tests ===\n');

runTest('Equity curve handles 0-trade edge case cleanly', () => {
  const res = buildEquityCurveAndDrawdown([]);
  assert.equal(res.points.length, 0);
  assert.equal(res.finalCumR, 0);
  assert.equal(res.maxDrawdownR, 0);
});

runTest('Equity curve handles all-loss sequence and computes exact running max drawdown', () => {
  const trades = [
    makeTrade({ entryDate: '2024-02-01', exitDate: '2024-02-05', exitReason: 'HARD_STOP', netR: -1.0 }),
    makeTrade({ entryDate: '2024-01-01', exitDate: '2024-01-05', exitReason: 'HARD_STOP', netR: -1.0 }),
    makeTrade({ entryDate: '2024-03-01', exitDate: '2024-03-05', exitReason: 'HARD_STOP', netR: -0.5 }),
  ];
  const res = buildEquityCurveAndDrawdown(trades);
  assert.equal(res.points.length, 3);
  assert.equal(res.points[0].exitDate, '2024-01-05');
  assert.equal(res.points[1].cumR, -2.0);
  assert.equal(res.points[2].cumR, -2.5);
  assert.equal(res.finalCumR, -2.5);
  assert.equal(res.maxDrawdownR, -2.5);
});

runTest('Equity curve tracks peak-to-trough drawdown across wins and losses', () => {
  const trades = [
    makeTrade({ exitDate: '2024-01-10', netR: 2.0 }),
    makeTrade({ exitDate: '2024-02-10', exitReason: 'HARD_STOP', netR: -1.0 }),
    makeTrade({ exitDate: '2024-03-10', exitReason: 'HARD_STOP', netR: -0.5 }),
    makeTrade({ exitDate: '2024-04-10', netR: 1.0 }),
  ];
  const res = buildEquityCurveAndDrawdown(trades);
  assert.equal(res.finalCumR, 1.5);
  assert.equal(res.maxDrawdownR, -1.5);
});

runTest('Outcome odds are mutually exclusive and sum strictly to 100%', () => {
  const trades = [
    makeTrade({ exitReason: 'T1_LOCK+BREAKEVEN_RATCHET_STOP', netR: 0.4 }),
    makeTrade({ exitReason: 'TARGET', netR: 1.0 }),
    makeTrade({ exitReason: 'HARD_STOP', netR: -1.0 }),
    makeTrade({ exitReason: 'TIGHTENED_STOP', netR: -0.6 }),
    makeTrade({ exitReason: 'DAY_25_TIME_STOP', netR: 0.1 }),
    makeTrade({ exitReason: 'BREAKEVEN_RATCHET', netR: 0.0 }),
    makeTrade({ exitReason: 'CHANDELIER_TRAIL', netR: 0.5 }),
  ];
  const odds = computeOutcomeOdds(trades);
  assert.equal(odds.sampleSize, 7);
  assert.equal(odds.targetReachedPct + odds.stopHitPct + odds.timeOrBreakevenPct, 100);
  assert.equal(odds.isSmallSample, true);
  assert.equal(odds.expectedNetR, 0.06);
});

runTest('Outcome odds handles 0-trade edge case and marks small sample', () => {
  const odds = computeOutcomeOdds([]);
  assert.equal(odds.sampleSize, 0);
  assert.equal(odds.targetReachedPct, 0);
  assert.equal(odds.stopHitPct, 0);
  assert.equal(odds.timeOrBreakevenPct, 0);
  assert.equal(odds.isSmallSample, true);
});

runTest('GTT blueprint formatter outputs broker-ready H4 and H1 text', () => {
  const h4Text = formatGttBlueprintText({
    symbol: 'reliance',
    horizon: 'H4',
    horizonTitle: 'Market Leader',
    entryPrice: 2800,
    stopPrice: 2660,
    t1Price: 2940,
    t2Price: 3150,
    qty: 35,
    totalCapitalNeeded: 98000,
    maxLossRupees: 4900,
  });
  assert.match(h4Text, /RELIANCE — H4 Market Leader/);
  assert.match(h4Text, /₹2800\.00/);
  assert.match(h4Text, /35 shares/);
  assert.match(h4Text, /Sell 60% at T1 \(₹2940\.00\)/);
  assert.match(h4Text, /fee-cleared breakeven/);

  const h1Text = formatGttBlueprintText({
    symbol: 'TCS',
    horizon: 'H1',
    horizonTitle: 'Quick Snapback',
    entryPrice: 3900,
    stopPrice: 3800,
    t1Price: 4020,
    qty: 50,
    totalCapitalNeeded: 195000,
    maxLossRupees: 5000,
  });
  assert.match(h1Text, /TCS — H1 Quick Snapback/);
  assert.match(h1Text, /Target ₹4020\.00/);
});

runTest('Proven replay config uses plain-English labels', () => {
  assert.equal(getProvenReplayConfig('H4').filterLabel, 'Market Climate + Volume Dry-Up');
  assert.equal(getProvenReplayConfig('H3').filterLabel, 'Market Climate + Clear Overhead Room');
  assert.equal(getProvenReplayConfig('H2').filterLabel, 'Market Climate + Strong Trend + Wide Stop');
  assert.equal(getProvenReplayConfig('H1').filterLabel, 'Market Climate + Volume Dry-Up');
});

console.log(`\nSwing Replay Analytics Test Summary: ${passed} passed, 0 failed.\n`);
