/**
 * Upstox-only Layer 3 Sector Peer Basket helpers.
 * Never stores hardcoded P/E or EV/EBITDA numbers — only canonical NSE peer symbols
 * whose live multiples are fetched from Upstox /v2/fundamentals/{isin}/key-ratios.
 */

export const SECTOR_MEDIAN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const SECTOR_MEDIAN_STORAGE_KEY = 'wikira_sector_medians_v1';

export interface CachedSectorMedian {
  pe: number | null;
  evEbitda: number | null;
  sampleSizePe: number;
  sampleSizeEv: number;
  updatedAt: number;
}

export const SECTOR_PEER_SYMBOLS: Record<string, string[]> = {
  it: ['TCS', 'INFY', 'HCLTECH', 'WIPRO', 'TECHM'],
  pharma: ['SUNPHARMA', 'CIPLA', 'DRREDDY', 'DIVISLAB', 'LUPIN'],
  power: ['NTPC', 'POWERGRID', 'TATAPOWER', 'NHPC', 'JSWENERGY'],
  bank: ['HDFCBANK', 'ICICIBANK', 'SBIN', 'KOTAKBANK', 'AXISBANK'],
  nbfc: ['BAJFINANCE', 'BAJAJFINSV', 'JIOFIN', 'CHOLAFIN', 'SHRIRAMFIN'],
  auto: ['MARUTI', 'M&M', 'TATAMOTORS', 'BAJAJ-AUTO', 'EICHERMOT'],
  fmcg: ['ITC', 'HINDUNILVR', 'NESTLEIND', 'BRITANNIA', 'DABUR'],
  metals: ['TATASTEEL', 'HINDALCO', 'JSWSTEEL', 'COALINDIA', 'VEDL'],
  oil: ['RELIANCE', 'ONGC', 'BPCL', 'IOC', 'GAIL'],
  infra: ['LT', 'SIEMENS', 'ABB', 'BEL', 'HAL'],
  telecom: ['BHARTIARTL', 'INDUSTOWER', 'TATACOMM', 'IDEA'],
  paints: ['ASIANPAINT', 'BERGEPAINT', 'PIDILITIND', 'KANSAINER'],
};

/**
 * Maps any Upstox/NSE sector string into a canonical peer-basket key.
 */
export function resolveCanonicalSectorKey(sectorName?: string | null): string | null {
  const s = (sectorName || '').toLowerCase().trim();
  if (!s) return null;
  if (s.includes('information tech') || /\bit\b/.test(s) || s.includes('software') || s.includes('tech')) return 'it';
  if (s.includes('pharma') || s.includes('health') || s.includes('drug') || s.includes('biotech')) return 'pharma';
  if (s.includes('power') || s.includes('utilit') || s.includes('energy - power')) return 'power';
  if (s.includes('nbfc') || s.includes('non banking') || s.includes('consumer finance') || s.includes('housing finance')) return 'nbfc';
  if (s.includes('bank')) return 'bank';
  if (s.includes('auto') || s.includes('vehicle') || s.includes('tyre')) return 'auto';
  if (s.includes('fmcg') || s.includes('consumer') || s.includes('food') || s.includes('beverage') || s.includes('tobacco')) return 'fmcg';
  if (s.includes('metal') || s.includes('steel') || s.includes('mining') || s.includes('alumin')) return 'metals';
  if (s.includes('oil') || s.includes('gas') || s.includes('petro') || s.includes('refin')) return 'oil';
  if (s.includes('paint') || s.includes('adhesive') || s.includes('chemical')) return 'paints';
  if (s.includes('telecom') || s.includes('communication')) return 'telecom';
  if (s.includes('infra') || s.includes('capital goods') || s.includes('construct') || s.includes('epc') || s.includes('defen') || s.includes('engineer')) return 'infra';
  return null;
}

/**
 * Computes a positive outlier-resistant median from numeric values.
 */
export function computePositiveMedian(vals: number[], minVal: number, maxVal: number): number | null {
  const filtered = vals.filter((v) => Number.isFinite(v) && v >= minVal && v <= maxVal);
  if (filtered.length < 2) return null;
  filtered.sort((a, b) => a - b);
  const mid = Math.floor(filtered.length / 2);
  const med = filtered.length % 2 === 0 ? (filtered[mid - 1] + filtered[mid]) / 2 : filtered[mid];
  return Number(med.toFixed(2));
}

export function readSectorMedianCache(sectorKey: string, now: number = Date.now()): CachedSectorMedian | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(SECTOR_MEDIAN_STORAGE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, CachedSectorMedian>;
    const entry = store[sectorKey];
    if (!entry || typeof entry.updatedAt !== 'number') return null;
    if (now - entry.updatedAt > SECTOR_MEDIAN_TTL_MS) return null;
    return entry;
  } catch {
    return null;
  }
}

export function writeSectorMedianCache(sectorKey: string, value: CachedSectorMedian): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(SECTOR_MEDIAN_STORAGE_KEY);
    const store: Record<string, CachedSectorMedian> = raw ? JSON.parse(raw) : {};
    store[sectorKey] = value;
    window.localStorage.setItem(SECTOR_MEDIAN_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota/access errors
  }
}
