/**
 * P1 Trade Execution & Tracking Workflow Test Suite
 */

import assert from 'node:assert/strict';
import {
  cancelPlannedTrade,
  computeUnrealizedMetrics,
  createPlannedTrade,
  recordEntryFill,
  recordExitFill,
  summarizeTradeJournal,
  TradeJournalStore,
  updateActiveStop,
} from '../src/engine/tradeJournalEngine';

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

console.log('\n=== P1 Trade Execution & Tracking Workflow Tests ===\n');

test('1. Full lifecycle: PLANNED -> ACTIVE -> T1_BOOKED (BE ratchet) -> CLOSED with Upstox fees', () => {
  const planned = createPlannedTrade({
    symbol: 'RELIANCE',
    horizon: 'H2',
    entryMode: 'PULLBACK',
    plannedEntryPrice: 1200,
    initialStopPrice: 1150,
    t1TargetPrice: 1275,
    plannedQty: 20,
  });
  assert.equal(planned.status, 'PLANNED');
  assert.equal(planned.lot1Qty, 10);
  assert.equal(planned.runnerQty, 10);

  const active = recordEntryFill(planned, { price: 1202, qty: 20 });
  assert.equal(active.status, 'ACTIVE');
  assert.equal(active.avgEntryPrice, 1202);
  assert.equal(active.remainingQty, 20);
  assert.ok(active.totalFeesPaid > 0);

  const t1Booked = recordExitFill(active, { price: 1275, qty: 10, reason: 'T1_PARTIAL' });
  assert.equal(t1Booked.status, 'T1_BOOKED');
  assert.equal(t1Booked.remainingQty, 10);
  assert.ok(t1Booked.activeStopPrice >= t1Booked.avgEntryPrice, 'Stop must ratchet to >= breakeven');

  const closed = recordExitFill(t1Booked, { price: 1320, qty: 10, reason: 'TRAIL_EXIT' });
  assert.equal(closed.status, 'CLOSED');
  assert.equal(closed.remainingQty, 0);
  assert.ok(closed.realizedGrossInr > 0);
  assert.ok(closed.realizedNetInr < closed.realizedGrossInr);
  assert.ok(closed.realizedNetR > 0);
});

test('2. Guards invalid state transitions and overselling remainingQty', () => {
  const planned = createPlannedTrade({
    symbol: 'INFY',
    horizon: 'H1',
    entryMode: 'BREAKOUT',
    plannedEntryPrice: 1500,
    initialStopPrice: 1450,
    t1TargetPrice: 1575,
    plannedQty: 10,
  });

  assert.throws(() => recordExitFill(planned, { price: 1550, qty: 5, reason: 'MANUAL_EXIT' }), /PLANNED/);

  const active = recordEntryFill(planned, { price: 1500, qty: 10 });
  assert.throws(() => recordExitFill(active, { price: 1550, qty: 11, reason: 'MANUAL_EXIT' }), /exceeds remaining/);

  const trailed = updateActiveStop(active, 1480);
  assert.equal(trailed.activeStopPrice, 1480);

  const cancelled = cancelPlannedTrade(planned);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.throws(() => recordEntryFill(cancelled, { price: 1500, qty: 10 }), /CANCELLED/);
});

test('3. Unrealized metrics, journal summary, and memory store persistence', () => {
  const t1 = recordEntryFill(
    createPlannedTrade({
      symbol: 'TCS',
      horizon: 'H3',
      entryMode: 'BREAKOUT',
      plannedEntryPrice: 4000,
      initialStopPrice: 3800,
      t1TargetPrice: 4300,
      plannedQty: 10,
    }),
    { price: 4000, qty: 10 }
  );

  const unreal = computeUnrealizedMetrics(t1, 4100);
  assert.equal(unreal.unrealizedInr, 1000);
  assert.equal(unreal.unrealizedR, 0.5);

  const closedLoss = recordExitFill(
    recordEntryFill(
      createPlannedTrade({
        symbol: 'SBIN',
        horizon: 'H1',
        entryMode: 'PULLBACK',
        plannedEntryPrice: 800,
        initialStopPrice: 770,
        t1TargetPrice: 845,
        plannedQty: 10,
      }),
      { price: 800, qty: 10 }
    ),
    { price: 770, qty: 10, reason: 'STOP_EXIT' }
  );

  TradeJournalStore.save([t1, closedLoss]);
  const loaded = TradeJournalStore.load();
  assert.equal(loaded.length, 2);

  const stats = summarizeTradeJournal(loaded);
  assert.equal(stats.activeCount, 1);
  assert.equal(stats.closedCount, 1);
  assert.equal(stats.winRatePct, 0);
  assert.ok(stats.totalRealizedNetInr < 0);
  assert.ok(stats.totalFeesPaid > 0);
});

console.log(`\nP1 Test Summary: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) process.exit(1);
