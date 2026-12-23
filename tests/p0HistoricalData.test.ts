/**
 * P0.1 Historical NSE Data Infrastructure & Reproducible Audit Test Suite
 *
 * All tests run 100% offline using mocked fetch responses and deterministic fixtures.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildDatasetManifest,
  deriveMonthlyCandles,
  deriveWeeklyCandles,
  evaluateDatasetQualityGates,
  isNseTradingDay,
  validateAndNormalizeInstrument,
} from '../src/engine/historicalDataValidator';
import { getNseHolidayInfo } from '../src/data/nseHolidays';
import { buildAuditUniverse, verifyInstrumentResolution } from '../src/data/auditUniverse';
import { SwingEngine, UpstoxCandle } from '../src/engine/swingEngine';
import {
  buildDateChunks,
  buildHistoricalCandleUrl,
  hydrateInstrument,
  loadMasterInstrumentMapFromDisk,
} from '../scripts/fetchAuditUniverse';
import { runValidationPipeline } from '../scripts/validateAuditData';
import { loadValidatedAuditDataset } from '../scripts/runDualAudit';
import { OFFLINE_AUDIT_FIXTURES } from './fixtures/offlineAuditFixtures';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error('       ', err instanceof Error ? err.message : err);
  }
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function main() {
  console.log('\n=== P0.1 Historical NSE Data & Reproducible Audit Tests ===\n');

  await test('1. Mocked-API hydration with 429 retry, chunking, and incremental update', async () => {
    const tmpDir = makeTempDir('p0-hydrate-');
    const rawDir = path.join(tmpDir, 'raw');
    const r25Dir = path.join(tmpDir, 'r25');
    try {
      let calls = 0;
      const mockFetch: typeof fetch = async (url) => {
        calls++;
        const urlStr = String(url);
        if (calls === 1) {
          return new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } });
        }
        if (urlStr.includes('/2025-01-10/2025-01-01')) {
          const candles: UpstoxCandle[] = [
            ['2025-01-02T00:00:00+05:30', 100, 105, 99, 104, 10000, 0],
            ['2025-01-01T00:00:00+05:30', 98, 101, 97, 100, 9000, 0],
          ];
          return new Response(JSON.stringify({ status: 'success', data: { candles } }), { status: 200 });
        }
        const candles: UpstoxCandle[] = [
          ['2025-01-13T00:00:00+05:30', 104, 108, 103, 107, 12000, 0],
        ];
        return new Response(JSON.stringify({ status: 'success', data: { candles } }), { status: 200 });
      };

      const spec = {
        symbol: 'RELIANCE',
        name: 'Reliance Industries',
        instrumentKey: 'NSE_EQ|INE002A01018',
        bucket: 'Nifty 50' as const,
        inRandom25: true,
      };

      const res1 = await hydrateInstrument(spec, {
        fromDate: '2025-01-01',
        toDate: '2025-01-10',
        accessToken: 'test-token',
        rawDir,
        random25Dir: r25Dir,
        chunkDays: 30,
        minIntervalMs: 0,
        baseBackoffMs: 1,
        fetchImpl: mockFetch,
        sleepImpl: async () => {},
      });

      assert.equal(res1.status, 'COMPLETED');
      assert.equal(res1.candleCount, 2);
      assert.equal(calls, 2); // 1st 429, 2nd 200
      assert.ok(fs.existsSync(path.join(rawDir, 'RELIANCE.json')));
      assert.ok(fs.existsSync(path.join(r25Dir, 'NSE_EQ_INE002A01018.json')));

      // Incremental update from 2025-01-02 -> 2025-01-13
      const res2 = await hydrateInstrument(spec, {
        fromDate: '2025-01-01',
        toDate: '2025-01-13',
        accessToken: 'test-token',
        rawDir,
        random25Dir: r25Dir,
        incremental: true,
        minIntervalMs: 0,
        baseBackoffMs: 1,
        fetchImpl: mockFetch,
        sleepImpl: async () => {},
      });

      assert.equal(res2.status, 'COMPLETED');
      assert.equal(res2.candleCount, 3);
      assert.equal(res2.lastDate, '2025-01-13');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('2. Corrupted cache recovery re-hydrates cleanly and validator flags corrupted JSON', async () => {
    const tmpDir = makeTempDir('p0-corrupt-');
    const rawDir = path.join(tmpDir, 'raw');
    const r25Dir = path.join(tmpDir, 'r25');
    fs.mkdirSync(rawDir, { recursive: true });
    try {
      // Write corrupted JSON cache
      fs.writeFileSync(path.join(rawDir, 'RELIANCE.json'), '{CORRUPTED_JSON', 'utf-8');

      // Validator on corrupted cache should report INVALID without crashing
      const { manifest } = runValidationPipeline({
        universe: 'random25',
        fromDate: '2025-01-01',
        toDate: '2025-01-05',
        rawDir,
        normalizedDir: path.join(tmpDir, 'norm'),
        metadataDir: path.join(tmpDir, 'meta'),
        random25Dir: r25Dir,
        reportPath: path.join(tmpDir, 'report.md'),
        generatedAt: '2025-01-06T00:00:00.000Z',
      });
      const rel = manifest.instruments.find((i) => i.symbol === 'RELIANCE');
      assert.equal(rel?.status, 'INVALID');

      // Hydrator recovers by overwriting corrupted cache
      const mockFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            status: 'success',
            data: { candles: [['2025-01-01T00:00:00+05:30', 100, 102, 99, 101, 5000, 0]] },
          }),
          { status: 200 }
        );

      const rec = await hydrateInstrument(
        {
          symbol: 'RELIANCE',
          name: 'Reliance Industries',
          instrumentKey: 'NSE_EQ|INE002A01018',
          bucket: 'Nifty 50',
        },
        {
          fromDate: '2025-01-01',
          toDate: '2025-01-02',
          accessToken: 'test-token',
          rawDir,
          random25Dir: r25Dir,
          minIntervalMs: 0,
          fetchImpl: mockFetch,
          sleepImpl: async () => {},
        }
      );
      assert.equal(rec.status, 'COMPLETED');
      assert.equal(rec.candleCount, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('3. Missing-candle detection respects weekends and NSE holidays (2026-01-26 Republic Day)', () => {
    assert.equal(isNseTradingDay('2026-01-24'), false); // Saturday
    assert.equal(isNseTradingDay('2026-01-25'), false); // Sunday
    assert.equal(isNseTradingDay('2026-01-26'), false); // Republic Day holiday
    assert.equal(isNseTradingDay('2026-01-27'), true); // Regular Tuesday

    const rawCandles: UpstoxCandle[] = [
      ['2026-01-23T00:00:00+05:30', 100, 102, 99, 101, 1000, 0],
      // 2026-01-26 is holiday (not missing)
      // 2026-01-27 is omitted (missing!)
      ['2026-01-28T00:00:00+05:30', 101, 103, 100, 102, 1100, 0],
    ];

    const res = validateAndNormalizeInstrument({
      symbol: 'TCS',
      instrumentKey: 'NSE_EQ|INE467B01029',
      rawCandles,
      expectedFromDate: '2026-01-23',
      expectedToDate: '2026-01-28',
    });

    assert.equal(res.missingSessionCount, 1);
    assert.deepEqual(res.missingSessionDates, ['2026-01-27']);
    assert.equal(res.status, 'INCOMPLETE');
  });

  await test('4. Duplicate-candle, out-of-order, and invalid OHLCV detection without mutating raw input', () => {
    const rawCandles: UpstoxCandle[] = [
      ['2025-01-03T00:00:00+05:30', 102, 105, 101, 104, 1500, 0],
      ['2025-01-01T00:00:00+05:30', 100, 103, 99, 102, 1200, 0],
      ['2025-01-01T00:00:00+05:30', 100, 103, 99, 102, 1200, 0], // Duplicate
      ['2025-01-02T00:00:00+05:30', 102, 100, 105, 101, 1100, 0], // Invalid High < Low
      ['2025-01-06T00:00:00+05:30', 103, 106, 102, 105, -50, 0], // Negative volume
    ];
    const rawSnapshot = JSON.stringify(rawCandles);

    const res = validateAndNormalizeInstrument({
      symbol: 'INFY',
      instrumentKey: 'NSE_EQ|INE009A01021',
      rawCandles,
      expectedFromDate: '2025-01-01',
      expectedToDate: '2025-01-03',
    });

    assert.equal(JSON.stringify(rawCandles), rawSnapshot); // Raw untouched
    assert.equal(res.duplicateCount, 1);
    assert.equal(res.outOfOrderCount, 1);
    assert.equal(res.invalidOhlcCount, 1);
    assert.equal(res.invalidVolumeCount, 1);
    assert.equal(res.normalizedCandleCount, 2);
    assert.equal(res.status, 'INVALID');
  });

  await test('5. Corporate-action discontinuity flagged without fabricating adjustment factors', () => {
    const rawCandles: UpstoxCandle[] = [
      ['2025-01-01T00:00:00+05:30', 1000, 1010, 995, 1000, 50000, 0],
      ['2025-01-02T00:00:00+05:30', 500, 515, 495, 510, 120000, 0], // 2:1 split-like overnight drop
    ];

    const res = validateAndNormalizeInstrument({
      symbol: 'SPLIT_TEST',
      instrumentKey: 'NSE_EQ|INE000000001',
      rawCandles,
      expectedFromDate: '2025-01-01',
      expectedToDate: '2025-01-02',
    });

    assert.equal(res.corporateActionWarnings.length, 1);
    assert.equal(res.corporateActionWarnings[0].suspectedType, 'POTENTIAL_SPLIT_OR_BONUS');
    assert.equal(res.corporateActionWarnings[0].excludedFromAdjustedReturns, true);
    // Raw prices preserved unmodified
    assert.equal(res.normalizedCandles[0].close, 1000);
    assert.equal(res.normalizedCandles[1].open, 500);
  });

  await test('6. Deterministic manifest generation produces identical SHA-256 checksums', () => {
    const f1 = OFFLINE_AUDIT_FIXTURES[0];
    const f2 = OFFLINE_AUDIT_FIXTURES[1];

    const r1a = validateAndNormalizeInstrument({
      symbol: f1.symbol,
      instrumentKey: f1.instrumentKey,
      rawCandles: f1.candles,
    });
    const r2a = validateAndNormalizeInstrument({
      symbol: f2.symbol,
      instrumentKey: f2.instrumentKey,
      rawCandles: f2.candles,
    });

    const m1 = buildDatasetManifest({
      datasetVersion: 'v1',
      generatedAt: '2026-01-01T00:00:00.000Z',
      fromDate: '2025-01-01',
      toDate: '2026-01-01',
      results: [r2a, r1a],
    });
    const m2 = buildDatasetManifest({
      datasetVersion: 'v1',
      generatedAt: '2026-01-01T00:00:00.000Z',
      fromDate: '2025-01-01',
      toDate: '2026-01-01',
      results: [r1a, r2a], // Reversed input order
    });

    assert.equal(m1.manifestChecksumSha256, m2.manifestChecksumSha256);
    assert.equal(m1.instruments[0].normalizedChecksumSha256, m2.instruments[0].normalizedChecksumSha256);
  });

  await test('7. Dual audit rejects missing, unavailable, and incomplete datasets', () => {
    const tmpDir = makeTempDir('p0-reject-');
    const metaDir = path.join(tmpDir, 'meta');
    const normDir = path.join(tmpDir, 'norm');
    fs.mkdirSync(metaDir, { recursive: true });
    fs.mkdirSync(normDir, { recursive: true });
    try {
      // Missing manifest
      assert.throws(() => loadValidatedAuditDataset({ metadataDir: metaDir, normalizedDir: normDir }), /not found/);

      // Incomplete manifest
      const f1 = OFFLINE_AUDIT_FIXTURES[0];
      const validRes = validateAndNormalizeInstrument({
        symbol: f1.symbol,
        instrumentKey: f1.instrumentKey,
        rawCandles: f1.candles,
      });
      const unavailRes = validateAndNormalizeInstrument({
        symbol: 'MISSING_STOCK',
        instrumentKey: 'NSE_EQ|INE999999999',
        rawCandles: [],
      });
      const incompleteManifest = buildDatasetManifest({
        datasetVersion: 'v1',
        generatedAt: '2026-01-01T00:00:00.000Z',
        fromDate: '2025-01-01',
        toDate: '2026-01-01',
        results: [validRes, unavailRes],
      });
      assert.equal(incompleteManifest.validationStatus, 'INCOMPLETE');
      fs.writeFileSync(path.join(metaDir, 'manifest.json'), JSON.stringify(incompleteManifest), 'utf-8');

      assert.throws(
        () => loadValidatedAuditDataset({ metadataDir: metaDir, normalizedDir: normDir }),
        /INCOMPLETE/
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('8. Append-only historical prefix invariance (zero lookahead leakage)', () => {
    const f = OFFLINE_AUDIT_FIXTURES[0];
    const fullCandles = SwingEngine.parseChronologicalCandles(f.candles);
    const cutoff = 180;
    const prefixCandles = fullCandles.slice(0, cutoff);

    // 1. Validator prefix invariance: normalized candles in 0..cutoff-1 must match identically
    const normPrefix = validateAndNormalizeInstrument({
      symbol: f.symbol,
      instrumentKey: f.instrumentKey,
      rawCandles: f.candles.slice(0, cutoff),
    });
    const normFull = validateAndNormalizeInstrument({
      symbol: f.symbol,
      instrumentKey: f.instrumentKey,
      rawCandles: f.candles,
    });
    assert.deepEqual(normPrefix.normalizedCandles, normFull.normalizedCandles.slice(0, cutoff));

    // 2. Engine replay prefix invariance: trades closed before cutoff must be bit-identical
    const replayPrefix = SwingEngine.replayStockHistory(prefixCandles, 'H2', 'BULLISH', [], {
      policy: 'PESSIMISTIC',
    });
    const replayFull = SwingEngine.replayStockHistory(fullCandles, 'H2', 'BULLISH', [], {
      policy: 'PESSIMISTIC',
    });

    const cutoffDate = prefixCandles[prefixCandles.length - 1].time;
    const prefixClosed = replayPrefix.trades.filter((t) => t.exitDate < cutoffDate);
    const fullClosedBeforeCutoff = replayFull.trades.filter((t) => t.exitDate < cutoffDate);
    assert.deepEqual(prefixClosed, fullClosedBeforeCutoff);
  });

  await test('9. NSE 2021-2027 holiday calendar & special sessions prevent false missing-session flags', () => {
    assert.equal(isNseTradingDay('2021-11-05'), false); // Diwali Balipratipada 2021
    assert.equal(isNseTradingDay('2022-10-26'), false); // Diwali Balipratipada 2022
    assert.equal(isNseTradingDay('2023-10-24'), false); // Dussehra 2023
    assert.equal(isNseTradingDay('2024-01-22'), false); // Ram Mandir Pran Pratishtha
    assert.equal(isNseTradingDay('2024-05-20'), false); // Mumbai Election Day

    assert.equal(getNseHolidayInfo('2023-11-12')?.specialSession?.name, 'Diwali Muhurat Trading 2023 (Sunday)');
    assert.equal(getNseHolidayInfo('2025-02-01')?.specialSession?.name, 'Union Budget Special Live Trading Session (Saturday)');
  });

  await test('10. Full 115-instrument universe resolves cleanly with zero unresolved or duplicate keys', () => {
    const masterMap = loadMasterInstrumentMapFromDisk();
    assert.ok(masterMap.size > 2000, 'Expected public/instruments.json to contain NSE equity instruments');
    const specs = buildAuditUniverse('all', masterMap);
    const resolution = verifyInstrumentResolution(specs);
    assert.equal(resolution.passed, true);
    assert.equal(resolution.totalRequested, 115);
    assert.equal(resolution.resolvedCount, 115);
    assert.equal(resolution.unresolvedSymbols.length, 0);
    assert.equal(resolution.duplicateKeys.length, 0);
  });

  await test('11. Dataset quality gates block audits when India VIX or minimum bars are missing', () => {
    const f1 = OFFLINE_AUDIT_FIXTURES[0];
    const eqRes = validateAndNormalizeInstrument({
      symbol: f1.symbol,
      instrumentKey: f1.instrumentKey,
      rawCandles: f1.candles,
    });
    const niftyRes = validateAndNormalizeInstrument({
      symbol: 'NIFTY_50',
      instrumentKey: 'NSE_INDEX|Nifty 50',
      rawCandles: f1.candles,
    });

    const manifestWithoutVix = buildDatasetManifest({
      datasetVersion: 'v1',
      generatedAt: '2026-01-01T00:00:00.000Z',
      fromDate: '2025-01-01',
      toDate: '2026-01-01',
      results: [eqRes, niftyRes],
    });

    assert.equal(manifestWithoutVix.validationStatus, 'INCOMPLETE');
    const gateRes = evaluateDatasetQualityGates(manifestWithoutVix);
    assert.equal(gateRes.passed, false);
    assert.ok(gateRes.blockingReasons.some((r) => r.includes('India VIX')));
  });

  await test('12. Ten-year date-range chunking (2016-12-01..2026-12-01) and Upstox V3 URL format', () => {
    const chunks = buildDateChunks('2016-12-01', '2026-12-01', 365);
    assert.equal(chunks[0].from, '2016-12-01');
    assert.equal(chunks[chunks.length - 1].to, '2026-12-01');
    assert.ok(chunks.length >= 10 && chunks.length <= 11);

    const v3Url = buildHistoricalCandleUrl('NSE_EQ|INE002A01018', '2016-12-01', '2017-11-30', 'v3');
    assert.equal(
      v3Url,
      'https://api.upstox.com/v3/historical-candle/NSE_EQ%7CINE002A01018/days/1/2017-11-30/2016-12-01'
    );
  });

  await test('13. Partial-history (IPO-age newer-listed stock) is validated without rejection', () => {
    const f1 = OFFLINE_AUDIT_FIXTURES[0]; // 260 trading days starting 2025-01-01
    const res = validateAndNormalizeInstrument({
      symbol: 'NEWER_IPO',
      instrumentKey: 'NSE_EQ|INE999A01011',
      rawCandles: f1.candles,
      expectedFromDate: '2016-12-01',
      expectedToDate: '2026-12-01',
    });

    assert.equal(res.status, 'VALIDATED');
    assert.equal(res.coverageType, 'PARTIAL_HISTORY');
    assert.ok(res.coveragePct > 0 && res.coveragePct < 50);
    assert.equal(res.missingSessionCount, 0);
  });

  await test('14. Weekly and monthly OHLCV derivation & incomplete trailing-period flagging', () => {
    // 2025-01-01 (Wed) .. 2025-01-03 (Fri) = complete ISO week 2025-W01
    // 2025-01-06 (Mon) .. 2025-01-08 (Wed) = incomplete ISO week 2025-W02 & incomplete month 2025-01
    const daily = [
      { timestamp: '2025-01-01T00:00:00+05:30', date: '2025-01-01', open: 100, high: 105, low: 98, close: 102, volume: 1000 },
      { timestamp: '2025-01-02T00:00:00+05:30', date: '2025-01-02', open: 102, high: 108, low: 101, close: 107, volume: 2000 },
      { timestamp: '2025-01-03T00:00:00+05:30', date: '2025-01-03', open: 107, high: 110, low: 104, close: 106, volume: 1500 },
      { timestamp: '2025-01-06T00:00:00+05:30', date: '2025-01-06', open: 106, high: 109, low: 105, close: 108, volume: 1200 },
      { timestamp: '2025-01-07T00:00:00+05:30', date: '2025-01-07', open: 108, high: 112, low: 107, close: 111, volume: 1300 },
      { timestamp: '2025-01-08T00:00:00+05:30', date: '2025-01-08', open: 111, high: 115, low: 110, close: 114, volume: 1400 },
    ];

    const weekly = deriveWeeklyCandles(daily);
    assert.equal(weekly.length, 2);
    assert.equal(weekly[0].periodKey, '2025-W01');
    assert.equal(weekly[0].open, 100);
    assert.equal(weekly[0].high, 110);
    assert.equal(weekly[0].low, 98);
    assert.equal(weekly[0].close, 106);
    assert.equal(weekly[0].volume, 4500);
    assert.equal(weekly[0].isComplete, true);
    assert.equal(weekly[1].periodKey, '2025-W02');
    assert.equal(weekly[1].isComplete, false);

    const monthly = deriveMonthlyCandles(daily);
    assert.equal(monthly.length, 1);
    assert.equal(monthly[0].periodKey, '2025-01');
    assert.equal(monthly[0].open, 100);
    assert.equal(monthly[0].high, 115);
    assert.equal(monthly[0].low, 98);
    assert.equal(monthly[0].close, 114);
    assert.equal(monthly[0].volume, 8400);
    assert.equal(monthly[0].isComplete, false);
  });

  console.log(`\nP0.1.2 Test Summary: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
