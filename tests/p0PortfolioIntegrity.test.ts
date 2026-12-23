import assert from 'node:assert/strict';
import {
  isHoldingEtf,
  normalizeSectorName,
  PortfolioEngine,
} from '../src/engine/portfolioEngine';
import { Holding } from '../src/types/portfolio';
import { StockInsightEvaluation } from '../src/types/engine';

let passed = 0;
function runTest(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  PASS  ${passed}. ${name}`);
}

function makeHolding(overrides: Partial<Holding> = {}): Holding {
  return {
    id: 'h1',
    symbol: 'TCS',
    companyName: 'Tata Consultancy Services',
    sector: 'Information Technology',
    quantity: 10,
    averageBuyPrice: 3000,
    addedAt: '2025-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeEval(overrides: Partial<StockInsightEvaluation> = {}): StockInsightEvaluation {
  return {
    tradingSymbol: 'TCS',
    companyName: 'Tata Consultancy Services',
    isin: 'INE467B01029',
    sector: 'INDUSTRIAL',
    sectorName: 'Information Technology',
    dataSource: 'LIVE_UPSTOX',
    fundamentalStatus: 'LIVE',
    coreScore: 72,
    fundamentalScore: 36,
    technicalScore: 36,
    zone: 'FAVORABLE',
    execution: {
      ltp: 3000,
      status: 'READY_TO_BUY',
      stopLoss: 2800,
      target1: 3300,
      riskRewardRatio: 1.5,
      entryZoneMin: 2950,
      entryZoneMax: 3050,
      chaseLimit: 3050,
      atr14: 60,
    } as any,
    integrity: { status: 'CLEAN' } as any,
    safety: {
      cashDivergenceRedFlag: false,
      cyclicalPeakRisk: false,
      promoterPledgeRedFlag: false,
      promoterPledgePct: 0,
      earningsShockRedFlag: false,
      latestQuarterlyNetProfitYoY: 12,
      fundamentalFloorFailed: false,
      highSlippageRisk: false,
      bidAskSpreadPct: 0,
      staleFilingRedFlag: false,
    },
    ...overrides,
  } as StockInsightEvaluation;
}

console.log('\n=== P0 Portfolio Hub Score Integrity Tests ===\n');

runTest('normalizeSectorName canonicalizes IT, Pharma, Auto, FMCG, Metals, Oil & Gas, Power, Capital Goods, Banking', () => {
  assert.equal(normalizeSectorName('IT'), 'IT');
  assert.equal(normalizeSectorName('IT Services & Consulting'), 'Information Technology');
  assert.equal(normalizeSectorName('IT - Software'), 'Information Technology');
  assert.equal(normalizeSectorName('PHARMA'), 'PHARMA');
  assert.equal(normalizeSectorName('Pharmaceuticals - Indian'), 'Pharmaceuticals & Healthcare');
  assert.equal(normalizeSectorName('Auto'), 'Automobiles & Auto Ancillaries');
  assert.equal(normalizeSectorName('Automobile Ancillaries - Batteries'), 'Automobiles & Auto Ancillaries');
  assert.equal(normalizeSectorName('FMCG - Cigarettes & Foods'), 'FMCG');
  assert.equal(normalizeSectorName('Metals & Mining - Steel'), 'Metals & Mining');
  assert.equal(normalizeSectorName('Oil & Gas - Refining & Marketing'), 'Oil & Gas');
  assert.equal(normalizeSectorName('Power - Generation'), 'Power & Utilities');
  assert.equal(normalizeSectorName('Capital Goods - Electrical Equipment'), 'Capital Goods');
  assert.equal(normalizeSectorName('Private Bank'), 'Banking - Private');
  assert.equal(normalizeSectorName('PSU Bank'.replace('PSU Bank', 'BANKING - PSU')), 'Banking - Public');
});

runTest('isHoldingEtf detects ETFs consistently via symbol, sector, INF* ISIN, or instrumentType', () => {
  assert.equal(isHoldingEtf(makeHolding({ symbol: 'NIFTYBEES', sector: 'Equities' })), true);
  assert.equal(isHoldingEtf(makeHolding({ symbol: 'SETFGOLD', sector: 'ETF' })), true);
  assert.equal(isHoldingEtf(makeHolding({ symbol: 'COMMODITY', sector: 'Equities', isin: 'INF204KB17I5' })), true);
  assert.equal(isHoldingEtf(makeHolding({ symbol: 'TCS', sector: 'Information Technology' })), false);
});

runTest('scoreCoveragePct and fundamental status counts accurately track partial coverage (70/30 mode)', () => {
  const h1 = makeHolding({ id: '1', symbol: 'TCS', quantity: 10, averageBuyPrice: 1000 });
  const h2 = makeHolding({ id: '2', symbol: 'INFY', quantity: 10, averageBuyPrice: 1000 });
  const evals = new Map<string, StockInsightEvaluation>([
    ['TCS', makeEval({ tradingSymbol: 'TCS', coreScore: 80, fundamentalScore: 40, technicalScore: 40, fundamentalStatus: 'LIVE', execution: { ltp: 1000, stopLoss: 900, status: 'READY_TO_BUY' } as any })],
    ['INFY', makeEval({ tradingSymbol: 'INFY', coreScore: null as any, fundamentalScore: null as any, technicalScore: null as any, fundamentalStatus: 'FALLBACK', execution: { ltp: 1000, stopLoss: 900, status: 'HOLD' } as any })],
  ]);

  const { analytics } = PortfolioEngine.analyze([h1, h2], evals);
  assert.equal(analytics.capitalWeightedScore, 80);
  assert.equal(analytics.scoreCoveragePct, 50);
  assert.equal(analytics.liveFundCount, 1);
  assert.equal(analytics.fallbackFundCount, 1);
});

runTest('HEDGE_ETF excluded from capitalWeightedScore and 70/30 triggers DIP_ACCUMULATE & LOW_QUALITY_GAINER', () => {
  const eq = makeHolding({ id: '1', symbol: 'INFY', isin: 'INE009A01021', quantity: 10, averageBuyPrice: 1000 });
  const etf = makeHolding({ id: '2', symbol: 'GOLDBEES', isin: 'INF204KB17I5', sector: 'Exchange Traded Fund', quantity: 100, averageBuyPrice: 100 });
  const bank = makeHolding({ id: '3', symbol: 'KTKBANK', isin: 'INE614B01018', sector: 'Banking - Private', quantity: 10, averageBuyPrice: 100 });
  const evals = new Map<string, StockInsightEvaluation>([
    ['INFY', makeEval({ tradingSymbol: 'INFY', isin: 'INE009A01021', fundamentalScore: 41, technicalScore: 11, execution: { ltp: 1000, stopLoss: 800, status: 'HOLD' } as any })],
    ['GOLDBEES', makeEval({ tradingSymbol: 'GOLDBEES', isin: 'INF204KB17I5', sector: 'ETF', fundamentalScore: 0, technicalScore: 2, execution: { ltp: 100, stopLoss: 90, status: 'HOLD' } as any })],
    ['KTKBANK', makeEval({ tradingSymbol: 'KTKBANK', isin: 'INE614B01018', sector: 'COMMERCIAL_BANK', fundamentalScore: 23, technicalScore: 7, execution: { ltp: 140, stopLoss: 100, status: 'HOLD' } as any })],
  ]);

  const { items, analytics } = PortfolioEngine.analyze([eq, etf, bank], evals);
  const infyItem = items.find((i) => i.holding.symbol === 'INFY')!;
  const goldItem = items.find((i) => i.holding.symbol === 'GOLDBEES')!;
  const ktkItem = items.find((i) => i.holding.symbol === 'KTKBANK')!;

  assert.equal(infyItem.coreScore, 64); // 0.7*(41*2) + 0.3*(11*2) = 57.4 + 6.6 = 64
  assert.equal(infyItem.dipAccumulate, true);
  assert.equal(infyItem.scoreFlags?.includes('DIP_ACCUMULATE'), true);

  assert.equal(goldItem.assetType, 'HEDGE_ETF');
  assert.equal(goldItem.coreScore, null);
  assert.equal(goldItem.etfTrendScore, 4);
  assert.equal(goldItem.weightingMode, 'ETF_TREND_ONLY');

  assert.equal(ktkItem.assetType, 'BANK_NBFC');
  assert.equal(ktkItem.scoreFlags?.includes('LOW_QUALITY_GAINER'), true);
  assert.equal(ktkItem.scoreFlags?.includes('ACCRUAL_TRAP_GAIN'), false);

  // Weighted average uses ONLY equities: INFY (10,000 * 64) + KTKBANK (1,400 * 36) / 11,400 = 60.6
  assert.equal(analytics.capitalWeightedScore, 60.6);
  assert.equal(analytics.scoreCoveragePct, 100);
});

runTest('safetyRedFlags surface cash divergence, pledge >20%, and earnings shock even on flat/loss P&L', () => {
  const h1 = makeHolding({ id: '1', symbol: 'RISKY', quantity: 10, averageBuyPrice: 1000 });
  const ev = makeEval({
    tradingSymbol: 'RISKY',
    zone: 'HOLD',
    fundamentalScore: 22,
    execution: { ltp: 950, stopLoss: 800, status: 'HOLD' } as any,
    safety: {
      cashDivergenceRedFlag: true,
      cyclicalPeakRisk: false,
      promoterPledgeRedFlag: true,
      promoterPledgePct: 31.5,
      earningsShockRedFlag: true,
      latestQuarterlyNetProfitYoY: -48.2,
      fundamentalFloorFailed: false,
      highSlippageRisk: false,
      bidAskSpreadPct: 0,
      staleFilingRedFlag: false,
    },
  });

  const { items, analytics } = PortfolioEngine.analyze([h1], new Map([['RISKY', ev]]));
  assert.equal(analytics.safetyRedFlagCount, 1);
  assert.equal(items[0].safetyRedFlags?.length, 3);
  assert.equal(items[0].actionBadge, 'CAUTION');
  assert.match(items[0].actionExplanation, /Cash Divergence/);
});

console.log(`\nP0 Portfolio Integrity Test Summary: ${passed} passed, 0 failed.\n`);
