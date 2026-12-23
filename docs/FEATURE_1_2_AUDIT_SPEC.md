# ARCHITECTURAL SPECIFICATION: FEATURES 1 & 2 (ELEPHANT SPEC)

**Document Type:** Formal Design & Specification Document  
**Author:** The Elephant (Chief System Architect)  
**Target Reviewer:** The Goldfish (Stateless Cold Code Auditor)  
**Scope:**
1. **Feature 1:** Google Finance-Style Interactive Stock Price Chart (`src/components/StockPriceChart.tsx`)
2. **Feature 2:** Execution Corridor & Model D 9-Level Price Structure (`src/engine/executionEngine.ts`, `src/engine/priceStructureEngine.ts`, `src/components/ExecutionCard.tsx`, `src/components/PriceStructureCard.tsx`)  
**Strict Environmental Constraint:** Only Upstox Developer v2 REST API inputs (Market Quotes, Historical Candles, Intraday Candles) and internal verified database fixtures for token fallbacks. Zero external APIs.

---

## 1. FEATURE 1: GOOGLE FINANCE-STYLE INTERACTIVE STOCK PRICE CHART

### 1.1 Intent & Objectives
Replicate the visual aesthetic, precision, and dynamic interaction model of Google Finance dark theme (as seen in `DRREDDY:NSE`):
1. Dark header banner with breadcrumb (`Home | SYMBOL:NSE`), company name, live price, and dynamic gain/loss pill.
2. SVG price plot with smooth cubic Bezier curve, area gradient fill, and end-of-curve pulse marker.
3. Dotted horizontal **Previous Close** reference line spanning across the chart labeled `Prev. close ₹X,XXX.XX` on the right.
4. Optional trader overlays: `Volume`, `Avg Cost` (cyan dashed line), and `Stop Loss` (amber dashed line).
5. Dynamic scrubbing crosshair: moving mouse/touch across the canvas snaps to the nearest bar and immediately updates the header price, percentage delta, and timestamp.
6. Bottom pill timeframe switcher: `1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`, `MAX`.

### 1.2 Data Invariants & Baseline Rules
- **1D Timeframe Baseline:** The baseline reference price **must strictly be Previous Close** (`quote.close` or `candles[1][4]`).
  $$\Delta_{\text{1D}} = \text{Price}_t - \text{PrevClose}, \quad \%\Delta_{\text{1D}} = \left(\frac{\text{Price}_t - \text{PrevClose}}{\text{PrevClose}}\right) \times 100$$
- **Multi-Day Timeframe Baseline:** For `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`, `MAX`, the baseline reference price is the **first trading bar of the filtered period** ($P_0$).
  $$\Delta_{\text{period}} = \text{Price}_t - P_0, \quad \%\Delta_{\text{period}} = \left(\frac{\text{Price}_t - P_0}{P_0}\right) \times 100$$
- **Zero Division Protection:** If baseline price is zero, null, or negative, percentage change must evaluate safely to `0.0%` without yielding `Infinity` or `NaN`.
- **Chronological Ordering Invariant:** Upstox API returns historical candles sorted newest-first (`candles[0]` is latest). The chart generator must reverse this to chronological order ($t_0 \rightarrow t_N$) so the chart draws from left to right.
- **Intraday Fallback Curve:** When Upstox intraday endpoint is unavailable (e.g. market closed, weekend, or 401 token), the engine must synthesize a 38-step intraday trajectory between 09:15 and 15:30 anchored to `open`, `low`, `high`, `currentLtp`, and `prevClose`. The price curve must strictly remain bounded within $[Low, High]$.

---

## 2. FEATURE 2: EXECUTION CORRIDOR & MODEL D PRICE STRUCTURE

### 2.1 Intent & Objectives
Model D calculates a deterministic, risk-managed 9-level price structure ($E_1-E_3, S_1-S_3, T_1-T_3$) and evaluates whether capital can be deployed safely (`READY_TO_BUY`) or held (`EXTENDED_WAIT_FOR_PULLBACK`, `REJECT_LOW_LIQUIDITY`, `REJECT_CIRCUIT_LOCKED`, `REJECT_SAFETY_GATE`, `REJECT_DATA_QUARANTINED`).

### 2.2 Mathematical Invariants & Guardrails
1. **Monotonic Stop Invariant:**
   $$S_x < E_x \quad \text{for all } x \in \{1, 2, 3\}$$
   A stop-loss can **never** be placed above its corresponding buy entry price.
2. **Stop Hierarchy:**
   $$S_3 \le S_2 \le S_1 < LTP$$
   $S_1$ is the tightest tactical stop, $S_2$ is the structural swing stop, and $S_3$ is the catastrophe/deep value stop.
3. **Anti-Stop Compression Dual Floor:**
   $$\text{Stop Distance} \ge \max(1.5 \times ATR_{14}, 2.0\% \times LTP)$$
   Stops must not compress below 2% of price during low-volatility squeezes.
4. **Execution Status Precedence Hierarchy:**
   $$\text{Quarantined} \succ \text{Safety Breached} \succ \text{Low Liquidity} \succ \text{Circuit Locked} \succ \text{Extended} \succ \text{Ready to Buy}$$
5. **UI Synchronization:**
   `PriceStructureCard.tsx` and `ExecutionCard.tsx` must correctly display all computed levels without numerical clipping or displaying invalid values when $LTP \le 0$ or when data is missing.
