# FraudGuard Rules & Guardrails Specification

![FraudGuard 12 Active Rules](./docs/badges/fraudguard.svg)
![ISO 13616 MOD-97](./docs/badges/iso-13616.svg)
![ISO 20022 XML](./docs/badges/iso-20022.svg)

FraudGuard is NeuralPay XR's client-side validation, anti-tamper, and transaction-safety rule engine spanning `src/iban.ts`, `src/security.ts`, `src/batchCsv.ts`, `src/wallets.ts`, and `src/index.ts`. Every single outbound transfer, sweep, scheduled payroll run, CSV batch row, and treasury conversion passes through these guardrails.

---

## Active FraudGuard Rules (FG-001 → FG-012)

| Rule ID | Name | Severity | Module | Trigger / Enforcement Logic |
| --- | --- | --- | --- | --- |
| **FG-001** | **ISO 13616 IBAN Structure** | `BLOCK` | `src/iban.ts` | Strips whitespace, uppercases, requires `^[A-Z]{2}[0-9]{2}[A-Z0-9]+$`. |
| **FG-002** | **Country Registry & Length** | `BLOCK` | `src/iban.ts` | Checks 34 registered SEPA/IBAN countries (`AD`–`SK`) and exact character length (e.g., `DE=22`, `NL=18`, `GB=22`, `FR=27`). |
| **FG-003** | **MOD-97 Checksum Verification** | `BLOCK` | `src/iban.ts` | Rearranges first 4 chars to end, converts `A–Z → 10–35`, asserts `mod97(numeric) === 1`. |
| **FG-004** | **BIC / SWIFT Format Check** | `BLOCK` | `src/iban.ts` | Validates SWIFT BIC structure (`8` or `11` chars) and auto-resolves bank metadata (`sepaInstantReady`, institution name). |
| **FG-005** | **Crypto Address Validation** | `BLOCK` | `src/iban.ts` | Verifies EVM (`0x` hex) and Bitcoin SegWit (`bc1...`) addresses and auto-selects matching network rail. |
| **FG-006** | **Live Mode 2FA + SHA-256 Digest** | `STEP-UP` | `src/security.ts`, `src/index.ts` | In **IBAN Live Mode**, generates a CSPRNG 6-digit challenge code and Web Crypto `SHA-256` payload fingerprint; payout stays paused until exact code match. |
| **FG-007** | **Salted 4-Digit Vault PIN Lock** | `LOCK` | `src/security.ts`, `src/index.ts` | When enabled, locks Live IBAN payouts, auto-sweeps, payroll runs, CSV batches, treasury conversions, and tax splits behind salted SHA-256 PIN verification. |
| **FG-008** | **Daily Outgoing EUR Cap** | `BLOCK` | `src/state.ts`, `src/index.ts` | Enforces rolling daily outgoing cap (`€1,000–€50,000`, default `€15,000`). Blocks manual payouts, sweeps, and scheduled runs exceeding remaining daily allowance. |
| **FG-009** | **CSV Batch Upload Guardrails** | `BLOCK` | `src/batchCsv.ts` | Rejects files > **256 KB** (`MAX_CSV_BYTES`), truncates after **50 rows** (`MAX_BATCH_ROWS`), bounds each row to **€1–€100,000**, validates recipient + MOD-97 IBAN + BIC per row. |
| **FG-010** | **Formula & XML Injection Shield** | `SANITIZE` | `src/security.ts` | Prefixes leading `= + - @ \t \r` with `'` in exported CSV (`escapeCsvCell`); XML-escapes `& < > " '` (`escapeXml`); enforces SEPA Latin charset (`sanitizeReferenceText`, max 35/140 chars). |
| **FG-011** | **Auto-Sweep Cooldown & Balance Floor** | `THROTTLE` | `src/index.ts` | Enforces **30-second cooldown** (`AUTO_SWEEP_COOLDOWN_MS`) per rule on FX ticks, ignores sweeps < **€25**, and verifies source asset balance covers debit before executing. |
| **FG-012** | **Read-Only Wallet & Secret Hygiene** | `POLICY` | `src/wallets.ts`, `.gitignore` | EIP-1193 connection only calls `eth_requestAccounts` and `eth_chainId`. Never requests private keys, seed phrases, or `eth_sign`. `.gitignore` blocks `.env*` while keeping `.env.example`. |

---

## Data Masking Rules

| Destination Type | Raw Example | Masked Display | Rule |
| --- | --- | --- | --- |
| **IBAN** | `DE89 3704 0044 0532 0130 00` | `DE89 •••• 3000` | First 4 + ` •••• ` + last 4 (`maskDestination`) |
| **Crypto Wallet** | `0x71C7656EC7ab88b098defB751B7401B5f6d8976F` | `0x71C7…976F` | First 6 + `…` + last 4 (`maskDestination`) |
| **Tax Reserve** | Internal Vault Pocket | `EUR Reserve Pocket` | Conserved balance transfer; never creates synthetic funds |

---

## Supported IBAN Country Lengths (34 Countries)

| Code | Country | Len | Code | Country | Len | Code | Country | Len |
| --- | --- | :---: | --- | --- | :---: | --- | --- | :---: |
| `AD` | Andorra | 24 | `FR` | France | 27 | `MC` | Monaco | 27 |
| `AT` | Austria | 20 | `GB` | United Kingdom | 22 | `MT` | Malta | 31 |
| `BE` | Belgium | 16 | `GR` | Greece | 27 | `NL` | Netherlands | 18 |
| `BG` | Bulgaria | 22 | `HR` | Croatia | 21 | `NO` | Norway | 15 |
| `CH` | Switzerland | 21 | `HU` | Hungary | 28 | `PL` | Poland | 28 |
| `CY` | Cyprus | 28 | `IE` | Ireland | 22 | `PT` | Portugal | 25 |
| `CZ` | Czechia | 24 | `IS` | Iceland | 26 | `RO` | Romania | 24 |
| `DE` | Germany | 22 | `IT` | Italy | 27 | `SE` | Sweden | 24 |
| `DK` | Denmark | 18 | `LI` | Liechtenstein | 21 | `SI` | Slovenia | 19 |
| `EE` | Estonia | 20 | `LT` | Lithuania | 20 | `SK` | Slovakia | 24 |
| `ES` | Spain | 24 | `LU` | Luxembourg | 20 | | | |
| `FI` | Finland | 18 | `LV` | Latvia | 21 | | | |

---

## Batch CSV Schema & Validation Contract

Header columns (auto-detected if row 1 includes `iban`, `recipient`, or `amount`):

```csv
Recipient,IBAN,AmountEUR,BIC,Reference
Elena Novak,DE89 3704 0044 0532 0130 00,450.00,COBADEFFXXX,PAYROLL-MAR-01
Nordic Vault B.V.,NL91 ABNA 0417 1643 00,620.50,ABNANL2AXXX,INV-2026-088
Atelier Lumiere SAS,FR76 3000 6000 0112 3456 7890 189,380.00,AGRIFRPPXXX,RETAINER-Q1
```

- **Max file size**: `256 KB` (`MAX_CSV_BYTES`)
- **Max rows processed**: `50` (`MAX_BATCH_ROWS`) — additional rows set `truncated: true`
- **Recipient length**: Truncated safely at `40` characters
- **Reference length**: Sanitized to SEPA Latin subset, max `35` characters
- **Amount bounds**: Finite number `1 ≤ AmountEUR ≤ 100000`
- **BIC handling**: Auto-populated from IBAN lookup when omitted; rejected if supplied and invalid

---

## Safe Browser Download & UI Policy

- `downloadTextFile()` sanitizes filenames with `/[^a-zA-Z0-9._-]/g` → `_`, sets `a.rel = 'noopener'`, and revokes object URLs after 1000 ms.
- No `window.alert()`, `window.open()`, `eval()`, `Function()`, or raw unsanitized `innerHTML`.
- All exported XML (`pain.001.001.03`), CSV ledgers, and standalone printable QR HTML receipts pass every dynamic string through `escapeXml()` or `escapeCsvCell()`.
