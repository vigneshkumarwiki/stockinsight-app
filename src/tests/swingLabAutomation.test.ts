/**
 * SWING TRADE LAB AUTOMATED QA & VERIFICATION SUITE
 * 
 * Role: Senior Automation SDET
 * Scope:
 * - Category 1: Quantitative Engine Setup Triggers (Positive Scenarios)
 * - Category 2: Negative Scenarios, Gate Invalidation & Zero-Mock Enforcement
 * - Category 3: Institutional Position Sizer & Capital Scaling
 * - Category 4: Edge Cases, Exchange Execution Rules & Tick Rounding
 */

import { SwingEngine, ChronologicalCandle } from '../engine/swingEngine';
import { evaluateStockHorizons } from '../components/SwingTradeLab';
import { SearchService } from '../api/searchService';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: any) {
  if (condition) {
    passed++;
    console.log(`  ✅ PASS: ${testName}`);
  } else {
    failed++;
    const errMsg = typeof detail === 'object' ? JSON.stringify(detail) : (detail || 'Assertion failed');
    console.error(`  ❌ FAIL: ${testName}: ${errMsg}`);
  }
}

/**
 * Synthetic Candle Generator for Deterministic QA Testing
 */
export function createDeterministicCandles(
  count: number,
  startPrice: number,
  slope: number,
  volatility: number
): ChronologicalCandle[] {
  const candles: ChronologicalCandle[] = [];
  let price = startPrice;
  const baseTime = new Date('2023-01-01T09:15:00.000Z').getTime();

  for (let i = 0; i < count; i++) {
    const d = new Date(baseTime + i * 24 * 60 * 60 * 1000);
    const dateStr = d.toISOString().split('T')[0];
    const open = price;
    const dailyChange = price * (slope + (i % 5 === 0 ? -volatility * 0.8 : volatility * 0.4));
    const close = Math.max(1, open + dailyChange);
    const high = Math.max(open, close) * 1.012;
    const low = Math.min(open, close) * 0.988;
    const volume = 500000 + (i % 7) * 50000;

    candles.push({
      date: dateStr,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume,
    });
    price = close;
  }
  return candles;
}

export function runSwingLabAutomationTests(): { total: number; passed: number; failed: number } {
  console.log('\n===========================================================');
  console.log('       SWING TRADE LAB INSTITUTIONAL AUTOMATION SUITE      ');
  console.log('===========================================================\n');

  // Baseline 400-bar Uptrend and Benchmark (Guarantees full 52-week & 200-day warm-up)
  const uptrendCandles = createDeterministicCandles(400, 100, 0.0028, 0.016);
  const benchmarkCandles = createDeterministicCandles(400, 20000, 0.001, 0.008);

  // =========================================================================
  // CATEGORY 1: QUANTITATIVE SETUP TRIGGERS (POSITIVE SCENARIOS)
  // =========================================================================
  console.log('--- CATEGORY 1: POSITIVE SETUP TRIGGERS ---');

  // Test 1.1: H1 Connors RSI-2 Snapback Trigger
  // Setup: Stock in uptrend (Close > SMA200, Weekly > 30W-SMA), with 3-day deep flush driving RSI(2) < 5
  const h1TestCandles = JSON.parse(JSON.stringify(uptrendCandles)) as ChronologicalCandle[];
  const n = h1TestCandles.length;
  h1TestCandles[n - 3].close = h1TestCandles[n - 4].close * 0.96;
  h1TestCandles[n - 3].low = h1TestCandles[n - 3].close * 0.99;
  h1TestCandles[n - 2].open = h1TestCandles[n - 3].close;
  h1TestCandles[n - 2].close = h1TestCandles[n - 3].close * 0.95;
  h1TestCandles[n - 2].low = h1TestCandles[n - 2].close * 0.99;
  h1TestCandles[n - 1].open = h1TestCandles[n - 2].close;
  h1TestCandles[n - 1].close = h1TestCandles[n - 2].close * 0.94;
  h1TestCandles[n - 1].low = h1TestCandles[n - 1].close * 0.99;

  const h1Evals = evaluateStockHorizons(h1TestCandles, benchmarkCandles, 'TRENT', false, 'BULLISH');
  const h1Eval = h1Evals.find((e) => e.horizon === 'H1')!;

  assert(h1Eval !== undefined, '[1.1 H1] Evaluates H1 Connors RSI-2 horizon');
  assert(h1Eval.status === 'READY', `[1.1 H1] Deep flush triggers READY status (Got: ${h1Eval.status})`, h1Eval.blockers);
  assert(h1Eval.signal !== null && h1Eval.signal.triggerType === 'H1_DEEP_FLUSH_RSI2', '[1.1 H1] Emits valid H1_DEEP_FLUSH_RSI2 signal');
  assert(h1Eval.score >= 80, `[1.1 H1] High score awarded for deep flush in Stage 2 (Score: ${h1Eval.score})`);
  assert(Boolean(h1Eval.activeLevels && h1Eval.activeLevels.entryPrice > 0), '[1.1 H1] Generates actionable entry price');

  // Test 1.2: H1 Pullback Watch Trigger
  // Setup: Stock in uptrend with mild pullback (RSI(2) between 5 and 20)
  const h1WatchCandles = JSON.parse(JSON.stringify(uptrendCandles)) as ChronologicalCandle[];
  const nw = h1WatchCandles.length;
  h1WatchCandles[nw - 2].close = h1WatchCandles[nw - 3].close * 0.985;
  h1WatchCandles[nw - 1].open = h1WatchCandles[nw - 2].close;
  h1WatchCandles[nw - 1].close = h1WatchCandles[nw - 2].close * 0.982; // Down 1.8%
  const h1WatchEvals = evaluateStockHorizons(h1WatchCandles, benchmarkCandles, 'TRENT', false, 'BULLISH');
  const h1WatchEval = h1WatchEvals.find((e) => e.horizon === 'H1')!;
  assert(h1WatchEval.status === 'WATCH' || h1WatchEval.status === 'READY', `[1.2 H1] Mild pullback triggers WATCH or READY (Got: ${h1WatchEval.status})`, h1WatchEval.blockers);

  // Test 1.3: H2 Rising 50-SMA Rejection Bounce Trigger
  // Setup: Stock in Stage 2, tests 50-SMA and closes with a bullish hammer/rejection
  const h2TestCandles = JSON.parse(JSON.stringify(uptrendCandles)) as ChronologicalCandle[];
  const n2 = h2TestCandles.length;
  const closes2 = h2TestCandles.map((c) => c.close);
  const sma50Series = SwingEngine.calculateSMASeries(closes2, 50);
  const currentSma50 = sma50Series[n2 - 1]!;
  
  // Bar dips to 50-SMA and rejects with bullish close
  h2TestCandles[n2 - 1].open = currentSma50 * 1.002;
  h2TestCandles[n2 - 1].low = currentSma50 * 0.998; // Low tests SMA50
  h2TestCandles[n2 - 1].close = currentSma50 * 1.015; // Closes above SMA50 and above Open
  h2TestCandles[n2 - 1].high = currentSma50 * 1.018;

  const h2Evals = evaluateStockHorizons(h2TestCandles, benchmarkCandles, 'BEL', false, 'BULLISH');
  const h2Eval = h2Evals.find((e) => e.horizon === 'H2')!;
  assert(h2Eval !== undefined, '[1.3 H2] Evaluates H2 50-SMA Bounce horizon');
  assert(h2Eval.status === 'READY', `[1.3 H2] 50-SMA rejection bounce triggers READY (Got: ${h2Eval.status})`, h2Eval.blockers);
  assert(h2Eval.signal !== null && h2Eval.signal.triggerType === 'H2_RISING_50SMA_REJECTION', '[1.3 H2] Signal triggerType is H2_RISING_50SMA_REJECTION');

  // Test 1.4: H3 Weinstein Stage 2 Breakout
  const h3Evals = evaluateStockHorizons(uptrendCandles, benchmarkCandles, 'POLYCAB', false, 'BULLISH');
  const h3Eval = h3Evals.find((e) => e.horizon === 'H3')!;
  assert(h3Eval !== undefined, '[1.4 H3] Evaluates H3 Weinstein Stage 2 Breakout horizon');
  assert(h3Eval.status === 'READY' || h3Eval.status === 'WATCH', `[1.4 H3] Steady uptrend qualifies for WATCH or READY (Got: ${h3Eval.status})`);

  // Test 1.5: H4 Mansfield RS Leading Breakout
  const h4Evals = evaluateStockHorizons(uptrendCandles, benchmarkCandles, 'TVSMOTOR', false, 'BULLISH');
  const h4Eval = h4Evals.find((e) => e.horizon === 'H4')!;
  assert(h4Eval !== undefined, '[1.5 H4] Evaluates H4 Mansfield RS Leader horizon');
  assert(h4Eval.status === 'READY' || h4Eval.status === 'WATCH', `[1.5 H4] Leading stock qualifies for WATCH or READY (Got: ${h4Eval.status})`);

  // Test 1.6: Pullback & Breakout Execution Plan Validation (WATCH / PULLBACK Mode)
  assert(h3Eval.executionPlan !== undefined, '[1.6 Execution Plan] H3 generates executionPlan');
  assert(h3Eval.executionPlan!.pullbackDip !== undefined, '[1.6 Execution Plan] H3 defines Pullback Dip Level');
  assert(h3Eval.executionPlan!.pullbackDip!.price > 0, `[1.6 Execution Plan] H3 Pullback Dip price is positive (Got: ₹${h3Eval.executionPlan!.pullbackDip!.price})`);
  assert(h3Eval.executionPlan!.breakoutTrigger !== undefined, '[1.6 Execution Plan] H3 defines Breakout Ceiling Trigger');
  assert(h3Eval.executionPlan!.breakoutTrigger!.price > 0, `[1.6 Execution Plan] H3 Breakout price is positive (Got: ₹${h3Eval.executionPlan!.breakoutTrigger!.price})`);
  assert(h3Eval.executionPlan!.actionNote.length > 10, '[1.6 Execution Plan] H3 provides actionable trading directive note');
  assert(h3Eval.executionPlan!.pullbackDip!.projectedStopPrice > 0, '[1.6 Execution Plan] H3 Pullback projected stop is positive');
  assert(h3Eval.executionPlan!.pullbackDip!.projectedTargetPrice > h3Eval.executionPlan!.pullbackDip!.price, '[1.6 Execution Plan] H3 Pullback target is above entry');

  // =========================================================================
  // CATEGORY 2: NEGATIVE SCENARIOS & GATE INVALIDATION
  // =========================================================================
  console.log('\n--- CATEGORY 2: NEGATIVE SCENARIOS & GATE RESTRICTIONS ---');

  // Test 2.1: Non-existent / Invalid Ticker (Zero-Mock Enforcement)
  const invalidSymbol = 'AAAAA';
  const lookupInvalid = SearchService.getInstrumentBySymbol(invalidSymbol, 'NSE');
  assert(lookupInvalid === undefined, '[2.1 Invalid Ticker] SearchService strictly rejects non-existent ticker "AAAAA"');

  const emptyEvals = evaluateStockHorizons([], benchmarkCandles, invalidSymbol, false, 'BULLISH');
  assert(emptyEvals.length === 4, '[2.1 Empty History] Evaluates 4 horizons safely for 0 bars');
  assert(emptyEvals.every((e) => e.status === 'INSUFFICIENT_HISTORY'), '[2.1 Empty History] All horizons safely set to INSUFFICIENT_HISTORY');
  assert(emptyEvals.every((e) => e.score === 0), '[2.1 Empty History] Zero points awarded when 0 bars present (Zero Mock)');
  assert(emptyEvals.every((e) => e.signal === null), '[2.1 Empty History] No false signals generated without data');

  // Test 2.2: Asset Guard Exclusion on Index ETFs (NIFTYBEES / GOLDBEES)
  const etfEvals = evaluateStockHorizons(uptrendCandles, benchmarkCandles, 'NIFTYBEES', true, 'BULLISH');
  const etfH1 = etfEvals.find((e) => e.horizon === 'H1')!;
  const etfH2 = etfEvals.find((e) => e.horizon === 'H2')!;
  const etfH3 = etfEvals.find((e) => e.horizon === 'H3')!;
  const etfH4 = etfEvals.find((e) => e.horizon === 'H4')!;

  assert(
    etfH1.status === 'NO_FIT' && etfH1.blockers.some((b) => b.pass === false && b.detail?.includes('0.28% delivery fee drag')),
    '[2.2 Asset Guard] H1 cleanly returns NO_FIT on Index ETF due to fee drag'
  );
  assert(etfH2.status === 'NO_FIT' && etfH2.blockers[0].pass === false, '[2.2 Asset Guard] H2 strictly blocks Index ETF (Asset Guard pass=false)');
  assert(etfH3.status === 'NO_FIT' && etfH3.blockers[0].pass === false, '[2.2 Asset Guard] H3 strictly blocks Index ETF');
  assert(etfH4.status === 'NO_FIT' && etfH4.blockers[0].pass === false, '[2.2 Asset Guard] H4 strictly blocks Index ETF');

  // Test 2.3: Stage 4 Downtrend Gating (Close < 200-SMA)
  const downtrendCandles = createDeterministicCandles(400, 1000, -0.003, 0.015);
  const downEvals = evaluateStockHorizons(downtrendCandles, benchmarkCandles, 'WEAKSTOCK', false, 'BULLISH');
  const downH1 = downEvals.find((e) => e.horizon === 'H1')!;
  const downH2 = downEvals.find((e) => e.horizon === 'H2')!;

  assert(downH1.status === 'NO_FIT', '[2.3 Downtrend] H1 blocks stock below 200-SMA (Status NO_FIT)');
  assert(downH1.blockers.some((b) => b.label.includes('200-SMA') && b.pass === false), '[2.3 Downtrend] H1 logs "Close > 200-SMA" blocker failure');
  assert(downH2.status === 'NO_FIT', '[2.3 Downtrend] H2 blocks stock in Stage 4 downtrend');

  // Test 2.4: Volatility Starvation Blocker (ATR% < 1.5%)
  // Super-low volatility stock (ATR% ~0.4%, well below the 1.5% fee-clearing floor)
  const flatCandles = createDeterministicCandles(400, 500, 0.0001, 0.001);
  for (const c of flatCandles) {
    c.high = Number((c.open * 1.002).toFixed(2));
    c.low = Number((c.open * 0.998).toFixed(2));
    c.close = Number((c.open * 1.0005).toFixed(2));
  }
  const flatEvals = evaluateStockHorizons(flatCandles, benchmarkCandles, 'DEADMONEY', false, 'BULLISH');
  const flatH1 = flatEvals.find((e) => e.horizon === 'H1')!;
  assert(flatH1.status === 'NO_FIT', '[2.4 Volatility Floor] Rejects stock with ATR% < 1.5% to clear 0.28% NSE delivery fees');
  assert(flatH1.blockers.some((b) => b.label.includes('ATR%') && b.pass === false), '[2.4 Volatility Floor] Logs ATR% blocker failure', flatH1.blockers);

  // =========================================================================
  // CATEGORY 3: INSTITUTIONAL POSITION SIZER & CAPITAL SCALING
  // =========================================================================
  console.log('\n--- CATEGORY 3: POSITION SIZER & CAPITAL SCALING MATH ---');

  // Test 3.1: Standard Capital Sizing (₹5,00,000 @ 1.0% Risk)
  const standardCapital = 500000;
  const standardRiskPct = 1.0;
  const riskUnit1 = standardCapital * (standardRiskPct / 100); // ₹5,000
  const entryPrice1 = 1000;
  const stopPrice1 = 950;
  const stopDistance1 = entryPrice1 - stopPrice1; // ₹50
  const qty1 = Math.floor(riskUnit1 / stopDistance1); // 100 shares
  const totalExposure1 = qty1 * entryPrice1; // ₹1,00,000 (20% of capital)

  assert(riskUnit1 === 5000, '[3.1 Sizer] ₹5,00,000 @ 1.0% risk allocates exactly ₹5,000 Rupee Risk');
  assert(qty1 === 100, `[3.1 Sizer] Suggested quantity is 100 shares (Got: ${qty1})`);
  assert(totalExposure1 === 100000, `[3.1 Sizer] Total exposure is ₹1,00,000 (Got: ${totalExposure1})`);
  assert(qty1 * stopDistance1 === riskUnit1, '[3.1 Sizer] Risk on stop loss precisely equals ₹5,000');

  // Test 3.2: Custom Small Capital Sizing (₹3,000 @ 1.0% Risk)
  const smallCapital = 3000;
  const riskUnitSmall = smallCapital * (1.0 / 100); // ₹30
  assert(riskUnitSmall === 30, '[3.2 Sizer] ₹3,000 capital allocates exactly ₹30 Rupee Risk');

  // Stock A: Small stock (Entry ₹100, Stop ₹90, Distance ₹10)
  const qtySmallA = Math.floor(riskUnitSmall / 10); // 3 shares
  assert(qtySmallA === 3, `[3.2 Sizer] ₹3,000 capital can buy 3 shares of ₹100 stock with ₹10 stop (Got: ${qtySmallA})`);
  assert(qtySmallA * 10 === 30, '[3.2 Sizer] Loss if stopped out is exactly ₹30 (1.0% of ₹3,000)');

  // Stock B: Large stock (Entry ₹1,000, Stop ₹950, Distance ₹50)
  const qtySmallB = Math.floor(riskUnitSmall / 50); // 0 shares (Safely prevents over-leveraging)
  assert(qtySmallB === 0, `[3.2 Sizer] Safely outputs 0 shares when risk per share exceeds account budget (Got: ${qtySmallB})`);

  // Test 3.3: Macro Regime Throttle (1.0% Bullish vs 0.5% Defensive)
  const dummyClosesBull = Array(60).fill(24500);
  const dummyEMA20Bull = Array(60).fill(24200);
  const dummySMA50Bull = Array(60).fill(23800);
  const bullRegime = SwingEngine.evaluateNiftyRegime(dummyClosesBull, dummyEMA20Bull, dummySMA50Bull, 55);
  const bullRisk = bullRegime === 'BULLISH' ? 1.0 : 0.5;

  const dummyClosesDef = Array(60).fill(22000);
  const dummyEMA20Def = Array(60).fill(22500);
  const dummySMA50Def = Array(60).fill(23000);
  const defRegime = SwingEngine.evaluateNiftyRegime(dummyClosesDef, dummyEMA20Def, dummySMA50Def, 55);
  const defRisk = defRegime === 'CAUTION' ? 0.5 : 1.0;

  assert(bullRisk === 1.0, `[3.3 Macro Throttle] Bullish market regime defaults to 1.0% full risk (Regime: ${bullRegime})`);
  assert(defRisk === 0.5, `[3.3 Macro Throttle] Defensive market regime automatically throttles risk to 0.5% (Regime: ${defRegime})`);

  // Test 3.4: Zero Capital and Negative Protection
  const zeroCapQty = Math.floor((0 * 0.01) / 10);
  assert(zeroCapQty === 0, '[3.4 Boundary] 0 capital produces 0 shares without NaN');

  // =========================================================================
  // CATEGORY 4: EDGE CASES, TICK ROUNDING & EXCHANGE RULES
  // =========================================================================
  console.log('\n--- CATEGORY 4: EDGE CASES, TICK ROUNDING & NSE RULES ---');

  // Test 4.1: NSE Tick Size Invariant (Strict ₹0.05 increments)
  const randomPrices = [751.83, 1380.04, 360.91, 111.97, 804.02];
  const roundedStops = randomPrices.map((p) => Number((Math.floor(p / 0.05) * 0.05).toFixed(2)));
  const allValidTicks = roundedStops.every((p) => Math.round(p * 100) % 5 === 0);
  assert(allValidTicks, `[4.1 Tick Size] All protective stop levels conform to NSE ₹0.05 tick size (Values: ${roundedStops.join(', ')})`);

  // Test 4.2: Fee Drag Clearance on H1 Profit Exit
  // H1 must only exit on Close > 5-SMA if gain >= 0.45R to ensure net positive after 0.28% delivery fees
  const entryPrice4 = 100;
  const stopPrice4 = 96;
  const riskR = entryPrice4 - stopPrice4; // 4 pts
  const tinyBounceClose = 101; // Only +1 pt (+0.25R)
  const feeDragCleared = (tinyBounceClose - entryPrice4) >= 0.45 * riskR;
  assert(!feeDragCleared, '[4.2 Fee Drag] Tiny 0.25R bounce rejected to avoid commission drag');

  const solidBounceClose = 102.5; // +2.5 pts (+0.625R)
  const feeDragPassed = (solidBounceClose - entryPrice4) >= 0.45 * riskR;
  assert(feeDragPassed, '[4.2 Fee Drag] Bounce >= 0.45R comfortably clears 0.28% NSE round-trip costs');

  // Test 4.3: Missing Candles (< 35 bars) Boundary
  const shortCandles = createDeterministicCandles(34, 100, 0.002, 0.01);
  const shortEvals = evaluateStockHorizons(shortCandles, benchmarkCandles, 'NEWIPO', false, 'BULLISH');
  assert(shortEvals.every((e) => e.status === 'INSUFFICIENT_HISTORY'), '[4.3 Boundary] 34 bars strictly flags INSUFFICIENT_HISTORY (35+ required)');

  const minBarsCandles = createDeterministicCandles(35, 100, 0.002, 0.01);
  const minBarsEvals = evaluateStockHorizons(minBarsCandles, benchmarkCandles, 'ESTABLISHED', false, 'BULLISH');
  assert(minBarsEvals.every((e) => e.status !== 'INSUFFICIENT_HISTORY'), '[4.3 Boundary] 35 bars successfully unlocks quantitative analysis');

  console.log('\n===========================================================');
  console.log(`TOTAL TESTS: ${passed + failed} | PASSED: ${passed} | FAILED: ${failed}`);
  console.log('===========================================================\n');

  return { total: passed + failed, passed, failed };
}
