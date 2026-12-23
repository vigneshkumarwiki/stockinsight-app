import { useState, useEffect, useRef } from 'react';
import { Holding } from '../types/portfolio';
import { SAMPLE_BENCHMARK_PORTFOLIO } from '../data/samplePortfolio';

export const HOLDINGS_STORAGE_KEY = 'stockinsight_holdings_v2';

const ISIN_HEAL_MAP: Record<string, string> = {
  GOLDBEES: 'INF204KB17I5',
  DRREDDY: 'INE089A01031',
  FINCABLES: 'INE235A01022',
  ITCHOTELS: 'INE379A01028',
  ITBEES: 'INF204KB15V2',
};

export function mergeDuplicateHoldings(rawHoldings: Holding[]): Holding[] {
  const mergedMap = new Map<string, Holding>();
  for (const h of rawHoldings) {
    const sym = h.symbol.toUpperCase().trim();
    const existing = mergedMap.get(sym);
    if (!existing) {
      mergedMap.set(sym, { ...h, symbol: sym });
    } else {
      const totalQty = (existing.quantity || 0) + (h.quantity || 0);
      const weightedAvg =
        totalQty > 0
          ? Number(
              (
                ((existing.quantity || 0) * (existing.averageBuyPrice || 0) +
                  (h.quantity || 0) * (h.averageBuyPrice || 0)) /
                totalQty
              ).toFixed(2)
            )
          : existing.averageBuyPrice;
      mergedMap.set(sym, {
        ...existing,
        quantity: totalQty,
        averageBuyPrice: weightedAvg,
        isin: existing.isin || h.isin,
        companyName: existing.companyName || h.companyName,
        sector: existing.sector || h.sector,
        buyDate: existing.buyDate || h.buyDate,
      });
    }
  }
  return Array.from(mergedMap.values());
}

export function usePortfolioHoldings() {
  const [holdings, setHoldings] = useState<Holding[]>(() => {
    try {
      const saved = localStorage.getItem(HOLDINGS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const healed = parsed.map((h: Holding) => {
            const healedIsin = ISIN_HEAL_MAP[h.symbol.toUpperCase()];
            return healedIsin ? { ...h, isin: healedIsin } : h;
          });
          return mergeDuplicateHoldings(healed);
        }
      }
    } catch {
      // Fallback
    }
    return [];
  });

  const holdingsRef = useRef(holdings);
  useEffect(() => {
    holdingsRef.current = holdings;
  }, [holdings]);

  useEffect(() => {
    try {
      localStorage.setItem(HOLDINGS_STORAGE_KEY, JSON.stringify(holdings));
    } catch {
      // Ignore storage errors
    }
  }, [holdings]);

  const saveHolding = (data: Omit<Holding, 'id' | 'addedAt'>, id?: string) => {
    if (id) {
      setHoldings((prev) => prev.map((h) => (h.id === id ? { ...h, ...data } : h)));
    } else {
      setHoldings((prev) => {
        const upperSym = data.symbol.toUpperCase().trim();
        const existingIndex = prev.findIndex((h) => h.symbol.toUpperCase().trim() === upperSym);

        if (existingIndex >= 0) {
          const existing = prev[existingIndex];
          const totalQty = existing.quantity + data.quantity;
          const newAvg = Number(
            ((existing.quantity * existing.averageBuyPrice + data.quantity * data.averageBuyPrice) / totalQty).toFixed(2)
          );
          const updated = [...prev];
          updated[existingIndex] = {
            ...existing,
            quantity: totalQty,
            averageBuyPrice: newAvg,
            buyDate: data.buyDate || existing.buyDate,
          };
          return updated;
        }
        const newHolding: Holding = {
          ...data,
          id: `h_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          addedAt: new Date().toISOString(),
        };
        return [...prev, newHolding];
      });
    }
  };

  const deleteHolding = (id: string) => {
    setHoldings((prev) => prev.filter((h) => h.id !== id));
  };

  const clearAllHoldings = () => {
    setHoldings([]);
    try {
      localStorage.removeItem(HOLDINGS_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  const importHoldings = (imported: Holding[], mode: 'append' | 'replace') => {
    if (mode === 'replace') {
      setHoldings(mergeDuplicateHoldings(imported));
    } else {
      setHoldings((prev) => mergeDuplicateHoldings([...prev, ...imported]));
    }
  };

  const loadDemoPortfolio = () => {
    setHoldings(SAMPLE_BENCHMARK_PORTFOLIO);
  };

  return {
    holdings,
    holdingsRef,
    saveHolding,
    deleteHolding,
    clearAllHoldings,
    importHoldings,
    loadDemoPortfolio,
  };
}
