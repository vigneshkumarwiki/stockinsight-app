/**
 * P2 Multi-Lever 10-Year OOS A/B Matrix Audit
 *
 * Tests each improvement lever individually on top of Regime 2.0 + Breadth:
 *  - Lever #1: Regime 2.0 + Breadth
 *  - Lever #2: + Room-to-Resistance (>= 1.0R)
 *  - Lever #3: + Volume Microstructure (No heavy dip distribution / Breakout accumulation)
 *  - Lever #4: + Stage-2 Daily Trend Alignment for H1/H2 (Close > SMA200 && SMA50 > SMA200)
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadValidatedAuditDataset } from './runDualAudit';
import { NIFTY_50_SYMBOLS, NIFTY_NEXT_50_SYMBOLS } from '../src/data/auditUniverse';
import { buildRegime2Series } from '../src/engine/regimeEngine';
import { buildWalkForwardFolds, runWalkForwardValidation } from '../src/engine/walkForwardEngine';
import { Candle, SwingHorizon } from '../src/engine/swingEngine';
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

  const configs: Array<{
    name: string;
    opts: {
      enableRoomToResistance?: boolean;
      enableVolumeMicrostructure?: boolean;
      enableH1H2TrendFilter?: boolean;
    };
  }> = [
    { name: 'R2 Only (Lever #1)', opts: {} },
    { name: 'R2 + RoomToRes (#2)', opts: { enableRoomToResistance: true } },
    { name: 'R2 + Volume (#3)', opts: { enableVolumeMicrostructure: true } },
    { name: 'R2 + H1H2 Trend (#4)', opts: { enableH1H2TrendFilter: true } },
    {
      name: 'R2 + #2 + #3 + #4',
      opts: {
        enableRoomToResistance: true,
        enableVolumeMicrostructure: true,
        enableH1H2TrendFilter: true,
      },
    },
  ];

  const horizons: SwingHorizon[] = ['H1', 'H2', 'H3', 'H4'];
  const resultsByConfig = configs.map((cfg) => ({
    name: cfg.name,
    summaries: runWalkForwardValidation({
      stockCandles: enrichedStocks,
      horizons,
      folds,
      policy: 'PESSIMISTIC',
      regime2Series,
      ...cfg.opts,
    }),
  }));

  console.log(`\n==================================================================================================`);
  console.log(`   STOCKINSIGHT P2 — 10-YEAR OOS MULTI-LEVER A/B MATRIX (${enrichedStocks.length} STOCKS)`);
  console.log(`==================================================================================================`);

  const mdLines: string[] = [
    `# P2 Multi-Lever 10-Year OOS A/B Matrix`,
    ``,
    `| Horizon | Configuration | OOS Trades | Win% | PF | Exp (R) | Net (R) | Max DD (R) |`,
    `| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |`,
  ];

  for (let hIdx = 0; hIdx < horizons.length; hIdx++) {
    const hz = horizons[hIdx];
    console.log(`\n--- ${hz} ---`);
    for (const row of resultsByConfig) {
      const o = row.summaries[hIdx].combinedOos;
      console.log(
        `${row.name.padEnd(22)} | Trades: ${String(o.trades).padStart(4)} | Win: ${o.winRatePct.toFixed(1)}% | PF: ${o.profitFactor.toFixed(2)} | Exp: ${o.expectancyR >= 0 ? '+' : ''}${o.expectancyR.toFixed(2)}R | Net: ${o.netR >= 0 ? '+' : ''}${o.netR.toFixed(1)}R | MaxDD: ${o.maxDrawdownR.toFixed(1)}R`
      );
      mdLines.push(
        `| ${hz} | ${row.name} | ${o.trades} | ${o.winRatePct.toFixed(1)}% | ${o.profitFactor.toFixed(2)} | ${o.expectancyR >= 0 ? '+' : ''}${o.expectancyR.toFixed(2)}R | ${o.netR >= 0 ? '+' : ''}${o.netR.toFixed(2)}R | ${o.maxDrawdownR.toFixed(2)}R |`
      );
    }
  }

  fs.writeFileSync(path.resolve(process.cwd(), 'reports/p2-levers-ab-matrix.md'), mdLines.join('\n') + '\n', 'utf-8');
  console.log(`\nReport written to reports/p2-levers-ab-matrix.md\n`);
}

main().catch((err) => {
  console.error('❌ Multi-lever audit failed:', err);
  process.exit(1);
});
