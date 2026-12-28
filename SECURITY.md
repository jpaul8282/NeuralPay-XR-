# Security Policy — NeuralPay XR

![SSF Security Layer Verified](./docs/badges/ssf-verified.svg)
![SHA-256 + 2FA](./docs/badges/sha256.svg)
![FraudGuard 12 Active Rules](./docs/badges/fraudguard.svg)

## Scope & Runtime Model

NeuralPay XR runs **100% client-side** as a spatial banking and payout terminal powered by **XR Blocks (`v0.25.0`)** and **Three.js (`v0.186.0`)**.

- All financial settlements, 2FA step-up challenges, ISO 20022 XML generation, Monte Carlo simulations, and ledger persistence occur **locally in browser memory and `localStorage`** (`neuralpay_xr_state_v3`).
- External network requests are limited to **read-only public CoinGecko spot FX rate lookups**.
- No private keys, seed phrases, bank credentials, or signing requests are ever collected or transmitted.

---

## Security Architecture (Defense in Depth)

![NeuralPay XR Security & FraudGuard Layers](./src/assets/images/security_fraudguard_layers_1798469595681.jpg)

| Layer | Control | Implementation |
| --- | --- | --- |
| **L1 — Identity & Access** | Salted SHA-256 4-digit Vault PIN lock | `generatePinSalt()` + `hashPinWithSalt()` (`src/security.ts`) |
| **L2 — Outgoing Limits** | Configurable daily EUR transfer cap (€1,000–€50,000) | `computeDailyOutgoingEur()` + `checkDailyCap()` (`src/state.ts`, `src/index.ts`) |
| **L3 — Destination Validation** | ISO 13616 MOD-97 IBAN checksum, 34 country lengths, BIC/SWIFT format, EVM/BTC regex | `validateIban()`, `validateBic()`, `validateCryptoWallet()` (`src/iban.ts`) |
| **L4 — Step-Up Authorization** | Live Mode CSPRNG 6-digit 2FA challenge + SHA-256 payload digest | `generateAuthCode()` + `sha256ShortHex()` (`src/security.ts`) |
| **L5 — Injection Defense** | Strict XML escaping, SEPA Latin reference sanitization, RFC-4180 CSV formula neutralization | `escapeXml()`, `sanitizeReferenceText()`, `escapeCsvCell()` (`src/security.ts`) |
| **L6 — Batch Guardrails** | 256 KB max upload size, 50 row cap, €1–€100,000 per-row bounds, per-row MOD-97 check | `MAX_CSV_BYTES`, `MAX_BATCH_ROWS`, `parseBatchPayoutCsv()` (`src/batchCsv.ts`) |
| **L7 — Wallet Safety** | Read-only EIP-1193 `eth_requestAccounts` / `eth_chainId` only (zero signing calls) | `connectBrowserWallet()` (`src/wallets.ts`) |
| **L8 — Safe Downloads & Rendering** | Escaped standalone HTML QR receipts, `noopener` blob downloads, zero `eval`/`innerHTML`/`window.open` | `buildPrintableReceiptHtml()`, `downloadTextFile()` (`src/security.ts`) |

---

## Cryptographic Primitives

1. **PIN Storage**: 96-bit random salt (`crypto.getRandomValues` on 12 bytes) concatenated as `neuralpay-pin-v1:<salt>:<pin>` and hashed with **Web Crypto `SHA-256`**. Raw PIN digits are never persisted.
2. **2FA Challenge Code**: 6-digit numeric challenge generated with **CSPRNG** (`crypto.getRandomValues` on `Uint32Array(1)`).
3. **Payload Digest**: Every Live IBAN transfer hashes its canonical payload via **Web Crypto `SHA-256`** and stores the truncated `XXXXXX…YYYYYY` verification fingerprint in the ledger and QR receipt.
4. **QR Code Verification Matrix**: Deterministic 25×25 inline SVG matrix encoding `NPX|<refCode>|<netEur>EUR|<maskedDest>|<integrityHash>` with zero external library dependencies.

---

## Reporting a Vulnerability

If you discover a security issue in NeuralPay XR:

1. **Do not** open a public issue containing exploit steps, IBAN test vectors tied to real accounts, or credential dumps.
2. Submit a private report with:
   - Affected module/file path and line number.
   - Reproduction steps (browser version, simulator vs. XR headset).
   - Expected vs. actual security control behavior.
3. Maintainers acknowledge reports within **48 hours** and target remediation within **7 business days** for critical/high findings.

---

## Production Hardening Checklist

Before connecting NeuralPay XR to a real banking/settlement backend:

- Move `SHA-256` challenge verification, daily velocity limits, and ISO 20022 submission to an authenticated server-side API with hardware-backed keys/mTLS.
- Replace local demo 2FA display with out-of-band TOTP / WebAuthn passkeys.
- Upgrade client-side `SHA-256` PIN hashing to server-side `Argon2id` or `scrypt` with rate limiting and lockout backoff.
- Enforce Content-Security-Policy (CSP), strict CORS, and audit-logged immutable ledger storage.
- Pair with live sanctions/AML/KYC screening before releasing funds on SEPA Instant or SWIFT rails.

See also: [FraudGuard Rules (`docs/FRAUDGUARD_RULES.md`)](./docs/FRAUDGUARD_RULES.md).
