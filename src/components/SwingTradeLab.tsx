import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  Filter,
  Check,
  Plus,
} from 'lucide-react';
import { Holding } from '../types/portfolio';
import { StockInsightEvaluation } from '../types/engine';
import { UpstoxClient } from '../api/upstoxClient';
import { SearchService } from '../api/searchService';
import {
  SwingEngine,
  SwingHorizon,
  MarketRegime,
  Candle,
} from '../engine/swingEngine';
import {
  buildRegime2Series,
  isHorizonAllowedByRegime2,
  Regime2DaySnapshot,
} from '../engine/regimeEngine';

export interface SwingTradeLabProps {
  currentSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onNavigateToDeepDive: (symbol: string) => void;
  holdings: Holding[];
  evaluationsCache?: Map<string, StockInsightEvaluation>;
  upstoxClient?: UpstoxClient;
  swingWatchlist?: string[];
  onToggleSwingWatchlist?: (symbol: string) => void;
  onOpenSearch?: () => void;
}

import { SwingCommandBar, BenchmarkSource } from './swing/SwingCommandBar';
import { SwingUniverseRail, RailFilterType, UniverseRailItem } from './swing/SwingUniverseRail';
import { SwingSetupPanel } from './swing/SwingSetupPanel';
import { SwingChartAndReplay } from './swing/SwingChartAndReplay';
export type { RailFilterType, UniverseRailItem } from './swing/SwingUniverseRail';

import { evaluateStockHorizons, HorizonEvaluation, StockHorizonSummary } from '../engine/swingHorizonEvaluator';
export { evaluateStockHorizons } from '../engine/swingHorizonEvaluator';
export type { HorizonEvaluation, HorizonExecutionPlan, StockHorizonSummary } from '../engine/swingHorizonEvaluator';

const KNOWN_ETF_SYMBOLS = new Set([
  'NIFTYBEES', 'JUNIORBEES', 'BANKBEES', 'GOLDBEES', 'SILVERBEES',
  'ITBEES', 'PHARMABEES', 'AUTOBEES', 'PSUBNKBEES', 'CONSUMBEES',
  'LIQUIDBEES', 'LIQUIDCASE', 'MON100', 'MAFANG', 'CPSEETF',
  'HDFCGOLD', 'SETFNIF50', 'UTINIFTETF', 'ICICIB22', 'SILVERIETF',
  'GOLDIETF', 'NIFTYIETF', 'BANKIETF', 'MID150BEES', 'MOM100',
]);

export function isEtfInstrument(symbol: string, sector?: string): boolean {
  const upper = symbol.toUpperCase().trim();
  if (sector && sector.toUpperCase().trim() === 'ETF') return true;
  if (KNOWN_ETF_SYMBOLS.has(upper)) return true;
  return upper.endsWith('BEES') || upper.endsWith('IETF') || upper.endsWith('ETF');
}

export type ActiveCandleSource = 'LIVE' | 'NONE';

export const SwingTradeLab: React.FC<SwingTradeLabProps> = ({
  currentSymbol,
  onSelectSymbol,
  onNavigateToDeepDive,
  holdings,
  evaluationsCache,
  upstoxClient,
  swingWatchlist = [],
  onToggleSwingWatchlist,
  onOpenSearch,
}) => {
  // 1. Portfolio Capital & Risk Management State
  const [capital, setCapital] = useState<number>(() => {
    const saved = localStorage.getItem('stockinsight_swing_capital');
    return saved ? Number(saved) : 500000;
  });

  const [riskPctOverride, setRiskPctOverride] = useState<number | null>(() => {
    const saved = localStorage.getItem('stockinsight_swing_risk_pct');
    return saved ? Number(saved) : null;
  });

  const [activeHorizon, setActiveHorizon] = useState<SwingHorizon>('H4');
  const [showAllHorizons, setShowAllHorizons] = useState<boolean>(false);
  const [selectedEntryMode, setSelectedEntryMode] = useState<'PULLBACK' | 'BREAKOUT'>('PULLBACK');
  const [railFilter, setRailFilter] = useState<RailFilterType>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // 2. Active Stock Historical Candle State
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candleSource, setCandleSource] = useState<ActiveCandleSource>('NONE');
  const [isLoadingCandles, setIsLoadingCandles] = useState<boolean>(false);
  const [benchmarkCandles, setBenchmarkCandles] = useState<Candle[]>([]);
  const [vixCandles, setVixCandles] = useState<Candle[]>([]);
  const [benchmarkSource, setBenchmarkSource] = useState<BenchmarkSource>('LOADING');
  const [candlesUpdateTrigger, setCandlesUpdateTrigger] = useState<number>(0);

  // 3. Persistent Local Swing Watchlist (Strictly validated against NSE catalog)
  const [localWatchlist, setLocalWatchlist] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('stockinsight_swing_watchlist');
      const list: unknown = saved ? JSON.parse(saved) : [];
      if (!Array.isArray(list)) return [];
      // Filter out any garbage, invalid, or nonexistent tickers
      return list.filter((s): s is string => typeof s === 'string' && Boolean(SearchService.getInstrumentBySymbol(s.toUpperCase(), 'NSE')));
    } catch {
      return [];
    }
  });

  const toggleWatchlist = (sym: string) => {
    const upper = sym.toUpperCase();
    let updated: string[];
    if (localWatchlist.includes(upper)) {
      updated = localWatchlist.filter((s) => s !== upper);
    } else {
      // Guard against adding invalid instruments
      if (!SearchService.getInstrumentBySymbol(upper, 'NSE')) {
        return;
      }
      updated = [...localWatchlist, upper];
    }
    setLocalWatchlist(updated);
    try {
      localStorage.setItem('stockinsight_swing_watchlist', JSON.stringify(updated));
    } catch {}
    if (onToggleSwingWatchlist) onToggleSwingWatchlist(upper);
  };

  // Sync capital changes to localStorage (Allows any custom amount like ₹1,000, ₹3,000, ₹50,000, etc.)
  const handleCapitalChange = (newVal: number) => {
    const val = isNaN(newVal) ? 0 : Math.max(0, newVal);
    setCapital(val);
    try {
      if (val > 0) {
        localStorage.setItem('stockinsight_swing_capital', val.toString());
      }
    } catch {}
  };

  // Sync risk % changes to localStorage
  const handleRiskChange = (newVal: number) => {
    const val = Math.max(0.1, Math.min(5.0, newVal || 1.0));
    setRiskPctOverride(val);
    try {
      localStorage.setItem('stockinsight_swing_risk_pct', val.toString());
    } catch {}
  };

  useEffect(() => {
    setSelectedEntryMode('PULLBACK');
  }, [currentSymbol, activeHorizon]);

  // 4. Load Nifty 50 Benchmark & India VIX Candles for Macro Regime 2.0
  useEffect(() => {
    let isMounted = true;
    const loadBenchmark = async () => {
      try {
        if (upstoxClient && upstoxClient.hasToken()) {
          const [rawNifty, rawVix] = await Promise.all([
            upstoxClient.fetchHistoricalCandles('NSE_INDEX|Nifty 50'),
            upstoxClient.fetchHistoricalCandles('NSE_INDEX|India VIX').catch(() => []),
          ]);
          if (isMounted && rawVix && rawVix.length > 10) {
            setVixCandles(SwingEngine.parseChronologicalCandles(rawVix));
          }
          if (isMounted && rawNifty && rawNifty.length > 50) {
            setBenchmarkCandles(SwingEngine.parseChronologicalCandles(rawNifty));
            setBenchmarkSource('LIVE');
            return;
          }
        }
      } catch {
        // Fall back to cached Nifty 50 index candles
      }

      if (isMounted) {
        setBenchmarkCandles([]);
        setVixCandles([]);
        setBenchmarkSource('OFFLINE');
      }
    };
    loadBenchmark();
    return () => {
      isMounted = false;
    };
  }, [upstoxClient]);

  // Compute Live Macro Regime from Benchmark (conservative CAUTION until Nifty 50 loads)
  const macroRegime = useMemo<MarketRegime>(() => {
    if (benchmarkCandles.length < 50) return 'CAUTION';
    const closes = benchmarkCandles.map((c) => c.close);
    const ema20 = SwingEngine.calculateEMASeries(closes, 20);
    const sma50 = SwingEngine.calculateSMASeries(closes, 50);
    return SwingEngine.evaluateNiftyRegime(closes, ema20, sma50, closes.length - 1);
  }, [benchmarkCandles]);

  // 5. Load Active Stock Candles (Cached -> Live -> Fallback) with Race Condition Guard
  const latestFetchReqIdRef = useRef<number>(0);
  const universeCandlesCache = useRef<Map<string, Candle[]>>(new Map());
  const universeCandleSourcesRef = useRef<Map<string, ActiveCandleSource>>(new Map());

  useEffect(() => {
    let isMounted = true;
    const reqId = ++latestFetchReqIdRef.current;
    setIsLoadingCandles(true);
    setCandles([]);
    setCandleSource('NONE');

    const loadStockCandles = async () => {
      const upper = currentSymbol.toUpperCase().trim();
      if (!upper) return;

      // 1. Check in-memory universe cache (Zero-Fetch Cross-View Bounce)
      if (universeCandlesCache.current.has(upper)) {
        const cached = universeCandlesCache.current.get(upper)!;
        const src = universeCandleSourcesRef.current.get(upper) || 'LIVE';
        const needs10YUpgrade = Boolean(upstoxClient && upstoxClient.hasToken() && src === 'LIVE' && cached.length < 1500);
        if (cached && cached.length >= 35 && !needs10YUpgrade) {
          if (isMounted && reqId === latestFetchReqIdRef.current) {
            setCandles(cached);
            setCandleSource(src);
            setIsLoadingCandles(false);
            return;
          }
        }
      }

      // 2. Check evaluationsCache (Real candles only — zero synthetic backfill)
      const evalItem = evaluationsCache?.get(upper);
      const evalRealCandles = evalItem?.candles && evalItem.candles.length > 30 ? evalItem.candles : null;
      if (evalRealCandles && (evalRealCandles.length >= 1500 || !upstoxClient || !upstoxClient.hasToken())) {
        if (isMounted && reqId === latestFetchReqIdRef.current) {
          const parsed = SwingEngine.parseChronologicalCandles(evalRealCandles);
          universeCandlesCache.current.set(upper, parsed);
          universeCandleSourcesRef.current.set(upper, 'LIVE');
          setCandles(parsed);
          setCandleSource('LIVE');
          setIsLoadingCandles(false);
          return;
        }
      }

      // 3. Live Upstox 10-Year V3 fetch with canonical instrument key
      const inst = SearchService.getInstrumentBySymbol(upper, 'NSE');
      const upstoxKey = inst?.instrumentKey || (inst?.isin ? `NSE_EQ|${inst.isin}` : null);
      if (upstoxKey && upstoxClient && upstoxClient.hasToken()) {
        try {
          const raw = await upstoxClient.fetchHistoricalCandles(upstoxKey);
          const bestReal = raw && raw.length > (evalRealCandles?.length ?? 30) ? raw : evalRealCandles;
          if (isMounted && reqId === latestFetchReqIdRef.current && bestReal && bestReal.length > 30) {
            const parsed = SwingEngine.parseChronologicalCandles(bestReal);
            universeCandlesCache.current.set(upper, parsed);
            universeCandleSourcesRef.current.set(upper, 'LIVE');
            setCandles(parsed);
            setCandleSource('LIVE');
            setIsLoadingCandles(false);
            return;
          }
        } catch {
          if (isMounted && reqId === latestFetchReqIdRef.current && evalRealCandles) {
            const parsed = SwingEngine.parseChronologicalCandles(evalRealCandles);
            universeCandlesCache.current.set(upper, parsed);
            universeCandleSourcesRef.current.set(upper, 'LIVE');
            setCandles(parsed);
            setCandleSource('LIVE');
            setIsLoadingCandles(false);
            return;
          }
        }
      }

      // Guard: Live data only — if no live candles found for this symbol, leave empty
      if (isMounted && reqId === latestFetchReqIdRef.current) {
        setCandles([]);
        setCandleSource('NONE');
        setIsLoadingCandles(false);
      }
    };

    loadStockCandles();
    return () => {
      isMounted = false;
    };
  }, [currentSymbol, evaluationsCache, upstoxClient]);

  // 6. Build Master Triage Universe (Holdings + Watchlist)
  const universeList = useMemo(() => {
    const set = new Set<string>();
    const list: Array<{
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
    }> = [];

    // Add holdings first
    for (const h of holdings) {
      const sym = h.symbol.toUpperCase().trim();
      if (set.has(sym)) continue;
      set.add(sym);
      const evalItem = evaluationsCache?.get(sym);
      const ltp = evalItem?.execution.ltp ?? h.averageBuyPrice;
      const dayChangePct = evalItem?.netChangePct ?? 0;
      const isEtf = isEtfInstrument(sym, h.sector);

      list.push({
        symbol: sym,
        name: h.companyName || sym,
        sector: h.sector || 'Equities',
        ltp,
        dayChangePct,
        isHolding: true,
        holdingQty: h.quantity,
        holdingAvgPrice: h.averageBuyPrice,
        isWatchlist: localWatchlist.includes(sym),
        isEtf,
      });
    }

    // Add watchlist items
    for (const sym of localWatchlist) {
      const upper = sym.toUpperCase().trim();
      if (set.has(upper)) continue;
      set.add(upper);
      const evalItem = evaluationsCache?.get(upper);
      const searchInst = SearchService.getInstrumentBySymbol(upper, 'NSE');
      const cachedCandles = universeCandlesCache.current.get(upper);
      const latestClose = cachedCandles && cachedCandles.length > 0 ? cachedCandles[cachedCandles.length - 1].close : null;
      const prevClose = cachedCandles && cachedCandles.length > 1 ? cachedCandles[cachedCandles.length - 2].close : null;
      const computedDayChange = latestClose && prevClose ? Number((((latestClose - prevClose) / prevClose) * 100).toFixed(2)) : 0;

      const ltp = evalItem?.execution.ltp ??
                  latestClose ??
                  0;
      const dayChangePct = evalItem?.netChangePct ??
                           computedDayChange ??
                           0;
      const isEtf = isEtfInstrument(upper, searchInst?.sector);

      list.push({
        symbol: upper,
        name: evalItem?.companyName || searchInst?.name || upper,
        sector: evalItem?.sectorName || searchInst?.sector || 'Equities',
        ltp,
        dayChangePct,
        isHolding: false,
        isWatchlist: true,
        isEtf,
      });
    }

    return list;
  }, [holdings, localWatchlist, evaluationsCache]);

  // 7. Caching & Universal Evaluation for All Universe Items
  // Sync active stock candles to cache
  useEffect(() => {
    if (candles.length >= 35) {
      universeCandlesCache.current.set(currentSymbol.toUpperCase().trim(), candles);
      setCandlesUpdateTrigger((prev) => prev + 1);
    }
  }, [candles, currentSymbol]);

  // Background hydration: Load cached or missing candles for universe items
  useEffect(() => {
    let isMounted = true;
    for (const item of universeList) {
      const sym = item.symbol.toUpperCase().trim();
      if (!universeCandlesCache.current.has(sym)) {
        if (evaluationsCache?.has(sym) && evaluationsCache.get(sym)!.candles && evaluationsCache.get(sym)!.candles!.length >= 30) {
          universeCandlesCache.current.set(sym, SwingEngine.parseChronologicalCandles(evaluationsCache.get(sym)!.candles!));
          universeCandleSourcesRef.current.set(sym, 'LIVE');
        }
      }
    }
    setCandlesUpdateTrigger((prev) => prev + 1);

    if (upstoxClient && upstoxClient.hasToken()) {
      const missingSymbols = universeList
        .map((i) => i.symbol.toUpperCase().trim())
        .filter((sym) => !evaluationsCache?.has(sym));

      if (missingSymbols.length > 0) {
        const loadMissing = async () => {
          for (const sym of missingSymbols.slice(0, 15)) {
            if (!isMounted) break;
            try {
              const inst = SearchService.getInstrumentBySymbol(sym, 'NSE');
              const upstoxKey = inst?.instrumentKey || (inst?.isin ? `NSE_EQ|${inst.isin}` : null);
              if (upstoxKey) {
                const raw = await upstoxClient.fetchHistoricalCandles(upstoxKey);
                if (raw && raw.length >= 30 && isMounted) {
                  universeCandlesCache.current.set(sym, SwingEngine.parseChronologicalCandles(raw));
                  universeCandleSourcesRef.current.set(sym, 'LIVE');
                  setCandlesUpdateTrigger((prev) => prev + 1);
                }
              }
            } catch {}
          }
        };
        loadMissing();
      }
    }

    return () => {
      isMounted = false;
    };
  }, [universeList, upstoxClient, evaluationsCache]);

  // Evaluate 4 Horizons for Active Stock
  const activeStockAnalysis = useMemo<HorizonEvaluation[]>(() => {
    const upper = currentSymbol.toUpperCase().trim();
    const holdingSector = holdings.find((h) => h.symbol.toUpperCase().trim() === upper)?.sector;
    const instSector = SearchService.getInstrumentBySymbol(upper, 'NSE')?.sector;
    const isEtf = isEtfInstrument(upper, holdingSector || instSector);
    return evaluateStockHorizons(candles, benchmarkCandles, upper, isEtf, macroRegime);
  }, [candles, currentSymbol, benchmarkCandles, macroRegime, holdings]);

  // Compute P2 Regime 2.0 Series (Nifty 50 Trend + India VIX + Causal Market Breadth)
  const regime2Series = useMemo(() => {
    if (benchmarkCandles.length < 50) return new Map<string, Regime2DaySnapshot>();
    const universeCandles = Array.from(universeCandlesCache.current.entries()).map(([symbol, c]) => ({
      symbol,
      candles: c,
    }));
    return buildRegime2Series({
      niftyCandles: benchmarkCandles,
      vixCandles,
      universeCandles,
    });
  }, [benchmarkCandles, vixCandles, candlesUpdateTrigger]);

  const latestRegime2 = useMemo<Regime2DaySnapshot | null>(() => {
    if (benchmarkCandles.length === 0 || regime2Series.size === 0) return null;
    const lastDate = benchmarkCandles[benchmarkCandles.length - 1].date;
    return regime2Series.get(lastDate) ?? null;
  }, [benchmarkCandles, regime2Series]);

  // Evaluate 4 Horizons for ALL Stocks in Universe Triage Rail
  const universeHorizonsMap = useMemo(() => {
    const map = new Map<string, StockHorizonSummary>();

    for (const item of universeList) {
      const sym = item.symbol.toUpperCase().trim();

      // If active selected stock, reuse activeStockAnalysis directly
      if (sym === currentSymbol.toUpperCase().trim() && activeStockAnalysis.length === 4) {
        const h1 = activeStockAnalysis[0];
        const h2 = activeStockAnalysis[1];
        const h3 = activeStockAnalysis[2];
        const h4 = activeStockAnalysis[3];

        let activeSetup: StockHorizonSummary['activeSetup'] = null;
        const ready = activeStockAnalysis.filter((a) => a.status === 'READY');
        const watch = activeStockAnalysis.filter((a) => a.status === 'WATCH');

        if (ready.length > 0) {
          const best = [...ready].sort((a, b) => b.score - a.score)[0];
          activeSetup = {
            horizon: best.horizon,
            status: 'READY',
            badgeText: `${best.horizon === 'H1' ? '3D' : best.horizon === 'H2' ? '4W' : best.horizon === 'H3' ? '12W' : '26W'} READY`,
            score: best.score,
          };
        } else if (watch.length > 0) {
          const best = [...watch].sort((a, b) => b.score - a.score)[0];
          activeSetup = {
            horizon: best.horizon,
            status: 'WATCH',
            badgeText: `${best.horizon === 'H1' ? '3D' : best.horizon === 'H2' ? '4W' : best.horizon === 'H3' ? '12W' : '26W'} WATCH`,
            score: best.score,
          };
        }

        map.set(sym, {
          H1: h1.status,
          H2: h2.status,
          H3: h3.status,
          H4: h4.status,
          h1Detail: `H1 (3D–3W): ${h1.status} (${h1.score}/100) — ${h1.name}`,
          h2Detail: `H2 (4W–12W): ${h2.status} (${h2.score}/100) — ${h2.name}`,
          h3Detail: `H3 (12W–26W): ${h3.status} (${h3.score}/100) — ${h3.name}`,
          h4Detail: `H4 (26W–52W): ${h4.status} (${h4.score}/100) — ${h4.name}`,
          activeSetup,
        });
        continue;
      }

      // Lookup live cached candles for other universe items
      let stockCandles: Candle[] | null = null;
      if (universeCandlesCache.current.has(sym)) {
        stockCandles = universeCandlesCache.current.get(sym)!;
      } else if (evaluationsCache?.has(sym) && evaluationsCache.get(sym)!.candles && evaluationsCache.get(sym)!.candles!.length >= 30) {
        stockCandles = SwingEngine.parseChronologicalCandles(evaluationsCache.get(sym)!.candles!);
        universeCandlesCache.current.set(sym, stockCandles);
      }

      if (stockCandles && stockCandles.length >= 35) {
        const evals = evaluateStockHorizons(stockCandles, benchmarkCandles, sym, item.isEtf, macroRegime);
        const h1 = evals[0];
        const h2 = evals[1];
        const h3 = evals[2];
        const h4 = evals[3];

        let activeSetup: StockHorizonSummary['activeSetup'] = null;
        const ready = evals.filter((a) => a.status === 'READY');
        const watch = evals.filter((a) => a.status === 'WATCH');

        if (ready.length > 0) {
          const best = [...ready].sort((a, b) => b.score - a.score)[0];
          activeSetup = {
            horizon: best.horizon,
            status: 'READY',
            badgeText: `${best.horizon === 'H1' ? '3D' : best.horizon === 'H2' ? '4W' : best.horizon === 'H3' ? '12W' : '26W'} READY`,
            score: best.score,
          };
        } else if (watch.length > 0) {
          const best = [...watch].sort((a, b) => b.score - a.score)[0];
          activeSetup = {
            horizon: best.horizon,
            status: 'WATCH',
            badgeText: `${best.horizon === 'H1' ? '3D' : best.horizon === 'H2' ? '4W' : best.horizon === 'H3' ? '12W' : '26W'} WATCH`,
            score: best.score,
          };
        }

        map.set(sym, {
          H1: h1.status,
          H2: h2.status,
          H3: h3.status,
          H4: h4.status,
          h1Detail: `H1 (3D–3W): ${h1.status} (${h1.score}/100) — ${h1.name}`,
          h2Detail: `H2 (4W–12W): ${h2.status} (${h2.score}/100) — ${h2.name}`,
          h3Detail: `H3 (12W–26W): ${h3.status} (${h3.score}/100) — ${h3.name}`,
          h4Detail: `H4 (26W–52W): ${h4.status} (${h4.score}/100) — ${h4.name}`,
          activeSetup,
        });
      } else {
        map.set(sym, {
          H1: 'NO_FIT',
          H2: 'NO_FIT',
          H3: 'NO_FIT',
          H4: 'NO_FIT',
          h1Detail: 'H1 (3D–3W): Awaiting historical candles',
          h2Detail: 'H2 (4W–12W): Awaiting historical candles',
          h3Detail: 'H3 (12W–26W): Awaiting historical candles',
          h4Detail: 'H4 (26W–52W): Awaiting historical candles',
          activeSetup: null,
        });
      }
    }

    return map;
  }, [universeList, currentSymbol, activeStockAnalysis, benchmarkCandles, macroRegime, evaluationsCache, candlesUpdateTrigger]);

  // Count of stocks in universe with an active READY or WATCH setup
  const setupsCount = useMemo(() => {
    let count = 0;
    universeHorizonsMap.forEach((summary) => {
      if (summary.activeSetup !== null) count++;
    });
    return count;
  }, [universeHorizonsMap]);

  // Auto-select highest scoring active horizon when switching stocks
  const prevSymbolRef = useRef(currentSymbol);
  useEffect(() => {
    if (prevSymbolRef.current !== currentSymbol && activeStockAnalysis.length > 0) {
      prevSymbolRef.current = currentSymbol;
      const readyItems = activeStockAnalysis.filter((h) => h.status === 'READY').sort((a, b) => b.score - a.score);
      if (readyItems.length > 0) {
        setActiveHorizon(readyItems[0].horizon);
        return;
      }
      const watchItems = activeStockAnalysis.filter((h) => h.status === 'WATCH').sort((a, b) => b.score - a.score);
      if (watchItems.length > 0) {
        setActiveHorizon(watchItems[0].horizon);
        return;
      }
      // Otherwise keep highest score
      const highest = [...activeStockAnalysis].sort((a, b) => b.score - a.score)[0];
      if (highest) setActiveHorizon(highest.horizon);
    }
  }, [currentSymbol, activeStockAnalysis]);

  const currentHorizonEval = useMemo(() => {
    return activeStockAnalysis.find((h) => h.horizon === activeHorizon) || activeStockAnalysis[0];
  }, [activeStockAnalysis, activeHorizon]);

  // Position Sizing Calculations (Institutional 1% / 0.5% Rule with Capital Cap & High Gap Risk)
  const levels = currentHorizonEval?.activeLevels;
  const positionSizeCalc = useMemo(() => {
    const entry = levels?.entryPrice || 0;
    const stop = levels?.stopPrice || 0;
    const lastDaily = candles.length > 0 ? candles[candles.length - 1] : null;
    const dailyAtrPct =
      lastDaily && lastDaily.close > 0 && currentHorizonEval?.atr
        ? currentHorizonEval.atr / lastDaily.close
        : undefined;
    return SwingEngine.calculatePositionSize(
      capital,
      entry,
      stop,
      macroRegime,
      riskPctOverride,
      dailyAtrPct
    );
  }, [capital, levels, macroRegime, riskPctOverride, candles, currentHorizonEval]);

  const rupeeRiskAllocated = positionSizeCalc.rupeeRiskAllocated;
  const effectiveRiskPct = positionSizeCalc.effectiveRiskPct;
  const configuredRiskPct = riskPctOverride ?? (macroRegime === 'BULLISH' ? 1.0 : 0.5);
  const suggestedQty = positionSizeCalc.suggestedQty;
  const totalExposure = positionSizeCalc.totalExposure;
  const exposurePct = positionSizeCalc.exposurePct;
  const isHighGapRisk = positionSizeCalc.isHighGapRisk;
  const isCapitalCapped = positionSizeCalc.capitalCapped;

  // Check if user currently holds this stock in their portfolio
  const existingHolding = useMemo(() => {
    const upper = currentSymbol.toUpperCase().trim();
    return holdings.find((h) => h.symbol.toUpperCase().trim() === upper);
  }, [holdings, currentSymbol]);

  // Filtered universe for left rail
  const filteredRailItems = useMemo(() => {
    let list = universeList;

    if (railFilter === 'HOLDINGS') {
      list = list.filter((i) => i.isHolding);
    } else if (railFilter === 'WATCHLIST') {
      list = list.filter((i) => i.isWatchlist);
    } else if (railFilter === 'FITS_ONLY') {
      list = list.filter((i) => {
        const summary = universeHorizonsMap.get(i.symbol.toUpperCase().trim());
        return summary?.activeSetup !== null;
      });
    }

    if (searchQuery.trim().length > 0) {
      const q = searchQuery.toUpperCase().trim();
      list = list.filter((i) => i.symbol.includes(q) || i.name.toUpperCase().includes(q));
    }

    return list;
  }, [universeList, railFilter, searchQuery, universeHorizonsMap]);

  const hydratedCount = universeList.filter((i) =>
    universeCandlesCache.current.has(i.symbol.toUpperCase().trim())
  ).length;

  return (
    <div className="flex flex-col md:h-[calc(100vh-4rem)] bg-terminal-bg text-slate-100 font-sans md:overflow-hidden">
      {/* =========================================================================
          TOP BANNER: MACRO REGIME & PORTFOLIO CAPITAL CONTROLS
          ========================================================================= */}
      <SwingCommandBar
        currentSymbol={currentSymbol}
        macroRegime={macroRegime}
        regime2={latestRegime2}
        benchmarkSource={benchmarkSource}
        capital={capital}
        effectiveRiskPct={configuredRiskPct}
        onCapitalChange={handleCapitalChange}
        onRiskChange={handleRiskChange}
        onNavigateToDeepDive={onNavigateToDeepDive}
      />

      {/* =========================================================================
          MAIN WORKSPACE: MASTER-DETAIL SPLIT VIEW
          ========================================================================= */}
      <div className="flex flex-col md:flex-row flex-1 md:overflow-hidden">
        <SwingUniverseRail
          currentSymbol={currentSymbol}
          onSelectSymbol={onSelectSymbol}
          holdingsCount={holdings.length}
          universeList={universeList}
          filteredRailItems={filteredRailItems}
          hydratedCount={hydratedCount}
          railFilter={railFilter}
          onRailFilterChange={setRailFilter}
          localWatchlist={localWatchlist}
          onToggleWatchlist={toggleWatchlist}
          universeHorizonsMap={universeHorizonsMap}
          setupsCount={setupsCount}
          onOpenSearch={onOpenSearch}
        />

        {/* =====================================================================
            RIGHT DETAIL ANALYSIS WORKSPACE
            ===================================================================== */}
        <div className="flex-1 flex flex-col overflow-y-auto bg-terminal-bg p-4 sm:p-6 space-y-5">
          {/* Stock Header & Factor Tabs */}
          <div className="flex flex-col gap-4 border-b border-terminal-border pb-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-2xl font-black text-white font-mono tracking-tight">
                    {currentSymbol.toUpperCase()}
                  </h1>

                  {/* Real-time Stock Price, Day Change & % right next to symbol */}
                  {(() => {
                    const lastActiveCandle = candles.length > 0 ? candles[candles.length - 1] : null;
                    const prevActiveCandle = candles.length > 1 ? candles[candles.length - 2] : null;
                    const activeStockLtp = lastActiveCandle ? lastActiveCandle.close : 0;
                    const activeStockChange = prevActiveCandle ? activeStockLtp - prevActiveCandle.close : 0;
                    const activeStockChangePct =
                      prevActiveCandle && prevActiveCandle.close > 0
                        ? (activeStockChange / prevActiveCandle.close) * 100
                        : 0;
                    const isActiveStockPositive = activeStockChange >= 0;
                    const absChange = Math.abs(activeStockChange);
                    const absChangePct = Math.abs(activeStockChangePct);

                    if (activeStockLtp <= 0) return null;

                    return (
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <span className="text-2xl font-black text-white tracking-tight">
                          ₹{activeStockLtp.toFixed(2)}
                        </span>
                        <div
                          className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-md ${
                            isActiveStockPositive
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                          }`}
                        >
                          {isActiveStockPositive ? (
                            <TrendingUp className="h-3.5 w-3.5" />
                          ) : (
                            <TrendingDown className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {isActiveStockPositive ? '+' : '-'}{absChangePct.toFixed(2)}% ({isActiveStockPositive ? '+' : '-'}₹{absChange.toFixed(2)})
                          </span>
                          <span className="text-[10px] text-slate-400 uppercase font-normal ml-0.5">Today</span>
                        </div>
                      </div>
                    );
                  })()}

                  {existingHolding && (
                    <span className="rounded-full bg-indigo-950/80 border border-indigo-700/60 px-2.5 py-1 text-xs font-mono text-indigo-300 font-bold">
                      Portfolio: {existingHolding.quantity} shares owned
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-400 font-mono mt-1">
                  {SearchService.getInstrumentBySymbol(currentSymbol.toUpperCase(), 'NSE')?.name ||
                    evaluationsCache?.get(currentSymbol.toUpperCase())?.companyName ||
                    `${currentSymbol.toUpperCase()} (Unlisted / Unknown)`} &bull;{' '}
                  {SearchService.getInstrumentBySymbol(currentSymbol.toUpperCase(), 'NSE')?.sector ||
                    evaluationsCache?.get(currentSymbol.toUpperCase())?.sectorName ||
                    'NSE Equities'}
                </p>
              </div>

              {/* Watchlist Toggle Pill aligned to right side */}
              <div className="shrink-0 ml-auto">
                {(() => {
                  const isInWatchlist = localWatchlist.includes(currentSymbol.toUpperCase());
                  return (
                    <button
                      type="button"
                      onClick={() => toggleWatchlist(currentSymbol)}
                      className={`group flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-mono font-bold transition-all cursor-pointer ${
                        isInWatchlist
                          ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300 hover:border-rose-500/50 hover:bg-rose-950/40 hover:text-rose-300'
                          : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-amber-500/60 hover:text-amber-300 hover:bg-slate-700'
                      }`}
                      title={
                        isInWatchlist
                          ? `Click to remove ${currentSymbol} from Watchlist`
                          : `Click to add ${currentSymbol} to Watchlist`
                      }
                    >
                      {isInWatchlist ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400 group-hover:hidden" />
                          <span className="group-hover:hidden text-emerald-300">Added</span>
                          <span className="hidden group-hover:inline text-rose-300">&times; Remove</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5 text-slate-400" />
                          <span>Add to Watchlist</span>
                        </>
                      )}
                    </button>
                  );
                })()}
              </div>
            </div>

            {/* Horizon Strategy Tabs (H4 & H3 primary; H1/H2 optional) */}
            <div className="space-y-1.5">
              <div className={`grid gap-1.5 bg-[#0D1322] p-1.5 rounded-xl border border-terminal-border ${
                showAllHorizons ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2'
              }`}>
                {activeStockAnalysis
                  .filter((hz) => showAllHorizons || hz.horizon === 'H4' || hz.horizon === 'H3')
                  .map((hz) => {
                  const isActive = hz.horizon === activeHorizon;
                  const regimeAllowed = !latestRegime2 || isHorizonAllowedByRegime2(latestRegime2, hz.horizon);
                  const isReady = regimeAllowed && hz.status === 'READY';
                  const isWatch = regimeAllowed && hz.status === 'WATCH';

                  const laymanName =
                    hz.horizon === 'H1'
                      ? 'Quick Snapback'
                      : hz.horizon === 'H2'
                      ? 'Trend Dip Buy'
                      : hz.horizon === 'H3'
                      ? 'Stage 2 Breakout'
                      : 'Market Leader';

                  const timeline =
                    hz.horizon === 'H1'
                      ? '3–10 Days'
                      : hz.horizon === 'H2'
                      ? '2–6 Weeks'
                      : hz.horizon === 'H3'
                      ? '1–3 Months'
                      : '3–6 Months';

                  const tooltip =
                    hz.horizon === 'H1'
                      ? 'Quick Snapback (3–10 Days): Buys a sharp 2–3 day dip in an established uptrend.'
                      : hz.horizon === 'H2'
                      ? 'Trend Dip Buy (2–6 Weeks): Buys an institutional pullback near the 50-day average.'
                      : hz.horizon === 'H3'
                      ? 'Stage 2 Breakout (1–3 Months): Catches multi-month expansion on volume breakout.'
                      : 'Market Leader (3–6 Months): Rides stocks outperforming Nifty 50 over 6 months.';

                  return (
                    <button
                      key={hz.horizon}
                      onClick={() => setActiveHorizon(hz.horizon)}
                      title={tooltip}
                      className={`flex flex-col items-start gap-0.5 px-3 py-2 rounded-lg font-mono text-xs font-bold transition-all cursor-pointer min-w-0 ${
                        isActive
                          ? 'bg-indigo-600 text-white shadow-md'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 w-full">
                        <span className="truncate">{laymanName}</span>
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            !regimeAllowed
                              ? 'bg-rose-400'
                              : isReady
                              ? 'bg-emerald-400'
                              : isWatch
                              ? 'bg-amber-400'
                              : 'bg-slate-600'
                          }`}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 w-full">
                        <span className="text-[10px] opacity-75 font-normal">
                          {timeline}
                        </span>
                        {!regimeAllowed && (
                          <span className="text-[9px] text-rose-300 font-mono">
                            Paused
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setShowAllHorizons((prev) => {
                      const next = !prev;
                      if (!next && (activeHorizon === 'H1' || activeHorizon === 'H2')) {
                        setActiveHorizon('H4');
                      }
                      return next;
                    });
                  }}
                  className="text-[10px] font-mono text-slate-400 hover:text-slate-200 underline cursor-pointer"
                >
                  {showAllHorizons ? 'Hide Short-Term (H1/H2)' : 'Show Short-Term (H1/H2)'}
                </button>
              </div>
            </div>
          </div>

          {/* Missing Market Data / Upstox Disconnected Alert */}
          {!isLoadingCandles && candles.length === 0 && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-5 font-mono text-xs space-y-3">
              <div className="flex items-center gap-3">
                <AlertTriangle className="h-6 w-6 text-rose-400 shrink-0" />
                <div>
                  <h3 className="font-bold text-white text-sm">
                    {!upstoxClient || !upstoxClient.hasToken()
                      ? `Live Upstox Connection Required for "${currentSymbol.toUpperCase()}"`
                      : `No Live Market Data Available for "${currentSymbol.toUpperCase()}"`}
                  </h3>
                  <p className="text-slate-400 text-[11px] mt-0.5">
                    {!upstoxClient || !upstoxClient.hasToken()
                      ? 'Simulated and offline fallback data is disabled. Click "Connect API" in the top bar to stream live NSE daily candles from Upstox.'
                      : 'This ticker returned zero live historical daily candles from Upstox.'}
                  </p>
                </div>
              </div>
              {localWatchlist.includes(currentSymbol.toUpperCase()) && (
                <button
                  type="button"
                  onClick={() => toggleWatchlist(currentSymbol)}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold transition-all cursor-pointer"
                >
                  Remove "{currentSymbol.toUpperCase()}" from Watchlist
                </button>
              )}
            </div>
          )}

          {/* Compact 1-Line Verdict Bar */}
          {(() => {
            const isPaused = Boolean(
              latestRegime2 && !isHorizonAllowedByRegime2(latestRegime2, currentHorizonEval.horizon)
            );
            const verdict = isPaused
              ? {
                  label: `⏸ Paused (${latestRegime2?.state === 'CHOP' ? 'Sideways Chop' : 'Defensive Market'})`,
                  cls: 'bg-rose-950/60 text-rose-300 border-rose-500/40',
                }
              : currentHorizonEval.status === 'READY'
              ? { label: '● Ready to Buy', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' }
              : currentHorizonEval.status === 'WATCH'
              ? { label: '▲ Watch — Wait for Level', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' }
              : { label: '○ Skip Today (Rules Not Met)', cls: 'bg-slate-800 text-slate-300 border-slate-700' };

            return (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-terminal-card border border-terminal-border rounded-xl px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded px-2.5 py-0.5 text-xs font-mono font-bold uppercase tracking-wider border ${verdict.cls}`}>
                    {verdict.label}
                  </span>
                  <span className="text-xs text-slate-300 font-sans">
                    {currentHorizonEval.name}
                  </span>
                </div>
                <span className="rounded bg-indigo-950/60 border border-indigo-700/40 px-2 py-0.5 text-xs font-mono text-indigo-300 font-bold">
                  Score: {currentHorizonEval.score}/100
                </span>
              </div>
            );
          })()}

          {/* Setup Content: Active Setup Card vs Blocker Checklist */}
          <SwingSetupPanel
            currentSymbol={currentSymbol}
            currentHorizonEval={currentHorizonEval}
            candles={candles}
            benchmarkCandles={benchmarkCandles}
            macroRegime={macroRegime}
            regime2Series={regime2Series}
            isPausedByClimate={Boolean(latestRegime2 && !isHorizonAllowedByRegime2(latestRegime2, currentHorizonEval.horizon))}
            capital={capital}
            riskPctOverride={riskPctOverride}
            effectiveRiskPct={effectiveRiskPct}
            rupeeRiskAllocated={rupeeRiskAllocated}
            suggestedQty={suggestedQty}
            totalExposure={totalExposure}
            exposurePct={exposurePct}
            isHighGapRisk={isHighGapRisk}
            selectedEntryMode={selectedEntryMode}
            onSelectEntryMode={setSelectedEntryMode}
            existingHolding={existingHolding}
          />

          <SwingChartAndReplay
            currentSymbol={currentSymbol}
            currentHorizonEval={currentHorizonEval}
            candles={candles}
            benchmarkCandles={benchmarkCandles}
            macroRegime={macroRegime}
            regime2Series={regime2Series}
            selectedEntryMode={selectedEntryMode}
            isLoadingCandles={isLoadingCandles}
            candleSource={candleSource}
          />
        </div>
      </div>
    </div>
  );
};
