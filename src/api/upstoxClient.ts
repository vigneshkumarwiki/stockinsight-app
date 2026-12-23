import { EvaluationInput } from '../engine';
import {
  UpstoxBalanceSheetResponse,
  UpstoxCandle,
  UpstoxCashFlowResponse,
  UpstoxHistoricalCandleResponse,
  UpstoxIncomeStatementResponse,
  UpstoxKeyRatiosResponse,
  UpstoxProfileResponse,
  UpstoxQuote,
  UpstoxShareHoldingsResponse,
  UpstoxHoldingsResponse,
  UpstoxCorporateActionsResponse,
  UpstoxNewsItem,
  UpstoxRawNewsRecord,
  UpstoxNewsResponse,
  UpstoxCompetitorItem,
  UpstoxCompetitorsResponse,
} from '../types/upstox';
import { Holding } from '../types/portfolio';
import { SearchService } from './searchService';
import { SessionResolver } from '../engine/sessionResolver';
import { MarketSessionState } from '../types/context';
import {
  SECTOR_PEER_SYMBOLS,
  computePositiveMedian,
  readSectorMedianCache,
  resolveCanonicalSectorKey,
  writeSectorMedianCache,
} from './sectorPeerBasket';

const LEGACY_TOKEN_STORAGE_KEY = 'stockinsight_upstox_token_v1';
const SESSION_TOKEN_STORAGE_KEY = 'wikira_upstox_session_token_v1';
const PERSISTENT_TOKEN_STORAGE_KEY = 'wikira_upstox_token_v1';
const FUND_CACHE_STORAGE_KEY = 'wikira_fund_cache_v1';
const FUND_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface CachedFundamentalBundle {
  profile: UpstoxProfileResponse;
  keyRatios: UpstoxKeyRatiosResponse;
  annualIncome: UpstoxIncomeStatementResponse;
  quarterlyIncome: UpstoxIncomeStatementResponse;
  balanceSheet: UpstoxBalanceSheetResponse;
  cashFlow: UpstoxCashFlowResponse;
  shareHoldings: UpstoxShareHoldingsResponse;
  corporateActions?: UpstoxCorporateActionsResponse;
  cachedAt: number;
}

export class UpstoxApiError extends Error {
  public status: number;
  public endpoint: string;

  constructor(status: number, endpoint: string, message: string) {
    super(message);
    this.name = 'UpstoxApiError';
    this.status = status;
    this.endpoint = endpoint;
  }
}

export interface QueueTask<T> {
  fn: () => Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: any) => void;
}

export class RequestQueue {
  private static activeCount = 0;
  private static maxConcurrent = 2;
  private static minIntervalMs = 200;
  private static lastRequestTime = 0;
  private static queue: QueueTask<any>[] = [];
  private static scheduledTimer: ReturnType<typeof setTimeout> | null = null;

  public static getMaxConcurrent(): number {
    return this.maxConcurrent;
  }

  public static getMinIntervalMs(): number {
    return this.minIntervalMs;
  }

  public static getActiveCount(): number {
    return this.activeCount;
  }

  public static getQueueLength(): number {
    return this.queue.length;
  }

  public static async enqueue<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ fn, resolve, reject });
      this.processQueue();
    });
  }

  private static processQueue() {
    if (this.activeCount >= this.maxConcurrent || this.queue.length === 0) {
      return;
    }

    const now = Date.now();
    const timeSinceLast = now - this.lastRequestTime;
    const waitTime = Math.max(0, this.minIntervalMs - timeSinceLast);

    if (waitTime > 0) {
      if (!this.scheduledTimer) {
        this.scheduledTimer = setTimeout(() => {
          this.scheduledTimer = null;
          this.processQueue();
        }, waitTime);
      }
      return;
    }

    const task = this.queue.shift();
    if (!task) return;

    this.activeCount++;
    this.lastRequestTime = Date.now();

    task
      .fn()
      .then((res) => {
        task.resolve(res);
      })
      .catch((err) => {
        task.reject(err);
      })
      .finally(() => {
        this.activeCount--;
        this.processQueue();
      });
  }
}

export class UpstoxClient {
  private token: string | null = null;
  private tokenCapabilities: { fundamentals: boolean } = { fundamentals: true };
  private peerMedianPeCache: Map<string, number | null> = new Map();
  private fundamentalCache: Map<string, CachedFundamentalBundle> = new Map();

  private readFundamentalCache(isin: string): CachedFundamentalBundle | null {
    const key = isin.toUpperCase();
    const mem = this.fundamentalCache.get(key);
    if (mem && Date.now() - mem.cachedAt <= FUND_CACHE_TTL_MS) {
      return mem;
    }
    if (typeof window === 'undefined' || !window.localStorage) return null;
    try {
      const raw = window.localStorage.getItem(`${FUND_CACHE_STORAGE_KEY}:${key}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CachedFundamentalBundle;
      if (!parsed || typeof parsed.cachedAt !== 'number') return null;
      if (Date.now() - parsed.cachedAt > FUND_CACHE_TTL_MS) {
        window.localStorage.removeItem(`${FUND_CACHE_STORAGE_KEY}:${key}`);
        return null;
      }
      this.fundamentalCache.set(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  private writeFundamentalCache(isin: string, bundle: Omit<CachedFundamentalBundle, 'cachedAt'>): void {
    const key = isin.toUpperCase();
    const entry: CachedFundamentalBundle = { ...bundle, cachedAt: Date.now() };
    this.fundamentalCache.set(key, entry);
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(`${FUND_CACHE_STORAGE_KEY}:${key}`, JSON.stringify(entry));
    } catch {
      // Ignore quota errors (memory cache remains active)
    }
  }

  public clearFundamentalCache(isin?: string): void {
    if (isin) {
      const key = isin.toUpperCase();
      this.fundamentalCache.delete(key);
      if (typeof window !== 'undefined' && window.localStorage) {
        try { window.localStorage.removeItem(`${FUND_CACHE_STORAGE_KEY}:${key}`); } catch {}
      }
      return;
    }
    this.fundamentalCache.clear();
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const toDelete: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith(`${FUND_CACHE_STORAGE_KEY}:`)) toDelete.push(k);
        }
        toDelete.forEach((k) => window.localStorage.removeItem(k));
      } catch {}
    }
  }
  // Route all browser requests through /upstox-api to utilize the reverse proxy and eliminate browser CORS blocking
  private baseUrl: string =
    typeof window !== 'undefined'
      ? '/upstox-api'
      : 'https://api.upstox.com';

  constructor(token?: string) {
    if (typeof window !== 'undefined' && !token) {
      try {
        const persisted =
          localStorage.getItem(PERSISTENT_TOKEN_STORAGE_KEY) ||
          localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY) ||
          sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
        if (persisted && persisted.trim().length > 10) {
          this.token = persisted.trim();
        } else {
          const envToken = (import.meta as { env?: Record<string, string | undefined> }).env
            ?.VITE_UPSTOX_ACCESS_TOKEN;
          if (envToken && envToken.trim().length > 10) {
            this.token = envToken.trim();
          }
        }
      } catch {
        // Ignore storage errors.
      }
    }
    if (token) {
      this.setToken(token);
    }
  }

  public setToken(token: string) {
    this.token = token.trim();
    this.tokenCapabilities.fundamentals = true;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(PERSISTENT_TOKEN_STORAGE_KEY, this.token);
        sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, this.token);
      } catch {
        // Ignore storage errors.
      }
    }
  }

  public clearToken() {
    this.token = null;
    this.tokenCapabilities.fundamentals = true;
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(PERSISTENT_TOKEN_STORAGE_KEY);
        localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
        sessionStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
  }

  public hasToken(): boolean {
    return Boolean(this.token && this.token.length > 10);
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  /**
   * Generic authorized GET request to Upstox with queuing, pacing, and 429 exponential backoff
   */
  private async get<T>(endpoint: string, params: Record<string, string> = {}): Promise<T> {
    if (!this.token) {
      return Promise.reject(new Error('Upstox Analytics Token is required for live data.'));
    }
    return RequestQueue.enqueue(async () => {
      return this.executeGet<T>(endpoint, params, 0);
    });
  }

  private async executeGet<T>(endpoint: string, params: Record<string, string>, retryCount: number): Promise<T> {
    if (!this.token) {
      throw new Error('Upstox Analytics Token is required for live data.');
    }

    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://api.upstox.com';
    const url = new URL(`${this.baseUrl}${endpoint}`, origin);
    Object.entries(params).forEach(([key, val]) => {
      if (!url.searchParams.has(key)) {
        url.searchParams.append(key, val);
      }
    });

    let response: Response;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);
      try {
        response = await fetch(url.toString(), {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${this.token}`,
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (networkErr: unknown) {
      const netMsg = (networkErr as Error).message || 'Failed to fetch (Network connection error)';
      console.error(`[Upstox API Network Error] Endpoint: ${endpoint} | Error: ${netMsg}`);
      throw new UpstoxApiError(
        0,
        endpoint,
        `Network connection failed while reaching Upstox endpoint ${endpoint}: ${netMsg}`
      );
    }

    // Handle 429 Rate Limit with bounded exponential backoff
    if (response.status === 429) {
      const MAX_RETRIES = 2;
      if (retryCount < MAX_RETRIES) {
        const backoffMs = 500 * Math.pow(2, retryCount) + Math.random() * 100;
        console.warn(`[Upstox Rate Limit 429] Endpoint: ${endpoint}. Retrying in ${Math.round(backoffMs)}ms (attempt ${retryCount + 1}/${MAX_RETRIES})...`);
        await new Promise((res) => setTimeout(res, backoffMs));
        return this.executeGet<T>(endpoint, params, retryCount + 1);
      }
      throw new UpstoxApiError(
        429,
        endpoint,
        `Upstox Rate Limit Exceeded (HTTP 429) on ${endpoint}. Rate limit persisted after ${MAX_RETRIES} retries.`
      );
    }

    if (!response.ok) {
      let errorText = await response.text();
      try {
        const errorJson = JSON.parse(errorText);
        if (errorJson.errors && Array.isArray(errorJson.errors) && errorJson.errors[0]?.message) {
          errorText = errorJson.errors[0].message;
        } else if (errorJson.message) {
          errorText = errorJson.message;
        }
      } catch {
        // Use raw text
      }

      console.error(`[Upstox API Error] Status: ${response.status} | Endpoint: ${endpoint} | Details: ${errorText}`);

      if (response.status === 401) {
        throw new UpstoxApiError(
          401,
          endpoint,
          `Upstox Token Expired or Unauthorized (HTTP 401) on ${endpoint}. Upstox access tokens expire daily at 3:30 AM IST. Please refresh your token at developer.upstox.com.`
        );
      }
      if (response.status === 403) {
        throw new UpstoxApiError(
          403,
          endpoint,
          `Upstox Access Forbidden / Unauthorized (HTTP 403) on ${endpoint}: ${errorText || 'Permission denied'}`
        );
      }
      throw new UpstoxApiError(
        response.status,
        endpoint,
        `Upstox API Error (HTTP ${response.status}) on ${endpoint}: ${errorText}`
      );
    }

    return response.json() as Promise<T>;
  }

  /**
   * Fetches a single live quote from Upstox.
   * All equity instrument keys must follow the broker format NSE_EQ|{ISIN}.
   */
  public async fetchLiveQuote(instrumentKeyOrSymbolOrIsin: string): Promise<UpstoxQuote> {
    const raw = instrumentKeyOrSymbolOrIsin.trim();
    let isin = '';

    if (raw.startsWith('NSE_EQ|') || raw.startsWith('BSE_EQ|')) {
      const part = raw.split('|')[1];
      if (part.startsWith('INE') || part.startsWith('INF')) {
        isin = part;
      } else {
        const known = SearchService.getInstrumentBySymbol(part.toUpperCase());
        isin = known?.isin || part;
      }
    } else if (raw.startsWith('INE') || raw.startsWith('INF')) {
      isin = raw;
    } else {
      const upper = raw.toUpperCase();
      const known = SearchService.getInstrumentBySymbol(upper);
      isin = known?.isin || upper;
    }

    const instrumentKey = `NSE_EQ|${isin}`;

    const response = await this.get<{ status: string; data: Record<string, UpstoxQuote> }>(
      '/v2/market-quote/quotes',
      { instrument_key: instrumentKey }
    );

    if (response && response.data) {
      const quotesList = Object.values(response.data);
      const symbol = isin ? SearchService.getInstrumentByIsin(isin)?.symbol?.toUpperCase() : null;

      const quote =
        response.data[instrumentKey] ||
        response.data[instrumentKey.replace('|', ':')] ||
        (isin ? response.data[`NSE_EQ|${isin}`] || response.data[`NSE_EQ:${isin}`] : null) ||
        (symbol ? response.data[`NSE_EQ:${symbol}`] || response.data[`NSE_EQ|${symbol}`] : null) ||
        quotesList.find((q) => q && (q.instrument_token === instrumentKey || (isin && q.instrument_token === `NSE_EQ|${isin}`))) ||
        (quotesList.length === 1 && quotesList[0] ? quotesList[0] : null) ||
        null;

      if (quote) {
        const nestedOhlc = (quote as { ohlc?: { open?: number; high?: number; low?: number; close?: number } }).ohlc;
        if (nestedOhlc) {
          if ((!quote.open || quote.open <= 0) && typeof nestedOhlc.open === 'number') quote.open = nestedOhlc.open;
          if ((!quote.high || quote.high <= 0) && typeof nestedOhlc.high === 'number') quote.high = nestedOhlc.high;
          if ((!quote.low || quote.low <= 0) && typeof nestedOhlc.low === 'number') quote.low = nestedOhlc.low;
          if ((!quote.close || quote.close <= 0) && typeof nestedOhlc.close === 'number') quote.close = nestedOhlc.close;
        }
        // Rule 4: Off-Market Quote Fallback
        if (quote.volume === 0 || quote.last_price <= 0 || isNaN(quote.last_price)) {
          if (quote.close && quote.close > 0) {
            quote.last_price = quote.close;
          } else if (quote.average_price && quote.average_price > 0) {
            quote.last_price = quote.average_price;
          }
        }
        return quote;
      }
    }

    throw new UpstoxApiError(404, '/v2/market-quote/quotes', `No quote data returned for instrument ${instrumentKey}`);
  }

  /**
   * Fetches market quotes in a single batch request for up to 500 instrument keys.
   * Chunks requests if keys > 500.
   * Deduplicates keys and preserves stock isolation.
   * Does NOT fan out into individual requests upon batch failure.
   */
  public async fetchMarketQuotesBatch(
    instrumentKeys: string[]
  ): Promise<Record<string, UpstoxQuote | null>> {
    if (!instrumentKeys || instrumentKeys.length === 0) {
      return {};
    }

    // 1. Format and deduplicate instrument keys strictly as NSE_EQ|{ISIN}
    const formattedKeys = Array.from(
      new Set(
        instrumentKeys.map((k) => {
          const raw = k.trim();
          let suffix = raw;
          let prefix = 'NSE_EQ';
          if (raw.startsWith('NSE_EQ|') || raw.startsWith('BSE_EQ|')) {
            const parts = raw.split('|');
            prefix = parts[0];
            suffix = parts[1] || '';
          }
          if (suffix.startsWith('INE') || suffix.startsWith('INF')) {
            return `${prefix}|${suffix}`;
          }
          const upper = suffix.toUpperCase();
          const known = SearchService.getInstrumentBySymbol(upper);
          const isin = known?.isin || upper;
          return `${prefix}|${isin}`;
        })
      )
    );

    const resultMap: Record<string, UpstoxQuote | null> = {};
    formattedKeys.forEach((key) => {
      resultMap[key] = null;
    });

    // 2. Chunk in batches of 500
    const CHUNK_SIZE = 500;
    const chunks: string[][] = [];
    for (let i = 0; i < formattedKeys.length; i += CHUNK_SIZE) {
      chunks.push(formattedKeys.slice(i, i + CHUNK_SIZE));
    }

    for (const chunk of chunks) {
      const keysParam = chunk.join(',');
      try {
        const response = await this.get<{ status: string; data: Record<string, UpstoxQuote> }>(
          '/v2/market-quote/quotes',
          { instrument_key: keysParam }
        );

        if (response && response.data) {
          const quotesList = Object.values(response.data);
          chunk.forEach((key) => {
            const rawKeyPart = key.includes('|') ? key.split('|')[1] : key;
            const symbol = SearchService.getInstrumentByIsin(rawKeyPart)?.symbol?.toUpperCase();

            const rawQuote =
              response.data[key] ||
              response.data[key.replace('|', ':')] ||
              response.data[key.replace('NSE_EQ|', 'NSE_EQ:')] ||
              (symbol ? response.data[`NSE_EQ:${symbol}`] || response.data[`NSE_EQ|${symbol}`] : null) ||
              quotesList.find((q) => q && (q.instrument_token === key || q.instrument_token === `NSE_EQ|${rawKeyPart}`)) ||
              null;

            if (rawQuote) {
              // Rule 4: Legitimate exchange closing price fallback (off-market)
              if (rawQuote.volume === 0 || rawQuote.last_price <= 0 || isNaN(rawQuote.last_price)) {
                if (rawQuote.close && rawQuote.close > 0) {
                  rawQuote.last_price = rawQuote.close;
                } else if (rawQuote.average_price && rawQuote.average_price > 0) {
                  rawQuote.last_price = rawQuote.average_price;
                }
              }
              rawQuote.instrument_token = key;
              resultMap[key] = rawQuote;
            }
          });
        }
      } catch (err: unknown) {
        console.error(`[Upstox Batch Quote Error] Batch request for ${chunk.length} instruments failed:`, err);
        // Strict invariant: Do NOT fan out into individual requests
        // Leave resultMap entries as null for this chunk
      }
    }

    return resultMap;
  }

  /**
   * Fetches real-time intraday candles from Upstox v2 API
   */
  public async fetchIntradayCandles(
    instrumentKey: string,
    interval: '1minute' | '30minute' = '1minute'
  ): Promise<UpstoxCandle[]> {
    try {
      const res = await this.get<UpstoxHistoricalCandleResponse>(
        `/v2/historical-candle/intraday/${encodeURIComponent(instrumentKey)}/${interval}`
      );
      if (res?.data?.candles && Array.isArray(res.data.candles) && res.data.candles.length > 0) {
        return res.data.candles;
      }
    } catch {
      // Intraday endpoint is optional/fallback
    }
    return [];
  }

  /**
   * Fetches daily historical candles for an instrument key over up to 10 years
   * using Upstox Historical Candle API V3 (with V2 chunked fallback).
   */
  public async fetchHistoricalCandles(
    instrumentKey: string,
    toDate?: string,
    fromDate?: string
  ): Promise<UpstoxCandle[]> {
    const now = new Date();
    const to = toDate || now.toISOString().split('T')[0];
    const tenYearsAgo = new Date(Date.UTC(now.getUTCFullYear() - 10, now.getUTCMonth(), now.getUTCDate()))
      .toISOString()
      .split('T')[0];
    const from = fromDate || tenYearsAgo;
    const encKey = encodeURIComponent(instrumentKey);

    // Split into <= 1825-day (5-year) chunks for Upstox V3 reliability
    const chunks: Array<{ from: string; to: string }> = [];
    let cursor = new Date(`${from}T00:00:00Z`);
    const end = new Date(`${to}T00:00:00Z`);
    while (cursor <= end) {
      const next = new Date(cursor.getTime() + 1824 * 86_400_000);
      const chunkEnd = next < end ? next : end;
      chunks.push({
        from: cursor.toISOString().split('T')[0],
        to: chunkEnd.toISOString().split('T')[0],
      });
      cursor = new Date(chunkEnd.getTime() + 86_400_000);
    }

    const byTs = new Map<string, UpstoxCandle>();
    for (const chunk of chunks) {
      let chunkCandles: UpstoxCandle[] = [];
      try {
        const v3Res = await this.get<UpstoxHistoricalCandleResponse>(
          `/v3/historical-candle/${encKey}/days/1/${chunk.to}/${chunk.from}`
        );
        if (v3Res?.data?.candles && Array.isArray(v3Res.data.candles)) {
          chunkCandles = v3Res.data.candles;
        }
      } catch {
        // Fallback to V2 in 1-year sub-chunks if V3 is unavailable
        try {
          const v2Res = await this.get<UpstoxHistoricalCandleResponse>(
            `/v2/historical-candle/${encKey}/day/${chunk.to}/${chunk.from}`
          );
          if (v2Res?.data?.candles && Array.isArray(v2Res.data.candles)) {
            chunkCandles = v2Res.data.candles;
          }
        } catch {
          // Keep authenticated path consistent; continue remaining chunks
        }
      }

      for (const c of chunkCandles) {
        if (Array.isArray(c) && typeof c[0] === 'string') {
          byTs.set(c[0], c);
        }
      }
    }

    if (byTs.size === 0) return [];
    // Return descending (newest -> oldest) matching Upstox native convention
    return Array.from(byTs.values()).sort((a, b) => b[0].localeCompare(a[0]));
  }

  /**
   * Tests the token against Upstox profile and market quotes for live diagnostics
   */
  public async testConnection(customToken?: string): Promise<{
    success: boolean;
    user?: string;
    quoteOk?: boolean;
    error?: string;
  }> {
    const activeToken = customToken?.trim() || this.token;
    if (!activeToken || activeToken.length < 10) {
      return { success: false, error: 'Token is empty or invalid.' };
    }

    const prevToken = this.token;
    this.token = activeToken;

    try {
      // 1. Check Profile (optional for Market Data / Analytics tokens)
      let userName = 'Authorized Trader';
      try {
        const profileRes = await this.get<{ status: string; data?: { user_name?: string; email?: string } }>(
          '/v2/user/profile'
        );
        if (profileRes?.data?.user_name || profileRes?.data?.email) {
          userName = profileRes.data.user_name || profileRes.data.email || userName;
        }
      } catch (profErr: unknown) {
        const profMsg = (profErr as Error).message || '';
        if (profMsg.toLowerCase().includes('static ip') || profMsg.includes('401')) {
          userName = 'Analytics Token (Market Data Active)';
        }
        console.warn('Profile lookup note (Analytics / Market Data Mode):', profMsg);
      }

      // 2. Check Market Quote
      const quoteRes = await this.get<{ status: string; data: Record<string, UpstoxQuote> }>(
        '/v2/market-quote/quotes',
        { instrument_key: 'NSE_EQ|INE002A01018' }
      );

      const quoteOk = Boolean(quoteRes && quoteRes.status === 'success' && quoteRes.data);

      return {
        success: true,
        user: userName,
        quoteOk,
      };
    } catch (e: unknown) {
      const err = e as Error;
      return {
        success: false,
        error: err.message || 'Failed to connect to Upstox API',
      };
    } finally {
      this.token = prevToken;
    }
  }

  /**
   * Validates the active token against Upstox profile endpoint
   */
  public async validateToken(): Promise<{ success: boolean; user?: string; error?: string }> {
    return this.testConnection(this.token || undefined);
  }

  /**
   * Fetches full EvaluationInput for a given symbol or ISIN.
   * Merges live Upstox streaming market quotes with verified institutional fundamental filings.
   */
  public async getEvaluationData(symbolOrIsin: string, knownIsin?: string): Promise<EvaluationInput> {
    const upper = symbolOrIsin.toUpperCase().trim();

    // 1. Resolve ISIN and Instrument Key strictly formatted as NSE_EQ|{ISIN}
    const isIsin = (s?: string) => Boolean(s && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(s));

    const known =
      (isIsin(upper) ? SearchService.getInstrumentByIsin(upper) : undefined) ||
      SearchService.getInstrumentBySymbol(upper) ||
      (knownIsin ? SearchService.getInstrumentByIsin(knownIsin) : undefined);

    let isin = '';
    if (isIsin(upper)) {
      isin = upper;
    } else if (knownIsin && isIsin(knownIsin)) {
      isin = knownIsin;
    } else if (known?.isin && isIsin(known.isin)) {
      isin = known.isin;
    }

    // When no live token is configured, return explicit UNAVAILABLE state (Zero synthetic/demo data in production)
    if (!this.hasToken()) {
      const unauthIsin = isin || `INE_${upper}`;
      const unauthKey = `NSE_EQ|${unauthIsin}`;
      return {
        symbol: upper,
        dataSource: 'DATA_UNAVAILABLE',
        dataSourceError: 'Upstox access token missing. Please configure token in Portfolio Hub.',
        fundamentalStatus: 'UNAVAILABLE',
        quote: {
          instrument_token: unauthKey,
          timestamp: new Date().toISOString(),
          last_price: 0,
          open: 0,
          high: 0,
          low: 0,
          close: 0,
          volume: 0,
          average_price: 0,
          net_change: 0,
          total_buy_quantity: 0,
          total_sell_quantity: 0,
          lower_circuit_limit: 0,
          upper_circuit_limit: 0,
        },
        candles: [],
        profile: createEmptyProfile(upper, unauthIsin, known?.name, known?.sector),
        keyRatios: createEmptyKeyRatios(),
        annualIncome: createEmptyIncomeStatement(),
        quarterlyIncome: createEmptyIncomeStatement(),
        balanceSheet: createEmptyBalanceSheet(),
        cashFlow: createEmptyCashFlow(),
        shareHoldings: createEmptyShareHoldings(),
      };
    }

    // Dynamic Upstox search if ISIN unknown
    if (!isIsin(isin) && this.hasToken()) {
      try {
        const searchRes = await this.get<{
          status: string;
          data?: Array<{ instrument_key?: string; isin?: string; tradingsymbol?: string }>;
        }>('/v2/instruments/search', { query: upper });
        if (searchRes?.data && Array.isArray(searchRes.data)) {
          const matched =
            searchRes.data.find((d) => d.tradingsymbol?.toUpperCase() === upper) ||
            searchRes.data[0];
          if (matched?.isin && isIsin(matched.isin)) {
            isin = matched.isin;
          } else if (matched?.instrument_key && matched.instrument_key.includes('|')) {
            const keyIsin = matched.instrument_key.split('|')[1];
            if (isIsin(keyIsin)) isin = keyIsin;
          }
        }
      } catch {
        // Continue with symbol fallback
      }
    }

    if (!isin) {
      return {
        symbol: upper,
        dataSource: 'DATA_UNAVAILABLE',
        dataSourceError: `No valid NSE ISIN found for "${upper}". Please select a listed NSE stock from search.`,
        fundamentalStatus: 'UNAVAILABLE',
        quote: { instrument_token: `NSE_EQ|${upper}`, last_price: 0, volume: 0, close: 0 } as any,
        candles: [],
        profile: createEmptyProfile(upper, 'UNKNOWN', upper, 'Equities'),
        keyRatios: createEmptyKeyRatios(),
        annualIncome: createEmptyIncomeStatement(),
        quarterlyIncome: createEmptyIncomeStatement(),
        balanceSheet: createEmptyBalanceSheet(),
        cashFlow: createEmptyCashFlow(),
        shareHoldings: createEmptyShareHoldings(),
      };
    }

    // Broker format: All equity instrument keys must follow NSE_EQ|{ISIN}
    const primaryKey = `NSE_EQ|${isin}`;

    // All equity instrument keys must follow broker format NSE_EQ|{ISIN}
    // Strict contract: Upstox rejects comma-separated symbol pseudo-keys (e.g. NSE_EQ|RELIANCE) with HTTP 400.
    // Always query canonical primaryKey (NSE_EQ|{isin}).
    const candidateKeys = primaryKey;

    const sessionResolution = SessionResolver.resolve();
    const toDate = sessionResolution.tradingSessionId;
    const [tYear, tMonth, tDay] = toDate.split('-').map(Number);
    const targetDateObj = new Date(Date.UTC(tYear, tMonth - 1, tDay));
    // Request 550 calendar days (~380 trading bars) to ensure 200-EMA + 20-bar slope convergence even across holidays
    const fromDateObj = new Date(targetDateObj.getTime() - 550 * 24 * 60 * 60 * 1000);
    const fromDate = fromDateObj.toISOString().split('T')[0];

    const isEtf =
      upper.endsWith('BEES') ||
      upper.endsWith('ETF') ||
      known?.instrumentType === 'ETF' ||
      known?.sector === 'ETF' ||
      known?.sector === 'Mutual Fund / ETF';

    const hasValidIsin = isIsin(isin);
    const shouldQueryFundamentals = !isEtf && this.tokenCapabilities.fundamentals && hasValidIsin;
    const cachedFund = shouldQueryFundamentals && isin ? this.readFundamentalCache(isin) : null;
    const fetchLiveFund = shouldQueryFundamentals && !cachedFund;

    // Parallel resilient fetch across official Upstox endpoints using Promise.allSettled
    // Quotes and historical candles ALWAYS fetch live; fundamentals reuse 24h cache when available.
    const [
      quoteSettled,
      candleSettled,
      profileSettled,
      keyRatiosSettled,
      annualIncomeSettled,
      quarterlyIncomeSettled,
      balanceSheetSettled,
      cashFlowSettled,
      shareHoldingsSettled,
      corporateActionsSettled,
    ] = await Promise.allSettled([
      // 1. Live Market Quote
      this.get<{ status: string; data: Record<string, UpstoxQuote> }>(`/v2/market-quote/quotes`, {
        instrument_key: candidateKeys,
      }),
      // 2. Historical Candles
      this.get<UpstoxHistoricalCandleResponse>(
        `/v2/historical-candle/${encodeURIComponent(primaryKey)}/day/${toDate}/${fromDate}`
      ),
      // 3. Profile
      cachedFund
        ? Promise.resolve(cachedFund.profile)
        : fetchLiveFund && isin
        ? this.get<UpstoxProfileResponse>(`/v2/fundamentals/${isin}/profile`)
        : isEtf
        ? Promise.resolve(createEmptyProfile(upper, isin, known?.name, 'ETF'))
        : Promise.reject(new Error('Fundamentals bypassed')),
      // 4. Key Ratios (Official Upstox v2 schema: no view_type param)
      cachedFund
        ? Promise.resolve(cachedFund.keyRatios)
        : fetchLiveFund && isin
        ? this.get<UpstoxKeyRatiosResponse>(`/v2/fundamentals/${isin}/key-ratios`)
        : Promise.reject(new Error('Fundamentals bypassed')),
      // 5. Annual Income Statement (Official Upstox v2 params: type, time_period, fs)
      cachedFund
        ? Promise.resolve(cachedFund.annualIncome)
        : fetchLiveFund && isin
        ? this.get<UpstoxIncomeStatementResponse>(`/v2/fundamentals/${isin}/income-statement`, {
            type: 'consolidated',
            time_period: 'yearly',
            fs: 'true',
          })
        : Promise.reject(new Error('Fundamentals bypassed')),
      // 6. Quarterly Income Statement (Official Upstox v2 params: type, time_period, fs)
      cachedFund
        ? Promise.resolve(cachedFund.quarterlyIncome)
        : fetchLiveFund && isin
        ? this.get<UpstoxIncomeStatementResponse>(`/v2/fundamentals/${isin}/income-statement`, {
            type: 'consolidated',
            time_period: 'quarterly',
            fs: 'true',
          })
        : Promise.reject(new Error('Fundamentals bypassed')),
      // 7. Balance Sheet (Official Upstox v2 params: type, fs)
      cachedFund
        ? Promise.resolve(cachedFund.balanceSheet)
        : fetchLiveFund && isin
        ? this.get<UpstoxBalanceSheetResponse>(`/v2/fundamentals/${isin}/balance-sheet`, {
            type: 'consolidated',
            fs: 'true',
          })
        : Promise.reject(new Error('Fundamentals bypassed')),
      // 8. Cash Flow Statement (Official Upstox v2 params: type, fs)
      cachedFund
        ? Promise.resolve(cachedFund.cashFlow)
        : fetchLiveFund && isin
        ? this.get<UpstoxCashFlowResponse>(`/v2/fundamentals/${isin}/cash-flow`, {
            type: 'consolidated',
            fs: 'true',
          })
        : Promise.reject(new Error('Fundamentals bypassed')),
      // 9. Shareholding Pattern
      cachedFund
        ? Promise.resolve(cachedFund.shareHoldings)
        : fetchLiveFund && isin
        ? this.get<UpstoxShareHoldingsResponse>(`/v2/fundamentals/${isin}/share-holdings`)
        : Promise.reject(new Error('Fundamentals bypassed')),
      // 10. Corporate Actions (Split / Bonus Interceptor - Rule 2)
      cachedFund
        ? Promise.resolve(cachedFund.corporateActions as UpstoxCorporateActionsResponse)
        : fetchLiveFund && isin
        ? this.get<UpstoxCorporateActionsResponse>(`/v2/fundamentals/${isin}/corporate-actions`)
        : Promise.reject(new Error('Fundamentals bypassed')),
    ]);

    // Check if ALL core fundamental endpoints rejected with HTTP 401 or 403 to flag token capabilities
    const coreFundamentalResults = [
      profileSettled,
      keyRatiosSettled,
      annualIncomeSettled,
      balanceSheetSettled,
      cashFlowSettled,
    ];
    const allCoreUnauthorized =
      shouldQueryFundamentals &&
      coreFundamentalResults.every((s) => {
        if (s.status !== 'rejected') return false;
        const reason = s.reason;
        return reason instanceof UpstoxApiError && (reason.status === 401 || reason.status === 403);
      });

    if (allCoreUnauthorized && this.tokenCapabilities.fundamentals) {
      this.tokenCapabilities.fundamentals = false;
      console.info(
        '[Upstox Token Capabilities] Core Fundamentals API unauthorized (HTTP 401/403). Subsequent evaluations will skip fundamentals HTTP calls and use verified institutional models.'
      );
    }

    // Eliminate Silent Mock Swallowing & Synthetic Data Fallback:
    // When Upstox rejects an instrument key or fails:
    // - Do NOT generate synthetic candles.
    // - Do NOT fake quotes.
    // - Return explicit error state: UPSTOX_DATA_ERROR or DATA_UNAVAILABLE.
    // - Report exact error returned by Upstox.

    let quoteError: string | null = null;
    let quoteIsApiError = false;
    let quote: UpstoxQuote | null = null;

    if (quoteSettled.status === 'fulfilled' && quoteSettled.value?.data) {
      const qData = quoteSettled.value.data;
      const quotesList = Object.values(qData);
      const symbolFromIsin = isin ? SearchService.getInstrumentByIsin(isin)?.symbol?.toUpperCase() : null;
      const targetSymbol = (known?.symbol || symbolFromIsin || upper).toUpperCase();

      quote =
        (isin ? qData[`NSE_EQ|${isin}`] : null) ||
        (isin ? qData[`NSE_EQ:${isin}`] : null) ||
        qData[`NSE_EQ|${targetSymbol}`] ||
        qData[`NSE_EQ:${targetSymbol}`] ||
        qData[`NSE_EQ|${upper}`] ||
        qData[`NSE_EQ:${upper}`] ||
        (known?.isin ? qData[`NSE_EQ|${known.isin.toUpperCase()}`] : null) ||
        (upper === 'TMPV' ? qData['NSE_EQ:TATAMOTORS'] || qData['NSE_EQ|TATAMOTORS'] : null) ||
        (upper === 'TATAMOTORS' ? qData['NSE_EQ:TMPV'] || qData['NSE_EQ|TMPV'] : null) ||
        qData[primaryKey] ||
        quotesList.find((q) => q && (q.instrument_token === primaryKey || (isin && q.instrument_token === `NSE_EQ|${isin}`))) ||
        (quotesList.length === 1 && quotesList[0] ? quotesList[0] : null) ||
        null;

      if (!quote || quote.last_price === undefined || isNaN(quote.last_price)) {
        quoteError = `Upstox returned empty quote for ${primaryKey}`;
      }
    } else if (quoteSettled.status === 'rejected') {
      const reason = quoteSettled.reason;
      quoteError = reason instanceof Error ? reason.message : String(reason);
      quoteIsApiError = true;
    } else {
      quoteError = `Upstox market quote data missing for ${primaryKey}`;
    }

    let candleError: string | null = null;
    let candleIsApiError = false;
    let candles: UpstoxCandle[] = [];

    if (
      candleSettled.status === 'fulfilled' &&
      candleSettled.value?.data?.candles &&
      Array.isArray(candleSettled.value.data.candles)
    ) {
      candles = candleSettled.value.data.candles;
      if (candles.length === 0) {
        candleError = `Upstox returned 0 candles for ${primaryKey}`;
      }
    } else if (candleSettled.status === 'rejected') {
      const reason = candleSettled.reason;
      candleError = reason instanceof Error ? reason.message : String(reason);
      candleIsApiError = true;
    } else {
      candleError = `Upstox candle data missing for ${primaryKey}`;
    }

    // Determine dataSource state strictly
    let dataSource: import('../types/engine').DataSource = 'UPSTOX_LIVE';
    let dataSourceError: string | undefined = undefined;

    if (quoteIsApiError || candleIsApiError) {
      dataSource = 'UPSTOX_DATA_ERROR';
      dataSourceError = quoteError || candleError || 'Upstox API request rejected';
    } else if (quoteError || candleError || !quote || candles.length === 0) {
      dataSource = 'DATA_UNAVAILABLE';
      dataSourceError = quoteError || candleError || 'Market quote or historical candles unavailable';
    }

    // When quote is unavailable or errored, do NOT fake quotes. Provide clean zero-quote structure
    if (!quote) {
      quote = {
        instrument_token: primaryKey,
        timestamp: new Date().toISOString(),
        last_price: 0,
        open: 0,
        high: 0,
        low: 0,
        close: 0,
        volume: 0,
        average_price: 0,
        net_change: 0,
        total_buy_quantity: 0,
        total_sell_quantity: 0,
        lower_circuit_limit: 0,
        upper_circuit_limit: 0,
      };
    } else {
      // Normalize nested Upstox ohlc { open, high, low, close } into top-level quote fields
      const nestedOhlc = (quote as { ohlc?: { open?: number; high?: number; low?: number; close?: number } }).ohlc;
      if (nestedOhlc) {
        if ((!quote.open || quote.open <= 0) && typeof nestedOhlc.open === 'number') quote.open = nestedOhlc.open;
        if ((!quote.high || quote.high <= 0) && typeof nestedOhlc.high === 'number') quote.high = nestedOhlc.high;
        if ((!quote.low || quote.low <= 0) && typeof nestedOhlc.low === 'number') quote.low = nestedOhlc.low;
        if ((!quote.close || quote.close <= 0) && typeof nestedOhlc.close === 'number') quote.close = nestedOhlc.close;
      }

      // Rule 4: Off-Market Quote Fallback
      // If volume === 0 or market closed (or erratic last_price <= 0), fallback to ohlc.close / close
      const resolvedClose = quote.close ?? nestedOhlc?.close;
      if (quote.volume === 0 || quote.last_price <= 0 || isNaN(quote.last_price)) {
        if (resolvedClose && resolvedClose > 0) {
          quote.last_price = resolvedClose;
        } else if (quote.average_price && quote.average_price > 0) {
          quote.last_price = quote.average_price;
        }
      }
      quote.instrument_token = primaryKey;
    }

    // Zero synthetic candles when Upstox fails or rejects
    // candles remains [] if candleSettled was rejected or returned 0 candles

    // Extract Profile
    const profileLive = profileSettled.status === 'fulfilled' && Boolean(profileSettled.value?.data?.company_name);
    let profile: UpstoxProfileResponse = profileLive
      ? profileSettled.value
      : createEmptyProfile(upper, isin, known?.name, known?.sector);

    // Extract Key Ratios
    const keyRatiosLive = keyRatiosSettled.status === 'fulfilled' && Boolean(keyRatiosSettled.value?.data?.length);
    let keyRatios: UpstoxKeyRatiosResponse = keyRatiosLive
      ? keyRatiosSettled.value
      : createEmptyKeyRatios();

    // Upstox-only peer-median Sector P/E & EV/EBITDA recovery:
    // If Upstox sends a negative or corrupted Sector P/E (<5x) or EV/EBITDA (<2x) skewed by loss-making peers,
    // compute the positive median from Upstox's own /competitors list in a single batched pass.
    if (keyRatiosLive && isin) {
      const findRatioIdx = (kind: 'pe' | 'ev') =>
        keyRatios.data.findIndex((r) => {
          const n = r.name.toLowerCase();
          if (kind === 'pe') {
            return n === 'p/e' || (!n.startsWith('industry') && !n.startsWith('sector') && (n.startsWith('p/e') || n.startsWith('pe ratio') || n.includes('price to earnings')));
          }
          return n.includes('ev/ebitda') || n.includes('ev / ebitda') || n.includes('ev-ebitda');
        });
      const parseRaw = (val: unknown) =>
        typeof val === 'string' ? parseFloat(val.replace(/[^0-9.-]/g, '')) : Number(val);

      const peIdx = findRatioIdx('pe');
      const evIdx = findRatioIdx('ev');
      const sectorHint = profile.data?.sector_name || known?.sector || null;
      const hasCanonicalSector = resolveCanonicalSectorKey(sectorHint) !== null;
      const needsPe = peIdx >= 0 && (() => {
        const v = parseRaw(keyRatios.data[peIdx].sector_value);
        // Use consistent live Upstox sector peer median whenever a canonical sector basket exists,
        // or whenever Upstox's raw sector value is missing/corrupted (<5x).
        return hasCanonicalSector || !Number.isFinite(v) || v < 5;
      })();
      const needsEv = evIdx >= 0 && (() => {
        const v = parseRaw(keyRatios.data[evIdx].sector_value);
        return hasCanonicalSector || !Number.isFinite(v) || v < 2;
      })();

      if (needsPe || needsEv) {
        const peerMedians = await this.resolvePeerMedianMultiples(isin, sectorHint);
        const updated = [...keyRatios.data];
        let changed = false;
        if (needsPe && peerMedians.pe !== null && peerMedians.pe >= 5) {
          updated[peIdx] = { ...updated[peIdx], sector_value: `${peerMedians.pe.toFixed(2)}*` };
          changed = true;
        }
        if (needsEv && peerMedians.evEbitda !== null && peerMedians.evEbitda >= 2) {
          updated[evIdx] = { ...updated[evIdx], sector_value: `${peerMedians.evEbitda.toFixed(2)}*` };
          changed = true;
        }
        if (changed) {
          keyRatios = { ...keyRatios, data: updated };
        }
      }
    }

    // Extract Annual Income Statement
    const annualIncomeLive =
      annualIncomeSettled.status === 'fulfilled' &&
      Boolean(annualIncomeSettled.value?.data?.income_statement?.length);
    let annualIncome: UpstoxIncomeStatementResponse = annualIncomeLive
      ? annualIncomeSettled.value
      : createEmptyIncomeStatement();

    // Extract Quarterly Income Statement
    const quarterlyIncomeLive =
      quarterlyIncomeSettled.status === 'fulfilled' &&
      Boolean(quarterlyIncomeSettled.value?.data?.income_statement?.length);
    let quarterlyIncome: UpstoxIncomeStatementResponse = quarterlyIncomeLive
      ? quarterlyIncomeSettled.value
      : createEmptyIncomeStatement();

    // Extract Balance Sheet
    const balanceSheetLive =
      balanceSheetSettled.status === 'fulfilled' &&
      Boolean(balanceSheetSettled.value?.data?.history?.length);
    let balanceSheet: UpstoxBalanceSheetResponse = balanceSheetLive
      ? balanceSheetSettled.value
      : createEmptyBalanceSheet();

    // Extract Cash Flow
    const cashFlowLive =
      cashFlowSettled.status === 'fulfilled' &&
      Boolean(cashFlowSettled.value?.data?.cash_flow?.length);
    let cashFlow: UpstoxCashFlowResponse = cashFlowLive
      ? cashFlowSettled.value
      : createEmptyCashFlow();

    // Extract Share Holdings (accepts both { data: { history: [] } } and { data: [] })
    const shareHoldingsRaw = shareHoldingsSettled.status === 'fulfilled' ? (shareHoldingsSettled.value?.data as any) : null;
    const shareHoldingsLive = Boolean(
      (Array.isArray(shareHoldingsRaw) && shareHoldingsRaw.length > 0) ||
      (Array.isArray(shareHoldingsRaw?.history) && shareHoldingsRaw.history.length > 0)
    );
    let shareHoldings: UpstoxShareHoldingsResponse =
      shareHoldingsSettled.status === 'fulfilled' && shareHoldingsLive
        ? shareHoldingsSettled.value
        : createEmptyShareHoldings();

    // Extract Corporate Actions (Rule 2)
    const corporateActions: UpstoxCorporateActionsResponse | undefined =
      corporateActionsSettled.status === 'fulfilled' &&
      corporateActionsSettled.value?.data &&
      corporateActionsSettled.value.data.length > 0
        ? corporateActionsSettled.value
        : undefined;

    // Calculate Fundamental Data Status: LIVE | PARTIAL | FALLBACK | UNAVAILABLE
    const liveStatementsCount = [
      profileLive,
      keyRatiosLive,
      annualIncomeLive,
      quarterlyIncomeLive,
      balanceSheetLive,
      cashFlowLive,
      shareHoldingsLive,
    ].filter(Boolean).length;

    // Persist healthy fundamental bundles for 24h (never lock in severely degraded partial bundles)
    if (fetchLiveFund && isin && liveStatementsCount >= 6) {
      this.writeFundamentalCache(isin, {
        profile,
        keyRatios,
        annualIncome,
        quarterlyIncome,
        balanceSheet,
        cashFlow,
        shareHoldings,
        corporateActions,
      });
    }

    // Strict Upstox-only status: LIVE | PARTIAL | UNAVAILABLE (never fill with static files)
    let fundamentalStatus: import('../types/engine').FundamentalDataStatus = 'UNAVAILABLE';
    if (liveStatementsCount === 7) {
      fundamentalStatus = 'LIVE';
    } else if (liveStatementsCount > 0) {
      fundamentalStatus = 'PARTIAL';
    } else {
      fundamentalStatus = 'UNAVAILABLE';
    }

    // Auto-registration for newly listed IPOs / uncataloged stocks
    if (!known && isIsin(isin)) {
      SearchService.registerInstrument({
        symbol: upper,
        name: profile?.data?.company_name || upper,
        instrumentKey: primaryKey,
        isin: isin,
        sector: profile?.data?.sector_name || 'NSE Listed Equity',
        lastPrice: quote?.last_price || 0,
        exchange: 'NSE',
        segment: 'NSE_EQ',
        instrumentType: 'EQ',
      }).catch((regErr) => {
        console.warn(`[Auto-Registration Note] Failed to register new instrument ${upper}:`, regErr);
      });
    }

    return {
      symbol: upper,
      dataSource,
      dataSourceError,
      fundamentalStatus,
      quote,
      candles,
      profile,
      keyRatios,
      annualIncome,
      quarterlyIncome,
      balanceSheet,
      cashFlow,
      shareHoldings,
      corporateActions,
    };
  }

  /**
   * Fetches user holdings from Upstox API
   */
  public async getHoldings(): Promise<Holding[]> {
    if (!this.hasToken()) {
      throw new Error('Unauthenticated: Upstox access token required to fetch live holdings');
    }

    const response = await this.get<UpstoxHoldingsResponse>('/v2/portfolio/long-term-holdings');
    if (response && response.data && Array.isArray(response.data)) {
      if (response.data.length === 0) {
        return [];
      }
      return response.data.map((item, idx) => {
        const sym = item.tradingsymbol ? item.tradingsymbol.toUpperCase() : 'UNKNOWN';
        const known = SearchService.getInstrumentBySymbol(sym) || (item.isin ? SearchService.getInstrumentByIsin(item.isin) : undefined);
        return {
          id: `upstox_${sym}_${idx}`,
          symbol: known?.symbol || sym,
          companyName: item.company_name || known?.name || sym,
          sector: known?.sector || 'Equities',
          isin: item.isin || known?.isin,
          quantity: item.quantity,
          averageBuyPrice: item.average_price,
          addedAt: new Date().toISOString(),
        };
      });
    }
    throw new Error('Malformed or empty response received from Upstox holdings API');
  }

  private parseNewsResponse(response: UpstoxNewsResponse | null | undefined, fallbackKey: string): UpstoxNewsItem[] {
    const rawRecordsWithKeys: Array<{ record: UpstoxRawNewsRecord; mappedKey?: string }> = [];

    if (Array.isArray(response?.data)) {
      response.data.forEach((record) => rawRecordsWithKeys.push({ record }));
    } else if (response?.data && typeof response.data === 'object') {
      Object.entries(response.data).forEach(([key, arr]) => {
        if (Array.isArray(arr)) {
          arr.forEach((record) => rawRecordsWithKeys.push({ record, mappedKey: key }));
        }
      });
    }

    const normalizeTimestamp = (val: number | string | undefined): number => {
      if (typeof val === 'number' && Number.isFinite(val)) {
        return val < 1e12 ? val * 1000 : val;
      }
      if (typeof val === 'string' && val.trim().length > 0) {
        const parsedNum = Number(val);
        if (Number.isFinite(parsedNum)) {
          return parsedNum < 1e12 ? parsedNum * 1000 : parsedNum;
        }
        const parsedDate = Date.parse(val);
        if (Number.isFinite(parsedDate)) return parsedDate;
      }
      return 0;
    };

    return rawRecordsWithKeys
      .map(({ record: item, mappedKey }, idx): UpstoxNewsItem | null => {
        const headline = (item.headline || item.title || '').trim();
        const link = (item.link || item.article_url || item.url || '').trim();
        if (!headline || !link) return null;

        const publishedAt = normalizeTimestamp(item.published_at ?? item.timestamp);
        const instrumentKeys = Array.isArray(item.instrument_keys)
          ? item.instrument_keys
          : item.instrument_key
          ? [item.instrument_key]
          : mappedKey
          ? [mappedKey]
          : undefined;

        return {
          id: item.id || item.news_id || `${mappedKey || fallbackKey}_${idx}`,
          headline,
          summary: (item.summary || item.description || '').trim(),
          link,
          thumbnail: (item.thumbnail || item.thumbnail_url || item.image_url || '').trim() || undefined,
          source: (item.source || item.publisher || '').trim() || undefined,
          publishedAt,
          instrumentKeys,
        };
      })
      .filter((item): item is UpstoxNewsItem => item !== null)
      .sort((a, b) => b.publishedAt - a.publishedAt);
  }

  /**
   * Fetches recent 7-day market news for a specific instrument key via GET /v2/news.
   * Bypasses the bulk RequestQueue so single-stock UI news loads immediately.
   */
  public async getInstrumentNews(instrumentKey: string, pageSize = 12): Promise<UpstoxNewsItem[]> {
    if (!this.hasToken()) {
      throw new Error('Unauthenticated: Upstox access token required to fetch live news');
    }
    if (!instrumentKey) {
      return [];
    }

    const response = await this.executeGet<UpstoxNewsResponse>(
      '/v2/news',
      {
        category: 'instrument_keys',
        instrument_keys: instrumentKey,
        page_number: '1',
        page_size: String(Math.min(100, Math.max(1, pageSize))),
      },
      0
    );

    return this.parseNewsResponse(response, instrumentKey);
  }

  /**
   * Fetches recent 7-day market news across a list of instrument keys (chunked in batches of 30).
   */
  public async getBatchNews(instrumentKeys: string[], pageSize = 30): Promise<UpstoxNewsItem[]> {
    if (!this.hasToken()) {
      throw new Error('Unauthenticated: Upstox access token required to fetch live news');
    }
    const validKeys = Array.from(new Set(instrumentKeys.filter((k) => Boolean(k && k.includes('|')))));
    if (validKeys.length === 0) {
      return [];
    }

    const allArticles: UpstoxNewsItem[] = [];
    const seenLinks = new Set<string>();

    for (let i = 0; i < validKeys.length; i += 30) {
      const chunk = validKeys.slice(i, i + 30);
      const response = await this.executeGet<UpstoxNewsResponse>(
        '/v2/news',
        {
          category: 'instrument_keys',
          instrument_keys: chunk.join(','),
          page_number: '1',
          page_size: String(Math.min(100, Math.max(1, pageSize))),
        },
        0
      );

      for (const article of this.parseNewsResponse(response, chunk[0])) {
        const key = article.link || article.headline;
        if (!seenLinks.has(key)) {
          seenLinks.add(key);
          allArticles.push(article);
        }
      }
    }

    return allArticles.sort((a, b) => b.publishedAt - a.publishedAt);
  }

  /**
   * Fetches peer competitors for an ISIN via GET /v2/fundamentals/{isin}/competitors.
   */
  public async getCompetitors(isin: string): Promise<UpstoxCompetitorItem[]> {
    if (!this.hasToken() || !this.tokenCapabilities.fundamentals || !isin) {
      return [];
    }
    const response = await this.executeGet<UpstoxCompetitorsResponse>(
      `/v2/fundamentals/${isin}/competitors`,
      {},
      0
    );
    return Array.isArray(response?.data) ? response.data : [];
  }

  /**
   * Computes robust positive median Sector P/E and EV/EBITDA purely from Upstox:
   * - Layer 2: Peers returned by Upstox /competitors.
   * - Layer 3: Same-sector NSE peer basket (24h cached in memory + localStorage) when /competitors fails or yields < 2 valid peers.
   */
  private async resolvePeerMedianMultiples(
    isin: string,
    sectorHint?: string | null
  ): Promise<{ pe: number | null; evEbitda: number | null }> {
    const empty = { pe: null, evEbitda: null };
    const evCacheKey = `${isin}:ev`;
    if (this.peerMedianPeCache.has(isin) && this.peerMedianPeCache.has(evCacheKey)) {
      return {
        pe: this.peerMedianPeCache.get(isin) ?? null,
        evEbitda: this.peerMedianPeCache.get(evCacheKey) ?? null,
      };
    }

    const sectorKey = resolveCanonicalSectorKey(sectorHint);
    const cachedSector = sectorKey ? readSectorMedianCache(sectorKey) : null;
    if (cachedSector && (cachedSector.pe !== null || cachedSector.evEbitda !== null)) {
      this.peerMedianPeCache.set(isin, cachedSector.pe);
      this.peerMedianPeCache.set(evCacheKey, cachedSector.evEbitda);
      return { pe: cachedSector.pe, evEbitda: cachedSector.evEbitda };
    }

    const parseNum = (val: unknown) =>
      typeof val === 'string' ? parseFloat(val.replace(/[^0-9.-]/g, '')) : Number(val);

    const fetchMultiplesForIsins = async (
      peerIsins: string[]
    ): Promise<{ pe: number | null; evEbitda: number | null; nPe: number; nEv: number }> => {
      if (peerIsins.length === 0) return { pe: null, evEbitda: null, nPe: 0, nEv: 0 };
      const settled = await Promise.allSettled(
        peerIsins.map((pIsin) =>
          this.get<UpstoxKeyRatiosResponse>(`/v2/fundamentals/${pIsin}/key-ratios`)
        )
      );
      const positivePes: number[] = [];
      const positiveEvs: number[] = [];
      for (const res of settled) {
        if (res.status !== 'fulfilled' || !Array.isArray(res.value?.data)) continue;
        const peRow = res.value.data.find((r) => {
          const n = r.name.toLowerCase();
          return n === 'p/e' || (!n.startsWith('industry') && !n.startsWith('sector') && (n.startsWith('p/e') || n.startsWith('pe ratio') || n.includes('price to earnings')));
        });
        if (peRow) {
          const val = parseNum(peRow.company_value);
          if (Number.isFinite(val) && val >= 5 && val <= 200) positivePes.push(val);
        }
        const evRow = res.value.data.find((r) => {
          const n = r.name.toLowerCase();
          return !n.startsWith('industry') && !n.startsWith('sector') && (n.includes('ev/ebitda') || n.includes('ev / ebitda') || n.includes('ev-ebitda'));
        });
        if (evRow) {
          const val = parseNum(evRow.company_value);
          if (Number.isFinite(val) && val >= 2 && val <= 100) positiveEvs.push(val);
        }
      }
      return {
        pe: computePositiveMedian(positivePes, 5, 200),
        evEbitda: computePositiveMedian(positiveEvs, 2, 100),
        nPe: positivePes.length,
        nEv: positiveEvs.length,
      };
    };

    try {
      // Layer 2: Try Upstox /competitors first
      let peerIsins: string[] = [];
      try {
        const rawCompetitors = await this.getCompetitors(isin);
        const competitors: any[] = Array.isArray(rawCompetitors)
          ? rawCompetitors
          : Array.isArray((rawCompetitors as any)?.competitors)
          ? (rawCompetitors as any).competitors
          : [];
        for (const item of competitors) {
          const rawIsin = typeof item?.isin === 'string' ? item.isin.trim().toUpperCase() : '';
          const key = item?.instrument_key || '';
          const parts = key.split('|');
          const keyIsin = parts.length > 1 ? parts[1].trim().toUpperCase() : '';
          const candidateIsin = /^IN[A-Z0-9]{10}$/.test(rawIsin) ? rawIsin : keyIsin;
          if (/^IN[A-Z0-9]{10}$/.test(candidateIsin) && candidateIsin !== isin.toUpperCase() && !peerIsins.includes(candidateIsin)) {
            peerIsins.push(candidateIsin);
            if (peerIsins.length >= 6) break;
          }
        }
      } catch {
        peerIsins = [];
      }

      let result = await fetchMultiplesForIsins(peerIsins);

      // Layer 3: Fall back to WikiRA canonical same-sector NSE peer basket (live Upstox /key-ratios)
      if ((result.pe === null || result.evEbitda === null) && sectorKey) {
        const basketSymbols = SECTOR_PEER_SYMBOLS[sectorKey] || [];
        const basketIsins: string[] = [];
        for (const sym of basketSymbols) {
          const inst = SearchService.getInstrumentBySymbol(sym);
          const candidate = inst?.isin?.trim().toUpperCase();
          if (candidate && /^IN[A-Z0-9]{10}$/.test(candidate) && candidate !== isin.toUpperCase() && !basketIsins.includes(candidate)) {
            basketIsins.push(candidate);
          }
        }
        const basketResult = await fetchMultiplesForIsins(basketIsins);
        result = {
          pe: result.pe ?? basketResult.pe,
          evEbitda: result.evEbitda ?? basketResult.evEbitda,
          nPe: result.pe !== null ? result.nPe : basketResult.nPe,
          nEv: result.evEbitda !== null ? result.nEv : basketResult.nEv,
        };
      }

      if (sectorKey && (result.pe !== null || result.evEbitda !== null)) {
        writeSectorMedianCache(sectorKey, {
          pe: result.pe,
          evEbitda: result.evEbitda,
          sampleSizePe: result.nPe,
          sampleSizeEv: result.nEv,
          updatedAt: Date.now(),
        });
      }

      if (result.pe !== null) this.peerMedianPeCache.set(isin, result.pe);
      if (result.evEbitda !== null) this.peerMedianPeCache.set(evCacheKey, result.evEbitda);
      return { pe: result.pe, evEbitda: result.evEbitda };
    } catch {
      return empty;
    }
  }
}

/**
 * Determines whether a daily candle is finalized or in-progress.
 * A daily candle is finalized if its date is strictly prior to the current trading session,
 * or if the current session has completed (POST_CLOSE / CLOSED_OVERNIGHT).
 */
export function isDailyCandleFinalized(
  candleDate: string,
  currentTradingSessionId: string,
  marketSessionState: MarketSessionState
): boolean {
  if (!candleDate || !currentTradingSessionId) return false;
  // If candle is from a strictly earlier date than current trading session -> Finalized
  if (candleDate < currentTradingSessionId) {
    return true;
  }
  // If candle date equals current trading session:
  // It is finalized ONLY if market has completed post-close, is closed overnight, or is weekend/holiday
  if (candleDate === currentTradingSessionId) {
    return (
      marketSessionState === 'POST_CLOSE' ||
      marketSessionState === 'CLOSED_OVERNIGHT' ||
      marketSessionState === 'WEEKEND' ||
      marketSessionState === 'HOLIDAY'
    );
  }
  return false;
}

export function createEmptyProfile(symbol: string, isin?: string, name?: string, sector?: string): UpstoxProfileResponse {
  return {
    status: 'success',
    data: {
      company_name: name || symbol,
      sector_name: sector || 'Other',
      industry_name: sector || 'Other',
      isin: isin || '',
    },
  };
}

export function createEmptyKeyRatios(): UpstoxKeyRatiosResponse {
  return { status: 'success', data: [] };
}

export function createEmptyIncomeStatement(): UpstoxIncomeStatementResponse {
  return {
    status: 'success',
    data: { type: 'consolidated', time_period: 'yearly', units_in: 'crore', income_statement: [] },
  };
}

export function createEmptyBalanceSheet(): UpstoxBalanceSheetResponse {
  return {
    status: 'success',
    data: { type: 'consolidated', time_period: 'yearly', units_in: 'crore', history: [], full_statement: [] },
  };
}

export function createEmptyCashFlow(): UpstoxCashFlowResponse {
  return {
    status: 'success',
    data: { type: 'consolidated', time_period: 'yearly', units_in: 'crore', cash_flow: [] },
  };
}

export function createEmptyShareHoldings(): UpstoxShareHoldingsResponse {
  return { status: 'success', data: { history: [] } };
}

export const upstoxClient = new UpstoxClient();



