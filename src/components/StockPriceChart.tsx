import React, { useState, useEffect, useMemo, useRef } from 'react';
import { UpstoxCandle, UpstoxQuote } from '../types/upstox';
import { upstoxClient } from '../api/upstoxClient';
import { SearchService } from '../api/searchService';
import { SwingEngine } from '../engine/swingEngine';
import {
  TrendingUp,
  TrendingDown,
  Activity,
  Layers,
} from 'lucide-react';

export type ChartTimeframe = '1M' | '3M' | '6M' | '1Y' | '3Y' | '5Y';
export type ChartDisplayType = 'area' | 'line';

export interface StockPriceChartProps {
  symbol: string;
  companyName?: string;
  candles?: UpstoxCandle[];
  quote?: UpstoxQuote;
  ltp?: number | null;
  prevClose?: number | null;
  dayHigh?: number | null;
  dayLow?: number | null;
  netChange?: number | null;
  netChangePct?: number | null;
  avgBuyPrice?: number | null;
  stopLossPrice?: number | null;
  targetPrice?: number | null;
  instrumentKey?: string;
}

interface ChartPoint {
  date: Date;
  dateStr: string;
  timeStr: string;
  price: number;
  open: number;
  high: number;
  low: number;
  volume: number;
}

interface HoverState {
  index: number;
  x: number;
  y: number;
  point: ChartPoint;
  price: number;
  change: number;
  changePct: number;
}

export const StockPriceChart: React.FC<StockPriceChartProps> = ({
  symbol,
  companyName,
  candles = [],
  quote,
  ltp,
  prevClose,
  dayHigh,
  dayLow,
  netChange,
  netChangePct,
  avgBuyPrice,
  stopLossPrice,
  targetPrice,
  instrumentKey,
}) => {
  // Institutional default: 6M timeframe
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('6M');
  const [chartType, setChartType] = useState<ChartDisplayType>('area');
  const [showVolume, setShowVolume] = useState<boolean>(true);
  const [showSMA50, setShowSMA50] = useState<boolean>(true);
  const [showSMA200, setShowSMA200] = useState<boolean>(true);
  const [showAvgCost, setShowAvgCost] = useState<boolean>(Boolean(avgBuyPrice && avgBuyPrice > 0));
  const [showStopLoss, setShowStopLoss] = useState<boolean>(Boolean(stopLossPrice && stopLossPrice > 0));
  const [showTarget, setShowTarget] = useState<boolean>(Boolean(targetPrice && targetPrice > 0));
  const [fetchedCandles, setFetchedCandles] = useState<UpstoxCandle[]>([]);
  const [hoverState, setHoverState] = useState<HoverState | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const upperSymbol = symbol.toUpperCase().trim();

  // Live historical candle hydration (props -> live API only, zero synthetic fallback)
  const effectiveCandles: UpstoxCandle[] = useMemo(() => {
    if (candles && candles.length >= 5) return candles;
    if (fetchedCandles && fetchedCandles.length >= 5) return fetchedCandles;
    return [];
  }, [candles, fetchedCandles]);

  // Lazy-load historical daily candles from Upstox API if missing across all tiers
  useEffect(() => {
    let isMounted = true;
    if (effectiveCandles.length < 5 && upstoxClient.hasToken()) {
      const key =
        instrumentKey ||
        SearchService.getInstrumentBySymbol(upperSymbol, 'NSE')?.instrumentKey;
      if (key && key.includes('|INE')) {
        upstoxClient.fetchHistoricalCandles(key).then((data: UpstoxCandle[]) => {
          if (isMounted && data && data.length > 0) {
            setFetchedCandles(data);
          }
        }).catch(() => {});
      }
    }
    return () => {
      isMounted = false;
    };
  }, [upperSymbol, instrumentKey, effectiveCandles.length]);

  // Fallback to quote values or latest candle close if live LTP is 0/unavailable
  const validLtp = ltp && ltp > 0 ? ltp : null;
  const validQuoteLtp = quote?.last_price && quote.last_price > 0 ? quote.last_price : null;
  const currentLtp = validLtp ?? validQuoteLtp ?? (effectiveCandles.length > 0 ? effectiveCandles[0][4] : 0);
  const validPrevClose = prevClose && prevClose > 0 ? prevClose : null;
  const validQuoteClose = quote?.close && quote.close > 0 ? quote.close : null;
  const resolvedPrevClose = validPrevClose ?? validQuoteClose ?? (effectiveCandles.length > 1 ? effectiveCandles[1][4] : currentLtp);

  // Chronological candles & Moving Averages (50-SMA & 200-SMA)
  const { points, baselinePrice, visibleSMA50, visibleSMA200 } = useMemo(() => {
    if (effectiveCandles.length === 0) {
      return { points: [], baselinePrice: currentLtp, visibleSMA50: [], visibleSMA200: [] };
    }

    // Upstox candles are sorted newest first [timestamp, open, high, low, close, volume, oi]
    const chronological = [...effectiveCandles].reverse();
    const allCloses = chronological.map((c) => c[4]);

    // Full-history SMA series calculation
    const fullSMA50 = SwingEngine.calculateSMASeries(allCloses, 50);
    const fullSMA200 = SwingEngine.calculateSMASeries(allCloses, 200);

    // Slice based on institutional timeframe trading days
    let barCount = 130; // default 6M (~130 trading days)
    if (timeframe === '1M') barCount = 22;
    else if (timeframe === '3M') barCount = 66;
    else if (timeframe === '6M') barCount = 130;
    else if (timeframe === '1Y') barCount = 260;
    else if (timeframe === '3Y') barCount = 780;
    else if (timeframe === '5Y') barCount = chronological.length;

    const sliceStart = Math.max(0, chronological.length - barCount);
    const visibleBars = chronological.slice(sliceStart);
    const slicedSMA50 = fullSMA50.slice(sliceStart);
    const slicedSMA200 = fullSMA200.slice(sliceStart);

    const pts: ChartPoint[] = visibleBars.map((c) => {
      const d = new Date(c[0]);
      return {
        date: d,
        dateStr: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: timeframe === '3Y' || timeframe === '5Y' ? '2-digit' : undefined }),
        timeStr: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }),
        price: c[4],
        open: c[1],
        high: c[2],
        low: c[3],
        volume: c[5] || 50000,
      };
    });

    const baseline = pts.length > 0 ? pts[0].price : currentLtp;
    return {
      points: pts,
      baselinePrice: baseline,
      visibleSMA50: slicedSMA50,
      visibleSMA200: slicedSMA200,
    };
  }, [effectiveCandles, timeframe, currentLtp]);

  // Viewport dimensions
  const svgWidth = 800;
  const svgHeight = 320;
  const padLeft = 50;
  const padRight = 12;
  const padTop = 20;
  const padBottom = 35;
  const plotWidth = svgWidth - padLeft - padRight;
  const volumeHeight = showVolume ? 36 : 0;
  const pricePlotHeight = svgHeight - padTop - padBottom - volumeHeight;

  // Auto-scale price Y-axis domain: never starting at 0!
  const { minPrice, maxPrice, priceRange, yTicks, maxVolume } = useMemo(() => {
    if (points.length === 0) {
      return { minPrice: 0, maxPrice: 100, priceRange: 100, yTicks: [], maxVolume: 1 };
    }

    const lows = points.map((p) => (p.low > 0 ? p.low : p.price));
    const highs = points.map((p) => (p.high > 0 ? p.high : p.price));
    let rawMin = Math.min(...lows);
    let rawMax = Math.max(...highs);

    if (showAvgCost && avgBuyPrice && avgBuyPrice > 0) {
      rawMin = Math.min(rawMin, avgBuyPrice);
      rawMax = Math.max(rawMax, avgBuyPrice);
    }
    if (showStopLoss && stopLossPrice && stopLossPrice > 0) {
      rawMin = Math.min(rawMin, stopLossPrice);
      rawMax = Math.max(rawMax, stopLossPrice);
    }
    if (showTarget && targetPrice && targetPrice > 0) {
      rawMin = Math.min(rawMin, targetPrice);
      rawMax = Math.max(rawMax, targetPrice);
    }

    // Auto-scale strictly with 3% breathing room (never zero-based)
    const paddedMin = Math.floor(rawMin * 0.97 * 20) / 20;
    const paddedMax = Math.ceil(rawMax * 1.03 * 20) / 20;
    const range = paddedMax - paddedMin || 1;

    const tickCount = 5;
    const ticks: number[] = [];
    for (let i = 0; i < tickCount; i++) {
      ticks.push(paddedMin + range * (i / (tickCount - 1)));
    }

    const volumes = points.map((p) => p.volume);
    const maxVol = Math.max(...volumes, 1);

    return {
      minPrice: paddedMin,
      maxPrice: paddedMax,
      priceRange: range,
      yTicks: ticks,
      maxVolume: maxVol,
    };
  }, [points, showAvgCost, avgBuyPrice, showStopLoss, stopLossPrice, showTarget, targetPrice]);

  // Coordinate mappers
  const getX = (index: number): number => {
    if (points.length <= 1) return padLeft + plotWidth / 2;
    return padLeft + (index / (points.length - 1)) * plotWidth;
  };

  const getY = (price: number): number => {
    if (priceRange === 0) return padTop + pricePlotHeight / 2;
    return padTop + (1 - (price - minPrice) / priceRange) * pricePlotHeight;
  };

  // SVG Paths for price curve & area
  const { linePath, areaPath, lastPointCoord } = useMemo(() => {
    if (points.length === 0) {
      return { linePath: '', areaPath: '', lastPointCoord: null };
    }

    const coords = points.map((p, idx) => ({
      x: getX(idx),
      y: getY(p.price),
    }));

    let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const curr = coords[i];
      const next = coords[i + 1];
      const cpX1 = curr.x + (next.x - curr.x) / 2;
      const cpY1 = curr.y;
      const cpX2 = curr.x + (next.x - curr.x) / 2;
      const cpY2 = next.y;
      d += ` C ${cpX1.toFixed(2)} ${cpY1.toFixed(2)}, ${cpX2.toFixed(2)} ${cpY2.toFixed(2)}, ${next.x.toFixed(2)} ${next.y.toFixed(2)}`;
    }

    const bottomY = padTop + pricePlotHeight;
    const firstX = coords[0].x;
    const lastX = coords[coords.length - 1].x;
    const areaD = `${d} L ${lastX.toFixed(2)} ${bottomY} L ${firstX.toFixed(2)} ${bottomY} Z`;

    return {
      linePath: d,
      areaPath: areaD,
      lastPointCoord: coords[coords.length - 1],
    };
  }, [points, minPrice, priceRange, pricePlotHeight]);

  // Moving Average SVG Paths (50-SMA & 200-SMA)
  const sma50Path = useMemo(() => {
    if (!showSMA50 || points.length === 0 || visibleSMA50.length === 0) return '';
    let path = '';
    points.forEach((_, idx) => {
      const val = visibleSMA50[idx];
      if (val !== null && val >= minPrice * 0.9 && val <= maxPrice * 1.1) {
        const x = getX(idx);
        const y = getY(val);
        path += path === '' ? `M ${x.toFixed(2)} ${y.toFixed(2)}` : ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
      }
    });
    return path;
  }, [showSMA50, points, visibleSMA50, minPrice, maxPrice]);

  const sma200Path = useMemo(() => {
    if (!showSMA200 || points.length === 0 || visibleSMA200.length === 0) return '';
    let path = '';
    points.forEach((_, idx) => {
      const val = visibleSMA200[idx];
      if (val !== null && val >= minPrice * 0.9 && val <= maxPrice * 1.1) {
        const x = getX(idx);
        const y = getY(val);
        path += path === '' ? `M ${x.toFixed(2)} ${y.toFixed(2)}` : ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
      }
    });
    return path;
  }, [showSMA200, points, visibleSMA200, minPrice, maxPrice]);

  // Active display metric calculations
  const displayedPrice = hoverState ? hoverState.price : currentLtp;
  const activeChange = hoverState
    ? hoverState.change
    : currentLtp - baselinePrice;
  const activeChangePct = hoverState
    ? hoverState.changePct
    : baselinePrice > 0 ? ((currentLtp - baselinePrice) / baselinePrice) * 100 : 0;

  const isGain = activeChange >= 0;
  const strokeColor = isGain ? '#10B981' : '#F43F5E';
  const fillColorId = isGain ? 'chartGainGradient' : 'chartLossGradient';

  // Pointer scrubbing handlers
  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignored
    }
    handlePointerMove(e);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignored
    }
    setHoverState(null);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (points.length < 2 || !svgRef.current) return;

    const rect = svgRef.current.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    const clientX = e.clientX - rect.left;
    const scaleX = svgWidth / rect.width;
    const svgX = clientX * scaleX;

    const clampedX = Math.max(padLeft, Math.min(padLeft + plotWidth, svgX));
    const normalizedRatio = (clampedX - padLeft) / plotWidth;
    const nearestIndex = Math.min(
      points.length - 1,
      Math.max(0, Math.round(normalizedRatio * (points.length - 1)))
    );

    const pt = points[nearestIndex];
    const pointX = getX(nearestIndex);
    const pointY = getY(pt.price);

    const change = pt.price - baselinePrice;
    const changePct = baselinePrice > 0 ? (change / baselinePrice) * 100 : 0;

    setHoverState({
      index: nearestIndex,
      x: pointX,
      y: pointY,
      point: pt,
      price: pt.price,
      change,
      changePct,
    });
  };

  const handlePointerLeave = () => {
    setHoverState(null);
  };

  // X-axis sampled labels
  const xLabels = useMemo(() => {
    if (points.length === 0) return [];
    const step = Math.floor(points.length / 4);
    const indices = [0, step, step * 2, step * 3, points.length - 1].filter(
      (val, i, arr) => arr.indexOf(val) === i && val < points.length
    );

    return indices.map((idx) => {
      const p = points[idx];
      return {
        label: p.dateStr,
        x: getX(idx),
      };
    });
  }, [points]);

  const yAvgCost = avgBuyPrice && avgBuyPrice > 0 ? getY(avgBuyPrice) : null;
  const yStopLoss = stopLossPrice && stopLossPrice > 0 ? getY(stopLossPrice) : null;
  const yTarget = targetPrice && targetPrice > 0 ? getY(targetPrice) : null;

  return (
    <div
      ref={containerRef}
      className="rounded-xl border border-terminal-border bg-terminal-card p-4 sm:p-5 shadow-xl space-y-3 font-sans select-none"
    >
      {/* 1. Unified Institutional Toolbar (Timeframe Pills + Scrubbing Readout + Indicator Toggles) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-terminal-border/70 pb-3">
        {/* Left: Timeframe Pills */}
        <div className="flex items-center gap-1 font-mono text-xs">
          {(['1M', '3M', '6M', '1Y', '3Y', '5Y'] as ChartTimeframe[]).map((tf) => {
            const isActive = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => {
                  setTimeframe(tf);
                  setHoverState(null);
                }}
                className={`rounded-lg px-2.5 py-1 font-bold transition-all cursor-pointer ${
                  isActive
                    ? 'bg-indigo-600/30 text-indigo-300 border border-indigo-500/50 shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/40'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        {/* Center: Dynamic Scrubbing Banner */}
        <div className="text-xs font-mono flex items-center gap-2">
          {hoverState ? (
            <div className="flex items-center gap-2 text-cyan-300 bg-cyan-950/40 border border-cyan-500/30 px-2.5 py-1 rounded">
              <span className="text-slate-400">{hoverState.point.dateStr}:</span>
              <span className="font-bold text-white">₹{hoverState.price.toFixed(2)}</span>
              <span className={hoverState.change >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                {hoverState.change >= 0 ? '+' : ''}{hoverState.changePct.toFixed(2)}%
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-slate-400">
              <span className="text-[11px] font-sans">Period ({timeframe}):</span>
              <span className="font-bold text-white font-mono">₹{currentLtp.toFixed(2)}</span>
              <span className={`font-bold font-mono ${isGain ? 'text-emerald-400' : 'text-rose-400'}`}>
                {isGain ? '+' : ''}{activeChangePct.toFixed(2)}% ({isGain ? '+' : ''}{activeChange.toFixed(2)})
              </span>
            </div>
          )}
        </div>

        {/* Right: Technical Indicator Overlays & Mode Controls */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          {/* Display Mode: Area / Line */}
          <div className="flex items-center rounded-lg border border-terminal-border bg-terminal-bg p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setChartType('area')}
              className={`rounded px-2 py-0.5 transition-all cursor-pointer ${
                chartType === 'area'
                  ? 'bg-indigo-600/30 text-indigo-300 font-bold border border-indigo-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Area
            </button>
            <button
              type="button"
              onClick={() => setChartType('line')}
              className={`rounded px-2 py-0.5 transition-all cursor-pointer ${
                chartType === 'line'
                  ? 'bg-indigo-600/30 text-indigo-300 font-bold border border-indigo-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Line
            </button>
          </div>

          {/* 50-SMA Overlay Toggle */}
          <button
            type="button"
            onClick={() => setShowSMA50((prev) => !prev)}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-all cursor-pointer ${
              showSMA50
                ? 'border-cyan-500/50 bg-cyan-950/40 text-cyan-300 font-bold'
                : 'border-terminal-border bg-terminal-bg text-slate-500 hover:text-slate-300'
            }`}
            title="Toggle 50-Day Simple Moving Average"
          >
            <span className="w-2 h-0.5 bg-cyan-400 inline-block"></span>
            <span>50-SMA</span>
          </button>

          {/* 200-SMA Overlay Toggle */}
          <button
            type="button"
            onClick={() => setShowSMA200((prev) => !prev)}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-all cursor-pointer ${
              showSMA200
                ? 'border-indigo-500/50 bg-indigo-950/40 text-indigo-300 font-bold'
                : 'border-terminal-border bg-terminal-bg text-slate-500 hover:text-slate-300'
            }`}
            title="Toggle 200-Day Simple Moving Average"
          >
            <span className="w-2 h-0.5 bg-indigo-400 inline-block"></span>
            <span>200-SMA</span>
          </button>

          {/* Volume Toggle */}
          <button
            type="button"
            onClick={() => setShowVolume((prev) => !prev)}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-all cursor-pointer ${
              showVolume
                ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-300'
                : 'border-terminal-border bg-terminal-bg text-slate-500 hover:text-slate-300'
            }`}
          >
            <Activity className="h-3 w-3" />
            <span>Vol</span>
          </button>

          {/* Avg Cost Toggle (if owned) */}
          {avgBuyPrice && avgBuyPrice > 0 && (
            <label className="flex items-center gap-1 cursor-pointer text-cyan-400 hover:text-cyan-300 text-[11px]">
              <input
                type="checkbox"
                checked={showAvgCost}
                onChange={(e) => setShowAvgCost(e.target.checked)}
                className="rounded border-terminal-border bg-terminal-bg text-cyan-500 focus:ring-0 cursor-pointer h-3 w-3"
              />
              <span>Cost</span>
            </label>
          )}

          {/* Stop Loss Toggle (if defined) */}
          {stopLossPrice && stopLossPrice > 0 && (
            <label className="flex items-center gap-1 cursor-pointer text-rose-400 hover:text-rose-300 text-[11px]">
              <input
                type="checkbox"
                checked={showStopLoss}
                onChange={(e) => setShowStopLoss(e.target.checked)}
                className="rounded border-terminal-border bg-terminal-bg text-rose-500 focus:ring-0 cursor-pointer h-3 w-3"
              />
              <span>Stop</span>
            </label>
          )}

          {/* Target (T1) Toggle (if defined) */}
          {targetPrice && targetPrice > 0 && (
            <label className="flex items-center gap-1 cursor-pointer text-emerald-400 hover:text-emerald-300 text-[11px]">
              <input
                type="checkbox"
                checked={showTarget}
                onChange={(e) => setShowTarget(e.target.checked)}
                className="rounded border-terminal-border bg-terminal-bg text-emerald-500 focus:ring-0 cursor-pointer h-3 w-3"
              />
              <span>T1</span>
            </label>
          )}
        </div>
      </div>

      {/* 2. Interactive SVG Price Chart Canvas */}
      {points.length === 0 ? (
        <div className="flex h-[240px] flex-col items-center justify-center rounded-lg border border-terminal-border/60 bg-terminal-bg/80 text-center px-4">
          <Activity className="h-6 w-6 text-slate-500 mb-2" />
          <p className="text-xs font-mono text-slate-300">Historical candles unavailable for {upperSymbol}</p>
          <p className="text-[11px] text-slate-500 mt-1">Connect Upstox or click Refresh to load live OHLCV history.</p>
        </div>
      ) : (
      <div className="relative w-full overflow-hidden rounded-lg bg-terminal-bg/80 border border-terminal-border/60 p-1">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="w-full h-[260px] sm:h-[320px] overflow-visible cursor-crosshair touch-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <defs>
            <linearGradient id="chartGainGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
              <stop offset="70%" stopColor="#10B981" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.00" />
            </linearGradient>

            <linearGradient id="chartLossGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F43F5E" stopOpacity="0.28" />
              <stop offset="70%" stopColor="#F43F5E" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#F43F5E" stopOpacity="0.00" />
            </linearGradient>

            <filter id="chartLineGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="0" stdDeviation="2" floodColor={strokeColor} floodOpacity="0.3" />
            </filter>
          </defs>

          {/* Y-Axis Horizontal Gridlines and Ticks */}
          {yTicks.map((val, idx) => {
            const y = getY(val);
            return (
              <g key={`ytick-${idx}`}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={svgWidth - padRight}
                  y2={y}
                  stroke="rgba(255, 255, 255, 0.05)"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#94a3b8"
                  fontSize="10"
                  fontFamily="ui-monospace, monospace"
                  className="select-none font-medium"
                >
                  ₹{val.toLocaleString('en-IN', {
                    minimumFractionDigits: val >= 1000 ? 0 : 2,
                    maximumFractionDigits: val >= 1000 ? 0 : 2,
                  })}
                </text>
              </g>
            );
          })}

          {/* Average Cost Line (if owned) */}
          {showAvgCost && avgBuyPrice && avgBuyPrice > 0 && yAvgCost && yAvgCost >= padTop && yAvgCost <= padTop + pricePlotHeight && (
            <g>
              <line
                x1={padLeft}
                y1={yAvgCost}
                x2={svgWidth - padRight}
                y2={yAvgCost}
                stroke="#06b6d4"
                strokeDasharray="5 3"
                strokeWidth="1.2"
                opacity="0.9"
              />
              <text
                x={padLeft + 10}
                y={yAvgCost - 5}
                fill="#22d3ee"
                fontSize="10"
                fontFamily="ui-monospace, monospace"
                fontWeight="bold"
              >
                Avg Cost ₹{avgBuyPrice.toFixed(2)}
              </text>
            </g>
          )}

          {/* Stop Loss Line */}
          {showStopLoss && stopLossPrice && stopLossPrice > 0 && yStopLoss && yStopLoss >= padTop && yStopLoss <= padTop + pricePlotHeight && (
            <g>
              <line
                x1={padLeft}
                y1={yStopLoss}
                x2={svgWidth - padRight}
                y2={yStopLoss}
                stroke="#f43f5e"
                strokeDasharray="4 4"
                strokeWidth="1.2"
                opacity="0.9"
              />
              <text
                x={padLeft + 10}
                y={yStopLoss - 5}
                fill="#fb7185"
                fontSize="10"
                fontFamily="ui-monospace, monospace"
                fontWeight="bold"
              >
                Stop Loss ₹{stopLossPrice.toFixed(2)}
              </text>
            </g>
          )}

          {/* Target (T1) Line */}
          {showTarget && targetPrice && targetPrice > 0 && yTarget !== null && yTarget >= padTop && yTarget <= padTop + pricePlotHeight && (
            <g>
              <line
                x1={padLeft}
                y1={yTarget}
                x2={svgWidth - padRight}
                y2={yTarget}
                stroke="#10b981"
                strokeDasharray="5 4"
                strokeWidth="1.2"
                opacity="0.9"
              />
              <text
                x={svgWidth - padRight - 10}
                y={yTarget - 5}
                textAnchor="end"
                fill="#34d399"
                fontSize="10"
                fontFamily="ui-monospace, monospace"
                fontWeight="bold"
              >
                T1 Target ₹{targetPrice.toFixed(2)}
              </text>
            </g>
          )}

          {/* Volume Bars */}
          {showVolume &&
            points.map((p, i) => {
              const x = getX(i);
              const barHeight = Math.max(2, (p.volume / maxVolume) * volumeHeight);
              const barY = padTop + pricePlotHeight + (volumeHeight - barHeight);
              const isUp = p.price >= p.open;
              const barWidth = Math.max(1.5, (plotWidth / points.length) * 0.7);

              return (
                <rect
                  key={`vol-${i}`}
                  x={x - barWidth / 2}
                  y={barY}
                  width={barWidth}
                  height={barHeight}
                  fill={isUp ? '#10b981' : '#f43f5e'}
                  opacity={hoverState?.index === i ? '0.75' : '0.22'}
                  rx="1"
                />
              );
            })}

          {/* Area Gradient Fill */}
          {chartType === 'area' && areaPath && (
            <path d={areaPath} fill={`url(#${fillColorId})`} />
          )}

          {/* 50-SMA Line (Cyan) */}
          {showSMA50 && sma50Path && (
            <path
              d={sma50Path}
              fill="none"
              stroke="#22D3EE"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.85"
            />
          )}

          {/* 200-SMA Line (Indigo) */}
          {showSMA200 && sma200Path && (
            <path
              d={sma200Path}
              fill="none"
              stroke="#818CF8"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.85"
            />
          )}

          {/* Main Price Curve */}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter="url(#chartLineGlow)"
            />
          )}

          {/* Right Endpoint Dot */}
          {!hoverState && lastPointCoord && (
            <g>
              <circle
                cx={lastPointCoord.x}
                cy={lastPointCoord.y}
                r="4"
                fill={strokeColor}
                stroke="#0b0f19"
                strokeWidth="1.5"
              />
              <circle
                cx={lastPointCoord.x}
                cy={lastPointCoord.y}
                r="6.5"
                fill={strokeColor}
                opacity="0.35"
                className="animate-ping"
              />
            </g>
          )}

          {/* Hover Crosshair & Point */}
          {hoverState && (
            <g>
              <line
                x1={hoverState.x}
                y1={padTop}
                x2={hoverState.x}
                y2={padTop + pricePlotHeight + volumeHeight}
                stroke="#94a3b8"
                strokeDasharray="3 3"
                strokeWidth="1.2"
                opacity="0.8"
              />
              <circle
                cx={hoverState.x}
                cy={hoverState.y}
                r="5"
                fill={strokeColor}
                stroke="#ffffff"
                strokeWidth="2"
              />
            </g>
          )}

          {/* X-Axis Date Labels */}
          {xLabels.map((item, i) => (
            <text
              key={`xlabel-${i}`}
              x={item.x}
              y={svgHeight - 10}
              textAnchor={i === 0 ? 'start' : i === xLabels.length - 1 ? 'end' : 'middle'}
              fill="#94a3b8"
              fontSize="10"
              fontFamily="sans-serif"
              className="select-none font-mono"
            >
              {item.label}
            </text>
          ))}
        </svg>
      </div>
      )}
    </div>
  );
};
