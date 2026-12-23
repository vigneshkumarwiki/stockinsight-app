import React, { useState, useEffect } from 'react';
import { StockInsightEvaluation } from '../types/engine';
import { Holding, HoldingWithEvaluation } from '../types/portfolio';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Briefcase,
  TrendingUp,
  TrendingDown,
} from 'lucide-react';

interface DeepDiveHeaderProps {
  symbol: string;
  evaluation: StockInsightEvaluation | null;
  currentHolding: HoldingWithEvaluation | null;
  portfolioHoldings: Holding[];
  onBackToPortfolio: () => void;
  onOpenInSwingLab?: (symbol: string) => void;
  onSelectStock: (symbol: string, isin?: string) => void;
  onRefreshStock: (symbol: string, isin?: string) => void;
  isRefreshing: boolean;
  totalPortfolioValue?: number;
}

export const DeepDiveHeader: React.FC<DeepDiveHeaderProps> = ({
  symbol,
  evaluation,
  currentHolding,
  portfolioHoldings,
  onBackToPortfolio,
  onOpenInSwingLab,
  onSelectStock,
  onRefreshStock: _onRefreshStock,
  isRefreshing: _isRefreshing,
  totalPortfolioValue = 0,
}) => {
  const [copiedIsin, setCopiedIsin] = useState<boolean>(false);

  const upperSymbol = symbol.toUpperCase().trim();
  const isin = evaluation?.isin || currentHolding?.holding?.isin || '';
  const companyName = evaluation?.companyName || currentHolding?.holding?.companyName || upperSymbol;
  const sectorName = evaluation?.sectorName || currentHolding?.holding?.sector || 'Equities';
  const isEtf =
    evaluation?.sector === 'ETF' ||
    currentHolding?.holding?.sector === 'ETF' ||
    isin.toUpperCase().startsWith('INF') ||
    upperSymbol.endsWith('BEES') ||
    upperSymbol.endsWith('ETF');

  // Live price metrics (strictly per-share — never fall back to total position dayChange)
  const ltp = evaluation?.execution?.ltp ?? currentHolding?.currentLtp ?? null;
  const netChange = evaluation?.netChange ?? null;
  const netChangePct = evaluation?.netChangePct ?? currentHolding?.dayChangePercentage ?? null;
  const isDayPositive = netChange !== null && netChange >= 0;

  // Portfolio navigation index
  const currentIndex = portfolioHoldings.findIndex(
    (h) => h.symbol.toUpperCase() === upperSymbol || (Boolean(isin) && h.isin?.toUpperCase() === isin.toUpperCase())
  );
  const isHolding = currentIndex !== -1 && Boolean(currentHolding?.holding && currentHolding.holding.quantity > 0);
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex !== -1 && currentIndex < portfolioHoldings.length - 1;

  // Portfolio weight
  const holdingVal = currentHolding?.currentValue ?? (currentHolding?.holding && ltp ? currentHolding.holding.quantity * ltp : null);
  const weightPct = holdingVal !== null && totalPortfolioValue > 0 ? (holdingVal / totalPortfolioValue) * 100 : null;

  // Day range & VWAP metrics
  const dayLow = evaluation?.dayLow;
  const dayHigh = evaluation?.dayHigh;
  const intradayVwap = evaluation?.intradayVwap;
  const hasValidDayRange = dayLow !== undefined && dayHigh !== undefined && dayHigh > dayLow && ltp !== null && ltp > 0;
  const rangeSpread = hasValidDayRange ? (dayHigh - dayLow) : 1;
  const ltpPosPct = hasValidDayRange ? Math.max(0, Math.min(100, ((ltp - dayLow) / rangeSpread) * 100)) : 50;
  const vwapPosPct = hasValidDayRange && intradayVwap !== undefined && intradayVwap >= dayLow && intradayVwap <= dayHigh
    ? Math.max(0, Math.min(100, ((intradayVwap - dayLow) / rangeSpread) * 100))
    : null;

  // 52-Week High / Low derived from historical candles (newest-first, up to 252 sessions)
  const { week52Low, week52High, week52PosPct, hasValid52W } = React.useMemo(() => {
    const candles = evaluation?.candles;
    if (!candles || candles.length === 0) {
      return { week52Low: null, week52High: null, week52PosPct: 50, hasValid52W: false };
    }
    let minLow = Infinity;
    let maxHigh = -Infinity;
    const slice = candles.slice(0, 252);
    for (const c of slice) {
      const h = c[2];
      const l = c[3];
      if (typeof h === 'number' && Number.isFinite(h) && h > 0 && h > maxHigh) maxHigh = h;
      if (typeof l === 'number' && Number.isFinite(l) && l > 0 && l < minLow) minLow = l;
    }
    if (dayHigh && dayHigh > maxHigh) maxHigh = dayHigh;
    if (dayLow && dayLow > 0 && dayLow < minLow) minLow = dayLow;
    if (ltp && ltp > 0) {
      if (ltp > maxHigh) maxHigh = ltp;
      if (ltp < minLow) minLow = ltp;
    }
    const valid = Number.isFinite(minLow) && Number.isFinite(maxHigh) && maxHigh > minLow && ltp !== null && ltp > 0;
    const pos = valid ? Math.max(0, Math.min(100, ((ltp! - minLow) / (maxHigh - minLow)) * 100)) : 50;
    return {
      week52Low: Number.isFinite(minLow) ? minLow : null,
      week52High: Number.isFinite(maxHigh) ? maxHigh : null,
      week52PosPct: pos,
      hasValid52W: valid,
    };
  }, [evaluation?.candles, dayHigh, dayLow, ltp]);

  const handleCopyIsin = () => {
    if (!isin) return;
    navigator.clipboard.writeText(isin);
    setCopiedIsin(true);
    setTimeout(() => setCopiedIsin(false), 2000);
  };

  const handlePrevStock = () => {
    if (hasPrev) {
      const prev = portfolioHoldings[currentIndex - 1];
      onSelectStock(prev.symbol, prev.isin);
    }
  };

  const handleNextStock = () => {
    if (hasNext) {
      const next = portfolioHoldings[currentIndex + 1];
      onSelectStock(next.symbol, next.isin);
    }
  };

  // Keyboard navigation: ArrowLeft/J (prev), ArrowRight/K (next), Escape (Portfolio Hub)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') {
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        if (hasPrev) {
          e.preventDefault();
          handlePrevStock();
        }
      } else if (e.key === 'ArrowRight' || e.key === 'k' || e.key === 'K') {
        if (hasNext) {
          e.preventDefault();
          handleNextStock();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasPrev, hasNext, currentIndex, portfolioHoldings, onSelectStock, onBackToPortfolio]);

  return (
    <div className="rounded-xl border border-terminal-border bg-terminal-card p-4 sm:p-5 shadow-sm space-y-4">
      {/* Top Nav Row: Unified Back to Portfolio, stock switcher, and quick actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-terminal-border/70 pb-3">
        {/* Left: Portfolio Stock Navigator */}
        <div className="flex items-center gap-2.5">
          {portfolioHoldings.length > 0 ? (
            <div className="flex items-center gap-1.5 font-mono text-xs">
              <span className="text-slate-400 font-sans text-xs font-semibold mr-1 hidden md:inline">Holding:</span>
              <button
                onClick={handlePrevStock}
                disabled={!hasPrev}
                className="rounded-lg border border-terminal-border bg-terminal-bg p-1.5 text-slate-400 hover:text-white hover:border-indigo-500 disabled:opacity-30 disabled:hover:border-terminal-border transition-all cursor-pointer"
                title={hasPrev ? `Previous: ${portfolioHoldings[currentIndex - 1].symbol} (Key: J or ←)` : 'No previous holding'}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              <select
                value={upperSymbol}
                onChange={(e) => {
                  const targetSym = e.target.value;
                  const matched = portfolioHoldings.find((h) => h.symbol.toUpperCase() === targetSym);
                  onSelectStock(targetSym, matched?.isin);
                }}
                className="rounded-lg border border-terminal-border bg-terminal-bg px-2.5 py-1 text-xs font-mono text-slate-200 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer max-w-[150px] sm:max-w-[190px] truncate"
                title="Switch between your portfolio holdings (Keys: J / K)"
              >
                {currentIndex === -1 && (
                  <option value={upperSymbol}>{upperSymbol} (Active Stock)</option>
                )}
                {portfolioHoldings.map((h, i) => (
                  <option key={h.id || h.symbol} value={h.symbol.toUpperCase()}>
                    {i + 1}. {h.symbol} ({h.quantity} sh)
                  </option>
                ))}
              </select>

              <button
                onClick={handleNextStock}
                disabled={!hasNext}
                className="rounded-lg border border-terminal-border bg-terminal-bg p-1.5 text-slate-400 hover:text-white hover:border-indigo-500 disabled:opacity-30 disabled:hover:border-terminal-border transition-all cursor-pointer"
                title={hasNext ? `Next: ${portfolioHoldings[currentIndex + 1].symbol} (Key: K or →)` : 'No next holding'}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>

              {currentIndex !== -1 && (
                <span className="text-[10px] text-slate-500 hidden xl:inline ml-1">
                  ({currentIndex + 1}/{portfolioHoldings.length})
                </span>
              )}
            </div>
          ) : (
            <div className="text-xs font-mono text-slate-400 font-semibold">
              Deep Dive Analysis
            </div>
          )}
        </div>

        {/* Right: Quick Navigation Bridge */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToPortfolio}
            className="inline-flex items-center gap-1 rounded-lg border border-terminal-border bg-terminal-bg px-2.5 py-1 text-[11px] font-mono text-slate-300 hover:text-white hover:border-indigo-500/60 transition-colors cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Portfolio Hub</span>
          </button>
          {onOpenInSwingLab && (
            <button
              type="button"
              onClick={() => onOpenInSwingLab(upperSymbol)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-mono font-semibold text-indigo-300 hover:bg-indigo-500/20 hover:text-white transition-colors cursor-pointer"
            >
              <TrendingUp className="h-3.5 w-3.5" />
              <span>Open in Swing Lab</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Stock Banner: Symbol, Name, Sector, ISIN, Center Range Bar & Price Ticker */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Left: Stock Identity */}
        <div className="space-y-1 min-w-[220px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl sm:text-2xl font-black font-mono tracking-tight text-white">
              {upperSymbol}
            </h2>

            <span
              className="rounded bg-indigo-500/10 border border-indigo-500/30 px-2 py-0.5 font-mono text-[11px] font-bold text-indigo-400 cursor-help"
              title="Listed Equity on National Stock Exchange of India (NSE)"
            >
              NSE
            </span>

            {isEtf ? (
              <span
                className="rounded bg-purple-500/10 border border-purple-500/30 px-2 py-0.5 font-mono text-[11px] font-bold text-purple-300 cursor-help"
                title="Exchange-Traded Fund (Basket of stocks or commodities tracking an underlying benchmark index)"
              >
                ETF Core
              </span>
            ) : (
              <span
                className="rounded bg-slate-800 border border-slate-700 px-2 py-0.5 font-mono text-[11px] text-slate-300"
                title={`Industry Sector: ${sectorName}`}
              >
                {sectorName}
              </span>
            )}

            {isHolding && (
              <span
                className="flex items-center gap-1 rounded bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-400 cursor-help"
                title={`You own this stock in your portfolio (${weightPct !== null ? `${weightPct.toFixed(1)}% of total portfolio` : 'Active holding'})`}
              >
                <Briefcase className="h-3 w-3" />
                In Portfolio
                {weightPct !== null && (
                  <span className="text-emerald-300/80 font-normal">({weightPct.toFixed(1)}% wt)</span>
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-sans">
            <span className="font-medium text-slate-200">{companyName}</span>
            {isin && (
              <>
                <span className="text-slate-600">&bull;</span>
                <span className="font-mono text-[11px] text-slate-400 flex items-center gap-1">
                  ISIN: {isin}
                  <button
                    onClick={handleCopyIsin}
                    className="text-slate-500 hover:text-slate-200 transition-colors ml-0.5"
                    title="Copy ISIN code"
                  >
                    {copiedIsin ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </span>
              </>
            )}
          </div>
        </div>

        {/* Center: Intraday & 52-Week Range Bars */}
        {(hasValidDayRange || hasValid52W) && (
          <div className="flex flex-col sm:flex-row gap-2.5 flex-1 min-w-[260px] max-w-[540px]">
            {hasValidDayRange && (
              <div className="flex flex-col justify-center px-3.5 py-2 bg-terminal-bg border border-terminal-border rounded-xl font-mono text-[11px] flex-1 shadow-inner">
                <div className="flex items-center justify-between text-[10px] text-slate-400 font-sans mb-1">
                  <span className="font-semibold text-slate-300">Intraday Range</span>
                  {intradayVwap !== undefined && intradayVwap > 0 && (
                    <span className="text-slate-400 font-mono text-[9px] bg-slate-800/80 px-1.5 py-0.2 rounded border border-slate-700/60" title="Volume-Weighted Average Price">
                      VWAP: ₹{intradayVwap.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  )}
                </div>
                <div className="relative h-2 w-full rounded-full bg-slate-800 overflow-visible my-1.5">
                  <div
                    className="absolute top-0 bottom-0 left-0 bg-gradient-to-r from-cyan-500/80 to-indigo-500 rounded-full"
                    style={{ width: `${ltpPosPct}%` }}
                  />
                  {vwapPosPct !== null && intradayVwap && intradayVwap >= dayLow && intradayVwap <= dayHigh && (
                    <div
                      className="absolute -top-1 w-0.5 bg-amber-400 z-10 rounded"
                      style={{ left: `${vwapPosPct}%`, height: '16px' }}
                      title={`Intraday VWAP: ₹${intradayVwap.toFixed(2)}`}
                    />
                  )}
                  <div
                    className="absolute -top-1 -ml-1 h-4 w-2 rounded-sm bg-white shadow-md border border-slate-900 z-20"
                    style={{ left: `${ltpPosPct}%` }}
                    title={`Live LTP: ₹${ltp.toFixed(2)}`}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 text-[10px] text-slate-400 font-bold tabular-nums">
                  <span>Low: ₹{dayLow.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  <span>High: ₹{dayHigh.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </div>
            )}

            {hasValid52W && week52Low !== null && week52High !== null && (
              <div className="flex flex-col justify-center px-3.5 py-2 bg-terminal-bg border border-terminal-border rounded-xl font-mono text-[11px] flex-1 shadow-inner">
                <div className="flex items-center justify-between text-[10px] text-slate-400 font-sans mb-1">
                  <span className="font-semibold text-slate-300">52-Week Range</span>
                  <span className="text-slate-400 font-mono text-[9px]">
                    {week52PosPct.toFixed(0)}% of range
                  </span>
                </div>
                <div className="relative h-2 w-full rounded-full bg-slate-800 overflow-visible my-1.5">
                  <div
                    className="absolute top-0 bottom-0 left-0 bg-gradient-to-r from-emerald-500/70 to-cyan-500 rounded-full"
                    style={{ width: `${week52PosPct}%` }}
                  />
                  <div
                    className="absolute -top-1 -ml-1 h-4 w-2 rounded-sm bg-white shadow-md border border-slate-900 z-20"
                    style={{ left: `${week52PosPct}%` }}
                    title={`Current: ₹${ltp!.toFixed(2)}`}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 text-[10px] text-slate-400 font-bold tabular-nums">
                  <span>52W L: ₹{week52Low.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                  <span>52W H: ₹{week52High.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Right: Real-time Price Ticker */}
        <div className="flex items-center gap-4 bg-terminal-bg border border-terminal-border rounded-xl px-4 py-2.5 font-mono shadow-inner">
          <div>
            <div className="text-[10px] uppercase font-sans font-semibold text-slate-400">
              Live LTP
            </div>
            <div className="text-xl sm:text-2xl font-black text-white tabular-nums tracking-tight">
              {ltp !== null && ltp > 0
                ? `₹${ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : '—'}
            </div>
          </div>

          {(netChange !== null || netChangePct !== null) && (
            <div className="border-l border-terminal-border pl-3.5">
              <div className="text-[10px] uppercase font-sans font-semibold text-slate-400">
                Today's Change
              </div>
              <div
                className={`flex items-center gap-1 text-sm font-bold tabular-nums ${
                  isDayPositive ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {isDayPositive ? (
                  <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {netChange !== null
                    ? `${isDayPositive ? '+' : ''}₹${netChange.toFixed(2)}`
                    : ''}
                </span>
                {netChangePct !== null && (
                  <span className="text-xs font-semibold">
                    ({isDayPositive ? '+' : ''}{netChangePct.toFixed(2)}%)
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
