# Changelog

All notable changes to **NeuralPay XR** are documented in this file.

## [2.4.0] — 2026-12-28
### Added
- **Multi-Currency Treasury (`EUR`, `USD`, `GBP`)**: Dedicated USD & GBP vault balances, live CoinGecko `eurToUsd` / `eurToGbp` rates, quick `+€500 → USD/GBP` and `USD/GBP → €` conversions, pre-seeded UK (`GB29`) and USD (`DE44`) IBAN destinations, and `EUR | USD | GBP` payout currency selector on the center card.
- **Monte Carlo Backtest Split Overlay**: Split 3D chart rendering showing trailing historical backtest curve (left 35%, cyan) divided cleanly from the P10–P90 forecast probability fan (right 65%, gold/emerald) with hover tooltips, return %, max drawdown %, and a toggle switch.
- **Scheduled Auto-Rebalance & Tax Reserve Split**: Configurable auto-rebalance preset (`Balanced` / `Stable Yield` / `Growth`) with periodic execution check, plus a `5–40%` Tax Reserve Split slider, `Split €1,000` / `Release` actions, and automatic reserve allocation during crypto-to-IBAN sweeps.
- **Multi-Language Switcher (`EN | NL`)**: Instant English / Dutch UI toggle (`src/i18n.ts`) preserving state across card rebuilds.
- **Documentation & Governance Suite**: Added `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, `.env.example`, `.editorconfig`, `docs/FRAUDGUARD_RULES.md`, `docs/USER_MANUAL.md`, local SSF SVG badges, and generated 3D visual assets.

## [2.3.0] — 2026-12-27
### Added
- **Monte Carlo Portfolio Simulation (`src/monteCarlo.ts`)**: Correlated multi-asset GBM simulation (`EUR`, `USDC`, `BTC`, `ETH`, BTC/ETH correlation `0.78`) with Box-Muller sampling, `30D / 90D / 1Y` horizons, `250 / 500 / 1,000` paths, volatility stress slider (`0.5×–2.0×`), P10/P50/P90, 95% VaR & CVaR, and probability of profit.
- Verified `bun.lock` (`lockfileVersion: 2`, Bun `1.4.5`).

## [2.2.0] — 2026-12-26
### Added
- **Recurring Scheduled IBAN Payroll & Invoices**: Weekly, biweekly, and monthly automated payment schedules with manual `Run Due Now`.
- **Batch CSV Importer (`src/batchCsv.ts`)**: RFC-4180 parser with 256 KB / 50-row bounds, per-row MOD-97 IBAN validation, sample demo batch, and downloadable template.
- **Daily Transfer Cap & Salted SHA-256 PIN Lock**: Configurable €1,000–€50,000 daily outgoing limit and optional 4-digit vault lock.
- **Compact Single-Card Layout**: Narrow XR glasses mode with top nav switcher alongside the 3-card curved Deck View.
- **Interactive 3D Ribbon Chart Hover Tooltips**: Live raycast price & delta scrubbing directly over the 3D mesh.

## [2.1.0] — 2026-12-25
### Added
- **In-App Crypto Swap & Portfolio Rebalance Orders**: Instant swap engine and target allocation presets (`Balanced`, `Stable Yield`, `Growth`).
- **Timeframe Switcher (`24H / 7D / 30D`) & Price Alert Line** on the 3D ribbon chart.
- **Editable Auto-Sweep Rules** auto-triggering on FX ticks with cooldown guard.
- **Floating 3D Payout Receipt with Inline SVG QR Code** & printable HTML export.
- **Dual Themes**: Dark Obsidian and Champagne Light palettes (`src/theme.ts`).

## [2.0.0] — 2026-12-24
### Added
- Resilient WebXR session fallback to desktop simulator.
- IBAN Live Mode with ISO 13616 MOD-97, BIC lookup, ISO 20022 `pain.001.001.03` XML export, SHA-256 integrity digest, and local 2FA challenge code.
- Read-only EIP-1193 browser wallet linking (`Base`, `Arbitrum`, `Optimism`, `Polygon`, `Ethereum`, `Bitcoin SegWit`).
