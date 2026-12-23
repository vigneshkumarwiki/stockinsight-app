/**
 * Daily / Weekly Upstox Instrument Master Sync Script
 * Downloads the official daily Beginning-of-Day (BOD) Instrument Master from Upstox CDN:
 * https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz
 * https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz
 * Filters active equity instruments (NSE_EQ / BSE_EQ) and updates public/instruments.json
 */

import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

const UPSTOX_NSE_URL = 'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz';
const UPSTOX_BSE_URL = 'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz';

interface UpstoxRawInstrument {
  instrument_key: string;
  trading_symbol?: string;
  tradingsymbol?: string;
  name: string;
  isin: string;
  instrument_type: string;
  segment: string;
  exchange: string;
  lot_size?: number;
}

type CompactInstrumentRow = [
  string, // symbol
  string, // name
  string, // instrumentKey
  string, // isin
  string, // exchange ('NSE' | 'BSE')
  string  // instrumentType ('EQ', 'BE', etc.)
];

async function fetchAndGunzip(url: string): Promise<UpstoxRawInstrument[]> {
  console.log(`[Sync] Downloading ${url}...`);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download from ${url}: HTTP ${response.status} ${response.statusText}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const decompressed = zlib.gunzipSync(buffer);
  const json = JSON.parse(decompressed.toString('utf-8'));
  return Array.isArray(json) ? json : [];
}

async function syncInstruments() {
  console.log('===========================================================');
  console.log('       UPSTOX BEGINNING-OF-DAY INSTRUMENT SYNC             ');
  console.log('===========================================================');

  try {
    const nseData = await fetchAndGunzip(UPSTOX_NSE_URL);
    console.log(`[Sync] Received ${nseData.length.toLocaleString()} raw NSE instruments.`);

    let bseData: UpstoxRawInstrument[] = [];
    try {
      bseData = await fetchAndGunzip(UPSTOX_BSE_URL);
      console.log(`[Sync] Received ${bseData.length.toLocaleString()} raw BSE instruments.`);
    } catch (bseErr) {
      console.warn(`[Sync Note] BSE download skipped or failed (${(bseErr as Error).message}), continuing with NSE.`);
    }

    const all = [...nseData, ...bseData];
    const isIsin = (s?: string) => Boolean(s && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(s));

    // Filter to active equities only (exclude SG/GS/NCD/MF/F debt/hybrid series)
    const validNseTypes = new Set(['EQ', 'BE', 'SM', 'BZ', 'ST']);
    const validBseTypes = new Set(['A', 'B', 'T', 'X', 'XT', 'Z']);

    const seen = new Set<string>();
    const compactList: CompactInstrumentRow[] = [];

    for (const item of all) {
      const symbol = (item.trading_symbol || item.tradingsymbol || '').toUpperCase().trim();
      if (!symbol || !item.instrument_key || !isIsin(item.isin)) continue;
      if (item.segment === 'NSE_EQ') {
        if (!validNseTypes.has(item.instrument_type)) continue;
      } else if (item.segment === 'BSE_EQ') {
        if (!validBseTypes.has(item.instrument_type)) continue;
      } else {
        continue;
      }

      const key = item.instrument_key.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);

      compactList.push([
        symbol,
        (item.name || symbol).trim(),
        item.instrument_key.trim(),
        item.isin.trim(),
        item.exchange === 'BSE' ? 'BSE' : 'NSE',
        item.instrument_type || 'EQ',
      ]);
    }

    // Sort alphabetically by trading symbol
    compactList.sort((a, b) => a[0].localeCompare(b[0]));

    const outputPath = path.resolve(process.cwd(), 'public', 'instruments.json');
    const outputPayload = {
      version: 5,
      updatedAt: new Date().toISOString(),
      total: compactList.length,
      instruments: compactList,
    };

    fs.writeFileSync(outputPath, JSON.stringify(outputPayload, null, 2), 'utf-8');
    console.log(`✅ [Sync Success] Wrote ${compactList.length.toLocaleString()} equity instruments to ${outputPath}`);
  } catch (err) {
    console.error('❌ [Sync Failed]', (err as Error).message);
    process.exit(1);
  }
}

syncInstruments();
