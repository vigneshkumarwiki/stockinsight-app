import React, { useMemo } from 'react';
import { DecisionZone, FactorScore } from '../types/engine';
import { CheckCircle2, AlertTriangle, AlertOctagon, TrendingUp, Landmark } from 'lucide-react';
import { SCORING_CONFIG, computeWeightedScore } from '../config/scoringConfig';

interface ScoreGaugeProps {
  coreScore: number;
  fundamentalScore: number;
  technicalScore: number;
  zone: DecisionZone;
  zoneReason?: string;
  floorFailed: boolean;
  isEtf?: boolean;
  fundamentalStatus?: import('../types/engine').FundamentalDataStatus;
  technicalStatus?: 'LIVE' | 'UNAVAILABLE';
  dataSourceError?: string;
  priority?: string;
  archetype?: string;
  archetypeDescription?: string;
  fundamentalFactors?: FactorScore[];
}

const formatArchetype = (arch: string): string => {
  const map: Record<string, string> = {
    ALIGNED_HIGH_QUALITY: 'Market Leader',
    CONSTRUCTIVE_QUALITY: 'Constructive Growth',
    CONSTRUCTIVE_EXPANSION: 'Constructive Growth',
    CONSOLIDATING_QUALITY: 'Consolidating Base',
    STABLE_CONSOLIDATION: 'Consolidating Base',
    QUALITY_IN_PULLBACK: 'Pullback in Uptrend',
    DETERIORATING_STRUCTURE: 'Deteriorating Structure',
    ALIGNED_WEAKNESS: 'Deteriorating Structure',
    LOW_QUALITY_MOMENTUM: 'Speculative Momentum',
    TECHNICAL_LEAD_STRONG: 'Technical Leader',
    ETF_CORE: 'ETF Asset',
  };
  return map[arch] || arch.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, l => l.toUpperCase());
};

export const ScoreGauge: React.FC<ScoreGaugeProps> = ({
  coreScore,
  fundamentalScore,
  technicalScore,
  zone,
  zoneReason,
  floorFailed,
  isEtf = false,
  fundamentalStatus,
  technicalStatus,
  dataSourceError,
  priority,
  archetype,
  archetypeDescription,
  fundamentalFactors,
}) => {
  const isFundUnavailable = fundamentalStatus === 'UNAVAILABLE';
  const isTechUnavailable = technicalStatus === 'UNAVAILABLE';
  const isScoreUnavailable = isTechUnavailable || (!isEtf && isFundUnavailable);

  // Match Portfolio Hub's centralized weighting (LONG_70_30 for equities, ETF_TREND_ONLY for ETFs)
  const activeWeightMode = isEtf ? 'ETF_TREND_ONLY' : SCORING_CONFIG.portfolioWeightingMode;
  const displayScore = isEtf
    ? Math.min(100, Math.round(technicalScore * 2))
    : !isFundUnavailable && !isTechUnavailable
    ? computeWeightedScore(fundamentalScore, technicalScore, activeWeightMode)
    : coreScore;
  const isDipAccumulate =
    !isEtf &&
    !isFundUnavailable &&
    !isTechUnavailable &&
    fundamentalScore >= SCORING_CONFIG.dipAccumulateMinFundPts &&
    technicalScore < SCORING_CONFIG.dipAccumulateMaxTechPts;
  const isSafetyCapped = Boolean(
    zoneReason &&
      (zoneReason.includes('INSTITUTIONAL_SAFETY_GATE') ||
        zoneReason.includes('QUARANTINED') ||
        zoneReason.includes('PROMOTER_PLEDGE') ||
        zoneReason.includes('EARNINGS_SHOCK') ||
        zoneReason.includes('CASH_DIVERGENCE'))
  );
  const displayZone: DecisionZone = isEtf
    ? zone
    : isFundUnavailable || isTechUnavailable
    ? zone
    : isSafetyCapped
    ? (displayScore < SCORING_CONFIG.holdThreshold ? 'CAUTION' : 'HOLD')
    : displayScore >= SCORING_CONFIG.favorableThreshold && fundamentalScore >= SCORING_CONFIG.fundamentalFloorPts
    ? 'FAVORABLE'
    : displayScore >= SCORING_CONFIG.holdThreshold
    ? 'HOLD'
    : 'CAUTION';
  const displayReason = zoneReason;

  const zeroDragFactors = useMemo(() => {
    if (!floorFailed && fundamentalScore >= 25) return [];
    return (fundamentalFactors || [])
      .filter((f) => f.weight > 0 && f.score === 0 && f.state !== 'NOT_APPLICABLE' && f.state !== 'MISSING')
      .slice(0, 2)
      .map((f) => {
        const cleanName = f.name.replace(/\(.*?\)/g, '').trim();
        return `${cleanName} (0/${f.weight})`;
      });
  }, [floorFailed, fundamentalScore, fundamentalFactors]);

  const getZoneStyle = (z: DecisionZone) => {
    switch (z) {
      case 'FAVORABLE':
        return {
          bg: 'bg-emerald-500/10',
          border: 'border-emerald-500/30',
          text: 'text-emerald-400',
          badgeBg: 'bg-emerald-500',
          icon: CheckCircle2,
          label: 'FAVORABLE',
        };
      case 'HOLD':
        return {
          bg: 'bg-amber-500/10',
          border: 'border-amber-500/30',
          text: 'text-amber-400',
          badgeBg: 'bg-amber-500',
          icon: AlertTriangle,
          label: 'HOLD',
        };
      case 'CAUTION':
      default:
        return {
          bg: 'bg-rose-500/10',
          border: 'border-rose-500/30',
          text: 'text-rose-400',
          badgeBg: 'bg-rose-500',
          icon: AlertOctagon,
          label: 'CAUTION',
        };
    }
  };

  // Dynamic Comprehensive Explanation
  const getEvaluationContextMessage = () => {
    if (isScoreUnavailable) {
      return 'Quantitative score is unavailable due to missing or unverified upstream market/fundamental statements.';
    }

    const fPct = Math.max(0, Math.min(50, fundamentalScore)) * 2;
    const tPct = Math.max(0, Math.min(50, technicalScore)) * 2;
    const wFund = SCORING_CONFIG.weights.LONG_70_30.fundamental;
    const wTech = SCORING_CONFIG.weights.LONG_70_30.technical;
    const fWeighted = fPct * wFund;
    const tWeighted = tPct * wTech;

    const fundFormatted = isEtf
      ? 'Fundamental N/A (ETF)'
      : isFundUnavailable
      ? 'Fundamental Unavailable'
      : `70% × ${fPct.toFixed(0)}% F = ${fWeighted.toFixed(1)}`;

    const techFormatted = isTechUnavailable
      ? 'Technical Unavailable'
      : isEtf
      ? `${technicalScore.toFixed(1)}/50 × 2 Technical`
      : `30% × ${tPct.toFixed(0)}% T = ${tWeighted.toFixed(1)}`;

    // 1. Safety Gate / Quarantine Triggered
    if (zoneReason?.includes('INSTITUTIONAL_SAFETY_GATE') || zoneReason?.includes('QUARANTINED') || zoneReason?.includes('PROMOTER_PLEDGE')) {
      return `Overall Health: ${displayScore.toFixed(1)}/100 (${fundFormatted} + ${techFormatted}). Status is capped at HOLD due to an active safety guardrail (${zoneReason}). Recommendation: Avoid adding new shares until the safety flag clears.`;
    }

    // 2. Fundamental Floor Failed (Score >= 68 or high technical momentum but Fundamental < 25)
    if (floorFailed || (displayScore >= 68 && fundamentalScore < 25 && !isEtf && !isFundUnavailable)) {
      return `Overall Health: ${displayScore.toFixed(1)}/100 (${fundFormatted} + ${techFormatted}). Technical price momentum is high (${technicalScore.toFixed(1)}/50), but Fundamental Health is ${fundamentalScore.toFixed(1)}/50, which fails our 25/50 financial safety floor. Status: HOLD (Do not chase low-quality momentum).`;
    }

    // 3. FAVORABLE Zone (Score >= 68 and Fund >= 25)
    if (displayZone === 'FAVORABLE') {
      return `Overall Health: ${displayScore.toFixed(1)}/100 (${fundFormatted} + ${techFormatted}). Strong company balance sheet (≥25/50) combined with powerful institutional uptrend. Status: FAVORABLE (Suitable for portfolio holding and swing trade entries).`;
    }

    // 4. HOLD Zone (39 <= CoreScore < 68)
    if (displayZone === 'HOLD') {
      if (technicalScore >= 34 && fundamentalScore < 25 && !isEtf && !isFundUnavailable) {
        return `Overall Health: ${displayScore.toFixed(1)}/100 (${fundFormatted} + ${techFormatted}). Momentum is strong (${technicalScore.toFixed(1)}/50), but financial fundamentals (${fundamentalScore.toFixed(1)}/50) remain below the 25/50 safety line. Status: HOLD (Wait for fundamental improvement).`;
      }
      return `Overall Health: ${displayScore.toFixed(1)}/100 (${fundFormatted} + ${techFormatted}). Stock is in a neutral consolidation range (39–67 corridor). Status: HOLD (Keep existing shares or wait for a clear breakout/dip setup).`;
    }

    // 5. CAUTION Zone (< 39)
    if (isEtf) {
      return `ETF Trend Score: ${displayScore.toFixed(1)}/100 (${techFormatted}). Trend is below the 39.0 threshold due to weak price action. Excluded from equity fundamental scoring and Portfolio Hub health score.`;
    }
    return `Overall Health: ${displayScore.toFixed(1)}/100 (${fundFormatted} + ${techFormatted}). Score is below the 39.0 threshold due to weak financials, debt drag, or downward price action. Status: CAUTION (Protect capital; avoid new purchases).`;
  };

  const zoneStyle = getZoneStyle(displayZone);
  const ZoneIcon = zoneStyle.icon;
  const evaluationMessage = getEvaluationContextMessage();

  return (
    <div className="rounded-xl border border-terminal-border bg-terminal-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-terminal-border/70 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span
              className="text-xs font-semibold uppercase tracking-wider text-slate-400 font-mono"
              title={isEtf ? 'Commodity/Index ETF — trend score only (excluded from equity health score)' : 'Combined score using Portfolio Hub 70/30 weighting (70% Fundamental + 30% Technical)'}
            >
              {isEtf ? 'ETF Trend Score (HEDGE_ETF)' : 'Overall Quantitative Score'}
            </span>
          </div>
          <div className="flex items-baseline gap-3 mt-1">
            <span className="text-4xl font-extrabold font-mono text-white tabular-nums tracking-tight">
              {isScoreUnavailable ? '—' : displayScore.toFixed(1)}
            </span>
            <span className="text-sm font-semibold text-slate-500">/ 100</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-sans mt-0.5">
            <span>
              {isEtf
                ? 'Technical Trend Only • Excluded from Equity Health'
                : '70% Fundamental Strength + 30% Price Trend (Portfolio Core)'}
            </span>
            {isDipAccumulate && (
              <span className="rounded border border-cyan-500/40 bg-cyan-950/40 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-cyan-300">
                DIP / ACCUMULATE
              </span>
            )}
          </div>
        </div>

        {/* Zone Badge */}
        <div className="flex flex-wrap items-center gap-3">
          {isScoreUnavailable ? (
            <div className="flex items-center gap-2 rounded-lg border px-4 py-2 bg-slate-800/40 border-slate-700/50">
              <AlertOctagon className="h-5 w-5 text-slate-400" />
              <div>
                <div className="text-sm font-extrabold tracking-wide text-slate-300">
                  DATA UNAVAILABLE
                </div>
                <div className="text-[11px] text-slate-400 max-w-xs">
                  {dataSourceError || 'Required market or fundamental inputs unavailable'}
                </div>
              </div>
            </div>
          ) : (
            <div className={`flex items-center gap-2 rounded-lg border px-4 py-2 ${zoneStyle.bg} ${zoneStyle.border}`}>
              <ZoneIcon className={`h-5 w-5 ${zoneStyle.text}`} />
              <div>
                <div className={`text-sm font-extrabold tracking-wide ${zoneStyle.text}`}>
                  {zoneStyle.label}
                </div>
                <div className="text-[11px] text-slate-400">
                  {displayZone === 'FAVORABLE'
                    ? 'High Quality & Uptrend (Green Light)'
                    : displayZone === 'HOLD'
                    ? 'Neutral / Wait for Setup (Yellow Light)'
                    : 'High Risk / Protect Capital (Red Light)'}
                </div>
              </div>
            </div>
          )}

          {archetype && (
            <div
              className="flex items-center gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2"
              title={archetypeDescription || `Profile: ${formatArchetype(archetype)}`}
            >
              <div>
                <span className="text-xs font-bold tracking-tight text-indigo-200">
                  {formatArchetype(archetype)}
                </span>
                <div className="text-[11px] text-slate-400 font-sans whitespace-normal">
                  {archetypeDescription || 'Macro Relationship Profile'}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Dual Axis Progress Split */}
      <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Fundamental Axis (0-50) */}
        <div className="rounded-lg border border-terminal-border bg-terminal-bg p-4">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300" title="Audits balance sheet quality, debt levels, earnings growth, and capital efficiency">
              <Landmark className="h-4 w-4 text-cyan-400" />
              Fundamental Safety Score
            </span>
            <span className="font-mono font-bold text-cyan-400 tabular-nums">
              {isEtf ? (
                <span
                  className="text-amber-400 text-xs font-semibold cursor-help"
                  title="Fundamental analysis is not applicable to index/commodity ETFs. This score uses technical analysis only."
                >
                  NOT APPLICABLE (ETF)
                </span>
              ) : isFundUnavailable ? (
                <span className="text-amber-400 text-xs font-semibold uppercase">
                  UNAVAILABLE
                </span>
              ) : (
                <>
                  {fundamentalScore.toFixed(1)} <span className="text-slate-500 text-[11px]">/ 50</span>
                </>
              )}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all duration-500 ${isEtf || isFundUnavailable ? 'bg-amber-500/40' : 'bg-cyan-500'}`}
              style={{ width: isEtf ? '100%' : isFundUnavailable ? '0%' : `${Math.min(100, (fundamentalScore / 50) * 100)}%` }}
            />
          </div>
          <div className="mt-2 flex justify-between items-center text-[11px] text-slate-500 font-mono">
            <span>{isEtf ? 'Asset: ETF' : isFundUnavailable ? 'Status: UNAVAILABLE' : 'Safety Floor: 25.0'}</span>
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              <span className={isEtf ? 'text-amber-400 font-semibold cursor-help' : isFundUnavailable ? 'text-amber-400 font-semibold' : fundamentalScore >= 25 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'} title={isEtf ? 'Fundamental analysis is not applicable to index/commodity ETFs. This score uses technical analysis only.' : undefined}>
                {isEtf ? 'ETF — Technical-only score; Fundamental not applicable' : isFundUnavailable ? 'Fundamentals Unavailable' : fundamentalScore >= 25 ? 'Floor Passed (Safe)' : 'Floor Breached (High Drag)'}
              </span>
              {!isEtf && !isFundUnavailable && fundamentalScore < 25 && zeroDragFactors.length > 0 && (
                <span className="rounded bg-rose-500/15 border border-rose-500/30 px-1.5 py-0.2 text-[10px] font-mono text-rose-300 font-normal">
                  Top Drag: {zeroDragFactors.join(', ')}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Technical Axis (0-50) */}
        <div className="rounded-lg border border-terminal-border bg-terminal-bg p-4">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300" title="Audits moving averages, price trends, institutional volume, and market relative strength">
              <TrendingUp className="h-4 w-4 text-indigo-400" />
              Technical Trend Score
            </span>
            <span className="font-mono font-bold text-indigo-400 tabular-nums">
              {isTechUnavailable ? (
                <span className="text-amber-400 text-xs font-semibold uppercase">
                  UNAVAILABLE
                </span>
              ) : (
                <>
                  {technicalScore.toFixed(1)} <span className="text-slate-500 text-[11px]">/ 50</span>
                </>
              )}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all duration-500 ${isTechUnavailable ? 'bg-amber-500/40' : 'bg-indigo-500'}`}
              style={{ width: isTechUnavailable ? '0%' : `${Math.min(100, (technicalScore / 50) * 100)}%` }}
            />
          </div>
          <div className="mt-2 flex justify-between text-[11px] text-slate-500 font-mono">
            <span>Momentum Target: 34.0</span>
            <span className={technicalScore >= 34 ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
              {technicalScore >= 34 ? 'Strong Momentum (Uptrend)' : 'Neutral / Developing'}
            </span>
          </div>
        </div>
      </div>

      {/* Institutional Assessment Synthesis */}
      <div className={`mt-4 rounded-lg border px-4 py-3 text-xs ${isScoreUnavailable ? 'border-slate-700/40 bg-slate-800/20' : 'border-indigo-500/20 bg-indigo-500/5'}`}>
        <div className="flex items-center gap-2 mb-1">
          <div className="h-1.5 w-1.5 rounded-full bg-indigo-400 shrink-0" />
          <span className="font-semibold text-indigo-300 font-mono text-[11px] uppercase tracking-wide">
            What This Means For You (Plain-English Summary)
          </span>
        </div>
        <p className="text-slate-300 leading-relaxed font-sans text-xs">
          {evaluationMessage}
        </p>
      </div>
    </div>
  );
};
