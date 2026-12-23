/**
 * STOCKINSIGHT Institutional Portfolio Engine
 * Computes Capital-Weighted Quality Scores, Sector Concentration Guards,
 * Dynamic Stop-Loss Breaches, and Accrual Trap Flags.
 */

import { StockInsightEvaluation } from '../types/engine';
import {
  Holding,
  HoldingActionBadge,
  HoldingAssetType,
  HoldingWithEvaluation,
  PortfolioRiskAnalytics,
  SectorConcentration,
} from '../types/portfolio';
import { SCORING_CONFIG, WeightingMode, computeWeightedScore } from '../config/scoringConfig';

/**
 * Normalizes sector strings to canonical names across case, spacing, and punctuation variations.
 */
export function normalizeSectorName(rawSector?: string): string {
  if (!rawSector) return 'Other';
  const clean = rawSector.trim().replace(/\s+/g, ' ');
  const upper = clean.toUpperCase();

  // Canonicalize Banking - Private variations
  if (
    upper === 'BANKING - PRIVATE' ||
    upper === 'PRIVATE BANK' ||
    upper === 'PRIVATE BANKING' ||
    upper.startsWith('BANKING - PRIVATE') ||
    upper === 'BANKING-PRIVATE'
  ) {
    return 'Banking - Private';
  }
  // Canonicalize Banking - Public variations
  if (
    upper === 'BANKING - PUBLIC' ||
    upper === 'PUBLIC BANK' ||
    upper === 'PUBLIC BANKING' ||
    upper.startsWith('BANKING - PUBLIC') ||
    upper === 'BANKING - PSU' ||
    upper === 'BANKING-PUBLIC'
  ) {
    return 'Banking - Public';
  }
  if (upper === 'BANKING - SMALL FINANCE BANK' || upper === 'SMALL FINANCE BANK') {
    return 'Banking - Small Finance Bank';
  }
  // Information Technology (preserve bare 'IT' for backwards compatibility)
  if (
    upper === 'TECH' ||
    upper === 'SOFTWARE' ||
    upper === 'IT SERVICES' ||
    upper === 'IT - SOFTWARE' ||
    upper === 'IT & SOFTWARE' ||
    upper.startsWith('IT SERVICES') ||
    upper === 'INFORMATION TECHNOLOGY'
  ) {
    return 'Information Technology';
  }
  // Pharmaceuticals & Healthcare (preserve bare 'PHARMA' for backwards compatibility)
  if (
    upper === 'PHARMACEUTICALS' ||
    upper === 'HEALTHCARE' ||
    upper === 'HEALTH CARE' ||
    upper.startsWith('PHARMACEUTICALS')
  ) {
    return 'Pharmaceuticals & Healthcare';
  }
  // Automobiles & Auto Ancillaries
  if (
    upper === 'AUTO' ||
    upper === 'AUTOMOBILE' ||
    upper === 'AUTOMOBILES' ||
    upper.startsWith('AUTOMOBILE ') ||
    upper.startsWith('AUTOMOBILES -') ||
    upper.startsWith('AUTO ANCILLAR') ||
    upper === 'AUTO COMPONENTS'
  ) {
    return 'Automobiles & Auto Ancillaries';
  }
  // FMCG & Consumer Staples
  if (
    upper === 'FMCG' ||
    upper === 'CONSUMER STAPLES' ||
    upper === 'FAST MOVING CONSUMER GOODS' ||
    upper.startsWith('FMCG -')
  ) {
    return 'FMCG';
  }
  // Metals & Mining
  if (upper === 'METALS' || upper === 'MINING' || upper.startsWith('METALS & MINING')) {
    return 'Metals & Mining';
  }
  // Oil & Gas
  if (upper === 'OIL & GAS' || upper === 'OIL AND GAS' || upper.startsWith('OIL & GAS -')) {
    return 'Oil & Gas';
  }
  // Power & Utilities
  if (upper === 'POWER' || upper === 'UTILITIES' || upper.startsWith('POWER -')) {
    return 'Power & Utilities';
  }
  // Capital Goods
  if (upper === 'CAPITAL GOODS' || upper.startsWith('CAPITAL GOODS -')) {
    return 'Capital Goods';
  }

  return clean;
}

/**
 * Single source of truth for identifying ETFs across holdings and evaluations.
 */
export function isHoldingEtf(holding: Holding, evaluation?: StockInsightEvaluation): boolean {
  const sym = holding.symbol.toUpperCase();
  const isin = (holding.isin || evaluation?.isin || '').toUpperCase();
  const sec = (holding.sector || evaluation?.sectorName || '').toLowerCase();
  return (
    evaluation?.sector === 'ETF' ||
    holding.sector === 'ETF' ||
    isin.startsWith('INF') ||
    sec.includes('exchange traded fund') ||
    sym.endsWith('BEES') ||
    sym.endsWith('ETF') ||
    evaluation?.instrumentType === 'ETF'
  );
}

export class PortfolioEngine {
  /**
   * Analyzes an array of portfolio holdings against their quantitative evaluations.
   */
  public static analyze(
    holdings: Holding[],
    evaluations: Map<string, StockInsightEvaluation>
  ): { items: HoldingWithEvaluation[]; analytics: PortfolioRiskAnalytics } {
    let totalInvested = 0;
    let resolvedInvested = 0;
    let totalCurrentValue = 0;
    let totalDayPnl = 0;
    let resolvedCount = 0;

    const sectorValueMap = new Map<string, { invested: number; current: number }>();

    // 1. Process each holding
    const items: HoldingWithEvaluation[] = holdings.map((holding) => {
      const symUpper = holding.symbol.toUpperCase();
      const isinUpper = holding.isin ? holding.isin.toUpperCase() : '';
      const evaluation =
        evaluations.get(symUpper) ||
        (isinUpper ? evaluations.get(isinUpper) : undefined) ||
        Array.from(evaluations.values()).find(
          (e) =>
            e.tradingSymbol.toUpperCase() === symUpper ||
            (isinUpper && e.isin?.toUpperCase() === isinUpper)
        );

      let quoteStatus: import('../types/portfolio').QuoteStatus = 'PENDING';
      let currentLtp: number | null = null;

      if (evaluation) {
        if (
          evaluation.execution.ltp &&
          evaluation.execution.ltp > 0 &&
          Number.isFinite(evaluation.execution.ltp) &&
          evaluation.dataSource !== 'DATA_UNAVAILABLE' &&
          evaluation.dataSource !== 'UPSTOX_DATA_ERROR'
        ) {
          quoteStatus = 'RESOLVED';
          currentLtp = evaluation.execution.ltp;
        } else {
          quoteStatus = 'UNAVAILABLE';
          currentLtp = null;
        }
      } else {
        quoteStatus = 'PENDING';
        currentLtp = null;
      }

      const investedValue = holding.quantity * holding.averageBuyPrice;
      const currentValue = currentLtp !== null ? holding.quantity * currentLtp : null;
      const pnl = currentValue !== null ? currentValue - investedValue : null;
      const pnlPercentage =
        pnl !== null && investedValue > 0 ? (pnl / investedValue) * 100 : null;

      // Net change for today from provider-backed evaluation
      const hasValidNetChange =
        quoteStatus === 'RESOLVED' &&
        evaluation !== undefined &&
        evaluation !== null &&
        typeof evaluation.netChange === 'number' &&
        Number.isFinite(evaluation.netChange);

      const netChange = hasValidNetChange ? evaluation.netChange! : null;
      const dayChange =
        netChange !== null && Number.isFinite(holding.quantity)
          ? netChange * holding.quantity
          : null;
      const dayChangePercentage =
        quoteStatus === 'RESOLVED' &&
        evaluation !== undefined &&
        evaluation !== null &&
        typeof evaluation.netChangePct === 'number' &&
        Number.isFinite(evaluation.netChangePct)
          ? evaluation.netChangePct
          : null;

      totalInvested += investedValue;
      if (currentValue !== null && currentLtp !== null) {
        totalCurrentValue += currentValue;
        resolvedInvested += investedValue;
        if (dayChange !== null && Number.isFinite(dayChange)) {
          totalDayPnl += dayChange;
        }
        resolvedCount++;
      }

      // Sector aggregation
      const sector = normalizeSectorName(holding.sector || evaluation?.sectorName || 'Other');
      const existing = sectorValueMap.get(sector) || { invested: 0, current: 0 };
      sectorValueMap.set(sector, {
        invested: existing.invested + investedValue,
        current: existing.current + (currentValue ?? 0),
      });

      const fundamentalScore = evaluation?.fundamentalScore ?? null;
      const technicalScore = evaluation?.technicalScore ?? null;

      const isEtf = isHoldingEtf(holding, evaluation);
      const isFinancial =
        !isEtf &&
        (evaluation?.sector === 'COMMERCIAL_BANK' || evaluation?.sector === 'NBFC_HFC');

      const assetType: HoldingAssetType = isEtf
        ? 'HEDGE_ETF'
        : isFinancial
        ? 'BANK_NBFC'
        : 'EQUITY';

      const weightingMode: WeightingMode = isEtf
        ? 'ETF_TREND_ONLY'
        : SCORING_CONFIG.portfolioWeightingMode;

      // ETFs are excluded from equity composite health scoring; trend score kept separately for info only
      const etfTrendScore = isEtf && technicalScore !== null
        ? Math.min(100, Math.round(technicalScore * 2))
        : null;

      const effectiveCoreScore = isEtf
        ? null
        : fundamentalScore !== null && technicalScore !== null
        ? computeWeightedScore(fundamentalScore, technicalScore, weightingMode)
        : (evaluation?.coreScore ?? null);

      const fundamentalFloorFailed =
        !isEtf &&
        fundamentalScore !== null &&
        fundamentalScore < SCORING_CONFIG.fundamentalFloorPts;

      const dipAccumulate =
        !isEtf &&
        fundamentalScore !== null &&
        technicalScore !== null &&
        fundamentalScore >= SCORING_CONFIG.dipAccumulateMinFundPts &&
        technicalScore < SCORING_CONFIG.dipAccumulateMaxTechPts;

      // Surface Safety Gate Red Flags regardless of current P&L (Equities only)
      const safetyRedFlags: string[] = [];
      if (!isEtf && evaluation?.safety) {
        if (!isFinancial && evaluation.safety.cashDivergenceRedFlag) {
          safetyRedFlags.push('Cash Divergence (3Y CFO ≤ 0)');
        }
        if (evaluation.safety.promoterPledgeRedFlag) {
          const pct = evaluation.safety.promoterPledgePct;
          safetyRedFlags.push(
            pct !== undefined && Number.isFinite(pct)
              ? `High Pledge (${pct.toFixed(1)}%)`
              : 'High Pledge (>20%)'
          );
        }
        if (evaluation.safety.earningsShockRedFlag) {
          const yoy = evaluation.safety.latestQuarterlyNetProfitYoY;
          safetyRedFlags.push(
            yoy !== null && yoy !== undefined && Number.isFinite(yoy)
              ? `Earnings Shock (${yoy.toFixed(1)}% YoY)`
              : 'Earnings Shock (PAT YoY < -40%)'
          );
        }
      }

      const zone: import('../types/engine').DecisionZone | 'UNKNOWN' = isEtf
        ? 'HOLD'
        : !evaluation
        ? 'UNKNOWN'
        : evaluation.integrity.status === 'QUARANTINED'
        ? (effectiveCoreScore !== null && effectiveCoreScore < SCORING_CONFIG.holdThreshold ? 'CAUTION' : 'HOLD')
        : safetyRedFlags.length > 0
        ? (effectiveCoreScore !== null && effectiveCoreScore < SCORING_CONFIG.holdThreshold ? 'CAUTION' : 'HOLD')
        : effectiveCoreScore === null
        ? evaluation.zone
        : effectiveCoreScore >= SCORING_CONFIG.favorableThreshold && !fundamentalFloorFailed
        ? 'FAVORABLE'
        : effectiveCoreScore >= SCORING_CONFIG.holdThreshold
        ? 'HOLD'
        : 'CAUTION';

      // Layer 4 Stop Loss
      const stopLoss = evaluation?.execution.stopLoss ?? null;
      const stopBreached = currentLtp !== null && stopLoss !== null ? currentLtp < stopLoss : false;

      // High-gain with weak fundamental score:
      // Label lenders honestly as LOW_QUALITY_GAINER (never false cash-flow accrual trap).
      const isLowQualityGainer =
        !isEtf &&
        pnlPercentage !== null &&
        pnlPercentage > SCORING_CONFIG.lowQualityGainerMinPnlPct &&
        fundamentalScore !== null &&
        fundamentalScore < SCORING_CONFIG.lowQualityGainerMaxFundPts;

      const accrualTrapGain = isLowQualityGainer;

      const scoreFlags: string[] = [];
      if (isEtf) scoreFlags.push('HEDGE_ETF');
      if (dipAccumulate) scoreFlags.push('DIP_ACCUMULATE');
      if (fundamentalFloorFailed) scoreFlags.push('FUND_FLOOR_BELOW_50');
      if (isLowQualityGainer) {
        scoreFlags.push(isFinancial ? 'LOW_QUALITY_GAINER' : 'ACCRUAL_TRAP_GAIN');
      }
      if (safetyRedFlags.length > 0) {
        scoreFlags.push(...safetyRedFlags);
      }

      // Action Badge Resolution
      let actionBadge: HoldingActionBadge = 'HOLD';
      let actionExplanation = 'Hold position within risk corridor.';

      if (quoteStatus === 'PENDING') {
        actionBadge = 'HOLD';
        actionExplanation = 'Evaluating market data...';
      } else if (quoteStatus === 'UNAVAILABLE') {
        actionBadge = 'CAUTION';
        actionExplanation = 'Market quote unavailable for position.';
      } else if (evaluation?.integrity.status === 'QUARANTINED') {
        actionBadge = 'QUARANTINED';
        actionExplanation = 'Forensic integrity failure: Data quarantined.';
      } else if (stopBreached) {
        actionBadge = 'EXIT_BREACHED';
        actionExplanation = `LTP (₹${currentLtp?.toFixed(2)}) breached dynamic stop (₹${stopLoss?.toFixed(2)}).`;
      } else if (accrualTrapGain) {
        actionBadge = 'HARVEST_PROFIT_ACCRUAL_TRAP';
        actionExplanation = `Optical gain (+${pnlPercentage?.toFixed(1)}%) supported by low fundamental score (${fundamentalScore}/50). Harvest profit.`;
      } else if (safetyRedFlags.length > 0) {
        actionBadge = 'CAUTION';
        actionExplanation = `Safety gate triggered: ${safetyRedFlags.join(', ')}.`;
      } else if (evaluation?.execution.status === 'READY_TO_BUY' && zone === 'FAVORABLE') {
        actionBadge = 'READY_TO_BUY';
        actionExplanation = 'Favorable score within execution corridor. Room to accumulate.';
      } else if (zone === 'CAUTION') {
        actionBadge = 'CAUTION';
        actionExplanation = 'Caution zone: Underperforming technicals or elevated fundamental risks.';
      }

      return {
        holding,
        quoteStatus,
        currentLtp,
        investedValue,
        currentValue,
        pnl,
        pnlPercentage,
        dayChange,
        dayChangePercentage,
        coreScore: effectiveCoreScore,
        fundamentalScore,
        technicalScore,
        etfTrendScore,
        assetType,
        weightingMode,
        scoreFlags,
        dipAccumulate,
        zone,
        stopLoss,
        stopBreached,
        accrualTrapGain,
        safetyRedFlags,
        actionBadge,
        actionExplanation,
        evaluation,
      };
    });

    // 2. Active Holdings & Capital-Weighted Quality Score
    // Active holdings have quantity > 0
    const activeItems = items.filter((item) => Number.isFinite(item.holding.quantity) && item.holding.quantity > 0);
    const activeHoldingsCount = activeItems.length;

    // Portfolio Score = SUM(CoreScore_i * (CurrentValue_i / TotalPortfolioValue))
    let capitalWeightedScore = 0;
    let scoreCoveragePct = 0;
    let liveFundCount = 0;
    let partialFundCount = 0;
    let fallbackFundCount = 0;

    if (totalCurrentValue > 0) {
      let evaluatedCurrentValue = 0;
      let weightedSum = 0;

      activeItems.forEach((item) => {
        const fs = item.evaluation?.fundamentalStatus;
        if (fs === 'LIVE') liveFundCount++;
        else if (fs === 'PARTIAL') partialFundCount++;
        else if (fs === 'FALLBACK') fallbackFundCount++;

        if (item.coreScore !== null && item.currentValue !== null && item.currentValue > 0 && item.assetType !== 'HEDGE_ETF') {
          weightedSum += item.coreScore * item.currentValue;
          evaluatedCurrentValue += item.currentValue;
        }
      });

      const equityTotalValue = activeItems
        .filter((i) => i.assetType !== 'HEDGE_ETF' && i.currentValue !== null)
        .reduce((sum, i) => sum + (i.currentValue ?? 0), 0);

      capitalWeightedScore =
        evaluatedCurrentValue > 0 ? Number((weightedSum / evaluatedCurrentValue).toFixed(1)) : 0;
      scoreCoveragePct =
        equityTotalValue > 0
          ? Number(Math.min(100, (evaluatedCurrentValue / equityTotalValue) * 100).toFixed(1))
          : 0;
    }

    // 3. Sector Concentration Analysis (> 25% flags HIGH_SECTOR_CONCENTRATION)
    // Dual Metrics: investedPercentage (cost-basis) and currentPercentage (market-value)
    const sectorConcentrations: SectorConcentration[] = [];
    let hasHighSectorConcentration = false;

    sectorValueMap.forEach((val, sectorName) => {
      const investedPercentage =
        totalInvested > 0 ? Number(((val.invested / totalInvested) * 100).toFixed(1)) : 0;
      const currentPercentage =
        totalCurrentValue > 0 ? Number(((val.current / totalCurrentValue) * 100).toFixed(1)) : 0;
      
      // percentageOfPortfolio reflects market exposure (or invested percentage if totalCurrentValue is 0)
      const percentageOfPortfolio = totalCurrentValue > 0 ? currentPercentage : investedPercentage;
      
      // Concentrated if either market value concentration > 25% or invested capital concentration > 25%
      const isConcentrated = currentPercentage > 25.0 || (totalCurrentValue === 0 && investedPercentage > 25.0);

      if (isConcentrated) {
        hasHighSectorConcentration = true;
      }

      sectorConcentrations.push({
        sectorName,
        investedValue: val.invested,
        currentValue: val.current,
        investedPercentage,
        currentPercentage,
        percentageOfPortfolio,
        isConcentrated,
      });
    });

    // Sort sector concentrations descending by market percentage (fallback to invested percentage)
    sectorConcentrations.sort((a, b) => b.percentageOfPortfolio - a.percentageOfPortfolio);

    // 4. Counts (Strictly across active positions for risk triggers and alerts)
    const stopBreachCount = activeItems.filter((i) => i.stopBreached).length;
    const accrualTrapCount = activeItems.filter((i) => i.accrualTrapGain).length;
    const safetyRedFlagCount = activeItems.filter(
      (i) => i.safetyRedFlags && i.safetyRedFlags.length > 0
    ).length;
    const quarantinedCount = activeItems.filter((i) => i.actionBadge === 'QUARANTINED').length;
    const cautionCount = activeItems.filter((i) => i.zone === 'CAUTION').length;
    const favorableCount = activeItems.filter((i) => i.zone === 'FAVORABLE').length;
    const holdCount = activeItems.filter((i) => i.zone === 'HOLD').length;

    const totalPnl = resolvedCount > 0 ? totalCurrentValue - resolvedInvested : 0;
    const totalPnlPercentage = resolvedInvested > 0 ? (totalPnl / resolvedInvested) * 100 : 0;
    const unquotedInvested = Math.max(0, totalInvested - resolvedInvested);
    const prevPortfolioValue = totalCurrentValue - totalDayPnl;
    const totalDayPnlPct = prevPortfolioValue > 0 ? (totalDayPnl / prevPortfolioValue) * 100 : 0;

    const analytics: PortfolioRiskAnalytics = {
      activeHoldingsCount,
      totalInvested,
      resolvedInvested,
      unquotedInvested,
      totalCurrentValue,
      totalPnl,
      totalPnlPercentage,
      totalDayPnl,
      totalDayPnlPct,
      capitalWeightedScore,
      scoreCoveragePct,
      liveFundCount,
      partialFundCount,
      fallbackFundCount,
      sectorConcentrations,
      hasHighSectorConcentration,
      stopBreachCount,
      accrualTrapCount,
      safetyRedFlagCount,
      quarantinedCount,
      cautionCount,
      favorableCount,
      holdCount,
    };

    return { items, analytics };
  }
}
