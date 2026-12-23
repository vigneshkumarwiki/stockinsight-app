/**
 * P0.1 Canonical NSE Audit Universe Definition
 * Covers Nifty 50, Nifty 100 expansion, Random-25 audit subset, and Benchmark Indices.
 * Instrument keys are resolved against public/instruments.json at runtime where available.
 */

export interface AuditInstrumentSpec {
  symbol: string;
  name: string;
  instrumentKey: string;
  bucket: 'Nifty 50' | 'Nifty Next 50' | 'Mid-Cap' | 'Small-Cap' | 'ETF' | 'Index';
  inNifty50?: boolean;
  inNifty100?: boolean;
  inRandom25?: boolean;
}

export const NIFTY_50_SYMBOLS: string[] = [
  'ADANIENT', 'ADANIPORTS', 'APOLLOHOSP', 'ASIANPAINT', 'AXISBANK',
  'BAJAJ-AUTO', 'BAJFINANCE', 'BAJAJFINSV', 'BEL', 'BHARTIARTL',
  'CIPLA', 'COALINDIA', 'DRREDDY', 'EICHERMOT', 'ETERNAL',
  'GRASIM', 'HCLTECH', 'HDFCBANK', 'HDFCLIFE', 'HEROMOTOCO',
  'HINDALCO', 'HINDUNILVR', 'ICICIBANK', 'INDUSINDBK', 'INFY',
  'ITC', 'JIOFIN', 'JSWSTEEL', 'KOTAKBANK', 'LT',
  'M&M', 'MARUTI', 'NESTLEIND', 'NTPC', 'ONGC',
  'POWERGRID', 'RELIANCE', 'SBILIFE', 'SBIN', 'SHRIRAMFIN',
  'SUNPHARMA', 'TATACONSUM', 'TMPV', 'TATASTEEL', 'TCS',
  'TECHM', 'TITAN', 'TRENT', 'ULTRACEMCO', 'WIPRO',
];

export const NIFTY_NEXT_50_SYMBOLS: string[] = [
  'ABB', 'ADANIENSOL', 'ADANIGREEN', 'ADANIPOWER', 'AMBUJACEM',
  'ATGL', 'BAJAJHLDNG', 'BANKBARODA', 'BPCL', 'BRITANNIA',
  'CANBK', 'CGPOWER', 'CHOLAFIN', 'DABUR', 'DIVISLAB',
  'DLF', 'DMART', 'GAIL', 'GODREJCP', 'HAL',
  'HAVELLS', 'ICICIGI', 'ICICIPRULI', 'INDHOTEL', 'INDIGO',
  'IOC', 'IRCTC', 'JINDALSTEL', 'JSWENERGY', 'LICI',
  'LODHA', 'LTIM', 'MAZDOCK', 'MOTHERSON', 'NAUKRI',
  'NHPC', 'OFSS', 'PFC', 'PIDILITIND', 'PNB',
  'POLYCAB', 'RECLTD', 'SBICARD', 'SHREECEM', 'SIEMENS',
  'TORNTPHARM', 'TVSMOTOR', 'UNITDSPR', 'VBL', 'VEDL',
];

export const RANDOM_25_UNIVERSE: Array<{ symbol: string; name: string; instrumentKey: string; bucket: AuditInstrumentSpec['bucket'] }> = [
  { symbol: 'RELIANCE', name: 'Reliance Industries', instrumentKey: 'NSE_EQ|INE002A01018', bucket: 'Nifty 50' },
  { symbol: 'ICICIBANK', name: 'ICICI Bank', instrumentKey: 'NSE_EQ|INE090A01021', bucket: 'Nifty 50' },
  { symbol: 'BHARTIARTL', name: 'Bharti Airtel', instrumentKey: 'NSE_EQ|INE397D01024', bucket: 'Nifty 50' },
  { symbol: 'LT', name: 'Larsen & Toubro', instrumentKey: 'NSE_EQ|INE018A01030', bucket: 'Nifty 50' },
  { symbol: 'SUNPHARMA', name: 'Sun Pharmaceutical', instrumentKey: 'NSE_EQ|INE044A01036', bucket: 'Nifty 50' },
  { symbol: 'TITAN', name: 'Titan Company', instrumentKey: 'NSE_EQ|INE280A01028', bucket: 'Nifty 50' },
  { symbol: 'BAJFINANCE', name: 'Bajaj Finance', instrumentKey: 'NSE_EQ|INE296A01032', bucket: 'Nifty 50' },
  { symbol: 'MARUTI', name: 'Maruti Suzuki India', instrumentKey: 'NSE_EQ|INE585B01010', bucket: 'Nifty 50' },
  { symbol: 'TRENT', name: 'Trent Ltd', instrumentKey: 'NSE_EQ|INE849A01020', bucket: 'Nifty 50' },
  { symbol: 'BEL', name: 'Bharat Electronics', instrumentKey: 'NSE_EQ|INE263A01024', bucket: 'Nifty 50' },
  { symbol: 'POLYCAB', name: 'Polycab India', instrumentKey: 'NSE_EQ|INE455K01017', bucket: 'Nifty Next 50' },
  { symbol: 'TVSMOTOR', name: 'TVS Motor Company', instrumentKey: 'NSE_EQ|INE494B01023', bucket: 'Nifty Next 50' },
  { symbol: 'CUMMINSIND', name: 'Cummins India', instrumentKey: 'NSE_EQ|INE298A01020', bucket: 'Mid-Cap' },
  { symbol: 'PERSISTENT', name: 'Persistent Systems', instrumentKey: 'NSE_EQ|INE262H01021', bucket: 'Mid-Cap' },
  { symbol: 'AUROPHARMA', name: 'Aurobindo Pharma', instrumentKey: 'NSE_EQ|INE406A01037', bucket: 'Mid-Cap' },
  { symbol: 'FEDERALBNK', name: 'Federal Bank', instrumentKey: 'NSE_EQ|INE171A01029', bucket: 'Mid-Cap' },
  { symbol: 'AWHCL', name: 'Antony Waste Handling Cell', instrumentKey: 'NSE_EQ|INE01BK01022', bucket: 'Small-Cap' },
  { symbol: 'SHIVAMILLS', name: 'Shiva Mills Ltd', instrumentKey: 'NSE_EQ|INE644Y01017', bucket: 'Small-Cap' },
  { symbol: 'ELCIDIN', name: 'Elcid Investments Ltd', instrumentKey: 'NSE_EQ|INE927X01018', bucket: 'Small-Cap' },
  { symbol: 'AMARJOTHI', name: 'Amarjothi Spinning Mills', instrumentKey: 'NSE_EQ|INE484D01012', bucket: 'Small-Cap' },
  { symbol: 'CROWN', name: 'Crown Lifters Ltd', instrumentKey: 'NSE_EQ|INE491V01019', bucket: 'Small-Cap' },
  { symbol: 'INDIQUBE', name: 'IndiQube Spaces Ltd', instrumentKey: 'NSE_EQ|INE06ST01018', bucket: 'Small-Cap' },
  { symbol: 'NIFTYBEES', name: 'Nippon India Nifty 50 BeES ETF', instrumentKey: 'NSE_EQ|INF204KB14I2', bucket: 'ETF' },
  { symbol: 'JUNIORBEES', name: 'Nippon India Nifty Next 50 ETF', instrumentKey: 'NSE_EQ|INF732E01045', bucket: 'ETF' },
  { symbol: 'EIEL', name: 'Enviro Infra Engineers Ltd', instrumentKey: 'NSE_EQ|INE0LLY01014', bucket: 'Small-Cap' },
];

export const BENCHMARK_INDICES: AuditInstrumentSpec[] = [
  {
    symbol: 'NIFTY_50',
    name: 'Nifty 50 Index',
    instrumentKey: 'NSE_INDEX|Nifty 50',
    bucket: 'Index',
  },
  {
    symbol: 'INDIA_VIX',
    name: 'India VIX',
    instrumentKey: 'NSE_INDEX|India VIX',
    bucket: 'Index',
  },
];

/**
 * Known NSE symbol renames mapped to current Upstox BOD trading_symbol (anchored by immutable ISIN).
 */
export const SYMBOL_ALIASES: Record<string, string> = {
  ICICIPRULI: 'ICICILIFE',
  LTIM: 'LTM',
};

export interface RawMasterInstrument {
  symbol?: string;
  trading_symbol?: string;
  name?: string;
  isin?: string;
  instrument_key?: string;
  exchange?: string;
  instrument_type?: string;
}

export type CompactMasterInstrumentRow = [string, string, string, string, string, string];

export type MasterInstrumentEntry = RawMasterInstrument | CompactMasterInstrumentRow;

export function buildMasterInstrumentMap(
  list: MasterInstrumentEntry[]
): Map<string, { name: string; instrumentKey: string }> {
  const map = new Map<string, { name: string; instrumentKey: string }>();
  for (const item of list) {
    let sym = '';
    let ex = 'NSE';
    let key = '';
    let name = '';

    if (Array.isArray(item)) {
      sym = (item[0] || '').toUpperCase().trim();
      name = (item[1] || sym).trim();
      key = (item[2] || '').trim();
      ex = (item[4] || 'NSE').toUpperCase();
    } else {
      sym = (item.symbol || item.trading_symbol || '').toUpperCase().trim();
      name = (item.name || sym).trim();
      ex = (item.exchange || 'NSE').toUpperCase();
      key =
        item.instrument_key && item.instrument_key.startsWith('NSE_EQ|')
          ? item.instrument_key
          : item.isin
          ? `NSE_EQ|${item.isin}`
          : '';
    }

    if (!sym) continue;
    if (ex !== 'NSE' && !ex.startsWith('NSE')) continue;
    if (!key.startsWith('NSE_EQ|')) continue;

    if (!map.has(sym)) {
      map.set(sym, { name: name || sym, instrumentKey: key });
    }
  }
  return map;
}

export type AuditUniverseScope = 'all' | 'nifty50' | 'nifty100' | 'random25';

export function buildAuditUniverse(
  scope: AuditUniverseScope = 'all',
  masterMap: Map<string, { name: string; instrumentKey: string }> = new Map()
): AuditInstrumentSpec[] {
  const bySymbol = new Map<string, AuditInstrumentSpec>();

  const upsert = (spec: AuditInstrumentSpec) => {
    const sym = spec.symbol.toUpperCase().trim();
    const existing = bySymbol.get(sym);
    if (existing) {
      bySymbol.set(sym, {
        ...existing,
        inNifty50: existing.inNifty50 || spec.inNifty50,
        inNifty100: existing.inNifty100 || spec.inNifty100,
        inRandom25: existing.inRandom25 || spec.inRandom25,
      });
    } else {
      bySymbol.set(sym, spec);
    }
  };

  const resolveFromMaster = (sym: string) => {
    const direct = masterMap.get(sym);
    if (direct) return direct;
    const alias = SYMBOL_ALIASES[sym];
    return alias ? masterMap.get(alias) : undefined;
  };

  if (scope === 'all' || scope === 'nifty50' || scope === 'nifty100') {
    for (const sym of NIFTY_50_SYMBOLS) {
      const m = resolveFromMaster(sym);
      upsert({
        symbol: sym,
        name: m?.name || sym,
        instrumentKey: m?.instrumentKey || `UNRESOLVED:${sym}`,
        bucket: 'Nifty 50',
        inNifty50: true,
        inNifty100: true,
      });
    }
  }

  if (scope === 'all' || scope === 'nifty100') {
    for (const sym of NIFTY_NEXT_50_SYMBOLS) {
      const m = resolveFromMaster(sym);
      upsert({
        symbol: sym,
        name: m?.name || sym,
        instrumentKey: m?.instrumentKey || `UNRESOLVED:${sym}`,
        bucket: 'Nifty Next 50',
        inNifty100: true,
      });
    }
  }

  if (scope === 'all' || scope === 'random25') {
    for (const item of RANDOM_25_UNIVERSE) {
      const m = resolveFromMaster(item.symbol);
      upsert({
        symbol: item.symbol,
        name: m?.name || item.name,
        instrumentKey: m?.instrumentKey || item.instrumentKey,
        bucket: item.bucket,
        inRandom25: true,
      });
    }
  }

  for (const idx of BENCHMARK_INDICES) {
    upsert(idx);
  }

  return Array.from(bySymbol.values()).sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export interface InstrumentResolutionReport {
  totalRequested: number;
  resolvedCount: number;
  unresolvedSymbols: string[];
  duplicateKeys: Array<{ instrumentKey: string; symbols: string[] }>;
  invalidIdentifiers: Array<{ symbol: string; instrumentKey: string }>;
  nifty50Resolved: number;
  niftyNext50Resolved: number;
  random25Resolved: number;
  hasNifty50Index: boolean;
  hasIndiaVix: boolean;
  passed: boolean;
}

export function verifyInstrumentResolution(specs: AuditInstrumentSpec[]): InstrumentResolutionReport {
  const unresolvedSymbols: string[] = [];
  const invalidIdentifiers: Array<{ symbol: string; instrumentKey: string }> = [];
  const keyToSymbols = new Map<string, string[]>();

  for (const spec of specs) {
    if (spec.instrumentKey.startsWith('UNRESOLVED:')) {
      unresolvedSymbols.push(spec.symbol);
      continue;
    }
    const validKey =
      spec.bucket === 'Index'
        ? spec.instrumentKey === 'NSE_INDEX|Nifty 50' || spec.instrumentKey === 'NSE_INDEX|India VIX'
        : /^NSE_EQ\|IN[A-Z0-9]{10}$/.test(spec.instrumentKey);
    if (!validKey) {
      invalidIdentifiers.push({ symbol: spec.symbol, instrumentKey: spec.instrumentKey });
    }
    const list = keyToSymbols.get(spec.instrumentKey) ?? [];
    list.push(spec.symbol);
    keyToSymbols.set(spec.instrumentKey, list);
  }

  const duplicateKeys: Array<{ instrumentKey: string; symbols: string[] }> = [];
  for (const [instrumentKey, symbols] of keyToSymbols.entries()) {
    if (symbols.length > 1) {
      duplicateKeys.push({ instrumentKey, symbols });
    }
  }

  const isResolved = (s: AuditInstrumentSpec) => !s.instrumentKey.startsWith('UNRESOLVED:');
  const nifty50Resolved = specs.filter((s) => s.inNifty50 && isResolved(s)).length;
  const niftyNext50Resolved = specs.filter((s) => s.bucket === 'Nifty Next 50' && isResolved(s)).length;
  const random25Resolved = specs.filter((s) => s.inRandom25 && isResolved(s)).length;
  const hasNifty50Index = specs.some((s) => s.instrumentKey === 'NSE_INDEX|Nifty 50');
  const hasIndiaVix = specs.some((s) => s.instrumentKey === 'NSE_INDEX|India VIX');

  const resolvedCount = specs.length - unresolvedSymbols.length;
  const passed =
    unresolvedSymbols.length === 0 &&
    duplicateKeys.length === 0 &&
    invalidIdentifiers.length === 0 &&
    hasNifty50Index &&
    hasIndiaVix;

  return {
    totalRequested: specs.length,
    resolvedCount,
    unresolvedSymbols,
    duplicateKeys,
    invalidIdentifiers,
    nifty50Resolved,
    niftyNext50Resolved,
    random25Resolved,
    hasNifty50Index,
    hasIndiaVix,
    passed,
  };
}
