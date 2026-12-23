/**
 * P0.2 Walk-Forward & Out-of-Sample Quantitative Audit Script
 *
 * Consumes validated 10-year NSE dataset from .cache/nse-audit/ via loadValidatedAuditDataset(),
 * runs rolling 36M-IS / 12M-OOS walk-forward validation under PESSIMISTIC execution policy,
 * and writes reports/p0.2-walk-forward-audit.md.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadValidatedAuditDataset } from './runDualAudit';
import {
  buildWalkForwardFolds,
  runWalkForwardValidation,
  WalkForwardHorizonSummary,
} from '../src/engine/walkForwardEngine';
import { CorporateActionWarning } from '../src/engine/historicalDataValidator';

export function renderWalkForwardReport(params: {
  datasetVersion: string;
  dateRange: { from: string; to: string };
  manifestChecksum: string;
  instrumentCount: number;
  summaries: WalkForwardHorizonSummary[];
}): string {
  const { datasetVersion, dateRange, manifestChecksum, instrumentCount, summaries } = params;
  const lines: string[] = [
    `# P0.2 Walk-Forward & Out-of-Sample Quantitative Audit`,
    ``,
    `- **Dataset Version:** \`${datasetVersion}\``,
    `- **Date Range:** \`${dateRange.from}\` to \`${dateRange.to}\``,
    `- **Manifest SHA-256:** \`${manifestChecksum}\``,
    `- **Validated Equity Series:** ${instrumentCount}`,
    `- **Execution Policy:** \`PESSIMISTIC\` (strict \`t-1\` signal, intrabar stop-first priority, Upstox delivery fees)`,
    ``,
    `## 1. Combined Out-of-Sample Summary (H1–H4)`,
    ``,
    `| Horizon | OOS Trades | Win% | Scratch% | Stop% | Profit Factor | Expectancy (R) | Net (R) | Max DD (R) | IS->OOS Stability | Corp-Action Excluded |`,
    `| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
  ];

  for (const s of summaries) {
    const o = s.combinedOos;
    lines.push(
      `| ${s.horizon} | ${o.trades} | ${o.winRatePct.toFixed(1)}% | ${o.scratchRatePct.toFixed(1)}% | ${o.stopRatePct.toFixed(1)}% | ${o.profitFactor.toFixed(2)} | ${o.expectancyR >= 0 ? '+' : ''}${o.expectancyR.toFixed(2)}R | ${o.netR >= 0 ? '+' : ''}${o.netR.toFixed(2)}R | ${o.maxDrawdownR.toFixed(2)}R | ${s.stabilityRatio !== null ? s.stabilityRatio.toFixed(2) : 'N/A'} | ${o.excludedCorporateActionTrades} |`
    );
  }

  for (const s of summaries) {
    lines.push(``);
    lines.push(`## 2.${s.horizon} Out-of-Sample Folds — ${s.horizon}`);
    lines.push(``);
    lines.push(`| Fold | In-Sample Window | OOS Window | OOS Trades | Win% | PF | Expectancy (R) | Max DD (R) |`);
    lines.push(`| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |`);
    for (const f of s.folds) {
      const o = f.outOfSample;
      lines.push(
        `| ${f.fold.foldIndex} | ${f.fold.inSampleStart}..${f.fold.inSampleEnd} | ${f.fold.oosStart}..${f.fold.oosEnd} | ${o.trades} | ${o.winRatePct.toFixed(1)}% | ${o.profitFactor.toFixed(2)} | ${o.expectancyR >= 0 ? '+' : ''}${o.expectancyR.toFixed(2)}R | ${o.maxDrawdownR.toFixed(2)}R |`
      );
    }
  }

  lines.push(``);
  return lines.join('\n');
}

async function main() {
  const allowIncomplete = process.argv.includes('--allow-incomplete');
  const { manifest, stockCandles } = loadValidatedAuditDataset({ allowIncomplete });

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

  const summaries = runWalkForwardValidation({
    stockCandles: enrichedStocks,
    folds,
    policy: 'PESSIMISTIC',
  });

  console.log(`\n=====================================================================`);
  console.log(`   STOCKINSIGHT P0.2 — WALK-FORWARD OOS QUANTITATIVE AUDIT           `);
  console.log(`=====================================================================`);
  console.log(`Dataset: ${manifest.datasetVersion} | ${manifest.dateRange.from} -> ${manifest.dateRange.to}`);
  console.log(`Folds:   ${folds.length} rolling 36M-IS / 12M-OOS windows | Stocks: ${enrichedStocks.length}\n`);

  for (const s of summaries) {
    const o = s.combinedOos;
    console.log(
      `${s.horizon} | OOS Trades: ${String(o.trades).padStart(4)} | Win: ${o.winRatePct.toFixed(1)}% | PF: ${o.profitFactor.toFixed(2)} | Exp: ${o.expectancyR >= 0 ? '+' : ''}${o.expectancyR.toFixed(2)}R | MaxDD: ${o.maxDrawdownR.toFixed(2)}R | Stability: ${s.stabilityRatio ?? 'N/A'}`
    );
  }

  const reportPath = path.resolve(process.cwd(), 'reports/p0.2-walk-forward-audit.md');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(
    reportPath,
    renderWalkForwardReport({
      datasetVersion: manifest.datasetVersion,
      dateRange: manifest.dateRange,
      manifestChecksum: manifest.manifestChecksumSha256,
      instrumentCount: enrichedStocks.length,
      summaries,
    }),
    'utf-8'
  );
  console.log(`\nReport written to reports/p0.2-walk-forward-audit.md\n`);
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  main().catch((err) => {
    console.error('❌ Walk-forward audit failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
