/**
 * P2 H1 & H2 Structural Expectancy 10-Year OOS A/B Audit
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadValidatedAuditDataset } from './runDualAudit';
import { NIFTY_50_SYMBOLS, NIFTY_NEXT_50_SYMBOLS } from '../src/data/auditUniverse';
import { buildRegime2Series } from '../src/engine/regimeEngine';
import { buildWalkForwardFolds, runWalkForwardValidation } from '../src/engine/walkForwardEngine';
import { Candle } from '../src/engine/swingEngine';
import { CorporateActionWarning } from '../src/engine/historicalDataValidator';

async function main() {
  const { manifest, stockCandles } = loadValidatedAuditDataset({ allowIncomplete: true });
  const normDir = path.resolve(process.cwd(), '.cache/nse-audit/normalized');
  const niftyCandles = (JSON.parse(fs.readFileSync(path.join(normDir, 'NIFTY_50.json'), 'utf-8')) as { candles: Candle[] }).candles;
  const vixCandles = (JSON.parse(fs.readFileSync(path.join(normDir, 'INDIA_VIX.json'), 'utf-8')) as { candles: Candle[] }).candles;

  const nifty100Set = new Set([...NIFTY_50_SYMBOLS, ...NIFTY_NEXT_50_SYMBOLS]);
  const regime2Series = buildRegime2Series({
    niftyCandles,
    vixCandles,
    universeCandles: stockCandles.filter((s) => nifty100Set.has(s.symbol)),
  });

  const warnBySymbol = new Map<string, CorporateActionWarning[]>();
  for (const inst of manifest.instruments) {
    warnBySymbol.set(inst.symbol, inst.corporateActionWarnings ?? []);
  }
  const enrichedStocks = stockCandles.map((s) => ({
    ...s,
    corporateActionWarnings: warnBySymbol.get(s.symbol) ?? [],
  }));

  const folds = buildWalkForwardFolds({
    startDate: manifest.dateRange.from,
    endDate: manifest.dateRange.to,
    inSampleMonths: 36,
    outOfSampleMonths: 12,
    stepMonths: 12,
  });

  console.log('\n=== H1 STRUCTURAL A/B (10Y OOS) ===');
  const h1Variants = [
    { name: 'H1 R2 + Vol (#3)', opts: { enableVolumeMicrostructure: true } },
    { name: 'H1 R2 + Vol + BullishClose', opts: { enableVolumeMicrostructure: true, h1BullishReversal: true } },
  ];
  for (const v of h1Variants) {
    const res = runWalkForwardValidation({
      stockCandles: enrichedStocks,
      horizons: ['H1'],
      folds,
      policy: 'PESSIMISTIC',
      regime2Series,
      ...v.opts,
    })[0].combinedOos;
    console.log(
      `${v.name.padEnd(28)} | Trades: ${String(res.trades).padStart(4)} | Win: ${res.winRatePct.toFixed(1)}% | PF: ${res.profitFactor.toFixed(2)} | Exp: ${res.expectancyR >= 0 ? '+' : ''}${res.expectancyR.toFixed(2)}R | Net: ${res.netR >= 0 ? '+' : ''}${res.netR.toFixed(1)}R | MaxDD: ${res.maxDrawdownR.toFixed(1)}R`
    );
  }

  console.log('\n=== H2 STRUCTURAL A/B (10Y OOS) ===');
  const h2Variants = [
    { name: 'H2 R2 Only', opts: {} },
    { name: 'H2 R2 + StrongTrend', opts: { h2RequireStrongTrend: true } },
    { name: 'H2 R2 + Wider2ATRStop', opts: { h2WiderAtrStop: true } },
    { name: 'H2 R2 + StrongTrend + 2ATR', opts: { h2RequireStrongTrend: true, h2WiderAtrStop: true } },
    {
      name: 'H2 R2 + StrongTrend + 2ATR + Vol',
      opts: { h2RequireStrongTrend: true, h2WiderAtrStop: true, enableVolumeMicrostructure: true },
    },
  ];
  for (const v of h2Variants) {
    const res = runWalkForwardValidation({
      stockCandles: enrichedStocks,
      horizons: ['H2'],
      folds,
      policy: 'PESSIMISTIC',
      regime2Series,
      ...v.opts,
    })[0].combinedOos;
    console.log(
      `${v.name.padEnd(32)} | Trades: ${String(res.trades).padStart(4)} | Win: ${res.winRatePct.toFixed(1)}% | PF: ${res.profitFactor.toFixed(2)} | Exp: ${res.expectancyR >= 0 ? '+' : ''}${res.expectancyR.toFixed(2)}R | Net: ${res.netR >= 0 ? '+' : ''}${res.netR.toFixed(1)}R | MaxDD: ${res.maxDrawdownR.toFixed(1)}R`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
