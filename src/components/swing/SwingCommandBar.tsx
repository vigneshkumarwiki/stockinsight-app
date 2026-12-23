import React from 'react';
import { ExternalLink, Zap } from 'lucide-react';
import { MarketRegime } from '../../engine/swingEngine';
import { Regime2DaySnapshot } from '../../engine/regimeEngine';

export type BenchmarkSource = 'LOADING' | 'LIVE' | 'OFFLINE';

export interface SwingCommandBarProps {
  currentSymbol: string;
  macroRegime: MarketRegime;
  regime2?: Regime2DaySnapshot | null;
  benchmarkSource: BenchmarkSource;
  capital: number;
  effectiveRiskPct: number;
  onCapitalChange: (val: number) => void;
  onRiskChange: (val: number) => void;
  onNavigateToDeepDive: (symbol: string) => void;
}

export const SwingCommandBar: React.FC<SwingCommandBarProps> = ({
  currentSymbol,
  macroRegime,
  regime2,
  benchmarkSource,
  capital,
  effectiveRiskPct,
  onCapitalChange,
  onRiskChange,
  onNavigateToDeepDive,
}) => {
  return (
  <div className="border-b border-terminal-border bg-terminal-panel/90 px-4 py-2.5 backdrop-blur-md flex flex-wrap items-center justify-between gap-3 shrink-0">
    <div className="flex items-center gap-3">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 font-black shadow-inner">
        <Zap className="h-4 w-4 text-amber-400" />
      </div>
      <div>
        <h2 className="text-sm font-extrabold tracking-wider uppercase text-white font-mono">
          Swing Trade Lab
        </h2>
        <p className="text-[11px] text-slate-400 font-sans">
          Simple Swing Trade Planner
        </p>
      </div>
    </div>

    {/* Center: Unified Market Climate Indicator */}
    <div className="flex items-center gap-2">
      {regime2 ? (() => {
        const climateLabel =
          regime2.state === 'RISK_ON'
            ? 'Climate: Strong & Calm'
            : regime2.state === 'VOLATILE_BULL'
            ? 'Climate: Bullish (High Vol)'
            : regime2.state === 'CHOP'
            ? 'Climate: Sideways Chop'
            : 'Climate: Defensive';

        return (
          <span
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-mono font-bold cursor-help ${
              regime2.state === 'RISK_ON'
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                : regime2.state === 'VOLATILE_BULL'
                ? 'bg-cyan-950/50 border-cyan-500/40 text-cyan-300'
                : regime2.state === 'CHOP'
                ? 'bg-amber-950/50 border-amber-500/40 text-amber-300'
                : 'bg-rose-950/50 border-rose-500/40 text-rose-300'
            }`}
            title={`${climateLabel}: Nifty ${regime2.niftyClose.toFixed(0)} | India VIX ${
              regime2.vixClose !== null ? regime2.vixClose.toFixed(1) : 'N/A'
            } | Breadth >50-SMA: ${
              regime2.pctAboveSma50 !== null ? `${regime2.pctAboveSma50}%` : 'N/A'
            } (${regime2.breadthDenominator} stocks)`}
          >
            <span
              className={`inline-flex rounded-full h-2 w-2 ${
                regime2.state === 'RISK_ON'
                  ? 'bg-emerald-400'
                  : regime2.state === 'VOLATILE_BULL'
                  ? 'bg-cyan-400'
                  : regime2.state === 'CHOP'
                  ? 'bg-amber-400'
                  : 'bg-rose-400'
              }`}
            />
            {climateLabel}
          </span>
        );
      })() : (
        <span
          title={
            macroRegime === 'BULLISH'
              ? 'Market Climate is Favorable. Full risk allowed.'
              : 'Market Climate is Cautious or awaiting live Nifty 50 data. Risk is reduced to 0.5%.'
          }
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border font-mono text-xs font-bold cursor-help ${
            macroRegime === 'BULLISH'
              ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
              : 'bg-amber-500/10 border-amber-500/40 text-amber-300'
          }`}
        >
          <span
            className={`inline-flex rounded-full h-2 w-2 ${
              macroRegime === 'BULLISH' ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          />
          {macroRegime === 'BULLISH' ? 'Climate: Favorable' : 'Climate: Cautious (0.5% Risk)'}
        </span>
      )}
      {benchmarkSource === 'OFFLINE' && (
        <span
          className="px-2 py-1 rounded-md border border-rose-500/40 bg-rose-950/40 text-[10px] font-mono text-rose-300"
          title="Connect Upstox API to load live Nifty 50 & India VIX candles."
        >
          Upstox Disconnected
        </span>
      )}
    </div>

    {/* Right: Portfolio Sizing Inputs & Deep-Dive Link */}
    <div className="flex items-center gap-2">
      <div
        className="flex items-center gap-1 bg-terminal-card border border-terminal-border rounded-lg px-2 py-1"
        title="Total Trading Budget: Your overall capital allocated to swing trading. Position sizing uses this to keep your maximum loss within safe bounds."
      >
        <span className="text-[11px] font-mono text-slate-400">Budget:</span>
        <span className="text-xs font-mono font-bold text-white">₹</span>
        <input
          type="number"
          value={capital === 0 ? '' : capital}
          onChange={(e) => {
            const num = e.target.value === '' ? 0 : Number(e.target.value);
            onCapitalChange(num);
          }}
          min="1"
          step="1000"
          placeholder="e.g. 500000"
          className="w-24 bg-transparent text-xs font-mono font-bold text-white focus:outline-none focus:text-indigo-300"
          title="Portfolio Trading Budget"
        />
      </div>

      <div
        className="flex items-center gap-0.5 bg-terminal-card border border-terminal-border rounded-lg px-2 py-1"
        title="Max Loss per Trade: The maximum percentage of your budget you are willing to lose if this trade hits its emergency stop loss."
      >
        <span className="text-[11px] font-mono text-slate-400 mr-1">Risk:</span>
        <input
          type="number"
          value={effectiveRiskPct}
          onChange={(e) => onRiskChange(Number(e.target.value))}
          step="0.1"
          min="0.1"
          max="5.0"
          className="w-12 bg-transparent text-xs font-mono font-bold text-emerald-400 focus:outline-none text-right"
          title="Per-Trade Risk Percentage"
        />
        <span className="text-xs font-mono text-slate-400">%</span>
      </div>

      <button
        onClick={() => onNavigateToDeepDive(currentSymbol)}
        className="flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-600/20 hover:bg-indigo-600 hover:text-white px-2.5 py-1 text-xs font-semibold text-indigo-300 transition-all font-mono cursor-pointer"
        title="Open Stock Deep-Dive Analytics (Fundamentals + Technical Audit)"
      >
        <span>Deep-Dive</span>
        <ExternalLink className="h-3 w-3" />
      </button>
    </div>
  </div>
  );
};
