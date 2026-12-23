import React, { useState, useEffect, useRef } from 'react';
import { Holding, StockSearchResult } from '../../types/portfolio';
import { SearchService } from '../../api/searchService';
import { BENCHMARK_STOCKS } from '../../api/benchmarkData';
import { UpstoxClient } from '../../api/upstoxClient';
import { X, Search, PlusCircle, Check, AlertCircle } from 'lucide-react';

export interface AddHoldingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (holding: Omit<Holding, 'id' | 'addedAt'>, id?: string) => void;
  initialHolding?: Holding | null;
  existingHoldings?: Holding[];
}

export const AddHoldingModal: React.FC<AddHoldingModalProps> = ({
  isOpen,
  onClose,
  onSave,
  initialHolding,
  existingHoldings = [],
}) => {
  const isEditing = Boolean(initialHolding && initialHolding.id);
  const [editMode, setEditMode] = useState<'EDIT' | 'ADD_MORE'>('EDIT');
  const quantityInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [symbol, setSymbol] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [sector, setSector] = useState('');
  const [isin, setIsin] = useState('');
  const [quantity, setQuantity] = useState<string>('');
  const [avgPrice, setAvgPrice] = useState<string>('');
  const [buyDate, setBuyDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [liveLtp, setLiveLtp] = useState<number | null>(null);

  // Autocomplete state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<StockSearchResult[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);

  // Session verification history for "Add & Add Another"
  const [sessionAddedHoldings, setSessionAddedHoldings] = useState<
    Array<{ symbol: string; companyName: string; quantity: number; price: number; isMerge: boolean }>
  >([]);

  // Check if the currently selected stock already exists in user's portfolio
  const upperSym = symbol.toUpperCase().trim();
  const isAddMoreMode = isEditing && editMode === 'ADD_MORE';
  const existingPosition = isAddMoreMode
    ? initialHolding || undefined
    : existingHoldings.find(
        (h) => h.symbol.toUpperCase().trim() === upperSym && (!initialHolding?.id || h.id !== initialHolding.id)
      );

  const enteredQty = parseInt(quantity, 10) || 0;
  const enteredPrice = parseFloat(avgPrice) || 0;

  // Initialize or reset modal state
  useEffect(() => {
    if (isOpen) {
      setEditMode('EDIT');
      if (initialHolding) {
        setSymbol(initialHolding.symbol);
        setCompanyName(initialHolding.companyName);
        setSector(initialHolding.sector);
        setIsin(initialHolding.isin || '');
        // Only prefill quantity when editing an existing holding; blank for new additions
        setQuantity(isEditing && initialHolding.quantity > 0 ? initialHolding.quantity.toString() : '');
        setAvgPrice(initialHolding.averageBuyPrice > 0 ? initialHolding.averageBuyPrice.toString() : '');
        setBuyDate(initialHolding.buyDate || new Date().toISOString().split('T')[0]);
        setSearchQuery('');
        setSearchResults([]);
        setShowDropdown(false);

        // Auto-focus quantity field when stock is pre-selected
        setTimeout(() => {
          quantityInputRef.current?.focus();
        }, 100);

        const holdingLtp = (initialHolding as any).currentLtp || (initialHolding as any).ltp;
        if (holdingLtp && holdingLtp > 0) {
          setLiveLtp(holdingLtp);
        } else {
          const upper = initialHolding.symbol.toUpperCase();
          if (BENCHMARK_STOCKS[upper]?.quote?.last_price) {
            setLiveLtp(BENCHMARK_STOCKS[upper].quote.last_price);
          } else {
            const client = new UpstoxClient();
            if (client.hasToken()) {
              const key = initialHolding.isin ? `NSE_EQ|${initialHolding.isin}` : `NSE_EQ|${upper}`;
              client
                .fetchLiveQuote(key)
                .then((q) => {
                  if (q && q.last_price > 0) setLiveLtp(q.last_price);
                })
                .catch(() => {});
            }
          }
        }
      } else {
        setSymbol('');
        setCompanyName('');
        setSector('');
        setIsin('');
        setQuantity('');
        setAvgPrice('');
        setBuyDate(new Date().toISOString().split('T')[0]);
        setLiveLtp(null);
        setSearchQuery('');
        setSearchResults([]);
        setShowDropdown(false);
        setSessionAddedHoldings([]);

        // Focus search input when starting fresh
        setTimeout(() => {
          searchInputRef.current?.focus();
        }, 100);
      }
    } else {
      setShowDropdown(false);
      setSearchResults([]);
    }
  }, [initialHolding, isOpen, isEditing]);

  // Search autocomplete: ONLY runs when NO stock is currently selected
  useEffect(() => {
    if (!symbol && searchQuery.trim().length > 0) {
      const handler = setTimeout(() => {
        SearchService.search(searchQuery, 6).then((res) => {
          setSearchResults(res);
          setShowDropdown(true);
        });
      }, 150);
      return () => clearTimeout(handler);
    } else {
      setSearchResults([]);
      setShowDropdown(false);
    }
  }, [searchQuery, symbol]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSelectInstrument = (inst: StockSearchResult) => {
    setSymbol(inst.symbol);
    setCompanyName(inst.name);
    setSector(inst.sector);
    setIsin(inst.isin);
    setSearchQuery('');
    setSearchResults([]);
    setShowDropdown(false);

    // Resolve and pre-fill latest market price
    const upper = inst.symbol.toUpperCase();
    let resolvedPrice = inst.lastPrice;
    if (!resolvedPrice || resolvedPrice <= 0) {
      if (BENCHMARK_STOCKS[upper]?.quote?.last_price) {
        resolvedPrice = BENCHMARK_STOCKS[upper].quote.last_price;
      }
    }

    if (resolvedPrice > 0) {
      setAvgPrice(resolvedPrice.toFixed(2));
      setLiveLtp(resolvedPrice);
    } else {
      const client = new UpstoxClient();
      if (client.hasToken()) {
        const key = inst.instrumentKey || (inst.isin ? `NSE_EQ|${inst.isin}` : `NSE_EQ|${upper}`);
        client
          .fetchLiveQuote(key)
          .then((q) => {
            if (q && q.last_price > 0) {
              setAvgPrice(q.last_price.toFixed(2));
              setLiveLtp(q.last_price);
            }
          })
          .catch(() => {});
      }
    }

    // Immediately focus quantity input so user can type share count
    setTimeout(() => {
      quantityInputRef.current?.focus();
    }, 60);
  };

  const handleClearStock = () => {
    setSymbol('');
    setCompanyName('');
    setSector('');
    setIsin('');
    setSearchQuery('');
    setSearchResults([]);
    setShowDropdown(false);
    setAvgPrice('');
    setQuantity('');
    setLiveLtp(null);
    setTimeout(() => searchInputRef.current?.focus(), 60);
  };

  const handleSubmit = (e: React.FormEvent, keepOpen: boolean = false) => {
    e.preventDefault();
    const qty = parseInt(quantity, 10);
    const price = parseFloat(avgPrice);

    if (!symbol.trim() || isNaN(qty) || qty <= 0 || isNaN(price) || price <= 0) {
      return;
    }

    const currentUpper = symbol.toUpperCase().trim();
    const isMerge = Boolean(existingPosition);

    onSave(
      {
        symbol: currentUpper,
        companyName: companyName.trim() || currentUpper,
        sector: sector.trim() || 'Equities',
        isin: isin.trim() || undefined,
        quantity: qty,
        averageBuyPrice: price,
        buyDate,
      },
      isAddMoreMode ? undefined : initialHolding?.id || undefined
    );

    if (keepOpen) {
      // Add to session verification list so user sees confirmation below
      setSessionAddedHoldings((prev) => [
        {
          symbol: currentUpper,
          companyName: companyName.trim() || currentUpper,
          quantity: qty,
          price,
          isMerge,
        },
        ...prev,
      ]);

      // Reset form fields for the next stock addition
      setSymbol('');
      setCompanyName('');
      setSector('');
      setIsin('');
      setAvgPrice('');
      setSearchQuery('');
      setSearchResults([]);
      setShowDropdown(false);
      setQuantity('');
      setTimeout(() => searchInputRef.current?.focus(), 80);
    } else {
      onClose();
    }
  };

  // Compute live combined metrics when adding to an existing position
  const combinedQty = existingPosition ? existingPosition.quantity + enteredQty : enteredQty;
  const combinedInvested = existingPosition
    ? existingPosition.quantity * existingPosition.averageBuyPrice + enteredQty * enteredPrice
    : enteredQty * enteredPrice;
  const combinedAvgPrice = combinedQty > 0 ? Number((combinedInvested / combinedQty).toFixed(2)) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-holding-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg rounded-xl border border-terminal-border bg-terminal-card shadow-2xl overflow-hidden font-sans max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-terminal-border px-6 py-4 bg-[#0d1321] shrink-0">
          <div className="flex items-center gap-2">
            <PlusCircle className="h-5 w-5 text-indigo-400" />
            <h3 id="add-holding-modal-title" className="text-sm font-bold text-white uppercase tracking-wider font-mono">
              {isAddMoreMode
                ? 'Add More Shares'
                : isEditing
                ? 'Edit Position'
                : existingPosition
                ? 'Add More Shares to Existing Position'
                : 'Add Stock Holding'}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto flex-1">
          {/* STEP 1: STOCK SELECTION */}
          {!symbol ? (
            /* Search input when no stock is selected yet */
            <div className="relative">
              <label className="block text-xs font-semibold text-slate-300 font-mono mb-1.5">
                Search Stock Symbol / Company Name *
              </label>
              <div className="relative">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchResults.length > 0) {
                      e.preventDefault();
                      handleSelectInstrument(searchResults[0]);
                    }
                  }}
                  placeholder="e.g. RELIANCE, TCS, AIRTEL, INFY..."
                  required
                  className="w-full rounded-lg border border-terminal-border bg-terminal-bg px-3.5 py-2.5 text-xs text-white uppercase font-mono tracking-wider focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                <Search className="absolute right-3 top-2.5 h-4 w-4 text-slate-500" />
              </div>

              {/* Suggestions Dropdown (Only appears while searching) */}
              {showDropdown && searchResults.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-lg border border-terminal-border bg-[#0f172a] shadow-2xl overflow-hidden max-h-56 overflow-y-auto divide-y divide-terminal-border/50">
                  {searchResults.map((item) => (
                    <button
                      key={`${item.exchange}_${item.symbol}_${item.isin || ''}`}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectInstrument(item);
                      }}
                      onClick={() => handleSelectInstrument(item)}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-indigo-600/20 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-white font-mono">{item.symbol}</span>
                          <span
                            className={`rounded px-1 text-[9px] font-mono font-bold ${
                              item.exchange === 'BSE'
                                ? 'bg-amber-950/60 text-amber-300 border border-amber-700/60'
                                : 'bg-blue-950/60 text-blue-300 border border-blue-700/60'
                            }`}
                          >
                            {item.exchange || 'NSE'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[240px] mt-0.5">
                          {item.name}
                        </div>
                      </div>
                      <div className="text-right font-mono shrink-0">
                        <div className="text-xs font-bold text-white">
                          ₹{item.lastPrice > 0 ? item.lastPrice.toFixed(2) : '--'}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate max-w-[110px]">{item.sector}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Selected Stock Card: Displays verified stock details and prevents dropdown overlap */
            <div className="rounded-xl border border-indigo-500/40 bg-indigo-950/30 p-3.5 flex items-start justify-between gap-3 shadow-inner">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-white font-mono text-base tracking-wide">{symbol}</span>
                  <span className="rounded bg-blue-950/80 border border-blue-700/60 px-1.5 py-0.2 text-[9px] font-mono text-blue-300 font-bold">
                    NSE / BSE
                  </span>
                  {liveLtp !== null && liveLtp > 0 ? (
                    <span className="text-emerald-400 font-mono text-xs font-semibold">
                      Live LTP: ₹{liveLtp.toFixed(2)}
                    </span>
                  ) : initialHolding && initialHolding.averageBuyPrice > 0 ? (
                    <span className="text-slate-400 font-mono text-xs">
                      Cost Basis: ₹{initialHolding.averageBuyPrice.toFixed(2)}
                    </span>
                  ) : null}
                </div>
                <div className="text-xs text-slate-300 font-medium truncate mt-0.5">
                  {companyName || symbol}
                </div>
                <div className="text-[11px] text-slate-500 font-mono mt-0.2">{sector}</div>
              </div>
              {!isEditing && (
                <button
                  type="button"
                  onClick={handleClearStock}
                  className="shrink-0 text-[11px] text-slate-400 hover:text-white bg-slate-800/80 hover:bg-slate-700 px-2.5 py-1 rounded-lg border border-slate-700 font-mono transition-colors cursor-pointer"
                  title="Search for a different stock"
                >
                  Change
                </button>
              )}
            </div>
          )}

          {/* Mode Toggle when Editing an Existing Holding */}
          {isEditing && initialHolding && (
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-terminal-border bg-terminal-bg p-1 font-mono text-xs">
              <button
                type="button"
                onClick={() => {
                  setEditMode('EDIT');
                  setQuantity(initialHolding.quantity > 0 ? initialHolding.quantity.toString() : '');
                  setAvgPrice(initialHolding.averageBuyPrice > 0 ? initialHolding.averageBuyPrice.toString() : '');
                  setTimeout(() => quantityInputRef.current?.focus(), 60);
                }}
                className={`rounded-md py-1.5 font-semibold transition-all cursor-pointer ${
                  editMode === 'EDIT'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Edit Total
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditMode('ADD_MORE');
                  setQuantity('');
                  const preferredPrice = liveLtp && liveLtp > 0 ? liveLtp : initialHolding.averageBuyPrice;
                  setAvgPrice(preferredPrice > 0 ? preferredPrice.toFixed(2) : '');
                  setTimeout(() => quantityInputRef.current?.focus(), 60);
                }}
                className={`rounded-md py-1.5 font-semibold transition-all cursor-pointer ${
                  editMode === 'ADD_MORE'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                + Add More Shares
              </button>
            </div>
          )}

          {/* STEP 2: EXISTING POSITION VERIFICATION (Shown right below stock selection) */}
          {symbol && existingPosition && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-3.5 text-xs font-mono space-y-2">
              <div className="flex items-center justify-between text-amber-300 font-bold">
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 text-amber-400 shrink-0" />
                  <span>Existing Stock in Portfolio</span>
                </span>
                <span className="rounded bg-amber-500/20 px-2 py-0.5 border border-amber-500/40 text-[11px]">
                  {existingPosition.quantity} shares currently owned
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 text-slate-300">
                <div>
                  <span className="text-slate-500">Current Avg Buy Price:</span>{' '}
                  <span className="font-semibold text-white">
                    ₹{existingPosition.averageBuyPrice.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Current Invested:</span>{' '}
                  <span className="font-semibold text-white">
                    ₹
                    {(existingPosition.quantity * existingPosition.averageBuyPrice).toLocaleString(
                      'en-IN',
                      { maximumFractionDigits: 2 }
                    )}
                  </span>
                </div>
              </div>

              {/* Dynamic live calculation as user types Quantity & Price */}
              {enteredQty > 0 && enteredPrice > 0 && (
                <div className="pt-2 border-t border-amber-500/20 text-[11px] text-emerald-400 flex flex-wrap items-center justify-between gap-1 font-semibold">
                  <span>Adding +{enteredQty} shares:</span>
                  <span>
                    New Combined: {combinedQty} shares @ ₹{combinedAvgPrice.toFixed(2)} avg
                  </span>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: QUANTITY & BUY PRICE */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-slate-300 font-mono">
                  {existingPosition ? 'Shares to Add *' : 'Quantity (Shares) *'}
                </label>
                <span className="text-[10px] text-amber-400 font-mono">Required</span>
              </div>
              <input
                ref={quantityInputRef}
                type="number"
                min="1"
                step="1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder={existingPosition ? 'e.g. 25' : 'Enter shares (e.g. 50)'}
                required
                className="w-full rounded-lg border border-terminal-border bg-terminal-bg px-3.5 py-2 text-xs text-white font-mono focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-slate-300 font-mono">
                  {isEditing ? 'Average Buy Price / Cost Basis (₹) *' : 'Buy Price (₹) *'}
                </label>
                {liveLtp !== null && liveLtp > 0 ? (
                  <button
                    type="button"
                    onClick={() => setAvgPrice(liveLtp.toFixed(2))}
                    className="text-[10px] text-emerald-400 hover:text-emerald-300 font-mono hover:underline cursor-pointer"
                    title="Fill with live market LTP"
                  >
                    Use Live LTP: ₹{liveLtp.toFixed(2)}
                  </button>
                ) : isEditing ? (
                  <span className="text-[10px] text-slate-400 font-mono">Cost Basis</span>
                ) : null}
              </div>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={avgPrice}
                onChange={(e) => setAvgPrice(e.target.value)}
                placeholder="0.00"
                required
                className="w-full rounded-lg border border-terminal-border bg-terminal-bg px-3.5 py-2 text-xs text-white font-mono focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-600"
              />
              <span className="text-[10px] text-slate-500 block mt-1">
                Your purchase price is used to calculate real profit/loss and portfolio returns.
              </span>
            </div>
          </div>

          {/* STEP 4: PURCHASE DATE */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-slate-300 font-mono">
                Purchase Date
              </label>
              <span className="text-[10px] text-slate-500 font-mono">Optional</span>
            </div>
            <input
              type="date"
              value={buyDate}
              onChange={(e) => setBuyDate(e.target.value)}
              className="w-full rounded-lg border border-terminal-border bg-terminal-bg px-3.5 py-2 text-xs text-white font-mono focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <span className="text-[10px] text-slate-500 block mt-1">
              Tracks how long you have held this stock (short-term vs long-term investment holding).
            </span>
          </div>

          {/* STEP 5: VERIFICATION LIST FOR MULTIPLE ADDS (Shown when user uses "Add & Add Another") */}
          {sessionAddedHoldings.length > 0 && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-3 space-y-1.5 text-xs font-mono">
              <div className="flex items-center gap-1.5 text-emerald-300 font-bold text-[11px] uppercase tracking-wider">
                <Check className="h-4 w-4 text-emerald-400" />
                <span>Verified Added in this Session ({sessionAddedHoldings.length})</span>
              </div>
              <div className="max-h-28 overflow-y-auto divide-y divide-emerald-500/20 pr-1">
                {sessionAddedHoldings.map((h, i) => (
                  <div key={i} className="py-1.5 flex items-center justify-between text-[11px]">
                    <div>
                      <span className="font-bold text-white">{h.symbol}</span>
                      <span className="text-slate-400 ml-1.5">({h.companyName})</span>
                      {h.isMerge && (
                        <span className="ml-1.5 text-[9px] bg-amber-500/20 text-amber-300 px-1 py-0.2 rounded border border-amber-500/30">
                          Added to existing
                        </span>
                      )}
                    </div>
                    <div className="text-right">
                      <span className="text-emerald-400 font-semibold">{h.quantity} shares</span>
                      <span className="text-slate-400 ml-1">@ ₹{h.price.toFixed(2)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* STEP 6: ACTIONS */}
          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-terminal-border">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-terminal-border px-3.5 py-2 text-xs font-semibold text-slate-400 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
            >
              {sessionAddedHoldings.length > 0 ? 'Done' : 'Cancel'}
            </button>
            {!isEditing && (
              <button
                type="button"
                onClick={(e) => handleSubmit(e, true)}
                className="flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-600/20 px-3.5 py-2 text-xs font-semibold text-indigo-300 hover:bg-indigo-600 hover:text-white transition-all cursor-pointer font-mono"
                title="Save this holding and immediately enter another stock"
              >
                <PlusCircle className="h-4 w-4" />
                <span>Add &amp; Add Another</span>
              </button>
            )}
            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 transition-colors cursor-pointer font-mono"
            >
              <Check className="h-4 w-4" />
              <span>
                {isEditing
                  ? 'Update Position'
                  : existingPosition
                  ? 'Confirm & Add Shares'
                  : 'Add to Portfolio'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
