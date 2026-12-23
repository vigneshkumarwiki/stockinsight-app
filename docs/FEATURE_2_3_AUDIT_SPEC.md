# ARCHITECTURAL SPECIFICATION: FEATURES 2 & 3 (ELEPHANT SPEC)

**Document Type:** Formal Design & Specification Document  
**Author:** The Elephant (Chief System Architect)  
**Target Reviewer:** The Goldfish (Stateless Cold Code Auditor)  
**Scope:**
1. **Feature 2:** Execution Corridor & Model D 9-Level Price Structure Engine (`executionEngine.ts`, `priceStructureEngine.ts`)
2. **Feature 3:** Dual-Axis Fundamental Scoring Engine & Multi-Sector Model (`fundamentalEngine.ts`, `calculators/fundamental.ts`, `dataAuditor.ts`)

---

## 1. FEATURE 2: EXECUTION CORRIDOR & MODEL D PRICE STRUCTURE

### 1.1 Intent & Objectives
The Execution Corridor governs trade timing and institutional risk management. It dictates whether a stock is safe to buy (`READY_TO_BUY`), extended beyond safe entry (`EXTENDED_WAIT_FOR_PULLBACK`), or structurally quarantined/rejected due to illiquidity, circuit locks, or data integrity failures.

Model D computes a deterministic **9-level price geometry matrix**:
- **3 Entry Levels ($E_1, E_2, E_3$):** Pullback, Value, and Breakout/Momentum entries.
- **3 Stop Levels ($S_1, S_2, S_3$):** Tight volatility stop, structural swing stop, and catastrophe stop.
- **3 Target Levels ($T_1, T_2, T_3$):** Tactical 1.5R target, structural resistance target, and macro swing target.

### 1.2 Data Contracts & Invariants

```typescript
export type ExecutionStatus =
  | 'READY_TO_BUY'
  | 'EXTENDED_WAIT_FOR_PULLBACK'
  | 'REJECT_LOW_LIQUIDITY'
  | 'REJECT_CIRCUIT_LOCKED'
  | 'REJECT_SAFETY_GATE'
  | 'REJECT_DATA_QUARANTINED'
  | 'DATA_UNAVAILABLE';

export interface ExecutionCorridor {
  status: ExecutionStatus;
  ltp: number | null;
  stopLoss: number | null;
  target: number | null;
  maxEntry: number | null;
  minimumRR: number;                // Invariant: Must be >= 1.5 for READY_TO_BUY
  twentyDayTurnoverCr: number;      // Invariant: Must be >= ₹5 Cr liquidity threshold
  circuitLower: number;
  circuitUpper: number;
  distanceToMaxEntryPct: number;
  bidAskSpreadPct: number;
  highSlippageRisk: boolean;
  antiStopCompressionApplied: boolean;
  minAllowedStopDistance: number;
}
```

### 1.3 Execution Corridor Rules & Guardrails
1. **Quarantine Veto (Layer 1):** If `integrity.status === 'QUARANTINED'`, status **must strictly** evaluate to `REJECT_DATA_QUARANTINED`.
2. **Circuit Lock Veto (Layer 4):** If $LTP \ge UpperCircuit \times 0.995$ or $LTP \le LowerCircuit \times 1.005$, status must evaluate to `REJECT_CIRCUIT_LOCKED`.
3. **Liquidity Floor Veto:** If 20-day average daily turnover $< ₹5.00\text{ Cr}$, status must evaluate to `REJECT_LOW_LIQUIDITY`.
4. **Anti-Stop Compression Rule:** The minimum stop distance must never be compressed below $1.5 \times ATR_{14}$ or $2.0\%$ of $LTP$, whichever is greater. If a candidate stop is too tight, it must expand to the floor.
5. **Extension Gate:** If $LTP > MaxEntry$ (defined as $20\text{-EMA} + 1.5 \times ATR_{14}$ or pivot breakout ceiling), status must evaluate to `EXTENDED_WAIT_FOR_PULLBACK`.
6. **Risk-to-Reward (R:R) Invariant:** $R:R = \frac{Target - LTP}{LTP - StopLoss}$. If $R:R < 1.50$, the trade must **never** be marked `READY_TO_BUY`.

### 1.4 Model D Price Structure Invariants
- **Monotonic Geometry Invariant:**
  $$S_3 < S_2 < S_1 < E_2 \le LTP \le E_1 \le E_3 < T_1 < T_2 < T_3$$
- **Candidate Fallbacks:** If no clear swing low exists within the lookback window, fallback to $LTP - 2.5 \times ATR_{14}$ to prevent `null` or negative stop crashes.

---

## 2. FEATURE 3: FUNDAMENTAL SCORING ENGINE & MULTI-SECTOR MODELS

### 2.1 Intent & Objectives
The Fundamental Engine evaluates the long-term balance sheet durability, capital efficiency, and valuation quality of a company on a strict **0 to 50 point scale**. It acts as an institutional floor: **any company scoring $< 25.0 / 50$ is barred from `FAVORABLE` status (Fundamental Floor Breach)**.

### 2.2 Sector Routing Architecture
The engine dynamically classifies companies into 4 distinct models:
1. **Industrial / Standard Equity (`scoreIndustrial`):** Manufacturing, IT, FMCG, Pharma, Infrastructure, Energy, Auto.
2. **Commercial Bank (`scoreCommercialBank`):** Retail & corporate banks (evaluates NIM, CASA, GNPA, Capital Adequacy / Tier 1, Credit Cost).
3. **NBFC / HFC (`scoreNbfc`):** Non-banking finance companies (evaluates NIM, AUM Growth, Asset Quality, D/E leverage tolerance $\le 6.0x$).
4. **ETF (`scoreEtf`):** Fixed neutral baseline.

### 2.3 The 6 Orthogonal Buckets (Industrial Model — Max 50 pts)
To prevent collinearity (e.g. rewarding the same earnings quality across 5 different ratios), points are strictly capped across 6 independent buckets:
1. **Valuation Bucket (Max 12 pts):**
   - Equity Multiples (Max 7 pts): $P/E$ vs Sector (Max 4 pts), $P/B$ vs Sector (Max 3 pts).
   - Enterprise Multiples (Max 5 pts): $EV/EBITDA$ vs Sector (Max 5 pts).
2. **Capital Efficiency Bucket (Max 12 pts):**
   - $ROCE = (\text{EBIT} / \text{Capital Employed}) \times 100$ (Max 6 pts).
   - $ROE = (\text{Net Profit} / \text{Net Worth}) \times 100$ (Max 6 pts).
3. **Cash Flow Quality Bucket (Max 6 pts):**
   - $CFO / \text{Operating Profit}$ cash conversion ratio (Max 6 pts).
4. **Growth & Solvency Bucket (Max 20 pts):**
   - 3-Year Compounded Profit Growth (Max 7 pts).
   - Debt-to-Equity ($D/E$) ratio (Max 7 pts) — Utility/Infrastructure tolerance $D/E \le 2.50x$.
   - Promoter Shareholding & Pledge stability (Max 6 pts).

### 2.4 Critical Edge Cases & Production Fix Contracts
1. **Fallback Benchmark (`*`) Parsing:**
   - If a provider quote provides an industry fallback benchmark like `"20.6*"`, `SafeParser` must cleanly strip trailing asterisks (`*`, `x*`) and parse the numerical float (`20.6`).
   - The engine **must not** zero out the score or set state to `UNVERIFIED` merely because a benchmark is derived. If $P/E < 80\%$ of benchmark, it must award the full quantitative score (e.g., 4 or 5 pts).
2. **ROCE Numerator Invariant:**
   - The ROCE formula must strictly use $\text{EBIT}$ ($\text{Operating Profit} - \text{Depreciation}$) in the numerator, **never Net Profit / PAT**.
   - Capital Employed must equal $\text{Total Assets} - \text{Current Liabilities}$ (or $\text{Tangible Net Worth} + \text{Total Debt}$).
3. **Cash Flow Reconciliation (`CASH_FLOW_DISCREPANCY`):**
   - The audit must reconcile Cash Flow starting Profit Before Tax against P&L Profit Before Tax (`PBT`).
   - If PAT is mistakenly mapped to PBT, it triggers a false discrepancy. PBT and PAT must be segregated.
4. **Negative P/E and Negative P/B (Loss-making / Capital Deficit):**
   - Any company with negative earnings ($P/E < 0$ or loss-making) must strictly receive **0.0 points** and be marked with a distress penalty.
   - Any company with negative tangible net worth ($P/B < 0$) must strictly receive **0.0 points**.
5. **Missing Benchmark Isolation:**
   - If sector benchmark data is unavailable from Upstox, the raw multiple is labeled `COMPARISON_UNAVAILABLE` and awards 0 pts without penalizing the company's standalone metrics.
