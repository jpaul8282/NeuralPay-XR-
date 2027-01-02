# Stripe Checkout Integration TODO

This file is the single source of truth for completing and going live with the embedded Stripe Checkout Form (`ui_mode: "form"`) integration in NeuralPay XR.

## Values to Replace

The following values are placeholders (or environment-configured values still set to placeholders) and must be updated before going live.

**Files containing placeholders:**
- [.env.example](.env.example)
- [server.ts](server.ts) (reads `PRICE_ID` and `ROOT_URL` from `.env`)

| Field | Current Value | What to Set |
|-------|--------------|-------------|
| `VITE_STRIPE_PUBLISHABLE_KEY` | `pk_test_REPLACE_ME` | Your Stripe publishable key (`pk_test_...` for sandbox or `pk_live_...` for production) in `.env` so the Dahlia embedded Checkout Form can initialize. |
| `STRIPE_SECRET_KEY` | `rk_test_REPLACE_ME` | Your server-side Stripe restricted key (`rk_test_...` / `rk_live_...`) or secret key in `.env`. Never prefix with `VITE_`. |
| `PRICE_ID` (used as `line_items[0].price` on `/subscribe`) | `price_REPLACE_ME` | Your actual recurring Stripe Price ID (`price_...`) from the [Stripe Dashboard](https://dashboard.stripe.com/prices) or API. |
| `ROOT_URL` (used to build `return_url`) | `http://localhost:3000` | Your production HTTPS origin (for example `https://your-domain.com`). The `{CHECKOUT_SESSION_ID}` template in `return_url` is preserved automatically. |
| `STRIPE_THIN_WEBHOOK_SECRET` | `whsec_REPLACE_ME` | Signing secret for `POST /webhooks/accounts` (thin events) from the Stripe Dashboard. |
| `STRIPE_BILLING_WEBHOOK_SECRET` | `whsec_REPLACE_ME` | Signing secret for `POST /webhooks/billing` (snapshot events) from the Stripe Dashboard. |

## Configured Parameters

These parameters were configured in Checkout Studio and are already set correctly in both existing Checkout Session endpoints.

**Files containing these parameters:**
- [server.ts](server.ts)

| Parameter | Value | Notes |
|-----------|-------|-------|
| `ui_mode` | `"form"` | Embedded Checkout Form (uses Stripe SDK `stripe@23.4.0`, default API version `2026-12-16.endive`, newer than `2026-03-25.dahlia`). |
| `billing_address_collection` | `"auto"` | Set on both `/checkout` and `/subscribe`. |
| `phone_number_collection` | `{ enabled: false }` | Set on both `/checkout` and `/subscribe`. |
| `automatic_tax` | `{ enabled: false }` | Set on both `/checkout` and `/subscribe`. |
| `payment_method_collection` | `"always"` | Set on `/subscribe` (`mode: "subscription"`) only; omitted on `/checkout` (`mode: "payment"`) per Stripe API rules. |
| `submit_type` | `"auto"` | Set on both `/checkout` and `/subscribe`. |
| `saved_payment_method_options` | `{ payment_method_save: "enabled" }` | Set on both `/checkout` and `/subscribe`. |
| `integration_identifier` | `"custom_embedded_web_0001"` | Replaced previous hosted identifiers (`connect_store_qhzmvtka` and `connect_subs_bwrkdnpe`). |
| `mode` | `"payment"` (`/checkout`), `"subscription"` (`/subscribe`) | Preserved from existing routes. |
| `line_items` | Dynamic server lookup (`/checkout`) and `PRICE_ID` (`/subscribe`) | Preserved from existing routes. |
| `return_url` | `${origin}/?stripe_checkout=success&session_id={CHECKOUT_SESSION_ID}` and `${origin}/?stripe_account=...&sub=success&session_id={CHECKOUT_SESSION_ID}` | Reused from previous `success_url` values; `success_url` and `cancel_url` were removed. |
| `payment_intent_data` | `{ application_fee_amount: ... }` | Preserved on `/checkout` for Connect direct-charge platform fees. |
| `customer_account` | `accountId` | Preserved on `/subscribe` for Connect v2 billing. |

## Setup and Next Steps

### 1. Environment Variables
1. Copy [.env.example](.env.example) to `.env`.
2. Fill in `VITE_STRIPE_PUBLISHABLE_KEY` (client-safe, `VITE_` prefix required for Vite) and server-side secrets (`STRIPE_SECRET_KEY`, `PRICE_ID`, `STRIPE_THIN_WEBHOOK_SECRET`, `STRIPE_BILLING_WEBHOOK_SECRET`).
3. Ensure `ROOT_URL` matches the origin where your app is served so `return_url` resolves correctly.

### 2. Files Modified
- [server.ts](server.ts) — Updated both `stripeClient.checkout.sessions.create(...)` calls to `ui_mode: "form"` and changed JSON responses to `{ ok: true, client_secret: session.client_secret, sessionId: session.id }`.
- [index.html](index.html) — Loaded `https://js.stripe.com/dahlia/stripe.js` directly from Stripe's CDN and added the `#checkout-form` modal container.
- [src/index.css](src/index.css) — Added modal overlay styling for `#checkout-form-overlay`.
- [src/stripeService.ts](src/stripeService.ts) — Updated Checkout/Subscribe helpers to return `client_secret` and added `mountEmbeddedCheckoutForm(...)` using `stripe.initCheckoutFormSdk(...)`.
- [src/index.ts](src/index.ts) — Wired storefront product checkout and platform subscription actions to open the embedded Checkout Form modal.
- [.env.example](.env.example) — Added `VITE_STRIPE_PUBLISHABLE_KEY=pk_test_REPLACE_ME`.

### 3. How the Integration Works
1. User clicks checkout on a connected account product (or clicks Subscribe for the platform plan).
2. Client calls `POST /api/stripe/accounts/:accountId/checkout` (or `/subscribe`).
3. Express creates a Checkout Session with `ui_mode: "form"` and returns `{ ok: true, client_secret, sessionId }`.
4. Client initializes `Stripe(VITE_STRIPE_PUBLISHABLE_KEY)` (passing `{ stripeAccount }` for connected-account direct charges), calls `stripe.initCheckoutFormSdk({ clientSecret, appearance })`, mounts the expanded form into `#checkout-form`, and confirms payments via `loadActionsResult.actions.confirm({ formConfirmEvent })`.
5. After confirmation, Stripe redirects to `return_url` with `session_id={CHECKOUT_SESSION_ID}`.
6. Webhooks at `POST /webhooks/billing` handle `checkout.session.completed` and subscription lifecycle events for fulfillment.

### 4. Testing
Run in Stripe Sandbox mode with test keys (`pk_test_...` / `rk_test_...`) and standard [Stripe test cards](https://docs.stripe.com/testing):
- Success (Visa): `4242 4242 4242 4242` (any future expiry, any 3-digit CVC)
- 3DS Authentication required: `4000 0027 6000 3184`
- Declined card: `4000 0000 0000 0002`

### 5. Next Steps
- **Return page handling**: Inspect `?session_id=...` on page load (`stripe_checkout=success` / `sub=success`) and verify session status server-side before showing confirmation or fulfilling orders.
- **Fulfillment & order tracking**: Expand `POST /webhooks/billing` to persist paid orders and subscription status in your database.
- **Auth & access control**: Verify the authenticated user owns `:accountId` on all `/api/stripe/accounts/:accountId/*` endpoints before going live.
- **Live migration**: Replace test keys and test `PRICE_ID` with live values, and verify your live webhook endpoints in the Stripe Dashboard.

### Resources
- Stripe Support: https://support.stripe.com
- Stripe MCP & Docs: https://docs.stripe.com/mcp
