import React, { useMemo, useState } from 'react';
import { Activity } from 'lucide-react';
import { SwingEngine, MarketRegime, Candle } from '../../engine/swingEngine';
import { HorizonEvaluation } from '../../engine/swingHorizonEvaluator';
import {
  buildEquityCurveAndDrawdown,
  getProvenReplayConfig,
  Regime2GateMap,
} from '../../engine/swingReplayAnalytics';

export interface SwingChartAndReplayProps {
  currentSymbol: string;
  currentHorizonEval: HorizonEvaluation;
  candles: Candle[];
  benchmarkCandles: Candle[];
  macroRegime: MarketRegime;
  regime2Series?: Regime2GateMap;
  selectedEntryMode: 'PULLBACK' | 'BREAKOUT';
  isLoadingCandles?: boolean;
  candleSource?: 'LIVE' | 'NONE';
}

export const SwingChartAndReplay: React.FC<SwingChartAndReplayProps> = React.memo(({
  currentSymbol,
  currentHorizonEval,
  candles,
  benchmarkCandles,
  macroRegime,
  regime2Series,
  selectedEntryMode,
  isLoadingCandles = false,
  candleSource = 'NONE',
}) => {
  const [showReplayTrades, setShowReplayTrades] = useState(false);
  const [hoveredCurveIdx, setHoveredCurveIdx] = useState<number | null>(null);
  const levels = currentHorizonEval.activeLevels;
  const isWeeklyHorizon = currentHorizonEval.horizon === 'H3' || currentHorizonEval.horizon === 'H4';

  const rawBars = useMemo(
    () => (isWeeklyHorizon ? SwingEngine.buildWeeklyCandles(candles, false) : candles),
    [candles, isWeeklyHorizon]
  );

  const visibleBars = useMemo(
    () => (isWeeklyHorizon ? rawBars.slice(-60) : rawBars.slice(-45)),
    [rawBars, isWeeklyHorizon]
  );

  const provenReplayConfig = useMemo(
    () => getProvenReplayConfig(currentHorizonEval.horizon, regime2Series),
    [currentHorizonEval.horizon, regime2Series]
  );

  // Memoized historical simulation using proven 10Y OOS per-horizon Regime 2.0 & filter config
  const replayResult = useMemo(
    () =>
      SwingEngine.replayStockHistory(
        candles,
        currentHorizonEval.horizon,
        macroRegime,
        benchmarkCandles,
        provenReplayConfig.options
      ),
    [candles, currentHorizonEval.horizon, macroRegime, benchmarkCandles, provenReplayConfig]
  );

  const equityCurve = useMemo(
    () => buildEquityCurveAndDrawdown(replayResult.trades),
    [replayResult.trades]
  );

  // O(1) lookup sets for historical trade entry/exit markers
  const { entryDatesSet, exitDatesSet } = useMemo(() => {
    const entries = new Set<string>();
    const exits = new Set<string>();
    for (const t of replayResult.trades) {
      if (t.entryDate) entries.add(t.entryDate);
      if (t.exitDate) exits.add(t.exitDate);
    }
    return { entryDatesSet: entries, exitDatesSet: exits };
  }, [replayResult]);

  // Memoized moving average overlays
  const { fastMAValues, slowMAValues } = useMemo(() => {
    const closesAll = rawBars.map((b) => b.close);
    const offset = Math.max(0, rawBars.length - visibleBars.length);
    return {
      fastMAValues: isWeeklyHorizon
        ? SwingEngine.calculateWMASeries(closesAll, 10).slice(offset)
        : SwingEngine.calculateSMASeries(closesAll, 20).slice(offset),
      slowMAValues: isWeeklyHorizon
        ? SwingEngine.calculateSMASeries(closesAll, 30).slice(offset)
        : SwingEngine.calculateSMASeries(closesAll, 50).slice(offset),
    };
  }, [rawBars, visibleBars.length, isWeeklyHorizon]);

  return (
  <div className="rounded-xl border border-terminal-border bg-terminal-panel p-5 space-y-4 font-mono">
    {(() => {
      const isWatchMode = currentHorizonEval.status === 'WATCH';
      const isBreakoutSelected = selectedEntryMode === 'BREAKOUT';
      const plan = currentHorizonEval.executionPlan;
      const lastClose = visibleBars.length > 0 ? visibleBars[visibleBars.length - 1].close : 0;

      const entryVal = levels?.entryPrice ?? lastClose;
      const stopVal = isWatchMode && plan?.pullbackDip
        ? (isBreakoutSelected && plan?.breakoutTrigger
            ? plan.breakoutTrigger.projectedStopPrice
            : plan.pullbackDip.projectedStopPrice)
        : (levels?.stopPrice ?? lastClose * 0.95);
      const breakoutVal = isWatchMode && plan?.breakoutTrigger ? plan.breakoutTrigger.price : null;
      const breakoutTargetVal = isWatchMode && plan?.breakoutTrigger ? plan.breakoutTrigger.projectedTargetPrice : null;
      const targetVal = isWatchMode && plan?.pullbackDip
        ? plan.pullbackDip.projectedTargetPrice
        : (levels?.targetPrice ?? lastClose * 1.10);

      // Auto-scale price Y-axis strictly without crushing candles
      const visibleLows = visibleBars.map((b) => b.low);
      const visibleHighs = visibleBars.map((b) => b.high);
      const minCandleLow = visibleLows.length > 0 ? Math.min(...visibleLows) : lastClose * 0.95;
      const maxCandleHigh = visibleHighs.length > 0 ? Math.max(...visibleHighs) : lastClose * 1.05;

      const chartMin = Math.min(minCandleLow, stopVal) * 0.985;
      const chartMax = Math.max(maxCandleHigh, breakoutVal ?? entryVal) * 1.03;
      const chartRange = chartMax - chartMin || 1;

      // Out-of-range target detection
      const isDipTargetOverflow = targetVal > chartMax;
      const isBreakTargetOverflow = breakoutTargetVal !== null && breakoutTargetVal > chartMax;

      const svgHeight = 220;
      const svgWidth = 1000;
      const rightGutterWidth = 120; // 120px dedicated right margin for guide lines and badges
      const candlePlotWidth = svgWidth - rightGutterWidth; // 880px
      const stepX = visibleBars.length > 0 ? candlePlotWidth / visibleBars.length : 1;

      const getY = (price: number) => {
        const norm = (price - chartMin) / chartRange;
        return (svgHeight - 16) - norm * (svgHeight - 32);
      };

      // Build MA path strings (strictly contained within candlePlotWidth)
      let fastPath = '';
      let slowPath = '';
      visibleBars.forEach((_, idx) => {
        const x = idx * stepX + stepX / 2;
        const fVal = fastMAValues[idx];
        if (fVal !== null && fVal >= chartMin * 0.95 && fVal <= chartMax * 1.05) {
          const y = getY(fVal);
          fastPath += fastPath === '' ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
        }
        const sVal = slowMAValues[idx];
        if (sVal !== null && sVal >= chartMin * 0.95 && sVal <= chartMax * 1.05) {
          const y = getY(sVal);
          slowPath += slowPath === '' ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
        }
      });

      // Construct and sort right-gutter price badges with anti-collision vertical spacing
      interface ChartPriceBadge {
        id: string;
        label: string;
        price: number;
        textColor: string;
        borderColor: string;
        bgColor: string;
        rawPercent: number;
        adjustedPercent: number;
      }

      const candidateBadges: ChartPriceBadge[] = [];

      if (stopVal >= chartMin && stopVal <= chartMax) {
        const raw = ((chartMax - stopVal) / chartRange) * 100;
        candidateBadges.push({
          id: 'stop',
          label: isWatchMode ? (isBreakoutSelected ? 'Break Stop' : 'Dip Stop') : 'Stop',
          price: stopVal,
          textColor: 'text-rose-400',
          borderColor: 'border-rose-500/40',
          bgColor: 'bg-[#12080D]/95',
          rawPercent: raw,
          adjustedPercent: raw,
        });
      }

      if (entryVal >= chartMin && entryVal <= chartMax) {
        const raw = ((chartMax - entryVal) / chartRange) * 100;
        candidateBadges.push({
          id: 'entry',
          label: isWatchMode ? 'Dip Entry' : 'Entry',
          price: entryVal,
          textColor: 'text-amber-400',
          borderColor: 'border-amber-500/40',
          bgColor: 'bg-[#140F08]/95',
          rawPercent: raw,
          adjustedPercent: raw,
        });
      }

      if (breakoutVal && breakoutVal >= chartMin && breakoutVal <= chartMax) {
        const raw = ((chartMax - breakoutVal) / chartRange) * 100;
        candidateBadges.push({
          id: 'breakout',
          label: 'Breakout',
          price: breakoutVal,
          textColor: 'text-cyan-400',
          borderColor: 'border-cyan-500/40',
          bgColor: 'bg-[#081318]/95',
          rawPercent: raw,
          adjustedPercent: raw,
        });
      }

      if (!isDipTargetOverflow && targetVal >= chartMin && targetVal <= chartMax) {
        const raw = ((chartMax - targetVal) / chartRange) * 100;
        candidateBadges.push({
          id: 'target',
          label: isWatchMode ? 'Dip Target' : 'Target',
          price: targetVal,
          textColor: 'text-emerald-400',
          borderColor: 'border-emerald-500/40',
          bgColor: 'bg-[#081510]/95',
          rawPercent: raw,
          adjustedPercent: raw,
        });
      }

      if (!isBreakTargetOverflow && breakoutTargetVal && breakoutTargetVal >= chartMin && breakoutTargetVal <= chartMax) {
        const raw = ((chartMax - breakoutTargetVal) / chartRange) * 100;
        candidateBadges.push({
          id: 'breakTarget',
          label: 'Break Target',
          price: breakoutTargetVal,
          textColor: 'text-cyan-300',
          borderColor: 'border-cyan-500/40',
          bgColor: 'bg-[#081318]/95',
          rawPercent: raw,
          adjustedPercent: raw,
        });
      }

      // Sort candidate badges from top to bottom (ascending rawPercent)
      candidateBadges.sort((a, b) => a.rawPercent - b.rawPercent);

      // Anti-collision relaxation: ensure minimum 8.5% vertical separation (~19px)
      const minGap = 8.5;
      for (let i = 1; i < candidateBadges.length; i++) {
        if (candidateBadges[i].adjustedPercent < candidateBadges[i - 1].adjustedPercent + minGap) {
          candidateBadges[i].adjustedPercent = candidateBadges[i - 1].adjustedPercent + minGap;
        }
      }
      if (candidateBadges.length > 0 && candidateBadges[candidateBadges.length - 1].adjustedPercent > 92) {
        candidateBadges[candidateBadges.length - 1].adjustedPercent = 92;
        for (let i = candidateBadges.length - 2; i >= 0; i--) {
          if (candidateBadges[i].adjustedPercent > candidateBadges[i + 1].adjustedPercent - minGap) {
            candidateBadges[i].adjustedPercent = candidateBadges[i + 1].adjustedPercent - minGap;
          }
        }
      }
      if (candidateBadges.length > 0 && candidateBadges[0].adjustedPercent < 8) {
        candidateBadges[0].adjustedPercent = 8;
        for (let i = 1; i < candidateBadges.length; i++) {
          if (candidateBadges[i].adjustedPercent < candidateBadges[i - 1].adjustedPercent + minGap) {
            candidateBadges[i].adjustedPercent = candidateBadges[i - 1].adjustedPercent + minGap;
          }
        }
      }

      return (
        <>
          <div className="flex items-center justify-between border-b border-terminal-border pb-3">
            <div className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-indigo-400" />
              <span className="text-sm font-bold text-white uppercase tracking-wider">
                Technical Price Action &amp; Indicator Overlays
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>{isWeeklyHorizon ? 'Weekly Bars' : 'Daily Bars'}</span>
              <span>&bull;</span>
              <span>{rawBars.length} closed bars loaded</span>
            </div>
          </div>

          {/* SVG Candlestick Chart with Native Vectors */}
          {visibleBars.length > 5 ? (
            <div className="w-full bg-[#090D16] rounded-xl border border-terminal-border p-3 relative overflow-hidden">
              {/* Pinned Top-Right Badges for Out-of-Range Targets */}
              <div className="absolute top-3 right-3 flex flex-col items-end gap-1.5 pointer-events-none z-10 font-mono">
                {isBreakTargetOverflow && breakoutTargetVal && (
                  <div className="px-2.5 py-1 rounded bg-cyan-950/90 border border-cyan-500/50 text-cyan-300 text-[11px] font-bold shadow-lg">
                    🎯 Breakout Target: ₹{breakoutTargetVal.toFixed(2)} (+{(((breakoutTargetVal - lastClose) / lastClose) * 100).toFixed(1)}%)
                  </div>
                )}
                {isDipTargetOverflow && targetVal && (
                  <div className="px-2.5 py-1 rounded bg-emerald-950/90 border border-emerald-500/50 text-emerald-300 text-[11px] font-bold shadow-lg">
                    🎯 Dip Target: ₹{targetVal.toFixed(2)} (+{(((targetVal - lastClose) / lastClose) * 100).toFixed(1)}%)
                  </div>
                )}
              </div>

              {/* SVG Canvas */}
              <div className="relative w-full h-56">
                <svg
                  className="w-full h-full"
                  viewBox="0 0 1000 220"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`${currentSymbol} ${currentHorizonEval.horizon} candlestick price action and moving averages chart`}
                >
                  {/* Moving Average Curves */}
                  {fastPath && (
                    <path
                      d={fastPath}
                      fill="none"
                      stroke="#22D3EE"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity="0.85"
                    />
                  )}
                  {slowPath && (
                    <path
                      d={slowPath}
                      fill="none"
                      stroke="#818CF8"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity="0.85"
                    />
                  )}

                  {/* Level Guide Lines within visible domain */}
                  {stopVal >= chartMin && stopVal <= chartMax && (
                    <line
                      x1="0"
                      y1={getY(stopVal)}
                      x2="1000"
                      y2={getY(stopVal)}
                      stroke="#F43F5E"
                      strokeWidth="1"
                      strokeDasharray="4 3"
                      opacity="0.75"
                    />
                  )}
                  {entryVal >= chartMin && entryVal <= chartMax && (
                    <line
                      x1="0"
                      y1={getY(entryVal)}
                      x2="1000"
                      y2={getY(entryVal)}
                      stroke="#F59E0B"
                      strokeWidth="1"
                      strokeDasharray="4 3"
                      opacity="0.75"
                    />
                  )}
                  {breakoutVal && breakoutVal >= chartMin && breakoutVal <= chartMax && (
                    <line
                      x1="0"
                      y1={getY(breakoutVal)}
                      x2="1000"
                      y2={getY(breakoutVal)}
                      stroke="#22D3EE"
                      strokeWidth="1"
                      strokeDasharray="4 3"
                      opacity="0.75"
                    />
                  )}
                  {!isDipTargetOverflow && targetVal >= chartMin && targetVal <= chartMax && (
                    <line
                      x1="0"
                      y1={getY(targetVal)}
                      x2="1000"
                      y2={getY(targetVal)}
                      stroke="#10B981"
                      strokeWidth="1"
                      strokeDasharray="4 3"
                      opacity="0.75"
                    />
                  )}
                  {!isBreakTargetOverflow && breakoutTargetVal && breakoutTargetVal >= chartMin && breakoutTargetVal <= chartMax && (
                    <line
                      x1="0"
                      y1={getY(breakoutTargetVal)}
                      x2="1000"
                      y2={getY(breakoutTargetVal)}
                      stroke="#22D3EE"
                      strokeWidth="1"
                      strokeDasharray="4 3"
                      opacity="0.75"
                    />
                  )}
                  {lastClose >= chartMin && lastClose <= chartMax && (
                    <line
                      x1="0"
                      y1={getY(lastClose)}
                      x2="1000"
                      y2={getY(lastClose)}
                      stroke="#94A3B8"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                      opacity="0.6"
                    />
                  )}

                  {/* Candles & Historical Entry/Exit Markers */}
                  {visibleBars.map((bar, idx) => {
                    const cx = idx * stepX + stepX / 2;
                    const isGreen = bar.close >= bar.open;
                    const yHigh = getY(bar.high);
                    const yLow = getY(bar.low);
                    const yOpen = getY(bar.open);
                    const yClose = getY(bar.close);
                    const yTop = Math.min(yOpen, yClose);
                    const bodyH = Math.max(2, Math.abs(yClose - yOpen));
                    const bodyW = Math.max(3, Math.min(10, stepX * 0.72));

                    // Check historical trade match
                    const hasEntry = entryDatesSet.has(bar.date);
                    const hasExit = exitDatesSet.has(bar.date);

                    return (
                      <g key={idx} className="cursor-pointer">
                        {/* Wick */}
                        <line
                          x1={cx}
                          y1={yHigh}
                          x2={cx}
                          y2={yLow}
                          stroke={isGreen ? '#10B981' : '#F43F5E'}
                          strokeWidth="1.2"
                        />
                        {/* Body */}
                        <rect
                          x={cx - bodyW / 2}
                          y={yTop}
                          width={bodyW}
                          height={bodyH}
                          fill={isGreen ? '#34D399' : '#F43F5E'}
                          rx="1"
                        />
                        {/* Trade Entry Marker */}
                        {hasEntry && (
                          <polygon
                            points={`${cx},${yLow + 4} ${cx - 4},${yLow + 12} ${cx + 4},${yLow + 12}`}
                            fill="#10B981"
                          />
                        )}
                        {/* Trade Exit Marker */}
                        {hasExit && (
                          <polygon
                            points={`${cx},${yHigh - 4} ${cx - 4},${yHigh - 12} ${cx + 4},${yHigh - 12}`}
                            fill="#F43F5E"
                          />
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* Text Price Badges positioned strictly in clean right gutter */}
                <div className="absolute inset-y-0 right-2 w-[114px] pointer-events-none font-mono">
                  {candidateBadges.map((badge) => (
                    <div
                      key={badge.id}
                      className={`absolute right-0 flex items-center justify-end px-2 py-0.5 rounded border text-[10px] font-mono font-bold tracking-tight shadow-md backdrop-blur-sm whitespace-nowrap ${badge.textColor} ${badge.borderColor} ${badge.bgColor}`}
                      style={{
                        top: `${badge.adjustedPercent}%`,
                        transform: 'translateY(-50%)',
                      }}
                    >
                      {badge.label}: ₹{badge.price.toFixed(2)}
                    </div>
                  ))}
                </div>
              </div>

              {/* Timeline & Indicator Legend Footer */}
              <div className="flex flex-wrap items-center justify-between text-[10px] text-slate-400 pt-2 border-t border-terminal-border/60 font-mono mt-1">
                <span>{visibleBars[0]?.date}</span>
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1 text-cyan-400 font-bold">
                    <span className="w-2.5 h-0.5 bg-cyan-400 inline-block"></span>
                    {isWeeklyHorizon ? '10-WMA' : '20-SMA'}
                  </span>
                  <span className="flex items-center gap-1 text-indigo-400 font-bold">
                    <span className="w-2.5 h-0.5 bg-indigo-400 inline-block"></span>
                    {isWeeklyHorizon ? '30W-SMA' : '50-SMA'}
                  </span>
                  <span className="text-slate-500">
                    ▲/▼ Entries &amp; Exits
                  </span>
                </div>
                <span>{visibleBars[visibleBars.length - 1]?.date}</span>
              </div>
            </div>
          ) : (
            <div className="h-48 flex items-center justify-center text-slate-500 text-xs font-mono">
              {isLoadingCandles ? 'Loading Historical Price Action...' : `No closed candlestick bars returned on NSE for ${currentSymbol.toUpperCase()}`}
            </div>
          )}

          {/* 10-Year / Full-History Quantitative Performance Replay Strip */}
          {(() => {
            const firstDate = candles.length > 0 ? candles[0].date : '';
            const lastDate = candles.length > 0 ? candles[candles.length - 1].date : '';
            const spanYears =
              firstDate && lastDate
                ? Math.max(0.1, (new Date(`${lastDate}T00:00:00Z`).getTime() - new Date(`${firstDate}T00:00:00Z`).getTime()) / (365.25 * 86_400_000))
                : 0;
            const spanLabel = spanYears >= 8.5 ? '10-Year' : spanYears >= 4.5 && spanYears < 5.5 ? '5-Year' : `${spanYears.toFixed(1)}-Year`;
            const expectancyR = replayResult.tradeCount > 0 ? replayResult.netR / replayResult.tradeCount : 0;
            const winCount = replayResult.trades.filter((t) => t.netR > 0).length;
            const isLiveReal = candleSource === 'LIVE';

            return (
          <details className="rounded-xl border border-indigo-500/20 bg-[#090D16] p-4 group">
            <summary className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-300 cursor-pointer list-none select-none">
              <div className="flex flex-wrap items-center gap-2">
                <span className="uppercase tracking-wider group-open:text-indigo-300">
                  <span className="inline-block transition-transform group-open:rotate-90 mr-1">▸</span>
                  View {spanLabel} Track Record &bull; {currentSymbol} ({currentHorizonEval.horizon})
                </span>
                <span
                  className="text-[10px] px-2 py-0.5 rounded border font-mono bg-indigo-950/60 border-indigo-500/40 text-indigo-300"
                  title="Proven 10-year NSE out-of-sample filter configuration active for this horizon"
                >
                  {provenReplayConfig.filterLabel}
                </span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded border font-mono ${
                    isLiveReal
                      ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-950/60 border-rose-500/40 text-rose-300'
                  }`}
                >
                  {isLiveReal ? 'REAL UPSTOX DATA' : 'NO LIVE DATA'}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                {replayResult.tradeCount > 0
                  ? `${replayResult.winRate}% Win • PF ${replayResult.profitFactor.toFixed(2)} • ${replayResult.netR >= 0 ? '+' : ''}${replayResult.netR.toFixed(1)}R (${replayResult.tradeCount} trades)`
                  : firstDate && lastDate
                  ? `${firstDate} → ${lastDate} • 0 trades`
                  : 'Connect Upstox for live history'}
              </span>
            </summary>

            <div className="mt-3 pt-3 border-t border-slate-800/80 space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
              <div className="rounded-lg bg-terminal-card p-2.5 border border-terminal-border">
                <span className="text-[10px] text-slate-400 block">Win Rate</span>
                <span className={`text-base font-black ${
                  replayResult.tradeCount === 0
                    ? 'text-slate-400'
                    : replayResult.netR >= 0 && replayResult.winRate >= 50
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                }`}>
                  {replayResult.tradeCount > 0 ? `${replayResult.winRate}%` : '—'}
                </span>
                <span className="text-[9px] text-slate-500 block mt-0.5">
                  {replayResult.tradeCount > 0
                    ? `${winCount}/${replayResult.tradeCount} winning trades`
                    : 'No setups triggered'}
                </span>
              </div>

              <div className="rounded-lg bg-terminal-card p-2.5 border border-terminal-border">
                <span className="text-[10px] text-slate-400 block">Profit Factor</span>
                <span className="text-base font-black text-white">
                  {replayResult.tradeCount > 0 ? replayResult.profitFactor.toFixed(2) : '—'}
                </span>
                <span className="text-[9px] text-slate-500 block mt-0.5">
                  {replayResult.profitFactor >= 1.5 ? 'Strong (>1.5x gains to loss)' : `vs ${replayResult.benchmarkPF.toFixed(2)} baseline`}
                </span>
              </div>

              <div className="rounded-lg bg-terminal-card p-2.5 border border-terminal-border">
                <span className="text-[10px] text-slate-400 block">Net Profit / Expectancy</span>
                <span className={`text-base font-black ${replayResult.netR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {replayResult.tradeCount > 0
                    ? `${replayResult.netR >= 0 ? '+' : ''}${replayResult.netR.toFixed(2)} R`
                    : '0.00 R'}
                </span>
                <span className="text-[9px] text-slate-400 block mt-0.5" title="Expectancy = average R per trade">
                  {replayResult.tradeCount > 0
                    ? `Exp: ${expectancyR >= 0 ? '+' : ''}${expectancyR.toFixed(2)}R / trade`
                    : '1R = risk per trade'}
                </span>
              </div>

              <div className="rounded-lg bg-terminal-card p-2.5 border border-terminal-border">
                <span className="text-[10px] text-slate-400 block">Max Losing Streak Drop</span>
                <span className={`text-base font-black ${replayResult.maxDrawdownR < 0 ? 'text-rose-400' : 'text-slate-300'}`}>
                  {replayResult.tradeCount > 0 ? `${replayResult.maxDrawdownR.toFixed(2)} R` : '0.00 R'}
                </span>
                <span className="text-[9px] text-slate-500 block mt-0.5">
                  Deepest historical dip
                </span>
              </div>
            </div>

            {/* Native SVG Cumulative R Equity Curve & Drawdown Sub-Plot */}
            <div className="rounded-lg border border-terminal-border bg-[#0B0F19] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="font-bold text-slate-200">
                  Cumulative R Equity Curve &amp; Drawdown ({spanLabel})
                </span>
                {equityCurve.points.length >= 2 && (
                  <div className="flex items-center gap-3 text-[10px] tabular-nums">
                    <span className={equityCurve.finalCumR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      End: {equityCurve.finalCumR >= 0 ? '+' : ''}
                      {equityCurve.finalCumR.toFixed(2)}R
                    </span>
                    <span className="text-rose-400">
                      Max DD: {equityCurve.maxDrawdownR.toFixed(2)}R
                    </span>
                  </div>
                )}
              </div>

              {equityCurve.points.length < 2 ? (
                <div className="rounded border border-slate-800/80 bg-terminal-card/50 px-3 py-4 text-center text-[11px] font-sans text-slate-400">
                  {equityCurve.points.length === 0
                    ? 'Not enough completed trades (0 trades) to plot an equity curve on this ticker.'
                    : `Only 1 completed trade (${equityCurve.points[0].exitDate}: ${equityCurve.points[0].tradeNetR >= 0 ? '+' : ''}${equityCurve.points[0].tradeNetR.toFixed(2)}R) — at least 2 trades are required to draw an equity curve.`}
                </div>
              ) : (
                (() => {
                  const pts = equityCurve.points;
                  const svgW = 860;
                  const svgH = 156;
                  const padL = 40;
                  const padR = 14;
                  const padT = 12;
                  const eqH = 88;
                  const ddTop = 112;
                  const ddH = 32;
                  const plotW = svgW - padL - padR;

                  const cumVals = [0, ...pts.map((p) => p.cumR)];
                  const minCum = Math.min(...cumVals);
                  const maxCum = Math.max(...cumVals);
                  const cumRange = maxCum - minCum || 1;
                  const yEq = (val: number) =>
                    padT + eqH - ((val - minCum) / cumRange) * eqH;
                  const zeroY = yEq(0);

                  const minDd = Math.min(0, ...pts.map((p) => p.drawdownR));
                  const ddRange = Math.abs(minDd) || 1;
                  const yDd = (val: number) =>
                    ddTop + (Math.abs(Math.min(0, val)) / ddRange) * ddH;

                  const xAt = (idx: number) =>
                    padL + ((idx + 1) / pts.length) * plotW;

                  const eqLinePath = [
                    `M ${padL.toFixed(1)} ${zeroY.toFixed(1)}`,
                    ...pts.map((p, idx) => `L ${xAt(idx).toFixed(1)} ${yEq(p.cumR).toFixed(1)}`),
                  ].join(' ');

                  const ddAreaPath = [
                    `M ${padL.toFixed(1)} ${ddTop.toFixed(1)}`,
                    ...pts.map((p, idx) => `L ${xAt(idx).toFixed(1)} ${yDd(p.drawdownR).toFixed(1)}`),
                    `L ${xAt(pts.length - 1).toFixed(1)} ${ddTop.toFixed(1)}`,
                    'Z',
                  ].join(' ');

                  const strokeColor = equityCurve.finalCumR >= 0 ? '#10b981' : '#f43f5e';
                  const hoveredPt =
                    hoveredCurveIdx !== null && hoveredCurveIdx >= 0 && hoveredCurveIdx < pts.length
                      ? pts[hoveredCurveIdx]
                      : null;

                  return (
                    <div className="relative">
                      <svg
                        viewBox={`0 0 ${svgW} ${svgH}`}
                        className="w-full h-40 select-none overflow-visible"
                        onMouseLeave={() => setHoveredCurveIdx(null)}
                      >
                        {/* 0R Baseline */}
                        <line
                          x1={padL}
                          y1={zeroY}
                          x2={svgW - padR}
                          y2={zeroY}
                          stroke="#475569"
                          strokeDasharray="4 4"
                          strokeWidth="1"
                        />
                        {Math.abs(zeroY - (padT + 8)) >= 12 &&
                          Math.abs(zeroY - (padT + eqH)) >= 12 && (
                            <text
                              x={padL - 6}
                              y={zeroY + 3}
                              textAnchor="end"
                              className="fill-slate-400 text-[9px] font-mono tabular-nums"
                            >
                              0R
                            </text>
                          )}
                        <text
                          x={padL - 6}
                          y={padT + 8}
                          textAnchor="end"
                          className="fill-slate-500 text-[9px] font-mono tabular-nums"
                        >
                          {maxCum >= 0 ? `+${maxCum.toFixed(1)}` : maxCum.toFixed(1)}
                        </text>
                        <text
                          x={padL - 6}
                          y={padT + eqH}
                          textAnchor="end"
                          className="fill-slate-500 text-[9px] font-mono tabular-nums"
                        >
                          {minCum.toFixed(1)}
                        </text>

                        {/* Equity Curve Line */}
                        <path
                          d={eqLinePath}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />

                        {/* Drawdown Baseline & Shaded Band */}
                        <line
                          x1={padL}
                          y1={ddTop}
                          x2={svgW - padR}
                          y2={ddTop}
                          stroke="#334155"
                          strokeWidth="1"
                        />
                        <path d={ddAreaPath} fill="rgba(244, 63, 94, 0.22)" />
                        <text
                          x={padL - 6}
                          y={ddTop + 8}
                          textAnchor="end"
                          className="fill-rose-400/80 text-[8px] font-mono"
                        >
                          DD
                        </text>

                        {/* Hover Crosshair & Hit Targets */}
                        {hoveredPt && (
                          <>
                            <line
                              x1={xAt(hoveredPt.index)}
                              y1={padT}
                              x2={xAt(hoveredPt.index)}
                              y2={ddTop + ddH}
                              stroke="#94a3b8"
                              strokeDasharray="2 2"
                              strokeWidth="1"
                            />
                            <circle
                              cx={xAt(hoveredPt.index)}
                              cy={yEq(hoveredPt.cumR)}
                              r="4"
                              fill={strokeColor}
                              stroke="#0B0F19"
                              strokeWidth="1.5"
                            />
                          </>
                        )}
                        {pts.map((p, idx) => {
                          const x = xAt(idx);
                          const sliceW = Math.max(4, plotW / pts.length);
                          return (
                            <rect
                              key={`${p.exitDate}-${idx}`}
                              x={x - sliceW / 2}
                              y={padT}
                              width={sliceW}
                              height={ddTop + ddH - padT}
                              fill="transparent"
                              onMouseEnter={() => setHoveredCurveIdx(idx)}
                            />
                          );
                        })}
                      </svg>

                      {hoveredPt && (
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded bg-slate-900/90 border border-slate-700/80 px-2.5 py-1 text-[10px] font-mono tabular-nums text-slate-200">
                          <span>Exit: {hoveredPt.exitDate}</span>
                          <span className={hoveredPt.tradeNetR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            Trade: {hoveredPt.tradeNetR >= 0 ? '+' : ''}
                            {hoveredPt.tradeNetR.toFixed(2)}R
                          </span>
                          <span className={hoveredPt.cumR >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                            Cumulative: {hoveredPt.cumR >= 0 ? '+' : ''}
                            {hoveredPt.cumR.toFixed(2)}R
                          </span>
                          <span className="text-rose-400">
                            Drawdown: {hoveredPt.drawdownR.toFixed(2)}R
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })()
              )}
            </div>

            {/* Plain-English Layman Summary */}
            <div className="rounded-lg border border-slate-800/80 bg-terminal-card/60 px-3 py-2 text-[11px] font-sans text-slate-400 leading-relaxed">
              {replayResult.tradeCount === 0 ? (
                <span>
                  <strong className="text-slate-300">How to read this:</strong> No historical setups matched this strategy on {currentSymbol} over this {spanLabel.toLowerCase()} window.
                </span>
              ) : (
                <span>
                  <strong className="text-slate-300">In plain English:</strong>{' '}
                  {replayResult.netR > 0 && replayResult.profitFactor >= 1.0 ? (
                    <>
                      This strategy was <span className="text-emerald-400 font-semibold">profitable</span> on {currentSymbol} over the {spanLabel.toLowerCase()} window (total gains exceeded losses, Profit Factor {replayResult.profitFactor.toFixed(2)} &gt; 1.0, Win Rate {replayResult.winRate}%).{' '}
                    </>
                  ) : (
                    <>
                      This strategy was <span className="text-rose-400 font-semibold">unprofitable</span> on {currentSymbol} over the {spanLabel.toLowerCase()} window—even with a {replayResult.winRate}% win rate, losing trades were larger than winning ones (Profit Factor {replayResult.profitFactor.toFixed(2)} &lt; 1.0).{' '}
                    </>
                  )}
                  <span className="text-slate-500">
                    (1R = your fixed risk per trade; worst losing streak dipped {Math.abs(replayResult.maxDrawdownR).toFixed(2)}× that risk.)
                  </span>
                </span>
              )}
            </div>

            {replayResult.trades.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowReplayTrades((prev) => !prev)}
                  className="text-[11px] font-mono font-bold text-cyan-300 hover:text-cyan-200 underline cursor-pointer"
                >
                  {showReplayTrades
                    ? `Hide ${spanLabel} Historical Trades (${replayResult.trades.length})`
                    : `View ${spanLabel} Historical Trades & Success Rates (${replayResult.trades.length} trades)`}
                </button>

                {showReplayTrades && (
                  <div className="mt-2 max-h-60 overflow-y-auto rounded-lg border border-terminal-border bg-terminal-card">
                    <table className="w-full text-left text-[11px] font-mono">
                      <thead className="sticky top-0 bg-slate-900 text-slate-400 border-b border-terminal-border">
                        <tr>
                          <th className="px-2.5 py-1.5">Entry</th>
                          <th className="px-2.5 py-1.5">Exit</th>
                          <th className="px-2.5 py-1.5 text-right">Entry ₹</th>
                          <th className="px-2.5 py-1.5 text-right">Exit ₹</th>
                          <th className="px-2.5 py-1.5 text-right">Net R</th>
                          <th className="px-2.5 py-1.5">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {[...replayResult.trades].reverse().map((tr, idx) => (
                          <tr key={`${tr.entryDate}-${idx}`} className="hover:bg-slate-900/40">
                            <td className="px-2.5 py-1 text-slate-300">{tr.entryDate}</td>
                            <td className="px-2.5 py-1 text-slate-300">{tr.exitDate}</td>
                            <td className="px-2.5 py-1 text-right text-slate-200">₹{tr.entryPrice.toFixed(2)}</td>
                            <td className="px-2.5 py-1 text-right text-slate-200">₹{tr.exitPrice.toFixed(2)}</td>
                            <td
                              className={`px-2.5 py-1 text-right font-bold ${
                                tr.netR > 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {tr.netR >= 0 ? '+' : ''}
                              {tr.netR.toFixed(2)}R
                            </td>
                            <td className="px-2.5 py-1 text-slate-400">{tr.exitReason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
            </div>
          </details>
            );
          })()}
        </>
      );
    })()}
  </div>
  );
});

SwingChartAndReplay.displayName = 'SwingChartAndReplay';
