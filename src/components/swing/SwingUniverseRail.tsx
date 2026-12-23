import React from 'react';
import { Filter, Search, Star } from 'lucide-react';
import { StockHorizonSummary } from '../../engine/swingHorizonEvaluator';

export type RailFilterType = 'ALL' | 'HOLDINGS' | 'WATCHLIST' | 'FITS_ONLY';

export interface UniverseRailItem {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  dayChangePct: number;
  isHolding: boolean;
  holdingQty?: number;
  holdingAvgPrice?: number;
  isWatchlist: boolean;
  isEtf: boolean;
}

export interface SwingUniverseRailProps {
  currentSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  holdingsCount: number;
  universeList: UniverseRailItem[];
  filteredRailItems: UniverseRailItem[];
  hydratedCount: number;
  railFilter: RailFilterType;
  onRailFilterChange: (filter: RailFilterType) => void;
  localWatchlist: string[];
  onToggleWatchlist: (symbol: string) => void;
  universeHorizonsMap: Map<string, StockHorizonSummary>;
  setupsCount: number;
  onOpenSearch?: () => void;
}

export const SwingUniverseRail: React.FC<SwingUniverseRailProps> = ({
  currentSymbol,
  onSelectSymbol,
  holdingsCount,
  universeList,
  filteredRailItems,
  hydratedCount,
  railFilter,
  onRailFilterChange,
  localWatchlist,
  onToggleWatchlist,
  universeHorizonsMap,
  setupsCount,
  onOpenSearch,
}) => {
  return (
  <div className="w-full md:w-72 lg:w-80 max-h-72 md:max-h-none border-b md:border-b-0 md:border-r border-terminal-border bg-[#0D1322] flex flex-col shrink-0">
    {/* Rail Header with Filter Tabs */}
    <div className="p-3 border-b border-terminal-border space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-white font-mono uppercase tracking-wider">
            Universe Triage ({filteredRailItems.length})
          </span>
          {hydratedCount > 0 && hydratedCount < universeList.length && (
            <span className="text-[10px] text-amber-400 font-mono bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/30">
              Scanning ({hydratedCount}/{universeList.length})
            </span>
          )}
        </div>
        <span className="text-[10px] text-slate-400 font-mono shrink-0">
          {holdingsCount} Holdings
        </span>
      </div>

      {/* Filter Pills */}
      <div className="grid grid-cols-4 gap-1 bg-[#090D16] p-1 rounded-lg border border-terminal-border/60 text-[10px] font-mono">
        <button
          onClick={() => onRailFilterChange('ALL')}
          className={`py-1 rounded text-center font-semibold transition-all ${
            railFilter === 'ALL'
              ? 'bg-indigo-600 text-white shadow'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          All
        </button>
        <button
          onClick={() => onRailFilterChange('HOLDINGS')}
          className={`py-1 rounded text-center font-semibold transition-all ${
            railFilter === 'HOLDINGS'
              ? 'bg-indigo-600 text-white shadow'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Holdings
        </button>
        <button
          onClick={() => onRailFilterChange('WATCHLIST')}
          className={`py-1 rounded text-center font-semibold transition-all ${
            railFilter === 'WATCHLIST'
              ? 'bg-indigo-600 text-white shadow'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Watchlist
        </button>
        <button
          onClick={() => onRailFilterChange('FITS_ONLY')}
          className={`py-1 rounded text-center font-bold transition-all flex items-center justify-center gap-1 ${
            railFilter === 'FITS_ONLY'
              ? 'bg-emerald-600 text-white shadow'
              : 'text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10'
          }`}
          title="Filter to stocks with active READY or WATCH setups"
        >
          <span>Fits Only</span>
          {setupsCount > 0 && (
            <span className="bg-emerald-950/90 text-emerald-300 px-1 rounded text-[9px] border border-emerald-500/40">
              {setupsCount}
            </span>
          )}
        </button>
      </div>

      {/* Command Palette Trigger Button (Replacing duplicate cramped search input) */}
      <button
        type="button"
        onClick={onOpenSearch}
        className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-terminal-border bg-[#090D16] text-xs font-mono text-slate-400 hover:text-white hover:border-indigo-500/50 hover:bg-terminal-panel transition-all group cursor-pointer"
        title="Search NSE stocks & ETFs (⌘K)"
      >
        <span className="flex items-center gap-2">
          <Search className="h-3.5 w-3.5 text-slate-400 group-hover:text-indigo-400 transition-colors" />
          <span>Add Symbol to Watchlist</span>
        </span>
      </button>
    </div>

    {/* Rail Items List */}
    <div className="flex-1 overflow-y-auto divide-y divide-terminal-border/40">
      {filteredRailItems.length === 0 ? (
        <div className="p-6 text-center space-y-2.5">
          <p className="text-xs text-slate-400 font-mono">
            {railFilter === 'HOLDINGS'
              ? 'No holdings recorded in your portfolio.'
              : railFilter === 'WATCHLIST'
              ? 'Your swing watchlist is empty.'
              : railFilter === 'FITS_ONLY'
              ? 'No active Ready or Watch setups right now.'
              : 'No stocks match the current filter.'}
          </p>
          {railFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => onRailFilterChange('ALL')}
              className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 px-3 py-1 text-[11px] font-mono font-semibold text-indigo-300 transition-colors cursor-pointer"
            >
              Show All Stocks
            </button>
          )}
        </div>
      ) : (
      filteredRailItems.map((item) => {
        const isSelected = item.symbol.toUpperCase() === currentSymbol.toUpperCase();

        return (
          <div
            key={item.symbol}
            role="button"
            tabIndex={0}
            onClick={() => onSelectSymbol(item.symbol)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectSymbol(item.symbol);
              }
            }}
            className={`w-full text-left p-3 transition-colors flex flex-col gap-1.5 cursor-pointer ${
              isSelected
                ? 'bg-indigo-950/40 border-l-2 border-indigo-500'
                : 'hover:bg-slate-800/40 border-l-2 border-transparent'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-white font-mono text-sm tracking-wide">
                  {item.symbol}
                </span>
                {item.isHolding && (
                  <span className="rounded bg-blue-950/80 border border-blue-700/60 px-1 py-0.2 text-[9px] font-mono text-blue-300 font-bold">
                    HOLDING
                  </span>
                )}
                {item.isWatchlist && !item.isHolding && (
                  <span className="rounded bg-amber-950/80 border border-amber-700/60 px-1 py-0.2 text-[9px] font-mono text-amber-300 font-bold">
                    WATCHLIST
                  </span>
                )}
                {item.isEtf && (
                  <span className="rounded bg-purple-950/80 border border-purple-700/60 px-1 py-0.2 text-[9px] font-mono text-purple-300 font-bold">
                    ETF
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="text-right font-mono">
                  <div className="text-xs font-bold text-white">
                    ₹{item.ltp > 0 ? item.ltp.toFixed(2) : '--'}
                  </div>
                  <div
                    className={`text-[10px] font-semibold ${
                      item.dayChangePct > 0
                        ? 'text-emerald-400'
                        : item.dayChangePct < 0
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {item.dayChangePct > 0 ? '+' : ''}
                    {item.dayChangePct.toFixed(2)}%
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleWatchlist(item.symbol);
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    localWatchlist.includes(item.symbol.toUpperCase())
                      ? 'text-amber-400 hover:text-rose-400 hover:bg-rose-500/10'
                      : 'text-slate-600 hover:text-amber-400 hover:bg-slate-800'
                  }`}
                  title={
                    localWatchlist.includes(item.symbol.toUpperCase())
                      ? `Remove ${item.symbol} from Watchlist`
                      : `Add ${item.symbol} to Watchlist`
                  }
                >
                  <Star
                    className="h-3.5 w-3.5"
                    fill={localWatchlist.includes(item.symbol.toUpperCase()) ? 'currentColor' : 'none'}
                  />
                </button>
              </div>
            </div>

            <div className="text-[11px] text-slate-400 truncate">{item.name}</div>

            {/* 4-Dot Horizon Strip: ● 3D | ● 4W | ● 12W | ● 26W */}
            {(() => {
              const horizonSummary = universeHorizonsMap.get(item.symbol.toUpperCase().trim());
              const h1Status = horizonSummary?.H1 || 'NO_FIT';
              const h2Status = horizonSummary?.H2 || 'NO_FIT';
              const h3Status = horizonSummary?.H3 || 'NO_FIT';
              const h4Status = horizonSummary?.H4 || 'NO_FIT';

              return (
                <div className="flex items-center gap-2 pt-1 font-mono text-[10px]">
                  <span
                    className="flex items-center gap-1 cursor-help group/dot"
                    title={horizonSummary?.h1Detail || 'H1: Quick Snapback (3–10 Days)'}
                  >
                    <span
                      className={`h-2 w-2 rounded-full transition-all ${
                        h1Status === 'READY'
                          ? 'bg-emerald-400 shadow-sm shadow-emerald-400 ring-2 ring-emerald-500/30'
                          : h1Status === 'WATCH'
                          ? 'bg-amber-400 shadow-sm shadow-amber-400 ring-2 ring-amber-500/30'
                          : 'bg-slate-700/80 group-hover/dot:bg-slate-600'
                      }`}
                    />
                    <span
                      className={
                        h1Status === 'READY'
                          ? 'text-emerald-300 font-bold'
                          : h1Status === 'WATCH'
                          ? 'text-amber-300 font-bold'
                          : 'text-slate-400'
                      }
                    >
                      H1
                    </span>
                  </span>

                  <span
                    className="flex items-center gap-1 cursor-help group/dot"
                    title={horizonSummary?.h2Detail || 'H2: Trend Dip Buy (2–6 Weeks)'}
                  >
                    <span
                      className={`h-2 w-2 rounded-full transition-all ${
                        h2Status === 'READY'
                          ? 'bg-emerald-400 shadow-sm shadow-emerald-400 ring-2 ring-emerald-500/30'
                          : h2Status === 'WATCH'
                          ? 'bg-amber-400 shadow-sm shadow-amber-400 ring-2 ring-amber-500/30'
                          : 'bg-slate-700/80 group-hover/dot:bg-slate-600'
                      }`}
                    />
                    <span
                      className={
                        h2Status === 'READY'
                          ? 'text-emerald-300 font-bold'
                          : h2Status === 'WATCH'
                          ? 'text-amber-300 font-bold'
                          : 'text-slate-400'
                      }
                    >
                      H2
                    </span>
                  </span>

                  <span
                    className="flex items-center gap-1 cursor-help group/dot"
                    title={horizonSummary?.h3Detail || 'H3: Stage 2 Breakout (1–3 Months)'}
                  >
                    <span
                      className={`h-2 w-2 rounded-full transition-all ${
                        h3Status === 'READY'
                          ? 'bg-emerald-400 shadow-sm shadow-emerald-400 ring-2 ring-emerald-500/30'
                          : h3Status === 'WATCH'
                          ? 'bg-amber-400 shadow-sm shadow-amber-400 ring-2 ring-amber-500/30'
                          : 'bg-slate-700/80 group-hover/dot:bg-slate-600'
                      }`}
                    />
                    <span
                      className={
                        h3Status === 'READY'
                          ? 'text-emerald-300 font-bold'
                          : h3Status === 'WATCH'
                          ? 'text-amber-300 font-bold'
                          : 'text-slate-400'
                      }
                    >
                      H3
                    </span>
                  </span>

                  <span
                    className="flex items-center gap-1 cursor-help group/dot"
                    title={horizonSummary?.h4Detail || 'H4: Market Leader (3–6 Months)'}
                  >
                    <span
                      className={`h-2 w-2 rounded-full transition-all ${
                        h4Status === 'READY'
                          ? 'bg-emerald-400 shadow-sm shadow-emerald-400 ring-2 ring-emerald-500/30'
                          : h4Status === 'WATCH'
                          ? 'bg-amber-400 shadow-sm shadow-amber-400 ring-2 ring-amber-500/30'
                          : 'bg-slate-700/80 group-hover/dot:bg-slate-600'
                      }`}
                    />
                    <span
                      className={
                        h4Status === 'READY'
                          ? 'text-emerald-300 font-bold'
                          : h4Status === 'WATCH'
                          ? 'text-amber-300 font-bold'
                          : 'text-slate-400'
                      }
                    >
                      H4
                    </span>
                  </span>

                  {/* Active Setup Badge Pill */}
                  {horizonSummary?.activeSetup && (
                    <span
                      className={`ml-auto px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase tracking-wider border ${
                        horizonSummary.activeSetup.status === 'READY'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-sm shadow-emerald-500/20'
                          : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      }`}
                      title={`Active ${horizonSummary.activeSetup.badgeText} Setup (Score: ${horizonSummary.activeSetup.score}/100)`}
                    >
                      {horizonSummary.activeSetup.status === 'READY' ? '⚡ ' : '👀 '}
                      {horizonSummary.activeSetup.badgeText}
                    </span>
                  )}
                </div>
              );
            })()}
          </div>
        );
      })
      )}
    </div>
  </div>
  );
};
