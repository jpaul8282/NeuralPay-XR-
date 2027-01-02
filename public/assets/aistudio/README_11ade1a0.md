# Stripe Connect sample

1. `npm install`, then `cp .env.example .env`.
2. In a Stripe sandbox, create a restricted key and a recurring price (Product catalog). Put both in `.env`.
3. Save your billing portal settings in the Dashboard (Settings, Billing, Customer portal).
4. Run two listeners, each in its own terminal. Each prints a `whsec_` secret.

Account events (put the secret in STRIPE_THIN_WEBHOOK_SECRET):

    stripe listen --thin-events 'v2.core.account[requirements].updated,v2.core.account[configuration.merchant].capability_status_updated,v2.core.account[configuration.customer].capability_status_updated' --forward-thin-connect-to localhost:4242/webhooks/accounts

Billing events and store orders (STRIPE_BILLING_WEBHOOK_SECRET):

    stripe listen --forward-to localhost:4242/webhooks/billing --forward-connect-to localhost:4242/webhooks/billing

Check `stripe listen --help` if your CLI version names the thin flags differently.

5. `npm start`, open http://localhost:4242.

In production, create a thin destination for connected accounts, plus snapshot destinations for your own account and for connected accounts. The two snapshot destinations have different secrets, but the sample checks only one, so add a second route and secret before going live.
