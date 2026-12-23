# P0.1 Historical NSE Data Audit Report

- **Dataset Version:** `p0.1.2-nse-daily-10y-v1`
- **Generated At:** `2026-12-01T16:02:52.436Z`
- **Requested Date Coverage:** `2016-12-01` to `2026-12-01`
- **Source Provider:** `UPSTOX_V3_HISTORICAL_CANDLE` (`day`)
- **Manifest Checksum (SHA-256):** `686819242a88e146b8b6d9d82c1f549cb481195941d3adda9080ca3cc28a613d`
- **Final Validation Verdict:** **INCOMPLETE**

## 1. Universe & Hydration Summary

| Metric | Value |
| --- | ---: |
| Total Instruments Requested | 115 |
| Successfully Validated Instruments | 109 |
| Full-Window Validated (10Y) | 91 |
| Partial-History Validated (IPO-Age) | 18 |
| Incomplete Instruments | 6 |
| Invalid / Corrupted Instruments | 0 |
| Unavailable (Not Hydrated) Instruments | 0 |
| Dataset Completeness (%) | 94.8% |
| Total Normalized Historical Candles | 263,344 |
| Nifty 50 Index (`NSE_INDEX|Nifty 50`) | VALIDATED |
| India VIX (`NSE_INDEX|India VIX`) | MISSING / NOT VALIDATED |

## 2. Data Quality & Integrity Violations

| Check | Count |
| --- | ---: |
| Missing Trading Sessions (excl. weekends & NSE holidays) | 990 |
| Duplicate Candle Timestamps Removed | 0 |
| Out-of-Order Raw Timestamps Corrected | 0 |
| Invalid OHLC Relationships / Non-Positive Prices | 8 |
| Negative / Invalid Volume Records | 0 |
| Potential Corporate-Action Discontinuities Flagged | 2 |

## 3. Corporate-Action Warnings

The following tickers exhibited large overnight price discontinuities and are **flagged & excluded from adjusted-return calculations** unless verified corporate-action factors are supplied:

| Symbol | Date | Prev Date | Prev Close | Open | Ratio | Classification |
| --- | --- | --- | ---: | ---: | ---: | --- |
| SIEMENS | 2025-04-07 | 2025-04-04 | 4928.15 | 2450.00 | 0.4971 | POTENTIAL_SPLIT_OR_BONUS |
| VEDL | 2026-04-30 | 2026-04-29 | 773.60 | 289.50 | 0.3742 | POTENTIAL_SPLIT_OR_BONUS |

## 4. Instrument Resolution Audit

| Bucket / Check | Result |
| --- | ---: |
| Total Requested Universe | 115 |
| Resolved Instruments | 115/115 |
| Nifty 50 Resolved | 50/50 |
| Nifty Next 50 Resolved | 50/50 |
| Random-25 Audit Subset Resolved | 25/25 |
| Nifty 50 Index (`NSE_INDEX|Nifty 50`) | YES |
| India VIX (`NSE_INDEX|India VIX`) | YES |
| Unresolved Symbols | 0 |
| Duplicate Instrument Keys | 0 |
| Invalid Identifiers | 0 |
| Resolution Gate | **PASS** |

## 5. Dataset Quality Gates

| Quality Gate | Status | Detail |
| --- | --- | --- |
| Instrument Resolution | PASS | 115/115 resolved, 0 duplicates, 0 unresolved |
| Minimum Historical Coverage | FAIL | 94.8% complete (109/115), 0 below 250 bars |
| Missing Trading Sessions | FAIL | 990 missing sessions across dataset (excl. weekends & 2021-2027 NSE holidays) |
| OHLCV Integrity | PASS | 0 invalid instruments |
| Duplicate Candle Normalization | PASS | 0 raw duplicates deduplicated |
| Benchmark Index & India VIX | FAIL | Nifty 50: VALIDATED, India VIX: MISSING |
| Corporate-Action Discontinuity Audit | PASS | 2 discontinuities flagged & excluded from adjusted-return math |

- **Overall Quality Gate Verdict:** **BLOCKED (INCOMPLETE / NOT READY)**

## 6. Upstox Historical Candle Semantics & Corporate Action Policy

- **Splits & Bonus Issues:** Upstox `/v2/historical-candle/{instrument_key}/day/...` returns split- and bonus-adjusted historical OHLC prices so price series remain continuous across structural capital events.
- **Cash Dividends:** Regular cash dividends are not stripped from standard Upstox historical candle prices (total-return dividend reinvestment is not modeled).
- **Renamed & Delisted Securities:** Upstox BOD master (`NSE.json.gz`) maps active `trading_symbol` values to immutable ISIN keys (`NSE_EQ|{ISIN}`). Known symbol renames (`ICICIPRULI` -> `ICICILIFE`, `LTIM` -> `LTM`) are aliased to their canonical ISINs. Delisted securities do not appear in active BOD masters and cannot be queried without historical ISIN archives.
- **Raw Immutability & No Double Adjustment:** Raw Upstox payloads in `.cache/nse-audit/raw/` are never mutated; `historicalDataValidator.ts` never applies secondary split multipliers and flags any residual overnight discontinuity (>= 25% drop or >= 45% jump) for exclusion from adjusted-return math.

## 7. Data Completeness vs. Survivorship Bias

- **Data Completeness (94.8%):** Measures whether the requested NSE instruments (current Nifty 50, current Nifty 100, Random-25 subset, Nifty 50 Index, and India VIX) have valid, continuous daily OHLCV bars for the target historical window.
- **Current Constituents vs. Historical Membership:** `NIFTY_50_SYMBOLS` and `NIFTY_NEXT_50_SYMBOLS` reflect **current** index membership, NOT point-in-time historical membership across 2021–2026. Companies removed from Nifty 50/100 or delisted during 2021–2026 are absent from current-constituent backtests (**survivorship bias**).
- **Required for Survivorship-Free Backtesting:** Historical point-in-time index rebalance/constituent effective-date tables (NSE semi-annual Nifty 50/100 additions & deletions) plus historical OHLCV for removed/delisted ISINs. Until those records are added, backtests must not be claimed survivorship-free.

## 8. Unavailable / Incomplete / Invalid Instruments (6)

| Symbol | Instrument Key | Status | Candles | Missing Sessions | Reason |
| --- | --- | --- | ---: | ---: | --- |
| AMARJOTHI | `NSE_EQ|INE484D01012` | INCOMPLETE | 72 | 0 | Only 72 bars (< 200 required for 200-EMA) |
| CROWN | `NSE_EQ|INE491V01019` | INCOMPLETE | 1484 | 983 | 983 missing NSE trading session(s) between 2016-12-09 and 2026-11-30 |
| ELCIDIN | `NSE_EQ|INE927X01018` | INCOMPLETE | 131 | 2 | 2 missing NSE trading session(s) between 2026-04-20 and 2026-10-29 |
| INDIA_VIX | `NSE_INDEX|India VIX` | INCOMPLETE | 2477 | 1 | 1 missing NSE trading session(s) between 2016-12-01 and 2026-11-30 |
| SHIVAMILLS | `NSE_EQ|INE644Y01017` | INCOMPLETE | 2165 | 3 | 3 missing NSE trading session(s) between 2018-02-26 and 2026-11-30 |
| UNITDSPR | `NSE_EQ|INE854D01024` | INCOMPLETE | 2475 | 1 | 1 missing NSE trading session(s) between 2016-12-01 and 2026-11-30 |

## 9. Reproduction Commands

```powershell
$env:UPSTOX_ACCESS_TOKEN = "<your-upstox-access-token>"
npm run data:hydrate
npm run data:validate
npm run audit:dual
```
