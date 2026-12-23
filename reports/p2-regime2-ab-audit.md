# P2 Lever #1 — Regime 2.0 + Market Breadth 10-Year A/B Audit

- **Dataset:** `p0.1.2-nse-daily-10y-v1` (`2016-12-01` to `2026-12-01`, 113 stocks)
- **Regime 2.0 Distribution (2478 sessions):** RISK_ON=1029 (41.5%), VOLATILE_BULL=261 (10.5%), CHOP=508 (20.5%), RISK_OFF=680 (27.4%)

| Horizon | Variant | OOS Trades | Win% | PF | Exp (R) | Net (R) | Max DD (R) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| H1 | Baseline (Regime 1.0) | 2047 | 60.8% | 0.92 | -0.01R | -23.85R | 47.32R |
| H1 | Regime 2.0 + Breadth | 1534 | 59.4% | 0.92 | -0.01R | -18.24R | 44.56R |
| H2 | Baseline (Regime 1.0) | 4122 | 52.6% | 0.81 | -0.09R | -361.33R | 441.78R |
| H2 | Regime 2.0 + Breadth | 1770 | 54.4% | 0.86 | -0.06R | -107.27R | 139.26R |
| H3 | Baseline (Regime 1.0) | 1667 | 62.9% | 0.95 | -0.02R | -28.48R | 116.12R |
| H3 | Regime 2.0 + Breadth | 1185 | 68.4% | 1.26 | +0.08R | +97.58R | 48.98R |
| H4 | Baseline (Regime 1.0) | 1060 | 62.6% | 1.12 | +0.04R | +42.37R | 65.36R |
| H4 | Regime 2.0 + Breadth | 704 | 69.5% | 1.71 | +0.18R | +128.02R | 20.27R |
