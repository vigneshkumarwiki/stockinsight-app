/**
 * DYNAMIC PER-LEG STATUTORY FEE ENGINE & BREAKEVEN SOLVER
 * File: src/engine/feeEngine.ts
 *
 * Mandated by STOCKINSIGHT SPRINT 1 CONTRACT FREEZE v1.1
 * - Per-leg itemized fee schedules (STT, Exchange Txn, SEBI, IPFT, Stamp Duty, GST, DP Charges)
 * - Exact closed-form Breakeven Solve embedding second-day DP charges and sell-side slippage
 * - Acyclic minViableNotional fee-drag gate (Lot 1 friction <= 20% of T1 gross)
 */

export interface FeeSchedule {
  version: string;
  effectiveFrom: string;
  brokeragePerLeg: number;
  sttBuyPct: number;
  sttSellPct: number;
  exchangeTxnPct: number;
  sebiPct: number;
  stampBuyPct: number;
  ipftPct: number;
  gstPct: number;
  dpChargePerScripSellDay: number;
  isDpInclusiveOfGst: boolean;
}

export interface LegFeeBreakdown {
  brokerage: number;
  stt: number;
  exchangeTxn: number;
  sebiFee: number;
  ipft: number;
  stampDuty: number;
  gst: number;
  dpCharge: number;
  totalFees: number;
}

/**
 * Standard NSE Cash Delivery Fee Schedule (Upstox Native 2026 Tariff)
 * Verified against live Upstox contract notes
 */
export const UPSTOX_DELIVERY_FEE_SCHEDULE: FeeSchedule = {
  version: '2026.1-UPSTOX-CNC',
  effectiveFrom: '2026-01-01',
  brokeragePerLeg: 0.0,
  sttBuyPct: 0.0010,                           // 0.10% delivery buy
  sttSellPct: 0.0010,                          // 0.10% delivery sell
  exchangeTxnPct: 0.0000297,                   // NSE Cash: ₹2.97 per lakh
  sebiPct: 0.0000010,                          // ₹10 per crore (0.0001%)
  stampBuyPct: 0.000150,                       // 0.015% on buy turnover
  ipftPct: 0.0000010,                          // NSE IPFT: ₹0.10 per lakh
  gstPct: 0.18,                                // 18% GST on (Brokerage + Txn + SEBI + IPFT)
  dpChargePerScripSellDay: 23.60,              // ₹20.00 + 18% GST (CDSL debit)
  isDpInclusiveOfGst: true,
};

/**
 * Zerodha Discount Delivery Fee Schedule (Alternative Broker Profile)
 */
export const ZERODHA_DELIVERY_FEE_SCHEDULE: FeeSchedule = {
  version: '2026.1-ZERODHA-CNC',
  effectiveFrom: '2026-01-01',
  brokeragePerLeg: 0.0,
  sttBuyPct: 0.0010,
  sttSellPct: 0.0010,
  exchangeTxnPct: 0.0000297,
  sebiPct: 0.0000010,
  stampBuyPct: 0.000150,
  ipftPct: 0.0000010,
  gstPct: 0.18,
  dpChargePerScripSellDay: 15.93,              // ₹13.50 + 18% GST
  isDpInclusiveOfGst: true,
};

/**
 * Tick quantization helpers for NSE equities (₹0.05 tick size standard)
 */
export function ceilToTick(price: number, tick = 0.05): number {
  return Number((Math.ceil(price / tick - 1e-9) * tick).toFixed(2));
}

export function floorToTick(price: number, tick = 0.05): number {
  return Number((Math.floor(price / tick + 1e-9) * tick).toFixed(2));
}

/**
 * Computes buy-side ad-valorem fee rate:
 * b = STT_buy + Stamp_buy + Txn + SEBI + IPFT + GST(Txn + SEBI + IPFT)
 */
export function getBuyAdValoremPct(schedule: FeeSchedule = UPSTOX_DELIVERY_FEE_SCHEDULE): number {
  const taxable = schedule.brokeragePerLeg + schedule.exchangeTxnPct + schedule.sebiPct + schedule.ipftPct;
  const gst = taxable * schedule.gstPct;
  return schedule.sttBuyPct + schedule.stampBuyPct + schedule.exchangeTxnPct + schedule.sebiPct + schedule.ipftPct + gst;
}

/**
 * Computes sell-side ad-valorem fee rate:
 * s = STT_sell + Txn + SEBI + IPFT + GST(Txn + SEBI + IPFT)
 */
export function getSellAdValoremPct(schedule: FeeSchedule = UPSTOX_DELIVERY_FEE_SCHEDULE): number {
  const taxable = schedule.brokeragePerLeg + schedule.exchangeTxnPct + schedule.sebiPct + schedule.ipftPct;
  const gst = taxable * schedule.gstPct;
  return schedule.sttSellPct + schedule.exchangeTxnPct + schedule.sebiPct + schedule.ipftPct + gst;
}

/**
 * Itemized per-leg fee calculator.
 * Strictly guarantees: sum(breakdown components) === totalFees.
 */
export function computeLegFees(
  side: 'BUY' | 'SELL',
  notional: number,
  schedule: FeeSchedule = UPSTOX_DELIVERY_FEE_SCHEDULE,
  applyDp = false
): LegFeeBreakdown {
  const brokerage = schedule.brokeragePerLeg;
  const stt = side === 'BUY' ? notional * schedule.sttBuyPct : notional * schedule.sttSellPct;
  const exchangeTxn = notional * schedule.exchangeTxnPct;
  const sebiFee = notional * schedule.sebiPct;
  const ipft = notional * schedule.ipftPct;
  const stampDuty = side === 'BUY' ? notional * schedule.stampBuyPct : 0.0;

  const taxableGst = brokerage + exchangeTxn + sebiFee + ipft;
  const gst = taxableGst * schedule.gstPct;

  const dpCharge = side === 'SELL' && applyDp ? schedule.dpChargePerScripSellDay : 0.0;

  const totalFees = brokerage + stt + exchangeTxn + sebiFee + ipft + stampDuty + gst + dpCharge;

  return {
    brokerage,
    stt,
    exchangeTxn,
    sebiFee,
    ipft,
    stampDuty,
    gst,
    dpCharge,
    totalFees,
  };
}

/**
 * Exact closed-form Breakeven Price solve:
 *   c = entry + buyFeesTotal / totalQty = entry * (1 + b)
 *   s = sell-side ad-valorem %
 *   BE = ceilTick( (c + DP2 / runnerQty) / ((1 - s) * (1 - slipSellBps)) )
 *
 * Always assumes separate-day sell for runner (DP2 applied, worst case).
 */
export function solveBreakevenPrice(
  entryPrice: number,
  totalQty: number,
  runnerQty: number,
  schedule: FeeSchedule = UPSTOX_DELIVERY_FEE_SCHEDULE,
  slipSellBps = 0.0010 // 10 bps pessimistic default (0 for optimistic)
): number {
  if (
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(totalQty) ||
    !Number.isFinite(runnerQty) ||
    totalQty <= 0 ||
    runnerQty <= 0 ||
    entryPrice <= 0
  ) {
    return ceilToTick(Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : 0.05, 0.05);
  }

  const b = getBuyAdValoremPct(schedule);
  const s = getSellAdValoremPct(schedule);

  // Exact per-share cost basis including buy-leg statutory costs
  const c = entryPrice * (1 + b);

  // Second DP charge attributed to the runner
  const dp2 = schedule.dpChargePerScripSellDay;
  const numerator = c + dp2 / runnerQty;

  // Denominator incorporates sell-side ad-valorem taxes and market-order execution slippage
  const denominator = (1 - s) * (1 - slipSellBps);

  const rawBE = numerator / denominator;
  return ceilToTick(rawBE, 0.05);
}

/**
 * Acyclic minViableNotional Fee-Drag Gate (Patch 4):
 *   numerator   = lot1Qty * entry * b + lot1Qty * T1 * s + DP1
 *   denominator = lot1Qty * (T1 - entry)
 *   reject if numerator > 0.20 * denominator
 */
export function evaluateFeeDrag(
  entryPrice: number,
  t1Price: number,
  lot1Qty: number,
  schedule: FeeSchedule = UPSTOX_DELIVERY_FEE_SCHEDULE
): { feeDragPct: number; isViable: boolean; rejectReason?: string } {
  const grossProfitPerShare = t1Price - entryPrice;
  if (
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(t1Price) ||
    !Number.isFinite(lot1Qty) ||
    grossProfitPerShare <= 0 ||
    lot1Qty <= 0
  ) {
    return {
      feeDragPct: 1.0,
      isViable: false,
      rejectReason: 'ZERO_PROFIT_DISTANCE',
    };
  }

  const b = getBuyAdValoremPct(schedule);
  const s = getSellAdValoremPct(schedule);
  const dp1 = schedule.dpChargePerScripSellDay;

  const numerator = lot1Qty * entryPrice * b + lot1Qty * t1Price * s + dp1;
  const denominator = lot1Qty * grossProfitPerShare;

  const feeDragPct = Number((numerator / denominator).toFixed(6));
  const isViable = feeDragPct <= 0.20;

  return {
    feeDragPct,
    isViable,
    rejectReason: isViable ? undefined : 'FEE_DRAG_EXCEEDED',
  };
}
