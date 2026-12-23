import assert from 'node:assert/strict';
import {
  computeFreeCashFlowSignal,
  computeInstitutionalFlowSignal,
  computeRelativeStrengthSignal,
  computeRevenueGrowthSignal,
} from '../src/engine/upstoxSignals';
import { StockInsightPipeline } from '../src/engine/index';
import { UpstoxCandle } from '../src/types/upstox';

let passed = 0;
function runTest(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  PASS  ${passed}. ${name}`);
}

function makeCandles(start: number, end: number, count: number): UpstoxCandle[] {
  const arr: UpstoxCandle[] = [];
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0;
    const price = start + (end - start) * t;
    arr.push([`2025-01-01T00:00:00+05:30`, price, price + 1, price - 1, price, 100000, 0]);
  }
  return arr;
}

console.log('\n=== Upstox Informational Signals — Edge Cases & Investor Scenarios ===\n');

// 1. Revenue Growth Edge Cases
runTest('Revenue Growth: 4-year compounder computes exact 3Y CAGR', () => {
  const res = computeRevenueGrowthSignal({
    status: 'success',
    data: {
      type: 'consolidated',
      time_period: 'yearly',
      units_in: 'crore',
      income_statement: [
        {
          category: 'revenue',
          history: [
            { period: 'Mar 2025', value: 1728 },
            { period: 'Mar 2024', value: 1440 },
            { period: 'Mar 2023', value: 1200 },
            { period: 'Mar 2022', value: 1000 },
          ],
        },
      ],
    },
  });
  assert.equal(res.weight, 0);
  assert.equal(res.state, 'DERIVED');
  assert.equal(res.rawValue, '+20.0% 3Y');
  assert.match(res.explanation, /Strong top-line compounding/);
});

runTest('Revenue Growth: IPO with 2 years falls back cleanly to 1Y YoY', () => {
  const res = computeRevenueGrowthSignal({
    status: 'success',
    data: {
      type: 'consolidated',
      time_period: 'yearly',
      units_in: 'crore',
      income_statement: [
        {
          category: 'revenue',
          history: [
            { period: 'Mar 2025', value: 125 },
            { period: 'Mar 2024', value: 100 },
          ],
        },
      ],
    },
  });
  assert.equal(res.state, 'DERIVED');
  assert.equal(res.rawValue, '+25.0% YoY');
});

runTest('Revenue Growth: zero prior revenue never yields Infinity or NaN', () => {
  const res = computeRevenueGrowthSignal({
    status: 'success',
    data: {
      type: 'consolidated',
      time_period: 'yearly',
      units_in: 'crore',
      income_statement: [
        {
          category: 'revenue',
          history: [
            { period: 'Mar 2025', value: 500 },
            { period: 'Mar 2024', value: 0 },
          ],
        },
      ],
    },
  });
  assert.equal(res.state, 'MISSING');
  assert.equal(res.rawValue, 'N/A');
});

runTest('Revenue Growth: flags contracting sales (investor trap check)', () => {
  const res = computeRevenueGrowthSignal({
    status: 'success',
    data: {
      type: 'consolidated',
      time_period: 'yearly',
      units_in: 'crore',
      income_statement: [
        {
          category: 'revenue',
          history: [
            { period: 'Mar 2025', value: 800 },
            { period: 'Mar 2024', value: 900 },
            { period: 'Mar 2023', value: 950 },
            { period: 'Mar 2022', value: 1000 },
          ],
        },
      ],
    },
  });
  assert.equal(res.state, 'DERIVED');
  assert.match(res.explanation, /Contracting revenue/);
});

// 2. Free Cash Flow Edge Cases
runTest('Free Cash Flow: self-funding compounder vs heavy capex burn vs asset sale', () => {
  const healthy = computeFreeCashFlowSignal({
    status: 'success',
    data: {
      type: 'consolidated',
      time_period: 'yearly',
      units_in: 'crore',
      cash_flow: [
        { category: 'operating', history: [{ period: 'Mar 2025', value: 2000 }] },
        { category: 'investing', history: [{ period: 'Mar 2025', value: -500 }] },
      ],
    },
  });
  assert.equal(healthy.rawValue, '₹1500 Cr');
  assert.match(healthy.explanation, /Self-funding/);

  const burn = computeFreeCashFlowSignal({
    status: 'success',
    data: {
      type: 'consolidated',
      time_period: 'yearly',
      units_in: 'crore',
      cash_flow: [
        { category: 'operating', history: [{ period: 'Mar 2025', value: 1000 }] },
        { category: 'investing', history: [{ period: 'Mar 2025', value: -1800 }] },
      ],
    },
  });
  assert.equal(burn.rawValue, '₹-800 Cr');
  assert.match(burn.explanation, /Heavy capex/);

  const assetSale = computeFreeCashFlowSignal({
    status: 'success',
    data: {
      type: 'consolidated',
      time_period: 'yearly',
      units_in: 'crore',
      cash_flow: [
        { category: 'operating', history: [{ period: 'Mar 2025', value: 500 }] },
        { category: 'investing', history: [{ period: 'Mar 2025', value: 300 }] },
      ],
    },
  });
  assert.match(assetSale.explanation, /possible asset sale/);
});

runTest('Free Cash Flow: refuses to mix mismatched fiscal periods', () => {
  const mismatched = computeFreeCashFlowSignal({
    status: 'success',
    data: {
      type: 'consolidated',
      time_period: 'yearly',
      units_in: 'crore',
      cash_flow: [
        { category: 'operating', history: [{ period: 'Mar 2025', value: 2000 }] },
        { category: 'investing', history: [{ period: 'Mar 2024', value: -500 }] },
      ],
    },
  });
  assert.equal(mismatched.state, 'MISSING');
});

// 3. Institutional Flow Edge Cases
runTest('Institutional Flow: detects accumulation vs promoter dumping vs single quarter', () => {
  const accum = computeInstitutionalFlowSignal({
    status: 'success',
    data: {
      history: [
        { period: 'Dec 2025', promoter: 52.0, fii: 20.0, dii: 18.0, public: 10.0 },
        { period: 'Sep 2025', promoter: 52.0, fii: 19.0, dii: 17.0, public: 12.0 },
      ],
    },
  });
  assert.equal(accum.rawValue, '+2.00% QoQ');
  assert.match(accum.explanation, /Institutional accumulation/);

  const promDump = computeInstitutionalFlowSignal({
    status: 'success',
    data: {
      history: [
        { period: 'Dec 2025', promoter: 48.0, fii: 21.0, dii: 18.0, public: 13.0 },
        { period: 'Sep 2025', promoter: 51.0, fii: 20.0, dii: 17.0, public: 12.0 },
      ],
    },
  });
  assert.match(promDump.explanation, /Caution: promoter stake dropped/);

  const singleQ = computeInstitutionalFlowSignal({
    status: 'success',
    data: {
      history: [{ period: 'Dec 2025', promoter: 50.0, fii: 15.0, dii: 15.0, public: 20.0 }],
    },
  });
  assert.equal(singleQ.state, 'AVAILABLE');
  assert.match(singleQ.rawValue ?? '', /Inst 30\.0%/);
});

// 4. Relative Strength vs Nifty 50 Edge Cases
runTest('RS vs Nifty 50: identifies leader, laggard, and handles short/zero history', () => {
  const stockUp = makeCandles(100, 120, 64);
  const niftyUp = makeCandles(100, 105, 64);
  const leader = computeRelativeStrengthSignal(stockUp, niftyUp);
  assert.equal(leader.rawValue, '+15.0%');
  assert.match(leader.explanation, /Market Leader/);

  const stockDown = makeCandles(100, 96, 64);
  const niftyStrong = makeCandles(100, 110, 64);
  const laggard = computeRelativeStrengthSignal(stockDown, niftyStrong);
  assert.equal(laggard.rawValue, '-14.0%');
  assert.match(laggard.explanation, /Laggard/);

  const tooShort = computeRelativeStrengthSignal(makeCandles(100, 110, 30), niftyUp);
  assert.equal(tooShort.state, 'MISSING');

  const zeroBase = computeRelativeStrengthSignal(makeCandles(0, 100, 64), niftyUp);
  assert.equal(zeroBase.state, 'MISSING');
});

// 5. Investor End-to-End Pipeline Invariant Check
runTest('Pipeline preserves exact 50+50 weight sums while exposing 4 zero-weight Info signals', () => {
  const ev = StockInsightPipeline.evaluate({
    symbol: 'TESTCO',
    quote: { last_price: 120, close: 120, volume: 500000 } as any,
    candles: makeCandles(100, 120, 64),
    benchmarkCandles: makeCandles(100, 105, 64),
    profile: { status: 'success', data: { company_name: 'Test Co', isin: 'INE000A01011', sector_name: 'Information Technology' } },
    keyRatios: { status: 'success', data: [] },
    annualIncome: { status: 'success', data: { type: 'consolidated', time_period: 'yearly', units_in: 'crore', income_statement: [] } },
    quarterlyIncome: { status: 'success', data: { type: 'consolidated', time_period: 'quarterly', units_in: 'crore', income_statement: [] } },
    balanceSheet: { status: 'success', data: { type: 'consolidated', time_period: 'yearly', units_in: 'crore', history: [] } },
    cashFlow: { status: 'success', data: { type: 'consolidated', time_period: 'yearly', units_in: 'crore', cash_flow: [] } },
    shareHoldings: { status: 'success', data: { history: [] } },
  });

  const fundWeightSum = ev.fundamentalFactors.reduce((sum, f) => sum + f.weight, 0);
  const techWeightSum = ev.technicalFactors.reduce((sum, f) => sum + f.weight, 0);
  assert.equal(fundWeightSum, 50);
  assert.equal(techWeightSum, 50);
  assert.equal(ev.fundamentalFactors.length, 9);
  assert.equal(ev.technicalFactors.length, 7);
  assert.equal(ev.informationalFundamentalFactors?.length, 3);
  assert.equal(ev.informationalFundamentalFactors?.every((f) => f.weight === 0), true);
  assert.equal(ev.informationalTechnicalFactors?.length, 1);
  assert.equal(ev.informationalTechnicalFactors?.every((f) => f.weight === 0), true);
  assert.equal(ev.informationalTechnicalFactors?.find((f) => f.name.includes('RS vs Nifty 50'))?.rawValue, '+15.0%');
});

console.log(`\nUpstox Informational Signals Test Summary: ${passed} passed, 0 failed.\n`);
