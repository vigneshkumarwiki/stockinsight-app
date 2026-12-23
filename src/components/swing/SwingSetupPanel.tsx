import React, { useMemo, useState } from 'react';
import {
  ShieldAlert,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  Info,
  Activity,
  Zap,
  Copy,
  Check,
} from 'lucide-react';
import { Holding } from '../../types/portfolio';
import { SwingEngine, MarketRegime, Candle } from '../../engine/swingEngine';
import { HorizonEvaluation } from '../../engine/swingHorizonEvaluator';
import {
  computeOutcomeOdds,
  formatGttBlueprintText,
  getProvenReplayConfig,
  Regime2GateMap,
} from '../../engine/swingReplayAnalytics';

export interface SwingSetupPanelProps {
  currentSymbol: string;
  currentHorizonEval: HorizonEvaluation;
  candles: Candle[];
  benchmarkCandles: Candle[];
  macroRegime: MarketRegime;
  regime2Series?: Regime2GateMap;
  isPausedByClimate?: boolean;
  capital: number;
  riskPctOverride: number | null;
  effectiveRiskPct: number;
  rupeeRiskAllocated: number;
  suggestedQty: number;
  totalExposure: number;
  exposurePct: number;
  isHighGapRisk: boolean;
  selectedEntryMode: 'PULLBACK' | 'BREAKOUT';
  onSelectEntryMode: (mode: 'PULLBACK' | 'BREAKOUT') => void;
  existingHolding?: Holding;
}

export const SwingSetupPanel: React.FC<SwingSetupPanelProps> = ({
  currentSymbol,
  currentHorizonEval,
  candles,
  benchmarkCandles,
  macroRegime,
  regime2Series,
  isPausedByClimate = false,
  capital,
  riskPctOverride,
  effectiveRiskPct,
  rupeeRiskAllocated,
  suggestedQty,
  totalExposure,
  exposurePct,
  isHighGapRisk,
  selectedEntryMode,
  onSelectEntryMode,
  existingHolding,
}) => {
  const levels = currentHorizonEval.activeLevels;
  const [copiedGtt, setCopiedGtt] = useState(false);

  const provenConfig = useMemo(
    () => getProvenReplayConfig(currentHorizonEval.horizon, regime2Series),
    [currentHorizonEval.horizon, regime2Series]
  );

  const outcomeOdds = useMemo(() => {
    if (candles.length < 35) return computeOutcomeOdds([]);
    const replay = SwingEngine.replayStockHistory(
      candles,
      currentHorizonEval.horizon,
      macroRegime,
      benchmarkCandles,
      provenConfig.options
    );
    return computeOutcomeOdds(replay.trades);
  }, [candles, currentHorizonEval.horizon, macroRegime, benchmarkCandles, provenConfig]);

  const handleCopyGtt = async (text: string) => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        // Ignore if clipboard is strictly blocked
      }
    }
    setCopiedGtt(true);
    setTimeout(() => setCopiedGtt(false), 2000);
  };

  return (
    <>
  {currentHorizonEval.status === 'READY' || currentHorizonEval.status === 'WATCH' ? (
    /* =================================================================
       ACTIVE SETUP EXECUTION & RISK SIZING CARD (DUAL MODE)
       ================================================================= */
    (() => {
      const isReadyMode = currentHorizonEval.status === 'READY';
      const isWatchMode = currentHorizonEval.status === 'WATCH';
      const plan = currentHorizonEval.executionPlan;

      // Compute adaptive position sizing: togglable between Pullback and Breakout
      const isBreakoutSelected = selectedEntryMode === 'BREAKOUT';
      const targetEntry = isWatchMode
        ? (isBreakoutSelected && plan?.breakoutTrigger
            ? plan.breakoutTrigger.price
            : plan?.pullbackDip
            ? plan.pullbackDip.price
            : levels?.entryPrice || 0)
        : (levels?.entryPrice || 0);

      const targetStop = isWatchMode
        ? (isBreakoutSelected && plan?.breakoutTrigger
            ? plan.breakoutTrigger.projectedStopPrice
            : plan?.pullbackDip
            ? plan.pullbackDip.projectedStopPrice
            : levels?.stopPrice || 0)
        : (levels?.stopPrice || 0);

      const lastDaily = candles.length > 0 ? candles[candles.length - 1] : null;
      const dailyAtrPct =
        lastDaily && lastDaily.close > 0 && currentHorizonEval?.atr
          ? currentHorizonEval.atr / lastDaily.close
          : undefined;
      const targetPosCalc = SwingEngine.calculatePositionSize(
        capital,
        targetEntry,
        targetStop,
        macroRegime,
        riskPctOverride,
        dailyAtrPct
      );
      const targetSuggestedQty = targetPosCalc.suggestedQty;
      const targetTotalExposure = targetPosCalc.totalExposure;
      const targetExposurePct = targetPosCalc.exposurePct;
      const targetStopDist = targetPosCalc.stopDistance;

      return (
        <div className="space-y-4">
          <div className={`rounded-xl border p-5 shadow-xl space-y-4 font-mono ${
            isReadyMode
              ? 'border-emerald-500/40 bg-[#0A1916]'
              : 'border-amber-500/40 bg-[#141824]'
          }`}>
            {/* Header Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-terminal-border pb-3">
              <div className="flex items-center gap-2">
                {isReadyMode ? (
                  <Zap className="h-5 w-5 text-emerald-400" />
                ) : (
                  <Activity className="h-5 w-5 text-amber-400" />
                )}
                <span className="text-sm font-bold text-white uppercase tracking-wider">
                  {isReadyMode
                    ? 'Trade Plan • Ready to Buy'
                    : 'Trade Plan • Watch Levels'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {(() => {
                  const targetT1 = isWatchMode
                    ? (isBreakoutSelected && plan?.breakoutTrigger
                        ? plan.breakoutTrigger.projectedTargetPrice
                        : plan?.pullbackDip
                        ? plan.pullbackDip.projectedTargetPrice
                        : levels?.t1TargetPrice || levels?.targetPrice || 0)
                    : (levels?.t1TargetPrice || levels?.targetPrice || 0);
                  const targetT2 = levels?.t2TargetPrice;
                  const isCopyDisabled =
                    isPausedByClimate ||
                    targetSuggestedQty <= 0 ||
                    targetEntry <= 0 ||
                    targetStop <= 0;

                  const horizonTitle =
                    currentHorizonEval.horizon === 'H4'
                      ? 'Market Leader'
                      : currentHorizonEval.horizon === 'H3'
                      ? 'Stage 2 Breakout'
                      : currentHorizonEval.horizon === 'H2'
                      ? 'Trend Dip Buy'
                      : 'Quick Snapback';

                  const blueprintText = formatGttBlueprintText({
                    symbol: currentSymbol,
                    horizon: currentHorizonEval.horizon,
                    horizonTitle,
                    entryPrice: targetEntry,
                    stopPrice: targetStop,
                    t1Price: targetT1,
                    t2Price: targetT2,
                    qty: targetSuggestedQty,
                    totalCapitalNeeded: targetTotalExposure,
                    maxLossRupees: rupeeRiskAllocated,
                  });

                  return (
                    <button
                      type="button"
                      disabled={isCopyDisabled}
                      onClick={() => handleCopyGtt(blueprintText)}
                      title={
                        isPausedByClimate
                          ? 'Disabled while Market Climate pauses this horizon'
                          : isCopyDisabled
                          ? 'Disabled: position sizing is not viable'
                          : 'Copy broker-ready GTT execution plan to clipboard'
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-mono font-bold transition-all ${
                        isCopyDisabled
                          ? 'border-slate-700 bg-slate-800/50 text-slate-500 cursor-not-allowed'
                          : copiedGtt
                          ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300 cursor-pointer'
                          : 'border-indigo-500/40 bg-indigo-600/20 hover:bg-indigo-600 hover:text-white text-indigo-200 cursor-pointer'
                      }`}
                    >
                      {copiedGtt ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedGtt ? 'Copied!' : 'Copy GTT Plan'}</span>
                    </button>
                  );
                })()}
              </div>
            </div>

            {/* Action Directive Notice when in Pullback / Watchlist State */}
            {isWatchMode && plan?.actionNote && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-amber-300 uppercase tracking-wide mr-1.5">Action Directive:</span>
                  <span>{plan.actionNote}</span>
                </div>
              </div>
            )}

            {/* Levels Grid (Dual Mode) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {isReadyMode ? (
                <>
                  {/* Ready Mode: 1. Immediate Entry Plan */}
                  <div className="rounded-lg bg-terminal-bg border border-emerald-500/30 p-3 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] text-emerald-300 font-bold block uppercase tracking-wide">
                          1. Buy Zone (Entry)
                        </span>
                        <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.2 rounded font-bold font-mono">
                          READY
                        </span>
                      </div>
                      <span className="text-lg font-black text-emerald-400 block font-mono">
                        ₹{levels?.entryPrice.toFixed(2)}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1.5 pt-1.5 border-t border-emerald-500/20 leading-tight">
                      <span>Chase Limit: </span>
                      <strong className="text-emerald-300 font-mono">
                        ₹{(levels ? levels.entryPrice * 1.015 : 0).toFixed(2)}
                      </strong>
                      <span className="text-slate-500 block mt-0.5">Skip if price opens above this level</span>
                    </div>
                  </div>

                  {/* Ready Mode: 2. Protective Safety Stop */}
                  <div className="rounded-lg bg-terminal-bg border border-rose-500/30 p-3 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] text-rose-300 font-bold block uppercase tracking-wide">
                          2. Safety Stop (Exit)
                        </span>
                        <span className="text-[9px] bg-rose-500/20 text-rose-300 px-1.5 py-0.2 rounded font-bold font-mono">
                          PROTECTION
                        </span>
                      </div>
                      <span className="text-lg font-black text-rose-400 block font-mono">
                        ₹{levels?.stopPrice.toFixed(2)}
                      </span>
                    </div>
                    <div className="text-[10px] text-rose-300/90 mt-1.5 pt-1.5 border-t border-rose-500/20 leading-tight">
                      <span>-{levels?.stopPct.toFixed(2)}% drop &bull; Risk: ₹{levels?.stopDistance.toFixed(2)}/sh</span>
                      <span className="text-slate-500 block mt-0.5">Sell all shares if price falls to this line</span>
                    </div>
                  </div>

                  {/* Ready Mode: 3. Profit Plan (2-Stage Locking) */}
                  <div className="rounded-lg bg-terminal-bg border border-emerald-500/30 p-3 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] text-emerald-300 font-bold block uppercase tracking-wide">
                          {currentHorizonEval.horizon === 'H1' ? '3. Rebound Target' : '3. Profit Plan (2-Stage)'}
                        </span>
                        <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.2 rounded font-bold font-mono">
                          LOCK GAINS
                        </span>
                      </div>
                      {currentHorizonEval.horizon === 'H1' ? (
                        <div>
                          <span className="text-lg font-black text-emerald-400 font-mono">
                            ₹{levels?.targetPrice.toFixed(2)}
                          </span>
                          <span className="text-[10px] text-emerald-300 block mt-1">
                            +{levels?.riskRewardR.toFixed(1)}R Target &bull; Exit on intraday 5-SMA touch
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-emerald-300 font-semibold text-[11px]">T1 (Sell 60%):</span>
                            <span className="font-bold text-emerald-400 font-mono">
                              ₹{(levels?.t1TargetPrice || levels?.targetPrice || 0).toFixed(2)}
                            </span>
                          </div>
                          <div className="text-[9px] text-emerald-300/80 leading-tight">
                            +{levels?.t1R || 0.80}R &rarr; Move stop to breakeven (₹{(levels?.entryPrice || 0).toFixed(2)})
                          </div>
                          <div className="flex items-center justify-between text-xs pt-1 border-t border-emerald-500/20">
                            <span className="text-teal-300 font-semibold text-[11px]">T2 Runner (40%):</span>
                            <span className="font-bold text-teal-400 font-mono">
                              ₹{(levels?.t2TargetPrice || levels?.targetPrice || 0).toFixed(2)}
                            </span>
                          </div>
                          <div className="text-[9px] text-teal-300/80 leading-tight">
                            +{levels?.t2R || (currentHorizonEval.horizon === 'H4' ? 2.5 : 2.0)}R / Trailing Stop
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Ready Mode: 4. Trade Timeline & Trail Rules */}
                  <div className="rounded-lg bg-terminal-bg border border-terminal-border p-3 flex flex-col justify-between min-h-[96px]">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] text-slate-300 font-bold block uppercase tracking-wide">
                          4. Timeline &amp; Trail
                        </span>
                        <span className="text-[9px] bg-slate-800 text-slate-400 px-1.5 py-0.2 rounded font-bold font-mono">
                          DISCIPLINE
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-slate-200 block font-mono">
                        {currentHorizonEval.horizon === 'H1'
                          ? 'Close > 5-SMA or Day 7 Max'
                          : currentHorizonEval.horizon === 'H2'
                          ? 'Day 25 / Chandelier Trail'
                          : currentHorizonEval.horizon === 'H3'
                          ? 'Weekly Chandelier (10W, 2.5x ATR)'
                          : 'Weekly Chandelier (12W, 3.0x ATR)'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1.5 pt-1.5 border-t border-terminal-border/70 leading-relaxed whitespace-normal break-words">
                      {currentHorizonEval.horizon === 'H3'
                        ? 'Exit on Friday close < 30W-SMA to protect capital'
                        : currentHorizonEval.horizon === 'H4'
                        ? 'Exit on Friday close < 40W-SMA or Mansfield RS < 0'
                        : levels?.timeStopRule || 'Exit if target not reached within holding window'}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Watchlist Mode: 1. Pullback Dip Level (Clickable to size) */}
                  <div
                    onClick={() => onSelectEntryMode('PULLBACK')}
                    className={`rounded-lg bg-terminal-bg p-3 flex flex-col justify-between cursor-pointer transition-all ${
                      !isBreakoutSelected
                        ? 'border-2 border-amber-500 bg-amber-950/20 ring-1 ring-amber-500 shadow-lg shadow-amber-950/40'
                        : 'border border-amber-500/30 hover:border-amber-500/60'
                    }`}
                    title="Click to calculate position sizing for Pullback Dip Entry"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] text-amber-300 font-bold block leading-tight break-words mr-1" title={plan?.pullbackDip?.label}>
                          1. {plan?.pullbackDip?.label || 'Pullback Support'}
                        </span>
                        {!isBreakoutSelected && (
                          <span className="text-[9px] bg-amber-500/30 text-amber-200 px-1 rounded uppercase font-bold shrink-0">
                            Selected
                          </span>
                        )}
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-lg font-black text-amber-400 font-mono">
                          ₹{plan?.pullbackDip ? plan.pullbackDip.price.toFixed(2) : levels?.entryPrice.toFixed(2)}
                        </span>
                        {plan?.pullbackDip && (
                          <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border font-mono ${
                            plan.pullbackDip.distancePct <= 0
                              ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                              : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          }`}>
                            {plan.pullbackDip.distancePct < 0 ? '' : '+'}
                            {plan.pullbackDip.distancePct.toFixed(2)}% Dip
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1.5 pt-1.5 border-t border-amber-500/20 font-mono">
                      <span>Stop: <strong className="text-rose-400">₹{plan?.pullbackDip?.projectedStopPrice.toFixed(2)}</strong></span>
                      <span>Target: <strong className="text-emerald-400">₹{plan?.pullbackDip?.projectedTargetPrice.toFixed(2)}</strong></span>
                    </div>
                  </div>

                  {/* Watchlist Mode: 2. Breakout Ceiling Level (Clickable to size) */}
                  <div
                    onClick={() => onSelectEntryMode('BREAKOUT')}
                    className={`rounded-lg bg-terminal-bg p-3 flex flex-col justify-between cursor-pointer transition-all ${
                      isBreakoutSelected
                        ? 'border-2 border-cyan-500 bg-cyan-950/20 ring-1 ring-cyan-500 shadow-lg shadow-cyan-950/40'
                        : 'border border-cyan-500/30 hover:border-cyan-500/60'
                    }`}
                    title="Click to calculate position sizing for Breakout Entry"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] text-cyan-300 font-bold block leading-tight break-words mr-1" title={plan?.breakoutTrigger?.label}>
                          2. {plan?.breakoutTrigger?.label || 'Breakout Ceiling'}
                        </span>
                        {isBreakoutSelected && (
                          <span className="text-[9px] bg-cyan-500/30 text-cyan-200 px-1 rounded uppercase font-bold shrink-0">
                            Selected
                          </span>
                        )}
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-lg font-black text-cyan-400 font-mono">
                          ₹{plan?.breakoutTrigger ? plan.breakoutTrigger.price.toFixed(2) : levels?.entryPrice.toFixed(2)}
                        </span>
                        {plan?.breakoutTrigger && (
                          <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-mono">
                            {plan.breakoutTrigger.distancePct > 0 ? '+' : ''}
                            {plan.breakoutTrigger.distancePct.toFixed(2)}% Break
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1.5 pt-1.5 border-t border-cyan-500/20 font-mono">
                      <span>Stop: <strong className="text-rose-400">₹{plan?.breakoutTrigger?.projectedStopPrice.toFixed(2)}</strong></span>
                      <span>Target: <strong className="text-emerald-400">₹{plan?.breakoutTrigger?.projectedTargetPrice.toFixed(2)}</strong></span>
                    </div>
                  </div>

                  {/* Watchlist Mode: 3. Projected Profit Targets (Dual-Mode / 2-Stage Plan) */}
                  <div className="rounded-lg bg-terminal-bg border border-emerald-500/30 p-3 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] text-emerald-300 font-bold block uppercase tracking-wide">
                          {currentHorizonEval.horizon === 'H1' ? '3. Projected Target' : '3. Profit Plan (2-Stage)'}
                        </span>
                        <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.2 rounded font-bold font-mono">
                          ESTIMATED
                        </span>
                      </div>
                      {currentHorizonEval.horizon === 'H1' ? (
                        <div className="space-y-1 mt-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-amber-300 font-semibold text-[11px]">Dip Target:</span>
                            <span className="font-bold text-emerald-400 font-mono">
                              ₹{plan?.pullbackDip ? plan.pullbackDip.projectedTargetPrice.toFixed(2) : levels?.targetPrice.toFixed(2)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-cyan-300 font-semibold text-[11px]">Break Target:</span>
                            <span className="font-bold text-emerald-400 font-mono">
                              ₹{plan?.breakoutTrigger ? plan.breakoutTrigger.projectedTargetPrice.toFixed(2) : levels?.targetPrice.toFixed(2)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1 mt-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-emerald-300 font-semibold text-[11px]">T1 (Sell 60%):</span>
                            <span className="font-bold text-emerald-400 font-mono">
                              ₹{(levels?.t1TargetPrice || plan?.pullbackDip?.projectedTargetPrice || 0).toFixed(2)}
                            </span>
                          </div>
                          <div className="text-[9px] text-emerald-300/80 leading-tight">
                            +{levels?.t1R || 0.80}R &rarr; Move stop to breakeven
                          </div>
                          <div className="flex items-center justify-between text-xs pt-1 border-t border-emerald-500/20">
                            <span className="text-teal-300 font-semibold text-[11px]">T2 Runner (40%):</span>
                            <span className="font-bold text-teal-400 font-mono">
                              ₹{(levels?.t2TargetPrice || plan?.breakoutTrigger?.projectedTargetPrice || 0).toFixed(2)}
                            </span>
                          </div>
                          <div className="text-[9px] text-teal-300/80 leading-tight">
                            +{levels?.t2R || (currentHorizonEval.horizon === 'H4' ? 2.5 : 2.0)}R / Trailing Stop
                          </div>
                        </div>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 block mt-1.5 pt-1 border-t border-terminal-border">
                      Calculated for selected entry level
                    </span>
                  </div>

                  {/* Watchlist Mode: 4. Trade Management Rule */}
                  <div className="rounded-lg bg-terminal-bg border border-terminal-border p-3 flex flex-col justify-between min-h-[96px]">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] text-slate-300 font-bold block uppercase tracking-wide">
                          4. Timeline &amp; Trail
                        </span>
                        <span className="text-[9px] bg-slate-800 text-slate-400 px-1.5 py-0.2 rounded font-bold font-mono">
                          DISCIPLINE
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-slate-200 block font-mono">
                        {currentHorizonEval.horizon === 'H1'
                          ? 'Close > 5-SMA or Day 7 Max'
                          : currentHorizonEval.horizon === 'H2'
                          ? 'Day 25 / Chandelier'
                          : currentHorizonEval.horizon === 'H3'
                          ? 'Weekly Chandelier (10W, 2.5x ATR)'
                          : 'Weekly Chandelier (12W, 3.0x ATR)'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1.5 pt-1.5 border-t border-terminal-border/70 leading-relaxed whitespace-normal break-words">
                      {currentHorizonEval.horizon === 'H3'
                        ? 'Exit on Friday close < 30W-SMA to preserve capital'
                        : currentHorizonEval.horizon === 'H4'
                        ? 'Exit on Friday close < 40W-SMA or RS < 0'
                        : levels?.timeStopRule || 'Exit if target not reached within holding window'}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* 1% Position Sizer Card */}
            <div className="rounded-xl border border-indigo-500/20 bg-indigo-950/20 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-indigo-300">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Sliders className="h-4 w-4" />
                  <span>How Many Shares to Buy ({effectiveRiskPct}% Risk Guardrail)</span>
                  {isWatchMode && (
                    <span className={`text-[10px] px-2 py-0.5 rounded font-bold border ${
                      isBreakoutSelected
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    }`}>
                      {isBreakoutSelected
                        ? `Projected at Breakout Level (₹${targetEntry.toFixed(2)})`
                        : `Projected at Pullback Level (₹${targetEntry.toFixed(2)})`}
                    </span>
                  )}
                  {targetPosCalc.isHighGapRisk && (
                    <span className="text-[10px] bg-rose-500/20 text-rose-300 border border-rose-500/40 px-2 py-0.5 rounded font-bold" title="Higher gap risk detected: position size halved to protect your capital">
                      GAP RISK (0.5x Defensive Size)
                    </span>
                  )}
                  {targetPosCalc.capitalCapped && (
                    <span className="text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-2 py-0.5 rounded font-bold" title="Position size capped so trade does not exceed available cash budget">
                      Capped by Cash Budget
                    </span>
                  )}
                </div>
                <span className="text-emerald-400 font-mono">
                  Max Loss Budget: ₹{rupeeRiskAllocated.toLocaleString('en-IN', { maximumFractionDigits: 0 })} ({effectiveRiskPct}%)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs">
                <div>
                  <span className="text-slate-400 block text-[11px]">Recommended Buy</span>
                  <span className="text-base font-bold text-white">
                    {targetSuggestedQty} shares
                  </span>
                  {isWatchMode && targetSuggestedQty > suggestedQty && (
                    <span className="text-[10px] text-emerald-400 block mt-0.5 font-normal">
                      +{targetSuggestedQty - suggestedQty} more shares than chasing at current price
                    </span>
                  )}
                </div>

                <div>
                  <span className="text-slate-400 block text-[11px]">Total Money Needed</span>
                  <span className="text-base font-bold text-white">
                    ₹{targetTotalExposure.toLocaleString('en-IN', { maximumFractionDigits: 0 })}{' '}
                    <span className="text-xs text-slate-400 font-normal">
                      ({targetExposurePct.toFixed(1)}% of ₹{capital.toLocaleString('en-IN')})
                    </span>
                  </span>
                </div>

                <div>
                  <span className="text-slate-400 block text-[11px]">Max Loss if Stopped</span>
                  <span className="text-base font-bold text-rose-400">
                    ₹{rupeeRiskAllocated.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    ₹{rupeeRiskAllocated.toFixed(0)} risk &divide; ₹{targetStopDist.toFixed(2)} stop dist = {targetSuggestedQty} shs
                  </span>
                </div>
              </div>

              {/* Plain English Sizing Context Note */}
              <div className="text-[10px] text-slate-400 pt-1 border-t border-indigo-500/10">
                Exact Risk Sizing: Sizing is calculated strictly from your stop distance. If your safety stop at ₹{targetStop.toFixed(2)} is triggered, you will only lose your planned ₹{rupeeRiskAllocated.toLocaleString('en-IN', { maximumFractionDigits: 0 })} ({effectiveRiskPct}% of budget).
              </div>

              {/* Historical Outcome Odds (Collapsed by default for clean reading) */}
              <details className="rounded-lg border border-slate-800 bg-[#0B0F19] p-3 group">
                <summary className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono cursor-pointer list-none select-none">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-200 uppercase tracking-wide group-open:text-indigo-300">
                      <span className="inline-block transition-transform group-open:rotate-90 mr-1">▸</span>
                      View Historical Outcome Odds
                    </span>
                    <span className="text-slate-400 tabular-nums">
                      (n = {outcomeOdds.sampleSize} {outcomeOdds.sampleSize === 1 ? 'trade' : 'trades'})
                    </span>
                  </div>
                  <span
                    className={`font-bold tabular-nums ${
                      outcomeOdds.expectedNetR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    Avg: {outcomeOdds.expectedNetR >= 0 ? '+' : ''}
                    {outcomeOdds.expectedNetR.toFixed(2)}R
                  </span>
                </summary>

                <div className="mt-2.5 space-y-2 pt-2 border-t border-slate-800/80">
                  {outcomeOdds.sampleSize > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                      <div className="rounded bg-terminal-card border border-emerald-500/20 px-2.5 py-1.5 flex items-center justify-between">
                        <span className="text-slate-400">Target Reached First</span>
                        <strong className="text-emerald-400">{outcomeOdds.targetReachedPct}%</strong>
                      </div>
                      <div className="rounded bg-terminal-card border border-rose-500/20 px-2.5 py-1.5 flex items-center justify-between">
                        <span className="text-slate-400">Stop Hit First</span>
                        <strong className="text-rose-400">{outcomeOdds.stopHitPct}%</strong>
                      </div>
                      <div className="rounded bg-terminal-card border border-slate-700/60 px-2.5 py-1.5 flex items-center justify-between">
                        <span className="text-slate-400">Time / Breakeven Exit</span>
                        <strong className="text-slate-200">{outcomeOdds.timeOrBreakevenPct}%</strong>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[11px] font-sans text-slate-400">
                      No completed historical trades on {currentSymbol} for this filter set.
                    </div>
                  )}

                  {outcomeOdds.isSmallSample && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5 text-[10px] font-mono text-amber-200">
                      <span>
                        Small sample (n = {outcomeOdds.sampleSize}) — showing 10Y universe edge alongside
                      </span>
                      <span className="font-bold text-amber-300 tabular-nums">
                        {provenConfig.universeBenchmark.label}
                      </span>
                    </div>
                  )}
                </div>
              </details>

              {/* Existing Holding Context Banner */}
              {existingHolding && (
                <div className="pt-2 border-t border-indigo-500/30 text-xs text-amber-300 flex items-center gap-2">
                  <Info className="h-4 w-4 shrink-0" />
                  <span>
                    Portfolio Context: You already own {existingHolding.quantity} shares of {currentSymbol} in your portfolio. Adding {targetSuggestedQty} shares will bring your total position to {existingHolding.quantity + targetSuggestedQty} shares (₹{((existingHolding.quantity + targetSuggestedQty) * targetEntry).toLocaleString('en-IN', { maximumFractionDigits: 0 })} total exposure).
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    })()
  ) : (
    /* =================================================================
       DIAGNOSTIC BLOCKER CHECKLIST (WHEN NO_FIT)
       ================================================================= */
    <div className="rounded-xl border border-terminal-border bg-terminal-panel p-5 space-y-4 font-mono">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-terminal-border pb-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-amber-400" />
          <span className="text-sm font-bold text-white tracking-wide">
            Skip Today — Setup Rules Not Met
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400">
            Failed safety, trend, or probability conditions
          </span>
          <button
            type="button"
            disabled
            title="Disabled: setup is currently NO_FIT"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/50 px-2.5 py-1 text-xs font-mono font-bold text-slate-500 cursor-not-allowed"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Copy GTT Plan</span>
          </button>
        </div>
      </div>

      <div className="p-3 rounded-lg bg-amber-950/20 border border-amber-500/30 text-amber-300/90 text-xs leading-relaxed font-sans">
        Protecting your money by passing on low-odds setups is key to profitable swing trading. This stock currently fails one or more essential rules for this specific strategy horizon.
      </div>

      <div className="space-y-2.5">
        {currentHorizonEval.blockers.map((b, i) => (
          <div
            key={i}
            className={`p-3 rounded-lg border flex items-center justify-between text-xs ${
              b.pass
                ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-950/20 border-rose-500/30 text-rose-300'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {b.pass ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              )}
              <span className="font-semibold">{b.label}</span>
            </div>
            {b.detail && (
              <span className="text-slate-400 font-mono text-[11px]">{b.detail}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )}
    </>
  );
};
