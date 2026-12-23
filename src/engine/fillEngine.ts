/**
 * DETERMINISTIC PESSIMISTIC FILL ENGINE & POSITION STATE MACHINE
 * File: src/engine/fillEngine.ts
 *
 * Mandated by STOCKINSIGHT SPRINT 1 CONTRACT FREEZE v1.1
 * - Pure deterministic state machine: (state, bar, priorLevels, config) -> (state', events)
 * - INTRABAR_PESSIMISTIC: Stop first when both in range, same-bar BE scratch, entry gap checks
 * - Execution-type separation: resting limits vs stop touches vs completed-bar closes
 * - Zero lookahead: all indicator levels sourced strictly from prior completed data (t-1)
 */

import {
  FeeSchedule,
  LegFeeBreakdown,
  UPSTOX_DELIVERY_FEE_SCHEDULE,
  computeLegFees,
  solveBreakevenPrice,
  floorToTick,
  ceilToTick,
} from './feeEngine';

export interface Candle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  oi?: number;
}

export type FillRuleId =
  | 'TRADABILITY_CIRCUIT_LOCKED'
  | 'ENTRY_GAP_INVALIDATED'
  | 'ENTRY_EXTENDED'
  | 'ENTRY_FILLED'
  | 'ENTRY_LIMIT_FILL'
  | 'ENTRY_STOP_TRIGGER_FILL'
  | 'EXPIRED_UNFILLED'
  | 'GAP_STOP_OPEN'
  | 'GAP_T1_OPEN'
  | 'STOP_FIRST_AMBIGUOUS'
  | 'STOP_NORMAL'
  | 'T1_LIMIT'
  | 'BE_SAME_BAR_PESSIMISTIC'
  | 'BE_NORMAL'
  | 'TRAIL_LIMIT_5SMA'
  | 'TRAIL_CHANDELIER_TOUCH'
  | 'TRAIL_STOP_NEXT_OPEN'
  | 'TIME_STOP_NEXT_OPEN';

export interface PendingEntry {
  mode: 'MARKET_OPEN' | 'PULLBACK_LIMIT' | 'BREAKOUT_STOP';
  horizon?: 'H1' | 'H2' | 'H3' | 'H4';
  symbol?: string;
  signalDate: string;
  provisionalStop: number;      // signal-time, tick-floored; gap-invalidation only
  limitPrice?: number;          // PULLBACK_LIMIT
  triggerPrice?: number;        // BREAKOUT_STOP (pivot)
  maxChasePct: number;          // vs signal close / pivot
  expiresAfterBars: number;     // unfilled -> EXPIRED_UNFILLED (horizon config)
}

export interface TradePlan {
  engineVersion: string;
  feeScheduleVersion: string;
  configHash: string;
  horizon: 'H1' | 'H2' | 'H3' | 'H4';
  symbol: string;
  entryFill: {
    date: string;
    price: number;
    qty: number;
    slippageBps: number;
    buyFees: LegFeeBreakdown;
  };
  initialStop: number;          // tick-floored
  t1Price: number;              // tick-ceiled
  lot1Qty: number;              // Math.floor(qty * 0.60); runner = qty - lot1Qty
  runnerQty: number;
  breakevenStop: number;        // solved with separate-day DP, worst case
  trailSpec: {
    type: '5SMA_PRIOR' | 'CHANDELIER_3ATR' | 'WMA10_CLOSE' | 'SMA30W_CLOSE';
    kind: 'LIMIT' | 'STOP';
    multiplier?: number;
  };
  timeStopBars: number;
  riskRupees: number;           // (entryFill.price - initialStop) * qty
  riskPerShareRupees: number;   // entryFill.price - initialStop
}

export interface FillEvent {
  ruleId: FillRuleId;
  date: string;
  barIndex: number;
  side: 'BUY' | 'SELL';
  qty: number;
  price: number;
  slippageBps: number;
  fees: LegFeeBreakdown;
  dpApplied: boolean;
  netProceedsRupees: number;    // BUY: -(qty*price + fees); SELL: +(qty*price - fees)
}

export interface PriorBarLevels {
  sma5Prior: number | null;
  sma50Prior: number | null;
  wma10PriorW: number | null;   // last COMPLETED IST week, carried forward
  sma30PriorW: number | null;
  atr14Prior: number | null;
}

export interface PositionState {
  status: 'PENDING_ENTRY' | 'ACTIVE' | 'LOT1_CLOSED_RUNNER_ACTIVE' | 'CLOSED';
  pendingEntry: PendingEntry | null;
  barsWaiting: number;
  plan: TradePlan | null;
  currentStop: number;
  activeQty: number;
  lot1ExitedDate?: string;
  isBreakevenArmed: boolean;
  barsSinceEntry: number;
  highestCloseSinceEntry: number;
  circuitTrappedDays: number;
  maeR: number;                 // Maximum Adverse Excursion in R (gross price excursion / riskPerShare)
  mfeR: number;                 // Maximum Favorable Excursion in R
  terminalReason?: string;
  history: FillEvent[];
}

export interface BandModel {
  isLowerCircuitLocked?: (bar: Candle) => boolean;
  isUpperCircuitLocked?: (bar: Candle) => boolean;
}

export class FillEngine {
  public static readonly ENGINE_VERSION = 'v1.1-PESSIMISTIC';
  public static readonly CONFIG_HASH = 'fee_upstox_2026_slip_10bps';

  /**
   * Initializes a pending entry position state
   */
  public static createPendingState(pendingEntry: PendingEntry): PositionState {
    return {
      status: 'PENDING_ENTRY',
      pendingEntry,
      barsWaiting: 0,
      plan: null,
      currentStop: pendingEntry.provisionalStop,
      activeQty: 0,
      isBreakevenArmed: false,
      barsSinceEntry: -1,
      highestCloseSinceEntry: 0,
      circuitTrappedDays: 0,
      maeR: 0,
      mfeR: 0,
      history: [],
    };
  }

  /**
   * Instantiates an immutable TradePlan at fill time
   */
  public static createTradePlan(
    horizon: 'H1' | 'H2' | 'H3' | 'H4',
    symbol: string,
    fillDate: string,
    fillPrice: number,
    qty: number,
    initialStopPrice: number,
    t1Multiple: number,
    timeStopBars: number,
    schedule: FeeSchedule = UPSTOX_DELIVERY_FEE_SCHEDULE,
    policy: 'PESSIMISTIC' | 'OPTIMISTIC' = 'PESSIMISTIC',
    trailType: '5SMA_PRIOR' | 'CHANDELIER_3ATR' | 'WMA10_CLOSE' | 'SMA30W_CLOSE' = horizon === 'H1' ? '5SMA_PRIOR' : 'CHANDELIER_3ATR',
    trailKind: 'LIMIT' | 'STOP' = horizon === 'H1' ? 'LIMIT' : 'STOP'
  ): TradePlan {
    const slippageBps = policy === 'PESSIMISTIC' ? 10 : 0;
    const slipSellBps = policy === 'PESSIMISTIC' ? 0.0010 : 0.0;

    const initialStop = floorToTick(initialStopPrice, 0.05);
    const riskPerShare = Number((fillPrice - initialStop).toFixed(2));
    const riskRupees = Number((riskPerShare * qty).toFixed(2));

    const t1Price = ceilToTick(fillPrice + t1Multiple * riskPerShare, 0.05);
    const lot1Qty = Math.max(1, Math.floor(qty * 0.60));
    const runnerQty = qty - lot1Qty;

    const breakevenStop = solveBreakevenPrice(fillPrice, qty, runnerQty, schedule, slipSellBps);

    const buyFees = computeLegFees('BUY', fillPrice * qty, schedule, false);

    const plan: TradePlan = {
      engineVersion: this.ENGINE_VERSION,
      feeScheduleVersion: schedule.version,
      configHash: this.CONFIG_HASH,
      horizon,
      symbol,
      entryFill: {
        date: fillDate,
        price: fillPrice,
        qty,
        slippageBps,
        buyFees,
      },
      initialStop,
      t1Price,
      lot1Qty,
      runnerQty,
      breakevenStop,
      trailSpec: {
        type: trailType,
        kind: trailKind,
        multiplier: 3.0,
      },
      timeStopBars,
      riskRupees,
      riskPerShareRupees: riskPerShare,
    };

    // Assert Plan Invariants (Freeze Contract)
    if (plan.lot1Qty + plan.runnerQty !== qty) {
      throw new Error(`PLAN_INVARIANT_VIOLATED: lot1Qty (${plan.lot1Qty}) + runnerQty (${plan.runnerQty}) !== qty (${qty})`);
    }
    if (plan.lot1Qty < 1 || plan.runnerQty < 1) {
      throw new Error(`PLAN_INVARIANT_VIOLATED: Both lot1Qty and runnerQty must be >= 1 (got qty: ${qty})`);
    }
    if (plan.initialStop >= plan.entryFill.price) {
      throw new Error(`PLAN_INVARIANT_VIOLATED: initialStop (${plan.initialStop}) >= entry (${plan.entryFill.price})`);
    }

    return plan;
  }

  /**
   * Pure deterministic bar resolution step
   */
  public static resolveBar(
    state: PositionState,
    bar: Candle,
    barIndex: number,
    priorLevels: PriorBarLevels,
    policy: 'PESSIMISTIC' | 'OPTIMISTIC' = 'PESSIMISTIC',
    schedule: FeeSchedule = UPSTOX_DELIVERY_FEE_SCHEDULE,
    signalClosePrice?: number,
    plannedRDistance?: number,
    plannedQty = 100,
    band?: BandModel
  ): { state: PositionState; events: FillEvent[] } {
    if (state.status === 'CLOSED') {
      return { state, events: [] };
    }

    const events: FillEvent[] = [];
    let currentState: PositionState = { ...state, history: [...state.history] };
    const slipBps = policy === 'PESSIMISTIC' ? 10 : 0;
    const slipFraction = slipBps / 10000;

    // RULE 0: Tradability Gate (Zero-volume or locked circuits)
    const isZeroVolume = bar.volume === 0;
    const isLowerCircuit = band?.isLowerCircuitLocked
      ? band.isLowerCircuitLocked(bar)
      : bar.close === bar.low && (bar.open === bar.close || bar.high === bar.low);

    if (isZeroVolume || (isLowerCircuit && (currentState.status === 'ACTIVE' || currentState.status === 'LOT1_CLOSED_RUNNER_ACTIVE'))) {
      if (isLowerCircuit) {
        currentState.circuitTrappedDays++;
        const lockEv: FillEvent = {
          ruleId: 'TRADABILITY_CIRCUIT_LOCKED',
          date: bar.date,
          barIndex,
          side: 'SELL',
          qty: 0,
          price: 0,
          slippageBps: 0,
          fees: computeLegFees('SELL', 0, schedule, false),
          dpApplied: false,
          netProceedsRupees: 0,
        };
        events.push(lockEv);
        currentState.history.push(lockEv);
      }
      return { state: currentState, events };
    }

    // RULE 1: Pending Entry Resolution
    if (currentState.status === 'PENDING_ENTRY') {
      const pending = currentState.pendingEntry!;
      const sigClose = signalClosePrice ?? bar.open;

      // 1. Invalidation Check First: Open <= Provisional Stop
      if (bar.open <= pending.provisionalStop) {
        currentState.status = 'CLOSED';
        currentState.terminalReason = 'ENTRY_GAP_INVALIDATED';
        return { state: currentState, events };
      }

      let fillPrice = 0;
      let filledRule: FillRuleId | null = null;
      let fillSlipBps = slipBps;

      if (pending.mode === 'MARKET_OPEN') {
        const chaseLimit = sigClose * (1 + pending.maxChasePct);
        if (bar.open > chaseLimit) {
          currentState.status = 'CLOSED';
          currentState.terminalReason = 'ENTRY_EXTENDED';
          return { state: currentState, events };
        }
        fillPrice = Number((bar.open * (1 + slipFraction)).toFixed(2));
        filledRule = 'ENTRY_FILLED';
      } else if (pending.mode === 'PULLBACK_LIMIT') {
        const limit = pending.limitPrice ?? sigClose;
        if (bar.open <= limit) {
          // Open price improvement
          fillPrice = bar.open;
          filledRule = 'ENTRY_LIMIT_FILL';
          fillSlipBps = 0; // Limits get 0 slippage
        } else if (bar.low <= limit) {
          fillPrice = limit;
          filledRule = 'ENTRY_LIMIT_FILL';
          fillSlipBps = 0;
        } else {
          currentState.barsWaiting++;
          if (currentState.barsWaiting >= pending.expiresAfterBars) {
            currentState.status = 'CLOSED';
            currentState.terminalReason = 'EXPIRED_UNFILLED';
          }
          return { state: currentState, events };
        }
      } else if (pending.mode === 'BREAKOUT_STOP') {
        const trigger = pending.triggerPrice ?? sigClose;
        if (bar.high >= trigger) {
          const rawPrice = Math.max(trigger, bar.open);
          const chaseLimit = trigger * (1 + pending.maxChasePct);
          if (rawPrice > chaseLimit) {
            currentState.status = 'CLOSED';
            currentState.terminalReason = 'ENTRY_EXTENDED';
            return { state: currentState, events };
          }
          fillPrice = Number((rawPrice * (1 + slipFraction)).toFixed(2));
          filledRule = 'ENTRY_STOP_TRIGGER_FILL';
        } else {
          currentState.barsWaiting++;
          if (currentState.barsWaiting >= pending.expiresAfterBars) {
            currentState.status = 'CLOSED';
            currentState.terminalReason = 'EXPIRED_UNFILLED';
          }
          return { state: currentState, events };
        }
      }

      if (filledRule && fillPrice > 0) {
        // Instantiate TradePlan at fill price
        const initialStop = pending.provisionalStop;
        const horizon = pending.horizon ?? 'H2';
        const symbol = pending.symbol ?? 'EQUITY';
        const trailType = horizon === 'H1' ? '5SMA_PRIOR' : 'CHANDELIER_3ATR';
        const trailKind = horizon === 'H1' ? 'LIMIT' : 'STOP';
        const t1Mult = (horizon === 'H3' || horizon === 'H4') ? 0.68 : 0.80;
        const timeStop = horizon === 'H1' ? 7 : 25;

        const plan = this.createTradePlan(
          horizon,
          symbol,
          bar.date,
          fillPrice,
          plannedQty,
          initialStop,
          t1Mult,
          timeStop,
          schedule,
          policy,
          trailType,
          trailKind
        );

        const buyFees = computeLegFees('BUY', fillPrice * plannedQty, schedule, false);
        const entryEvent: FillEvent = {
          ruleId: filledRule,
          date: bar.date,
          barIndex,
          side: 'BUY',
          qty: plannedQty,
          price: fillPrice,
          slippageBps: fillSlipBps,
          fees: buyFees,
          dpApplied: false,
          netProceedsRupees: -Number((fillPrice * plannedQty + buyFees.totalFees).toFixed(2)),
        };

        events.push(entryEvent);
        currentState.history.push(entryEvent);
        currentState.status = 'ACTIVE';
        currentState.plan = plan;
        currentState.currentStop = plan.initialStop;
        currentState.activeQty = plannedQty;
        currentState.barsSinceEntry = 0;
        currentState.highestCloseSinceEntry = bar.close;

        // RULE 2: ENTRY-DAY RESOLUTION continues below on the same bar
      }
    }

    // Exit State Machine (for ACTIVE or LOT1_CLOSED_RUNNER_ACTIVE)
    if (currentState.status === 'ACTIVE' || currentState.status === 'LOT1_CLOSED_RUNNER_ACTIVE') {
      const plan = currentState.plan!;
      currentState.barsSinceEntry++;
      currentState.highestCloseSinceEntry = Math.max(currentState.highestCloseSinceEntry, bar.close);

      // Track Excursion MFE / MAE
      const excHigh = bar.high - plan.entryFill.price;
      const excLow = bar.low - plan.entryFill.price;
      currentState.mfeR = Math.max(currentState.mfeR, Number((excHigh / plan.riskPerShareRupees).toFixed(4)));
      currentState.maeR = Math.max(currentState.maeR, Number((Math.abs(Math.min(0, excLow)) / plan.riskPerShareRupees).toFixed(4)));

      // RULE 3: OPEN GAPS
      // (a) Gap below stop at Open
      if (bar.open <= currentState.currentStop) {
        const exitPrice = Number((bar.open * (1 - slipFraction)).toFixed(2));
        const sellFees = computeLegFees('SELL', exitPrice * currentState.activeQty, schedule, true);
        const ev: FillEvent = {
          ruleId: 'GAP_STOP_OPEN',
          date: bar.date,
          barIndex,
          side: 'SELL',
          qty: currentState.activeQty,
          price: exitPrice,
          slippageBps: slipBps,
          fees: sellFees,
          dpApplied: true,
          netProceedsRupees: Number((exitPrice * currentState.activeQty - sellFees.totalFees).toFixed(2)),
        };
        events.push(ev);
        currentState.history.push(ev);
        currentState.activeQty = 0;
        currentState.status = 'CLOSED';
        currentState.terminalReason = 'GAP_STOP_OPEN';
        return { state: currentState, events };
      }

      // (b) Gap above T1 at Open (for Lot 1)
      if (currentState.status === 'ACTIVE' && bar.open >= plan.t1Price) {
        const t1FillPrice = bar.open; // Favorable gap fill
        const sellFees = computeLegFees('SELL', t1FillPrice * plan.lot1Qty, schedule, true);
        const ev: FillEvent = {
          ruleId: 'GAP_T1_OPEN',
          date: bar.date,
          barIndex,
          side: 'SELL',
          qty: plan.lot1Qty,
          price: t1FillPrice,
          slippageBps: 0,
          fees: sellFees,
          dpApplied: true,
          netProceedsRupees: Number((t1FillPrice * plan.lot1Qty - sellFees.totalFees).toFixed(2)),
        };
        events.push(ev);
        currentState.history.push(ev);

        currentState.activeQty = plan.runnerQty;
        currentState.status = 'LOT1_CLOSED_RUNNER_ACTIVE';
        currentState.lot1ExitedDate = bar.date;
        currentState.isBreakevenArmed = true;
        currentState.currentStop = Math.max(currentState.currentStop, plan.breakevenStop);

        // Check if bar pulls back to BE on same bar
        if (bar.low <= currentState.currentStop) {
          const beExitPrice = Number((currentState.currentStop * (1 - slipFraction)).toFixed(2));
          // Same-day sell: no second DP applied
          const beFees = computeLegFees('SELL', beExitPrice * plan.runnerQty, schedule, false);
          const beEv: FillEvent = {
            ruleId: 'BE_SAME_BAR_PESSIMISTIC',
            date: bar.date,
            barIndex,
            side: 'SELL',
            qty: plan.runnerQty,
            price: beExitPrice,
            slippageBps: slipBps,
            fees: beFees,
            dpApplied: false,
            netProceedsRupees: Number((beExitPrice * plan.runnerQty - beFees.totalFees).toFixed(2)),
          };
          events.push(beEv);
          currentState.history.push(beEv);
          currentState.activeQty = 0;
          currentState.status = 'CLOSED';
          currentState.terminalReason = 'BE_SAME_BAR_PESSIMISTIC';
          return { state: currentState, events };
        }
      }

      // RULE 4: STOP AND T1 BOTH IN RANGE (Pessimistic: Stop First)
      if (currentState.status === 'ACTIVE' && bar.low <= currentState.currentStop && bar.high >= plan.t1Price) {
        const exitPrice = Number((currentState.currentStop * (1 - slipFraction)).toFixed(2));
        const sellFees = computeLegFees('SELL', exitPrice * currentState.activeQty, schedule, true);
        const ev: FillEvent = {
          ruleId: 'STOP_FIRST_AMBIGUOUS',
          date: bar.date,
          barIndex,
          side: 'SELL',
          qty: currentState.activeQty,
          price: exitPrice,
          slippageBps: slipBps,
          fees: sellFees,
          dpApplied: true,
          netProceedsRupees: Number((exitPrice * currentState.activeQty - sellFees.totalFees).toFixed(2)),
        };
        events.push(ev);
        currentState.history.push(ev);
        currentState.activeQty = 0;
        currentState.status = 'CLOSED';
        currentState.terminalReason = 'STOP_FIRST_AMBIGUOUS';
        return { state: currentState, events };
      }

      // RULE 5: STOP ONLY
      if (bar.low <= currentState.currentStop) {
        const exitPrice = Number((currentState.currentStop * (1 - slipFraction)).toFixed(2));
        const isSameDay = currentState.lot1ExitedDate === bar.date;
        const applyDp = !isSameDay;
        const rule: FillRuleId = currentState.isBreakevenArmed ? 'BE_NORMAL' : 'STOP_NORMAL';

        const sellFees = computeLegFees('SELL', exitPrice * currentState.activeQty, schedule, applyDp);
        const ev: FillEvent = {
          ruleId: rule,
          date: bar.date,
          barIndex,
          side: 'SELL',
          qty: currentState.activeQty,
          price: exitPrice,
          slippageBps: slipBps,
          fees: sellFees,
          dpApplied: applyDp,
          netProceedsRupees: Number((exitPrice * currentState.activeQty - sellFees.totalFees).toFixed(2)),
        };
        events.push(ev);
        currentState.history.push(ev);
        currentState.activeQty = 0;
        currentState.status = 'CLOSED';
        currentState.terminalReason = rule;
        return { state: currentState, events };
      }

      // RULE 6: T1 HIT ONLY (Lock 60% Lot 1 at limit, arm BE)
      if (currentState.status === 'ACTIVE' && bar.high >= plan.t1Price) {
        const t1Price = plan.t1Price; // Exact limit fill (0 slippage)
        const sellFees = computeLegFees('SELL', t1Price * plan.lot1Qty, schedule, true);
        const ev: FillEvent = {
          ruleId: 'T1_LIMIT',
          date: bar.date,
          barIndex,
          side: 'SELL',
          qty: plan.lot1Qty,
          price: t1Price,
          slippageBps: 0,
          fees: sellFees,
          dpApplied: true,
          netProceedsRupees: Number((t1Price * plan.lot1Qty - sellFees.totalFees).toFixed(2)),
        };
        events.push(ev);
        currentState.history.push(ev);

        currentState.activeQty = plan.runnerQty;
        currentState.status = 'LOT1_CLOSED_RUNNER_ACTIVE';
        currentState.lot1ExitedDate = bar.date;
        currentState.isBreakevenArmed = true;
        currentState.currentStop = Math.max(currentState.currentStop, plan.breakevenStop);

        // Same-Bar Pessimistic Retracement Check:
        if (bar.low <= currentState.currentStop) {
          const bePrice = Number((currentState.currentStop * (1 - slipFraction)).toFixed(2));
          // Same day sell: no 2nd DP
          const beFees = computeLegFees('SELL', bePrice * plan.runnerQty, schedule, false);
          const beEv: FillEvent = {
            ruleId: 'BE_SAME_BAR_PESSIMISTIC',
            date: bar.date,
            barIndex,
            side: 'SELL',
            qty: plan.runnerQty,
            price: bePrice,
            slippageBps: slipBps,
            fees: beFees,
            dpApplied: false,
            netProceedsRupees: Number((bePrice * plan.runnerQty - beFees.totalFees).toFixed(2)),
          };
          events.push(beEv);
          currentState.history.push(beEv);
          currentState.activeQty = 0;
          currentState.status = 'CLOSED';
          currentState.terminalReason = 'BE_SAME_BAR_PESSIMISTIC';
          return { state: currentState, events };
        }
      }

      // RULE 7: TRAIL EXITS & TIME STOPS (Close-anchored, effective for runner)
      if (currentState.status === 'LOT1_CLOSED_RUNNER_ACTIVE' || currentState.status === 'ACTIVE') {
        // (a) Resting Limit Exit (5SMA_PRIOR for H1)
        if (plan.trailSpec.kind === 'LIMIT' && plan.trailSpec.type === '5SMA_PRIOR' && priorLevels.sma5Prior !== null) {
          if (bar.high >= priorLevels.sma5Prior) {
            const exitPrice = priorLevels.sma5Prior; // Limit fill (0 slip)
            const isSameDay = currentState.lot1ExitedDate === bar.date;
            const applyDp = !isSameDay;
            const sellFees = computeLegFees('SELL', exitPrice * currentState.activeQty, schedule, applyDp);
            const ev: FillEvent = {
              ruleId: 'TRAIL_LIMIT_5SMA',
              date: bar.date,
              barIndex,
              side: 'SELL',
              qty: currentState.activeQty,
              price: exitPrice,
              slippageBps: 0,
              fees: sellFees,
              dpApplied: applyDp,
              netProceedsRupees: Number((exitPrice * currentState.activeQty - sellFees.totalFees).toFixed(2)),
            };
            events.push(ev);
            currentState.history.push(ev);
            currentState.activeQty = 0;
            currentState.status = 'CLOSED';
            currentState.terminalReason = 'TRAIL_LIMIT_5SMA';
            return { state: currentState, events };
          }
        }

        // (b) Chandelier Stop Touch
        if (plan.trailSpec.type === 'CHANDELIER_3ATR' && priorLevels.atr14Prior !== null) {
          const chandelierLevel = floorToTick(currentState.highestCloseSinceEntry - (plan.trailSpec.multiplier ?? 3.0) * priorLevels.atr14Prior, 0.05);
          if (chandelierLevel > currentState.currentStop) {
            currentState.currentStop = chandelierLevel;
          }
          if (bar.low <= currentState.currentStop) {
            const exitPrice = Number((currentState.currentStop * (1 - slipFraction)).toFixed(2));
            const isSameDay = currentState.lot1ExitedDate === bar.date;
            const applyDp = !isSameDay;
            const sellFees = computeLegFees('SELL', exitPrice * currentState.activeQty, schedule, applyDp);
            const ev: FillEvent = {
              ruleId: 'TRAIL_CHANDELIER_TOUCH',
              date: bar.date,
              barIndex,
              side: 'SELL',
              qty: currentState.activeQty,
              price: exitPrice,
              slippageBps: slipBps,
              fees: sellFees,
              dpApplied: applyDp,
              netProceedsRupees: Number((exitPrice * currentState.activeQty - sellFees.totalFees).toFixed(2)),
            };
            events.push(ev);
            currentState.history.push(ev);
            currentState.activeQty = 0;
            currentState.status = 'CLOSED';
            currentState.terminalReason = 'TRAIL_CHANDELIER_TOUCH';
            return { state: currentState, events };
          }
        }

        // (c) Time Stop
        if (currentState.barsSinceEntry >= plan.timeStopBars) {
          // Next open fill will be triggered or exit on open
          currentState.status = 'CLOSED';
          currentState.terminalReason = 'TIME_STOP_NEXT_OPEN';
          const exitPrice = Number((bar.close * (1 - slipFraction)).toFixed(2));
          const isSameDay = currentState.lot1ExitedDate === bar.date;
          const applyDp = !isSameDay;
          const sellFees = computeLegFees('SELL', exitPrice * currentState.activeQty, schedule, applyDp);
          const ev: FillEvent = {
            ruleId: 'TIME_STOP_NEXT_OPEN',
            date: bar.date,
            barIndex,
            side: 'SELL',
            qty: currentState.activeQty,
            price: exitPrice,
            slippageBps: slipBps,
            fees: sellFees,
            dpApplied: applyDp,
            netProceedsRupees: Number((exitPrice * currentState.activeQty - sellFees.totalFees).toFixed(2)),
          };
          events.push(ev);
          currentState.history.push(ev);
          currentState.activeQty = 0;
          return { state: currentState, events };
        }
      }
    }

    return { state: currentState, events };
  }
}
