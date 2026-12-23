/**
 * FEE ENGINE CANONICAL SPECIFICATION & GOLDEN VECTOR TESTS
 * File: tests/feeEngine.test.ts
 *
 * Mandated by STOCKINSIGHT SPRINT 1 CONTRACT FREEZE v1.1
 */

import {
  UPSTOX_DELIVERY_FEE_SCHEDULE,
  computeLegFees,
  solveBreakevenPrice,
  evaluateFeeDrag,
  floorToTick,
  ceilToTick,
  LegFeeBreakdown,
  FeeSchedule,
} from '../src/engine/feeEngine';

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
console.log('       FEE ENGINE TEST SUITE (CANONICAL v1.1)            ');
console.log('===========================================================\n');

// -------------------------------------------------------------
// 1. CANONICAL GOLDEN BE VECTORS (Exact to the paisa / tick)
// -------------------------------------------------------------
console.log('--- 1. CANONICAL GOLDEN BE VECTORS ---');
const sched = UPSTOX_DELIVERY_FEE_SCHEDULE;

// Case 1: Large Trade (₹10L capital, 1% risk = ₹10,000 risk)
// Entry ₹500, Stop ₹485 -> R = ₹15 -> Qty = 666, Runner = 267
const beLargeOptimistic = solveBreakevenPrice(500, 666, 267, sched, 0.0);
assert(
  beLargeOptimistic === 501.25,
  '1.1 Large Trade BE @ 0 slip (OPTIMISTIC) === 501.25',
  `Got: ${beLargeOptimistic}`
);

const beLargePessimistic = solveBreakevenPrice(500, 666, 267, sched, 0.001); // 10 bps
assert(
  beLargePessimistic === 501.75,
  '1.2 Large Trade BE @ 10bps (PESSIMISTIC) === 501.75',
  `Got: ${beLargePessimistic}`
);

// Case 2: Small Trade (₹20,000 notional)
// Entry ₹500, Stop ₹485 -> Qty = 40, Runner = 16
const beSmallOptimistic = solveBreakevenPrice(500, 40, 16, sched, 0.0);
assert(
  beSmallOptimistic === 502.60,
  '1.3 Small Trade BE @ 0 slip (OPTIMISTIC) === 502.60',
  `Got: ${beSmallOptimistic}`
);

const beSmallPessimistic = solveBreakevenPrice(500, 40, 16, sched, 0.001); // 10 bps
assert(
  beSmallPessimistic === 503.10,
  '1.4 Small Trade BE @ 10bps (PESSIMISTIC) === 503.10',
  `Got: ${beSmallPessimistic}`
);

// -------------------------------------------------------------
// 2. ITEMIZATION SUM INVARIANT & DP CHARGE LOGIC
// -------------------------------------------------------------
console.log('\n--- 2. ITEMIZATION SUM INVARIANT & DP CHARGES ---');

// Buy Leg (No DP charge, stamp duty applied)
const buyLeg = computeLegFees('BUY', 100000, sched, false);
const buySum =
  buyLeg.brokerage +
  buyLeg.stt +
  buyLeg.exchangeTxn +
  buyLeg.sebiFee +
  buyLeg.ipft +
  buyLeg.stampDuty +
  buyLeg.gst +
  buyLeg.dpCharge;

assert(
  Math.abs(buySum - buyLeg.totalFees) < 0.0001,
  '2.1 Buy leg itemization sum === totalFees (to the paisa)',
  `Sum: ${buySum}, Total: ${buyLeg.totalFees}`
);
assert(buyLeg.dpCharge === 0, '2.2 Buy leg strictly has dpCharge === 0');
assert(buyLeg.stampDuty > 0, '2.3 Buy leg includes stamp duty (0.015%)');
assert(buyLeg.ipft > 0, '2.4 Buy leg includes IPFT line item');

// Sell Leg (With DP charge, no stamp duty)
const sellLegWithDP = computeLegFees('SELL', 100000, sched, true);
const sellSum =
  sellLegWithDP.brokerage +
  sellLegWithDP.stt +
  sellLegWithDP.exchangeTxn +
  sellLegWithDP.sebiFee +
  sellLegWithDP.ipft +
  sellLegWithDP.stampDuty +
  sellLegWithDP.gst +
  sellLegWithDP.dpCharge;

assert(
  Math.abs(sellSum - sellLegWithDP.totalFees) < 0.0001,
  '2.5 Sell leg itemization sum === totalFees',
  `Sum: ${sellSum}, Total: ${sellLegWithDP.totalFees}`
);
assert(sellLegWithDP.stampDuty === 0, '2.6 Sell leg strictly has stampDuty === 0');
assert(sellLegWithDP.dpCharge === 23.60, '2.7 Sell leg with DP includes ₹23.60 DP fee');

// Sell Leg (Same-day second tranche: no DP charge applied)
const sellLegNoDP = computeLegFees('SELL', 100000, sched, false);
assert(sellLegNoDP.dpCharge === 0, '2.8 Sell leg without DP charge has dpCharge === 0');
assert(
  Math.abs(sellLegWithDP.totalFees - sellLegNoDP.totalFees - 23.60) < 0.0001,
  '2.9 Difference between separate-day and same-day sell is exactly DP charge ₹23.60'
);

// -------------------------------------------------------------
// 3. FEE-DRAG GATE & STRUCTURAL REJECTION BOUNDARY
// -------------------------------------------------------------
console.log('\n--- 3. FEE-DRAG GATE BOUNDARY TESTS ---');

// ₹20,000 case: entry ₹500, T1 ₹512 (+0.8R), Lot1 = 24
const dragSmall = evaluateFeeDrag(500, 512, 24, sched);
assert(
  dragSmall.isViable === true,
  '3.1 ₹20k position passes fee-drag gate (drag <= 20%)',
  `Got drag: ${(dragSmall.feeDragPct * 100).toFixed(2)}%`
);
assert(
  Math.abs(dragSmall.feeDragPct - 0.1757) < 0.001,
  '3.2 ₹20k position fee drag === 17.57%',
  `Got: ${(dragSmall.feeDragPct * 100).toFixed(2)}%`
);

// ₹10L large case
const dragLarge = evaluateFeeDrag(500, 512, 399, sched);
assert(dragLarge.isViable === true, '3.3 Large trade passes fee drag gate easily');
assert(
  Math.abs(dragLarge.feeDragPct - 0.0987) < 0.002,
  '3.4 Large trade fee drag === ~9.87%',
  `Got: ${(dragLarge.feeDragPct * 100).toFixed(2)}%`
);

// Structural cliff check: R% = 1.35% (e.g., Entry 500, Stop 493.25, R=6.75, T1 = 505.40)
// At 24 shares (Lot1=24), drag will be > 20%
const dragLowR = evaluateFeeDrag(500, 505.4, 24, sched);
assert(
  dragLowR.isViable === false,
  '3.5 R% = 1.35% with small size is rejected with FEE_DRAG_EXCEEDED',
  `Drag: ${(dragLowR.feeDragPct * 100).toFixed(2)}%, Reason: ${dragLowR.rejectReason}`
);

// -------------------------------------------------------------
// 4. TICK QUANTIZATION PRECISION
// -------------------------------------------------------------
console.log('\n--- 4. TICK QUANTIZATION ---');
assert(ceilToTick(501.202) === 501.25, '4.1 ceilToTick(501.202) === 501.25');
assert(ceilToTick(501.200) === 501.20, '4.2 ceilToTick(501.200) === 501.20');
assert(floorToTick(484.99) === 484.95, '4.3 floorToTick(484.99) === 484.95');
assert(floorToTick(485.00) === 485.00, '4.4 floorToTick(485.00) === 485.00');

console.log('\n===========================================================');
console.log(`FEE ENGINE TESTS: ${passed} PASSED | ${failed} FAILED`);
console.log('===========================================================\n');

if (failed > 0) {
  process.exit(1);
}
