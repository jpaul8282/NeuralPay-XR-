<p align="center">
  <img src="./src/assets/images/neuralpay_hero_banner_1798469595358.jpg" alt="NeuralPay XR — Spatial Crypto & IBAN Payout Hub" width="100%" />
</p>

<h1 align="center">NeuralPay XR — Crypto & IBAN Payout Hub</h1>

<p align="center">
  <strong>Spatial WebXR banking, multi-currency treasury, Monte Carlo risk simulation, and ISO 20022 IBAN payout terminal.</strong>
</p>

<p align="center">
  <img src="./docs/badges/ssf-verified.svg" alt="SSF Security: Layer Verified" />
  <img src="./docs/badges/iso-13616.svg" alt="ISO 13616: MOD-97 IBAN" />
  <img src="./docs/badges/iso-20022.svg" alt="ISO 20022: pain.001.001.03" />
  <img src="./docs/badges/sha256.svg" alt="Integrity: SHA-256 + 2FA" />
  <img src="./docs/badges/fraudguard.svg" alt="FraudGuard: 12 Active Rules" />
  <br/>
  <img src="./docs/badges/xr-blocks.svg" alt="XR Blocks: v0.25.0" />
  <img src="./docs/badges/threejs.svg" alt="Three.js: v0.186.0" />
  <img src="./docs/badges/typescript.svg" alt="TypeScript: Strict" />
  <img src="./docs/badges/i18n.svg" alt="i18n: EN · NL" />
  <img src="./docs/badges/build-bun.svg" alt="Runtime: Bun Lock v2" />
</p>

<p align="center">
  <a href="#-user-manual-quick-reference">User Manual</a> •
  <a href="./docs/USER_MANUAL.md">Full Guide</a> •
  <a href="./docs/FRAUDGUARD_RULES.md">FraudGuard Rules</a> •
  <a href="./SECURITY.md">Security Layer</a> •
  <a href="#-symbols--codes-glossary">Symbols</a> •
  <a href="#-architecture--modules">Architecture</a> •
  <a href="./CONTRIBUTING.md">Contributing</a> •
  <a href="./CHANGELOG.md">Changelog</a>
</p>

---

## Overview

**NeuralPay XR** is a spatial finance terminal built with **XR Blocks (`~0.25.0`)**, **Three.js (`~0.186.0`)**, and **strict vanilla TypeScript** (zero React/JSX). It runs natively on **Android XR headsets** (Galaxy XR, XREAL AURA) and automatically falls back to a built-in **desktop WebXR simulator** for instant browser preview.

### Headline Capabilities

- **Multi-Currency Treasury (`EUR`, `USD`, `GBP`)**: Live EUR↔USD/GBP conversions, pre-seeded UK (`GB29`) and USD (`DE44`) IBANs, and recipient payout currency selection directly in the transfer quote card.
- **6 Settlement Rails & 6 Crypto Networks**: `SEPA Instant`, `SWIFT Low-Fee`, `USDC/BTC/ETH → IBAN`, and `Instant Crypto Payout` across Base L2, Arbitrum, Optimism, Polygon, Ethereum Mainnet, and Bitcoin SegWit.
- **Correlated Monte Carlo + Historical Backtest Overlay**: Box-Muller GBM simulation (`30D / 90D / 1Y`, `250 / 500 / 1,000` paths, `0.5×–2.0×` volatility stress) with a split 3D ribbon view comparing the left cyan historical backtest curve against the right P10–P90 forecast cone.
- **Treasury Automation**: Editable FX-triggered **Auto-Sweeps**, recurring weekly/biweekly/monthly **IBAN Payroll**, scheduled **Auto-Rebalance** presets, and a **Tax Reserve Split (`5–40%`)** pocket.
- **Batch CSV Multi-IBAN Payouts**: RFC-4180 parser with per-row ISO 13616 MOD-97 IBAN validation, 256 KB / 50-row caps, demo batch loader, and downloadable template.
- **FraudGuard Security Layer**: Salted SHA-256 4-digit Vault PIN lock, rolling daily EUR cap, Live Mode CSPRNG 6-digit 2FA challenge, SHA-256 payload digest, XML/CSV injection protection, and read-only EIP-1193 wallet linking.
- **Floating 3D QR Receipt & ISO 20022 XML**: Interactive 3D payout receipt with deterministic inline SVG QR matrix, standalone printable HTML receipt download, and real `pain.001.001.03` XML export.
- **Dual Themes, Layouts & Languages**: **Dark Obsidian** / **Champagne Light**, **3-Card Deck View** / **Compact Single-Card XR Glasses mode**, and instant **`EN | NL`** localization.

---

## Visual Tour

<p align="center">
  <img src="./src/assets/images/spatial_deck_overview_1798469596321.jpg" alt="Spatial 3-Card Deck Overview" width="100%" />
  <br/><em>Curved 3-card spatial deck: NeuralPay Vault (left), Payout Destination (center), Live Ledger & 3D QR Receipt (right), beneath the interactive 3D Ribbon Chart.</em>
</p>

<p align="center">
  <img src="./src/assets/images/montecarlo_backtest_chart_1798469595618.jpg" alt="Monte Carlo Backtest Split Visualization" width="49%" />
  <img src="./src/assets/images/security_fraudguard_layers_1798469595681.jpg" alt="Security & FraudGuard Concentric Layers" width="49%" />
  <br/><em>Left: Trailing cyan historical backtest split cleanly into the P10–P90 forecast cone. &nbsp;|&nbsp; Right: Multi-layer FraudGuard defense-in-depth vault architecture.</em>
</p>

---

## Quickstart

### Prerequisites
- **Bun** `>= 1.4` (recommended — `bun.lock` v2 committed) or **Node.js** `>= 20`
- Modern WebGL2 browser (Chrome / Edge / Firefox) or an Android XR device

### Install & Run

```bash
# Install dependencies deterministically using bun.lock
bun install --frozen-lockfile

# Type-check with strict TypeScript (tsc --noEmit)
bun run lint

# Build production bundle
bun run build

# Start Vite dev server on http://0.0.0.0:3000
bun run dev
```

*(npm equivalents: `npm install`, `npm run lint`, `npm run build`, `npm run dev`)*

### Environment Configuration

Copy `.env.example` to `.env.local` if you need custom FX polling intervals or endpoints. No API keys are required to run NeuralPay XR — all simulation, validation, cryptography, QR generation, and exports execute locally in the browser.

---

## Architecture & Modules

```mermaid
flowchart LR
  UI["Spatial Cards (XR Blocks UICard)"] --> Core["NeuralPayScene (src/index.ts)"]
  Core --> Vault["NeuralVault 3D Core"]
  Core --> Chart["RibbonChart3D + MC Fan"]
  Core --> Receipt["ReceiptCard3D + Inline QR"]
  Core --> FX["CoinGecko FX & Signals (src/rates.ts)"]
  Core --> MC["Monte Carlo GBM (src/monteCarlo.ts)"]
  Core --> FG["FraudGuard Layer"]
  FG --> IBAN["src/iban.ts (ISO 13616 MOD-97)"]
  FG --> SEC["src/security.ts (SHA-256 / 2FA / XML)"]
  FG --> CSV["src/batchCsv.ts (RFC-4180 Bounds)"]
  FG --> WAL["src/wallets.ts (Read-Only EIP-1193)"]
  Core --> State["PersistedState (localStorage v3)"]
  Core --> I18N["src/i18n.ts (EN / NL)"]
  Core --> Theme["src/theme.ts (Obsidian / Champagne)"]
```

| File | Responsibility |
| --- | --- |
| `src/index.ts` | Main `xb.Script` lifecycle orchestrator, 3-card spatial UI, desktop/XR handoff fallback, event handling, automation timers |
| `src/state.ts` | Persisted state schema (`neuralpay_xr_state_v3`), rails, fee tiers, rebalance presets, swap quotes, `totalTreasuryEur()`, `formatFiat()` |
| `src/types.ts` | Shared TypeScript interfaces (`AssetSymbol`, `FiatCurrency`, `Locale`, `FxRates`, `TransferRecord`, `SweepRule`, `ScheduledPayment`) |
| `src/iban.ts` | ISO 13616 MOD-97 IBAN validator (34 countries), BIC/SWIFT checker, bank lookup, EVM/BTC validator, address masking |
| `src/security.ts` | Web Crypto `SHA-256`, salted PIN hashing, CSPRNG 6-digit 2FA, ISO 20022 `pain.001.001.03` XML builder, CSV formula shield, inline 25×25 QR SVG & printable HTML receipt |
| `src/batchCsv.ts` | RFC-4180 batch payout CSV parser with 256 KB / 50-row bounds, per-row MOD-97 checks, demo CSV & template generator |
| `src/wallets.ts` | Read-only EIP-1193 wallet detection/linking (`eth_requestAccounts`, `eth_chainId`) & 6 crypto network definitions |
| `src/rates.ts` | Live CoinGecko spot FX fetcher (`eur,usd,gbp`), reference fallback rates, micro-FX tick simulator, RSI/trend signal generator |
| `src/monteCarlo.ts` | Correlated multi-asset GBM simulation (Box-Muller sampling, `ETH_BTC_CORR = 0.78`), VaR/CVaR, and trailing historical backtest curve |
| `src/ribbonChart3D.ts` | Interactive 3D mesh ribbon chart with timeframe view, price alert line, raycast hover tooltips, and split backtest / P10–P90 forecast fan |
| `src/neuralVault.ts` | 3D procedural geometric vault core, orbital rings, rail beacon lights, and settlement particle burst effects |
| `src/receiptCard3D.ts` | Floating 3D payout receipt mesh rendered with crisp canvas texture and scannable verification QR code |
| `src/i18n.ts` | Complete English (`EN`) and Dutch (`NL`) UI string dictionary (`UiStrings`) |
| `src/theme.ts` | Dark Obsidian and Champagne Light design token palettes applied across 3D lighting and XR Blocks UI |
| `src/sound.ts` | Procedural Web Audio synthesizer for confirmation ticks, mode chimes, error buzz, and settlement bursts (zero external `.mp3` files) |
| `src/index.css` | Global stylesheet entrypoint (`@import "tailwindcss";`) |

---

## Security Layer & FraudGuard Rules

![SSF Security Layer Verified](./docs/badges/ssf-verified.svg)
![FraudGuard 12 Active Rules](./docs/badges/fraudguard.svg)

Full specifications: **[`SECURITY.md`](./SECURITY.md)** · **[`docs/FRAUDGUARD_RULES.md`](./docs/FRAUDGUARD_RULES.md)**

| Rule | Guardrail | Action |
| --- | --- | --- |
| **FG-001** | ISO 13616 IBAN structure regex | `BLOCK` |
| **FG-002** | 34-country SEPA/IBAN registry & exact length check | `BLOCK` |
| **FG-003** | MOD-97 IBAN checksum (`remainder === 1`) | `BLOCK` |
| **FG-004** | BIC / SWIFT format validation & institution lookup | `BLOCK` |
| **FG-005** | EVM (`0x…`) & Bitcoin SegWit (`bc1…`) validation | `BLOCK` |
| **FG-006** | Live Mode CSPRNG 6-digit 2FA + Web Crypto `SHA-256` digest | `STEP-UP` |
| **FG-007** | Optional 4-digit Vault PIN lock (96-bit salt + `SHA-256`) | `LOCK` |
| **FG-008** | Rolling daily EUR outgoing cap (`€1,000–€50,000`, default `€15,000`) | `BLOCK` |
| **FG-009** | CSV batch bounds (`256 KB` max, `50` rows max, `€1–€100,000`/row) | `BLOCK` |
| **FG-010** | XML entity escaping, SEPA reference filter & CSV formula neutralization | `SANITIZE` |
| **FG-011** | Auto-sweep `30s` FX cooldown, `€25` minimum, and balance sufficiency check | `THROTTLE` |
| **FG-012** | Read-only EIP-1193 wallet policy & `.gitignore` secret hygiene | `POLICY` |

> **Demo Notice**: NeuralPay XR simulates settlement locally for demonstration and spatial UX prototyping. Never connect live banking keys without moving verification, rate limiting, and ISO 20022 dispatch to a hardened server-side API (see [`SECURITY.md`](./SECURITY.md#production-hardening-checklist)).

---

## Symbols & Codes Glossary

### Currencies & Crypto Assets

| Symbol | Code | Role in NeuralPay XR | Default Vault Model (MC Drift / Vol) |
| :---: | :---: | --- | --- |
| `€` | **EUR** | Primary settlement & accounting base currency | `2.5%` / `0.5%` |
| `$` | **USD** | Multi-currency treasury pocket & payout currency | Live `eurToUsd` spot |
| `£` | **GBP** | Multi-currency treasury pocket & UK IBAN payout currency | Live `eurToGbp` spot |
| `◈` | **USDC** | Liquid L2 stablecoin vault & crypto payout currency | `3.2%` / `4.5%` |
| `₿` | **BTC** | Cold spot Bitcoin holding & BTC→IBAN bridge | `18.0%` / `58.0%` |
| `Ξ` | **ETH** | Staked L2 Ethereum holding & ETH→IBAN bridge (`0.78` corr w/ BTC) | `16.0%` / `68.0%` |

### Outbound Rails & Fee Tiers

| Rail Code | Destination | Fee / Cap | Est. Arrival |
| --- | --- | --- | --- |
| `SEPA INSTANT` | EUR/USD/GBP IBAN | `0.10%` (max `€0.25`) | `~10 sec · 24/7 Rail` |
| `SWIFT LOW-FEE` | International IBAN | `0.18%` (min `€0.50`, max `€4.50`) | `Same-day Clearing` |
| `ECONOMY` (Tier) | IBAN Batch | `0.05%` (max `€0.15`) | `Next business day` |
| `PRIORITY` (Tier) | ISO 20022 Priority | `0.18%` (min `€0.50`, max `€3.50`) | `Immediate` |
| `USDC → IBAN` | IBAN + Auto FX | `0.12%` + `0.04%` spread | `~30 sec · Auto FX` |
| `BTC → IBAN` | IBAN + Liquid Spot | `0.22%` + `0.04%` spread | `~2 min · Liquid Spot` |
| `ETH → IBAN` | IBAN + L2 Bridge | `0.19%` + `0.04%` spread | `~1 min · L2 Bridge` |
| `CRYPTO WALLET` | `0x…` / `bc1…` | `0.04%` (max `€0.45`) + gas | `~3 sec` (L2) / `~10 min` (BTC) |

### Supported Crypto Networks

| Network | Short Code | Chain ID | Est. Gas Fee | ETA |
| --- | :---: | :---: | :---: | --- |
| Base L2 | `BASE L2` | `0x2105` | `~€0.02` | `~3 sec` |
| Arbitrum One | `ARBITRUM` | `0xa4b1` | `~€0.03` | `~4 sec` |
| Optimism | `OPTIMISM` | `0xa` | `~€0.03` | `~4 sec` |
| Polygon PoS | `POLYGON` | `0x89` | `~€0.01` | `~6 sec` |
| Ethereum Mainnet | `ETHEREUM` | `0x1` | `~€1.80` | `~15 sec` |
| Bitcoin SegWit | `BITCOIN` | — | `~€0.95` | `~10 min` |

### Ledger Status Codes & Visual Indicators

| Badge | Color | Meaning |
| --- | --- | --- |
| `AUTHORIZED` | Emerald (`#10b981`) | Live IBAN transfer verified by 2FA + SHA-256 digest |
| `SETTLED` | Amber (`#f59e0b`) | Sandbox payout completed locally |
| `SWEPT` | Cyan (`#22d3ee`) | Automated excess-balance sweep → IBAN |
| `BATCH` | Cyan (`#22d3ee`) | Multi-IBAN CSV batch payout row |
| `SCHEDULED` | Gold (`#d4af37`) | Recurring payroll / invoice payout execution |
| `TAXRESERVE` | Gold (`#d4af37`) | Funds allocated to the EUR Tax Reserve pocket |
| `SWAPPED` / `REBALANCED` | Indigo (`#818cf8`) | In-app swap or target-weight portfolio rebalance |
| `✓` / `!` | Emerald / Amber | Destination validation passed / awaiting fix |
| `DE89 •••• 3000` | Masked | ISO 13616 masked IBAN display |
| `0x71C7…976F` | Masked | Truncated EVM wallet display |
| `NPX\|REF\|AMT\|DEST\|HASH` | QR Payload | Verification payload encoded inside 3D/SVG receipt QR |

---

## Technical Reference

### Monte Carlo Portfolio Model (`src/monteCarlo.ts`)
- **Process**: Correlated multi-asset Geometric Brownian Motion (GBM) with Itô drift correction `(μ − ½σ²)·Δt + σ·√Δt·Z`.
- **Sampling**: Box-Muller transform for standard normal variates `Z ~ N(0,1)`.
- **Correlation**: Shared crypto factor with `ETH_BTC_CORR = 0.78` and idiosyncratic scale `√(1 − 0.78²)`.
- **Outputs**: `p10Series`, `p50Series`, `p90Series`, `backtestSeries` (17-point trailing curve), `backtestReturnPct`, `backtestMaxDrawdownPct`, `var95Eur`, `cvar95Eur`, `probProfitPct`, `portfolioVolAnnualPct`.

### ISO 20022 Export (`pain.001.001.03`)
- XML Namespace: `urn:iso:std:iso:20022:tech:xsd:pain.001.001.03`
- Service Levels: `SEPA` / `URGP`, Charge Bearer: `SLEV`, Payment Method: `TRF`, Currency: `EUR`.
- Every dynamic field is sanitized (`sanitizeReferenceText`) and XML-escaped (`escapeXml`).

### Persistence Schema (`localStorage`)
- Storage Key: `neuralpay_xr_state_v3`
- Backward-compatible migration automatically populates missing fields (`locale`, `treasuryBalances`, `taxReserveEnabled`, `taxReservePct`, `taxReserveEur`, `autoRebalanceEnabled`, `autoRebalancePresetId`, `lastAutoRebalanceAt`).

### Localization (`EN | NL`)
Toggle instantly from the Vault footer (`NL` / `EN` button). Translates card titles, navigation tabs, sub-tabs, payout controls, Monte Carlo controls, automation panels, and export actions while preserving all live state.

---

## User Manual Quick Reference

Read the complete illustrated guide in **[`docs/USER_MANUAL.md`](./docs/USER_MANUAL.md)**.

| Task | Where to Go |
| --- | --- |
| Convert EUR ↔ USD / GBP | Left Card → **Vault** → *Multi-Currency Treasury* |
| Set daily cap or 4-digit PIN lock | Left Card → **Vault** → *Daily Transfer Cap / Vault PIN* |
| View live chart & price alert line | Left Card → **Signals** → *Live Signals* |
| Run Monte Carlo + backtest overlay | Left Card → **Signals** → *Monte Carlo* |
| Swap tokens or rebalance portfolio | Left Card → **Swap** |
| Edit auto-sweeps on FX ticks | Left Card → **Sweeps** → *Auto-Sweeps* |
| Schedule payroll, auto-rebalance, tax split | Left Card → **Sweeps** → *Payroll* |
| Link read-only browser wallet / saved IBAN | Left Card → **Dest.** |
| Send single payout in EUR / USD / GBP | Center Card → **Payout Destination** |
| Upload multi-IBAN batch CSV | Center Card → **Batch CSV** |
| Export CSV ledger / ISO 20022 XML | Right Card → **Live Ledger** |
| Print / save PDF QR receipt | Click/Pinch **Floating 3D Receipt** |
| Switch Compact XR Glasses / Deck View | Left Card Footer → **Compact / Deck View** |
| Switch Dark Obsidian / Champagne Light | Left Card Footer → **Champagne / Obsidian** |
| Switch English / Dutch (`EN \| NL`) | Left Card Footer → **NL / EN** |

---

## Repository Structure

```text
.
├── .editorconfig                  # Cross-editor formatting rules
├── .env.example                   # Environment template (no secrets)
├── .gitignore                     # Secret & build artifact exclusions
├── CHANGELOG.md                   # Release history (v2.0.0 → v2.4.0)
├── CONTRIBUTING.md                # XR Blocks & security contribution guide
├── README.md                      # This documentation hub
├── SECURITY.md                    # Security policy, threat model & hardening guide
├── bun.lock                       # Bun lockfile v2
├── index.html                     # Entry HTML document
├── metadata.json                  # App metadata manifest
├── package.json                   # Dependencies & scripts
├── tsconfig.json                  # Strict TypeScript compiler config
├── docs/
│   ├── FRAUDGUARD_RULES.md        # FG-001–FG-012 rulebook & CSV/IBAN specs
│   ├── USER_MANUAL.md             # Full headset & desktop User Manual
│   └── badges/                    # Local zero-404 SSF & status SVG badges (×10)
└── src/
    ├── assets/images/             # Generated high-res visual documentation assets
    ├── batchCsv.ts                # RFC-4180 multi-IBAN CSV parser & validator
    ├── bg.svg                     # Spatial background asset
    ├── i18n.ts                    # EN / NL localization dictionary
    ├── iban.ts                    # ISO 13616 MOD-97 IBAN & BIC validator
    ├── index.css                  # Tailwind global CSS entrypoint
    ├── index.ts                   # NeuralPayScene XR Blocks runtime
    ├── monteCarlo.ts              # Correlated GBM & backtest simulation engine
    ├── neuralVault.ts             # Procedural 3D vault core & beacons
    ├── rates.ts                   # CoinGecko spot FX feed & market signals
    ├── receiptCard3D.ts           # Floating 3D QR receipt card
    ├── ribbonChart3D.ts           # Interactive 3D chart & backtest/MC fan
    ├── security.ts                # SHA-256, 2FA, PIN hash, XML, QR & CSV shields
    ├── sound.ts                   # Procedural Web Audio synthesizer
    ├── state.ts                   # Persisted state, rails, fees & quotes
    ├── theme.ts                   # Obsidian & Champagne palettes
    ├── types.ts                   # Shared TypeScript interfaces
    └── wallets.ts                 # Read-only EIP-1193 wallet & network registry
```

---

## License & Disclaimer

Provided for **spatial computing and fintech UX demonstration**. All balances, 2FA challenges, and settlement records are simulated locally unless integrated with a regulated banking backend. Verify local compliance (PSD2, AML/KYC, GDPR, ISO 20022) before production deployment.
