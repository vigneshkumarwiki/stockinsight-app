import React, { useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Play,
  ShieldAlert,
  TrendingUp,
  XCircle,
  Download,
} from 'lucide-react';
import {
  cancelPlannedTrade,
  computeUnrealizedMetrics,
  recordEntryFill,
  recordExitFill,
  summarizeTradeJournal,
  TrackedTrade,
  TradeLegReason,
  updateActiveStop,
} from '../../engine/tradeJournalEngine';

export interface TradeJournalPanelProps {
  trades: TrackedTrade[];
  onUpdateTrades: (next: TrackedTrade[]) => void;
  ltpBySymbol?: Map<string, number>;
  onSelectSymbol?: (symbol: string) => void;
}

export const TradeJournalPanel: React.FC<TradeJournalPanelProps> = ({
  trades,
  onUpdateTrades,
  ltpBySymbol,
  onSelectSymbol,
}) => {
  const [filter, setFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [actionTradeId, setActionTradeId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<'ENTRY' | 'EXIT' | 'STOP' | null>(null);
  const [priceInput, setPriceInput] = useState<string>('');
  const [qtyInput, setQtyInput] = useState<string>('');
  const [exitReason, setExitReason] = useState<Exclude<TradeLegReason, 'ENTRY'>>('T1_PARTIAL');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const summary = summarizeTradeJournal(trades);

  const filteredTrades = trades.filter((t) => {
    if (filter === 'OPEN') return t.status === 'PLANNED' || t.status === 'ACTIVE' || t.status === 'T1_BOOKED';
    if (filter === 'CLOSED') return t.status === 'CLOSED' || t.status === 'CANCELLED';
    return true;
  });

  const openModal = (trade: TrackedTrade, type: 'ENTRY' | 'EXIT' | 'STOP', defaultReason?: Exclude<TradeLegReason, 'ENTRY'>) => {
    setErrorMsg(null);
    setActionTradeId(trade.id);
    setActionType(type);
    if (type === 'ENTRY') {
      setPriceInput(String(trade.plannedEntryPrice));
      setQtyInput(String(trade.plannedQty));
    } else if (type === 'EXIT') {
      const r = defaultReason ?? (trade.status === 'ACTIVE' ? 'T1_PARTIAL' : 'TRAIL_EXIT');
      setExitReason(r);
      const defaultPrice = r === 'T1_PARTIAL' ? trade.t1TargetPrice : r === 'STOP_EXIT' ? trade.activeStopPrice : trade.t1TargetPrice;
      const defaultQty = r === 'T1_PARTIAL' ? Math.min(trade.lot1Qty, trade.remainingQty) : trade.remainingQty;
      setPriceInput(String(defaultPrice));
      setQtyInput(String(defaultQty));
    } else {
      setPriceInput(String(trade.activeStopPrice));
    }
  };

  const handleConfirmAction = () => {
    const target = trades.find((t) => t.id === actionTradeId);
    if (!target || !actionType) return;
    try {
      const price = Number(priceInput);
      const qty = Number(qtyInput);
      let updated: TrackedTrade;
      if (actionType === 'ENTRY') {
        updated = recordEntryFill(target, { price, qty });
      } else if (actionType === 'EXIT') {
        updated = recordExitFill(target, { price, qty, reason: exitReason });
      } else {
        updated = updateActiveStop(target, price);
      }
      onUpdateTrades(trades.map((t) => (t.id === updated.id ? updated : t)));
      setActionTradeId(null);
      setActionType(null);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelPlanned = (trade: TrackedTrade) => {
    try {
      const updated = cancelPlannedTrade(trade);
      onUpdateTrades(trades.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'id',
      'symbol',
      'horizon',
      'entryMode',
      'status',
      'plannedEntryPrice',
      'initialStopPrice',
      'activeStopPrice',
      't1TargetPrice',
      'avgEntryPrice',
      'filledEntryQty',
      'remainingQty',
      'totalFeesPaid',
      'realizedNetInr',
      'realizedNetR',
      'updatedAt',
    ];
    const rows = trades.map((t) =>
      [
        t.id,
        t.symbol,
        t.horizon,
        t.entryMode,
        t.status,
        t.plannedEntryPrice,
        t.initialStopPrice,
        t.activeStopPrice,
        t.t1TargetPrice,
        t.avgEntryPrice,
        t.filledEntryQty,
        t.remainingQty,
        t.totalFeesPaid,
        t.realizedNetInr,
        t.realizedNetR,
        t.updatedAt,
      ].join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wikira-trade-journal-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 font-mono">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-lg border border-terminal-border bg-terminal-panel p-3">
          <div className="text-[10px] text-slate-400 uppercase">Planned / Active</div>
          <div className="text-lg font-bold text-white mt-0.5">
            {summary.plannedCount} / <span className="text-emerald-400">{summary.activeCount}</span>
          </div>
        </div>
        <div className="rounded-lg border border-terminal-border bg-terminal-panel p-3">
          <div className="text-[10px] text-slate-400 uppercase">Closed Trades</div>
          <div className="text-lg font-bold text-white mt-0.5">{summary.closedCount}</div>
        </div>
        <div className="rounded-lg border border-terminal-border bg-terminal-panel p-3">
          <div className="text-[10px] text-slate-400 uppercase">Win Rate</div>
          <div className="text-lg font-bold text-cyan-300 mt-0.5">{summary.winRatePct.toFixed(1)}%</div>
        </div>
        <div className="rounded-lg border border-terminal-border bg-terminal-panel p-3">
          <div className="text-[10px] text-slate-400 uppercase">Realized Net P&L</div>
          <div
            className={`text-lg font-bold mt-0.5 ${
              summary.totalRealizedNetInr >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {summary.totalRealizedNetInr >= 0 ? '+' : ''}₹{summary.totalRealizedNetInr.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="rounded-lg border border-terminal-border bg-terminal-panel p-3">
          <div className="text-[10px] text-slate-400 uppercase">Net R / Fees</div>
          <div className="text-sm font-bold text-white mt-1">
            <span className={summary.totalRealizedNetR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {summary.totalRealizedNetR >= 0 ? '+' : ''}
              {summary.totalRealizedNetR.toFixed(2)}R
            </span>
            <span className="text-slate-500 ml-2 text-xs">(₹{summary.totalFeesPaid.toFixed(0)} fees)</span>
          </div>
        </div>
      </div>

      {/* Filter & Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {(['ALL', 'OPEN', 'CLOSED'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1 rounded text-xs font-bold border transition-colors cursor-pointer ${
                filter === tab
                  ? 'bg-cyan-950/60 border-cyan-500/50 text-cyan-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
        {trades.length > 0 && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 px-3 py-1 rounded border border-slate-700 bg-slate-900 text-xs text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        )}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-950/30 text-rose-300 text-xs">
          {errorMsg}
        </div>
      )}

      {/* Inline Action Drawer */}
      {actionTradeId && actionType && (
        <div className="rounded-xl border border-cyan-500/40 bg-slate-900/90 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-cyan-300 uppercase">
              {actionType === 'ENTRY'
                ? 'Record Entry Fill (BUY)'
                : actionType === 'EXIT'
                ? 'Record Exit Fill (SELL)'
                : 'Update Active Stop Loss'}
            </span>
            <button
              type="button"
              onClick={() => {
                setActionTradeId(null);
                setActionType(null);
              }}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {actionType === 'EXIT' && (
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Exit Reason</label>
                <select
                  value={exitReason}
                  onChange={(e) => setExitReason(e.target.value as Exclude<TradeLegReason, 'ENTRY'>)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="T1_PARTIAL">T1 Partial (Ratchet BE)</option>
                  <option value="TRAIL_EXIT">Trail Stop Exit</option>
                  <option value="STOP_EXIT">Stop Loss Hit</option>
                  <option value="MANUAL_EXIT">Manual Close</option>
                </select>
              </div>
            )}
            <div>
              <label className="block text-[10px] text-slate-400 mb-1">Price (₹)</label>
              <input
                type="number"
                step="0.05"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            {actionType !== 'STOP' && (
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Quantity (Shares)</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={qtyInput}
                  onChange={(e) => setQtyInput(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={handleConfirmAction}
              className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer"
            >
              Confirm & Update Ledger
            </button>
          </div>
        </div>
      )}

      {/* Trade List */}
      {filteredTrades.length === 0 ? (
        <div className="rounded-xl border border-terminal-border bg-terminal-panel p-6 text-center text-xs text-slate-400">
          <ClipboardList className="h-6 w-6 mx-auto mb-2 text-slate-500" />
          No trades tracked yet. Select a READY or WATCH setup and click{' '}
          <span className="text-cyan-300 font-bold">Stage Trade Plan</span> to begin tracking.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredTrades.map((t) => {
            const ltp = ltpBySymbol?.get(t.symbol) ?? null;
            const { unrealizedInr, unrealizedR } = computeUnrealizedMetrics(t, ltp);
            const badgeColor =
              t.status === 'ACTIVE'
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                : t.status === 'T1_BOOKED'
                ? 'bg-cyan-950/60 border-cyan-500/40 text-cyan-300'
                : t.status === 'PLANNED'
                ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                : t.status === 'CLOSED'
                ? 'bg-slate-800 border-slate-600 text-slate-200'
                : 'bg-rose-950/40 border-rose-500/30 text-rose-300';

            return (
              <div
                key={t.id}
                className="rounded-xl border border-terminal-border bg-terminal-panel p-4 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onSelectSymbol?.(t.symbol)}
                      className="text-sm font-black text-white hover:text-cyan-300 cursor-pointer"
                    >
                      {t.symbol}
                    </button>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      {t.horizon} · {t.entryMode}
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${badgeColor}`}>
                      {t.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {t.status === 'PLANNED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openModal(t, 'ENTRY')}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600/80 hover:bg-emerald-500 text-[11px] font-bold text-white cursor-pointer"
                        >
                          <Play className="h-3 w-3" /> Fill Entry
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCancelPlanned(t)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-rose-950/60 text-[11px] text-slate-300 hover:text-rose-300 cursor-pointer"
                        >
                          <XCircle className="h-3 w-3" /> Cancel
                        </button>
                      </>
                    )}
                    {(t.status === 'ACTIVE' || t.status === 'T1_BOOKED') && (
                      <>
                        {t.status === 'ACTIVE' && t.remainingQty > 1 && (
                          <button
                            type="button"
                            onClick={() => openModal(t, 'EXIT', 'T1_PARTIAL')}
                            className="flex items-center gap-1 px-2.5 py-1 rounded bg-cyan-700/80 hover:bg-cyan-600 text-[11px] font-bold text-white cursor-pointer"
                          >
                            <TrendingUp className="h-3 w-3" /> Book T1
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openModal(t, 'STOP')}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-amber-300 cursor-pointer"
                        >
                          <ShieldAlert className="h-3 w-3" /> Trail Stop
                        </button>
                        <button
                          type="button"
                          onClick={() => openModal(t, 'EXIT', 'MANUAL_EXIT')}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-rose-700/80 hover:bg-rose-600 text-[11px] font-bold text-white cursor-pointer"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Close
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px] text-slate-300">
                  <div>
                    <span className="text-slate-500 block">Entry</span>
                    ₹{t.avgEntryPrice > 0 ? t.avgEntryPrice : t.plannedEntryPrice}
                  </div>
                  <div>
                    <span className="text-slate-500 block">Active Stop</span>
                    <span className="text-amber-300">₹{t.activeStopPrice}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">T1 Target</span>
                    <span className="text-emerald-300">₹{t.t1TargetPrice}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Qty (Rem / Plan)</span>
                    {t.remainingQty} / {t.plannedQty}
                  </div>
                  <div>
                    <span className="text-slate-500 block">Fees Paid</span>
                    ₹{t.totalFeesPaid.toFixed(2)}
                  </div>
                  <div>
                    <span className="text-slate-500 block">
                      {t.status === 'CLOSED' ? 'Realized Net' : 'Unrealized / Net'}
                    </span>
                    {t.status === 'CLOSED' ? (
                      <span className={t.realizedNetInr >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                        {t.realizedNetInr >= 0 ? '+' : ''}₹{t.realizedNetInr} ({t.realizedNetR}R)
                      </span>
                    ) : unrealizedInr !== null ? (
                      <span className={unrealizedInr >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                        {unrealizedInr >= 0 ? '+' : ''}₹{unrealizedInr} ({unrealizedR}R)
                      </span>
                    ) : (
                      <span className="text-slate-500">₹{t.realizedNetInr}</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
