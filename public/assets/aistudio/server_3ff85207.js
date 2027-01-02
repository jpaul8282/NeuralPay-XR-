// Stripe Connect sample: onboarding, products, storefront, direct charges, subscriptions.
// DEMO ONLY: there is no login. Before going live, authenticate users and check
// that the signed-in user owns the :accountId in every /dashboard route.
import express from 'express';
import Stripe from 'stripe';

// Fail with a helpful message when a placeholder was not filled in.
function env(name) {
  const value = process.env[name];
  if (!value || value.includes('REPLACE_ME')) {
    throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

// One Stripe Client for every request. The SDK sets the API version itself.
const stripeClient = new Stripe(env('STRIPE_SECRET_KEY'));
const ROOT = process.env.ROOT_URL || 'http://localhost:4242';
const COUNTRY = process.env.CONNECT_COUNTRY || 'us';
const CURRENCY = process.env.CURRENCY || 'usd';
const app = express();
const form = express.urlencoded({ extended: false });
const raw = express.raw({ type: 'application/json' }); // signatures need the raw body

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title, body) => `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui;max-width:36rem;margin:2rem auto;padding:0 1rem}
input,button{font:inherit;padding:.5rem;margin:.25rem 0}input{display:block;width:100%;box-sizing:border-box}
li{margin:1rem 0}</style><h1>${esc(title)}</h1>${body}`;
const button = (action, label) => `<form method="post" action="${action}"><button>${label}</button></form>`;

// Only accept well-formed account IDs from the URL.
app.param('accountId', (req, res, next, id) =>
  /^acct_\w+$/.test(id) ? next() : res.status(400).send('Invalid account ID'));

/* 1. Create a connected account (Accounts v2, never a top-level `type`) */
app.get('/', (req, res) => res.send(page('Start selling', `<form method="post" action="/accounts">
<label>Business name<input name="name" required></label>
<label>Email<input name="email" type="email" required></label><button>Create account</button></form>`)));

app.post('/accounts', form, async (req, res) => {
  const account = await stripeClient.v2.core.accounts.create({
    display_name: req.body.name,
    contact_email: req.body.email,
    identity: { country: COUNTRY },
    dashboard: 'full',
    defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
    configuration: {
      customer: {}, // lets the same acct_ ID pay your subscription
      merchant: { capabilities: { card_payments: { requested: true } } },
    },
  });
  // TODO(DB): save { userId, stripeAccountId: account.id }
  res.redirect(303, `/dashboard/${account.id}`);
});

/* 2. Dashboard. Status is always read live from the API, never stored. */
app.get('/dashboard/:accountId', async (req, res) => {
  const id = req.params.accountId;
  const account = await stripeClient.v2.core.accounts.retrieve(id, {
    include: ['configuration.merchant', 'requirements'],
  });
  const ready = account.configuration?.merchant?.capabilities?.card_payments?.status === 'active';
  const due = account.requirements?.summary?.minimum_deadline?.status;
  const complete = due !== 'currently_due' && due !== 'past_due';
  res.send(page(account.display_name || id, `
<p>Card payments: <b>${ready ? 'active' : 'not active yet'}</b><br>
Requirements: <b>${complete ? 'nothing due now' : esc(due)}</b></p>
${button(`/dashboard/${id}/onboard`, 'Onboard to collect payments')}
<h2>Add a product</h2><form method="post" action="/dashboard/${id}/products">
<label>Name<input name="name" required></label><label>Description<input name="description"></label>
<label>Price (${esc(CURRENCY.toUpperCase())})<input name="price" type="number" min="2" step="0.01" required></label>
<button>Create product</button></form>
<p><a href="/store/${id}">Open your storefront</a></p>
<h2>Platform subscription</h2>
${button(`/dashboard/${id}/subscribe`, 'Subscribe')}
${button(`/dashboard/${id}/portal`, 'Manage subscription')}`));
});

// Account Links are single-use, so create a fresh one on every click.
async function onboardingUrl(accountId) {
  const link = await stripeClient.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        configurations: ['merchant', 'customer'],
        refresh_url: `${ROOT}/dashboard/${accountId}/onboard`, // expired link
        return_url: `${ROOT}/dashboard/${accountId}`,
      },
    },
  });
  return link.url;
}
app.route('/dashboard/:accountId/onboard')
  .get(async (req, res) => res.redirect(303, await onboardingUrl(req.params.accountId)))
  .post(async (req, res) => res.redirect(303, await onboardingUrl(req.params.accountId)));

/* 3. Products live on the connected account (Stripe-Account header). */
app.post('/dashboard/:accountId/products', form, async (req, res) => {
  const { name, description, price } = req.body;
  await stripeClient.products.create({
    name,
    description: description || undefined,
    default_price_data: { unit_amount: Math.round(Number(price) * 100), currency: CURRENCY },
  }, { stripeAccount: req.params.accountId });
  res.redirect(303, `/store/${req.params.accountId}`);
});

/* 4. Storefront. Use your own slug instead of the account ID in production. */
app.get('/store/:accountId', async (req, res) => {
  const id = req.params.accountId;
  const products = await stripeClient.products.list(
    { limit: 20, active: true, expand: ['data.default_price'] },
    { stripeAccount: id });
  const items = products.data.filter((p) => p.default_price?.unit_amount).map((p) => `<li>
<b>${esc(p.name)}</b><br>${esc(p.description)}<br>
${(p.default_price.unit_amount / 100).toFixed(2)} ${esc(p.default_price.currency.toUpperCase())}
<form method="post" action="/store/${id}/buy/${p.id}"><button>Buy</button></form></li>`).join('');
  res.send(page('Store', items ? `<ul>${items}</ul>` : '<p>No products yet.</p>'));
});

/* 5. Direct charge with an application fee, on hosted Checkout. */
app.post('/store/:accountId/buy/:productId', async (req, res) => {
  const options = { stripeAccount: req.params.accountId };
  // Read the price server-side so a buyer cannot change it.
  const product = await stripeClient.products.retrieve(
    req.params.productId, { expand: ['default_price'] }, options);
  const price = product.default_price;
  if (!product.active || !price?.unit_amount) return res.status(400).send('Not for sale');
  const session = await stripeClient.checkout.sessions.create({
    line_items: [{ price: price.id, quantity: 1 }],
    // Sample fee of 123 minor units. Must stay below the total.
    payment_intent_data: { application_fee_amount: Math.min(123, price.unit_amount - 1) },
    mode: 'payment',
    success_url: `${ROOT}/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${ROOT}/store/${req.params.accountId}`,
    integration_identifier: 'connect_store_qhzmvtka',
  }, options);
  res.redirect(303, session.url);
});
// Never fulfil orders here. Use checkout webhooks (see README).
app.get('/success', (req, res) => res.send(page('Thank you', '<p>Your order was submitted.</p>')));

/* 6. The platform charges the connected account a subscription. */
app.post('/dashboard/:accountId/subscribe', async (req, res) => {
  const id = req.params.accountId;
  const session = await stripeClient.checkout.sessions.create({
    customer_account: id, // v2: one acct_ ID is both account and customer
    mode: 'subscription',
    line_items: [{ price: env('PRICE_ID'), quantity: 1 }],
    success_url: `${ROOT}/dashboard/${id}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${ROOT}/dashboard/${id}`,
    integration_identifier: 'connect_subs_bwrkdnpe',
  });
  res.redirect(303, session.url);
});
app.post('/dashboard/:accountId/portal', async (req, res) => {
  const session = await stripeClient.billingPortal.sessions.create({
    customer_account: req.params.accountId,
    return_url: `${ROOT}/dashboard/${req.params.accountId}`,
  });
  res.redirect(303, session.url);
});

/* 7. Thin events for v2 accounts: verify, then fetch current state. */
app.post('/webhooks/accounts', raw, async (req, res) => {
  let notice;
  try {
    notice = stripeClient.parseEventNotification(
      req.body, req.headers['stripe-signature'], env('STRIPE_THIN_WEBHOOK_SECRET'));
  } catch (err) { return res.status(400).send(err.message); }
  const event = await stripeClient.v2.core.events.retrieve(notice.id);
  const accountId = event.related_object?.id;
  switch (event.type) {
    case 'v2.core.account[requirements].updated':
      // TODO: notify the user to finish the new requirements via onboarding.
      console.log('Requirements changed', accountId);
      break;
    case 'v2.core.account[configuration.merchant].capability_status_updated':
      // TODO: pause or enable selling, based on the retrieved account status.
      console.log('Merchant capability changed', accountId);
      break;
    case 'v2.core.account[configuration.customer].capability_status_updated':
      // TODO: check whether the account can still be billed.
      console.log('Customer capability changed', accountId);
      break;
    case 'v2.core.account[configuration.recipient].capability_status_updated':
      // Not requested by this sample; handled in case you add it.
      console.log('Recipient capability changed', accountId);
      break;
  }
  res.sendStatus(200);
});

/* 8. Snapshot events for billing and orders (not thin). */
app.post('/webhooks/billing', raw, (req, res) => {
  let event;
  try {
    event = stripeClient.webhooks.constructEvent(
      req.body, req.headers['stripe-signature'], env('STRIPE_BILLING_WEBHOOK_SECRET'));
  } catch (err) { return res.status(400).send(err.message); }
  const obj = event.data.object;
  const accountId = obj.customer_account; // acct_..., never .customer for v2
  switch (event.type) {
    case 'customer.subscription.updated': {
      const item = obj.items.data[0];
      // TODO(DB): save for accountId: price, quantity, status,
      // cancel_at_period_end and pause_collection. Grant access from these.
      console.log(accountId, item.price.id, item.quantity, obj.status,
        obj.cancel_at_period_end, obj.pause_collection);
      break;
    }
    case 'customer.subscription.deleted':
      // TODO(DB): revoke access for accountId.
      console.log('Cancelled', accountId);
      break;
    case 'invoice.paid':
      // TODO(DB): record the paid period. Also grants access on first payment.
      console.log('Invoice paid', accountId, obj.id);
      break;
    case 'payment_method.attached':
    case 'payment_method.detached':
    case 'customer.updated': // see invoice_settings.default_payment_method
    case 'customer.tax_id.created':
    case 'customer.tax_id.updated':
    case 'customer.tax_id.deleted':
      // TODO(DB): update billing details only. Never use billing email as a login.
      console.log(event.type, obj.id);
      break;
    case 'billing_portal.configuration.created':
    case 'billing_portal.configuration.updated':
    case 'billing_portal.session.created':
      console.log(event.type);
      break;
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      // Store orders arrive with event.account set (Connect destination).
      // TODO(DB): fulfil once per session ID.
      if (obj.payment_status === 'paid') console.log('Paid', event.account, obj.id);
      break;
  }
  res.sendStatus(200);
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send(page('Something went wrong', `<p>${esc(err.message)}</p>`));
});
app.listen(new URL(ROOT).port || 4242, () => console.log(`Running on ${ROOT}`));
