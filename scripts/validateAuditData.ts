/**
 * P0.1 Historical NSE Data Validator & Manifest Generator
 *
 * Reads immutable raw payloads from .cache/nse-audit/raw/ (or .cache/upstox-random-25/),
 * validates OHLCV integrity, NSE trading calendar completeness, and corporate-action gaps,
 * writes normalized datasets to .cache/nse-audit/normalized/,
 * writes deterministic manifest to .cache/nse-audit/metadata/manifest.json,
 * and generates reports/p0-historical-data-audit.md.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  AuditInstrumentSpec,
  AuditUniverseScope,
  buildAuditUniverse,
  InstrumentResolutionReport,
  verifyInstrumentResolution,
} from '../src/data/auditUniverse';
import {
  buildDatasetManifest,
  DatasetManifest,
  DatasetQualityGateResult,
  deriveMonthlyCandles,
  deriveWeeklyCandles,
  evaluateDatasetQualityGates,
  InstrumentValidationResult,
  validateAndNormalizeInstrument,
} from '../src/engine/historicalDataValidator';
import type { UpstoxCandle } from '../src/types/upstox';
import { loadMasterInstrumentMapFromDisk, sanitizeInstrumentKey } from './fetchAuditUniverse';

export const RAW_CACHE_DIR = path.resolve(process.cwd(), '.cache/nse-audit/raw');
export const NORMALIZED_CACHE_DIR = path.resolve(process.cwd(), '.cache/nse-audit/normalized');
export const WEEKLY_CACHE_DIR = path.resolve(process.cwd(), '.cache/nse-audit/weekly');
export const MONTHLY_CACHE_DIR = path.resolve(process.cwd(), '.cache/nse-audit/monthly');
export const METADATA_CACHE_DIR = path.resolve(process.cwd(), '.cache/nse-audit/metadata');
export const RANDOM_25_CACHE_DIR = path.resolve(process.cwd(), '.cache/upstox-random-25');
export const REPORT_OUTPUT_PATH = path.resolve(process.cwd(), 'reports/p0-historical-data-audit.md');

function readRawInstrumentFile(
  spec: AuditInstrumentSpec,
  rawDir: string,
  random25Dir: string
): { rawContent: string; candles: UpstoxCandle[] } | { parseError: string } | null {
  const candidates = [
    path.join(rawDir, `${spec.symbol}.json`),
    path.join(random25Dir, `${sanitizeInstrumentKey(spec.instrumentKey)}.json`),
    path.join(random25Dir, `${spec.symbol}.json`),
  ];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const rawContent = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(rawContent) as { data?: { candles?: unknown } };
      if (!parsed?.data || !Array.isArray(parsed.data.candles)) {
        return { parseError: `Corrupted cache schema in ${path.basename(filePath)}: missing data.candles array` };
      }
      return { rawContent, candles: parsed.data.candles as UpstoxCandle[] };
    } catch (err) {
      return {
        parseError: `Corrupted JSON in ${path.basename(filePath)}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  return null;
}

export function renderHistoricalDataAuditReport(
  manifest: DatasetManifest,
  results: InstrumentValidationResult[],
  resolution?: InstrumentResolutionReport,
  qualityGates?: DatasetQualityGateResult
): string {
  const s = manifest.summary;
  const failedOrIncomplete = results.filter((r) => r.status !== 'VALIDATED');
  const corpWarnings = results.flatMap((r) => r.corporateActionWarnings);

  const totalDuplicates = results.reduce((acc, r) => acc + r.duplicateCount, 0);
  const totalOutOfOrder = results.reduce((acc, r) => acc + r.outOfOrderCount, 0);
  const totalInvalidOhlc = results.reduce((acc, r) => acc + r.invalidOhlcCount, 0);
  const totalInvalidVol = results.reduce((acc, r) => acc + r.invalidVolumeCount, 0);

  const lines: string[] = [
    `# P0.1 Historical NSE Data Audit Report`,
    ``,
    `- **Dataset Version:** \`${manifest.datasetVersion}\``,
    `- **Generated At:** \`${manifest.generatedAt}\``,
    `- **Requested Date Coverage:** \`${manifest.dateRange.from}\` to \`${manifest.dateRange.to}\``,
    `- **Source Provider:** \`${manifest.source.provider}\` (\`${manifest.source.interval}\`)`,
    `- **Manifest Checksum (SHA-256):** \`${manifest.manifestChecksumSha256}\``,
    `- **Final Validation Verdict:** **${manifest.validationStatus}**`,
    ``,
    `## 1. Universe & Hydration Summary`,
    ``,
    `| Metric | Value |`,
    `| --- | ---: |`,
    `| Total Instruments Requested | ${s.requestedInstruments} |`,
    `| Successfully Validated Instruments | ${s.validatedInstruments} |`,
    `| Full-Window Validated (10Y) | ${s.fullWindowInstruments} |`,
    `| Partial-History Validated (IPO-Age) | ${s.partialHistoryInstruments} |`,
    `| Incomplete Instruments | ${s.incompleteInstruments} |`,
    `| Invalid / Corrupted Instruments | ${s.invalidInstruments} |`,
    `| Unavailable (Not Hydrated) Instruments | ${s.unavailableInstruments} |`,
    `| Dataset Completeness (%) | ${s.completenessPct}% |`,
    `| Total Normalized Historical Candles | ${s.totalNormalizedCandles.toLocaleString('en-US')} |`,
    `| Nifty 50 Index (\`NSE_INDEX|Nifty 50\`) | ${s.hasNifty50Index ? 'VALIDATED' : 'MISSING / NOT VALIDATED'} |`,
    `| India VIX (\`NSE_INDEX|India VIX\`) | ${s.hasIndiaVixIndex ? 'VALIDATED' : 'MISSING / NOT VALIDATED'} |`,
    ``,
    `## 2. Data Quality & Integrity Violations`,
    ``,
    `| Check | Count |`,
    `| --- | ---: |`,
    `| Missing Trading Sessions (excl. weekends & NSE holidays) | ${s.totalMissingSessions} |`,
    `| Duplicate Candle Timestamps Removed | ${totalDuplicates} |`,
    `| Out-of-Order Raw Timestamps Corrected | ${totalOutOfOrder} |`,
    `| Invalid OHLC Relationships / Non-Positive Prices | ${totalInvalidOhlc} |`,
    `| Negative / Invalid Volume Records | ${totalInvalidVol} |`,
    `| Potential Corporate-Action Discontinuities Flagged | ${s.totalCorporateActionWarnings} |`,
    ``,
    `## 3. Corporate-Action Warnings`,
    ``,
  ];

  if (corpWarnings.length === 0) {
    lines.push(`No overnight discontinuities (>= 25% drop or >= 45% jump) detected in available normalized data.`);
  } else {
    lines.push(`The following tickers exhibited large overnight price discontinuities and are **flagged & excluded from adjusted-return calculations** unless verified corporate-action factors are supplied:`);
    lines.push(``);
    lines.push(`| Symbol | Date | Prev Date | Prev Close | Open | Ratio | Classification |`);
    lines.push(`| --- | --- | --- | ---: | ---: | ---: | --- |`);
    for (const w of corpWarnings.slice(0, 50)) {
      lines.push(
        `| ${w.symbol} | ${w.date} | ${w.prevDate} | ${w.prevClose.toFixed(2)} | ${w.currentOpen.toFixed(2)} | ${w.overnightRatio.toFixed(4)} | ${w.suspectedType} |`
      );
    }
    if (corpWarnings.length > 50) {
      lines.push(`\n_...and ${corpWarnings.length - 50} additional warnings recorded in \`manifest.json\`._`);
    }
  }

  lines.push(``);
  lines.push(`## 4. Instrument Resolution Audit`);
  lines.push(``);
  if (resolution) {
    lines.push(`| Bucket / Check | Result |`);
    lines.push(`| --- | ---: |`);
    lines.push(`| Total Requested Universe | ${resolution.totalRequested} |`);
    lines.push(`| Resolved Instruments | ${resolution.resolvedCount}/${resolution.totalRequested} |`);
    lines.push(`| Nifty 50 Resolved | ${resolution.nifty50Resolved}/50 |`);
    lines.push(`| Nifty Next 50 Resolved | ${resolution.niftyNext50Resolved}/50 |`);
    lines.push(`| Random-25 Audit Subset Resolved | ${resolution.random25Resolved}/25 |`);
    lines.push(`| Nifty 50 Index (\`NSE_INDEX|Nifty 50\`) | ${resolution.hasNifty50Index ? 'YES' : 'NO'} |`);
    lines.push(`| India VIX (\`NSE_INDEX|India VIX\`) | ${resolution.hasIndiaVix ? 'YES' : 'NO'} |`);
    lines.push(`| Unresolved Symbols | ${resolution.unresolvedSymbols.length} |`);
    lines.push(`| Duplicate Instrument Keys | ${resolution.duplicateKeys.length} |`);
    lines.push(`| Invalid Identifiers | ${resolution.invalidIdentifiers.length} |`);
    lines.push(`| Resolution Gate | **${resolution.passed ? 'PASS' : 'FAIL'}** |`);
  }

  lines.push(``);
  lines.push(`## 5. Dataset Quality Gates`);
  lines.push(``);
  if (qualityGates) {
    lines.push(`| Quality Gate | Status | Detail |`);
    lines.push(`| --- | --- | --- |`);
    for (const g of qualityGates.checks) {
      lines.push(`| ${g.gate} | ${g.passed ? 'PASS' : 'FAIL'} | ${g.detail} |`);
    }
    lines.push(``);
    lines.push(`- **Overall Quality Gate Verdict:** **${qualityGates.passed ? 'PASS (PRODUCTION READY)' : 'BLOCKED (INCOMPLETE / NOT READY)'}**`);
  }

  lines.push(``);
  lines.push(`## 6. Upstox Historical Candle Semantics & Corporate Action Policy`);
  lines.push(``);
  lines.push(`- **Splits & Bonus Issues:** Upstox \`/v2/historical-candle/{instrument_key}/day/...\` returns split- and bonus-adjusted historical OHLC prices so price series remain continuous across structural capital events.`);
  lines.push(`- **Cash Dividends:** Regular cash dividends are not stripped from standard Upstox historical candle prices (total-return dividend reinvestment is not modeled).`);
  lines.push(`- **Renamed & Delisted Securities:** Upstox BOD master (\`NSE.json.gz\`) maps active \`trading_symbol\` values to immutable ISIN keys (\`NSE_EQ|{ISIN}\`). Known symbol renames (\`ICICIPRULI\` -> \`ICICILIFE\`, \`LTIM\` -> \`LTM\`) are aliased to their canonical ISINs. Delisted securities do not appear in active BOD masters and cannot be queried without historical ISIN archives.`);
  lines.push(`- **Raw Immutability & No Double Adjustment:** Raw Upstox payloads in \`.cache/nse-audit/raw/\` are never mutated; \`historicalDataValidator.ts\` never applies secondary split multipliers and flags any residual overnight discontinuity (>= 25% drop or >= 45% jump) for exclusion from adjusted-return math.`);
  lines.push(``);
  lines.push(`## 7. Data Completeness vs. Survivorship Bias`);
  lines.push(``);
  lines.push(
    `- **Data Completeness (${s.completenessPct}%):** Measures whether the requested NSE instruments (current Nifty 50, current Nifty 100, Random-25 subset, Nifty 50 Index, and India VIX) have valid, continuous daily OHLCV bars for the target historical window.`
  );
  lines.push(
    `- **Current Constituents vs. Historical Membership:** \`NIFTY_50_SYMBOLS\` and \`NIFTY_NEXT_50_SYMBOLS\` reflect **current** index membership, NOT point-in-time historical membership across 2021–2026. Companies removed from Nifty 50/100 or delisted during 2021–2026 are absent from current-constituent backtests (**survivorship bias**).`
  );
  lines.push(
    `- **Required for Survivorship-Free Backtesting:** Historical point-in-time index rebalance/constituent effective-date tables (NSE semi-annual Nifty 50/100 additions & deletions) plus historical OHLCV for removed/delisted ISINs. Until those records are added, backtests must not be claimed survivorship-free.`
  );
  lines.push(``);
  lines.push(`## 8. Unavailable / Incomplete / Invalid Instruments (${failedOrIncomplete.length})`);
  lines.push(``);

  if (failedOrIncomplete.length === 0) {
    lines.push(`All requested instruments passed validation.`);
  } else {
    lines.push(`| Symbol | Instrument Key | Status | Candles | Missing Sessions | Reason |`);
    lines.push(`| --- | --- | --- | ---: | ---: | --- |`);
    for (const r of failedOrIncomplete.slice(0, 120)) {
      lines.push(
        `| ${r.symbol} | \`${r.instrumentKey}\` | ${r.status} | ${r.normalizedCandleCount} | ${r.missingSessionCount} | ${r.reasons.join('; ') || 'N/A'} |`
      );
    }
    if (failedOrIncomplete.length > 120) {
      lines.push(`\n_...and ${failedOrIncomplete.length - 120} more instruments in \`manifest.json\`._`);
    }
  }

  lines.push(``);
  lines.push(`## 9. Reproduction Commands`);
  lines.push(``);
  lines.push('```powershell');
  lines.push('$env:UPSTOX_ACCESS_TOKEN = "<your-upstox-access-token>"');
  lines.push('npm run data:hydrate');
  lines.push('npm run data:validate');
  lines.push('npm run audit:dual');
  lines.push('```');
  lines.push(``);

  return lines.join('\n');
}

export function runValidationPipeline(options?: {
  universe?: AuditUniverseScope;
  fromDate?: string;
  toDate?: string;
  rawDir?: string;
  normalizedDir?: string;
  weeklyDir?: string;
  monthlyDir?: string;
  metadataDir?: string;
  random25Dir?: string;
  reportPath?: string;
  datasetVersion?: string;
  generatedAt?: string;
}): {
  manifest: DatasetManifest;
  results: InstrumentValidationResult[];
  resolution: InstrumentResolutionReport;
  qualityGates: DatasetQualityGateResult;
} {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const tenYearsAgo = new Date(Date.UTC(now.getUTCFullYear() - 10, now.getUTCMonth(), now.getUTCDate()))
    .toISOString()
    .slice(0, 10);

  const universe = options?.universe ?? 'all';
  const fromDate = options?.fromDate ?? tenYearsAgo;
  const toDate = options?.toDate ?? today;
  const rawDir = options?.rawDir ?? RAW_CACHE_DIR;
  const normalizedDir = options?.normalizedDir ?? NORMALIZED_CACHE_DIR;
  const weeklyDir = options?.weeklyDir ?? WEEKLY_CACHE_DIR;
  const monthlyDir = options?.monthlyDir ?? MONTHLY_CACHE_DIR;
  const metadataDir = options?.metadataDir ?? METADATA_CACHE_DIR;
  const random25Dir = options?.random25Dir ?? RANDOM_25_CACHE_DIR;
  const reportPath = options?.reportPath ?? REPORT_OUTPUT_PATH;
  const datasetVersion = options?.datasetVersion ?? 'p0.1.2-nse-daily-10y-v1';
  const generatedAt = options?.generatedAt ?? new Date().toISOString();

  fs.mkdirSync(normalizedDir, { recursive: true });
  fs.mkdirSync(weeklyDir, { recursive: true });
  fs.mkdirSync(monthlyDir, { recursive: true });
  fs.mkdirSync(metadataDir, { recursive: true });
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });

  const masterMap = loadMasterInstrumentMapFromDisk();
  const specs = buildAuditUniverse(universe, masterMap);
  const resolution = verifyInstrumentResolution(specs);
  const results: InstrumentValidationResult[] = [];

  for (const spec of specs) {
    const rawLoaded = readRawInstrumentFile(spec, rawDir, random25Dir);

    if (rawLoaded === null) {
      results.push(
        validateAndNormalizeInstrument({
          symbol: spec.symbol,
          instrumentKey: spec.instrumentKey,
          rawCandles: [],
          expectedFromDate: fromDate,
          expectedToDate: toDate,
        })
      );
      continue;
    }

    if ('parseError' in rawLoaded) {
      const emptyRes = validateAndNormalizeInstrument({
        symbol: spec.symbol,
        instrumentKey: spec.instrumentKey,
        rawCandles: [],
        expectedFromDate: fromDate,
        expectedToDate: toDate,
      });
      emptyRes.status = 'INVALID';
      emptyRes.reasons = [rawLoaded.parseError];
      results.push(emptyRes);
      continue;
    }

    const res = validateAndNormalizeInstrument({
      symbol: spec.symbol,
      instrumentKey: spec.instrumentKey,
      rawCandles: rawLoaded.candles,
      rawContentForChecksum: rawLoaded.rawContent,
      expectedFromDate: fromDate,
      expectedToDate: toDate,
    });
    results.push(res);

    if (res.normalizedCandles.length > 0 && res.status !== 'INVALID') {
      const normPayload = {
        symbol: spec.symbol,
        instrumentKey: spec.instrumentKey,
        bucket: spec.bucket,
        status: res.status,
        coverageType: res.coverageType,
        coveragePct: res.coveragePct,
        rawChecksumSha256: res.rawChecksumSha256,
        normalizedChecksumSha256: res.normalizedChecksumSha256,
        corporateActionWarnings: res.corporateActionWarnings,
        candles: res.normalizedCandles,
      };
      fs.writeFileSync(path.join(normalizedDir, `${spec.symbol}.json`), JSON.stringify(normPayload, null, 2), 'utf-8');

      const weeklyCandles = deriveWeeklyCandles(res.normalizedCandles);
      const monthlyCandles = deriveMonthlyCandles(res.normalizedCandles);
      fs.writeFileSync(
        path.join(weeklyDir, `${spec.symbol}.json`),
        JSON.stringify({ symbol: spec.symbol, instrumentKey: spec.instrumentKey, interval: 'week', candles: weeklyCandles }, null, 2),
        'utf-8'
      );
      fs.writeFileSync(
        path.join(monthlyDir, `${spec.symbol}.json`),
        JSON.stringify({ symbol: spec.symbol, instrumentKey: spec.instrumentKey, interval: 'month', candles: monthlyCandles }, null, 2),
        'utf-8'
      );
    }
  }

  const manifest = buildDatasetManifest({
    datasetVersion,
    generatedAt,
    fromDate,
    toDate,
    results,
  });

  const qualityGates = evaluateDatasetQualityGates(manifest, resolution);

  fs.writeFileSync(path.join(metadataDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');
  fs.writeFileSync(
    reportPath,
    renderHistoricalDataAuditReport(manifest, results, resolution, qualityGates),
    'utf-8'
  );

  return { manifest, results, resolution, qualityGates };
}

function main() {
  const { manifest, resolution, qualityGates } = runValidationPipeline();
  console.log(`\n=================================================================`);
  console.log(`STOCKINSIGHT P0.1 — HISTORICAL DATA VALIDATION`);
  console.log(`=================================================================`);
  console.log(`Resolution:   ${resolution.resolvedCount}/${resolution.totalRequested} resolved (Dups: ${resolution.duplicateKeys.length}, Unresolved: ${resolution.unresolvedSymbols.length})`);
  console.log(`Status:       ${manifest.validationStatus}`);
  console.log(`Validated:    ${manifest.summary.validatedInstruments}/${manifest.summary.requestedInstruments} (${manifest.summary.completenessPct}%)`);
  console.log(`Candles:      ${manifest.summary.totalNormalizedCandles}`);
  console.log(`Missing Days: ${manifest.summary.totalMissingSessions}`);
  console.log(`Corp Alerts:  ${manifest.summary.totalCorporateActionWarnings}`);
  console.log(`Quality Gate: ${qualityGates.passed ? 'PASS' : 'BLOCKED'}`);
  console.log(`Manifest:     .cache/nse-audit/metadata/manifest.json`);
  console.log(`Report:       reports/p0-historical-data-audit.md\n`);

  if (!qualityGates.passed || manifest.validationStatus !== 'VALIDATED') {
    console.error(`❌ Dataset quality gate BLOCKED (${manifest.validationStatus}).`);
    for (const reason of qualityGates.blockingReasons) {
      console.error(`   - ${reason}`);
    }
    console.error(`   Hydrate real NSE data first with: npm run data:hydrate`);
    process.exit(1);
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  main();
}
