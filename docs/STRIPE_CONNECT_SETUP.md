# Stripe Connect v2 Destination Setup (`joeyaleskantelt1@gmail.com`)

NeuralPay XR includes a pre-configured **Stripe Connect (v2)** payout destination for **`joeyaleskantelt1@gmail.com`** backed by a secure Express 5 server (`/server.ts`). All Stripe secret keys and webhook signing secrets stay strictly on the server — never in browser code.

---

## 1. Configure `.env`

Copy `.env.example` to `.env` and fill in your Stripe sandbox values:

```bash
cp .env.example .env
```

```env
STRIPE_SECRET_KEY=rk_test_YOUR_RESTRICTED_KEY
STRIPE_THIN_WEBHOOK_SECRET=whsec_YOUR_THIN_SECRET
STRIPE_BILLING_WEBHOOK_SECRET=whsec_YOUR_BILLING_SECRET
PRICE_ID=price_YOUR_RECURRING_PRICE_ID
ROOT_URL=http://localhost:3000
STRIPE_DEFAULT_EMAIL=joeyaleskantelt1@gmail.com
CONNECT_COUNTRY=us
CURRENCY=usd
PORT=3000
```

> **Tip:** Prefer a **restricted key (`rk_test_...`)** from your Stripe Sandbox rather than a full `sk_test_...` secret key.

---

## 2. Dashboard Setup Checklist

1. Create a **recurring price** in the Stripe Dashboard (*Product catalog*) and copy its `price_...` ID into `PRICE_ID`.
2. Save your **Customer Portal** settings in the Stripe Dashboard (*Settings → Billing → Customer portal*).
3. Make sure **Accounts v2 / Connect** is enabled in your Stripe Sandbox.

---

## 3. Webhook Listeners (Local Development)

Run two listeners in separate terminals. Copy each printed `whsec_...` secret into `.env`.

### Account Thin Events (`STRIPE_THIN_WEBHOOK_SECRET`)
```bash
stripe listen --thin-events 'v2.core.account[requirements].updated,v2.core.account[configuration.merchant].capability_status_updated,v2.core.account[configuration.customer].capability_status_updated' --forward-thin-connect-to localhost:3000/webhooks/accounts
```

### Billing & Store Snapshot Events (`STRIPE_BILLING_WEBHOOK_SECRET`)
```bash
stripe listen --forward-to localhost:3000/webhooks/billing --forward-connect-to localhost:3000/webhooks/billing
```

---

## 4. Start the Build & Server

```bash
# Build the XR Blocks frontend into dist/
bun run build

# Start the Express 5 + Stripe Connect v2 server (loads .env)
node --env-file=.env server.ts
```

Open `http://localhost:3000` and open **Vault → Dest. → Stripe Connect Destination** (or select **`Stripe Connect (v2)`** in the center Payout Destination rail dropdown).

---

## 5. Available Server Routes

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/stripe/status` | Safe capability status check (no secrets exposed) |
| `POST` | `/api/stripe/accounts` | Create connected account (`v2.core.accounts.create`) defaulting to `joeyaleskantelt1@gmail.com` |
| `GET` | `/api/stripe/accounts/:accountId` | Retrieve live `card_payments` and `requirements` status |
| `POST` | `/api/stripe/accounts/:accountId/onboard` | Generate fresh single-use v2 Account Onboarding Link |
| `GET` | `/api/stripe/accounts/:accountId/products` | List active connected-account products |
| `POST` | `/api/stripe/accounts/:accountId/products` | Create a connected-account product (`Stripe-Account` header) |
| `POST` | `/api/stripe/accounts/:accountId/checkout` | Direct charge hosted Checkout with server-side price lookup & capped application fee |
| `POST` | `/api/stripe/accounts/:accountId/subscribe` | Platform subscription Checkout using `customer_account` |
| `POST` | `/api/stripe/accounts/:accountId/portal` | Stripe Billing Portal session using `customer_account` |
| `POST` | `/webhooks/accounts` | Raw-body signature-verified thin event handler |
| `POST` | `/webhooks/billing` | Raw-body signature-verified snapshot event handler |

---

## 6. Production Hardening Notes

- Add user authentication and verify account ownership before serving any `/api/stripe/accounts/:accountId/*` mutation.
- Create separate snapshot webhook endpoints and signing secrets for platform vs. connected account events.
- Persist `{ userId, stripeAccountId, subscriptionStatus }` in a secure database (e.g., Firestore or PostgreSQL) rather than browser `localStorage`.
- Fulfil orders exclusively from verified `checkout.session.completed` / `checkout.session.async_payment_succeeded` webhooks.
