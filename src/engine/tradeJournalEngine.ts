/**
 * P1 Trade Execution & Tracking Workflow Engine
 *
 * Manages the full discretionary/systematic swing trade lifecycle:
 *   PLANNED -> ACTIVE -> T1_BOOKED -> CLOSED (or CANCELLED from PLANNED)
 *
 * Reuses FeeEngine (UPSTOX_DELIVERY_FEE_SCHEDULE) for per-leg statutory charges
 * and solveBreakevenPrice() for fee-adjusted breakeven stop ratcheting on T1 partial exits.
 */

import {
  computeLegFees,
  FeeSchedule,
  LegFeeBreakdown,
  solveBreakevenPrice,
  UPSTOX_DELIVERY_FEE_SCHEDULE,
} from './feeEngine';
import { SwingHorizon } from './swingEngine';

export type TrackedTradeStatus = 'PLANNED' | 'ACTIVE' | 'T1_BOOKED' | 'CLOSED' | 'CANCELLED';

export type TradeLegReason =
  | 'ENTRY'
  | 'T1_PARTIAL'
  | 'STOP_EXIT'
  | 'TRAIL_EXIT'
  | 'MANUAL_EXIT';

export interface TradeExecutionLeg {
  legId: string;
  side: 'BUY' | 'SELL';
  reason: TradeLegReason;
  qty: number;
  price: number;
  executedAt: string;
  fees: LegFeeBreakdown;
}

export interface TrackedTrade {
  id: string;
  symbol: string;
  horizon: SwingHorizon;
  entryMode: 'PULLBACK' | 'BREAKOUT';
  status: TrackedTradeStatus;
  createdAt: string;
  updatedAt: string;
  notes?: string;
  plannedEntryPrice: number;
  initialStopPrice: number;
  activeStopPrice: number;
  t1TargetPrice: number;
  plannedQty: number;
  lot1Qty: number;
  runnerQty: number;
  legs: TradeExecutionLeg[];
  avgEntryPrice: number;
  filledEntryQty: number;
  remainingQty: number;
  totalFeesPaid: number;
  realizedGrossInr: number;
  realizedNetInr: number;
  realizedNetR: number;
}

export interface JournalSummaryStats {
  plannedCount: number;
  activeCount: number;
  closedCount: number;
  winRatePct: number;
  totalRealizedNetInr: number;
  totalRealizedNetR: number;
  totalFeesPaid: number;
}

const STORAGE_KEY = 'wikira_trade_journal_v1';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function recomputeTradeAccounting(trade: TrackedTrade): TrackedTrade {
  let filledEntryQty = 0;
  let totalEntryCost = 0;
  let soldQty = 0;
  let totalExitProceeds = 0;
  let totalFeesPaid = 0;

  for (const leg of trade.legs) {
    totalFeesPaid += leg.fees.totalFees;
    if (leg.side === 'BUY') {
      filledEntryQty += leg.qty;
      totalEntryCost += leg.qty * leg.price;
    } else {
      soldQty += leg.qty;
      totalExitProceeds += leg.qty * leg.price;
    }
  }

  const avgEntryPrice = filledEntryQty > 0 ? Number((totalEntryCost / filledEntryQty).toFixed(2)) : 0;
  const remainingQty = Math.max(0, filledEntryQty - soldQty);
  const realizedCostBasis = soldQty * avgEntryPrice;
  const realizedGrossInr = Number((totalExitProceeds - realizedCostBasis).toFixed(2));
  const realizedNetInr = Number((realizedGrossInr - totalFeesPaid).toFixed(2));

  const riskPerShare = Math.max(0.05, (avgEntryPrice || trade.plannedEntryPrice) - trade.initialStopPrice);
  const initialRiskInr = riskPerShare * (filledEntryQty || trade.plannedQty);
  const realizedNetR = initialRiskInr > 0 ? Number((realizedNetInr / initialRiskInr).toFixed(2)) : 0;

  return {
    ...trade,
    avgEntryPrice,
    filledEntryQty,
    remainingQty,
    totalFeesPaid: Number(totalFeesPaid.toFixed(2)),
    realizedGrossInr,
    realizedNetInr,
    realizedNetR,
  };
}

export function createPlannedTrade(params: {
  symbol: string;
  horizon: SwingHorizon;
  entryMode: 'PULLBACK' | 'BREAKOUT';
  plannedEntryPrice: number;
  initialStopPrice: number;
  t1TargetPrice: number;
  plannedQty: number;
  notes?: string;
  nowIso?: string;
}): TrackedTrade {
  const {
    symbol,
    horizon,
    entryMode,
    plannedEntryPrice,
    initialStopPrice,
    t1TargetPrice,
    plannedQty,
    notes,
    nowIso = new Date().toISOString(),
  } = params;

  if (!Number.isFinite(plannedEntryPrice) || plannedEntryPrice <= 0) {
    throw new Error('plannedEntryPrice must be > 0');
  }
  if (!Number.isFinite(initialStopPrice) || initialStopPrice <= 0 || initialStopPrice >= plannedEntryPrice) {
    throw new Error('initialStopPrice must be > 0 and strictly < plannedEntryPrice');
  }
  if (!Number.isFinite(plannedQty) || plannedQty < 1) {
    throw new Error('plannedQty must be >= 1');
  }

  const qty = Math.floor(plannedQty);
  const lot1Qty = Math.max(1, Math.floor(qty / 2));
  const runnerQty = Math.max(0, qty - lot1Qty);

  return {
    id: makeId('trd'),
    symbol: symbol.toUpperCase().trim(),
    horizon,
    entryMode,
    status: 'PLANNED',
    createdAt: nowIso,
    updatedAt: nowIso,
    notes: notes?.trim() || undefined,
    plannedEntryPrice: Number(plannedEntryPrice.toFixed(2)),
    initialStopPrice: Number(initialStopPrice.toFixed(2)),
    activeStopPrice: Number(initialStopPrice.toFixed(2)),
    t1TargetPrice: Number(t1TargetPrice.toFixed(2)),
    plannedQty: qty,
    lot1Qty,
    runnerQty,
    legs: [],
    avgEntryPrice: 0,
    filledEntryQty: 0,
    remainingQty: 0,
    totalFeesPaid: 0,
    realizedGrossInr: 0,
    realizedNetInr: 0,
    realizedNetR: 0,
  };
}

export function recordEntryFill(
  trade: TrackedTrade,
  params: { price: number; qty?: number; executedAt?: string; schedule?: FeeSchedule }
): TrackedTrade {
  if (trade.status !== 'PLANNED' && trade.status !== 'ACTIVE') {
    throw new Error(`Cannot record entry fill when trade status is ${trade.status}`);
  }
  const qty = Math.floor(params.qty ?? trade.plannedQty);
  if (!Number.isFinite(params.price) || params.price <= 0 || qty < 1) {
    throw new Error('Invalid entry fill price or quantity');
  }

  const schedule = params.schedule ?? UPSTOX_DELIVERY_FEE_SCHEDULE;
  const fees = computeLegFees('BUY', qty * params.price, schedule, false);
  const executedAt = params.executedAt ?? new Date().toISOString();

  const leg: TradeExecutionLeg = {
    legId: makeId('leg'),
    side: 'BUY',
    reason: 'ENTRY',
    qty,
    price: Number(params.price.toFixed(2)),
    executedAt,
    fees,
  };

  const lot1Qty = Math.max(1, Math.floor((trade.filledEntryQty + qty) / 2));
  const runnerQty = Math.max(0, trade.filledEntryQty + qty - lot1Qty);

  return recomputeTradeAccounting({
    ...trade,
    status: 'ACTIVE',
    updatedAt: executedAt,
    lot1Qty,
    runnerQty,
    legs: [...trade.legs, leg],
  });
}

export function recordExitFill(
  trade: TrackedTrade,
  params: {
    price: number;
    qty: number;
    reason: Exclude<TradeLegReason, 'ENTRY'>;
    executedAt?: string;
    schedule?: FeeSchedule;
  }
): TrackedTrade {
  if (trade.status !== 'ACTIVE' && trade.status !== 'T1_BOOKED') {
    throw new Error(`Cannot record exit fill when trade status is ${trade.status}`);
  }
  const qty = Math.floor(params.qty);
  if (!Number.isFinite(params.price) || params.price <= 0 || qty < 1) {
    throw new Error('Invalid exit fill price or quantity');
  }
  if (qty > trade.remainingQty) {
    throw new Error(`Exit quantity (${qty}) exceeds remaining position (${trade.remainingQty})`);
  }

  const schedule = params.schedule ?? UPSTOX_DELIVERY_FEE_SCHEDULE;
  const fees = computeLegFees('SELL', qty * params.price, schedule, true);
  const executedAt = params.executedAt ?? new Date().toISOString();

  const leg: TradeExecutionLeg = {
    legId: makeId('leg'),
    side: 'SELL',
    reason: params.reason,
    qty,
    price: Number(params.price.toFixed(2)),
    executedAt,
    fees,
  };

  const nextRemaining = trade.remainingQty - qty;
  let nextStatus: TrackedTradeStatus = trade.status;
  let nextStop = trade.activeStopPrice;

  if (nextRemaining === 0) {
    nextStatus = 'CLOSED';
  } else if (params.reason === 'T1_PARTIAL') {
    nextStatus = 'T1_BOOKED';
    // Ratchet stop to fee-adjusted breakeven using FeeEngine solver
    const be = solveBreakevenPrice(
      trade.avgEntryPrice,
      trade.filledEntryQty,
      nextRemaining,
      schedule
    );
    nextStop = Number(Math.max(trade.activeStopPrice, be > 0 ? be : trade.avgEntryPrice).toFixed(2));
  }

  return recomputeTradeAccounting({
    ...trade,
    status: nextStatus,
    activeStopPrice: nextStop,
    updatedAt: executedAt,
    legs: [...trade.legs, leg],
  });
}

export function updateActiveStop(trade: TrackedTrade, newStopPrice: number): TrackedTrade {
  if (trade.status !== 'ACTIVE' && trade.status !== 'T1_BOOKED') {
    throw new Error(`Cannot update stop when trade status is ${trade.status}`);
  }
  if (!Number.isFinite(newStopPrice) || newStopPrice <= 0) {
    throw new Error('Stop price must be > 0');
  }
  return {
    ...trade,
    activeStopPrice: Number(newStopPrice.toFixed(2)),
    updatedAt: new Date().toISOString(),
  };
}

export function cancelPlannedTrade(trade: TrackedTrade): TrackedTrade {
  if (trade.status !== 'PLANNED') {
    throw new Error(`Only PLANNED trades can be cancelled (current: ${trade.status})`);
  }
  return {
    ...trade,
    status: 'CANCELLED',
    updatedAt: new Date().toISOString(),
  };
}

export function computeUnrealizedMetrics(
  trade: TrackedTrade,
  ltp: number | null | undefined
): { unrealizedInr: number | null; unrealizedR: number | null } {
  if (
    ltp === null ||
    ltp === undefined ||
    !Number.isFinite(ltp) ||
    ltp <= 0 ||
    trade.remainingQty <= 0 ||
    trade.avgEntryPrice <= 0
  ) {
    return { unrealizedInr: null, unrealizedR: null };
  }
  const unrealizedInr = Number(((ltp - trade.avgEntryPrice) * trade.remainingQty).toFixed(2));
  const riskPerShare = Math.max(0.05, trade.avgEntryPrice - trade.initialStopPrice);
  const initialRiskInr = riskPerShare * trade.filledEntryQty;
  const unrealizedR = initialRiskInr > 0 ? Number((unrealizedInr / initialRiskInr).toFixed(2)) : null;
  return { unrealizedInr, unrealizedR };
}

export function summarizeTradeJournal(trades: TrackedTrade[]): JournalSummaryStats {
  const plannedCount = trades.filter((t) => t.status === 'PLANNED').length;
  const activeCount = trades.filter((t) => t.status === 'ACTIVE' || t.status === 'T1_BOOKED').length;
  const closed = trades.filter((t) => t.status === 'CLOSED');
  const wins = closed.filter((t) => t.realizedNetInr > 0).length;

  return {
    plannedCount,
    activeCount,
    closedCount: closed.length,
    winRatePct: closed.length > 0 ? Number(((wins / closed.length) * 100).toFixed(1)) : 0,
    totalRealizedNetInr: Number(trades.reduce((s, t) => s + t.realizedNetInr, 0).toFixed(2)),
    totalRealizedNetR: Number(closed.reduce((s, t) => s + t.realizedNetR, 0).toFixed(2)),
    totalFeesPaid: Number(trades.reduce((s, t) => s + t.totalFeesPaid, 0).toFixed(2)),
  };
}

export class TradeJournalStore {
  private static memoryFallback: TrackedTrade[] = [];

  public static load(): TrackedTrade[] {
    if (typeof window === 'undefined' || !window.localStorage) {
      return [...this.memoryFallback];
    }
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as TrackedTrade[]) : [];
    } catch {
      return [];
    }
  }

  public static save(trades: TrackedTrade[]): void {
    this.memoryFallback = [...trades];
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trades));
      } catch {
        // Ignore storage quota errors
      }
    }
  }
}
