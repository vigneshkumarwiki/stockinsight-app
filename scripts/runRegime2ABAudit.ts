/**
 * P2 Lever #1 — Regime 2.0 + Market Breadth 10-Year A/B Audit Script
 *
 * Compares Baseline (Regime 1.0) vs. Regime 2.0 (Nifty 50 + India VIX + Nifty 100 Breadth)
 * across the 10-year walk-forward OOS folds under PESSIMISTIC execution.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadValidatedAuditDataset } from './runDualAudit';
import { NIFTY_50_SYMBOLS, NIFTY_NEXT_50_SYMBOLS } from '../src/data/auditUniverse';
import { buildRegime2Series } from '../src/engine/regimeEngine';
import { buildWalkForwardFolds, runWalkForwardValidation } from '../src/engine/walkForwardEngine';
import { Candle } from '../src/engine/swingEngine';
import { CorporateActionWarning } from '../src/engine/historicalDataValidator';

async function main() {
  const { manifest, stockCandles } = loadValidatedAuditDataset({ allowIncomplete: true });

  const normDir = path.resolve(process.cwd(), '.cache/nse-audit/normalized');
  const niftyPath = path.join(normDir, 'NIFTY_50.json');
  const vixPath = path.join(normDir, 'INDIA_VIX.json');
  if (!fs.existsSync(niftyPath) || !fs.existsSync(vixPath)) {
    throw new Error('NIFTY_50.json and INDIA_VIX.json must exist in .cache/nse-audit/normalized/');
  }

  const niftyCandles = (JSON.parse(fs.readFileSync(niftyPath, 'utf-8')) as { candles: Candle[] }).candles;
  const vixCandles = (JSON.parse(fs.readFileSync(vixPath, 'utf-8')) as { candles: Candle[] }).candles;

  const nifty100Set = new Set([...NIFTY_50_SYMBOLS, ...NIFTY_NEXT_50_SYMBOLS]);
  const nifty100Candles = stockCandles.filter((s) => nifty100Set.has(s.symbol));

  const regime2Series = buildRegime2Series({
    niftyCandles,
    vixCandles,
    universeCandles: nifty100Candles,
  });

  const counts = { RISK_ON: 0, VOLATILE_BULL: 0, CHOP: 0, RISK_OFF: 0 };
  regime2Series.forEach((snap) => {
    counts[snap.state]++;
  });
  const totalDays = regime2Series.size;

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

  const baseline = runWalkForwardValidation({
    stockCandles: enrichedStocks,
    folds,
    policy: 'PESSIMISTIC',
  });

  const regime2 = runWalkForwardValidation({
    stockCandles: enrichedStocks,
    folds,
    policy: 'PESSIMISTIC',
    regime2Series,
  });

  console.log(`\n=====================================================================================`);
  console.log(`   STOCKINSIGHT P2 LEVER #1 — REGIME 2.0 + BREADTH 10-YEAR OOS A/B AUDIT            `);
  console.log(`=====================================================================================`);
  console.log(`Dataset: ${manifest.datasetVersion} (${manifest.dateRange.from} -> ${manifest.dateRange.to})`);
  console.log(
    `Regime 2.0 Days (${totalDays}): RISK_ON=${counts.RISK_ON} (${((counts.RISK_ON / totalDays) * 100).toFixed(1)}%), ` +
      `VOLATILE_BULL=${counts.VOLATILE_BULL} (${((counts.VOLATILE_BULL / totalDays) * 100).toFixed(1)}%), ` +
      `CHOP=${counts.CHOP} (${((counts.CHOP / totalDays) * 100).toFixed(1)}%), ` +
      `RISK_OFF=${counts.RISK_OFF} (${((counts.RISK_OFF / totalDays) * 100).toFixed(1)}%)\n`
  );

  const mdLines: string[] = [
    `# P2 Lever #1 — Regime 2.0 + Market Breadth 10-Year A/B Audit`,
    ``,
    `- **Dataset:** \`${manifest.datasetVersion}\` (\`${manifest.dateRange.from}\` to \`${manifest.dateRange.to}\`, ${enrichedStocks.length} stocks)`,
    `- **Regime 2.0 Distribution (${totalDays} sessions):** RISK_ON=${counts.RISK_ON} (${((counts.RISK_ON / totalDays) * 100).toFixed(1)}%), VOLATILE_BULL=${counts.VOLATILE_BULL} (${((counts.VOLATILE_BULL / totalDays) * 100).toFixed(1)}%), CHOP=${counts.CHOP} (${((counts.CHOP / totalDays) * 100).toFixed(1)}%), RISK_OFF=${counts.RISK_OFF} (${((counts.RISK_OFF / totalDays) * 100).toFixed(1)}%)`,
    ``,
    `| Horizon | Variant | OOS Trades | Win% | PF | Exp (R) | Net (R) | Max DD (R) |`,
    `| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |`,
  ];

  for (let i = 0; i < baseline.length; i++) {
    const b = baseline[i].combinedOos;
    const r = regime2[i].combinedOos;
    const hz = baseline[i].horizon;
    console.log(
      `${hz} BASELINE | Trades: ${String(b.trades).padStart(4)} | Win: ${b.winRatePct.toFixed(1)}% | PF: ${b.profitFactor.toFixed(2)} | Exp: ${b.expectancyR >= 0 ? '+' : ''}${b.expectancyR.toFixed(2)}R | Net: ${b.netR >= 0 ? '+' : ''}${b.netR.toFixed(1)}R | MaxDD: ${b.maxDrawdownR.toFixed(1)}R`
    );
    console.log(
      `${hz} REGIME2  | Trades: ${String(r.trades).padStart(4)} | Win: ${r.winRatePct.toFixed(1)}% | PF: ${r.profitFactor.toFixed(2)} | Exp: ${r.expectancyR >= 0 ? '+' : ''}${r.expectancyR.toFixed(2)}R | Net: ${r.netR >= 0 ? '+' : ''}${r.netR.toFixed(1)}R | MaxDD: ${r.maxDrawdownR.toFixed(1)}R`
    );
    console.log('-------------------------------------------------------------------------------------');

    mdLines.push(
      `| ${hz} | Baseline (Regime 1.0) | ${b.trades} | ${b.winRatePct.toFixed(1)}% | ${b.profitFactor.toFixed(2)} | ${b.expectancyR >= 0 ? '+' : ''}${b.expectancyR.toFixed(2)}R | ${b.netR >= 0 ? '+' : ''}${b.netR.toFixed(2)}R | ${b.maxDrawdownR.toFixed(2)}R |`
    );
    mdLines.push(
      `| ${hz} | Regime 2.0 + Breadth | ${r.trades} | ${r.winRatePct.toFixed(1)}% | ${r.profitFactor.toFixed(2)} | ${r.expectancyR >= 0 ? '+' : ''}${r.expectancyR.toFixed(2)}R | ${r.netR >= 0 ? '+' : ''}${r.netR.toFixed(2)}R | ${r.maxDrawdownR.toFixed(2)}R |`
    );
  }

  const reportPath = path.resolve(process.cwd(), 'reports/p2-regime2-ab-audit.md');
  fs.writeFileSync(reportPath, mdLines.join('\n') + '\n', 'utf-8');
  console.log(`\nReport written to reports/p2-regime2-ab-audit.md\n`);
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  main().catch((err) => {
    console.error('❌ Regime 2.0 A/B audit failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
