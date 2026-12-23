import { SwingEngine, SwingHorizon, MarketRegime, Candle, SwingSignal } from './swingEngine';

export interface HorizonExecutionPlan {
  isReady: boolean;
  actionNote: string;
  immediateZone?: {
    min: number;
    max: number;
  };
  pullbackDip?: {
    label: string;
    price: number;
    distancePct: number;
    projectedStopPrice: number;
    projectedStopPct: number;
    projectedTargetPrice: number;
    projectedR: number;
  };
  breakoutTrigger?: {
    label: string;
    price: number;
    distancePct: number;
    projectedStopPrice: number;
    projectedStopPct: number;
    projectedTargetPrice: number;
    projectedR: number;
  };
}

export interface HorizonEvaluation {
  horizon: SwingHorizon;
  name: string;
  subTitle: string;
  status: 'READY' | 'WATCH' | 'NO_FIT' | 'INSUFFICIENT_HISTORY';
  score: number;
  atr?: number;
  signal: SwingSignal | null;
  blockers: { label: string; pass: boolean; detail?: string }[];
  activeLevels?: {
    entryPrice: number;
    stopPrice: number;
    targetPrice: number;
    stopDistance: number;
    stopPct: number;
    riskRewardR: number;
    timeStopRule: string;
    t1TargetPrice?: number;
    t1R?: number;
    t2TargetPrice?: number;
    t2R?: number;
  };
  executionPlan?: HorizonExecutionPlan;
}

export interface StockHorizonSummary {
  H1: 'READY' | 'WATCH' | 'NO_FIT' | 'INSUFFICIENT_HISTORY';
  H2: 'READY' | 'WATCH' | 'NO_FIT' | 'INSUFFICIENT_HISTORY';
  H3: 'READY' | 'WATCH' | 'NO_FIT' | 'INSUFFICIENT_HISTORY';
  H4: 'READY' | 'WATCH' | 'NO_FIT' | 'INSUFFICIENT_HISTORY';
  h1Detail: string;
  h2Detail: string;
  h3Detail: string;
  h4Detail: string;
  activeSetup: {
    horizon: SwingHorizon;
    status: 'READY' | 'WATCH';
    badgeText: string;
    score: number;
  } | null;
}

/**
 * Pure institutional quantitative evaluator for all 4 factor horizons
 */
export function evaluateStockHorizons(
  stockCandles: Candle[],
  benchmarkCandles: Candle[],
  symbol: string,
  isEtf: boolean,
  macroRegime: MarketRegime
): HorizonEvaluation[] {
  if (stockCandles.length < 35) {
    return (['H1', 'H2', 'H3', 'H4'] as SwingHorizon[]).map((hz) => ({
      horizon: hz,
      name:
        hz === 'H1'
          ? 'Connors RSI-2 Snapback'
          : hz === 'H2'
          ? 'Rising 50-SMA Rejection Bounce'
          : hz === 'H3'
          ? 'Weinstein Stage 2 Breakout'
          : 'Mansfield RS Leading Breakout',
      subTitle:
        hz === 'H1'
          ? 'Tactical Mean Reversion (3D–3W)'
          : hz === 'H2'
          ? 'Institutional Floor Bounce (4W–12W)'
          : hz === 'H3'
          ? 'Positional Trend Continuation (12W–26W)'
          : 'Macro Institutional Leader (26W–52W)',
      status: 'INSUFFICIENT_HISTORY',
      score: 0,
      signal: null,
      blockers: [
        {
          label: 'Insufficient Historical Bars',
          pass: false,
          detail: `${stockCandles.length} bars (Min 35+ required)`,
        },
      ],
    }));
  }

  const upper = symbol.toUpperCase().trim();
  const isCommodityEtf = upper === 'GOLDBEES' || upper === 'SILVERBEES';
  const isIndexEtf = (isEtf || upper === 'NIFTYBEES' || upper === 'JUNIORBEES' || upper === 'BANKBEES') && !isCommodityEtf;
  const closes = stockCandles.map((c) => c.close);
  const lastIdx = stockCandles.length - 1;
  const lastClose = closes[lastIdx];

  // Daily series
  const ema10 = SwingEngine.calculateEMASeries(closes, 10);
  const ema20 = SwingEngine.calculateEMASeries(closes, 20);
  const sma5 = SwingEngine.calculateSMASeries(closes, 5);
  const sma50 = SwingEngine.calculateSMASeries(closes, 50);
  const sma100 = SwingEngine.calculateSMASeries(closes, 100);
  const sma200 = SwingEngine.calculateSMASeries(closes, 200);
  const rsi2 = SwingEngine.calculateRSISeries(closes, 2);
  const rsi14 = SwingEngine.calculateRSISeries(closes, 14);
  const bb = SwingEngine.calculateBollingerBands(closes, 20, 2.0);
  const atr14 = SwingEngine.calculateATRSeries(stockCandles, 14);
  const adx14 = SwingEngine.calculateADXSeries(stockCandles, 14);

  // Weekly series
  const weeklyCandles = SwingEngine.buildWeeklyCandles(stockCandles, false);
  const wCloses = weeklyCandles.map((w) => w.close);
  const wma10 = SwingEngine.calculateWMASeries(wCloses, 10);
  const sma30W = SwingEngine.calculateSMASeries(wCloses, 30);
  const sma40W = SwingEngine.calculateSMASeries(wCloses, 40);
  const atrW = SwingEngine.calculateATRSeries(weeklyCandles, 14);
  const adxW = SwingEngine.calculateADXSeries(weeklyCandles, 14);

  const bmWeekly =
    benchmarkCandles.length > 20
      ? SwingEngine.buildWeeklyCandles(benchmarkCandles, false)
      : weeklyCandles;
  const mansfieldRS = SwingEngine.calculateMansfieldRSSeries(weeklyCandles, bmWeekly, 52);

  const lastWIdx = weeklyCandles.length - 1;
  const curATR = atr14[lastIdx] || lastClose * 0.02;
  const curRSI2 = rsi2[lastIdx] ?? 50;
  const curSMA200 = sma200[lastIdx];
  const curSMA50 = sma50[lastIdx];
  const curSMA30W = lastWIdx >= 0 ? sma30W[lastWIdx] : null;
  const curSMA40W = lastWIdx >= 0 ? sma40W[lastWIdx] : null;
  const curWClose = lastWIdx >= 0 ? wCloses[lastWIdx] : lastClose;
  const curMRS = lastWIdx >= 0 ? mansfieldRS[lastWIdx] : null;

  // --- H1: Connors RSI-2 Snapback ---
  const h1Blockers = [
    {
      label: 'Close > 200-SMA',
      pass: curSMA200 !== null && lastClose > curSMA200,
      detail: curSMA200
        ? `₹${lastClose.toFixed(2)} vs SMA200 ₹${curSMA200.toFixed(2)}`
        : 'SMA200 warming up',
    },
    {
      label: 'Weekly Close > 30W-SMA',
      pass: curSMA30W !== null && curWClose > curSMA30W,
      detail: curSMA30W
        ? `Weekly ₹${curWClose.toFixed(2)} vs SMA30W ₹${curSMA30W.toFixed(2)}`
        : 'SMA30W warming up',
    },
    {
      label: 'Daily ATR% >= 1.35% (Fee Clearance)',
      pass: curATR / lastClose >= 0.0135,
      detail: `${((curATR / lastClose) * 100).toFixed(2)}% ATR spread`,
    },
    {
      label: 'Oversold Flush: RSI(2) < 5 or Close <= Lower BB',
      pass: curRSI2 < 5 || (bb.lower[lastIdx] !== null && lastClose <= bb.lower[lastIdx]!),
      detail: `RSI(2) = ${curRSI2.toFixed(1)} | Lower BB = ₹${bb.lower[lastIdx]?.toFixed(2) ?? '--'}`,
    },
    {
      label: 'Asset Guard: Exclude Broad Index ETFs',
      pass: !isIndexEtf,
      detail: isIndexEtf
        ? 'Asset Guard: Broad Index ETFs excluded from CNC swing trading due to 0.28% delivery fee drag'
        : isCommodityEtf
        ? 'Commodity ETF Permitted'
        : 'Active Equity',
    },
  ];
  const h1Regime = !isIndexEtf && h1Blockers[0].pass && h1Blockers[1].pass && h1Blockers[2].pass;
  const h1Trigger = h1Blockers[3].pass;
  const h1Score = isIndexEtf
    ? 0
    : (h1Blockers[0].pass ? 25 : 0) +
      (h1Blockers[1].pass ? 25 : 0) +
      (h1Blockers[2].pass ? 15 : 0) +
      (curRSI2 < 25 ? 20 : 0) +
      (h1Trigger ? 15 : 0);
  const h1Status: 'READY' | 'WATCH' | 'NO_FIT' =
    isIndexEtf
      ? 'NO_FIT'
      : h1Regime && h1Trigger
      ? 'READY'
      : h1Regime && (curRSI2 < 35 || (bb.lower[lastIdx] !== null && lastClose <= bb.lower[lastIdx]! * 1.03))
      ? 'WATCH'
      : 'NO_FIT';
  const h1Stop = Number(Math.max(0.05, Math.floor((lastClose - 2.5 * curATR) / 0.05) * 0.05).toFixed(2));
  const h1Target = Number((lastClose + 1.2 * (lastClose - h1Stop)).toFixed(2));

  const h1LowerBB = bb.lower[lastIdx] !== null ? Number(bb.lower[lastIdx]!.toFixed(2)) : Number((lastClose - 1.5 * curATR).toFixed(2));
  const h1DipStop = Number(Math.max(0.05, Math.floor((h1LowerBB - 2.5 * curATR) / 0.05) * 0.05).toFixed(2));
  const h1DipStopDist = Number((h1LowerBB - h1DipStop).toFixed(2));
  const h1DipStopPct = Number(((h1DipStopDist / h1LowerBB) * 100).toFixed(2));
  const h1DipTarget = Number((h1LowerBB + 1.2 * h1DipStopDist).toFixed(2));
  const h1FiveDayHigh = Number(Math.max(...stockCandles.slice(Math.max(0, lastIdx - 4), lastIdx + 1).map((c) => c.high)).toFixed(2));
  const h1FiveDayDist = Number((((h1FiveDayHigh - lastClose) / lastClose) * 100).toFixed(2));
  const h1BreakStop = Number(Math.max(0.05, Math.floor((h1FiveDayHigh - 2.5 * curATR) / 0.05) * 0.05).toFixed(2));
  const h1BreakStopPct = Number((((h1FiveDayHigh - h1BreakStop) / h1FiveDayHigh) * 100).toFixed(2));
  const h1BreakTarget = Number((h1FiveDayHigh + 1.2 * (h1FiveDayHigh - h1BreakStop)).toFixed(2));

  const h1ExecutionPlan: HorizonExecutionPlan = {
    isReady: h1Status === 'READY',
    actionNote:
      h1Status === 'READY'
        ? 'Deep oversold flush triggered. Immediate entry zone open up to +1.5% limit ceiling.'
        : `Stock is in Stage 2, but RSI(2) is ${curRSI2.toFixed(1)} (not yet flushed < 5). Do NOT buy at extended LTP ₹${lastClose.toFixed(2)}. Place alert at Lower BB (₹${h1LowerBB.toFixed(2)}) or wait for intraday RSI(2) < 5 flush.`,
    immediateZone: {
      min: lastClose,
      max: Number((lastClose * 1.015).toFixed(2)),
    },
    pullbackDip: {
      label: 'Lower Bollinger Band (20, 2.0)',
      price: h1LowerBB,
      distancePct: Number((((h1LowerBB - lastClose) / lastClose) * 100).toFixed(2)),
      projectedStopPrice: h1DipStop,
      projectedStopPct: h1DipStopPct,
      projectedTargetPrice: h1DipTarget,
      projectedR: 1.2,
    },
    breakoutTrigger: {
      label: '5-Day Snapback Pivot High',
      price: h1FiveDayHigh,
      distancePct: h1FiveDayDist,
      projectedStopPrice: h1BreakStop,
      projectedStopPct: h1BreakStopPct,
      projectedTargetPrice: h1BreakTarget,
      projectedR: 1.2,
    },
  };

  // --- H2: Rising 50-SMA Rejection Bounce ---
  const h2Sma30Rising =
    lastWIdx > 0 &&
    sma30W[lastWIdx] !== null &&
    sma30W[lastWIdx - 1] !== null &&
    sma30W[lastWIdx]! >= sma30W[lastWIdx - 1]!;
  const h2Blockers = [
    {
      label: 'Asset Guard: Exclude Index ETFs',
      pass: !isIndexEtf,
      detail: isIndexEtf
        ? 'Asset Guard: Broad Index ETFs excluded from CNC swing trading due to 0.28% delivery fee drag'
        : isCommodityEtf
        ? 'Commodity ETF Permitted'
        : 'Active Equity',
    },
    {
      label: 'Weekly Close > 30W-SMA (Rising)',
      pass: curSMA30W !== null && curWClose > curSMA30W && h2Sma30Rising,
      detail: `Weekly ₹${curWClose.toFixed(2)} > SMA30W ₹${curSMA30W?.toFixed(2) ?? '--'}`,
    },
    {
      label: 'Mansfield RS vs Nifty 50 > 0',
      pass: isCommodityEtf || (curMRS !== null && curMRS > 0),
      detail: isCommodityEtf
        ? 'Commodity ETF: Equity Mansfield RS bypassed'
        : curMRS !== null
        ? `MRS: ${curMRS > 0 ? '+' : ''}${curMRS.toFixed(2)}`
        : 'Warming up',
    },
    {
      label: 'Rejection Bounce near 50-SMA / 90D POC',
      pass:
        curSMA50 !== null &&
        stockCandles[lastIdx].low <= curSMA50 * 1.020 &&
        lastClose >= curSMA50 * 0.990 &&
        lastClose > stockCandles[lastIdx].open,
      detail: curSMA50
        ? `Low ₹${stockCandles[lastIdx].low.toFixed(2)} vs SMA50 ₹${curSMA50.toFixed(2)}`
        : '--',
    },
    {
      label: 'Daily ATR% >= 0.8% (Fee Clearance)',
      pass: curATR / lastClose >= 0.008,
      detail: `${((curATR / lastClose) * 100).toFixed(2)}% ATR spread`,
    },
  ];
  const h2Regime = h2Blockers[0].pass && h2Blockers[1].pass && h2Blockers[2].pass && h2Blockers[4].pass;
  const h2Trigger = h2Blockers[3].pass;
  const h2Score =
    (h2Blockers[0].pass ? 10 : 0) +
    (h2Blockers[1].pass ? 25 : 0) +
    (h2Blockers[2].pass ? 25 : 0) +
    (h2Blockers[4].pass ? 15 : 0) +
    (h2Trigger ? 25 : 0);
  const h2Status: 'READY' | 'WATCH' | 'NO_FIT' =
    h2Regime && h2Trigger
      ? 'READY'
      : h2Regime && curSMA50 !== null && (lastClose - curSMA50) / curSMA50 <= 0.08
      ? 'WATCH'
      : 'NO_FIT';
  const h2Stop = Number(
    Math.max(
      0.05,
      Math.floor((Math.min(stockCandles[lastIdx].low, curSMA50 || stockCandles[lastIdx].low) - 1.2 * curATR) / 0.05) * 0.05
    ).toFixed(2)
  );
  const h2Target = Number((lastClose + 1.5 * (lastClose - h2Stop)).toFixed(2));

  const h2Sma50Level = curSMA50 !== null ? Number(curSMA50.toFixed(2)) : lastClose;
  const h2DipStop = Number(Math.max(0.05, Math.floor((h2Sma50Level - 1.2 * curATR) / 0.05) * 0.05).toFixed(2));
  const h2DipStopDist = Number((h2Sma50Level - h2DipStop).toFixed(2));
  const h2DipStopPct = Number(((h2DipStopDist / h2Sma50Level) * 100).toFixed(2));
  const h2DipTarget = Number((h2Sma50Level + 1.5 * h2DipStopDist).toFixed(2));
  const h2TwentyDayHigh = Number(Math.max(...stockCandles.slice(Math.max(0, lastIdx - 19), lastIdx + 1).map((c) => c.high)).toFixed(2));
  const h2TwentyDayDist = Number((((h2TwentyDayHigh - lastClose) / lastClose) * 100).toFixed(2));
  const h2BreakStop = Number(Math.max(0.05, Math.floor((h2TwentyDayHigh - 1.5 * curATR) / 0.05) * 0.05).toFixed(2));
  const h2BreakTarget = Number((h2TwentyDayHigh + 1.5 * (h2TwentyDayHigh - h2BreakStop)).toFixed(2));
  const h2BreakStopPct = Number((((h2TwentyDayHigh - h2BreakStop) / h2TwentyDayHigh) * 100).toFixed(2));

  const h2ExecutionPlan: HorizonExecutionPlan = {
    isReady: h2Status === 'READY',
    actionNote:
      h2Status === 'READY'
        ? '50-SMA bullish rejection bounce confirmed. Enter immediately up to +1.5% limit ceiling.'
        : `Extended from institutional floor. Do NOT buy at ₹${lastClose.toFixed(2)}. Set alert at 50-SMA (₹${h2Sma50Level.toFixed(2)}) for bullish hammer bounce, or enter on 20D High breakout (₹${h2TwentyDayHigh.toFixed(2)}).`,
    immediateZone: {
      min: lastClose,
      max: Number((lastClose * 1.015).toFixed(2)),
    },
    pullbackDip: {
      label: 'Rising 50-Day SMA Institutional Floor',
      price: h2Sma50Level,
      distancePct: Number((((h2Sma50Level - lastClose) / lastClose) * 100).toFixed(2)),
      projectedStopPrice: h2DipStop,
      projectedStopPct: h2DipStopPct,
      projectedTargetPrice: h2DipTarget,
      projectedR: 1.5,
    },
    breakoutTrigger: {
      label: '20-Day Swing High Breakout',
      price: h2TwentyDayHigh,
      distancePct: h2TwentyDayDist,
      projectedStopPrice: h2BreakStop,
      projectedStopPct: h2BreakStopPct,
      projectedTargetPrice: h2BreakTarget,
      projectedR: 1.5,
    },
  };

  // --- H3: Stage 2 Base Breakout ---
  const h3HasHistory = weeklyCandles.length >= 45;
  const h3Sig = h3HasHistory && !isIndexEtf
    ? SwingEngine.detectH3Signal(weeklyCandles, lastWIdx, wma10, sma30W, atrW, macroRegime, upper, undefined, adxW)
    : null;
  const h3Blockers = [
    {
      label: 'Asset Guard: Exclude Index ETFs',
      pass: !isIndexEtf,
      detail: isIndexEtf
        ? 'Asset Guard: Broad Index ETFs excluded from CNC swing trading due to 0.28% delivery fee drag'
        : isCommodityEtf
        ? 'Commodity ETF Permitted'
        : 'Active Equity',
    },
    {
      label: 'History Guard: Minimum 45 Weeks Required',
      pass: h3HasHistory,
      detail: h3HasHistory
        ? `${weeklyCandles.length} weekly bars available`
        : `INSUFFICIENT_HISTORY: <45 weekly bars available (${weeklyCandles.length}w)`,
    },
    {
      label: 'Stage 2 Uptrend: Weekly Close > 30W-SMA',
      pass: curSMA30W !== null && curWClose > curSMA30W,
      detail: curSMA30W ? `Weekly ₹${curWClose.toFixed(2)} > SMA30W ₹${curSMA30W.toFixed(2)}` : '--',
    },
    {
      label: 'Weekly Close > WMA10',
      pass: lastWIdx >= 0 && wma10[lastWIdx] !== null && curWClose > wma10[lastWIdx]!,
      detail: wma10[lastWIdx] ? `₹${curWClose.toFixed(2)} > WMA10 ₹${wma10[lastWIdx]?.toFixed(2)}` : '--',
    },
    {
      label: '4-Week Base Breakout / WMA10 Retest',
      pass: h3HasHistory && !isIndexEtf && h3Sig !== null,
      detail: isIndexEtf
        ? 'Index ETF restricted from Stage 2 breakout'
        : !h3HasHistory
        ? 'History insufficient for base pattern'
        : h3Sig
        ? h3Sig.triggerType
        : 'Awaiting breakout confirmation',
    },
  ];
  const h3Status: 'READY' | 'WATCH' | 'NO_FIT' = !h3HasHistory || isIndexEtf
    ? 'NO_FIT'
    : h3Sig
    ? 'READY'
    : h3Blockers[2].pass
    ? 'WATCH'
    : 'NO_FIT';
  const h3Score = !h3HasHistory || isIndexEtf ? 0 : h3Sig ? 90 : h3Blockers[2].pass ? 55 : 20;
  const h3Stop = h3Sig
    ? h3Sig.stopPrice
    : Number(Math.max(0.05, Math.floor((lastClose - 1.5 * (atrW[lastWIdx] || curATR)) / 0.05) * 0.05).toFixed(2));
  const h3Target = Number((lastClose + 2.0 * (lastClose - h3Stop)).toFixed(2));

  // 4-Week Base High & Low for H3
  let h3BaseHigh = -Infinity;
  let h3BaseLow = Infinity;
  const recentWeeks = weeklyCandles.slice(Math.max(0, lastWIdx - 4), lastWIdx >= 0 ? lastWIdx + 1 : undefined);
  for (let k = 0; k < recentWeeks.length; k++) {
    if (recentWeeks[k].high > h3BaseHigh) h3BaseHigh = recentWeeks[k].high;
    if (recentWeeks[k].low < h3BaseLow) h3BaseLow = recentWeeks[k].low;
  }
  if (!isFinite(h3BaseHigh) || h3BaseHigh <= 0) h3BaseHigh = Number((lastClose * 1.02).toFixed(2));
  if (!isFinite(h3BaseLow) || h3BaseLow <= 0) h3BaseLow = Number((lastClose * 0.94).toFixed(2));
  // Base high cannot be lower than current close
  h3BaseHigh = Math.max(h3BaseHigh, lastClose);
  h3BaseHigh = Number(h3BaseHigh.toFixed(2));
  h3BaseLow = Number(h3BaseLow.toFixed(2));

  const curWMA10Level =
    lastWIdx >= 0 && wma10[lastWIdx] !== null
      ? Number(wma10[lastWIdx]!.toFixed(2))
      : curSMA50
      ? Number(curSMA50.toFixed(2))
      : Number((lastClose * 0.96).toFixed(2));

  const h3DipStop = Number(
    Math.max(
      0.05,
      Math.floor((curWMA10Level - 1.2 * (atrW[lastWIdx] || curATR)) / 0.05) * 0.05
    ).toFixed(2)
  );
  const h3DipStopDist = Number((curWMA10Level - h3DipStop).toFixed(2));
  const h3DipStopPct = Number(((h3DipStopDist / curWMA10Level) * 100).toFixed(2));
  const h3DipTarget = Number((curWMA10Level + 2.0 * h3DipStopDist).toFixed(2));

  const h3BreakStop = Number(
    Math.max(0.05, Math.floor(h3BaseLow / 0.05) * 0.05).toFixed(2)
  );
  const h3BreakStopDist = Number((h3BaseHigh - h3BreakStop).toFixed(2));
  const h3BreakStopPct = Number(((h3BreakStopDist / h3BaseHigh) * 100).toFixed(2));
  const h3BreakTarget = Number((h3BaseHigh + 2.0 * h3BreakStopDist).toFixed(2));
  const h3BreakDist = Number((((h3BaseHigh - lastClose) / lastClose) * 100).toFixed(2));

  const h3ExecutionPlan: HorizonExecutionPlan = {
    isReady: h3Status === 'READY',
    actionNote:
      h3Status === 'READY'
        ? `Stage 2 Breakout triggered (${h3Sig?.triggerType || 'Base breakout'}). Enter immediately within +2.0% limit ceiling.`
        : lastClose >= h3BaseHigh * 0.998
        ? `Testing 4-Week Base Consolidation High (₹${h3BaseHigh.toFixed(2)}). Enter on breakout above ₹${(h3BaseHigh * 1.002).toFixed(2)} or wait for institutional dip retest at 10-WMA (₹${curWMA10Level.toFixed(2)}).`
        : `Consolidating in Stage 2. Do NOT buy at current LTP ₹${lastClose.toFixed(2)}. Set GTT Buy Stop order above 4-Week High (₹${h3BaseHigh.toFixed(2)}) or wait for institutional dip retest at 10-WMA (₹${curWMA10Level.toFixed(2)}).`,
    immediateZone: {
      min: lastClose,
      max: Number((lastClose * 1.02).toFixed(2)),
    },
    pullbackDip: {
      label: 'Rising 10-WMA (50-DMA) Retest Floor',
      price: curWMA10Level,
      distancePct: Number((((curWMA10Level - lastClose) / lastClose) * 100).toFixed(2)),
      projectedStopPrice: h3DipStop,
      projectedStopPct: h3DipStopPct,
      projectedTargetPrice: h3DipTarget,
      projectedR: 2.0,
    },
    breakoutTrigger: {
      label: '4-Week Base Consolidation High',
      price: h3BaseHigh,
      distancePct: Math.max(0, h3BreakDist),
      projectedStopPrice: h3BreakStop,
      projectedStopPct: h3BreakStopPct,
      projectedTargetPrice: h3BreakTarget,
      projectedR: 2.0,
    },
  };

  // --- H4: Mansfield RS Leader Breakout ---
  const h4HasHistory = weeklyCandles.length >= 45;
  const h4Sig = h4HasHistory && !isIndexEtf
    ? SwingEngine.detectH4Signal(
        weeklyCandles,
        lastWIdx,
        sma30W,
        sma40W,
        mansfieldRS,
        atrW,
        macroRegime,
        upper,
        undefined,
        adxW
      )
    : null;
  const h4Blockers = [
    {
      label: 'Asset Guard: Exclude Index ETFs',
      pass: !isIndexEtf,
      detail: isIndexEtf
        ? 'Asset Guard: Broad Index ETFs excluded from CNC swing trading due to 0.28% delivery fee drag'
        : isCommodityEtf
        ? 'Commodity ETF Permitted'
        : 'Active Equity',
    },
    {
      label: 'History Guard: Minimum 45 Weeks Required',
      pass: h4HasHistory,
      detail: h4HasHistory
        ? `${weeklyCandles.length} weekly bars available`
        : `INSUFFICIENT_HISTORY: <45 weekly bars available (${weeklyCandles.length}w)`,
    },
    {
      label: 'Stacked Averages: Weekly Close > 30W-SMA > 40W-SMA',
      pass:
        curSMA30W !== null &&
        curSMA40W !== null &&
        curWClose > curSMA30W &&
        curSMA30W > curSMA40W,
      detail:
        curSMA30W && curSMA40W
          ? `₹${curWClose.toFixed(2)} > ₹${curSMA30W.toFixed(2)} > ₹${curSMA40W.toFixed(2)}`
          : '--',
    },
    {
      label: 'Mansfield RS vs Nifty > 0 (Institutional Leading)',
      pass: isCommodityEtf || (curMRS !== null && curMRS > 0),
      detail: isCommodityEtf
        ? 'Commodity ETF: Equity Mansfield RS bypassed'
        : curMRS !== null
        ? `MRS: ${curMRS > 0 ? '+' : ''}${curMRS.toFixed(2)}`
        : 'Warming up',
    },
    {
      label: '15–30W Consolidation Breakout / SMA30W Retest',
      pass: h4HasHistory && !isIndexEtf && h4Sig !== null,
      detail: isIndexEtf
        ? 'Index ETF restricted from Mansfield Leader setups'
        : !h4HasHistory
        ? 'History insufficient for base pattern'
        : h4Sig
        ? h4Sig.triggerType
        : 'Awaiting 15W+ range breakout',
    },
  ];
  const h4Status: 'READY' | 'WATCH' | 'NO_FIT' = !h4HasHistory || isIndexEtf
    ? 'NO_FIT'
    : h4Sig
    ? 'READY'
    : h4Blockers[2].pass && h4Blockers[3].pass
    ? 'WATCH'
    : 'NO_FIT';
  const h4Score = !h4HasHistory || isIndexEtf ? 0 : h4Sig ? 95 : h4Blockers[2].pass && h4Blockers[3].pass ? 65 : 25;
  const h4Stop = h4Sig
    ? h4Sig.stopPrice
    : Number(Math.max(0.05, Math.floor((lastClose - 1.5 * (atrW[lastWIdx] || curATR)) / 0.05) * 0.05).toFixed(2));
  const h4Target = Number((lastClose + 2.5 * (lastClose - h4Stop)).toFixed(2));

  let h4BaseHigh = -Infinity;
  let h4BaseLow = Infinity;
  const recent15Weeks = weeklyCandles.slice(Math.max(0, lastWIdx - 15), lastWIdx >= 0 ? lastWIdx : undefined);
  for (let k = 0; k < recent15Weeks.length; k++) {
    if (recent15Weeks[k].high > h4BaseHigh) h4BaseHigh = recent15Weeks[k].high;
    if (recent15Weeks[k].low < h4BaseLow) h4BaseLow = recent15Weeks[k].low;
  }
  if (!isFinite(h4BaseHigh) || h4BaseHigh <= 0) h4BaseHigh = Number((lastClose * 1.04).toFixed(2));
  if (!isFinite(h4BaseLow) || h4BaseLow <= 0) h4BaseLow = Number((lastClose * 0.90).toFixed(2));
  h4BaseHigh = Number(h4BaseHigh.toFixed(2));
  h4BaseLow = Number(h4BaseLow.toFixed(2));

  const h4Sma30WLevel =
    curSMA30W !== null ? Number(curSMA30W.toFixed(2)) : Number((lastClose * 0.92).toFixed(2));
  const h4DipStop = Number(
    Math.max(
      0.05,
      Math.floor((h4Sma30WLevel - 1.5 * (atrW[lastWIdx] || curATR)) / 0.05) * 0.05
    ).toFixed(2)
  );
  const h4DipStopDist = Number((h4Sma30WLevel - h4DipStop).toFixed(2));
  const h4DipStopPct = Number(((h4DipStopDist / h4Sma30WLevel) * 100).toFixed(2));
  const h4DipTarget = Number((h4Sma30WLevel + 2.5 * h4DipStopDist).toFixed(2));

  const h4BreakStop = Number(
    Math.max(0.05, Math.floor((h4BaseLow - 0.15 * (atrW[lastWIdx] || curATR)) / 0.05) * 0.05).toFixed(2)
  );
  const h4BreakStopDist = Number((h4BaseHigh - h4BreakStop).toFixed(2));
  const h4BreakStopPct = Number(((h4BreakStopDist / h4BaseHigh) * 100).toFixed(2));
  const h4BreakTarget = Number((h4BaseHigh + 2.5 * h4BreakStopDist).toFixed(2));

  const h4ExecutionPlan: HorizonExecutionPlan = {
    isReady: h4Status === 'READY',
    actionNote:
      h4Status === 'READY'
        ? `Mansfield RS Leader Breakout triggered (${h4Sig?.triggerType || '15W+ range breakout'}). Enter within +2.5% ceiling.`
        : `Stage 2 institutional leader in multi-quarter accumulation. Set alert for 15-Week High breakout (₹${h4BaseHigh.toFixed(2)}) or dip retest at 30W-SMA (₹${h4Sma30WLevel.toFixed(2)}).`,
    immediateZone: {
      min: lastClose,
      max: Number((lastClose * 1.025).toFixed(2)),
    },
    pullbackDip: {
      label: 'Rising 30-Week SMA Macro Anchor',
      price: h4Sma30WLevel,
      distancePct: Number((((h4Sma30WLevel - lastClose) / lastClose) * 100).toFixed(2)),
      projectedStopPrice: h4DipStop,
      projectedStopPct: h4DipStopPct,
      projectedTargetPrice: h4DipTarget,
      projectedR: 2.5,
    },
    breakoutTrigger: {
      label: '15-Week Accumulation Ceiling',
      price: h4BaseHigh,
      distancePct: Number((((h4BaseHigh - lastClose) / lastClose) * 100).toFixed(2)),
      projectedStopPrice: h4BreakStop,
      projectedStopPct: h4BreakStopPct,
      projectedTargetPrice: h4BreakTarget,
      projectedR: 2.5,
    },
  };

  return [
    {
      horizon: 'H1',
      name: 'Connors RSI-2 Snapback',
      subTitle: 'Tactical Mean Reversion (3D–3W)',
      status: h1Status,
      score: h1Score,
      atr: curATR,
      signal:
        h1Status === 'READY'
          ? {
              horizon: 'H1',
              symbol: upper,
              triggerDate: stockCandles[lastIdx].date,
              triggerBarIndex: lastIdx,
              triggerPrice: lastClose,
              maxEntryPrice: Number((lastClose * 1.015).toFixed(2)),
              stopPrice: h1Stop,
              stopDistance: Number((lastClose - h1Stop).toFixed(2)),
              targetPrice: h1Target,
              atr: curATR,
              regime: true,
              triggerType: 'H1_DEEP_FLUSH_RSI2',
              niftyRegime: macroRegime,
            }
          : null,
      blockers: h1Blockers,
      activeLevels: {
        entryPrice: h1Status === 'READY' ? lastClose : h1LowerBB,
        stopPrice: h1Status === 'READY' ? h1Stop : h1DipStop,
        targetPrice: h1Status === 'READY' ? h1Target : h1DipTarget,
        stopDistance: h1Status === 'READY' ? Number((lastClose - h1Stop).toFixed(2)) : h1DipStopDist,
        stopPct: h1Status === 'READY' ? Number((((lastClose - h1Stop) / lastClose) * 100).toFixed(2)) : h1DipStopPct,
        riskRewardR: 1.2,
        t1TargetPrice: h1Status === 'READY' ? h1Target : h1DipTarget,
        t1R: 0.80,
        t2TargetPrice: h1Status === 'READY' ? h1Target : h1DipTarget,
        t2R: 1.2,
        timeStopRule: 'Exit 100% on Close > 5-SMA (if gain >= 0.45R), or 10-EMA / Day-7 market stop',
      },
      executionPlan: h1ExecutionPlan,
    },
    {
      horizon: 'H2',
      name: 'Rising 50-SMA Rejection Bounce',
      subTitle: 'Institutional Floor Bounce (4W–12W)',
      status: h2Status,
      score: h2Score,
      atr: curATR,
      signal:
        h2Status === 'READY'
          ? {
              horizon: 'H2',
              symbol: upper,
              triggerDate: stockCandles[lastIdx].date,
              triggerBarIndex: lastIdx,
              triggerPrice: lastClose,
              maxEntryPrice: Number((lastClose * 1.015).toFixed(2)),
              stopPrice: h2Stop,
              stopDistance: Number((lastClose - h2Stop).toFixed(2)),
              targetPrice: h2Target,
              atr: curATR,
              regime: true,
              triggerType: 'H2_RISING_50SMA_REJECTION',
              niftyRegime: macroRegime,
            }
          : null,
      blockers: h2Blockers,
      activeLevels: {
        entryPrice: h2Status === 'READY' ? lastClose : h2Sma50Level,
        stopPrice: h2Status === 'READY' ? h2Stop : h2DipStop,
        targetPrice: h2Status === 'READY' ? h2Target : h2DipTarget,
        stopDistance: h2Status === 'READY' ? Number((lastClose - h2Stop).toFixed(2)) : h2DipStopDist,
        stopPct: h2Status === 'READY' ? Number((((lastClose - h2Stop) / lastClose) * 100).toFixed(2)) : h2DipStopPct,
        riskRewardR: 1.5,
        t1TargetPrice: Number(((h2Status === 'READY' ? lastClose : h2Sma50Level) + 0.80 * (h2Status === 'READY' ? (lastClose - h2Stop) : h2DipStopDist)).toFixed(2)),
        t1R: 0.80,
        t2TargetPrice: Number(((h2Status === 'READY' ? lastClose : h2Sma50Level) + 1.80 * (h2Status === 'READY' ? (lastClose - h2Stop) : h2DipStopDist)).toFixed(2)),
        t2R: 1.80,
        timeStopRule: 'T1 Lock (+0.80R) -> Move Stop to Breakeven, T2 (+1.80R) or Day-25 time stop',
      },
      executionPlan: h2ExecutionPlan,
    },
    {
      horizon: 'H3',
      name: 'Weinstein Stage 2 Breakout',
      subTitle: 'Positional Trend Continuation (12W–26W)',
      status: h3Status,
      score: h3Score,
      atr: curATR,
      signal: h3Sig,
      blockers: h3Blockers,
      activeLevels: {
        entryPrice: h3Status === 'READY' ? lastClose : curWMA10Level,
        stopPrice: h3Status === 'READY' ? h3Stop : h3DipStop,
        targetPrice: h3Status === 'READY' ? h3Target : h3DipTarget,
        stopDistance: h3Status === 'READY' ? Number((lastClose - h3Stop).toFixed(2)) : h3DipStopDist,
        stopPct: h3Status === 'READY' ? Number((((lastClose - h3Stop) / lastClose) * 100).toFixed(2)) : h3DipStopPct,
        riskRewardR: 2.0,
        t1TargetPrice: Number(((h3Status === 'READY' ? lastClose : curWMA10Level) + 0.68 * (h3Status === 'READY' ? (lastClose - h3Stop) : h3DipStopDist)).toFixed(2)),
        t1R: 0.68,
        t2TargetPrice: Number(((h3Status === 'READY' ? lastClose : curWMA10Level) + 2.0 * (h3Status === 'READY' ? (lastClose - h3Stop) : h3DipStopDist)).toFixed(2)),
        t2R: 2.0,
        timeStopRule: 'T1 Lock (+0.68R) -> Breakeven Ratchet, T2 (+2.0R) or Weekly Chandelier trail',
      },
      executionPlan: h3ExecutionPlan,
    },
    {
      horizon: 'H4',
      name: 'Mansfield RS Leading Breakout',
      subTitle: 'Macro Institutional Leader (26W–52W)',
      status: h4Status,
      score: h4Score,
      atr: curATR,
      signal: h4Sig,
      blockers: h4Blockers,
      activeLevels: {
        entryPrice: h4Status === 'READY' ? lastClose : h4Sma30WLevel,
        stopPrice: h4Status === 'READY' ? h4Stop : h4DipStop,
        targetPrice: h4Status === 'READY' ? h4Target : h4DipTarget,
        stopDistance: h4Status === 'READY' ? Number((lastClose - h4Stop).toFixed(2)) : h4DipStopDist,
        stopPct: h4Status === 'READY' ? Number((((lastClose - h4Stop) / lastClose) * 100).toFixed(2)) : h4DipStopPct,
        riskRewardR: 2.5,
        t1TargetPrice: Number(((h4Status === 'READY' ? lastClose : h4Sma30WLevel) + 0.68 * (h4Status === 'READY' ? (lastClose - h4Stop) : h4DipStopDist)).toFixed(2)),
        t1R: 0.68,
        t2TargetPrice: Number(((h4Status === 'READY' ? lastClose : h4Sma30WLevel) + 2.5 * (h4Status === 'READY' ? (lastClose - h4Stop) : h4DipStopDist)).toFixed(2)),
        t2R: 2.5,
        timeStopRule: 'T1 Lock (+0.68R) -> Breakeven Ratchet, T2 (+2.5R) or Weekly Chandelier trail',
      },
      executionPlan: h4ExecutionPlan,
    },
  ];
}

