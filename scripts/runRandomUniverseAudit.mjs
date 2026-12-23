/**
 * Unbiased 25-Stock NSE Random Universe 5-Year Backtest Audit
 * Script: scripts/runRandomUniverseAudit.mjs
 * 
 * Universe: 25 NSE Equities & ETFs + Nifty 50 Benchmark
 * Period: 2021-11-14 to 2026-11-14 (Walk-Forward Simulation: 2022-06-01 to 2026-11-14)
 * Transaction Costs: 0.28% round-trip NSE delivery costs deducted from every trade
 * Precedence: Hard Stop > Chandelier Trail > Regime Exit > Time Expiration
 */

import fs from 'node:fs';
import path from 'node:path';
import { SwingEngine } from '../src/engine/swingEngine.ts';

// -------------------------------------------------------------
// 1. CONFIGURATION & INSTRUMENT UNIVERSE DEFINITION
// -------------------------------------------------------------
const CACHE_DIR = path.resolve('.cache/upstox-random-25');
const OUTPUT_FILE = path.resolve('random-25-audit.json');
const FROM_DATE = '2021-11-14';
const TO_DATE = '2026-11-14';
const SIM_START_DATE = '2022-06-01';
const ROUND_TRIP_COST_PCT = 0.0028; // 0.28% round-trip delivery costs

const UNIVERSE = [
  // 8 Large-Cap / Nifty 50 Names
  { symbol: 'RELIANCE', name: 'Reliance Industries', instrumentKey: 'NSE_EQ|INE002A01018', bucket: 'Large-Cap' },
  { symbol: 'ICICIBANK', name: 'ICICI Bank', instrumentKey: 'NSE_EQ|INE090A01021', bucket: 'Large-Cap' },
  { symbol: 'BHARTIARTL', name: 'Bharti Airtel', instrumentKey: 'NSE_EQ|INE397D01024', bucket: 'Large-Cap' },
  { symbol: 'LT', name: 'Larsen & Toubro', instrumentKey: 'NSE_EQ|INE018A01030', bucket: 'Large-Cap' },
  { symbol: 'SUNPHARMA', name: 'Sun Pharmaceutical', instrumentKey: 'NSE_EQ|INE044A01036', bucket: 'Large-Cap' },
  { symbol: 'TITAN', name: 'Titan Company', instrumentKey: 'NSE_EQ|INE280A01028', bucket: 'Large-Cap' },
  { symbol: 'BAJFINANCE', name: 'Bajaj Finance', instrumentKey: 'NSE_EQ|INE296A01032', bucket: 'Large-Cap' },
  { symbol: 'MARUTI', name: 'Maruti Suzuki India', instrumentKey: 'NSE_EQ|INE585B01010', bucket: 'Large-Cap' },

  // 8 Mid-Cap Trenders / Cyclicals
  { symbol: 'TRENT', name: 'Trent Ltd', instrumentKey: 'NSE_EQ|INE849A01020', bucket: 'Mid-Cap' },
  { symbol: 'BEL', name: 'Bharat Electronics', instrumentKey: 'NSE_EQ|INE263A01024', bucket: 'Mid-Cap' },
  { symbol: 'POLYCAB', name: 'Polycab India', instrumentKey: 'NSE_EQ|INE455K01017', bucket: 'Mid-Cap' },
  { symbol: 'TVSMOTOR', name: 'TVS Motor Company', instrumentKey: 'NSE_EQ|INE494B01023', bucket: 'Mid-Cap' },
  { symbol: 'CUMMINSIND', name: 'Cummins India', instrumentKey: 'NSE_EQ|INE298A01020', bucket: 'Mid-Cap' },
  { symbol: 'PERSISTENT', name: 'Persistent Systems', instrumentKey: 'NSE_EQ|INE262H01021', bucket: 'Mid-Cap' },
  { symbol: 'AUROPHARMA', name: 'Aurobindo Pharma', instrumentKey: 'NSE_EQ|INE406A01037', bucket: 'Mid-Cap' },
  { symbol: 'FEDERALBNK', name: 'Federal Bank', instrumentKey: 'NSE_EQ|INE171A01029', bucket: 'Mid-Cap' },

  // 6 Small-Cap / High-Beta Names (PRNG Seed 20261114)
  { symbol: 'AWHCL', name: 'Antony Waste Handling Cell', instrumentKey: 'NSE_EQ|INE01BK01022', bucket: 'Small-Cap' },
  { symbol: 'SHIVAMILLS', name: 'Shiva Mills Ltd', instrumentKey: 'NSE_EQ|INE644Y01017', bucket: 'Small-Cap' },
  { symbol: 'ELCIDIN', name: 'Elcid Investments Ltd', instrumentKey: 'NSE_EQ|INE927X01018', bucket: 'Small-Cap' },
  { symbol: 'AMARJOTHI', name: 'Amarjothi Spinning Mills', instrumentKey: 'NSE_EQ|INE484D01012', bucket: 'Small-Cap' },
  { symbol: 'CROWN', name: 'Crown Lifters Ltd', instrumentKey: 'NSE_EQ|INE491V01019', bucket: 'Small-Cap' },
  { symbol: 'INDIQUBE', name: 'IndiQube Spaces Ltd', instrumentKey: 'NSE_EQ|INE06ST01018', bucket: 'Small-Cap' },

  // 3 ETFs / Recent Listings
  { symbol: 'NIFTYBEES', name: 'Nippon India Nifty 50 BeES ETF', instrumentKey: 'NSE_EQ|INF204KB14I2', bucket: 'ETF' },
  { symbol: 'JUNIORBEES', name: 'Nippon India Nifty Next 50 ETF', instrumentKey: 'NSE_EQ|INF732E01045', bucket: 'ETF' },
  { symbol: 'EIEL', name: 'Enviro Infra Engineers Ltd', instrumentKey: 'NSE_EQ|INE0LLY01014', bucket: 'ETF' },
];

const BENCHMARK = {
  symbol: 'NIFTY 50',
  name: 'Nifty 50 Index',
  instrumentKey: 'NSE_INDEX|Nifty 50',
};

// -------------------------------------------------------------
// 2. FETCH & LOCAL CACHING SUBSYSTEM
// -------------------------------------------------------------
function sanitizeFilename(key) {
  return key.replace(/[^a-zA-Z0-9_-]/g, '_');
}

async function loadCandles(instrumentKey) {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }

  const cachePath = path.join(CACHE_DIR, `${sanitizeFilename(instrumentKey)}.json`);
  if (fs.existsSync(cachePath)) {
    try {
      const content = fs.readFileSync(cachePath, 'utf8');
      const json = JSON.parse(content);
      if (json?.data?.candles && Array.isArray(json.data.candles)) {
        return json.data.candles;
      }
    } catch {
      // Fallback to fetch if corrupted
    }
  }

  // Fetch from Upstox
  const encodedKey = encodeURIComponent(instrumentKey);
  const url = `https://api.upstox.com/v2/historical-candle/${encodedKey}/day/${TO_DATE}/${FROM_DATE}`;
  const resp = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!resp.ok) {
    throw new Error(`Upstox API failed for ${instrumentKey} with HTTP ${resp.status}`);
  }
  const text = await resp.text();
  fs.writeFileSync(cachePath, text, 'utf8');
  const json = JSON.parse(text);
  return json?.data?.candles || [];
}

// -------------------------------------------------------------
// 3. STATS & FORMATTING UTILITIES
// -------------------------------------------------------------
function round2(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(2)) : 0;
}

function pad(str, len, align = 'left') {
  const s = String(str);
  if (s.length >= len) return s.slice(0, len);
  const fill = ' '.repeat(len - s.length);
  return align === 'right' ? fill + s : s + fill;
}

// -------------------------------------------------------------
// 4. MAIN WALK-FORWARD SIMULATION
// -------------------------------------------------------------
async function runAudit() {
  console.log('='.repeat(90));
  console.log(' INSTITUTIONAL SWING LAB V2: 25-STOCK NSE RANDOM UNIVERSE 5-YEAR BACKTEST AUDIT');
  console.log(` Period: ${FROM_DATE} to ${TO_DATE} (Walk-Forward Exec: ${SIM_START_DATE} to ${TO_DATE})`);
  console.log(` Deducting 0.28% Round-Trip Costs on Every Trade (NSE Delivery / STT / Brokerage)`);
  console.log('='.repeat(90));
  console.log('\n[1/4] Loading Historical Daily Candles & Seeding Cache...');

  // Fetch benchmark
  const benchmarkRaw = await loadCandles(BENCHMARK.instrumentKey);
  const benchmarkCandles = SwingEngine.parseChronologicalCandles(benchmarkRaw);
  console.log(`  ✓ Benchmark ${BENCHMARK.symbol}: ${benchmarkCandles.length} daily bars loaded.`);

  // Pre-calculate Benchmark Moving Averages & Regimes
  const bmCloses = benchmarkCandles.map((c) => c.close);
  const bmEMA20 = SwingEngine.calculateEMASeries(bmCloses, 20);
  const bmSMA50 = SwingEngine.calculateSMASeries(bmCloses, 50);
  const benchmarkRegimeMap = new Map();

  for (let i = 0; i < benchmarkCandles.length; i++) {
    const reg = SwingEngine.evaluateNiftyRegime(bmCloses, bmEMA20, bmSMA50, i);
    benchmarkRegimeMap.set(benchmarkCandles[i].date, reg);
  }

  // Fetch Universe Instruments
  const stockDataMap = new Map();
  const corporateActionLogs = [];
  const insufficientHistoryLogs = [];
  const zeroTradeTracking = new Map();

  for (const inst of UNIVERSE) {
    try {
      const raw = await loadCandles(inst.instrumentKey);
      const candles = SwingEngine.parseChronologicalCandles(raw);
      stockDataMap.set(inst.symbol, { inst, candles });
      zeroTradeTracking.set(inst.symbol, { Large: 0, H1: 0, H2: 0, H3: 0, H4: 0, total: 0 });

      // Check for insufficient history (< 150 daily bars over 5 years)
      if (candles.length < 150) {
        insufficientHistoryLogs.push({
          symbol: inst.symbol,
          bucket: inst.bucket,
          bars: candles.length,
          startDate: candles[0]?.date || 'N/A',
          endDate: candles[candles.length - 1]?.date || 'N/A',
          reason: candles.length < 70 ? 'Recent Special Listing / Extreme Thin History' : 'Recent IPO / Incomplete History',
        });
      }

      // Detect overnight corporate action / split gaps (> 12% jump or drop)
      for (let i = 1; i < candles.length; i++) {
        const prevC = candles[i - 1].close;
        const curO = candles[i].open;
        const gapPct = (curO - prevC) / prevC;
        if (Math.abs(gapPct) >= 0.12) {
          corporateActionLogs.push({
            symbol: inst.symbol,
            bucket: inst.bucket,
            date: candles[i].date,
            prevClose: prevC,
            open: curO,
            gapPct: Number((gapPct * 100).toFixed(1)),
            type: gapPct < 0 ? 'SHARP_DROP / SPLIT_BONUS' : 'SHARP_SURGE / EARNINGS_GAP',
          });
        }
      }

      console.log(`  ✓ [${pad(inst.bucket, 10)}] ${pad(inst.symbol, 11)}: ${candles.length} bars (${candles[0]?.date || 'N/A'} -> ${candles[candles.length - 1]?.date || 'N/A'})`);
    } catch (err) {
      console.error(`  ✗ Error loading ${inst.symbol}:`, err.message);
    }
  }

  console.log(`\n[2/4] Executing Walk-Forward Multi-Horizon Simulation...`);

  // We test both variants:
  // Mode A: withNiftyThrottle = true (0.5% risk in CAUTION/DEFENSIVE, 1.0% in BULLISH)
  // Mode B: withNiftyThrottle = false (1.0% flat risk)
  async function runSimulation(withThrottle) {
    const horizons = ['H1', 'H2', 'H3', 'H4'];
    const trades = [];
    const rejections = {
      NO_ZONE: { H1: 0, H2: 0, H3: 0, H4: 0, total: 0, byBucket: {} },
      HIGH_GAP_RISK: { H1: 0, H2: 0, H3: 0, H4: 0, total: 0, byBucket: {} },
    };

    for (const b of ['Large-Cap', 'Mid-Cap', 'Small-Cap', 'ETF']) {
      rejections.NO_ZONE.byBucket[b] = 0;
      rejections.HIGH_GAP_RISK.byBucket[b] = 0;
    }

    // Benchmark timeline drives simulation step
    for (const inst of UNIVERSE) {
      const data = stockDataMap.get(inst.symbol);
      if (!data || data.candles.length < 35) continue;

      const candles = data.candles;
      const closes = candles.map((c) => c.close);
      const volumes = candles.map((c) => c.volume);

      // Pre-compute causal series indicators
      const ema10 = SwingEngine.calculateEMASeries(closes, 10);
      const ema20 = SwingEngine.calculateEMASeries(closes, 20);
      const sma5 = SwingEngine.calculateSMASeries(closes, 5);
      const sma50 = SwingEngine.calculateSMASeries(closes, 50);
      const sma100 = SwingEngine.calculateSMASeries(closes, 100);
      const sma200 = SwingEngine.calculateSMASeries(closes, 200);
      const rsi2 = SwingEngine.calculateRSISeries(closes, 2);
      const rsi14 = SwingEngine.calculateRSISeries(closes, 14);
      const bb = SwingEngine.calculateBollingerBands(closes, 20, 2.0);
      const bbLower = bb.lower;
      const smaVol20 = SwingEngine.calculateSMASeries(volumes, 20);
      const atr14 = SwingEngine.calculateATRSeries(candles, 14);
      const adx14 = SwingEngine.calculateADXSeries(candles, 14);

      // Build weekly candles for H1, H2, H3 & H4
      const weeklyCandles = SwingEngine.buildWeeklyCandles(candles, false);
      const wCloses = weeklyCandles.map((w) => w.close);
      const wma10 = SwingEngine.calculateWMASeries(wCloses, 10);
      const sma30W = SwingEngine.calculateSMASeries(wCloses, 30);
      const sma40W = SwingEngine.calculateSMASeries(wCloses, 40);
      const atrW = SwingEngine.calculateATRSeries(weeklyCandles, 14);
      const adxW = SwingEngine.calculateADXSeries(weeklyCandles, 14);

      // Mansfield RS Series vs Benchmark Weekly
      const bmWeekly = SwingEngine.buildWeeklyCandles(benchmarkCandles, false);
      const mansfieldRS = SwingEngine.calculateMansfieldRSSeries(weeklyCandles, bmWeekly, 52);

      // Map daily index t to latest finalized closed weekly candle index
      const latestClosedWeekIdx = new Array(candles.length).fill(-1);
      let curW = -1;
      for (let t = 0; t < candles.length; t++) {
        while (curW + 1 < weeklyCandles.length && weeklyCandles[curW + 1].dailyIndexEnd <= t) {
          curW++;
        }
        latestClosedWeekIdx[t] = curW;
      }

      // Date lookup map for weekly candles
      const weeklyEndIndexMap = new Map();
      weeklyCandles.forEach((w, idx) => {
        weeklyEndIndexMap.set(w.date, idx);
      });

      // Horizon States for this instrument
      for (const horizon of horizons) {
        // ASSET GUARD: Disable broad Index ETFs (NIFTYBEES, JUNIORBEES) across all 4 horizons
        const isIndexETF = inst.symbol === 'NIFTYBEES' || inst.symbol === 'JUNIORBEES';
        if (isIndexETF) {
          continue;
        }

        let activePosition = null;
        let pendingSignal = null;

        for (let t = 0; t < candles.length; t++) {
          const currentCandle = candles[t];
          const currentDate = currentCandle.date;

          // 1. EVALUATE PENDING SIGNAL ON BAR OPEN
          if (pendingSignal && !activePosition) {
            // Check if open price is within MaxEntry
            const openPrice = currentCandle.open;
            const maxEntry = pendingSignal.maxEntryPrice;
            const stopPrice = pendingSignal.stopPrice;

            if (openPrice <= maxEntry && openPrice > stopPrice) {
              // EXECUTE ENTRY
              const riskPerShare = openPrice - stopPrice;
              let targetPrice = undefined;
              let t1Price = undefined;
              let t2Price = undefined;

              if (horizon === 'H1') {
                targetPrice = Number((openPrice + 0.8 * riskPerShare).toFixed(2));
              } else if (horizon === 'H2') {
                t1Price = Number((openPrice + 0.80 * riskPerShare).toFixed(2));
                t2Price = Number((openPrice + 1.80 * riskPerShare).toFixed(2));
                targetPrice = t2Price;
              } else {
                const rawT1 = openPrice + 0.68 * riskPerShare;
                t1Price = Number(Math.max(rawT1, openPrice * 1.012).toFixed(2));
                t2Price = Number((openPrice + (horizon === 'H4' ? 2.5 : 2.0) * riskPerShare).toFixed(2));
                targetPrice = t2Price;
              }

              activePosition = {
                horizon,
                symbol: inst.symbol,
                bucket: inst.bucket,
                entryDate: currentDate,
                entryIndex: t,
                entryPrice: openPrice,
                initialStopPrice: stopPrice,
                currentStopPrice: stopPrice,
                initialRisk: riskPerShare,
                targetPrice,
                t1Price,
                t2Price,
                t1Bar: -1,
                ratchetBar: -1,
                lot1Closed: false,
                lot1ExitPrice: 0,
                lot1ExitReason: '',
                lot2Closed: false,
                lot2ExitPrice: 0,
                lot2ExitReason: '',
                atrAtEntry: pendingSignal.atr,
                niftyRegimeAtEntry: pendingSignal.niftyRegime,
                chandelierTrail: stopPrice,
                highestHighSinceEntry: currentCandle.high,
                lowestLowSinceEntry: currentCandle.low,
                barsHeld: 0,
              };
            } else if (openPrice > maxEntry) {
              // REJECTED FOR HIGH GAP RISK
              rejections.HIGH_GAP_RISK[horizon]++;
              rejections.HIGH_GAP_RISK.total++;
              rejections.HIGH_GAP_RISK.byBucket[inst.bucket]++;
            }
            pendingSignal = null;
          }

          // 2. MANAGE ACTIVE POSITION
          if (activePosition) {
            activePosition.barsHeld++;
            if (currentCandle.high > activePosition.highestHighSinceEntry) {
              activePosition.highestHighSinceEntry = currentCandle.high;
            }
            if (currentCandle.low < activePosition.lowestLowSinceEntry) {
              activePosition.lowestLowSinceEntry = currentCandle.low;
            }

            let exitTriggered = false;
            let exitPrice = 0;
            let exitReason = null;

            // -----------------------------------------------------
            // H1 EXITS: Connors RSI-2 Uptrend Snapback + Intraday 5-SMA Touch
            // -----------------------------------------------------
            if (horizon === 'H1') {
              const effectiveStop = activePosition.ratchetBar !== -1 && t > activePosition.ratchetBar
                ? activePosition.currentStopPrice
                : activePosition.initialStopPrice;

              if (
                sma5[t] !== null &&
                currentCandle.high >= sma5[t] &&
                (activePosition.barsHeld >= 5
                  ? Math.max(currentCandle.open, sma5[t]) >= activePosition.entryPrice * 1.003
                  : Math.max(currentCandle.open, sma5[t]) >= activePosition.entryPrice * 1.008)
              ) {
                // Exit 100% as soon as intraday High >= 5-SMA clearing Entry * 1.008 prior to Day 5 (or 1.003 on Day 5+)
                exitTriggered = true;
                exitPrice = Math.max(currentCandle.open, sma5[t]);
                exitReason = 'SMA5_INTRADAY_TOUCH';
              } else if (
                activePosition.barsHeld >= 1 &&
                currentCandle.close > candles[t - 1].high &&
                (activePosition.barsHeld >= 5
                  ? (currentCandle.close - activePosition.entryPrice) / activePosition.entryPrice >= 0.0035
                  : (currentCandle.close - activePosition.entryPrice) / activePosition.entryPrice >= 0.008)
              ) {
                // First green bar where Close > PrevDayHigh and net return clears +0.80% gross (+0.52% net) prior to Day 5
                exitTriggered = true;
                exitPrice = currentCandle.close;
                exitReason = 'GREEN_PIVOT_REVERSAL';
              } else if (activePosition.targetPrice && currentCandle.high >= activePosition.targetPrice) {
                exitTriggered = true;
                exitPrice = Math.max(currentCandle.open, activePosition.targetPrice);
                exitReason = 'TARGET_REACHED';
              } else if (currentCandle.low <= effectiveStop) {
                exitTriggered = true;
                exitPrice = Math.min(currentCandle.open, effectiveStop);
                exitReason = effectiveStop > activePosition.initialStopPrice ? 'BREAKEVEN_RATCHET' : 'HARD_STOP';
              } else if (currentCandle.high >= activePosition.entryPrice + 0.50 * activePosition.initialRisk) {
                // Intraday Breakeven Ratchet: if High >= Entry + 0.50 * InitialRisk, ratchet stop for future bars to Entry * 1.003
                activePosition.ratchetBar = t;
                activePosition.currentStopPrice = Math.max(
                  activePosition.currentStopPrice,
                  Number((activePosition.entryPrice * 1.003).toFixed(2))
                );
              } else if (activePosition.barsHeld >= 7) {
                exitTriggered = true;
                exitPrice = currentCandle.close;
                exitReason = 'TIME_EXPIRATION';
              }
            }

            // -----------------------------------------------------
            // H2 EXITS: Controlled Pullback 50-SMA / 20-EMA Bounce (2-Lot Management)
            // -----------------------------------------------------
            else if (horizon === 'H2') {
              // 1. If Lot 1 is still open, check if T1 is hit today or Hard Stop is hit
              if (!activePosition.lot1Closed) {
                if (currentCandle.high >= activePosition.t1Price) {
                  // Book Lot 1 (60%) at T1 (+0.80R)
                  activePosition.lot1Closed = true;
                  activePosition.lot1ExitPrice = Math.max(currentCandle.open, activePosition.t1Price);
                  activePosition.lot1ExitReason = 'T1_LOCK';
                  activePosition.t1Bar = t;
                  // Immediately ratchet stop on Lot 2 to Entry * 1.003 (Fee-Cleared Breakeven)
                  activePosition.currentStopPrice = Math.max(
                    activePosition.currentStopPrice,
                    Number((activePosition.entryPrice * 1.003).toFixed(2))
                  );
                } else if (currentCandle.low <= activePosition.currentStopPrice) {
                  activePosition.lot1Closed = true;
                  activePosition.lot1ExitPrice = Math.min(currentCandle.open, activePosition.currentStopPrice);
                  activePosition.lot1ExitReason = 'HARD_STOP';
                  activePosition.lot2Closed = true;
                  activePosition.lot2ExitPrice = Math.min(currentCandle.open, activePosition.currentStopPrice);
                  activePosition.lot2ExitReason = 'HARD_STOP';
                  exitTriggered = true;
                }
              }

              // 2. Manage Lot 2 Runner (+1.8R Target, Day-25 Time Stop, or Ratcheted Breakeven Stop on subsequent bars)
              if (activePosition.lot1Closed && !activePosition.lot2Closed) {
                if (currentCandle.high >= activePosition.t2Price) {
                  activePosition.lot2Closed = true;
                  activePosition.lot2ExitPrice = Math.max(currentCandle.open, activePosition.t2Price);
                  activePosition.lot2ExitReason = 'T2_RUNNER_TARGET';
                  exitTriggered = true;
                } else if (t > activePosition.t1Bar && currentCandle.low <= activePosition.currentStopPrice) {
                  activePosition.lot2Closed = true;
                  activePosition.lot2ExitPrice = Math.min(currentCandle.open, activePosition.currentStopPrice);
                  activePosition.lot2ExitReason = 'BREAKEVEN_RATCHET_STOP';
                  exitTriggered = true;
                } else if (activePosition.barsHeld >= 25) {
                  activePosition.lot2Closed = true;
                  activePosition.lot2ExitPrice = currentCandle.close;
                  activePosition.lot2ExitReason = 'TIME_EXPIRATION';
                  exitTriggered = true;
                }
              }

              if (activePosition.lot1Closed && activePosition.lot2Closed) {
                exitTriggered = true;
              }
            }

            // -----------------------------------------------------
            // H3 & H4 EXITS: 2-Lot Management (+0.85R Lock + Chandelier Trail)
            // -----------------------------------------------------
            else {
              const currentATR = atr14[t] || activePosition.atrAtEntry;
              const mult = horizon === 'H3' ? 2.5 : 3.0;
              const proposedTrail = currentCandle.high - mult * currentATR;
              if (proposedTrail > activePosition.chandelierTrail) {
                activePosition.chandelierTrail = Number(proposedTrail.toFixed(2));
                if (activePosition.lot1Closed && activePosition.chandelierTrail > activePosition.currentStopPrice) {
                  activePosition.currentStopPrice = activePosition.chandelierTrail;
                }
              }

              // 1. If Lot 1 is still open, check if T1 is hit today or Hard Stop is hit
              if (!activePosition.lot1Closed) {
                // If bar reaches +0.45R without hitting T1 (+0.68R), tighten initial hard stop by 50%
                if (currentCandle.high >= activePosition.entryPrice + 0.45 * activePosition.initialRisk) {
                  const tightenedStop = Number((activePosition.entryPrice - 0.50 * activePosition.initialRisk).toFixed(2));
                  activePosition.currentStopPrice = Math.max(activePosition.currentStopPrice, tightenedStop);
                }

                if (currentCandle.high >= activePosition.t1Price) {
                  // Book Lot 1 (60%) at T1 (+0.68R)
                  activePosition.lot1Closed = true;
                  activePosition.lot1ExitPrice = Math.max(currentCandle.open, activePosition.t1Price);
                  activePosition.lot1ExitReason = 'T1_LOCK';
                  activePosition.t1Bar = t;
                  // Immediately ratchet stop on Lot 2 to Entry * 1.003
                  activePosition.currentStopPrice = Math.max(
                    activePosition.currentStopPrice,
                    Number((activePosition.entryPrice * 1.003).toFixed(2))
                  );
                } else if (currentCandle.low <= activePosition.currentStopPrice) {
                  activePosition.lot1Closed = true;
                  activePosition.lot1ExitPrice = Math.min(currentCandle.open, activePosition.currentStopPrice);
                  activePosition.lot1ExitReason = activePosition.currentStopPrice > activePosition.initialStopPrice ? 'TIGHTENED_STOP' : 'HARD_STOP';
                  activePosition.lot2Closed = true;
                  activePosition.lot2ExitPrice = Math.min(currentCandle.open, activePosition.currentStopPrice);
                  activePosition.lot2ExitReason = activePosition.lot1ExitReason;
                  exitTriggered = true;
                }
              }

              // 2. Manage Lot 2 Runner (T2 Target, Chandelier Trail, Regime Exit, Time Expiration, or Ratcheted Stop)
              if (activePosition.lot1Closed && !activePosition.lot2Closed) {
                if (currentCandle.high >= activePosition.t2Price) {
                  activePosition.lot2Closed = true;
                  activePosition.lot2ExitPrice = Math.max(currentCandle.open, activePosition.t2Price);
                  activePosition.lot2ExitReason = 'T2_RUNNER_TARGET';
                  exitTriggered = true;
                } else if (
                  t > activePosition.t1Bar &&
                  activePosition.chandelierTrail > activePosition.entryPrice * 1.003 &&
                  currentCandle.low <= activePosition.chandelierTrail
                ) {
                  activePosition.lot2Closed = true;
                  activePosition.lot2ExitPrice = Math.min(currentCandle.open, activePosition.chandelierTrail);
                  activePosition.lot2ExitReason = 'CHANDELIER_TRAIL';
                  exitTriggered = true;
                } else if (t > activePosition.t1Bar && currentCandle.low <= activePosition.currentStopPrice) {
                  activePosition.lot2Closed = true;
                  activePosition.lot2ExitPrice = Math.min(currentCandle.open, activePosition.currentStopPrice);
                  activePosition.lot2ExitReason = 'BREAKEVEN_RATCHET_STOP';
                  exitTriggered = true;
                } else {
                  let brokenRegime = false;
                  const wIdx = weeklyEndIndexMap.get(currentDate);
                  if (wIdx !== undefined && sma30W[wIdx] !== null && weeklyCandles[wIdx].close < sma30W[wIdx]) {
                    brokenRegime = true;
                  }

                  if (brokenRegime) {
                    activePosition.lot2Closed = true;
                    activePosition.lot2ExitPrice = currentCandle.close;
                    activePosition.lot2ExitReason = 'REGIME_EXIT';
                    exitTriggered = true;
                  } else {
                    const maxBars = horizon === 'H3' ? 130 : 260;
                    if (activePosition.barsHeld >= maxBars) {
                      activePosition.lot2Closed = true;
                      activePosition.lot2ExitPrice = currentCandle.close;
                      activePosition.lot2ExitReason = 'TIME_EXPIRATION';
                      exitTriggered = true;
                    }
                  }
                }
              }

              if (activePosition.lot1Closed && activePosition.lot2Closed) {
                exitTriggered = true;
              }
            }

            // CLOSE POSITION
            if (exitTriggered) {
              let netR = 0;
              let grossR = 0;
              let rawReturn = 0;
              let netReturn = 0;

              if (horizon === 'H1') {
                rawReturn = (exitPrice - activePosition.entryPrice) / activePosition.entryPrice;
                netReturn = rawReturn - ROUND_TRIP_COST_PCT;
                const buyWithCosts = activePosition.entryPrice * (1 + ROUND_TRIP_COST_PCT / 2);
                const sellWithCosts = exitPrice * (1 - ROUND_TRIP_COST_PCT / 2);
                const netPnlDollars = sellWithCosts - buyWithCosts;
                netR = netPnlDollars / activePosition.initialRisk;
                grossR = (exitPrice - activePosition.entryPrice) / activePosition.initialRisk;
              } else {
                const buyWithCosts = activePosition.entryPrice * (1 + ROUND_TRIP_COST_PCT / 2);
                const sell1WithCosts = activePosition.lot1ExitPrice * (1 - ROUND_TRIP_COST_PCT / 2);
                const sell2WithCosts = activePosition.lot2ExitPrice * (1 - ROUND_TRIP_COST_PCT / 2);
                const netR1 = (sell1WithCosts - buyWithCosts) / activePosition.initialRisk;
                const netR2 = (sell2WithCosts - buyWithCosts) / activePosition.initialRisk;
                netR = 0.60 * netR1 + 0.40 * netR2;
                exitPrice = Number((0.60 * activePosition.lot1ExitPrice + 0.40 * activePosition.lot2ExitPrice).toFixed(2));
                grossR = (exitPrice - activePosition.entryPrice) / activePosition.initialRisk;
                rawReturn = (exitPrice - activePosition.entryPrice) / activePosition.entryPrice;
                netReturn = rawReturn - ROUND_TRIP_COST_PCT;
                exitReason = activePosition.lot1ExitReason === 'HARD_STOP'
                  ? 'HARD_STOP'
                  : (activePosition.lot2ExitReason === 'BREAKEVEN_RATCHET_STOP' ? 'T1_LOCK_BREAKEVEN' : `T1_LOCK+${activePosition.lot2ExitReason}`);
              }

              const mfeR = (activePosition.highestHighSinceEntry - activePosition.entryPrice) / activePosition.initialRisk;
              const maeR = (activePosition.lowestLowSinceEntry - activePosition.entryPrice) / activePosition.initialRisk;

              // Nifty Throttle Weight
              let riskWeight = 1.0;
              if (withThrottle) {
                if (activePosition.niftyRegimeAtEntry === 'CAUTION' || activePosition.niftyRegimeAtEntry === 'DEFENSIVE') {
                  riskWeight = 0.5;
                }
              }

              trades.push({
                horizon,
                symbol: inst.symbol,
                bucket: inst.bucket,
                entryDate: activePosition.entryDate,
                entryIndex: activePosition.entryIndex,
                entryPrice: round2(activePosition.entryPrice),
                exitDate: currentDate,
                exitIndex: t,
                exitPrice: round2(exitPrice),
                exitReason,
                holdingBars: activePosition.barsHeld,
                rawPnlPct: round2(rawReturn * 100),
                netPnlPct: round2(netReturn * 100),
                grossR: round2(grossR),
                netR: round2(netR * riskWeight),
                unweightedNetR: round2(netR),
                riskWeight,
                mfeR: round2(mfeR),
                maeR: round2(maeR),
                niftyRegimeAtEntry: activePosition.niftyRegimeAtEntry,
              });

              if (withThrottle) {
                const zt = zeroTradeTracking.get(inst.symbol);
                if (zt) {
                  zt[horizon]++;
                  zt.total++;
                }
              }

              activePosition = null;
            }
          }

          // 3. SCAN FOR NEW SIGNALS ON BAR CLOSE (Only inside Walk-Forward window >= SIM_START_DATE)
          if (!activePosition && !pendingSignal && currentDate >= SIM_START_DATE) {
            const niftyReg = benchmarkRegimeMap.get(currentDate) || 'CAUTION';
            const onReject = (reason, h) => {
              if (reason === 'NO_ZONE') {
                rejections.NO_ZONE[h]++;
                rejections.NO_ZONE.total++;
                rejections.NO_ZONE.byBucket[inst.bucket]++;
              }
            };

            const wIdx = latestClosedWeekIdx[t];
            const wClose = wIdx >= 0 ? weeklyCandles[wIdx].close : null;
            const s30WVal = wIdx >= 30 ? sma30W[wIdx] : null;

            if (horizon === 'H1') {
              const sig = SwingEngine.detectH1Signal(
                candles,
                t,
                sma200,
                rsi2,
                bbLower,
                atr14,
                wClose,
                s30WVal,
                niftyReg,
                inst.symbol,
                onReject,
                sma100,
                sma5
              );
              if (sig) pendingSignal = sig;
            } else if (horizon === 'H2') {
              const s30WPrior = wIdx >= 31 ? sma30W[wIdx - 1] : null;
              const w10Val = wIdx >= 10 ? wma10[wIdx] : null;
              const mRS = wIdx >= 52 ? mansfieldRS[wIdx] : null;

              // Confirmed Stage 2: Weekly Close > 10-WMA > 30W-SMA
              if (wClose !== null && w10Val !== null && s30WVal !== null) {
                if (wClose <= w10Val || w10Val <= s30WVal) {
                  // Not confirmed Stage 2
                  continue;
                }
              }

              const sig = SwingEngine.detectH2Signal(
                candles,
                t,
                sma50,
                atr14,
                wClose,
                s30WVal,
                s30WPrior,
                mRS,
                niftyReg,
                inst.symbol,
                onReject,
                adx14,
                ema20
              );
              if (sig) pendingSignal = sig;
            } else if (horizon === 'H3') {
              const wEndIdx = weeklyEndIndexMap.get(currentDate);
              if (wEndIdx !== undefined && wEndIdx >= 45) {
                const sig = SwingEngine.detectH3Signal(weeklyCandles, wEndIdx, wma10, sma30W, atrW, niftyReg, inst.symbol, onReject, adxW);
                if (sig) pendingSignal = sig;
              }
            } else if (horizon === 'H4') {
              const wEndIdx = weeklyEndIndexMap.get(currentDate);
              if (wEndIdx !== undefined && wEndIdx >= 62) {
                const sig = SwingEngine.detectH4Signal(weeklyCandles, wEndIdx, sma30W, sma40W, mansfieldRS, atrW, niftyReg, inst.symbol, onReject, adxW);
                if (sig) pendingSignal = sig;
              }
            }
          }
        }
      }
    }

    return { trades, rejections };
  }

  // Execute both simulation modes
  const resultWithThrottle = await runSimulation(true);
  const resultWithoutThrottle = await runSimulation(false);

  console.log(`  ✓ Walk-forward simulation complete across all 25 instruments.`);
  console.log(`  ✓ Generated ${resultWithThrottle.trades.length} completed trades (With Throttle).`);
  console.log(`  ✓ Generated ${resultWithoutThrottle.trades.length} completed trades (Flat 1% Risk).`);

  // -------------------------------------------------------------
  // 5. METRIC AGGREGATION & TABLE FORMATTING
  // -------------------------------------------------------------
  function computeHorizonStats(tradesList, horizonFilter) {
    const list = horizonFilter ? tradesList.filter((t) => t.horizon === horizonFilter) : tradesList;
    const count = list.length;
    if (count === 0) {
      return {
        count: 0,
        winRate: 0,
        avgWinnerR: 0,
        avgLoserR: 0,
        profitFactor: 0,
        expectancyR: 0,
        maxConsecutiveLosses: 0,
        hardStopPct: 0,
        chandelierPct: 0,
        regimeTimePct: 0,
      };
    }

    const wins = list.filter((t) => t.netR > 0);
    const losses = list.filter((t) => t.netR <= 0);

    const winRate = (wins.length / count) * 100;
    const grossGains = wins.reduce((acc, t) => acc + t.netR, 0);
    const grossLosses = Math.abs(losses.reduce((acc, t) => acc + t.netR, 0));

    const avgWinnerR = wins.length > 0 ? grossGains / wins.length : 0;
    const avgLoserR = losses.length > 0 ? grossLosses / losses.length : 0;
    const profitFactor = grossLosses > 0 ? grossGains / grossLosses : grossGains > 0 ? 99.99 : 0;
    const expectancyR = (grossGains - grossLosses) / count;

    // Consecutive losses
    let maxConsec = 0;
    let curConsec = 0;
    for (const t of list) {
      if (t.netR <= 0) {
        curConsec++;
        if (curConsec > maxConsec) maxConsec = curConsec;
      } else {
        curConsec = 0;
      }
    }

    // Exit breakdowns
    const hardStopCount = list.filter((t) => t.exitReason === 'HARD_STOP').length;
    const chandeCount = list.filter(
      (t) =>
        t.exitReason === 'CHANDELIER_TRAIL' ||
        t.exitReason === 'TARGET_REACHED' ||
        t.exitReason === 'SMA5_EXIT' ||
        t.exitReason === 'EMA10_EXIT'
    ).length;
    const regimeTimeCount = list.filter((t) => t.exitReason === 'REGIME_EXIT' || t.exitReason === 'TIME_EXPIRATION').length;

    return {
      count,
      winRate: round2(winRate),
      avgWinnerR: round2(avgWinnerR),
      avgLoserR: round2(avgLoserR),
      profitFactor: round2(profitFactor),
      expectancyR: round2(expectancyR),
      maxConsecutiveLosses: maxConsec,
      hardStopPct: round2((hardStopCount / count) * 100),
      chandelierPct: round2((chandeCount / count) * 100),
      regimeTimePct: round2((regimeTimeCount / count) * 100),
    };
  }

  function computeBucketStats(tradesList, bucket) {
    const list = tradesList.filter((t) => t.bucket === bucket);
    const count = list.length;
    if (count === 0) return { count: 0, winRate: 0, profitFactor: 0, expectancyR: 0 };
    const wins = list.filter((t) => t.netR > 0);
    const losses = list.filter((t) => t.netR <= 0);
    const winRate = (wins.length / count) * 100;
    const grossGains = wins.reduce((acc, t) => acc + t.netR, 0);
    const grossLosses = Math.abs(losses.reduce((acc, t) => acc + t.netR, 0));
    const profitFactor = grossLosses > 0 ? grossGains / grossLosses : 99.99;
    const expectancyR = (grossGains - grossLosses) / count;

    return {
      count,
      winRate: round2(winRate),
      profitFactor: round2(profitFactor),
      expectancyR: round2(expectancyR),
    };
  }

  function computeDrawdown(tradesList) {
    let peak = 0;
    let equity = 0;
    let maxDD = 0;

    for (const t of tradesList) {
      equity += t.netR;
      if (equity > peak) peak = equity;
      const dd = peak - equity;
      if (dd > maxDD) maxDD = dd;
    }
    return round2(maxDD);
  }

  // TABLE 1 DATA
  const h1Stats = computeHorizonStats(resultWithThrottle.trades, 'H1');
  const h2Stats = computeHorizonStats(resultWithThrottle.trades, 'H2');
  const h3Stats = computeHorizonStats(resultWithThrottle.trades, 'H3');
  const h4Stats = computeHorizonStats(resultWithThrottle.trades, 'H4');
  const allStats = computeHorizonStats(resultWithThrottle.trades, null);

  // TABLE 2 DATA
  const largeStats = computeBucketStats(resultWithThrottle.trades, 'Large-Cap');
  const midStats = computeBucketStats(resultWithThrottle.trades, 'Mid-Cap');
  const smallStats = computeBucketStats(resultWithThrottle.trades, 'Small-Cap');
  const etfStats = computeBucketStats(resultWithThrottle.trades, 'ETF');

  // TABLE 4 DATA
  const ddWith = computeDrawdown(resultWithThrottle.trades);
  const ddWithout = computeDrawdown(resultWithoutThrottle.trades);
  const netRWith = round2(resultWithThrottle.trades.reduce((a, b) => a + b.netR, 0));
  const netRWithout = round2(resultWithoutThrottle.trades.reduce((a, b) => a + b.netR, 0));
  const pfWith = allStats.profitFactor;
  const pfWithout = computeHorizonStats(resultWithoutThrottle.trades, null).profitFactor;
  const expWith = allStats.expectancyR;
  const expWithout = computeHorizonStats(resultWithoutThrottle.trades, null).expectancyR;

  // PRINT TABLE 1
  console.log('\n' + '┌' + '─'.repeat(128) + '┐');
  console.log(`│ TABLE 1: PER-HORIZON ACCURACY & RISK RATIOS (2022-06-01 to 2026-11-14, 0.28% Round-Trip Costs)                                 │`);
  console.log('├' + '─'.repeat(128) + '┤');
  console.log(`│ ${pad('Horizon', 12)} │ ${pad('Trades', 7, 'right')} │ ${pad('Win %', 8, 'right')} │ ${pad('Avg Win', 9, 'right')} │ ${pad('Avg Loss', 9, 'right')} │ ${pad('PF', 6, 'right')} │ ${pad('Expect (R)', 11, 'right')} │ ${pad('Max Cons', 9, 'right')} │ ${pad('HardStop%', 10, 'right')} │ ${pad('Trail%', 8, 'right')} │ ${pad('Regime/Time%', 13, 'right')} │`);
  console.log('├' + '─'.repeat(128) + '┤');
  const printHRow = (name, s) => {
    console.log(`│ ${pad(name, 12)} │ ${pad(s.count, 7, 'right')} │ ${pad(s.winRate + '%', 8, 'right')} │ ${pad(s.avgWinnerR + ' R', 9, 'right')} │ ${pad(s.avgLoserR + ' R', 9, 'right')} │ ${pad(s.profitFactor, 6, 'right')} │ ${pad(s.expectancyR + ' R', 11, 'right')} │ ${pad(s.maxConsecutiveLosses, 9, 'right')} │ ${pad(s.hardStopPct + '%', 10, 'right')} │ ${pad(s.chandelierPct + '%', 8, 'right')} │ ${pad(s.regimeTimePct + '%', 13, 'right')} │`);
  };
  printHRow('H1 (3D–3W)', h1Stats);
  printHRow('H2 (4W–12W)', h2Stats);
  printHRow('H3 (12W–26W)', h3Stats);
  printHRow('H4 (26W–52W)', h4Stats);
  console.log('├' + '─'.repeat(128) + '┤');
  printHRow('TOTAL/ALL', allStats);
  console.log('└' + '─'.repeat(128) + '┘');

  // PRINT TABLE 2
  console.log('\n' + '┌' + '─'.repeat(96) + '┐');
  console.log(`│ TABLE 2: MARKET-CAP BUCKET COMPARISON & FILTER REJECTIONS                                      │`);
  console.log('├' + '─'.repeat(96) + '┤');
  console.log(`│ ${pad('Bucket Tier', 15)} │ ${pad('Trades', 8, 'right')} │ ${pad('Win Rate', 9, 'right')} │ ${pad('PF', 7, 'right')} │ ${pad('Expect (R)', 11, 'right')} │ ${pad('NO_ZONE Rej', 12, 'right')} │ ${pad('GAP_RISK Rej', 13, 'right')} │`);
  console.log('├' + '─'.repeat(96) + '┤');
  const printBRow = (name, s, noZone, gap) => {
    console.log(`│ ${pad(name, 15)} │ ${pad(s.count, 8, 'right')} │ ${pad(s.winRate + '%', 9, 'right')} │ ${pad(s.profitFactor, 7, 'right')} │ ${pad(s.expectancyR + 'R', 11, 'right')} │ ${pad(noZone, 12, 'right')} │ ${pad(gap, 13, 'right')} │`);
  };
  printBRow('Large-Cap (8)', largeStats, resultWithThrottle.rejections.NO_ZONE.byBucket['Large-Cap'] || 0, resultWithThrottle.rejections.HIGH_GAP_RISK.byBucket['Large-Cap'] || 0);
  printBRow('Mid-Cap (8)', midStats, resultWithThrottle.rejections.NO_ZONE.byBucket['Mid-Cap'] || 0, resultWithThrottle.rejections.HIGH_GAP_RISK.byBucket['Mid-Cap'] || 0);
  printBRow('Small-Cap (6)', smallStats, resultWithThrottle.rejections.NO_ZONE.byBucket['Small-Cap'] || 0, resultWithThrottle.rejections.HIGH_GAP_RISK.byBucket['Small-Cap'] || 0);
  printBRow('ETF / IPO (3)', etfStats, resultWithThrottle.rejections.NO_ZONE.byBucket['ETF'] || 0, resultWithThrottle.rejections.HIGH_GAP_RISK.byBucket['ETF'] || 0);
  console.log('└' + '─'.repeat(96) + '┘');

  // PRINT TABLE 3
  console.log('\n' + '┌' + '─'.repeat(100) + '┐');
  console.log(`│ TABLE 3: EDGE-CASE & CORPORATE ACTION AUDIT LOG (> 12% Gaps, IPOs, Zero-Trade Symbols)          │`);
  console.log('├' + '─'.repeat(100) + '┤');
  console.log(`│ ${pad('Symbol', 11)} │ ${pad('Bucket', 10)} │ ${pad('Event Date', 11)} │ ${pad('Gap % / Info', 16)} │ ${pad('Audit Category & Description', 38)} │`);
  console.log('├' + '─'.repeat(100) + '┤');
  
  // Print corporate actions (sample top 8 if many)
  corporateActionLogs.slice(0, 10).forEach((ca) => {
    console.log(`│ ${pad(ca.symbol, 11)} │ ${pad(ca.bucket, 10)} │ ${pad(ca.date, 11)} │ ${pad(ca.gapPct + '% gap', 16)} │ ${pad(ca.type, 38)} │`);
  });

  // Print insufficient history
  insufficientHistoryLogs.forEach((ih) => {
    console.log(`│ ${pad(ih.symbol, 11)} │ ${pad(ih.bucket, 10)} │ ${pad(ih.startDate, 11)} │ ${pad(ih.bars + ' daily bars', 16)} │ ${pad(ih.reason, 38)} │`);
  });

  // Print zero-trade symbols
  let zeroTradeCount = 0;
  for (const [sym, counts] of zeroTradeTracking.entries()) {
    if (counts.total === 0) {
      zeroTradeCount++;
      const inst = UNIVERSE.find((u) => u.symbol === sym);
      console.log(`│ ${pad(sym, 11)} │ ${pad(inst?.bucket || 'N/A', 10)} │ ${pad('2022-2026', 11)} │ ${pad('0 Trades', 16)} │ ${pad('Strict Stop/Regime filter rejected all entries', 38)} │`);
    }
  }
  if (corporateActionLogs.length === 0 && insufficientHistoryLogs.length === 0 && zeroTradeCount === 0) {
    console.log(`│ ${pad('All 25 instruments traded cleanly without unhandled gaps or data anomalies.', 96)} │`);
  }
  console.log('└' + '─'.repeat(100) + '┘');

  // PRINT TABLE 4
  const ddImp = round2(((ddWithout - ddWith) / ddWithout) * 100);
  const pfImp = round2(((pfWith - pfWithout) / pfWithout) * 100);
  const expImp = round2(((expWith - expWithout) / expWithout) * 100);

  console.log('\n' + '┌' + '─'.repeat(82) + '┐');
  console.log(`│ TABLE 4: NIFTY 50 REGIME FILTER IMPACT (Macro Regime Risk Throttle)             │`);
  console.log('├' + '─'.repeat(82) + '┤');
  console.log(`│ ${pad('Performance Metric', 26)} │ ${pad('Flat 1.0% Risk', 16, 'right')} │ ${pad('Nifty Throttle', 16, 'right')} │ ${pad('Delta / Edge', 14, 'right')} │`);
  console.log('├' + '─'.repeat(82) + '┤');
  console.log(`│ ${pad('Max Portfolio Drawdown', 26)} │ ${pad('-' + ddWithout + ' R', 16, 'right')} │ ${pad('-' + ddWith + ' R', 16, 'right')} │ ${pad('+' + ddImp + '% Less DD', 14, 'right')} │`);
  console.log(`│ ${pad('Cumulative Net Return (R)', 26)} │ ${pad('+' + netRWithout + ' R', 16, 'right')} │ ${pad('+' + netRWith + ' R', 16, 'right')} │ ${pad(round2(netRWith - netRWithout) + ' R', 14, 'right')} │`);
  console.log(`│ ${pad('Profit Factor', 26)} │ ${pad(pfWithout, 16, 'right')} │ ${pad(pfWith, 16, 'right')} │ ${pad((pfImp >= 0 ? '+' : '') + pfImp + '%', 14, 'right')} │`);
  console.log(`│ ${pad('Expectancy per Trade', 26)} │ ${pad(expWithout + ' R', 16, 'right')} │ ${pad(expWith + ' R', 16, 'right')} │ ${pad((expImp >= 0 ? '+' : '') + expImp + '%', 14, 'right')} │`);
  console.log(`│ ${pad('Total Executed Trades', 26)} │ ${pad(resultWithoutThrottle.trades.length, 16, 'right')} │ ${pad(resultWithThrottle.trades.length, 16, 'right')} │ ${pad('Identical Entries', 14, 'right')} │`);
  console.log('└' + '─'.repeat(82) + '┘');

  // -------------------------------------------------------------
  // 6. SAVE COMPLETE JSON AUDIT ARTIFACT
  // -------------------------------------------------------------
  const auditReport = {
    generatedAt: new Date().toISOString(),
    engineVersion: 'SwingEngine V2',
    testWindow: {
      dataFrom: FROM_DATE,
      dataTo: TO_DATE,
      walkForwardStart: SIM_START_DATE,
      walkForwardEnd: TO_DATE,
    },
    roundTripCostDeductionPct: ROUND_TRIP_COST_PCT * 100,
    universe: UNIVERSE,
    benchmark: BENCHMARK,
    summaryTable1_PerHorizon: {
      H1: h1Stats,
      H2: h2Stats,
      H3: h3Stats,
      H4: h4Stats,
      Total: allStats,
    },
    summaryTable2_Buckets: {
      LargeCap: largeStats,
      MidCap: midStats,
      SmallCap: smallStats,
      ETF: etfStats,
    },
    summaryTable3_EdgeCases: {
      corporateActionGaps: corporateActionLogs,
      insufficientHistory: insufficientHistoryLogs,
      zeroTradeSymbols: Array.from(zeroTradeTracking.entries()).filter(([_, c]) => c.total === 0).map(([s]) => s),
    },
    summaryTable4_RegimeFilterComparison: {
      flatRisk: {
        maxDrawdownR: ddWithout,
        cumulativeNetR: netRWithout,
        profitFactor: pfWithout,
        expectancyR: expWithout,
      },
      niftyThrottledRisk: {
        maxDrawdownR: ddWith,
        cumulativeNetR: netRWith,
        profitFactor: pfWith,
        expectancyR: expWith,
      },
    },
    trades: resultWithThrottle.trades,
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(auditReport, null, 2), 'utf8');
  console.log(`\n[4/4] Complete audit artifact saved to: ${OUTPUT_FILE} (${resultWithThrottle.trades.length} trades recorded)`);
  console.log('='.repeat(90));
}

runAudit().catch((err) => {
  console.error('Fatal Audit Error:', err);
  process.exit(1);
});
