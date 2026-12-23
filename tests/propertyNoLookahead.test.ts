/**
 * APPEND-ONLY NO-LOOKAHEAD & CAUSAL INTEGRITY PROPERTY TEST
 * File: tests/propertyNoLookahead.test.ts
 *
 * Mandated by STOCKINSIGHT SPRINT 1 CONTRACT FREEZE v1.1
 * - Property 1: Appending future bars never alters past event streams (Prefix Invariant)
 * - Property 2: Byte-identical event streams across independent replays (Determinism)
 * - Property 3: Frozen TradePlan invariants hold for every trade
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
console.log('   NO-LOOKAHEAD & DETERMINISM PROPERTY TESTS (v1.1)       ');
console.log('===========================================================\n');

const sched = UPSTOX_DELIVERY_FEE_SCHEDULE;

// Generate synthetic deterministic walk
function generateSeries(bars: number, start = 500): Candle[] {
  const candles: Candle[] = [];
  let price = start;
  for (let i = 0; i < bars; i++) {
    const d = new Date(2026, 0, 1 + i).toISOString().split('T')[0];
    const open = price;
    const wave = Math.sin(i * 0.2) * 6;
    const high = open + Math.max(3, wave + 4);
    const low = open - Math.max(3, -wave + 3);
    const close = (open + high + low) / 3;
    candles.push({
      date: d,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 100000,
    });
    price = close;
  }
  return candles;
}

const candles = generateSeries(30);

function runSimulation(barCount: number): PositionState {
  const pending: PendingEntry = {
    mode: 'MARKET_OPEN',
    horizon: 'H2',
    symbol: 'TEST',
    signalDate: candles[0].date,
    provisionalStop: 485,
    maxChasePct: 0.02,
    expiresAfterBars: 1,
  };

  let state = FillEngine.createPendingState(pending);
  for (let t = 1; t < barCount; t++) {
    const prior: PriorBarLevels = {
      sma5Prior: 505,
      sma50Prior: 490,
      wma10PriorW: 480,
      sma30PriorW: 470,
      atr14Prior: 10,
    };
    const res = FillEngine.resolveBar(state, candles[t], t, prior, 'PESSIMISTIC', sched, 500, 15, 666);
    state = res.state;
  }
  return state;
}

// -------------------------------------------------------------
// PROPERTY 1: STRICT PREFIX INVARIANT (No-Lookahead)
// -------------------------------------------------------------
console.log('--- PROPERTY 1: APPEND-ONLY PREFIX INVARIANT ---');

const stateAt10 = runSimulation(10);
const stateAt20 = runSimulation(20);

const history10Str = JSON.stringify(stateAt10.history);
const history20Str = JSON.stringify(stateAt20.history.slice(0, stateAt10.history.length));

assert(
  history10Str === history20Str,
  '1.1 History at bar 10 is an exact byte-identical prefix of history at bar 20 (Zero Lookahead)',
  `Diff detected between past event stream and future continuation`
);

// -------------------------------------------------------------
// PROPERTY 2: REPLAY REPRODUCIBILITY (Determinism)
// -------------------------------------------------------------
console.log('\n--- PROPERTY 2: BYTE-IDENTICAL REPLAY REPRODUCIBILITY ---');

const runA = runSimulation(25);
const runB = runSimulation(25);

assert(
  JSON.stringify(runA.history) === JSON.stringify(runB.history),
  '2.1 Independent simulation runs produce byte-identical event streams'
);
assert(runA.mfeR === runB.mfeR, '2.2 MFE in R is strictly identical across runs');
assert(runA.maeR === runB.maeR, '2.3 MAE in R is strictly identical across runs');

// -------------------------------------------------------------
// PROPERTY 3: PLAN INVARIANTS ON ALL TRADES
// -------------------------------------------------------------
console.log('\n--- PROPERTY 3: PLAN INVARIANTS VALIDATION ---');

if (runA.plan) {
  const p = runA.plan;
  assert(p.lot1Qty + p.runnerQty === p.entryFill.qty, '3.1 Lot1 + Runner exactly equals total fill qty');
  assert(p.lot1Qty >= 1 && p.runnerQty >= 1, '3.2 Both lot sizes are >= 1');
  assert(p.initialStop < p.entryFill.price, '3.3 initialStop strictly < entryFill.price');
  assert(p.entryFill.price < p.breakevenStop, '3.4 entryFill.price strictly < breakevenStop');
  assert(p.breakevenStop < p.t1Price, '3.5 breakevenStop strictly < t1Price');
  assert(Math.round(p.initialStop * 100) % 5 === 0, '3.6 initialStop is tick-aligned');
  assert(Math.round(p.t1Price * 100) % 5 === 0, '3.7 t1Price is tick-aligned');
  assert(Math.round(p.breakevenStop * 100) % 5 === 0, '3.8 breakevenStop is tick-aligned');
}

console.log('\n===========================================================');
console.log(`PROPERTY TESTS: ${passed} PASSED | ${failed} FAILED`);
console.log('===========================================================\n');

if (failed > 0) {
  process.exit(1);
}
