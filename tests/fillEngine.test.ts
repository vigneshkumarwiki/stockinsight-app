/**
 * FILL ENGINE PESSIMISTIC STATE MACHINE TESTS
 * File: tests/fillEngine.test.ts
 *
 * Mandated by STOCKINSIGHT SPRINT 1 CONTRACT FREEZE v1.1
 */

import {
  FillEngine,
  PositionState,
  PendingEntry,
  PriorBarLevels,
  Candle,
} from '../src/engine/fillEngine';
import { UPSTOX_DELIVERY_FEE_SCHEDULE } from '../src/engine/feeEngine';

let passed = 0;
let failed = 0;

function assert(condition: boolean, desc: string, detail?: string) {
  if (condition) {
    passed++;
    console.log(`  ✅ [PASS] ${desc}`);
  } else {
    failed++;
    console.error(`  ❌ [FAIL] ${desc}${detail ? ` -> ${detail}` : ''}`);
  }
}

console.log('\n===========================================================');
console.log('       FILL ENGINE TEST SUITE (CANONICAL v1.1)           ');
console.log('===========================================================\n');

const sched = UPSTOX_DELIVERY_FEE_SCHEDULE;

function createPrior(sma5 = 510, atr = 10): PriorBarLevels {
  return {
    sma5Prior: sma5,
    sma50Prior: 480,
    wma10PriorW: 470,
    sma30PriorW: 460,
    atr14Prior: atr,
  };
}

// -------------------------------------------------------------
// 1. PENDING ENTRY MODES & GAPPING RULES
// -------------------------------------------------------------
console.log('--- 1. PENDING ENTRY MODES & GAPPING ---');

// 1.1 Market Open: Gap below planned stop -> ENTRY_GAP_INVALIDATED
const pendingMarket: PendingEntry = {
  mode: 'MARKET_OPEN',
  signalDate: '2026-01-01',
  provisionalStop: 485,
  maxChasePct: 0.015,
  expiresAfterBars: 1,
};

let state: PositionState = FillEngine.createPendingState(pendingMarket);
const gapDownBar: Candle = { date: '2026-01-02', open: 480, high: 484, low: 475, close: 478, volume: 10000 };
let res = FillEngine.resolveBar(state, gapDownBar, 0, createPrior(), 'PESSIMISTIC', sched, 500, 15, 666);

assert(res.state.status === 'CLOSED', '1.1 Gap down below stop closes position');
assert(res.state.terminalReason === 'ENTRY_GAP_INVALIDATED', '1.1 Rule is ENTRY_GAP_INVALIDATED');
assert(res.events.length === 0, '1.1 Zero fills generated on invalidated gap entry');

// 1.2 Market Open: Gap up beyond chase limit -> ENTRY_EXTENDED
state = FillEngine.createPendingState(pendingMarket);
const gapUpBar: Candle = { date: '2026-01-02', open: 512, high: 515, low: 510, close: 514, volume: 10000 };
res = FillEngine.resolveBar(state, gapUpBar, 0, createPrior(), 'PESSIMISTIC', sched, 500, 15, 666);
assert(res.state.status === 'CLOSED' && res.state.terminalReason === 'ENTRY_EXTENDED', '1.2 Gap up beyond chase limit is ENTRY_EXTENDED');

// 1.3 Pullback Limit: Price improvement at open (high stays below T1 so it remains ACTIVE)
const pendingPullback: PendingEntry = {
  mode: 'PULLBACK_LIMIT',
  signalDate: '2026-01-01',
  provisionalStop: 485,
  limitPrice: 495,
  maxChasePct: 0.02,
  expiresAfterBars: 3,
};
state = FillEngine.createPendingState(pendingPullback);
const pullbackOpenBar: Candle = { date: '2026-01-02', open: 492, high: 494, low: 490, close: 493, volume: 10000 };
res = FillEngine.resolveBar(state, pullbackOpenBar, 0, createPrior(), 'PESSIMISTIC', sched, 500, 15, 666);
assert(res.state.status === 'ACTIVE', '1.3 Pullback fills at open when open <= limit');
assert(res.events[0].ruleId === 'ENTRY_LIMIT_FILL', '1.3 Event is ENTRY_LIMIT_FILL');
assert(res.events[0].price === 492, '1.3 Fill price captures open price improvement (492 vs limit 495)');
assert(res.events[0].slippageBps === 0, '1.3 Limit fill carries 0 slippage');

// 1.4 Breakout Stop Trigger
const pendingBreakout: PendingEntry = {
  mode: 'BREAKOUT_STOP',
  signalDate: '2026-01-01',
  provisionalStop: 485,
  triggerPrice: 505,
  maxChasePct: 0.02,
  expiresAfterBars: 3,
};
state = FillEngine.createPendingState(pendingBreakout);
const breakoutBar: Candle = { date: '2026-01-02', open: 502, high: 508, low: 501, close: 507, volume: 10000 };
res = FillEngine.resolveBar(state, breakoutBar, 0, createPrior(), 'PESSIMISTIC', sched, 500, 15, 666);
assert(res.state.status === 'ACTIVE', '1.4 Breakout triggers when high >= triggerPrice');
assert(res.events[0].ruleId === 'ENTRY_STOP_TRIGGER_FILL', '1.4 Event is ENTRY_STOP_TRIGGER_FILL');
assert(res.events[0].price >= 505, '1.4 Fill price >= trigger price');

// -------------------------------------------------------------
// 2. INTRABAR PESSIMISTIC: BOTH IN RANGE -> STOP FIRST
// -------------------------------------------------------------
console.log('\n--- 2. BOTH IN RANGE (STOP-FIRST AMBIGUOUS) ---');

// Pullback limit entry filled at exact ₹500.00 (limit fill carries 0 slippage)
const pendingLimit500: PendingEntry = {
  mode: 'PULLBACK_LIMIT',
  signalDate: '2026-01-01',
  provisionalStop: 485,
  limitPrice: 500,
  maxChasePct: 0.015,
  expiresAfterBars: 1,
};

state = FillEngine.createPendingState(pendingLimit500);
const entryBar500: Candle = { date: '2026-01-02', open: 500, high: 504, low: 496, close: 502, volume: 10000 };
res = FillEngine.resolveBar(state, entryBar500, 0, createPrior(), 'PESSIMISTIC', sched, 500, 15, 666);
assert(res.state.status === 'ACTIVE', '2.1 Initial position enters ACTIVE status');
assert(res.state.plan !== null, '2.1 Immutable TradePlan instantiated');
assert(res.state.plan?.breakevenStop === 501.75, '2.1 BE stop is 501.75 under pessimistic policy', `Got: ${res.state.plan?.breakevenStop}`);

// Bar 2: Wide bar touches BOTH stop (485) and T1 (512)
const wideBar: Candle = { date: '2026-01-03', open: 502, high: 515, low: 480, close: 510, volume: 10000 };
res = FillEngine.resolveBar(res.state, wideBar, 1, createPrior(), 'PESSIMISTIC', sched);
assert(res.state.status === 'CLOSED', '2.2 Both in range closes position');
assert(res.events[0].ruleId === 'STOP_FIRST_AMBIGUOUS', '2.2 Pessimistic priority forces STOP_FIRST_AMBIGUOUS');
assert(res.events[0].qty === 666, '2.2 Full position exited at stop');
assert(!res.state.isBreakevenArmed, '2.2 T1 was never armed due to stop-first');

// -------------------------------------------------------------
// 3. T1 HIT & SAME-BAR BE SCRATCH (PESSIMISTIC)
// -------------------------------------------------------------
console.log('\n--- 3. T1 HIT & SAME-BAR BE SCRATCH ---');

// Fresh position filled at 500.00
state = FillEngine.createPendingState(pendingLimit500);
res = FillEngine.resolveBar(state, entryBar500, 0, createPrior(), 'PESSIMISTIC', sched, 500, 15, 666);

// Bar hits T1 (512) AND pulls back through BE (501.75) down to 500
const t1AndDropBar: Candle = { date: '2026-01-03', open: 503, high: 514, low: 500, close: 504, volume: 10000 };
res = FillEngine.resolveBar(res.state, t1AndDropBar, 1, createPrior(), 'PESSIMISTIC', sched);

assert(res.state.status === 'CLOSED', '3.1 Position completely closed on same-bar reversal');
assert(res.events.length === 2, '3.1 Two fill events emitted (T1 limit + BE scratch)');
assert(res.events[0].ruleId === 'T1_LIMIT', '3.1 First event is T1_LIMIT');
assert(res.events[0].qty === 399, '3.1 T1 filled 60% Lot 1 (399 shares)');
assert(res.events[0].price === 512, '3.1 T1 filled at exact limit 512.00 (0 slippage)');
assert(res.events[1].ruleId === 'BE_SAME_BAR_PESSIMISTIC', '3.1 Second event is BE_SAME_BAR_PESSIMISTIC');
assert(res.events[1].qty === 267, '3.1 Runner (267 shares) scratched at BE');

// -------------------------------------------------------------
// 4. CIRCUIT LOCK / ZERO-VOLUME CARRY
// -------------------------------------------------------------
console.log('\n--- 4. CIRCUIT LOCK TRAPPED DAYS ---');

// Fresh position
state = FillEngine.createPendingState(pendingLimit500);
res = FillEngine.resolveBar(state, entryBar500, 0, createPrior(), 'PESSIMISTIC', sched, 500, 15, 666);

// Locked lower circuit: Open = High = Low = Close at 470 (below stop)
const lowerCircuitBar: Candle = { date: '2026-01-03', open: 470, high: 470, low: 470, close: 470, volume: 500 };
res = FillEngine.resolveBar(res.state, lowerCircuitBar, 1, createPrior(), 'PESSIMISTIC', sched);

assert(res.state.status === 'ACTIVE', '4.1 Locked circuit cannot fill sells; position is carried');
assert(res.state.circuitTrappedDays === 1, '4.1 circuitTrappedDays incremented to 1');
assert(res.events[0].ruleId === 'TRADABILITY_CIRCUIT_LOCKED', '4.1 Tagged TRADABILITY_CIRCUIT_LOCKED');
assert(res.events[0].qty === 0, '4.1 Informational event carries qty === 0');

// -------------------------------------------------------------
// 5. RESTING LIMIT EXIT (H1 5SMA_PRIOR)
// -------------------------------------------------------------
console.log('\n--- 5. LIMIT VS STOP TRAIL (H1 5SMA_PRIOR) ---');

// Fresh position with H1 horizon (resting 5SMA_PRIOR limit)
const pendingH1: PendingEntry = {
  mode: 'PULLBACK_LIMIT',
  horizon: 'H1',
  signalDate: '2026-01-01',
  provisionalStop: 485,
  limitPrice: 500,
  maxChasePct: 0.015,
  expiresAfterBars: 1,
};

state = FillEngine.createPendingState(pendingH1);
res = FillEngine.resolveBar(state, entryBar500, 0, createPrior(515), 'PESSIMISTIC', sched, 500, 15, 666);

// Bar reaches 516 > 515 (sma5Prior)
const limitExitBar: Candle = { date: '2026-01-03', open: 504, high: 516, low: 503, close: 514, volume: 10000 };
res = FillEngine.resolveBar(res.state, limitExitBar, 1, createPrior(515), 'PESSIMISTIC', sched);

assert(res.state.status === 'CLOSED', '5.1 Resting limit 5SMA_PRIOR closes position');
const trailEvent = res.events.find((e) => e.ruleId === 'TRAIL_LIMIT_5SMA');
assert(trailEvent !== undefined, '5.1 Emits TRAIL_LIMIT_5SMA event for runner');
assert(trailEvent?.price === 515, '5.1 Filled at exact limit level 515.00 without negative slippage');

console.log('\n===========================================================');
console.log(`FILL ENGINE TESTS: ${passed} PASSED | ${failed} FAILED`);
console.log('===========================================================\n');

if (failed > 0) {
  process.exit(1);
}
