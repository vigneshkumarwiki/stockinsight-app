/**
 * STOCKINSIGHT Multi-Broker Holdings Importer
 * Parses CSV, Excel (.xlsx), TSV, and JSON exports from Indian stock brokers:
 * - Zerodha Kite (Holdings CSV / Excel)
 * - Groww (Stocks Holdings Export)
 * - Upstox (Holdings Report)
 * - Angel One / ICICI Direct / Kotak Securities / HDFC Sky
 * - Generic Custom CSV / Excel / JSON
 */

import { Holding } from '../types/portfolio';
import { SearchService } from '../api/searchService';

export interface ImportPreviewResult {
  brokerDetected: string;
  totalRowsFound: number;
  validHoldings: Holding[];
  invalidRowsCount: number;
  errors: string[];
}

const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_ROWS = 10_000;

function parseDelimitedText(text: string, delimiter: string, maxRows: number): Record<string, unknown>[] {
  const cleanText = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleanText[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) {
        rows.push(row);
        if (rows.length > maxRows + 1) {
          throw new Error(`File exceeds the ${maxRows.toLocaleString()} row import limit.`);
        }
      }
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = r[idx] ?? '';
    });
    return obj;
  });
}

export class BrokerImportParser {
  private static parsePositiveNumber(value: unknown): number | null {
    const cleaned = String(value ?? '')
      .trim()
      .replace(/^(?:₹|rs\.?|inr)\s*/i, '')
      .replace(/\s/g, '');

    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(cleaned)) return null;
    const parsed = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  /**
   * Cleans stock symbol by removing exchange prefixes and series suffixes
   * e.g. "NSE:RELIANCE-EQ" -> "RELIANCE", "TCS.NS" -> "TCS", "NSE_EQ|INFY" -> "INFY"
   */
  public static cleanSymbol(rawSymbol: string): string {
    if (!rawSymbol) return '';
    let sym = rawSymbol.toString().trim().toUpperCase();

    // Strip exchange prefixes
    sym = sym.replace(/^(NSE|BSE|NSE_EQ|BSE_EQ)[:|]/i, '');
    // Strip common suffixes
    sym = sym.replace(/(\.NS|\.BO|-EQ|-BE|-BL|-SM)$/i, '');
    // Strip any trailing non-alphanumeric except &
    sym = sym.replace(/[^A-Z0-9&]/g, '');

    return sym.trim();
  }

  /**
   * Intelligently parses file buffer into structured Holdings
   */
  public static async parseFile(file: File): Promise<ImportPreviewResult> {
    const fileName = file.name.toLowerCase();
    const errors: string[] = [];

    let rawData: Record<string, unknown>[] = [];

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      return {
        brokerDetected: 'File Too Large',
        totalRowsFound: 0,
        validHoldings: [],
        invalidRowsCount: 0,
        errors: [`File exceeds the ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB import limit.`],
      };
    }

    if (fileName.endsWith('.json')) {
      try {
        const text = await file.text();
        const parsed: unknown = JSON.parse(text);
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        if (!rows.every((row) => row && typeof row === 'object' && !Array.isArray(row))) {
          throw new Error('JSON must contain an object or an array of objects.');
        }
        if (rows.length > MAX_IMPORT_ROWS) {
          throw new Error(`File exceeds the ${MAX_IMPORT_ROWS.toLocaleString()} row import limit.`);
        }
        rawData = rows as Record<string, unknown>[];
      } catch (e: unknown) {
        const err = e as Error;
        return {
          brokerDetected: 'Unknown / JSON Error',
          totalRowsFound: 0,
          validHoldings: [],
          invalidRowsCount: 0,
          errors: [`Failed to parse JSON file: ${err.message}`],
        };
      }
    } else if (fileName.endsWith('.xls')) {
      return {
        brokerDetected: 'Unsupported Legacy Format',
        totalRowsFound: 0,
        validHoldings: [],
        invalidRowsCount: 0,
        errors: ['Legacy binary .xls files are not supported for security reasons. Please re-save or export as .xlsx or .csv.'],
      };
    } else if (fileName.endsWith('.csv') || fileName.endsWith('.tsv')) {
      try {
        const text = await file.text();
        const delimiter = fileName.endsWith('.tsv') ? '\t' : ',';
        rawData = parseDelimitedText(text, delimiter, MAX_IMPORT_ROWS);
      } catch (e: unknown) {
        const err = e as Error;
        return {
          brokerDetected: 'Parse Error',
          totalRowsFound: 0,
          validHoldings: [],
          invalidRowsCount: 0,
          errors: [`Failed to read delimited file: ${err.message}`],
        };
      }
    } else {
      // .xlsx via dynamically imported exceljs
      try {
        const ExcelJS = await import('exceljs');
        const workbook = new ExcelJS.Workbook();
        const arrayBuffer = await file.arrayBuffer();
        await workbook.xlsx.load(arrayBuffer);
        const sheet = workbook.worksheets[0];
        if (!sheet) {
          throw new Error('The workbook does not contain a readable worksheet.');
        }
        const headers: string[] = [];
        const rowsOut: Record<string, unknown>[] = [];
        sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
          if (rowNumber === 1) {
            row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
              headers[colNumber] = String(cell.text || cell.value || '').trim();
            });
            return;
          }
          if (rowsOut.length >= MAX_IMPORT_ROWS) {
            throw new Error(`File exceeds the ${MAX_IMPORT_ROWS.toLocaleString()} row import limit.`);
          }
          const obj: Record<string, unknown> = {};
          headers.forEach((h, colNumber) => {
            if (!h) return;
            const val = row.getCell(colNumber).value;
            if (val && typeof val === 'object' && 'result' in (val as any)) {
              obj[h] = (val as any).result ?? '';
            } else if (val && typeof val === 'object' && 'text' in (val as any)) {
              obj[h] = (val as any).text ?? '';
            } else {
              obj[h] = val ?? '';
            }
          });
          rowsOut.push(obj);
        });
        rawData = rowsOut;
      } catch (e: unknown) {
        const err = e as Error;
        return {
          brokerDetected: 'Parse Error',
          totalRowsFound: 0,
          validHoldings: [],
          invalidRowsCount: 0,
          errors: [`Failed to read Excel file: ${err.message}`],
        };
      }
    }

    if (!rawData || rawData.length === 0) {
      return {
        brokerDetected: 'Empty Document',
        totalRowsFound: 0,
        validHoldings: [],
        invalidRowsCount: 0,
        errors: ['The uploaded file contains no data rows.'],
      };
    }

    // Inspect headers of first non-empty row to detect broker format
    const sampleRow = rawData[0];
    const normalizedKeys = Object.keys(sampleRow).map((k) => k.toLowerCase().trim());

    let brokerDetected = 'Generic CSV / Excel';
    if (normalizedKeys.some((k) => k.includes('tradingsymbol') || k.includes('instrument'))) {
      if (normalizedKeys.some((k) => k.includes('cur. val') || k.includes('avg. cost'))) {
        brokerDetected = 'Zerodha Kite';
      } else if (normalizedKeys.some((k) => k.includes('cnc_used_quantity') || k.includes('collateral_type'))) {
        brokerDetected = 'Upstox';
      }
    } else if (normalizedKeys.some((k) => k.includes('shares') && k.includes('invested'))) {
      brokerDetected = 'Groww';
    } else if (normalizedKeys.some((k) => k.includes('scrip') || k.includes('security name'))) {
      brokerDetected = 'Angel One / Institutional Broker';
    }

    // Process rows
    const validHoldings: Holding[] = [];
    let invalidRowsCount = 0;

    for (let i = 0; i < rawData.length; i++) {
      const row = rawData[i];

      // Find symbol
      let rawSymbol = '';
      let quantity = 0;
      let averageBuyPrice = 0;
      let companyName = '';
      let sector = '';
      let isin = '';

      for (const [key, val] of Object.entries(row)) {
        const k = key.toLowerCase().trim();
        const strVal = (val ?? '').toString().trim();

        // Symbol mapping
        if (
          !rawSymbol &&
          (k === 'symbol' ||
            k === 'tradingsymbol' ||
            k === 'instrument' ||
            k === 'stock' ||
            k === 'scrip' ||
            k === 'ticker' ||
            k === 'stock symbol')
        ) {
          rawSymbol = strVal;
        }

        // Company mapping
        if (
          !companyName &&
          (k === 'company' ||
            k === 'company name' ||
            k === 'stock name' ||
            k === 'security' ||
            k === 'security name')
        ) {
          companyName = strVal;
        }

        // Quantity mapping
        if (
          quantity === 0 &&
          (k === 'qty' ||
            k === 'qty.' ||
            k === 'quantity' ||
            k === 'shares' ||
            k === 'units' ||
            k === 'quantity available' ||
            k === 'total qty')
        ) {
          const num = this.parsePositiveNumber(strVal);
          if (num !== null && Number.isInteger(num)) quantity = num;
        }

        // Average Buy Price mapping
        if (
          averageBuyPrice === 0 &&
          (k === 'avg. cost' ||
            k === 'avg cost' ||
            k === 'avg price' ||
            k === 'average price' ||
            k === 'buy price' ||
            k === 'average buy price' ||
            k === 'buy avg' ||
            k === 'purchase price' ||
            k === 'cost price')
        ) {
          const num = this.parsePositiveNumber(strVal);
          if (num !== null) averageBuyPrice = num;
        }

        // ISIN mapping
        if (!isin && (k === 'isin' || k === 'isin code')) {
          isin = strVal;
        }

        // Sector mapping
        if (!sector && (k === 'sector' || k === 'industry')) {
          sector = strVal;
        }
      }

      // If symbol is missing but companyName has something, check if companyName is symbol
      if (!rawSymbol && companyName && companyName.length <= 15 && !companyName.includes(' ')) {
        rawSymbol = companyName;
      }

      const symbol = this.cleanSymbol(rawSymbol);

      if (!symbol || quantity <= 0 || averageBuyPrice <= 0) {
        invalidRowsCount++;
        continue;
      }

      // Enrich company and sector if not provided
      const known = SearchService.getInstrumentBySymbol(symbol);
      if (known) {
        if (!companyName) companyName = known.name;
        if (!sector) sector = known.sector;
        if (!isin) isin = known.isin;
      }

      validHoldings.push({
        id: `imp_${symbol}_${Date.now()}_${i}`,
        symbol,
        companyName: companyName || symbol,
        sector: sector || 'Equities',
        isin: isin || undefined,
        quantity,
        averageBuyPrice,
        addedAt: new Date().toISOString(),
      });
    }

    if (validHoldings.length === 0) {
      errors.push(
        'Could not find valid Symbol, Quantity, and Average Buy Price columns. Please check headers.'
      );
    }

    return {
      brokerDetected,
      totalRowsFound: rawData.length,
      validHoldings,
      invalidRowsCount,
      errors,
    };
  }

  /**
   * Generates sample CSV file content for download
   */
  public static generateSampleCSV(): string {
    return `Symbol,Quantity,Average Price,Company Name,Sector\nRELIANCE,50,2820.50,Reliance Industries Limited,Oil & Gas / Refining\nTCS,30,3950.00,Tata Consultancy Services,Information Technology\nHDFCBANK,100,1680.00,HDFC Bank Limited,Banking - Private\nBAJFINANCE,20,7150.00,Bajaj Finance Limited,Financial Services - NBFC\nINFY,75,1890.00,Infosys Limited,Information Technology`;
  }
}
