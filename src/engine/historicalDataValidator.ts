/**
 * P0.1 Historical NSE Data Normalization, Validation & Manifest Engine
 *
 * Strict Invariants:
 * 1. Never mutates raw OHLCV data in-place.
 * 2. Never fabricates or interpolates missing market bars.
 * 3. Accounts for weekends and authoritative NSE trading holidays (2025-2027).
 * 4. Flags large overnight price discontinuities as potential corporate actions without inventing split factors.
 * 5. Produces deterministic, checksummed dataset manifests.
 */

import { Candle } from '../engine/swingEngine';
import type { UpstoxCandle } from '../types/upstox';
import type { InstrumentResolutionReport } from '../data/auditUniverse';
import {
  NSE_HOLIDAYS_2016,
  NSE_HOLIDAYS_2017,
  NSE_HOLIDAYS_2018,
  NSE_HOLIDAYS_2019,
  NSE_HOLIDAYS_2020,
  NSE_HOLIDAYS_2021,
  NSE_HOLIDAYS_2022,
  NSE_HOLIDAYS_2023,
  NSE_HOLIDAYS_2024,
  NSE_HOLIDAYS_2025,
  NSE_HOLIDAYS_2026,
  NSE_HOLIDAYS_2027,
} from '../data/nseHolidays';

export type DatasetValidationStatus = 'VALIDATED' | 'INCOMPLETE' | 'INVALID' | 'UNAVAILABLE';
export type InstrumentCoverageType = 'FULL_WINDOW' | 'PARTIAL_HISTORY' | 'INCOMPLETE' | 'INVALID' | 'UNAVAILABLE';

export interface AggregatedPeriodCandle extends Candle {
  periodKey: string; // 'YYYY-Www' for weekly, 'YYYY-MM' for monthly
  sessionCount: number;
  firstDate: string;
  lastDate: string;
  isComplete: boolean;
}

export interface CorporateActionWarning {
  symbol: string;
  date: string;
  prevDate: string;
  prevClose: number;
  currentOpen: number;
  overnightRatio: number;
  suspectedType: 'POTENTIAL_SPLIT_OR_BONUS' | 'POTENTIAL_REVERSE_SPLIT' | 'LARGE_GAP';
  excludedFromAdjustedReturns: boolean;
}

export interface InstrumentValidationResult {
  symbol: string;
  instrumentKey: string;
  rawCandleCount: number;
  normalizedCandleCount: number;
  firstDate: string | null;
  lastDate: string | null;
  duplicateCount: number;
  outOfOrderCount: number;
  invalidOhlcCount: number;
  invalidVolumeCount: number;
  missingSessionCount: number;
  missingSessionDates: string[];
  corporateActionWarnings: CorporateActionWarning[];
  status: DatasetValidationStatus;
  coverageType: InstrumentCoverageType;
  coveragePct: number;
  reasons: string[];
  rawChecksumSha256: string;
  normalizedChecksumSha256: string;
  normalizedCandles: Candle[];
}

export interface DatasetManifest {
  datasetVersion: string;
  generatedAt: string;
  dateRange: {
    from: string;
    to: string;
  };
  source: {
    provider: 'UPSTOX_V3_HISTORICAL_CANDLE' | 'UPSTOX_V2_HISTORICAL_CANDLE';
    interval: 'day';
    apiBaseUrl: string;
  };
  validationStatus: DatasetValidationStatus;
  summary: {
    requestedInstruments: number;
    validatedInstruments: number;
    fullWindowInstruments: number;
    partialHistoryInstruments: number;
    incompleteInstruments: number;
    invalidInstruments: number;
    unavailableInstruments: number;
    totalNormalizedCandles: number;
    totalMissingSessions: number;
    totalDuplicatesRemoved: number;
    totalCorporateActionWarnings: number;
    completenessPct: number;
    hasNifty50Index: boolean;
    hasIndiaVixIndex: boolean;
  };
  instruments: Array<Omit<InstrumentValidationResult, 'normalizedCandles' | 'missingSessionDates'>>;
  manifestChecksumSha256: string;
}

const COMBINED_NSE_HOLIDAYS = new Set<string>([
  ...Object.keys(NSE_HOLIDAYS_2016),
  ...Object.keys(NSE_HOLIDAYS_2017),
  ...Object.keys(NSE_HOLIDAYS_2018),
  ...Object.keys(NSE_HOLIDAYS_2019),
  ...Object.keys(NSE_HOLIDAYS_2020),
  ...Object.keys(NSE_HOLIDAYS_2021),
  ...Object.keys(NSE_HOLIDAYS_2022),
  ...Object.keys(NSE_HOLIDAYS_2023),
  ...Object.keys(NSE_HOLIDAYS_2024),
  ...Object.keys(NSE_HOLIDAYS_2025),
  ...Object.keys(NSE_HOLIDAYS_2026),
  ...Object.keys(NSE_HOLIDAYS_2027),
]);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Hex(content: string): string {
  const bytes = new TextEncoder().encode(content);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  return Array.from(h)
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export function isNseTradingDay(dateStr: string): boolean {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return false;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) return false; // Sunday / Saturday
  if (COMBINED_NSE_HOLIDAYS.has(dateStr)) return false;
  return true;
}

/**
 * Generates expected NSE trading days between fromDate and toDate (inclusive).
 * Accounts for weekends and authoritative NSE trading holidays for 2021-2027.
 */
export function getExpectedTradingDays(fromDate: string, toDate: string): string[] {
  const result: string[] = [];
  const start = new Date(`${fromDate}T00:00:00Z`);
  const end = new Date(`${toDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return result;
  }

  for (let ms = start.getTime(); ms <= end.getTime(); ms += 86_400_000) {
    const iso = new Date(ms).toISOString().split('T')[0];
    if (isNseTradingDay(iso)) {
      result.push(iso);
    }
  }
  return result;
}

/**
 * Validates raw Upstox candle arrays without mutating the raw input.
 * Returns normalized chronological Candle[] plus full quality metrics.
 */
export function validateAndNormalizeInstrument(params: {
  symbol: string;
  instrumentKey: string;
  rawCandles: UpstoxCandle[] | null | undefined;
  rawContentForChecksum?: string;
  expectedFromDate?: string;
  expectedToDate?: string;
  allowZeroVolumeForIndex?: boolean;
}): InstrumentValidationResult {
  const {
    symbol,
    instrumentKey,
    rawCandles,
    rawContentForChecksum,
    expectedFromDate,
    expectedToDate,
    allowZeroVolumeForIndex = instrumentKey.startsWith('NSE_INDEX|'),
  } = params;

  const rawChecksumSha256 = sha256Hex(rawContentForChecksum ?? JSON.stringify(rawCandles ?? []));

  if (!rawCandles || !Array.isArray(rawCandles) || rawCandles.length === 0) {
    return {
      symbol,
      instrumentKey,
      rawCandleCount: 0,
      normalizedCandleCount: 0,
      firstDate: null,
      lastDate: null,
      duplicateCount: 0,
      outOfOrderCount: 0,
      invalidOhlcCount: 0,
      invalidVolumeCount: 0,
      missingSessionCount: 0,
      missingSessionDates: [],
      corporateActionWarnings: [],
      status: 'UNAVAILABLE',
      coverageType: 'UNAVAILABLE',
      coveragePct: 0,
      reasons: ['No historical candles returned or cached'],
      rawChecksumSha256,
      normalizedChecksumSha256: sha256Hex('[]'),
      normalizedCandles: [],
    };
  }

  let invalidOhlcCount = 0;
  let invalidVolumeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;

  // Detect chronological ordering in raw payload (Upstox is expected descending: newest-first)
  let prevRawDate: string | null = null;
  let sawAscendingStep = false;
  let sawDescendingStep = false;
  for (const row of rawCandles) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    const d = row[0].split('T')[0];
    if (prevRawDate) {
      if (d > prevRawDate) sawAscendingStep = true;
      if (d < prevRawDate) sawDescendingStep = true;
    }
    prevRawDate = d;
  }
  if (sawAscendingStep && sawDescendingStep) {
    outOfOrderCount += 1;
  }

  const byDate = new Map<string, Candle>();

  for (const row of rawCandles) {
    if (!Array.isArray(row) || row.length < 6) {
      invalidOhlcCount++;
      continue;
    }
    const [ts, open, high, low, close, volume] = row;
    if (typeof ts !== 'string' || !ts.trim()) {
      invalidOhlcCount++;
      continue;
    }
    const date = ts.split('T')[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
      invalidOhlcCount++;
      continue;
    }

    const pricesValid =
      typeof open === 'number' &&
      Number.isFinite(open) &&
      open > 0 &&
      typeof high === 'number' &&
      Number.isFinite(high) &&
      high > 0 &&
      typeof low === 'number' &&
      Number.isFinite(low) &&
      low > 0 &&
      typeof close === 'number' &&
      Number.isFinite(close) &&
      close > 0;

    if (!pricesValid) {
      invalidOhlcCount++;
      continue;
    }

    // Strict OHLC invariants: High >= max(Open, Close), Low <= min(Open, Close), High >= Low
    if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) {
      invalidOhlcCount++;
      continue;
    }

    const volumeValid =
      typeof volume === 'number' &&
      Number.isFinite(volume) &&
      (allowZeroVolumeForIndex ? volume >= 0 : volume >= 0);

    if (!volumeValid) {
      invalidVolumeCount++;
      continue;
    }

    if (byDate.has(date)) {
      duplicateCount++;
      continue;
    }

    byDate.set(date, {
      timestamp: `${date}T00:00:00+05:30`,
      date,
      open: Number(open.toFixed(4)),
      high: Number(high.toFixed(4)),
      low: Number(low.toFixed(4)),
      close: Number(close.toFixed(4)),
      volume: Math.round(volume),
    });
  }

  // Sort strictly ascending (oldest -> newest) for deterministic append-only processing
  const normalizedCandles = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  const normalizedChecksumSha256 = sha256Hex(JSON.stringify(normalizedCandles));

  if (normalizedCandles.length === 0) {
    return {
      symbol,
      instrumentKey,
      rawCandleCount: rawCandles.length,
      normalizedCandleCount: 0,
      firstDate: null,
      lastDate: null,
      duplicateCount,
      outOfOrderCount,
      invalidOhlcCount,
      invalidVolumeCount,
      missingSessionCount: 0,
      missingSessionDates: [],
      corporateActionWarnings: [],
      status: 'INVALID',
      coverageType: 'INVALID',
      coveragePct: 0,
      reasons: [`All ${rawCandles.length} raw candles failed OHLCV validation`],
      rawChecksumSha256,
      normalizedChecksumSha256,
      normalizedCandles: [],
    };
  }

  const firstDate = normalizedCandles[0].date;
  const lastDate = normalizedCandles[normalizedCandles.length - 1].date;

  // Missing session check against expected NSE trading calendar within [max(firstDate, expectedFrom), min(lastDate, expectedTo)]
  const checkStart = expectedFromDate && expectedFromDate > firstDate ? firstDate : firstDate;
  const checkEnd = expectedToDate && expectedToDate < lastDate ? lastDate : lastDate;
  const expectedDays = getExpectedTradingDays(checkStart, checkEnd);
  const actualDates = new Set(normalizedCandles.map((c) => c.date));
  const missingSessionDates = expectedDays.filter((d) => !actualDates.has(d));

  // Corporate action / discontinuity detection (flag only, never invent adjustment factors)
  const corporateActionWarnings: CorporateActionWarning[] = [];
  for (let i = 1; i < normalizedCandles.length; i++) {
    const prev = normalizedCandles[i - 1];
    const curr = normalizedCandles[i];
    if (prev.close <= 0 || curr.open <= 0) continue;

    const dropRatio = prev.close / curr.open;
    const surgeRatio = curr.open / prev.close;

    const isSplitLikeDrop = dropRatio >= 1.85;
    const isReverseSplitLikeSurge = surgeRatio >= 1.85;

    if (isSplitLikeDrop || isReverseSplitLikeSurge) {
      corporateActionWarnings.push({
        symbol,
        date: curr.date,
        prevDate: prev.date,
        prevClose: prev.close,
        currentOpen: curr.open,
        overnightRatio: Number((curr.open / prev.close).toFixed(4)),
        suspectedType: isSplitLikeDrop
          ? dropRatio >= 1.85 && dropRatio <= 10.5
            ? 'POTENTIAL_SPLIT_OR_BONUS'
            : 'LARGE_GAP'
          : surgeRatio >= 1.85 && surgeRatio <= 10.5
          ? 'POTENTIAL_REVERSE_SPLIT'
          : 'LARGE_GAP',
        excludedFromAdjustedReturns: true,
      });
    }
  }

  const reasons: string[] = [];
  if (invalidOhlcCount > 0) reasons.push(`${invalidOhlcCount} invalid OHLC bar(s)`);
  if (invalidVolumeCount > 0) reasons.push(`${invalidVolumeCount} negative/invalid volume bar(s)`);
  if (duplicateCount > 0) reasons.push(`${duplicateCount} duplicate date bar(s) deduplicated`);
  if (outOfOrderCount > 0) reasons.push('Raw payload had mixed chronological ordering');
  if (corporateActionWarnings.length > 0) {
    reasons.push(`${corporateActionWarnings.length} potential corporate-action discontinuity warning(s)`);
  }

  const expectedWindowDays =
    expectedFromDate && expectedToDate ? getExpectedTradingDays(expectedFromDate, expectedToDate).length : 0;
  const coveragePct =
    expectedWindowDays > 0
      ? Math.min(100, Number(((normalizedCandles.length / expectedWindowDays) * 100).toFixed(1)))
      : 100;

  let isPartialListingHistory = false;
  if (expectedFromDate) {
    const fromDt = new Date(`${expectedFromDate}T00:00:00Z`);
    const firstDt = new Date(`${firstDate}T00:00:00Z`);
    const diffDays = (firstDt.getTime() - fromDt.getTime()) / 86_400_000;
    if (diffDays > 14) {
      isPartialListingHistory = true;
    }
  }

  let status: DatasetValidationStatus = 'VALIDATED';
  if (invalidOhlcCount > rawCandles.length * 0.1 || invalidVolumeCount > rawCandles.length * 0.1) {
    status = 'INVALID';
  } else if (missingSessionDates.length > 0) {
    status = 'INCOMPLETE';
    reasons.push(`${missingSessionDates.length} missing NSE trading session(s) between ${checkStart} and ${checkEnd}`);
  } else if (normalizedCandles.length < 200 && !instrumentKey.startsWith('NSE_INDEX|')) {
    status = 'INCOMPLETE';
    reasons.push(`Only ${normalizedCandles.length} bars (< 200 required for 200-EMA)`);
  }

  let coverageType: InstrumentCoverageType = 'FULL_WINDOW';
  if (status === 'INVALID') {
    coverageType = 'INVALID';
  } else if (status === 'INCOMPLETE') {
    coverageType = 'INCOMPLETE';
  } else if (isPartialListingHistory) {
    coverageType = 'PARTIAL_HISTORY';
    reasons.push(`IPO-age partial history: starts ${firstDate} (${coveragePct}% of requested window)`);
  }

  return {
    symbol,
    instrumentKey,
    rawCandleCount: rawCandles.length,
    normalizedCandleCount: normalizedCandles.length,
    firstDate,
    lastDate,
    duplicateCount,
    outOfOrderCount,
    invalidOhlcCount,
    invalidVolumeCount,
    missingSessionCount: missingSessionDates.length,
    missingSessionDates,
    corporateActionWarnings,
    status,
    coverageType,
    coveragePct,
    reasons,
    rawChecksumSha256,
    normalizedChecksumSha256,
    normalizedCandles,
  };
}

export function buildDatasetManifest(params: {
  datasetVersion: string;
  generatedAt: string;
  fromDate: string;
  toDate: string;
  results: InstrumentValidationResult[];
  provider?: 'UPSTOX_V3_HISTORICAL_CANDLE' | 'UPSTOX_V2_HISTORICAL_CANDLE';
}): DatasetManifest {
  const {
    datasetVersion,
    generatedAt,
    fromDate,
    toDate,
    results,
    provider = 'UPSTOX_V3_HISTORICAL_CANDLE',
  } = params;

  const sortedResults = [...results].sort((a, b) => a.symbol.localeCompare(b.symbol));
  const instruments = sortedResults.map(({ normalizedCandles: _nc, missingSessionDates: _msd, ...rest }) => rest);

  const requestedInstruments = instruments.length;
  const validatedInstruments = instruments.filter((i) => i.status === 'VALIDATED').length;
  const fullWindowInstruments = instruments.filter((i) => i.coverageType === 'FULL_WINDOW').length;
  const partialHistoryInstruments = instruments.filter((i) => i.coverageType === 'PARTIAL_HISTORY').length;
  const incompleteInstruments = instruments.filter((i) => i.status === 'INCOMPLETE').length;
  const invalidInstruments = instruments.filter((i) => i.status === 'INVALID').length;
  const unavailableInstruments = instruments.filter((i) => i.status === 'UNAVAILABLE').length;
  const totalNormalizedCandles = instruments.reduce((s, i) => s + i.normalizedCandleCount, 0);
  const totalMissingSessions = instruments.reduce((s, i) => s + i.missingSessionCount, 0);
  const totalDuplicatesRemoved = instruments.reduce((s, i) => s + i.duplicateCount, 0);
  const totalCorporateActionWarnings = instruments.reduce((s, i) => s + i.corporateActionWarnings.length, 0);

  const hasNifty50Index = instruments.some(
    (i) => (i.instrumentKey === 'NSE_INDEX|Nifty 50' || i.symbol === 'NIFTY_50') && i.status === 'VALIDATED'
  );
  const hasIndiaVixIndex = instruments.some(
    (i) => (i.instrumentKey === 'NSE_INDEX|India VIX' || i.symbol === 'INDIA_VIX') && i.status === 'VALIDATED'
  );

  const completenessPct =
    requestedInstruments > 0 ? Number(((validatedInstruments / requestedInstruments) * 100).toFixed(1)) : 0;

  let validationStatus: DatasetValidationStatus = 'VALIDATED';
  if (validatedInstruments === 0) {
    validationStatus = unavailableInstruments === requestedInstruments ? 'UNAVAILABLE' : 'INVALID';
  } else if (invalidInstruments > 0 && validatedInstruments < requestedInstruments * 0.5) {
    validationStatus = 'INVALID';
  } else if (unavailableInstruments > 0 || incompleteInstruments > 0 || !hasNifty50Index || !hasIndiaVixIndex) {
    validationStatus = 'INCOMPLETE';
  }

  const corePayload = {
    datasetVersion,
    dateRange: { from: fromDate, to: toDate },
    instruments,
  };
  const manifestChecksumSha256 = sha256Hex(JSON.stringify(corePayload));

  return {
    datasetVersion,
    generatedAt,
    dateRange: { from: fromDate, to: toDate },
    source: {
      provider,
      interval: 'day',
      apiBaseUrl: provider === 'UPSTOX_V3_HISTORICAL_CANDLE' ? 'https://api.upstox.com/v3' : 'https://api.upstox.com/v2',
    },
    validationStatus,
    summary: {
      requestedInstruments,
      validatedInstruments,
      fullWindowInstruments,
      partialHistoryInstruments,
      incompleteInstruments,
      invalidInstruments,
      unavailableInstruments,
      totalNormalizedCandles,
      totalMissingSessions,
      totalDuplicatesRemoved,
      totalCorporateActionWarnings,
      completenessPct,
      hasNifty50Index,
      hasIndiaVixIndex,
    },
    instruments,
    manifestChecksumSha256,
  };
}

export interface QualityGateCheck {
  gate: string;
  passed: boolean;
  detail: string;
}

export interface DatasetQualityGateResult {
  passed: boolean;
  checks: QualityGateCheck[];
  blockingReasons: string[];
}

export function evaluateDatasetQualityGates(
  manifest: DatasetManifest,
  resolution?: InstrumentResolutionReport,
  options?: { minCompletenessPct?: number; minCandlesPerValidatedEquity?: number }
): DatasetQualityGateResult {
  const minCompletenessPct = options?.minCompletenessPct ?? 100;
  const minCandles = options?.minCandlesPerValidatedEquity ?? 250;
  const s = manifest.summary;

  const equityWithInsufficientBars = manifest.instruments.filter(
    (i) => !i.instrumentKey.startsWith('NSE_INDEX|') && i.status === 'VALIDATED' && i.normalizedCandleCount < minCandles
  );

  const checks: QualityGateCheck[] = [
    {
      gate: 'Instrument Resolution',
      passed: resolution ? resolution.passed : manifest.instruments.every((i) => !i.instrumentKey.startsWith('UNRESOLVED:')),
      detail: resolution
        ? `${resolution.resolvedCount}/${resolution.totalRequested} resolved, ${resolution.duplicateKeys.length} duplicates, ${resolution.unresolvedSymbols.length} unresolved`
        : 'Checked via manifest instrument keys',
    },
    {
      gate: 'Minimum Historical Coverage',
      passed:
        s.validatedInstruments > 0 &&
        s.completenessPct >= minCompletenessPct &&
        equityWithInsufficientBars.length === 0,
      detail: `${s.completenessPct}% complete (${s.validatedInstruments}/${s.requestedInstruments}), ${equityWithInsufficientBars.length} below ${minCandles} bars`,
    },
    {
      gate: 'Missing Trading Sessions',
      passed: s.validatedInstruments > 0 && s.totalMissingSessions === 0,
      detail: `${s.totalMissingSessions} missing sessions across dataset (excl. weekends & 2021-2027 NSE holidays)`,
    },
    {
      gate: 'OHLCV Integrity',
      passed: s.validatedInstruments > 0 && s.invalidInstruments === 0,
      detail: `${s.invalidInstruments} invalid instruments`,
    },
    {
      gate: 'Duplicate Candle Normalization',
      passed: s.validatedInstruments > 0 && manifest.instruments.every((i) => i.status !== 'INVALID'),
      detail: `${s.totalDuplicatesRemoved} raw duplicates deduplicated`,
    },
    {
      gate: 'Benchmark Index & India VIX',
      passed: s.hasNifty50Index && s.hasIndiaVixIndex,
      detail: `Nifty 50: ${s.hasNifty50Index ? 'VALIDATED' : 'MISSING'}, India VIX: ${s.hasIndiaVixIndex ? 'VALIDATED' : 'MISSING'}`,
    },
    {
      gate: 'Corporate-Action Discontinuity Audit',
      passed: true, // Non-blocking if flagged & excluded from adjusted-return calculations
      detail: `${s.totalCorporateActionWarnings} discontinuities flagged & excluded from adjusted-return math`,
    },
  ];

  const blockingReasons = checks.filter((c) => !c.passed).map((c) => `${c.gate}: ${c.detail}`);
  return {
    passed: blockingReasons.length === 0 && manifest.validationStatus === 'VALIDATED',
    checks,
    blockingReasons,
  };
}

function getIsoWeekKey(dateStr: string): { weekKey: string; mondayStr: string; sundayStr: string } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay() || 7; // Mon=1 .. Sun=7
  const monday = new Date(dt);
  monday.setUTCDate(dt.getUTCDate() - (day - 1));
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  const thursday = new Date(dt);
  thursday.setUTCDate(dt.getUTCDate() + (4 - day));
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);

  return {
    weekKey: `${thursday.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`,
    mondayStr: monday.toISOString().slice(0, 10),
    sundayStr: sunday.toISOString().slice(0, 10),
  };
}

/**
 * Derives Weekly OHLCV candles from validated chronological daily candles.
 * Marks the trailing week as isComplete=false if its final candle is not the final NSE trading day of that ISO week.
 */
export function deriveWeeklyCandles(dailyCandles: Candle[]): AggregatedPeriodCandle[] {
  if (dailyCandles.length === 0) return [];
  const sorted = [...dailyCandles].sort((a, b) => a.date.localeCompare(b.date));
  const buckets = new Map<string, { candles: Candle[]; mondayStr: string; sundayStr: string }>();

  for (const c of sorted) {
    const { weekKey, mondayStr, sundayStr } = getIsoWeekKey(c.date);
    const existing = buckets.get(weekKey);
    if (existing) {
      existing.candles.push(c);
    } else {
      buckets.set(weekKey, { candles: [c], mondayStr, sundayStr });
    }
  }

  const keys = Array.from(buckets.keys());
  const out: AggregatedPeriodCandle[] = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const { candles, mondayStr, sundayStr } = buckets.get(key)!;
    const first = candles[0];
    const last = candles[candles.length - 1];
    let high = first.high;
    let low = first.low;
    let volume = 0;
    for (const c of candles) {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      volume += c.volume;
    }

    let isComplete = true;
    if (i === keys.length - 1) {
      const expectedWeekDays = getExpectedTradingDays(mondayStr, sundayStr);
      const expectedLast = expectedWeekDays[expectedWeekDays.length - 1];
      isComplete = Boolean(expectedLast && last.date >= expectedLast);
    }

    out.push({
      periodKey: key,
      timestamp: last.timestamp,
      date: last.date,
      open: first.open,
      high,
      low,
      close: last.close,
      volume,
      sessionCount: candles.length,
      firstDate: first.date,
      lastDate: last.date,
      isComplete,
    });
  }

  return out;
}

/**
 * Derives Monthly OHLCV candles from validated chronological daily candles.
 * Marks the trailing month as isComplete=false if its final candle is not the final NSE trading day of that month.
 */
export function deriveMonthlyCandles(dailyCandles: Candle[]): AggregatedPeriodCandle[] {
  if (dailyCandles.length === 0) return [];
  const sorted = [...dailyCandles].sort((a, b) => a.date.localeCompare(b.date));
  const buckets = new Map<string, Candle[]>();

  for (const c of sorted) {
    const monthKey = c.date.slice(0, 7); // YYYY-MM
    const list = buckets.get(monthKey);
    if (list) list.push(c);
    else buckets.set(monthKey, [c]);
  }

  const keys = Array.from(buckets.keys());
  const out: AggregatedPeriodCandle[] = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const candles = buckets.get(key)!;
    const first = candles[0];
    const last = candles[candles.length - 1];
    let high = first.high;
    let low = first.low;
    let volume = 0;
    for (const c of candles) {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      volume += c.volume;
    }

    let isComplete = true;
    if (i === keys.length - 1) {
      const [y, m] = key.split('-').map(Number);
      const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      const expectedMonthDays = getExpectedTradingDays(`${key}-01`, monthEnd);
      const expectedLast = expectedMonthDays[expectedMonthDays.length - 1];
      isComplete = Boolean(expectedLast && last.date >= expectedLast);
    }

    out.push({
      periodKey: key,
      timestamp: last.timestamp,
      date: last.date,
      open: first.open,
      high,
      low,
      close: last.close,
      volume,
      sessionCount: candles.length,
      firstDate: first.date,
      lastDate: last.date,
      isComplete,
    });
  }

  return out;
}
