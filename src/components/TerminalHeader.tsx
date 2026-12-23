import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Search, Key, RefreshCw, PlusCircle, Upload, CheckCircle2, AlertTriangle, ArrowLeft, ArrowRight, X, BarChart2, Zap } from 'lucide-react';
import { StockInsightEvaluation } from '../types/engine';
import { UpstoxClient } from '../api/upstoxClient';
import { SearchService } from '../api/searchService';
import { SessionResolver } from '../engine/sessionResolver';

export type AppViewMode = 'PORTFOLIO_HUB' | 'DEEP_DIVE' | 'SWING_LAB';

export type UpstoxConnectionStatus = 'UNCONFIGURED' | 'CONFIGURED_UNVERIFIED' | 'CONNECTED' | 'ERROR';

interface TerminalHeaderProps {
  currentSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  evaluation: StockInsightEvaluation | null;
  hasToken: boolean;
  connectionStatus?: UpstoxConnectionStatus;
  onSaveToken: (token: string) => void;
  onRefresh: () => void;
  isLoading: boolean;
  activeView: AppViewMode;
  onChangeView: (view: AppViewMode) => void;
  holdingsCount: number;
  onOpenSearch: () => void;
  onOpenAddHolding: () => void;
  onOpenImport: () => void;
  onClearToken?: () => void;
  client?: UpstoxClient;
  onBackToPortfolio?: () => void;
  onNavigateToSwing?: (symbol: string) => void;
}

export const TerminalHeader: React.FC<TerminalHeaderProps> = ({
  currentSymbol,
  onSelectSymbol: _onSelectSymbol,
  evaluation,
  hasToken,
  connectionStatus = 'UNCONFIGURED',
  onSaveToken,
  onRefresh,
  isLoading,
  activeView,
  onChangeView,
  holdingsCount: _holdingsCount,
  onOpenSearch,
  onOpenAddHolding,
  onOpenImport,
  onClearToken,
  client,
  onBackToPortfolio,
  onNavigateToSwing,
  }) => {
  const [showTokenModal, setShowTokenModal] = useState(false);
  const [isScrolledPastHero, setIsScrolledPastHero] = useState(false);

  useEffect(() => {
    if (activeView !== 'DEEP_DIVE') {
      setIsScrolledPastHero(false);
      return;
    }
    const onScroll = () => {
      setIsScrolledPastHero(window.scrollY > 120);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [activeView]);
  const [inputToken, setInputToken] = useState('');
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success?: boolean;
    user?: string;
    quoteOk?: boolean;
    error?: string;
  } | null>(null);

  const modalRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);

  // Focus management, focus trap, and background scroll locking
  useEffect(() => {
    if (!showTokenModal) return;

    previousActiveElement.current = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Focus textarea on modal open
    const timer = setTimeout(() => {
      textareaRef.current?.focus();
    }, 50);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowTokenModal(false);
        setTestResult(null);
        return;
      }

      if (e.key === 'Tab' && modalRef.current) {
        const focusableElements = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusableElements.length === 0) return;

        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];

        if (e.shiftKey && document.activeElement === firstElement) {
          e.preventDefault();
          lastElement.focus();
        } else if (!e.shiftKey && document.activeElement === lastElement) {
          e.preventDefault();
          firstElement.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      clearTimeout(timer);
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      previousActiveElement.current?.focus();
    };
  }, [showTokenModal]);

  const handleTestConnection = async () => {
    const clean = inputToken.trim();
    if (!clean) {
      setTestResult({ success: false, error: 'Please enter a token to test.' });
      return;
    }

    if (!clean.includes('.') || clean.length < 30) {
      setTestResult({
        success: false,
        error:
          'Invalid Token Format: You appear to have pasted an API Key or Secret instead of an OAuth JWT Access Token (JWT tokens start with "eyJ..." and contain dots). Please generate a daily access token via OAuth.',
      });
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    const testClient = client || new UpstoxClient(clean);
    const result = await testClient.testConnection(clean);
    setIsTesting(false);
    setTestResult(result);
  };

  const handleTokenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = inputToken.trim();
    if (!clean) return;

    onSaveToken(clean);
    setShowTokenModal(false);
    setTestResult(null);
  };

  const handleReturnToPortfolio = () => {
    if (onBackToPortfolio) {
      onBackToPortfolio();
    } else {
      onChangeView('PORTFOLIO_HUB');
    }
  };

  return (
    <header className="sticky top-0 z-40 bg-terminal-bg/95 backdrop-blur-md border-b border-terminal-border px-4 sm:px-6 shadow-md transition-all">
      <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 sm:gap-3 min-h-16 py-2 lg:py-0">
        {/* Left: Brand + Market Status & Workspace Nav */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/20 to-indigo-600/10 border border-indigo-500/30 text-indigo-400 font-black text-base shadow-inner font-mono">
              WR
            </div>
            <div className="flex items-center gap-2">
              <span className="text-base font-extrabold tracking-tight text-white font-mono">
                WikiRA
              </span>
              {(() => {
                const session = SessionResolver.resolve();
                const isMarketOpen = session.marketSessionState === 'OPEN';
                return (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-mono font-bold border cursor-help ${
                      isMarketOpen
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                    title={
                      isMarketOpen
                        ? 'NSE Market is LIVE (Trading Hours: 9:15 AM – 3:30 PM IST). Live prices update in real time.'
                        : 'NSE Market is CLOSED (Trading Hours: 9:15 AM – 3:30 PM IST Mon–Fri). Displaying last closing prices.'
                    }
                  >
                    <span className="relative flex h-1.5 w-1.5">
                      {isMarketOpen && (
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      )}
                      <span
                        className={`relative inline-flex rounded-full h-1.5 w-1.5 ${
                          isMarketOpen ? 'bg-emerald-500' : 'bg-slate-500'
                        }`}
                      />
                    </span>
                    <span>{isMarketOpen ? 'NSE LIVE' : 'NSE CLOSED'}</span>
                  </span>
                );
              })()}
            </div>
          </div>

          {/* Subtle vertical divider between Brand and Mode Switcher */}
          <div className="h-5 w-px bg-slate-800 mx-3 hidden sm:block" />

          {/* Mode Navigation Segmented Control */}
          <div className="flex items-center rounded-xl border border-terminal-border bg-[#090d16] p-0.5 font-mono text-xs shadow-inner">
            <button
              onClick={() => onChangeView('PORTFOLIO_HUB')}
              className={`flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-lg transition-all cursor-pointer ${
                activeView === 'PORTFOLIO_HUB'
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/40 shadow-sm'
                  : 'text-slate-400 border border-transparent hover:text-white hover:bg-slate-800/40'
              }`}
              title="Portfolio Hub: Track your existing stock investments, portfolio health, asset weights, and risk checkups."
            >
              <BarChart2 className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden md:inline">Portfolio Hub</span>
              <span className="md:hidden">Portfolio</span>
            </button>
            <button
              onClick={() => onChangeView('SWING_LAB')}
              className={`flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-lg transition-all cursor-pointer ${
                activeView === 'SWING_LAB'
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/40 shadow-sm'
                  : 'text-slate-400 border border-transparent hover:text-amber-300 hover:bg-slate-800/40'
              }`}
              title="Swing Trade Lab: Find actionable swing buy setups with exact entry levels, safety stops, and profit plans."
            >
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              <span className="hidden md:inline">Swing Lab</span>
              <span className="md:hidden">Swing</span>
            </button>
          </div>
        </div>

        {/* Center: Wide Omnibar Search Trigger */}
        <div className="flex-1 max-w-md mx-1 lg:mx-3 min-w-[120px]">
          <button
            onClick={onOpenSearch}
            className="w-full flex items-center justify-between h-9 rounded-xl border border-terminal-border bg-terminal-card px-3 text-xs text-slate-300 hover:border-indigo-500/60 hover:bg-[#151d2f] transition-all shadow-inner group cursor-pointer"
            title="Search ~2,400 NSE stocks and ETFs to view Deep-Dive fundamental health or Swing Trade setups (⌘K)"
          >
            <div className="flex items-center gap-2 text-slate-400 group-hover:text-slate-200 truncate">
              <Search className="h-4 w-4 text-slate-400 group-hover:text-indigo-400 shrink-0 transition-colors" />
              <span className="font-sans text-xs truncate">Search NSE stocks &amp; ETFs...</span>
            </div>
            <div className="flex items-center gap-1 shrink-0 ml-2">
              <kbd className="rounded bg-slate-800/80 border border-slate-700/80 px-1.5 py-0.5 text-[10px] text-slate-400 font-mono font-semibold">
                ⌘K
              </kbd>
            </div>
          </button>
        </div>

        {/* Right: Context-Aware Utility Rail */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          {/* Import Button: Hidden in Swing mode */}
          {activeView === 'PORTFOLIO_HUB' && (
            <button
              onClick={onOpenImport}
              className="flex items-center gap-1.5 h-9 rounded-lg border border-terminal-border bg-terminal-card px-3 text-xs font-semibold text-slate-300 hover:border-indigo-500 hover:text-white transition-all shadow-sm cursor-pointer"
              title="Import your stock holdings from Zerodha, Groww, Upstox, Excel or CSV"
            >
              <Upload className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden lg:inline">Import</span>
            </button>
          )}

          {/* Add Holding Action */}
          {(activeView === 'PORTFOLIO_HUB' || activeView === 'SWING_LAB') && (
            <button
              onClick={onOpenAddHolding}
              className="flex items-center gap-1.5 h-9 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 transition-all cursor-pointer font-mono"
              title="Manually record a new stock purchase into your portfolio"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">
                {activeView === 'SWING_LAB' ? '+ Holding' : '+ Add Holding'}
              </span>
              <span className="lg:hidden">+</span>
            </button>
          )}

          {/* Refresh Action: Icon button (w-9 h-9) */}
          <button
            onClick={onRefresh}
            disabled={isLoading}
            className="flex items-center justify-center w-9 h-9 rounded-lg border border-terminal-border bg-terminal-card text-slate-400 hover:text-white hover:bg-[#182234] hover:border-indigo-500/40 transition-all disabled:opacity-50 cursor-pointer shrink-0"
            title="Refresh live market quotes and candlestick charts"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin text-cyan-400' : ''}`} />
          </button>

          {/* Compact Upstox Connection Status Pill (px-2.5 h-9) */}
          <button
            onClick={() => setShowTokenModal(true)}
            className={`flex items-center gap-1.5 h-9 px-2.5 rounded-lg border text-xs font-mono font-semibold transition-all cursor-pointer shrink-0 ${
              connectionStatus === 'CONNECTED'
                ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-900/30 hover:border-emerald-500/50'
                : connectionStatus === 'CONFIGURED_UNVERIFIED' || hasToken
                ? 'border-cyan-500/30 bg-cyan-950/30 text-cyan-300 hover:bg-cyan-900/30'
                : connectionStatus === 'ERROR'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
            }`}
            title={
              !hasToken
                ? 'Configure Token: Click to enter your Upstox API token for real-time live prices'
                : connectionStatus === 'CONNECTED'
                ? 'Connected (Token Verified): Live Market Feed Active'
                : connectionStatus === 'ERROR'
                ? 'API Token Expired or Invalid (Click to refresh or disconnect)'
                : 'Verifying Upstox token...'
            }
          >
            <Key className="h-3.5 w-3.5 text-slate-400" />
            <span
              className={`h-2 w-2 rounded-full ${
                connectionStatus === 'CONNECTED'
                  ? 'bg-emerald-400 shadow-sm shadow-emerald-400/50'
                  : connectionStatus === 'CONFIGURED_UNVERIFIED' || hasToken
                  ? 'bg-cyan-400 animate-pulse'
                  : connectionStatus === 'ERROR'
                  ? 'bg-rose-400'
                  : 'bg-amber-400'
              }`}
            />
            <span className="hidden sm:inline">
              {connectionStatus === 'CONNECTED'
                ? 'API Live'
                : connectionStatus === 'CONFIGURED_UNVERIFIED' || hasToken
                ? 'Verifying...'
                : connectionStatus === 'ERROR'
                ? 'Token Error'
                : 'Connect API'}
            </span>
          </button>
        </div>
      </div>

      {/* Unified Deep Dive Sticky Stock Context Bar */}
      {activeView === 'DEEP_DIVE' && (
        <div className="pb-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-terminal-border/60 pt-2 text-xs font-mono">
          {/* Stock Identification & Return Trigger */}
          <div className="flex items-center gap-2.5">
            <button
              onClick={handleReturnToPortfolio}
              className="flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 px-2.5 py-1 text-xs font-semibold text-indigo-300 hover:text-white transition-all shadow-sm font-sans"
              title="Return to Portfolio Hub (Keyboard: Esc)"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-indigo-400" />
              <span>Portfolio</span>
            </button>

            {isScrolledPastHero && (
              <>
                <span className="font-bold text-white text-sm bg-slate-800/80 px-2 py-0.5 rounded border border-slate-700">
                  {evaluation?.tradingSymbol || currentSymbol}
                </span>
                <span className="font-sans font-medium text-slate-300 text-xs hidden sm:inline max-w-[200px] md:max-w-[320px] truncate">
                  {evaluation?.companyName || SearchService.getInstrumentBySymbol(currentSymbol)?.name || currentSymbol}
                </span>
                {evaluation?.sector === 'ETF' && (
                  <span className="rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 px-1.5 py-0.2 text-[9px] font-bold">
                    ETF
                  </span>
                )}
              </>
            )}
          </div>

          {/* Real-time Pricing, Day Change, Data Source, Compact Active Horizon */}
          {evaluation && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 tabular-nums">
              {/* Live LTP & Net Change */}
              <div className="flex items-baseline gap-2">
                <span className="text-slate-500 text-[11px] font-sans">LTP:</span>
                {evaluation.execution.ltp !== null && evaluation.execution.ltp > 0 ? (
                <span className="text-sm font-bold text-white">
                  ₹{evaluation.execution.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              ) : (
                <span className="text-xs font-bold text-amber-400 font-mono uppercase">
                  UNAVAILABLE
                </span>
              )}
              {evaluation.execution.ltp !== null && evaluation.execution.ltp > 0 && evaluation.netChange !== undefined && (
                <span
                  className={`text-[11px] font-semibold ${
                    evaluation.netChange > 0
                      ? 'text-emerald-400'
                      : evaluation.netChange < 0
                      ? 'text-rose-400'
                      : 'text-slate-400'
                  }`}
                >
                  ({evaluation.netChange >= 0 ? '+' : ''}₹{evaluation.netChange.toFixed(2)}{evaluation.netChangePct !== undefined ? ` / ${evaluation.netChangePct >= 0 ? '+' : ''}${evaluation.netChangePct.toFixed(2)}%` : ''})
                </span>
              )}
            </div>

            {/* Data Source & Market Session Badge */}
            <div className="flex items-center gap-1.5">
              {(() => {
                const session = SessionResolver.resolve();
                const isMarketOpen = session.marketSessionState === 'OPEN';
                if (evaluation.dataSource === 'UPSTOX_LIVE') {
                  return (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[9px] font-bold border ${
                        isMarketOpen
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
                      }`}
                      title={`Market State: ${session.marketSessionState} (Session: ${session.tradingSessionId})`}
                    >
                      {isMarketOpen ? '● LIVE FEED' : `LAST CLOSE FEED (${session.tradingSessionId})`}
                    </span>
                  );
                }
                if (evaluation.dataSource === 'UPSTOX_DATA_ERROR') {
                  return (
                    <span
                      className="rounded px-1.5 py-0.5 text-[9px] font-bold border bg-rose-500/20 text-rose-300 border-rose-500/40"
                      title="Data Error: Upstox API returned an error"
                    >
                      ⚠ UPSTOX_DATA_ERROR
                    </span>
                  );
                }
                return (
                  <span
                    className="rounded px-1.5 py-0.5 text-[9px] font-bold border bg-amber-500/20 text-amber-300 border-amber-500/40"
                    title={`Data Source: ${evaluation.dataSource}`}
                  >
                    ○ UNAVAILABLE
                  </span>
                );
              })()}
            </div>

            {onNavigateToSwing && (
              <button
                type="button"
                onClick={() => onNavigateToSwing((evaluation?.tradingSymbol || currentSymbol).toUpperCase().trim())}
                className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 text-[11px] font-mono font-semibold text-amber-300 hover:text-amber-200 transition-all shadow-sm cursor-pointer"
                title="Analyze this stock in Swing Trade Lab"
              >
                <Zap className="h-3 w-3 text-amber-400" />
                <span>Swing Lab</span>
                <ArrowRight className="h-3 w-3 text-amber-300" />
              </button>
            )}
          </div>
          )}
        </div>
      )}

      {/* Token Modal (Rendered in Portal to guarantee viewport-relative centering and prevent containing block trapping) */}
      {showTokenModal && typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowTokenModal(false);
                setTestResult(null);
              }
            }}
          >
            <div
              ref={modalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="upstox-token-modal-title"
              aria-describedby="upstox-token-modal-desc"
              className="relative w-full max-w-lg rounded-xl border border-terminal-border bg-terminal-card p-6 shadow-2xl font-sans max-h-[calc(100vh-2rem)] flex flex-col my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between mb-2 shrink-0">
                <h3 id="upstox-token-modal-title" className="text-base font-bold text-white flex items-center gap-2 font-mono">
                  <Key className="h-5 w-5 text-indigo-400" />
                  Upstox API Access Token
                </h3>
                <div className="flex items-center gap-2">
                  {hasToken && (
                    <span
                      className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold font-mono ${
                        connectionStatus === 'CONNECTED'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                          : connectionStatus === 'ERROR'
                          ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                          : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-300'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {connectionStatus === 'CONNECTED'
                        ? 'Connected'
                        : connectionStatus === 'ERROR'
                        ? 'Connection Error'
                        : 'Token Configured'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowTokenModal(false);
                      setTestResult(null);
                    }}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
                    aria-label="Close dialog"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="mb-4 space-y-2 shrink-0">
                <p id="upstox-token-modal-desc" className="text-xs text-slate-300 leading-relaxed font-sans">
                  Connect your Upstox account to stream live, real-time NSE market prices and intraday candlestick data.
                </p>
                <div className="rounded-lg bg-indigo-950/30 border border-indigo-500/20 p-2.5 text-[11px] text-slate-300 font-sans space-y-1">
                  <div className="font-semibold text-indigo-300">Quick 3-Step Setup:</div>
                  <ol className="list-decimal list-inside space-y-0.5 text-slate-400">
                    <li>Log in to the <a href="https://developer.upstox.com" target="_blank" rel="noreferrer" className="text-cyan-400 underline hover:text-cyan-300">Upstox Developer Portal</a>.</li>
                    <li>Generate your daily Access Token (JWT format starting with <code className="text-slate-300">eyJ...</code>).</li>
                    <li>Paste below and click <span className="text-indigo-300 font-semibold">Test Connection</span>. The token stays in memory for this page session and must be entered again after a reload.</li>
                  </ol>
                </div>
              </div>

              {/* Form & Scrollable Body */}
              <form onSubmit={handleTokenSubmit} className="space-y-4 flex flex-col flex-1 min-h-0 overflow-y-auto pr-1">
                <div className="shrink-0">
                  <label htmlFor="upstox-jwt-input" className="block text-xs font-semibold text-slate-300 mb-1 font-mono">
                    Access Token (JWT)
                  </label>
                  <textarea
                    id="upstox-jwt-input"
                    ref={textareaRef}
                    value={inputToken}
                    onChange={(e) => setInputToken(e.target.value)}
                    placeholder="Paste token starting with eyJ..."
                    className="w-full h-24 rounded-lg border border-terminal-border bg-terminal-bg p-3 text-xs font-mono text-slate-200 placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>

                {testResult && (
                  <div
                    className={`p-3 rounded-lg border text-xs font-mono flex items-start gap-2 shrink-0 ${
                      testResult.success
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                    }`}
                  >
                    {testResult.success ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="font-bold">
                        {testResult.success ? 'Token Validated Successfully!' : 'Token Test Failed'}
                      </div>
                      {testResult.user && (
                        <div className="text-[11px] text-slate-400 mt-0.5">User: {testResult.user}</div>
                      )}
                      {testResult.error && (
                        <div className="text-[11px] text-rose-300/90 mt-0.5">{testResult.error}</div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 shrink-0 mt-auto">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestConnection}
                      disabled={isTesting || !inputToken.trim()}
                      className="rounded-lg border border-terminal-border bg-[#151d2f] px-3.5 py-2 text-xs font-mono font-semibold text-slate-300 hover:bg-[#1e293b] hover:text-white transition-all disabled:opacity-50"
                    >
                      {isTesting ? 'Testing...' : 'Test Connection'}
                    </button>
                    {hasToken && onClearToken && (
                      <button
                        type="button"
                        onClick={() => {
                          onClearToken();
                          setInputToken('');
                          setTestResult(null);
                          setShowTokenModal(false);
                        }}
                        className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-mono font-semibold text-rose-300 hover:bg-rose-500/20 transition-all cursor-pointer"
                      >
                        Disconnect
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowTokenModal(false);
                        setTestResult(null);
                      }}
                      className="rounded-lg px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!inputToken.trim()}
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      Save &amp; Connect
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </header>
  );
};
