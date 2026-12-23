/**
 * Centralized Scoring & Weighting Configuration
 * Adjust horizon F/T weights and floor thresholds here without touching engine code.
 */

export type WeightingMode = 'LONG_70_30' | 'BALANCED_50_50' | 'SHORT_30_70' | 'ETF_TREND_ONLY';

export interface ScoringWeights {
  fundamental: number; // 0.0 - 1.0
  technical: number;   // 0.0 - 1.0
}

export const SCORING_CONFIG = {
  // Default weighting mode for Portfolio Hub (long-term core equity health)
  portfolioWeightingMode: 'LONG_70_30' as WeightingMode,

  // Default weighting mode for Swing Lab (short-to-medium tactical setups)
  swingWeightingMode: 'SHORT_30_70' as WeightingMode,

  weights: {
    LONG_70_30: { fundamental: 0.70, technical: 0.30 } as ScoringWeights,
    BALANCED_50_50: { fundamental: 0.50, technical: 0.50 } as ScoringWeights,
    SHORT_30_70: { fundamental: 0.30, technical: 0.70 } as ScoringWeights,
  },

  // Action & zone thresholds (on normalized 0-100 scale)
  favorableThreshold: 68,
  holdThreshold: 39,

  // Fundamental Floor: block FAVORABLE / READY_TO_BUY if F < 50% (25 / 50)
  fundamentalFloorPts: 25,

  // High-quality pullback opportunity badge: F >= 70% (35/50) and T < 40% (20/50)
  dipAccumulateMinFundPts: 35,
  dipAccumulateMaxTechPts: 20,

  // High gain with low fundamental score trigger
  lowQualityGainerMinPnlPct: 15.0,
  lowQualityGainerMaxFundPts: 25.0,
} as const;

export function computeWeightedScore(
  fundamentalScore: number,
  technicalScore: number,
  mode: WeightingMode
): number {
  const fPct = Math.max(0, Math.min(50, fundamentalScore)) * 2;
  const tPct = Math.max(0, Math.min(50, technicalScore)) * 2;
  if (mode === 'ETF_TREND_ONLY') {
    return Math.round(tPct);
  }
  const w = SCORING_CONFIG.weights[mode];
  return Math.round(Math.max(0, Math.min(100, fPct * w.fundamental + tPct * w.technical)));
}
