# NeuralPay XR — User Manual

![Spatial Deck Overview](./src/assets/images/spatial_deck_overview_1798469596321.jpg)

Welcome to **NeuralPay XR**, a spatial crypto & IBAN payout hub built for **Android XR headsets** (Galaxy XR, XREAL AURA) and **desktop WebXR simulation**.

---

## 1. Getting Started & Controls

### Headset Controls (Android XR)
- **Point & Pinch** — Click buttons, toggle switches, adjust sliders, or select destinations.
- **Grab Card Edge & Drag** — Reposition any floating spatial card (`Vault`, `Payout Destination`, `Live Ledger`, `Receipt Actions`) freely in 3D space.
- **Pinch 3D Vault Core** — Cycles through outbound payout rails and updates rail beacon colors.
- **Pinch 3D Ribbon Chart** — Switches asset (`BTC → ETH → USDC`) in Live Signals mode, or cycles horizon (`30D → 90D → 365D`) in Monte Carlo mode.
- **Pinch Floating 3D Receipt** — Downloads the standalone printable HTML receipt with embedded QR code.

### Desktop Simulator Controls
- **Left Click** — Mirrors pinch-select on all UI controls and 3D objects.
- **Hover Cursor over 3D Chart** — Scrubs interactive price tooltips (or backtest / P10–P90 values in Monte Carlo mode).
- **Drag Camera / Simulator Panel** — Use the built-in XR Blocks simulator controls to inspect the 3D scene from any angle.
- **Reset Button (Vault Footer)** — Restores all cards, chart, and receipt to their ergonomic default positions.

---

## 2. Layout Modes, Themes & Languages

All global display toggles live in the **footer of the left Vault card**:

| Control | Function |
| --- | --- |
| **Audio Toggle** | Enables or mutes procedural Web Audio confirmation ticks, mode chimes, and settlement bursts. |
| **Compact / Deck View** | Switches between the full **3-card curved Deck View** and **Compact single-card mode** designed for narrow XR glasses (adds a top `Vault | Payout | Ledger` nav bar). |
| **NL / EN Button** | Instantly switches the interface language between **English (`EN`)** and **Dutch (`NL`)** without losing your current balances, filters, or draft auth state. |
| **Champagne / Obsidian** | Switches lighting, 3D materials, and spatial glass cards between **Dark Obsidian** and **Champagne Light** themes. |
| **Reset** | Re-centers the workspace at comfortable eye height and viewing distance. |

---

## 3. Left Card — NeuralPay Vault (5 Tabs)

### Tab 1: Vault (`Kluis`)
- **Total Liquidity (EUR Eq.)**: Real-time sum of `EUR`, `USDC`, `BTC`, `ETH`, plus `USD` and `GBP` treasury balances converted at current spot FX rates.
- **Multi-Currency Treasury**:
  - View live `USD` and `GBP` sub-balances and the live FX pair (`1€ = $X.XX · £X.XX`).
  - Tap **`+€500→USD`** or **`+€500→GBP`** to convert €500 from EUR liquidity into foreign treasury.
  - Tap **`USD→€`** or **`GBP→€`** to convert up to 500 units back into EUR.
- **Daily Transfer Cap**: Drag the slider (`€1,000–€50,000`) to set your rolling daily outbound limit. Progress bar tracks today's usage.
- **Optional 4-Digit Vault PIN**:
  1. Tap **`Set PIN`**, enter 4 digits, and tap **`Save`**.
  2. Tap **`Lock`** anytime to freeze Live IBAN payouts, sweeps, payroll, CSV batches, and treasury conversions.
  3. Unlock directly on the center Payout card with your PIN.
  4. Tap **`Clear`** (when unlocked) to remove PIN protection.

### Tab 2: Signals (`Signalen`)
- **Live Signals Sub-Tab**:
  - Pick an asset (`BTC`, `ETH`, `USDC`) and timeframe (`24H`, `7D`, `30D`).
  - Review spot price, delta %, RSI, trend rating, and signal recommendation.
  - Configure the **Price Alert Line** toggle and target threshold slider — the line renders directly on the 3D ribbon chart.
- **Monte Carlo Sub-Tab**:
  - Choose horizon (`30D`, `90D`, `1Y`), path count (`250`, `500`, `1K paths`), and **Volatility Stress** (`0.5×–2.0×`).
  - Toggle **Backtest Overlay** on/off to compare the left 35% trailing cyan historical backtest curve against the right 65% P10–P90 forecast cone.
  - Review **Median (P50)**, **P10–P90 range**, **95% VaR / CVaR**, **Prob. of Profit**, **Backtest Return %**, and **Max Drawdown %**.
  - Tap **`Run Monte Carlo`** to re-sample new correlated GBM paths.

![Monte Carlo Backtest Split Visualization](./src/assets/images/montecarlo_backtest_chart_1798469595618.jpg)

### Tab 3: Swap (`Wissel`)
- Select **From** and **To** assets (`EUR`, `USDC`, `BTC`, `ETH`).
- Set the EUR-equivalent swap amount with the slider or percentage chips.
- Review live swap quote and transparent `0.08%` swap fee, then confirm.
- Use **Rebalance Presets** (`Balanced`, `Stable Yield`, `Growth`) to preview and execute one-tap portfolio rebalancing (`0.06%` turnover fee).

### Tab 4: Sweeps (`Sweeps`)
- **Auto-Sweeps Sub-Tab**:
  - Toggle individual rules or the master switch.
  - Edit threshold EUR, sweep %, destination IBAN, and **Auto-Trigger on FX Ticks**.
  - Sweeps enforce a 30-second cooldown, €25 minimum excess, and daily transfer cap.
  - When **Tax Reserve Split** is enabled, sweeps automatically allocate the configured tax percentage from available EUR balance into your Tax Reserve pocket.
- **Payroll Sub-Tab (`Loonlijst`)**:
  - Tap **`+ Add Schedule`** to create weekly, biweekly, or monthly recurring IBAN payouts.
  - Tap **`Run Due Now`** to execute all eligible schedules immediately.
  - **Auto-Rebalance**: Toggle scheduled portfolio rebalancing, cycle preset (`Balanced` / `Stable Yield` / `Growth`), or tap **`Rebalance Now`**.
  - **Tax Reserve Split**: Toggle auto-split, slide **`5%–40%`** (default `21%`), tap **`Split €1,000`** to manually reserve into the tax pocket, or **`Release`** to return reserved EUR back to vault liquidity.

### Tab 5: Dest. (`Doel.`)
- **Connect Browser Wallet**: Links an EIP-1193 wallet (`MetaMask`, `Coinbase Wallet`, etc.) in **read-only mode** (no signing, no seed phrases).
- **`+ Demo L2`**: Adds a watch-only demo EVM address for instant testing.
- **`+ Save Input`**: Saves the current IBAN or wallet entered on the center card.
- **Saved IBANs**: Includes pre-seeded SEPA (`DE89`, `NL91`, `FR76`), UK GBP (`GB29`), and USD (`DE44`) destinations — tap any row to pre-fill the payout form.

---

## 4. Center Card — Payout Destination (`Uitbetalingsdoel`)

### Single Payout Mode
1. **Mode Toggle (`Live`)**: Choose **Sandbox** (instant simulated payout) or **Live IBAN** (enforces BIC check, SHA-256 payload digest, and 6-digit 2FA challenge).
2. **Select Rail**: `SEPA Instant`, `SWIFT Low-Fee`, `USDC → IBAN`, `BTC → IBAN`, `ETH → IBAN`, or `Instant Crypto Payout`.
3. **Select Tier / Network**: Choose fee tier (`ECONOMY`, `INSTANT`, `PRIORITY`) for IBAN rails, or blockchain (`Base L2`, `Arbitrum`, `Optimism`, `Polygon`, `Ethereum`, `Bitcoin SegWit`) for crypto wallets.
4. **Destination & Reference**: Enter IBAN or `0x`/`bc1` address. MOD-97 validation and BIC lookup run automatically.
5. **Amount & Payout Currency**: Use the slider or quick chips (`€250`, `€1,000`, `€2,500`, `€5,000`), and choose recipient payout currency (`EUR | USD | GBP`) directly inside the quote card.
6. **Authorize & Send**:
   - In **Sandbox Mode**, settlement completes immediately with a burst animation and floating 3D QR receipt.
   - In **Live IBAN Mode**, enter the displayed **6-digit Local 2FA Challenge Code**, inspect the **SHA-256 digest**, and tap **`Confirm`**.

### Batch CSV Payout Mode
1. Tap **`Batch CSV`** in the center card header.
2. Upload a `.csv` file (`Recipient,IBAN,AmountEUR,BIC,Reference`), tap **`Demo Batch`** to load a 3-row verified sample, or tap **`Template`** to download a starter CSV.
3. Inspect the per-row MOD-97 validation preview (max 50 rows, 256 KB, €1–€100,000 each).
4. Tap **`Execute Batch Payout`** to settle all valid rows and record them in the ledger.

---

## 5. Right Card — Live Ledger (`Live Grootboek`) & 3D Receipt

- **Spot FX Feed**: Displays live `CoinGecko Live` or reference fallback rates for `BTC`, `ETH`, and `USDC`. Tap **`Refresh FX & Signals`** to pull fresh data.
- **Filter Dropdown**: Filter by `All`, `IBAN Transfers`, `Crypto Wallets`, `Live Authorized`, `Auto-Sweeps`, `Payroll & Batch`, or `Swaps & Rebalances`.
- **Exports**:
  - **`Export CSV`**: Formula-injection-safe RFC-4180 export of filtered ledger rows.
  - **`Export XML`**: Standards-compliant **ISO 20022 `pain.001.001.03`** SEPA Credit Transfer XML file.
- **Floating 3D QR Receipt**: Displays net value, masked destination, reference code, SHA-256 digest, and scannable verification matrix. Pinch/click to download a print/PDF-ready HTML receipt.

---

## 6. Troubleshooting

| Issue | Resolution |
| --- | --- |
| *"Error requesting session"* in desktop browser | Expected on devices without native AR headsets — NeuralPay XR automatically falls back to the built-in desktop simulator. |
| *Live IBAN button blocked* | Check that the IBAN passes MOD-97 checksum, daily transfer cap has room, and Vault PIN is unlocked. |
| *FX rates say Reference Feed* | Browser is offline or CoinGecko rate-limited the request. Cached fallback rates keep all calculations working; tap **`Refresh FX & Signals`** later. |
| *CSV batch rows rejected* | Ensure columns follow `Recipient,IBAN,AmountEUR,BIC,Reference`, amounts are €1–€100,000, file is under 256 KB, and IBAN check digits match ISO 13616. |
| *Want to reset demo state* | Open browser DevTools → Application → Local Storage → delete `neuralpay_xr_state_v3` and reload. |
