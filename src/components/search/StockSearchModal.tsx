import React, { useState, useEffect, useRef, useTransition, useMemo } from 'react';
import { StockSearchResult } from '../../types/portfolio';
import { SearchService } from '../../api/searchService';
import { UpstoxClient } from '../../api/upstoxClient';
import { BENCHMARK_STOCKS } from '../../api/benchmarkData';
import { StockInsightEvaluation } from '../../types/engine';
import { Search, X, ArrowRight, PlusCircle, Command, Check, Zap } from 'lucide-react';

export interface StockSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectStock: (symbol: string, isin?: string, instrumentKey?: string) => void;
  onAddToPortfolio: (inst: StockSearchResult, price?: number) => void;
  onNavigateToSwing?: (symbol: string) => void;
  existingSymbols?: Set<string>;
  existingHoldings?: Array<{ symbol: string; companyName?: string; quantity?: number; averageBuyPrice?: number }>;
  evaluationsCache?: Map<string, StockInsightEvaluation>;
}

const RECENT_SEARCHES_KEY = 'stockinsight_recent_searches_v2';
const SWING_WATCHLIST_KEY = 'stockinsight_swing_watchlist';

export const StockSearchModal: React.FC<StockSearchModalProps> = ({
  isOpen,
  onClose,
  onSelectStock,
  onAddToPortfolio,
  onNavigateToSwing,
  existingSymbols = new Set(),
  existingHoldings = [],
  evaluationsCache,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<StockSearchResult[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isPending, startTransition] = useTransition();

  // Swing Watchlist state stored in localStorage
  const [swingWatchlist, setSwingWatchlist] = useState<Set<string>>(() => {
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(SWING_WATCHLIST_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return new Set(parsed);
        }
      } catch {}
    }
    return new Set();
  });

  // Recent Searches state stored in localStorage
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {}
    }
    return [];
  });

  const inputRef = useRef<HTMLInputElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRequestIdRef = useRef<number>(0);

  const cleanQuery = query.trim().toUpperCase();

  const recordRecentSearch = (symbol: string) => {
    const sym = symbol.toUpperCase().trim();
    if (!sym) return;
    setRecentSearches((prev) => {
      const next = [sym, ...prev.filter((s) => s !== sym)].slice(0, 10);
      try {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Initialize and load instruments when modal opens
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setIsLoading(true);
      const reqId = ++latestRequestIdRef.current;

      SearchService.init()
        .then(() => SearchService.search('', 20))
        .then((res) => {
          if (reqId === latestRequestIdRef.current) {
            setResults(res);
            setIsLoading(false);
          }
        })
        .catch(() => {
          if (reqId === latestRequestIdRef.current) {
            setResults([]);
            setIsLoading(false);
          }
        });

      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Debounced search with 3-tier ranking: Exact match -> Prefix match -> Name substring
  useEffect(() => {
    if (!isOpen) return;

    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }

    const currentReqId = ++latestRequestIdRef.current;
    setIsLoading(true);

    searchDebounceRef.current = setTimeout(() => {
      SearchService.search(query, 25)
        .then((res) => {
          if (currentReqId === latestRequestIdRef.current) {
            startTransition(() => {
              // Deduplicate and slice top 15 results
              const seen = new Set<string>();
              const deduped: StockSearchResult[] = [];
              for (const r of res) {
                const s = r.symbol.toUpperCase();
                if (!seen.has(s)) {
                  seen.add(s);
                  deduped.push(r);
                  if (deduped.length >= 15) break;
                }
              }
              setResults(deduped);
              setSelectedIndex(0);
              setIsLoading(false);
            });
          }
        })
        .catch(() => {
          if (currentReqId === latestRequestIdRef.current) {
            startTransition(() => {
              setResults([]);
              setSelectedIndex(0);
              setIsLoading(false);
            });
          }
        });
    }, 120);

    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
    };
  }, [query, isOpen]);

  // Scroll active item into view
  useEffect(() => {
    if (listContainerRef.current) {
      const activeEl = listContainerRef.current.querySelector<HTMLElement>(`[data-index="${selectedIndex}"]`);
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [selectedIndex]);

  // Zero-query items: Your Holdings (24) + Recent Searches
  const zeroQueryHoldings = useMemo(() => {
    if (cleanQuery.length > 0) return [];
    return existingHoldings.map((h) => ({
      symbol: h.symbol.toUpperCase(),
      name: h.companyName || h.symbol,
      instrumentKey: `NSE_EQ|${h.symbol.toUpperCase()}`,
      isin: '',
      sector: 'Your Portfolio Holding',
      lastPrice: 0,
      exchange: 'NSE' as const,
      segment: 'NSE_EQ',
      instrumentType: 'EQ',
      isHolding: true,
      isSwing: swingWatchlist.has(h.symbol.toUpperCase()),
      isETF: h.symbol.toUpperCase().endsWith('BEES') || h.symbol.toUpperCase().includes('ETF'),
    }));
  }, [cleanQuery, existingHoldings, swingWatchlist]);

  const zeroQueryRecents = useMemo(() => {
    if (cleanQuery.length > 0) return [];
    const holdingSyms = new Set(existingHoldings.map((h) => h.symbol.toUpperCase()));
    return recentSearches
      .filter((s) => !holdingSyms.has(s))
      .slice(0, 6)
      .map((s) => ({
        symbol: s,
        name: BENCHMARK_STOCKS[s]?.profile?.data?.company_name || `${s} Ltd`,
        instrumentKey: `NSE_EQ|${s}`,
        isin: '',
        sector: 'Recent Search',
        lastPrice: 0,
        exchange: 'NSE' as const,
        segment: 'NSE_EQ',
        instrumentType: s.endsWith('BEES') ? 'ETF' : 'EQ',
        isHolding: false,
        isSwing: swingWatchlist.has(s),
        isETF: s.endsWith('BEES') || s.includes('ETF'),
      }));
  }, [cleanQuery, existingHoldings, recentSearches, swingWatchlist]);

  // Active items array to navigate with keyboard
  const activeDisplayItems = useMemo(() => {
    if (cleanQuery.length === 0) {
      return [...zeroQueryHoldings, ...zeroQueryRecents];
    }
    return results.map((item) => {
      const sym = item.symbol.toUpperCase();
      return {
        ...item,
        isHolding: existingSymbols.has(sym),
        isSwing: swingWatchlist.has(sym),
        isETF: item.instrumentType === 'ETF' || sym.endsWith('BEES') || sym.includes('ETF'),
      };
    });
  }, [cleanQuery, zeroQueryHoldings, zeroQueryRecents, results, existingSymbols, swingWatchlist]);

  // Action handlers
  const handleSelectDeepDive = (item: { symbol: string; isin?: string; instrumentKey?: string }) => {
    recordRecentSearch(item.symbol);
    onSelectStock(item.symbol, item.isin, item.instrumentKey);
    onClose();
  };

  const handleToggleSwing = (symbol: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const sym = symbol.toUpperCase().trim();
    recordRecentSearch(sym);
    setSwingWatchlist((prev) => {
      const next = new Set(prev);
      next.add(sym);
      try {
        localStorage.setItem(SWING_WATCHLIST_KEY, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });

    if (onNavigateToSwing) {
      onNavigateToSwing(sym);
      onClose();
    } else {
      onSelectStock(sym);
      onClose();
    }
  };

  const handleAddHoldingClick = (item: StockSearchResult, e: React.MouseEvent) => {
    e.stopPropagation();
    recordRecentSearch(item.symbol);
    onAddToPortfolio(item);
  };

  // Keyboard navigation shortcuts:
  // Enter = Deep Dive
  // Shift + Enter = ⚡ Swing
  // Cmd/Ctrl + Enter = + Add
  // Esc = Close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          activeDisplayItems.length > 0 ? (prev + 1) % activeDisplayItems.length : 0
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          activeDisplayItems.length > 0
            ? (prev - 1 + activeDisplayItems.length) % activeDisplayItems.length
            : 0
        );
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const activeItem = activeDisplayItems[selectedIndex] || (cleanQuery.length >= 2 ? { symbol: cleanQuery } : null);
        if (!activeItem) return;

        if (e.shiftKey) {
          // Shift + Enter = ⚡ Swing
          handleToggleSwing(activeItem.symbol);
        } else if (e.metaKey || e.ctrlKey) {
          // Cmd/Ctrl + Enter = + Add Holding
          const searchItem = results.find((r) => r.symbol.toUpperCase() === activeItem.symbol) || {
            symbol: activeItem.symbol,
            name: activeItem.name || activeItem.symbol,
            instrumentKey: `NSE_EQ|${activeItem.symbol}`,
            isin: '',
            sector: 'Equities',
            lastPrice: 0,
            exchange: 'NSE' as const,
            segment: 'NSE_EQ',
            instrumentType: 'EQ',
          };
          onAddToPortfolio(searchItem);
        } else {
          // Plain Enter = Deep Dive →
          handleSelectDeepDive(activeItem);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, activeDisplayItems, selectedIndex, cleanQuery, results]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/80 p-4 pt-16 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-terminal-border bg-terminal-bg shadow-2xl overflow-hidden font-sans flex flex-col max-h-[82vh]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Stock search and command modal"
      >
        {/* Search Input Bar */}
        <div className="flex items-center border-b border-terminal-border px-4 py-3 bg-[#0d1321]">
          <Search className="h-5 w-5 text-indigo-400 shrink-0 mr-3" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search NSE equities & ETFs (e.g. RELIANCE, TRENT, NIFTYBEES)..."
            aria-label="Search NSE instruments"
            className="w-full bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none font-mono tracking-wide"
          />
          {query ? (
            <button
              onClick={() => setQuery('')}
              className="rounded p-1 text-slate-400 hover:text-white mr-2"
              aria-label="Clear search query"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <div className="flex items-center gap-1 rounded border border-terminal-border bg-[#1e293b]/50 px-1.5 py-0.5 text-[10px] text-slate-400 font-mono mr-2">
              <Command className="h-3 w-3" />
              <span>K</span>
            </div>
          )}
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Compact Sub-header: Scope Indicator & Keyboard Shortcuts */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-terminal-border bg-[#070b12] px-4 py-2 text-[11px] font-sans text-slate-400 shrink-0">
          <div className="flex items-center gap-2 font-mono">
            <span className="flex h-2 w-2 rounded-full bg-emerald-500"></span>
            <span className="text-slate-300 font-semibold">NSE Universe (~2,400 Equities &amp; ETFs)</span>
          </div>
          <div className="hidden sm:flex items-center gap-3 text-[11px] font-mono text-slate-400">
            <span title="View complete fundamental health, financial safety, and technical charts">
              <kbd className="text-white bg-slate-800 px-1 py-0.5 rounded border border-slate-700">↵</kbd> Deep Dive
            </span>
            <span title="View entry levels, stop loss, and profit targets for swing trading">
              <kbd className="text-white bg-slate-800 px-1 py-0.5 rounded border border-slate-700">⇧↵</kbd> ⚡ Swing Lab
            </span>
            <span title="Add this stock to your portfolio holdings">
              <kbd className="text-white bg-slate-800 px-1 py-0.5 rounded border border-slate-700">⌘↵</kbd> + Add
            </span>
          </div>
        </div>

        {/* Quick Layman Decision Helper Banner */}
        <div className="bg-[#0b101d] border-b border-terminal-border/70 px-4 py-1.5 text-[11px] text-slate-400 flex items-center justify-between font-sans">
          <span>
            💡 <strong className="text-slate-200">Where should I start?</strong> Click <span className="text-indigo-400 font-semibold">Deep Dive</span> to inspect company financial safety, or <span className="text-amber-400 font-semibold">Swing</span> to see exact buy and exit price levels.
          </span>
        </div>

        {/* Results List: Compact Single-Line Rows (h-11) */}
        <div ref={listContainerRef} className="flex-1 overflow-y-auto divide-y divide-terminal-border/50 p-2">
          {cleanQuery.length === 0 ? (
            /* Zero-Query State: Pinned Holdings & Recent Searches */
            <div className="space-y-3">
              {zeroQueryHoldings.length > 0 && (
                <div>
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-400 font-mono">
                    Your Portfolio Holdings ({zeroQueryHoldings.length})
                  </div>
                  <div className="space-y-0.5">
                    {zeroQueryHoldings.map((item, idx) => {
                      const isSelected = idx === selectedIndex;
                      return (
                        <div
                          key={`holding_${item.symbol}`}
                          data-index={idx}
                          onMouseEnter={() => setSelectedIndex(idx)}
                          onClick={() => handleSelectDeepDive(item)}
                          className={`h-11 flex items-center justify-between rounded-lg px-3 transition-colors cursor-pointer ${
                            isSelected ? 'bg-indigo-600/20 border border-indigo-500/40' : 'hover:bg-[#131b2e]'
                          }`}
                        >
                          {/* Left: Bold Symbol + Truncated Name + Badges */}
                          <div className="flex items-center gap-2.5 min-w-0 pr-3">
                            <span className="w-28 shrink-0 font-mono font-bold text-white text-xs tracking-wide">
                              {item.symbol}
                            </span>
                            <span className="text-xs text-slate-400 truncate max-w-[200px]">
                              {item.name}
                            </span>
                            <span className="shrink-0 rounded bg-indigo-950/80 border border-indigo-700/60 px-1.5 py-0.2 text-[9px] font-mono text-indigo-300 font-bold" title="Currently owned in your portfolio">
                              HOLDING
                            </span>
                            {item.isSwing && (
                              <span className="shrink-0 rounded bg-amber-950/80 border border-amber-600/60 px-1.5 py-0.2 text-[9px] font-mono text-amber-300 font-bold" title="In your swing trade watchlist">
                                SWING
                              </span>
                            )}
                            {item.isETF && (
                              <span className="shrink-0 rounded bg-sky-950/80 border border-sky-600/60 px-1.5 py-0.2 text-[9px] font-mono text-sky-300 font-bold" title="Exchange-Traded Fund (Basket of securities)">
                                ETF
                              </span>
                            )}
                          </div>

                          {/* Right: Action Buttons */}
                          <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={(e) => handleToggleSwing(item.symbol, e)}
                              className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono font-semibold border border-amber-500/50 bg-amber-950/40 text-amber-300 hover:bg-amber-900/60 transition-colors"
                              title="Analyze trade setups, safety stops, and targets in Swing Trade Lab"
                            >
                              <Zap className="h-3 w-3 text-amber-400 fill-amber-400" />
                              <span>Swing</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectDeepDive(item)}
                              className="flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-mono font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
                              title="Inspect fundamental safety, financial statements, and technical health"
                            >
                              <span>Deep Dive</span>
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {zeroQueryRecents.length > 0 && (
                <div>
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono">
                    Recent Searches
                  </div>
                  <div className="space-y-0.5">
                    {zeroQueryRecents.map((item, idx) => {
                      const actualIdx = zeroQueryHoldings.length + idx;
                      const isSelected = actualIdx === selectedIndex;
                      return (
                        <div
                          key={`recent_${item.symbol}`}
                          data-index={actualIdx}
                          onMouseEnter={() => setSelectedIndex(actualIdx)}
                          onClick={() => handleSelectDeepDive(item)}
                          className={`h-11 flex items-center justify-between rounded-lg px-3 transition-colors cursor-pointer ${
                            isSelected ? 'bg-indigo-600/20 border border-indigo-500/40' : 'hover:bg-[#131b2e]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 pr-3">
                            <span className="w-28 shrink-0 font-mono font-bold text-white text-xs tracking-wide">
                              {item.symbol}
                            </span>
                            <span className="text-xs text-slate-400 truncate max-w-[200px]">
                              {item.name}
                            </span>
                            {item.isSwing && (
                              <span className="shrink-0 rounded bg-amber-950/80 border border-amber-600/60 px-1.5 py-0.2 text-[9px] font-mono text-amber-300 font-bold" title="In your swing trade watchlist">
                                SWING
                              </span>
                            )}
                            {item.isETF && (
                              <span className="shrink-0 rounded bg-sky-950/80 border border-sky-600/60 px-1.5 py-0.2 text-[9px] font-mono text-sky-300 font-bold" title="Exchange-Traded Fund (Basket of securities)">
                                ETF
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={(e) => handleToggleSwing(item.symbol, e)}
                              className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono font-semibold border border-amber-500/50 bg-amber-950/40 text-amber-300 hover:bg-amber-900/60 transition-colors"
                              title="Analyze trade setups, safety stops, and targets in Swing Trade Lab"
                            >
                              <Zap className="h-3 w-3 text-amber-400 fill-amber-400" />
                              <span>Swing</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectDeepDive(item)}
                              className="flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-mono font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
                              title="Inspect fundamental safety, financial statements, and technical health"
                            >
                              <span>Deep Dive</span>
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : activeDisplayItems.length === 0 ? (
            /* Empty State */
            <div className="py-10 px-4 text-center text-slate-400 text-xs font-mono">
              <div className="max-w-md mx-auto space-y-3">
                <div className="text-slate-200 font-bold text-sm">
                  No NSE instrument match for &quot;{query}&quot;
                </div>
                <p className="text-slate-400 text-xs">
                  Query live Upstox feed directly to evaluate recent IPO or newly listed ticker:
                </p>
                <button
                  type="button"
                  onClick={() => handleSelectDeepDive({ symbol: cleanQuery })}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-indigo-600/30 transition-all cursor-pointer"
                >
                  <span>⚡ Evaluate &quot;{cleanQuery}&quot; on Upstox Live</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            /* Ranked Search Results (h-11 single-line rows) */
            <div className="space-y-0.5">
              {activeDisplayItems.map((item, idx) => {
                const isSelected = idx === selectedIndex;
                const isAlreadyHolding = existingSymbols.has(item.symbol.toUpperCase());
                const isSwingMember = swingWatchlist.has(item.symbol.toUpperCase());

                return (
                  <div
                    key={item.instrumentKey || `${item.symbol}_${idx}`}
                    data-index={idx}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => handleSelectDeepDive(item)}
                    className={`h-11 flex items-center justify-between rounded-lg px-3 transition-colors cursor-pointer ${
                      isSelected ? 'bg-indigo-600/20 border border-indigo-500/40' : 'hover:bg-[#131b2e]'
                    }`}
                  >
                    {/* Left side: Symbol (w-28) + Name + Badges */}
                    <div className="flex items-center gap-2.5 min-w-0 pr-3">
                      <span className="w-28 shrink-0 font-mono font-bold text-white text-xs tracking-wide">
                        {item.symbol}
                      </span>
                      <span className="text-xs text-slate-400 truncate max-w-[220px]">
                        {item.name}
                      </span>
                      {isAlreadyHolding && (
                        <span className="shrink-0 rounded bg-indigo-950/80 border border-indigo-700/60 px-1.5 py-0.2 text-[9px] font-mono text-indigo-300 font-bold" title="Currently owned in your portfolio">
                          HOLDING
                        </span>
                      )}
                      {isSwingMember && (
                        <span className="shrink-0 rounded bg-amber-950/80 border border-amber-600/60 px-1.5 py-0.2 text-[9px] font-mono text-amber-300 font-bold" title="In your swing trade watchlist">
                          SWING
                        </span>
                      )}
                      {item.isETF && (
                        <span className="shrink-0 rounded bg-sky-950/80 border border-sky-600/60 px-1.5 py-0.2 text-[9px] font-mono text-sky-300 font-bold" title="Exchange-Traded Fund (Basket of securities)">
                          ETF
                        </span>
                      )}
                    </div>

                    {/* Right side: Quick Add + Swing Pill + Deep Dive Primary CTA */}
                    <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {/* Portfolio Quick-Add */}
                      <button
                        type="button"
                        onClick={(e) => handleAddHoldingClick(item as StockSearchResult, e)}
                        className={`p-1 rounded transition-colors ${
                          isAlreadyHolding
                            ? 'text-emerald-400 bg-emerald-950/30 border border-emerald-700/50'
                            : 'text-slate-400 hover:text-white hover:bg-slate-800'
                        }`}
                        title={isAlreadyHolding ? 'Already in Portfolio' : 'Add to Portfolio'}
                      >
                        {isAlreadyHolding ? <Check className="h-3.5 w-3.5" /> : <PlusCircle className="h-3.5 w-3.5" />}
                      </button>

                      {/* ⚡ Swing Pill */}
                      <button
                        type="button"
                        onClick={(e) => handleToggleSwing(item.symbol, e)}
                        className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono font-semibold border border-amber-500/50 bg-amber-950/40 text-amber-300 hover:bg-amber-900/60 transition-colors"
                        title="Analyze trade setups, safety stops, and targets in Swing Trade Lab"
                      >
                        <Zap className="h-3 w-3 text-amber-400 fill-amber-400" />
                        <span>Swing</span>
                      </button>

                      {/* Deep Dive CTA */}
                      <button
                        type="button"
                        onClick={() => handleSelectDeepDive(item)}
                        className="flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-mono font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
                        title="Inspect fundamental safety, financial statements, and technical health"
                      >
                        <span>Deep Dive</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
