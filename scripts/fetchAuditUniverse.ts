/**
 * P0.1 Historical NSE Data Hydrator
 *
 * Fetches up to 5 years of daily OHLCV candles from Upstox v2 Historical Candle API
 * for Nifty 50, Nifty 100, Random-25 audit subset, and Benchmark Indices (Nifty 50 & India VIX).
 *
 * Usage:
 *   UPSTOX_ACCESS_TOKEN=... npx tsx scripts/fetchAuditUniverse.ts [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] [--universe=all|nifty50|nifty100|random25] [--incremental] [--force]
 *
 * Strict Rules:
 * - Never hardcodes credentials; reads UPSTOX_ACCESS_TOKEN from environment.
 * - Never fabricates or synthesizes candles for unavailable instruments.
 * - Saves immutable raw API payloads separately from normalized data.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  AuditInstrumentSpec,
  AuditUniverseScope,
  buildAuditUniverse,
  buildMasterInstrumentMap,
  MasterInstrumentEntry,
} from '../src/data/auditUniverse';
import type { UpstoxCandle } from '../src/types/upstox';

export const RAW_CACHE_DIR = path.resolve(process.cwd(), '.cache/nse-audit/raw');
export const METADATA_CACHE_DIR = path.resolve(process.cwd(), '.cache/nse-audit/metadata');
export const RANDOM_25_CACHE_DIR = path.resolve(process.cwd(), '.cache/upstox-random-25');

export interface RawCachedInstrumentPayload {
  status: 'success';
  symbol: string;
  instrumentKey: string;
  bucket: string;
  fetchedAt: string;
  requestedFrom: string;
  requestedTo: string;
  data: {
    candles: UpstoxCandle[];
  };
}

export interface HydrationProgressRecord {
  symbol: string;
  instrumentKey: string;
  status: 'COMPLETED' | 'FAILED' | 'SKIPPED_EXISTING';
  candleCount: number;
  firstDate: string | null;
  lastDate: string | null;
  error?: string;
  updatedAt: string;
}

export interface HydrationOptions {
  fromDate: string;
  toDate: string;
  accessToken: string;
  apiVersion?: 'v3' | 'v2';
  rawDir?: string;
  random25Dir?: string;
  incremental?: boolean;
  force?: boolean;
  chunkDays?: number;
  minIntervalMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

export function buildHistoricalCandleUrl(
  instrumentKey: string,
  fromDate: string,
  toDate: string,
  apiVersion: 'v3' | 'v2' = 'v3'
): string {
  const encodedKey = encodeURIComponent(instrumentKey);
  if (apiVersion === 'v2') {
    return `https://api.upstox.com/v2/historical-candle/${encodedKey}/day/${toDate}/${fromDate}`;
  }
  return `https://api.upstox.com/v3/historical-candle/${encodedKey}/days/1/${toDate}/${fromDate}`;
}

export function sanitizeInstrumentKey(instrumentKey: string): string {
  return instrumentKey.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function addDaysUtc(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function buildDateChunks(fromDate: string, toDate: string, chunkDays = 365): Array<{ from: string; to: string }> {
  if (fromDate > toDate) return [];
  const chunks: Array<{ from: string; to: string }> = [];
  let cursor = fromDate;
  while (cursor <= toDate) {
    const candidateEnd = addDaysUtc(cursor, chunkDays - 1);
    const chunkEnd = candidateEnd < toDate ? candidateEnd : toDate;
    chunks.push({ from: cursor, to: chunkEnd });
    cursor = addDaysUtc(chunkEnd, 1);
  }
  return chunks;
}

export function mergeRawUpstoxCandles(existing: UpstoxCandle[], incoming: UpstoxCandle[]): UpstoxCandle[] {
  const byTimestamp = new Map<string, UpstoxCandle>();
  for (const c of existing) {
    if (Array.isArray(c) && typeof c[0] === 'string') {
      byTimestamp.set(c[0], c);
    }
  }
  for (const c of incoming) {
    if (Array.isArray(c) && typeof c[0] === 'string') {
      byTimestamp.set(c[0], c);
    }
  }
  // Upstox returns reverse-chronological; keep deterministic chronological or reverse-chronological?
  // Store sorted ascending by timestamp so raw chunks merge cleanly; SwingEngine.parseChronologicalCandles handles any order.
  return Array.from(byTimestamp.values()).sort((a, b) => a[0].localeCompare(b[0]));
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchUpstoxChunkWithRetry(params: {
  instrumentKey: string;
  fromDate: string;
  toDate: string;
  accessToken: string;
  apiVersion: 'v3' | 'v2';
  maxRetries: number;
  baseBackoffMs: number;
  fetchImpl: typeof fetch;
  sleepImpl: (ms: number) => Promise<void>;
}): Promise<UpstoxCandle[]> {
  const { instrumentKey, fromDate, toDate, accessToken, apiVersion, maxRetries, baseBackoffMs, fetchImpl, sleepImpl } = params;
  const url = buildHistoricalCandleUrl(instrumentKey, fromDate, toDate, apiVersion);

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });

      if (response.status === 429 || response.status >= 500) {
        const retryAfterHeader = response.headers?.get?.('retry-after');
        const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 0;
        const backoff = Math.max(retryAfterMs, baseBackoffMs * Math.pow(2, attempt));
        lastError = new Error(`HTTP ${response.status} from Upstox for ${instrumentKey} (${fromDate}..${toDate})`);
        if (attempt < maxRetries) {
          await sleepImpl(backoff);
          continue;
        }
        throw lastError;
      }

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status} for ${instrumentKey}: ${bodyText.slice(0, 200)}`);
      }

      const json = (await response.json()) as {
        status?: string;
        data?: { candles?: UpstoxCandle[] };
        errors?: Array<{ message?: string }>;
      };

      if (json.status && json.status !== 'success') {
        const msg = json.errors?.map((e) => e.message).filter(Boolean).join('; ') || json.status;
        throw new Error(`Upstox API error for ${instrumentKey}: ${msg}`);
      }

      return Array.isArray(json.data?.candles) ? json.data!.candles : [];
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      // Do not retry 4xx client errors (except 429 handled above)
      if (/HTTP 4\d\d/.test(lastError.message) && !lastError.message.includes('HTTP 429')) {
        throw lastError;
      }
      if (attempt < maxRetries) {
        await sleepImpl(baseBackoffMs * Math.pow(2, attempt));
      }
    }
  }

  throw lastError ?? new Error(`Failed to fetch ${instrumentKey}`);
}

export async function hydrateInstrument(
  spec: AuditInstrumentSpec,
  options: HydrationOptions
): Promise<HydrationProgressRecord> {
  const apiVersion = options.apiVersion ?? 'v3';
  const rawDir = options.rawDir ?? RAW_CACHE_DIR;
  const random25Dir = options.random25Dir ?? RANDOM_25_CACHE_DIR;
  const chunkDays = options.chunkDays ?? 365;
  const minIntervalMs = options.minIntervalMs ?? 250;
  const maxRetries = options.maxRetries ?? 3;
  const baseBackoffMs = options.baseBackoffMs ?? 400;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl = options.sleepImpl ?? defaultSleep;

  fs.mkdirSync(rawDir, { recursive: true });
  if (spec.inRandom25) {
    fs.mkdirSync(random25Dir, { recursive: true });
  }

  const rawFilePath = path.join(rawDir, `${spec.symbol}.json`);
  let existingCandles: UpstoxCandle[] = [];
  let effectiveFrom = options.fromDate;

  if (fs.existsSync(rawFilePath) && !options.force) {
    try {
      const existingPayload = JSON.parse(fs.readFileSync(rawFilePath, 'utf-8')) as RawCachedInstrumentPayload;
      if (Array.isArray(existingPayload?.data?.candles) && existingPayload.data.candles.length > 0) {
        existingCandles = existingPayload.data.candles;
        const sortedExisting = mergeRawUpstoxCandles(existingCandles, []);
        const existingFirst = sortedExisting[0][0].slice(0, 10);
        const existingLast = sortedExisting[sortedExisting.length - 1][0].slice(0, 10);

        if (!options.incremental && existingFirst <= addDaysUtc(options.fromDate, 10) && existingLast >= addDaysUtc(options.toDate, -3)) {
          return {
            symbol: spec.symbol,
            instrumentKey: spec.instrumentKey,
            status: 'SKIPPED_EXISTING',
            candleCount: sortedExisting.length,
            firstDate: existingFirst,
            lastDate: existingLast,
            updatedAt: new Date().toISOString(),
          };
        }

        if (options.incremental && existingLast >= options.toDate) {
          return {
            symbol: spec.symbol,
            instrumentKey: spec.instrumentKey,
            status: 'SKIPPED_EXISTING',
            candleCount: sortedExisting.length,
            firstDate: existingFirst,
            lastDate: existingLast,
            updatedAt: new Date().toISOString(),
          };
        }

        if (options.incremental && existingLast >= options.fromDate) {
          effectiveFrom = addDaysUtc(existingLast, 1);
        }
      }
    } catch {
      // Corrupted existing cache file: re-hydrate from scratch
      existingCandles = [];
      effectiveFrom = options.fromDate;
    }
  }

  if (spec.instrumentKey.startsWith('UNRESOLVED:')) {
    return {
      symbol: spec.symbol,
      instrumentKey: spec.instrumentKey,
      status: 'FAILED',
      candleCount: existingCandles.length,
      firstDate: null,
      lastDate: null,
      error: `Instrument key unresolved in public/instruments.json for ${spec.symbol}`,
      updatedAt: new Date().toISOString(),
    };
  }

  const chunks = buildDateChunks(effectiveFrom, options.toDate, chunkDays);
  const downloadedCandles: UpstoxCandle[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (i > 0 && minIntervalMs > 0) {
      await sleepImpl(minIntervalMs);
    }
    const chunkCandles = await fetchUpstoxChunkWithRetry({
      instrumentKey: spec.instrumentKey,
      fromDate: chunk.from,
      toDate: chunk.to,
      accessToken: options.accessToken,
      apiVersion,
      maxRetries,
      baseBackoffMs,
      fetchImpl,
      sleepImpl,
    });
    downloadedCandles.push(...chunkCandles);
  }

  const mergedCandles = mergeRawUpstoxCandles(existingCandles, downloadedCandles);
  if (mergedCandles.length === 0) {
    return {
      symbol: spec.symbol,
      instrumentKey: spec.instrumentKey,
      status: 'FAILED',
      candleCount: 0,
      firstDate: null,
      lastDate: null,
      error: 'Upstox returned 0 historical candles for requested range',
      updatedAt: new Date().toISOString(),
    };
  }

  const payload: RawCachedInstrumentPayload = {
    status: 'success',
    symbol: spec.symbol,
    instrumentKey: spec.instrumentKey,
    bucket: spec.bucket,
    fetchedAt: new Date().toISOString(),
    requestedFrom: options.fromDate,
    requestedTo: options.toDate,
    data: {
      candles: mergedCandles,
    },
  };

  // Atomic write via temp file to protect against interrupted downloads
  const tmpPath = `${rawFilePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpPath, rawFilePath);

  if (spec.inRandom25) {
    const r25Path = path.join(random25Dir, `${sanitizeInstrumentKey(spec.instrumentKey)}.json`);
    const r25Tmp = `${r25Path}.tmp`;
    fs.writeFileSync(r25Tmp, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(r25Tmp, r25Path);
  }

  return {
    symbol: spec.symbol,
    instrumentKey: spec.instrumentKey,
    status: 'COMPLETED',
    candleCount: mergedCandles.length,
    firstDate: mergedCandles[0][0].slice(0, 10),
    lastDate: mergedCandles[mergedCandles.length - 1][0].slice(0, 10),
    updatedAt: new Date().toISOString(),
  };
}

function parseCliArgs(argv: string[]): {
  fromDate: string;
  toDate: string;
  universe: AuditUniverseScope;
  apiVersion: 'v3' | 'v2';
  incremental: boolean;
  force: boolean;
} {
  const now = new Date();
  const toDefault = now.toISOString().slice(0, 10);
  const tenYearsAgo = new Date(Date.UTC(now.getUTCFullYear() - 10, now.getUTCMonth(), now.getUTCDate()))
    .toISOString()
    .slice(0, 10);

  let fromDate = tenYearsAgo;
  let toDate = toDefault;
  let universe: AuditUniverseScope = 'all';
  let apiVersion: 'v3' | 'v2' = 'v3';
  let incremental = false;
  let force = false;

  for (const arg of argv) {
    if (arg.startsWith('--from=')) fromDate = arg.slice('--from='.length);
    else if (arg.startsWith('--to=')) toDate = arg.slice('--to='.length);
    else if (arg.startsWith('--universe=')) {
      const val = arg.slice('--universe='.length) as AuditUniverseScope;
      if (['all', 'nifty50', 'nifty100', 'random25'].includes(val)) universe = val;
    } else if (arg === '--api=v2') apiVersion = 'v2';
    else if (arg === '--api=v3') apiVersion = 'v3';
    else if (arg === '--incremental') incremental = true;
    else if (arg === '--force') force = true;
  }

  return { fromDate, toDate, universe, apiVersion, incremental, force };
}

export function loadMasterInstrumentMapFromDisk(): Map<string, { name: string; instrumentKey: string }> {
  const masterPath = path.resolve(process.cwd(), 'public/instruments.json');
  if (!fs.existsSync(masterPath)) return new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(masterPath, 'utf-8')) as
      | MasterInstrumentEntry[]
      | { instruments?: MasterInstrumentEntry[] };
    const rows = Array.isArray(raw) ? raw : Array.isArray(raw?.instruments) ? raw.instruments : [];
    return buildMasterInstrumentMap(rows);
  } catch {
    return new Map();
  }
}

async function main() {
  const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
  if (!accessToken) {
    console.error('❌ UPSTOX_ACCESS_TOKEN environment variable is required to hydrate live NSE data.');
    console.error('   Example: $env:UPSTOX_ACCESS_TOKEN="<token>"; npm run data:hydrate');
    process.exit(1);
  }

  const cli = parseCliArgs(process.argv.slice(2));
  const masterMap = loadMasterInstrumentMapFromDisk();
  const instruments = buildAuditUniverse(cli.universe, masterMap);

  fs.mkdirSync(RAW_CACHE_DIR, { recursive: true });
  fs.mkdirSync(METADATA_CACHE_DIR, { recursive: true });

  console.log(`\n=================================================================`);
  console.log(`STOCKINSIGHT P0.1.2 — 10-YEAR HISTORICAL NSE DATA HYDRATOR`);
  console.log(`=================================================================`);
  console.log(`API:      Upstox Historical Candle ${cli.apiVersion.toUpperCase()}`);
  console.log(`Universe: ${cli.universe} (${instruments.length} instruments)`);
  console.log(`Range:    ${cli.fromDate} -> ${cli.toDate}`);
  console.log(`Mode:     ${cli.incremental ? 'Incremental' : cli.force ? 'Force Full' : 'Resume / Skip Existing'}\n`);

  const progressPath = path.join(METADATA_CACHE_DIR, 'hydration-progress.json');
  const records: HydrationProgressRecord[] = [];

  for (let i = 0; i < instruments.length; i++) {
    const spec = instruments[i];
    try {
      const rec = await hydrateInstrument(spec, {
        fromDate: cli.fromDate,
        toDate: cli.toDate,
        accessToken,
        apiVersion: cli.apiVersion,
        incremental: cli.incremental,
        force: cli.force,
      });
      records.push(rec);
      const tag = rec.status === 'COMPLETED' ? '✅' : rec.status === 'SKIPPED_EXISTING' ? '⏭️' : '⚠️';
      console.log(
        `[${i + 1}/${instruments.length}] ${tag} ${rec.symbol.padEnd(12)} | ${rec.status.padEnd(16)} | ${rec.candleCount} bars (${rec.firstDate ?? 'N/A'} .. ${rec.lastDate ?? 'N/A'})${rec.error ? ` | ${rec.error}` : ''}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failRec: HydrationProgressRecord = {
        symbol: spec.symbol,
        instrumentKey: spec.instrumentKey,
        status: 'FAILED',
        candleCount: 0,
        firstDate: null,
        lastDate: null,
        error: msg,
        updatedAt: new Date().toISOString(),
      };
      records.push(failRec);
      console.error(`[${i + 1}/${instruments.length}] ❌ ${spec.symbol.padEnd(12)} | FAILED | ${msg}`);
    }

    fs.writeFileSync(progressPath, JSON.stringify({ updatedAt: new Date().toISOString(), records }, null, 2), 'utf-8');
    if (i < instruments.length - 1) {
      await defaultSleep(220);
    }
  }

  const completed = records.filter((r) => r.status === 'COMPLETED' || r.status === 'SKIPPED_EXISTING').length;
  const failed = records.filter((r) => r.status === 'FAILED').length;
  console.log(`\nHydration Complete: ${completed} succeeded/cached, ${failed} failed.`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  main().catch((err) => {
    console.error('Fatal hydration error:', err);
    process.exit(1);
  });
}
