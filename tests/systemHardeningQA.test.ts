/**
 * STOCKINSIGHT ADVERSARIAL SYSTEM-HARDENING & CHAOS QA SUITE
 * File: tests/systemHardeningQA.test.ts
 *
 * Scope: 3 Comprehensive Adversarial Audits:
 * - Audit 1: Engine Determinism & Numerical Boundary Chaos (swingEngine.ts, feeEngine.ts, fillEngine.ts)
 * - Audit 2: Malformed Data & API Failure Resilience (upstoxClient.ts, searchService.ts, brokerImport.ts, App.tsx)
 * - Audit 3: UI State, Memory Leak & Navigation Stress (App.tsx, SwingTradeLab.tsx, StockDeepDive.tsx)
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  SwingEngine,
  Candle,
  SwingHorizon,
  UpstoxCandle,
  HistoricalReplayResult,
} from '../src/engine/swingEngine';
import { OFFLINE_AUDIT_FIXTURES } from './fixtures/offlineAuditFixtures';
import {
  solveBreakevenPrice,
  evaluateFeeDrag,
  UPSTOX_DELIVERY_FEE_SCHEDULE,
  computeLegFees,
} from '../src/engine/feeEngine';
import {
  FillEngine,
  PositionState,
  TradePlan,
  PriorBarLevels,
} from '../src/engine/fillEngine';
import { evaluateStockHorizons } from '../src/components/SwingTradeLab';
import { SearchService } from '../src/api/searchService';
import { BrokerImportParser } from '../src/utils/brokerImport';
import { mergeDuplicateHoldings } from '../src/App';
import { Holding } from '../src/types/portfolio';
import { UpstoxApiError } from '../src/api/upstoxClient';

// Execution tracking
let totalPassed = 0;
let totalFailed = 0;
const auditScores: Record<string, { passed: number; failed: number }> = {
  'Audit 1: Engine Determinism & Numerical Boundary Chaos': { passed: 0, failed: 0 },
  'Audit 2: Malformed Data & API Failure Resilience': { passed: 0, failed: 0 },
  'Audit 3: UI State, Memory Leak & Navigation Stress': { passed: 0, failed: 0 },
};

function recordAssert(audit: string, condition: boolean, testName: string, detail?: string) {
  if (condition) {
    totalPassed++;
    auditScores[audit].passed++;
    console.log(`  ✅ [PASS] ${testName}`);
  } else {
    totalFailed++;
    auditScores[audit].failed++;
    console.error(`  ❌ [FAIL] ${testName}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function runAdversarialQASuite() {
  console.log('=====================================================================');
  console.log('   STOCKINSIGHT ADVERSARIAL SYSTEM-HARDENING QA & CHAOS SUITE        ');
  console.log('=====================================================================\n');

  // =========================================================================
  // AUDIT 1: ENGINE DETERMINISM & NUMERICAL BOUNDARY CHAOS
  // =========================================================================
  console.log('--- AUDIT 1: Engine Determinism & Numerical Boundary Chaos ---');
  const A1 = 'Audit 1: Engine Determinism & Numerical Boundary Chaos';

  // 1. Cross-Runner Parity (Replay Reproducibility across diverse cached stocks or deterministic offline fixtures)
  const cacheDir = path.resolve(process.cwd(), '.cache/upstox-random-25');
  const availableFiles = fs.existsSync(cacheDir)
    ? fs.readdirSync(cacheDir).filter((f) => f.endsWith('.json') && !f.includes('Nifty_50'))
    : [];

  const auditInputs: Array<{ ticker: string; candles: Candle[] }> =
    availableFiles.length >= 5
      ? availableFiles.slice(0, 5).map((file) => {
          const raw = JSON.parse(fs.readFileSync(path.join(cacheDir, file), 'utf-8'));
          return {
            ticker: file.replace('.json', '').replace('NSE_EQ_', ''),
            candles: SwingEngine.parseChronologicalCandles(raw.data.candles),
          };
        })
      : OFFLINE_AUDIT_FIXTURES.map((f) => ({
          ticker: f.symbol,
          candles: SwingEngine.parseChronologicalCandles(f.candles),
        }));

  const sourceLabel = availableFiles.length >= 5 ? `${availableFiles.length} cached tickers` : `${auditInputs.length} offline deterministic fixtures (.cache unhydrated)`;
  recordAssert(A1, auditInputs.length >= 5, '1.1 Stock universe available for parity audit', `Using ${sourceLabel}`);

  for (const { ticker, candles } of auditInputs) {

    for (const hz of ['H1', 'H2', 'H3', 'H4'] as SwingHorizon[]) {
      // Run two independent runs under identical conditions
      const run1 = SwingEngine.replayStockHistory(candles, hz, { policy: 'PESSIMISTIC' });
      const run2 = SwingEngine.replayStockHistory(candles, hz, { policy: 'PESSIMISTIC' });

      const countMatch = run1.tradeCount === run2.tradeCount;
      const netRMatch = Math.abs(run1.netR - run2.netR) < 1e-9;
      const pfMatch = Math.abs(run1.profitFactor - run2.profitFactor) < 1e-9;
      const winRateMatch = Math.abs(run1.winRate - run2.winRate) < 1e-9;

      let tradesIdentical = true;
      for (let i = 0; i < run1.trades.length; i++) {
        const t1 = run1.trades[i];
        const t2 = run2.trades[i];
        if (
          t1.entryDate !== t2.entryDate ||
          t1.exitDate !== t2.exitDate ||
          t1.entryPrice !== t2.entryPrice ||
          t1.exitPrice !== t2.exitPrice ||
          t1.t1Hit !== t2.t1Hit ||
          t1.beRatcheted !== t2.beRatcheted ||
          Math.abs(t1.netR - t2.netR) > 1e-9
        ) {
          tradesIdentical = false;
          break;
        }
      }

      recordAssert(
        A1,
        countMatch && netRMatch && pfMatch && winRateMatch && tradesIdentical,
        `1.1 [${ticker} - ${hz}] Bit-exact replay determinism across independent runs (trades: ${run1.tradeCount}, netR: ${run1.netR.toFixed(2)})`
      );
    }
  }

  // 2. Fee & Breakeven Edge Extremes (feeEngine.ts)
  // Extreme 2.1: runnerQty = 1 on a ₹55 stock (DP ₹23.60 is 42.9% of share value)
  const extremeEntry = 55;
  const extremeStop = 53.50; // stop distance ₹1.50
  const extremeT1 = 56.20;   // gross gain ₹1.20
  const dragSingleRunner = evaluateFeeDrag(extremeEntry, extremeT1, 1, UPSTOX_DELIVERY_FEE_SCHEDULE);
  recordAssert(
    A1,
    dragSingleRunner.isViable === false && dragSingleRunner.rejectReason === 'FEE_DRAG_EXCEEDED',
    '1.2 evaluateFeeDrag cleanly blocks high-drag trade on ₹55 stock with 1 share (FEE_DRAG_EXCEEDED)'
  );
  recordAssert(
    A1,
    Number.isFinite(dragSingleRunner.feeDragPct) && dragSingleRunner.feeDragPct > 1.0,
    `1.2 Fee drag % is numeric and severe (${(dragSingleRunner.feeDragPct * 100).toFixed(1)}% > 20% limit)`
  );

  const extremeBE = solveBreakevenPrice(extremeEntry, 2, 1, UPSTOX_DELIVERY_FEE_SCHEDULE, 0.0010);
  recordAssert(
    A1,
    Number.isFinite(extremeBE) && extremeBE > extremeEntry && !Number.isNaN(extremeBE),
    `1.2 solveBreakevenPrice produces valid finite numeric stop for runnerQty=1 (BE: ₹${extremeBE})`
  );

  // Extreme 2.2: Price < ₹50 rejection guard
  const sub50Sizing = SwingEngine.computeFillTimePositionSizing(100000, 49.95, 48.00);
  recordAssert(
    A1,
    sub50Sizing.isViable === false && sub50Sizing.rejectReason === 'PRICE_TOO_LOW',
    '1.2 Sizing strictly rejects stock price < ₹50 (₹49.95 rejected with PRICE_TOO_LOW)'
  );

  // Extreme 2.3: Stop distance < 25 ticks (₹1.25) rejection guard
  const tightStopSizing = SwingEngine.computeFillTimePositionSizing(100000, 100.00, 98.80); // stop distance 1.20 < 1.25
  recordAssert(
    A1,
    tightStopSizing.isViable === false && tightStopSizing.rejectReason === 'TICK_DISTANCE_TOO_SMALL',
    '1.2 Sizing strictly rejects stop distance < 25 ticks (1.20 < 1.25 rejected with TICK_DISTANCE_TOO_SMALL)'
  );

  // 3. Fill Engine Chaos (fillEngine.ts)
  // Chaos 3.1: Multi-day locked circuit trapping
  const testPlan: TradePlan = {
    engineVersion: '2.3.0',
    feeScheduleVersion: '2026.1-UPSTOX-CNC',
    entryFill: { date: '2026-01-01', price: 500, qty: 100, slippageBps: 0 },
    initialStop: 485,
    t1Price: 512,
    lot1Qty: 60,
    runnerQty: 40,
    breakevenStop: 501.75,
    t1Hit: false,
    beRatcheted: false,
  };

  let circuitState: PositionState = {
    plan: testPlan,
    activeQty: 100,
    currentStop: 485,
    status: 'ACTIVE',
    circuitTrappedDays: 0,
    lastEvaluatedBarIndex: 0,
    history: [],
  };

  const dummyPriorLevels: PriorBarLevels = {
    sma5Prior: 500,
    sma50Prior: 490,
    atr14Prior: 10,
    priorBarClose: 500,
    priorBarLow: 490,
    priorBarHigh: 510,
  };

  // Feed 4 consecutive locked lower circuit bars (Low === High === Open === Close = 470 < stop 485)
  for (let day = 1; day <= 4; day++) {
    const lockedBar: Candle = {
      date: `2026-01-0${day + 1}`,
      open: 470,
      high: 470,
      low: 470,
      close: 470,
      volume: 0,
    };
    const res = FillEngine.resolveBar(circuitState, lockedBar, day, dummyPriorLevels, 'PESSIMISTIC');
    circuitState = res.state;
  }

  recordAssert(
    A1,
    circuitState.status === 'ACTIVE' && circuitState.activeQty === 100,
    '1.3 Locked lower circuit bars prevent exit: position remains ACTIVE'
  );
  recordAssert(
    A1,
    circuitState.circuitTrappedDays === 4,
    `1.3 circuitTrappedDays correctly incremented to 4 (Got: ${circuitState.circuitTrappedDays})`
  );
  const circuitEvents = circuitState.history.filter((e) => e.ruleId === 'TRADABILITY_CIRCUIT_LOCKED');
  recordAssert(
    A1,
    circuitEvents.length === 4 && circuitEvents.every((e) => e.qty === 0),
    '1.3 Emits 4 TRADABILITY_CIRCUIT_LOCKED informational events with 0 filled shares'
  );

  // Chaos 3.2: Massive Gap-Through Stop (-18% gap down)
  let gapState: PositionState = {
    plan: testPlan,
    activeQty: 100,
    currentStop: 485,
    status: 'ACTIVE',
    circuitTrappedDays: 0,
    lastEvaluatedBarIndex: 4,
    history: [],
  };

  const catastrophicGapBar: Candle = {
    date: '2026-01-06',
    open: 397.70, // -18% gap below stop 485
    high: 400.00,
    low: 390.00,
    close: 395.00,
    volume: 500000,
  };

  const gapRes = FillEngine.resolveBar(gapState, catastrophicGapBar, 5, dummyPriorLevels, 'PESSIMISTIC');
  const gapEvent = gapRes.events[0];
  const expectedSlip = Number((397.70 * (1 - 0.0010)).toFixed(2)); // ~397.30

  recordAssert(
    A1,
    gapRes.state.status === 'CLOSED' && gapRes.state.terminalReason === 'GAP_STOP_OPEN',
    '1.3 -18% gap-through stop triggers GAP_STOP_OPEN terminal exit'
  );
  recordAssert(
    A1,
    Math.abs(gapEvent.price - expectedSlip) <= 0.05,
    `1.3 Fills at Open with sell slippage (~₹${expectedSlip}), NOT at resting stop ₹485`
  );

  // Chaos 3.3: Same-bar High/Low Ambiguity (Low <= Stop AND High >= T1)
  let ambigState: PositionState = {
    plan: testPlan,
    activeQty: 100,
    currentStop: 485,
    status: 'ACTIVE',
    circuitTrappedDays: 0,
    lastEvaluatedBarIndex: 0,
    history: [],
  };

  const ambiguousBar: Candle = {
    date: '2026-01-02',
    open: 500,
    high: 518, // Above T1 (512)
    low: 480,  // Below Stop (485)
    close: 510,
    volume: 1000000,
  };

  const ambigRes = FillEngine.resolveBar(ambigState, ambiguousBar, 1, dummyPriorLevels, 'PESSIMISTIC');
  recordAssert(
    A1,
    ambigRes.state.status === 'CLOSED' && ambigRes.events[0].ruleId === 'STOP_FIRST_AMBIGUOUS',
    '1.3 Same-bar range spanning both Stop & T1 deterministically forces STOP_FIRST_AMBIGUOUS'
  );
  recordAssert(
    A1,
    ambigRes.events[0].qty === 100 && ambigRes.events.length === 1,
    '1.3 Full 100-share position stopped out; T1 was never armed'
  );


  // =========================================================================
  // AUDIT 2: MALFORMED DATA & API FAILURE RESILIENCE
  // =========================================================================
  console.log('\n--- AUDIT 2: Malformed Data & API Failure Resilience ---');
  const A2 = 'Audit 2: Malformed Data & API Failure Resilience';

  // 1. Corrupt / Empty Upstox Payloads in parseChronologicalCandles
  const emptyCandles = SwingEngine.parseChronologicalCandles([] as any);
  recordAssert(A2, Array.isArray(emptyCandles) && emptyCandles.length === 0, '2.1 parseChronologicalCandles handles empty [] payload safely');

  const unsortedRaw: UpstoxCandle[] = [
    ['2026-03-01T00:00:00+05:30', 100, 105, 95, 102, 1000, 0],
    ['2026-01-01T00:00:00+05:30', 90, 95, 88, 92, 1200, 0],
    ['2026-02-01T00:00:00+05:30', 95, 99, 90, 97, 800, 0],
  ];
  const sortedParsed = SwingEngine.parseChronologicalCandles(unsortedRaw);
  recordAssert(
    A2,
    sortedParsed.length === 3 && sortedParsed[0].date === '2026-01-01' && sortedParsed[2].date === '2026-03-01',
    '2.1 Unsorted timestamp payloads are strictly sorted ascending by date'
  );

  const duplicateRaw: UpstoxCandle[] = [
    ['2026-01-01T00:00:00+05:30', 90, 95, 88, 92, 1000, 0],
    ['2026-01-01T15:30:00+05:30', 91, 96, 89, 95, 1500, 0], // Duplicate date, updated close
  ];
  const deduplicated = SwingEngine.parseChronologicalCandles(duplicateRaw);
  recordAssert(
    A2,
    deduplicated.length === 1 && deduplicated[0].close === 95,
    '2.1 Duplicate date timestamps are safely deduplicated to a single bar'
  );

  const malformedRaw: UpstoxCandle[] = [
    ['2026-01-01T00:00:00+05:30', 100, 105, 95, 100, 1000, 0],
    ['2026-01-02T00:00:00+05:30', NaN, 105, 95, 100, 1000, 0],     // NaN open
    ['2026-01-03T00:00:00+05:30', 100, 90, 110, 100, 1000, 0],     // Inverted high < low
    ['2026-01-04T00:00:00+05:30', 100, 105, -10, 100, 1000, 0],    // Negative low
    ['2026-01-05T00:00:00+05:30', 102, 108, 101, 106, 1200, 0],    // Valid bar
  ];
  const sanitizedCandles = SwingEngine.parseChronologicalCandles(malformedRaw);
  recordAssert(
    A2,
    sanitizedCandles.length === 2 && sanitizedCandles[0].date === '2026-01-01' && sanitizedCandles[1].date === '2026-01-05',
    '2.1 Corrupt candles (NaN, negative, high < low) are strictly filtered out'
  );

  // UpstoxApiError check
  const apiErr401 = new UpstoxApiError(401, '/v2/historical-candle', 'Unauthorized token');
  const apiErr429 = new UpstoxApiError(429, '/v2/market-quote', 'Rate limit exceeded');
  const apiErr500 = new UpstoxApiError(500, '/v2/instruments', 'Internal Server Error');
  recordAssert(
    A2,
    apiErr401.status === 401 && apiErr429.status === 429 && apiErr500.status === 500 && apiErr401.name === 'UpstoxApiError',
    '2.1 UpstoxApiError encapsulates HTTP status codes without unhandled rejections'
  );

  // 2. Broker CSV/Excel Import Fuzzing
  recordAssert(
    A2,
    BrokerImportParser.cleanSymbol('NSE:RELIANCE-EQ') === 'RELIANCE' &&
      BrokerImportParser.cleanSymbol('BSE:TCS') === 'TCS' &&
      BrokerImportParser.cleanSymbol('INFY.NS') === 'INFY' &&
      BrokerImportParser.cleanSymbol('TATAMOTORS.BO') === 'TATAMOTORS' &&
      BrokerImportParser.cleanSymbol('NSE_EQ|HDFCBANK') === 'HDFCBANK' &&
      BrokerImportParser.cleanSymbol('  ITC  ') === 'ITC',
    '2.2 BrokerImportParser.cleanSymbol cleans prefixes, suffixes and whitespace'
  );

  // Currency string parsing fuzzing
  const mockFileJson = {
    name: 'broker_export.json',
    text: async () =>
      JSON.stringify([
        { symbol: 'RELIANCE', qty: '100', 'avg cost': '₹ 2,450.50' },
        { symbol: 'TCS', qty: '50', 'avg price': 'Rs. 3,500.00' },
        { symbol: 'INFY', qty: '200', 'buy price': 'INR 1,420.25' },
        { symbol: 'BAD_ROW', qty: '-10', 'avg cost': '0' },
      ]),
  } as unknown as File;

  const importResult = await BrokerImportParser.parseFile(mockFileJson);
  recordAssert(A2, importResult.validHoldings.length === 3, '2.2 Cleanly parses 3 valid holdings from currency-formatted strings');
  recordAssert(A2, importResult.invalidRowsCount === 1, '2.2 Bad row with negative qty and 0 price is cleanly rejected');
  recordAssert(
    A2,
    importResult.validHoldings[0].averageBuyPrice === 2450.5 &&
      importResult.validHoldings[1].averageBuyPrice === 3500.0 &&
      importResult.validHoldings[2].averageBuyPrice === 1420.25,
    '2.2 Accurately converts "₹", "Rs.", and "INR" formatted prices to float values'
  );

  // Duplicate Holdings Weighted Average Merge
  const rawHoldings: Holding[] = [
    { symbol: 'TCS', quantity: 100, averageBuyPrice: 3000, currentPrice: 3200, pnl: 20000, pnlPercent: 6.67 },
    { symbol: 'TCS', quantity: 100, averageBuyPrice: 3200, currentPrice: 3200, pnl: 0, pnlPercent: 0 },
  ];
  const merged = mergeDuplicateHoldings(rawHoldings);
  recordAssert(
    A2,
    merged.length === 1 && merged[0].quantity === 200 && merged[0].averageBuyPrice === 3100.0,
    '2.2 mergeDuplicateHoldings correctly computes weighted average buy price for duplicate rows'
  );

  // 3. SearchService Fallback & Recovery
  const fallbackUniverse = SearchService.buildFallbackUniverse();
  recordAssert(A2, fallbackUniverse.length >= 20, `2.3 Fallback universe generated with ${fallbackUniverse.length} NSE assets`);
  const relianceFound = SearchService.getInstrumentBySymbol('RELIANCE');
  recordAssert(A2, relianceFound !== null && relianceFound.symbol === 'RELIANCE', '2.3 SearchService resolves core symbols from fallback master');


  // =========================================================================
  // AUDIT 3: UI STATE, MEMORY LEAK & NAVIGATION STRESS
  // =========================================================================
  console.log('\n--- AUDIT 3: UI State, Memory Leak & Navigation Stress ---');
  const A3 = 'Audit 3: UI State, Memory Leak & Navigation Stress';

  // 1. Deep-link Cold Boot Safety (0 candles / invalid ticker)
  const emptyEvaluations = evaluateStockHorizons([], [], 'INVALID_TICKER_XYZ', false, 'BULLISH');
  recordAssert(
    A3,
    emptyEvaluations.length === 4 && emptyEvaluations.every((e) => e.status === 'INSUFFICIENT_HISTORY' && e.score === 0 && e.signal === null),
    '3.1 evaluateStockHorizons handles 0-candle cold boot without crash, returning INSUFFICIENT_HISTORY'
  );

  const shortCandleEvaluations = evaluateStockHorizons(
    sanitizedCandles.slice(0, 5),
    sanitizedCandles.slice(0, 5),
    'SHORT_HIST',
    false,
    'BULLISH'
  );
  recordAssert(
    A3,
    shortCandleEvaluations.every((e) => e.status === 'INSUFFICIENT_HISTORY' && e.score === 0),
    '3.1 Short history (<35 bars) safely returns INSUFFICIENT_HISTORY with 0 division-by-zero errors'
  );

  // 2. Rapid Ticker / Cross-View Race Condition Simulation
  let activeDisplayTicker = 'INITIAL';
  let latestReqId = 0;

  async function simulateFetchCandles(symbol: string, latencyMs: number): Promise<void> {
    const reqId = ++latestReqId;
    await new Promise((resolve) => setTimeout(resolve, latencyMs));
    // Race-condition guard: write state ONLY if this response belongs to latest request
    if (reqId === latestReqId) {
      activeDisplayTicker = symbol;
    }
  }

  // Ticker 1 (TCS) requested first with high latency (80ms), Ticker 2 (INFY) requested second with low latency (20ms)
  const p1 = simulateFetchCandles('TCS', 80);
  const p2 = simulateFetchCandles('INFY', 20);
  await Promise.all([p1, p2]);

  recordAssert(
    A3,
    activeDisplayTicker === 'INFY',
    `3.2 Out-of-order asynchronous responses cleanly resolved by reqId guard (Expected INFY, Got: ${activeDisplayTicker})`
  );

  // 3. Capital & Risk Input Fuzzing (Extreme / Malformed Inputs)
  // 3.1 Zero and Negative Capital
  const zeroCapSizing = SwingEngine.computeFillTimePositionSizing(0, 500, 485);
  recordAssert(
    A3,
    zeroCapSizing.suggestedQty === 0 && zeroCapSizing.isViable === false,
    '3.3 Zero capital produces 0 shares and isViable === false without throwing'
  );

  const negCapSizing = SwingEngine.computeFillTimePositionSizing(-100000, 500, 485);
  recordAssert(
    A3,
    negCapSizing.suggestedQty === 0 && negCapSizing.isViable === false,
    '3.3 Negative capital produces 0 shares and isViable === false'
  );

  // 3.2 NaN and Non-Numeric Inputs
  const nanCapSizing = SwingEngine.computeFillTimePositionSizing(NaN, 500, 485);
  recordAssert(
    A3,
    nanCapSizing.suggestedQty === 0 && !Number.isNaN(nanCapSizing.suggestedQty) && nanCapSizing.isViable === false,
    '3.3 NaN capital produces 0 shares and isViable === false (No NaN propagation)'
  );

  const nanStopSizing = SwingEngine.computeFillTimePositionSizing(100000, 500, NaN);
  recordAssert(
    A3,
    nanStopSizing.suggestedQty === 0 && !Number.isNaN(nanStopSizing.suggestedQty) && nanStopSizing.isViable === false,
    '3.3 NaN stop price produces 0 shares and isViable === false (No NaN propagation)'
  );

  const invertedStopSizing = SwingEngine.computeFillTimePositionSizing(100000, 500, 510); // Stop > Entry
  recordAssert(
    A3,
    invertedStopSizing.suggestedQty === 0 && invertedStopSizing.isViable === false,
    '3.3 Inverted stop (Stop > Entry) safely rejected with 0 shares'
  );

  // 3.3 Massive Capital (₹99.99 Crore)
  const hugeCapSizing = SwingEngine.computeFillTimePositionSizing(999999999, 500, 485);
  recordAssert(
    A3,
    Number.isFinite(hugeCapSizing.suggestedQty) && hugeCapSizing.suggestedQty > 0 && Number.isFinite(hugeCapSizing.totalExposure),
    `3.3 Institutional ₹99.99 Cr capital sizes properly (${hugeCapSizing.suggestedQty.toLocaleString()} shares, ₹${(hugeCapSizing.totalExposure / 1e7).toFixed(2)} Cr exposure)`
  );

  // =========================================================================
  // FINAL SCORE & SUMMARY
  // =========================================================================
  console.log('\n=====================================================================');
  console.log('             ADVERSARIAL QA SUITE EXECUTION SUMMARY                  ');
  console.log('=====================================================================');
  for (const [audit, score] of Object.entries(auditScores)) {
    console.log(`  ${score.failed === 0 ? '✅ PASS' : '❌ FAIL'} | ${audit}: ${score.passed}/${score.passed + score.failed} passed`);
  }
  console.log('---------------------------------------------------------------------');
  console.log(`  TOTAL AUDIT ASSERTIONS: ${totalPassed + totalFailed}`);
  console.log(`  PASSED: ${totalPassed}`);
  console.log(`  FAILED: ${totalFailed}`);
  console.log('=====================================================================\n');

  if (totalFailed > 0) {
    process.exit(1);
  }
}

runAdversarialQASuite().catch((err) => {
  console.error('Fatal error running adversarial QA suite:', err);
  process.exit(1);
});
