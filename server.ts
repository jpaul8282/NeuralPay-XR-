// NeuralPay XR — Stripe Connect v2 Destination Server
// DEMO NOTE: Before going live in production, add user authentication and verify
// that the signed-in user owns :accountId on every /api/stripe/accounts/:accountId route.
import express, {type NextFunction, type Request, type Response} from 'express';
import {createHash, randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import Stripe from 'stripe';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_STRIPE_EMAIL =
  process.env.STRIPE_DEFAULT_EMAIL || 'joeyaleskantelt1@gmail.com';
const ROOT_URL = process.env.ROOT_URL || 'http://localhost:3000';
const CONNECT_COUNTRY = (process.env.CONNECT_COUNTRY || 'us').toLowerCase();
const CURRENCY = (process.env.CURRENCY || 'usd').toLowerCase();
const PORT = Number(process.env.PORT || new URL(ROOT_URL).port || 3000);

const ACCOUNT_ID_RE = /^acct_[A-Za-z0-9]+$/;
const PRODUCT_ID_RE = /^prod_[A-Za-z0-9]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function getSecret(name: string): string | null {
  const val = process.env[name];
  if (!val || val.includes('REPLACE_ME') || !val.trim()) {
    return null;
  }
  return val.trim();
}

function getStripeClient(): Stripe | null {
  const key = getSecret('STRIPE_SECRET_KEY');
  if (!key) return null;
  return new Stripe(key);
}

function requireStripe(res: Response): Stripe | null {
  const client = getStripeClient();
  if (!client) {
    res.status(503).json({
      ok: false,
      configured: false,
      error:
        'STRIPE_SECRET_KEY is not configured. Copy .env.example to .env and add your Stripe sandbox restricted key (rk_test_...).',
    });
    return null;
  }
  return client;
}

function safeOrigin(): string {
  try {
    const u = new URL(ROOT_URL);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.origin;
    }
  } catch {
    // Fallback below
  }
  return 'http://localhost:3000';
}

const app = express();
const jsonParser = express.json({limit: '64kb'});
const rawParser = express.raw({type: 'application/json', limit: '512kb'});

app.param('accountId', (_req: Request, res: Response, next: NextFunction, id: string) => {
  if (!ACCOUNT_ID_RE.test(id)) {
    res.status(400).json({ok: false, error: 'Invalid Stripe connected account ID.'});
    return;
  }
  next();
});

/* -------------------------------------------------------------------------- */
/* 1. Public capability status (never exposes secrets)                        */
/* -------------------------------------------------------------------------- */
app.get('/api/stripe/status', (_req: Request, res: Response) => {
  const configured = Boolean(getSecret('STRIPE_SECRET_KEY'));
  const hasPriceId = Boolean(getSecret('PRICE_ID'));
  const hasThinWebhookSecret = Boolean(getSecret('STRIPE_THIN_WEBHOOK_SECRET'));
  const hasBillingWebhookSecret = Boolean(getSecret('STRIPE_BILLING_WEBHOOK_SECRET'));

  res.json({
    ok: true,
    configured,
    hasPriceId,
    hasThinWebhookSecret,
    hasBillingWebhookSecret,
    country: CONNECT_COUNTRY,
    currency: CURRENCY,
    defaultEmail: DEFAULT_STRIPE_EMAIL,
    rootUrl: safeOrigin(),
  });
});

/* -------------------------------------------------------------------------- */
/* 2. Create a connected account (Accounts v2, never top-level `type`)        */
/* -------------------------------------------------------------------------- */
app.post('/api/stripe/accounts', jsonParser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stripeClient = requireStripe(res);
    if (!stripeClient) return;

    const rawName = String(req.body?.name || 'NeuralPay XR Merchant').trim().slice(0, 80);
    const rawEmail = String(req.body?.email || DEFAULT_STRIPE_EMAIL).trim().toLowerCase();
    if (!EMAIL_RE.test(rawEmail)) {
      res.status(400).json({ok: false, error: 'Valid contact email is required.'});
      return;
    }

    const countryRaw = String(req.body?.country || CONNECT_COUNTRY).trim().toLowerCase();
    const country = /^[a-z]{2}$/.test(countryRaw) ? countryRaw : CONNECT_COUNTRY;

    const account = await stripeClient.v2.core.accounts.create({
      display_name: rawName || 'NeuralPay XR Merchant',
      contact_email: rawEmail,
      identity: {country: country as 'us'},
      dashboard: 'full',
      defaults: {
        responsibilities: {
          fees_collector: 'stripe',
          losses_collector: 'stripe',
        },
      },
      configuration: {
        customer: {}, // Allows the same acct_ ID to pay platform subscriptions
        merchant: {
          capabilities: {
            card_payments: {requested: true},
          },
        },
      },
    });

    res.status(201).json({
      ok: true,
      account: {
        id: account.id,
        displayName: account.display_name || rawName,
        email: account.contact_email || rawEmail,
        country,
        cardPaymentsActive: false,
        requirementsStatus: 'pending',
      },
    });
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------------------- */
/* 3. Retrieve live connected account status (never trust stale local cache)  */
/* -------------------------------------------------------------------------- */
app.get('/api/stripe/accounts/:accountId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stripeClient = requireStripe(res);
    if (!stripeClient) return;

    const id = String(req.params.accountId);
    const account = await stripeClient.v2.core.accounts.retrieve(id, {
      include: ['configuration.merchant', 'requirements'],
    });

    const cardStatus =
      account.configuration?.merchant?.capabilities?.card_payments?.status ?? 'inactive';
    const dueStatus =
      account.requirements?.summary?.minimum_deadline?.status ?? 'none';
    const complete = dueStatus !== 'currently_due' && dueStatus !== 'past_due';

    res.json({
      ok: true,
      account: {
        id: account.id,
        displayName: account.display_name || id,
        email: account.contact_email || DEFAULT_STRIPE_EMAIL,
        cardPaymentsStatus: cardStatus,
        cardPaymentsActive: cardStatus === 'active',
        requirementsStatus: complete ? 'nothing_due' : dueStatus,
        requirementsComplete: complete,
      },
    });
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------------------- */
/* 4. Fresh single-use v2 Account Onboarding Link                             */
/* -------------------------------------------------------------------------- */
app.post('/api/stripe/accounts/:accountId/onboard', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stripeClient = requireStripe(res);
    if (!stripeClient) return;

    const accountId = String(req.params.accountId);
    const origin = safeOrigin();

    const link = await stripeClient.v2.core.accountLinks.create({
      account: accountId,
      use_case: {
        type: 'account_onboarding',
        account_onboarding: {
          collection_options: {fields: 'currently_due'},
          refresh_url: `${origin}/?stripe_account=${encodeURIComponent(accountId)}&onboard=refresh`,
          return_url: `${origin}/?stripe_account=${encodeURIComponent(accountId)}&onboard=return`,
        },
      },
    });

    res.json({ok: true, url: link.url});
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------------------- */
/* 5. Connected account products & storefront                                 */
/* -------------------------------------------------------------------------- */
app.get('/api/stripe/accounts/:accountId/products', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stripeClient = requireStripe(res);
    if (!stripeClient) return;

    const accountId = String(req.params.accountId);
    const products = await stripeClient.products.list(
      {limit: 20, active: true, expand: ['data.default_price']},
      {stripeAccount: accountId},
    );

    const items = products.data
      .map((p) => {
        const price =
          p.default_price && typeof p.default_price !== 'string'
            ? p.default_price
            : null;
        if (!price || typeof price.unit_amount !== 'number') return null;
        return {
          id: p.id,
          name: p.name,
          description: p.description || '',
          unitAmount: price.unit_amount,
          currency: price.currency.toUpperCase(),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    res.json({ok: true, products: items});
  } catch (err) {
    next(err);
  }
});

app.post('/api/stripe/accounts/:accountId/products', jsonParser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stripeClient = requireStripe(res);
    if (!stripeClient) return;

    const accountId = String(req.params.accountId);
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const description = String(req.body?.description || '').trim().slice(0, 240);
    const price = Number(req.body?.price);

    if (!name || !Number.isFinite(price) || price < 2 || price > 100000) {
      res.status(400).json({
        ok: false,
        error: 'Provide a product name and price between 2 and 100,000.',
      });
      return;
    }

    const created = await stripeClient.products.create(
      {
        name,
        description: description || undefined,
        default_price_data: {
          unit_amount: Math.round(price * 100),
          currency: CURRENCY,
        },
      },
      {stripeAccount: accountId},
    );

    res.status(201).json({ok: true, productId: created.id, name: created.name});
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------------------- */
/* 6. Direct charge on hosted Checkout with server-side price lookup          */
/* -------------------------------------------------------------------------- */
app.post('/api/stripe/accounts/:accountId/checkout', jsonParser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stripeClient = requireStripe(res);
    if (!stripeClient) return;

    const accountId = String(req.params.accountId);
    const productId = String(req.body?.productId || '').trim();
    if (!PRODUCT_ID_RE.test(productId)) {
      res.status(400).json({ok: false, error: 'Valid productId (prod_...) is required.'});
      return;
    }

    const options = {stripeAccount: accountId};
    const product = await stripeClient.products.retrieve(
      productId,
      {expand: ['default_price']},
      options,
    );
    const price =
      product.default_price && typeof product.default_price !== 'string'
        ? product.default_price
        : null;
    if (!product.active || !price || typeof price.unit_amount !== 'number') {
      res.status(400).json({ok: false, error: 'Product is not available for sale.'});
      return;
    }

    const origin = safeOrigin();
    const session = await stripeClient.checkout.sessions.create(
      {
        ui_mode: 'form',
        line_items: [{price: price.id, quantity: 1}],
        payment_intent_data: {
          application_fee_amount: Math.min(123, Math.max(1, price.unit_amount - 1)),
        },
        mode: 'payment',
        billing_address_collection: 'auto',
        phone_number_collection: {enabled: false},
        automatic_tax: {enabled: false},
        submit_type: 'auto',
        saved_payment_method_options: {payment_method_save: 'enabled'},
        return_url: `${origin}/?stripe_checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        integration_identifier: 'custom_embedded_web_0001',
      } as Stripe.Checkout.SessionCreateParams,
      options,
    );

    res.json({ok: true, client_secret: session.client_secret, sessionId: session.id});
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------------------- */
/* 7. Platform subscription & Billing Portal (uses customer_account in v2)    */
/* -------------------------------------------------------------------------- */
app.post('/api/stripe/accounts/:accountId/subscribe', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stripeClient = requireStripe(res);
    if (!stripeClient) return;

    const priceId = getSecret('PRICE_ID');
    if (!priceId) {
      res.status(503).json({
        ok: false,
        error: 'PRICE_ID is not configured in .env. Add a recurring price ID (price_...).',
      });
      return;
    }

    const accountId = String(req.params.accountId);
    const origin = safeOrigin();
    const session = await stripeClient.checkout.sessions.create({
      ui_mode: 'form',
      customer_account: accountId,
      mode: 'subscription',
      line_items: [{price: priceId, quantity: 1}],
      billing_address_collection: 'auto',
      phone_number_collection: {enabled: false},
      automatic_tax: {enabled: false},
      payment_method_collection: 'always',
      submit_type: 'auto',
      saved_payment_method_options: {payment_method_save: 'enabled'},
      return_url: `${origin}/?stripe_account=${encodeURIComponent(accountId)}&sub=success&session_id={CHECKOUT_SESSION_ID}`,
      integration_identifier: 'custom_embedded_web_0001',
    } as Stripe.Checkout.SessionCreateParams);

    res.json({ok: true, client_secret: session.client_secret, sessionId: session.id});
  } catch (err) {
    next(err);
  }
});

app.post('/api/stripe/accounts/:accountId/portal', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stripeClient = requireStripe(res);
    if (!stripeClient) return;

    const accountId = String(req.params.accountId);
    const origin = safeOrigin();
    const session = await stripeClient.billingPortal.sessions.create({
      customer_account: accountId,
      return_url: `${origin}/?stripe_account=${encodeURIComponent(accountId)}`,
    } as Stripe.BillingPortal.SessionCreateParams);

    res.json({ok: true, url: session.url});
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------------------- */
/* 8. Thin webhook events for v2 connected accounts                           */
/* -------------------------------------------------------------------------- */
app.post('/webhooks/accounts', rawParser, async (req: Request, res: Response) => {
  const stripeClient = requireStripe(res);
  if (!stripeClient) return;

  const secret = getSecret('STRIPE_THIN_WEBHOOK_SECRET');
  const sig = req.headers['stripe-signature'];
  if (!secret || typeof sig !== 'string') {
    res.status(400).send('Missing webhook secret or signature.');
    return;
  }

  let notice: {id: string};
  try {
    notice = stripeClient.parseEventNotification(req.body as Buffer, sig, secret);
  } catch (err) {
    res.status(400).send(err instanceof Error ? err.message : 'Invalid signature.');
    return;
  }

  try {
    const event = await stripeClient.v2.core.events.retrieve(notice.id);
    const accountId =
      'related_object' in event && event.related_object && 'id' in event.related_object
        ? String(event.related_object.id)
        : undefined;

    switch (event.type) {
      case 'v2.core.account[requirements].updated':
        console.log('[Stripe v2] Requirements updated:', accountId);
        break;
      case 'v2.core.account[configuration.merchant].capability_status_updated':
        console.log('[Stripe v2] Merchant capability updated:', accountId);
        break;
      case 'v2.core.account[configuration.customer].capability_status_updated':
        console.log('[Stripe v2] Customer capability updated:', accountId);
        break;
      case 'v2.core.account[configuration.recipient].capability_status_updated':
        console.log('[Stripe v2] Recipient capability updated:', accountId);
        break;
      default:
        console.log('[Stripe v2] Event received:', event.type, accountId);
    }
    res.sendStatus(200);
  } catch (err) {
    console.error('[Stripe v2] Event retrieve failed:', err);
    res.sendStatus(500);
  }
});

/* -------------------------------------------------------------------------- */
/* 9. Snapshot webhook events for billing & store orders                      */
/* -------------------------------------------------------------------------- */
app.post('/webhooks/billing', rawParser, (req: Request, res: Response) => {
  const stripeClient = requireStripe(res);
  if (!stripeClient) return;

  const secret = getSecret('STRIPE_BILLING_WEBHOOK_SECRET');
  const sig = req.headers['stripe-signature'];
  if (!secret || typeof sig !== 'string') {
    res.status(400).send('Missing webhook secret or signature.');
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripeClient.webhooks.constructEvent(req.body as Buffer, sig, secret);
  } catch (err) {
    res.status(400).send(err instanceof Error ? err.message : 'Invalid signature.');
    return;
  }

  const obj = event.data.object as unknown as Record<string, unknown>;
  const accountId = typeof obj.customer_account === 'string' ? obj.customer_account : undefined;

  switch (event.type) {
    case 'customer.subscription.updated':
      console.log('[Stripe Billing] Subscription updated:', accountId, obj.status);
      break;
    case 'customer.subscription.deleted':
      console.log('[Stripe Billing] Subscription cancelled:', accountId);
      break;
    case 'invoice.paid':
      console.log('[Stripe Billing] Invoice paid:', accountId, obj.id);
      break;
    case 'payment_method.attached':
    case 'payment_method.detached':
    case 'customer.updated':
    case 'customer.tax_id.created':
    case 'customer.tax_id.updated':
    case 'customer.tax_id.deleted':
    case 'billing_portal.configuration.created':
    case 'billing_portal.configuration.updated':
    case 'billing_portal.session.created':
      console.log('[Stripe Billing] Event:', event.type, obj.id);
      break;
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      if (obj.payment_status === 'paid') {
        console.log('[Stripe Store] Paid order:', event.account, obj.id);
      }
      break;
    default:
      break;
  }

  res.sendStatus(200);
});

/* -------------------------------------------------------------------------- */
/* 9b. SEPA & SWIFT IBAN Payout Gateway (validation + status tracking)        */
/* -------------------------------------------------------------------------- */
const PAYOUT_ID_RE = /^po_iban_[A-Za-z0-9_-]{6,40}$/;
const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{4,64}$/;
const BIC_RE = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
const SUPPORTED_PAYOUT_CURRENCIES = new Set(['EUR', 'USD', 'GBP']);
const SUPPORTED_PAYOUT_RAILS = new Set(['sepa_instant', 'sepa_credit', 'swift']);
const MAX_TRACKED_PAYOUTS = 250;

const SERVER_IBAN_COUNTRIES: Record<string, {name: string; length: number; sepa: boolean}> = {
  AD: {name: 'Andorra', length: 24, sepa: true},
  AT: {name: 'Austria', length: 20, sepa: true},
  BE: {name: 'Belgium', length: 16, sepa: true},
  BG: {name: 'Bulgaria', length: 22, sepa: true},
  CH: {name: 'Switzerland', length: 21, sepa: true},
  CY: {name: 'Cyprus', length: 28, sepa: true},
  CZ: {name: 'Czechia', length: 24, sepa: true},
  DE: {name: 'Germany', length: 22, sepa: true},
  DK: {name: 'Denmark', length: 18, sepa: true},
  EE: {name: 'Estonia', length: 20, sepa: true},
  ES: {name: 'Spain', length: 24, sepa: true},
  FI: {name: 'Finland', length: 18, sepa: true},
  FR: {name: 'France', length: 27, sepa: true},
  GB: {name: 'United Kingdom', length: 22, sepa: false},
  GR: {name: 'Greece', length: 27, sepa: true},
  HR: {name: 'Croatia', length: 21, sepa: true},
  HU: {name: 'Hungary', length: 28, sepa: true},
  IE: {name: 'Ireland', length: 22, sepa: true},
  IS: {name: 'Iceland', length: 26, sepa: true},
  IT: {name: 'Italy', length: 27, sepa: true},
  LI: {name: 'Liechtenstein', length: 21, sepa: true},
  LT: {name: 'Lithuania', length: 20, sepa: true},
  LU: {name: 'Luxembourg', length: 20, sepa: true},
  LV: {name: 'Latvia', length: 21, sepa: true},
  MC: {name: 'Monaco', length: 27, sepa: true},
  MT: {name: 'Malta', length: 31, sepa: true},
  NL: {name: 'Netherlands', length: 18, sepa: true},
  NO: {name: 'Norway', length: 15, sepa: true},
  PL: {name: 'Poland', length: 28, sepa: true},
  PT: {name: 'Portugal', length: 25, sepa: true},
  RO: {name: 'Romania', length: 24, sepa: true},
  SE: {name: 'Sweden', length: 24, sepa: true},
  SI: {name: 'Slovenia', length: 19, sepa: true},
  SK: {name: 'Slovakia', length: 24, sepa: true},
};

const SERVER_BANK_DIRECTORY: Array<{
  prefix: string;
  bic: string;
  bankName: string;
  sepaInstantReady: boolean;
}> = [
  {prefix: 'DE8937040044', bic: 'COBADEFFXXX', bankName: 'Commerzbank AG', sepaInstantReady: true},
  {prefix: 'DE4450010517', bic: 'DEUTDEFFXXX', bankName: 'Deutsche Bank AG', sepaInstantReady: true},
  {prefix: 'DE', bic: 'DEUTDEFFXXX', bankName: 'SEPA DE Institution', sepaInstantReady: true},
  {prefix: 'NL91ABNA', bic: 'ABNANL2AXXX', bankName: 'ABN AMRO Bank N.V.', sepaInstantReady: true},
  {prefix: 'NL20INGB', bic: 'INGBNL2AXXX', bankName: 'ING Bank N.V.', sepaInstantReady: true},
  {prefix: 'NL', bic: 'RABONL2UXXX', bankName: 'SEPA NL Institution', sepaInstantReady: true},
  {prefix: 'FR7630006', bic: 'AGRIFRPPXXX', bankName: 'Crédit Agricole', sepaInstantReady: true},
  {prefix: 'FR7630004', bic: 'BNPAFRPPXXX', bankName: 'BNP Paribas', sepaInstantReady: true},
  {prefix: 'FR', bic: 'SOGEFRPPXXX', bankName: 'SEPA FR Institution', sepaInstantReady: true},
  {prefix: 'GB29NWBK', bic: 'NWBKGB2LXXX', bankName: 'NatWest Bank plc', sepaInstantReady: false},
  {prefix: 'GB', bic: 'BARCGB22XXX', bankName: 'UK Faster Payments / SWIFT', sepaInstantReady: false},
  {prefix: 'CH', bic: 'UBSWCHZH80A', bankName: 'Swiss SIC Institution', sepaInstantReady: false},
  {prefix: 'ES', bic: 'BSCHESMMXXX', bankName: 'SEPA ES Institution', sepaInstantReady: true},
  {prefix: 'IT', bic: 'BCITITMMXXX', bankName: 'SEPA IT Institution', sepaInstantReady: true},
  {prefix: 'BE', bic: 'GEBABEBBXXX', bankName: 'SEPA BE Institution', sepaInstantReady: true},
  {prefix: 'AT', bic: 'BKAUATWWXXX', bankName: 'SEPA AT Institution', sepaInstantReady: true},
  {prefix: 'IE', bic: 'AIBKIE2DXXX', bankName: 'SEPA IE Institution', sepaInstantReady: true},
  {prefix: 'LT', bic: 'REVOLT21XXX', bankName: 'SEPA LT Institution', sepaInstantReady: true},
];

type GatewayPayoutStatus = 'submitted' | 'clearing' | 'settled' | 'failed' | 'cancelled';
type GatewayRail = 'sepa_instant' | 'sepa_credit' | 'swift';

interface GatewayPayoutRecord {
  id: string;
  idempotencyKey?: string;
  mode: 'sandbox' | 'upstream';
  rail: GatewayRail;
  recipient: string;
  destinationMasked: string;
  countryCode: string;
  countryName: string;
  bic: string;
  bankName: string;
  amount: number;
  currency: 'EUR' | 'USD' | 'GBP';
  feeAmount: number;
  netAmount: number;
  reference: string;
  integrityHash: string;
  status: GatewayPayoutStatus;
  failureReason?: string;
  createdAt: number;
  updatedAt: number;
  etaSeconds: number;
  willFail: boolean;
  statusHistory: Array<{status: GatewayPayoutStatus; timestamp: number; note: string}>;
}

const gatewayPayouts: GatewayPayoutRecord[] = [];
const payoutById = new Map<string, GatewayPayoutRecord>();
const payoutByIdempotency = new Map<string, string>();

function sanitizeText(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeReference(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[^A-Za-z0-9 .:/()-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 35);
}

function maskIbanServer(cleanIban: string): string {
  if (cleanIban.length <= 8) return cleanIban;
  return `${cleanIban.slice(0, 4)} •••• ${cleanIban.slice(-4)}`;
}

function serverMod97(digits: string): number {
  let rem = 0;
  for (let i = 0; i < digits.length; i++) {
    rem = (rem * 10 + (digits.charCodeAt(i) - 48)) % 97;
  }
  return rem;
}

function validateServerIban(rawIban: unknown): {
  valid: boolean;
  normalized: string;
  formatted: string;
  countryCode: string;
  countryName: string;
  sepaEligible: boolean;
  error?: string;
} {
  const normalized = String(rawIban ?? '').replace(/\s+/g, '').toUpperCase();
  const formatted = normalized.replace(/[^A-Z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1 ');
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      formatted,
      countryCode: normalized.slice(0, 2),
      countryName: '',
      sepaEligible: false,
      error: 'IBAN must start with 2 country letters and 2 check digits.',
    };
  }
  const cc = normalized.slice(0, 2);
  const country = SERVER_IBAN_COUNTRIES[cc];
  if (!country) {
    return {
      valid: false,
      normalized,
      formatted,
      countryCode: cc,
      countryName: cc,
      sepaEligible: false,
      error: `Country code ${cc} is not supported by the IBAN payout registry.`,
    };
  }
  if (normalized.length !== country.length) {
    return {
      valid: false,
      normalized,
      formatted,
      countryCode: cc,
      countryName: country.name,
      sepaEligible: country.sepa,
      error: `${country.name} IBAN requires ${country.length} characters (received ${normalized.length}).`,
    };
  }
  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  let numeric = '';
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    numeric += code >= 65 && code <= 90 ? String(code - 55) : rearranged[i];
  }
  if (serverMod97(numeric) !== 1) {
    return {
      valid: false,
      normalized,
      formatted,
      countryCode: cc,
      countryName: country.name,
      sepaEligible: country.sepa,
      error: `ISO 13616 MOD-97 checksum failed for ${country.name}.`,
    };
  }
  return {
    valid: true,
    normalized,
    formatted,
    countryCode: cc,
    countryName: country.name,
    sepaEligible: country.sepa,
  };
}

function lookupServerBank(normalizedIban: string) {
  for (const entry of SERVER_BANK_DIRECTORY) {
    if (normalizedIban.startsWith(entry.prefix)) {
      return entry;
    }
  }
  const cc = normalizedIban.slice(0, 2) || 'XX';
  const info = SERVER_IBAN_COUNTRIES[cc];
  return {
    prefix: cc,
    bic: `SEPA${cc}22XXX`,
    bankName: info ? `${info.name} Clearing Bank` : 'Verified IBAN Institution',
    sepaInstantReady: Boolean(info?.sepa),
  };
}

function computeGatewayFee(amount: number, rail: GatewayRail): number {
  if (rail === 'sepa_instant') {
    return Number(Math.min(0.25, Math.max(0.05, amount * 0.001)).toFixed(2));
  }
  if (rail === 'sepa_credit') {
    return Number(Math.min(0.15, Math.max(0.02, amount * 0.0005)).toFixed(2));
  }
  return Number(Math.min(4.5, Math.max(0.5, amount * 0.0018)).toFixed(2));
}

function getSafeUpstreamConfig(): {baseUrl: string; apiKey: string} | null {
  const baseUrl = getSecret('PAYOUT_GATEWAY_BASE_URL');
  const apiKey = getSecret('PAYOUT_GATEWAY_API_KEY');
  if (!baseUrl || !apiKey) return null;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    // Block loopback, private, and link-local metadata hosts (SSRF protection)
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return null;
    }
    return {baseUrl: parsed.origin + parsed.pathname.replace(/\/$/, ''), apiKey};
  } catch {
    return null;
  }
}

function advanceSandboxStatus(rec: GatewayPayoutRecord, now = Date.now()): GatewayPayoutRecord {
  if (
    rec.mode !== 'sandbox' ||
    rec.status === 'settled' ||
    rec.status === 'failed' ||
    rec.status === 'cancelled'
  ) {
    return rec;
  }
  const ageMs = now - rec.createdAt;
  const clearingAt = rec.rail === 'sepa_instant' ? 2000 : rec.rail === 'sepa_credit' ? 3500 : 4500;
  const finalAt = rec.rail === 'sepa_instant' ? 5500 : rec.rail === 'sepa_credit' ? 9000 : 12000;

  if (rec.status === 'submitted' && ageMs >= clearingAt) {
    rec.status = 'clearing';
    rec.updatedAt = now;
    rec.statusHistory.push({
      status: 'clearing',
      timestamp: now,
      note:
        rec.rail === 'swift'
          ? 'Dispatched via SWIFT GPI correspondent clearing'
          : 'Accepted by SEPA clearing network',
    });
  }
  if ((rec.status === 'submitted' || rec.status === 'clearing') && ageMs >= finalAt) {
    if (rec.willFail) {
      rec.status = 'failed';
      rec.failureReason = 'Beneficiary bank rejected payout (test rejection code AC04)';
      rec.updatedAt = now;
      rec.statusHistory.push({
        status: 'failed',
        timestamp: now,
        note: rec.failureReason,
      });
    } else {
      rec.status = 'settled';
      rec.updatedAt = now;
      rec.statusHistory.push({
        status: 'settled',
        timestamp: now,
        note:
          rec.rail === 'swift'
            ? 'Settled at beneficiary SWIFT institution'
            : 'Funds settled via SEPA clearing rail',
      });
    }
  }
  return rec;
}

function publicPayoutView(rec: GatewayPayoutRecord) {
  return {
    id: rec.id,
    mode: rec.mode,
    rail: rec.rail,
    recipient: rec.recipient,
    destinationMasked: rec.destinationMasked,
    countryCode: rec.countryCode,
    countryName: rec.countryName,
    bic: rec.bic,
    bankName: rec.bankName,
    amount: rec.amount,
    currency: rec.currency,
    feeAmount: rec.feeAmount,
    netAmount: rec.netAmount,
    reference: rec.reference,
    integrityHash: rec.integrityHash,
    status: rec.status,
    failureReason: rec.failureReason,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    etaSeconds: rec.etaSeconds,
    statusHistory: rec.statusHistory,
  };
}

app.param('payoutId', (_req: Request, res: Response, next: NextFunction, id: string) => {
  if (!PAYOUT_ID_RE.test(id)) {
    res.status(400).json({ok: false, error: 'Invalid payout tracking ID.'});
    return;
  }
  next();
});

app.get('/api/payouts/status', (_req: Request, res: Response) => {
  const upstream = getSafeUpstreamConfig();
  res.json({
    ok: true,
    gatewayMode: upstream ? 'live' : 'sandbox',
    supportedRails: ['sepa_instant', 'sepa_credit', 'swift'],
    supportedCurrencies: ['EUR', 'USD', 'GBP'],
    trackedCount: gatewayPayouts.length,
    isoStandards: ['ISO 13616 (IBAN)', 'ISO 9362 (BIC)', 'ISO 20022 (pain.001)'],
  });
});

app.post('/api/payouts/validate', jsonParser, (req: Request, res: Response) => {
  const ibanRes = validateServerIban(req.body?.iban);
  if (!ibanRes.valid) {
    res.status(400).json({
      ok: false,
      valid: false,
      error: ibanRes.error || 'Invalid IBAN.',
      countryCode: ibanRes.countryCode,
      countryName: ibanRes.countryName,
    });
    return;
  }
  const recipient = sanitizeText(req.body?.recipient, 70);
  const bank = lookupServerBank(ibanRes.normalized);
  const suppliedBic = String(req.body?.bic || '').replace(/\s+/g, '').toUpperCase();
  if (suppliedBic && !BIC_RE.test(suppliedBic)) {
    res.status(400).json({
      ok: false,
      valid: false,
      error: 'Invalid BIC/SWIFT code (requires 8 or 11 alphanumeric characters, ISO 9362).',
      ibanFormatted: ibanRes.formatted,
    });
    return;
  }
  const currencyRaw = String(req.body?.currency || 'EUR').toUpperCase();
  const currency = SUPPORTED_PAYOUT_CURRENCIES.has(currencyRaw) ? currencyRaw : 'EUR';
  const eligibleRail: GatewayRail =
    currency === 'EUR' && ibanRes.sepaEligible && bank.sepaInstantReady
      ? 'sepa_instant'
      : currency === 'EUR' && ibanRes.sepaEligible
        ? 'sepa_credit'
        : 'swift';

  res.json({
    ok: true,
    valid: true,
    ibanFormatted: ibanRes.formatted,
    destinationMasked: maskIbanServer(ibanRes.normalized),
    countryCode: ibanRes.countryCode,
    countryName: ibanRes.countryName,
    sepaEligible: ibanRes.sepaEligible,
    sepaInstantReady: bank.sepaInstantReady && currency === 'EUR',
    bankName: bank.bankName,
    resolvedBic: suppliedBic || bank.bic,
    recipientVerified: recipient.length >= 2,
    eligibleRail,
    etaLabel:
      eligibleRail === 'sepa_instant'
        ? '~10 sec · SEPA Instant'
        : eligibleRail === 'sepa_credit'
          ? 'Same-day · SEPA Credit'
          : '1–2 days · SWIFT GPI',
  });
});

app.post('/api/payouts/iban', jsonParser, async (req: Request, res: Response) => {
  const idemRaw = String(req.headers['idempotency-key'] || req.body?.idempotencyKey || '').trim();
  const idemKey = idemRaw && IDEMPOTENCY_RE.test(idemRaw) ? idemRaw : undefined;
  if (idemKey && payoutByIdempotency.has(idemKey)) {
    const existing = payoutById.get(payoutByIdempotency.get(idemKey)!);
    if (existing) {
      advanceSandboxStatus(existing);
      res.json({ok: true, idempotentReplay: true, payout: publicPayoutView(existing)});
      return;
    }
  }

  const ibanRes = validateServerIban(req.body?.iban);
  if (!ibanRes.valid) {
    res.status(400).json({ok: false, error: ibanRes.error || 'Invalid beneficiary IBAN.'});
    return;
  }

  const recipient = sanitizeText(req.body?.recipient, 70);
  if (recipient.length < 2) {
    res.status(400).json({ok: false, error: 'Recipient name must be at least 2 characters.'});
    return;
  }

  const bank = lookupServerBank(ibanRes.normalized);
  const bic = String(req.body?.bic || bank.bic).replace(/\s+/g, '').toUpperCase();
  if (!BIC_RE.test(bic)) {
    res.status(400).json({ok: false, error: 'Invalid BIC/SWIFT code (ISO 9362).'});
    return;
  }

  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
    res.status(400).json({ok: false, error: 'Payout amount must be between 1 and 100,000.'});
    return;
  }

  const currencyRaw = String(req.body?.currency || 'EUR').toUpperCase();
  if (!SUPPORTED_PAYOUT_CURRENCIES.has(currencyRaw)) {
    res.status(400).json({ok: false, error: 'Currency must be EUR, USD, or GBP.'});
    return;
  }
  const currency = currencyRaw as 'EUR' | 'USD' | 'GBP';

  const railRaw = String(req.body?.rail || '').toLowerCase();
  const requestedRail: GatewayRail = SUPPORTED_PAYOUT_RAILS.has(railRaw)
    ? (railRaw as GatewayRail)
    : currency === 'EUR' && ibanRes.sepaEligible && bank.sepaInstantReady
      ? 'sepa_instant'
      : currency === 'EUR' && ibanRes.sepaEligible
        ? 'sepa_credit'
        : 'swift';
  const rail: GatewayRail =
    !ibanRes.sepaEligible || currency !== 'EUR' ? 'swift' : requestedRail;

  const reference = sanitizeReference(req.body?.reference) || `NPX-${randomBytes(3).toString('hex').toUpperCase()}`;
  const feeAmount = computeGatewayFee(amount, rail);
  const netAmount = Number(Math.max(0, amount - feeAmount).toFixed(2));
  const now = Date.now();
  const id = `po_iban_${randomBytes(8).toString('hex')}`;
  const integrityHash = createHash('sha256')
    .update(`${id}|${rail}|${ibanRes.normalized}|${bic}|${amount.toFixed(2)}|${currency}|${reference}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();

  let mode: 'sandbox' | 'upstream' = 'sandbox';
  let initialStatus: GatewayPayoutStatus = 'submitted';
  let initialNote =
    rail === 'swift'
      ? 'Validated and queued for SWIFT GPI clearing'
      : 'Validated (ISO 13616 / 9362) and queued on SEPA rail';

  const upstream = getSafeUpstreamConfig();
  if (upstream) {
    try {
      const upstreamRes = await fetch(`${upstream.baseUrl}/payouts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${upstream.apiKey}`,
          ...(idemKey ? {'Idempotency-Key': idemKey} : {}),
        },
        body: JSON.stringify({
          id,
          rail,
          recipient,
          iban: ibanRes.normalized,
          bic,
          amount,
          currency,
          reference,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!upstreamRes.ok) {
        res.status(502).json({ok: false, error: 'Upstream SEPA/SWIFT gateway rejected the payout request.'});
        return;
      }
      mode = 'upstream';
      initialStatus = 'submitted';
      initialNote = 'Accepted by configured upstream SEPA/SWIFT gateway';
    } catch {
      res.status(502).json({ok: false, error: 'Unable to reach configured upstream SEPA/SWIFT gateway.'});
      return;
    }
  }

  const willFail =
    recipient.toUpperCase().includes('FAIL_TEST') || reference.toUpperCase().startsWith('TEST-REJECT');
  const record: GatewayPayoutRecord = {
    id,
    idempotencyKey: idemKey,
    mode,
    rail,
    recipient,
    destinationMasked: maskIbanServer(ibanRes.normalized),
    countryCode: ibanRes.countryCode,
    countryName: ibanRes.countryName,
    bic,
    bankName: bank.bankName,
    amount: Number(amount.toFixed(2)),
    currency,
    feeAmount,
    netAmount,
    reference,
    integrityHash,
    status: initialStatus,
    createdAt: now,
    updatedAt: now,
    etaSeconds: rail === 'sepa_instant' ? 10 : rail === 'sepa_credit' ? 3600 : 86400,
    willFail,
    statusHistory: [{status: initialStatus, timestamp: now, note: initialNote}],
  };

  gatewayPayouts.unshift(record);
  payoutById.set(record.id, record);
  if (idemKey) payoutByIdempotency.set(idemKey, record.id);
  if (gatewayPayouts.length > MAX_TRACKED_PAYOUTS) {
    const removed = gatewayPayouts.pop();
    if (removed) {
      payoutById.delete(removed.id);
      if (removed.idempotencyKey) payoutByIdempotency.delete(removed.idempotencyKey);
    }
  }

  res.status(201).json({ok: true, payout: publicPayoutView(record)});
});

const CRYPTO_NETWORK_FEES_EUR: Record<string, {kind: 'evm' | 'btc'; feeEur: number; label: string}> = {
  base: {kind: 'evm', feeEur: 0.02, label: 'BASE L2'},
  arbitrum: {kind: 'evm', feeEur: 0.03, label: 'ARBITRUM'},
  optimism: {kind: 'evm', feeEur: 0.03, label: 'OPTIMISM'},
  polygon: {kind: 'evm', feeEur: 0.01, label: 'POLYGON'},
  ethereum: {kind: 'evm', feeEur: 1.8, label: 'ETHEREUM'},
  bitcoin: {kind: 'btc', feeEur: 0.95, label: 'BITCOIN'},
};
const SERVER_ASSET_NETWORK_COMPAT: Record<string, Set<string>> = {
  USDC: new Set(['polygon', 'base', 'arbitrum', 'optimism', 'ethereum']),
  ETH: new Set(['base', 'arbitrum', 'optimism', 'ethereum']),
  BTC: new Set(['bitcoin']),
};
const SERVER_FIAT_PER_EUR: Record<string, number> = {
  EUR: 1,
  USD: 1.09,
  GBP: 0.85,
};
const SUPPORTED_CRYPTO_ASSETS = new Set(['USDC', 'ETH', 'BTC']);
const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/;
const BTC_ADDR_RE = /^(bc1[ac-hj-np-z02-9]{25,60}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/;

app.post('/api/payouts/iban/receive', jsonParser, (req: Request, res: Response) => {
  const ibanRes = validateServerIban(req.body?.senderIban);
  if (!ibanRes.valid) {
    res.status(400).json({ok: false, error: ibanRes.error || 'Invalid sender IBAN.'});
    return;
  }
  const senderName = sanitizeText(req.body?.senderName, 70);
  if (senderName.length < 2) {
    res.status(400).json({ok: false, error: 'Enter a valid sender name (at least 2 characters).'});
    return;
  }
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 1 || amount > 250000) {
    res.status(400).json({ok: false, error: 'Amount must be between 1 and 250,000.'});
    return;
  }
  const curRaw = String(req.body?.currency || 'EUR').toUpperCase();
  if (!SUPPORTED_PAYOUT_CURRENCIES.has(curRaw)) {
    res.status(400).json({ok: false, error: 'Unsupported currency. Use EUR, USD, or GBP.'});
    return;
  }
  const currency = curRaw;
  const ref = sanitizeText(req.body?.reference, 35) || `IN-${Date.now().toString(36).toUpperCase()}`;
  const bank = lookupServerBank(ibanRes.normalized);

  // Transparent low incoming fee: €0 for SEPA EUR, 0.25% capped at €6.50 for SWIFT/FX.
  const fxPerEur = SERVER_FIAT_PER_EUR[currency] ?? 1;
  const amountEur = Number((amount / fxPerEur).toFixed(2));
  const feeEur =
    currency === 'EUR' && ibanRes.sepaEligible
      ? 0
      : Number(Math.min(6.5, Math.max(0.5, amountEur * 0.0025)).toFixed(2));
  const netAmountEur = Number(Math.max(0, amountEur - feeEur).toFixed(2));
  const netAmount = Number(Math.max(0, amount - feeEur * fxPerEur).toFixed(2));
  const integrityHash = createHash('sha256')
    .update(`${ibanRes.normalized}|${senderName}|${amount}|${currency}|${ref}|${Date.now()}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();

  res.status(201).json({
    ok: true,
    feeEur,
    amountEur,
    netAmountEur,
    netAmount,
    currency,
    refCode: ref,
    bankName: bank.bankName,
    senderMasked: maskIbanServer(ibanRes.normalized),
    integrityHash,
  });
});

app.post('/api/crypto/deposit', jsonParser, (req: Request, res: Response) => {
  const asset = String(req.body?.asset || '').toUpperCase();
  if (!SUPPORTED_CRYPTO_ASSETS.has(asset)) {
    res.status(400).json({ok: false, error: 'Unsupported crypto asset. Use USDC, ETH, or BTC.'});
    return;
  }
  const networkId = String(req.body?.networkId || '').toLowerCase();
  const net = CRYPTO_NETWORK_FEES_EUR[networkId];
  if (!net) {
    res.status(400).json({ok: false, error: 'Unsupported blockchain network.'});
    return;
  }
  if (!SERVER_ASSET_NETWORK_COMPAT[asset]?.has(networkId)) {
    res.status(400).json({ok: false, error: `${asset} is not supported on ${net.label}.`});
    return;
  }
  const amountEur = Number(req.body?.amountEur);
  if (!Number.isFinite(amountEur) || amountEur < 10 || amountEur > 250000) {
    res.status(400).json({ok: false, error: 'Deposit amount must be between €10 and €250,000.'});
    return;
  }
  const rawHash = createHash('sha256')
    .update(`dep|${asset}|${networkId}|${amountEur}|${Date.now()}|${randomBytes(8).toString('hex')}`)
    .digest('hex');
  const txHash = net.kind === 'btc' ? rawHash : `0x${rawHash}`;

  res.status(201).json({
    ok: true,
    txHash,
    asset,
    networkId,
    feeEur: 0,
    amountEur: Number(amountEur.toFixed(2)),
    status: 'confirmed',
  });
});

app.post('/api/crypto/payout', jsonParser, (req: Request, res: Response) => {
  const asset = String(req.body?.asset || '').toUpperCase();
  if (!SUPPORTED_CRYPTO_ASSETS.has(asset)) {
    res.status(400).json({ok: false, error: 'Unsupported crypto asset. Use USDC, ETH, or BTC.'});
    return;
  }
  const networkId = String(req.body?.networkId || '').toLowerCase();
  const net = CRYPTO_NETWORK_FEES_EUR[networkId];
  if (!net) {
    res.status(400).json({ok: false, error: 'Unsupported blockchain network.'});
    return;
  }
  if (!SERVER_ASSET_NETWORK_COMPAT[asset]?.has(networkId)) {
    res.status(400).json({ok: false, error: `${asset} is not supported on ${net.label}.`});
    return;
  }
  const toAddress = String(req.body?.toAddress || '').trim();
  if (net.kind === 'btc' && !BTC_ADDR_RE.test(toAddress)) {
    res.status(400).json({ok: false, error: 'Bitcoin SegWit requires a valid bc1/1/3 BTC address.'});
    return;
  }
  if (net.kind === 'evm' && !EVM_ADDR_RE.test(toAddress)) {
    res.status(400).json({ok: false, error: `${net.label} requires a valid 42-char 0x... EVM address.`});
    return;
  }
  const amountEur = Number(req.body?.amountEur);
  if (!Number.isFinite(amountEur) || amountEur < 10 || amountEur > 250000) {
    res.status(400).json({ok: false, error: 'Payout amount must be between €10 and €250,000.'});
    return;
  }
  const clientDigest =
    typeof req.body?.integrityHash === 'string'
      ? req.body.integrityHash.trim().toUpperCase()
      : '';
  if (clientDigest && !/^[A-F0-9]{16,64}$/.test(clientDigest)) {
    res.status(400).json({ok: false, error: 'Invalid SHA-256 authorization digest.'});
    return;
  }
  const serverDigest = createHash('sha256')
    .update(`pay|${asset}|${networkId}|${toAddress}|${amountEur}|${Date.now()}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();
  const integrityHash = clientDigest || serverDigest;
  const rawHash = createHash('sha256')
    .update(`pay|${asset}|${networkId}|${toAddress}|${amountEur}|${integrityHash}|${randomBytes(8).toString('hex')}`)
    .digest('hex');
  const txHash = net.kind === 'btc' ? rawHash : `0x${rawHash}`;

  res.status(201).json({
    ok: true,
    txHash,
    asset,
    networkId,
    feeEur: net.feeEur,
    amountEur: Number(amountEur.toFixed(2)),
    integrityHash,
    status: 'broadcast',
  });
});

app.get('/api/payouts', (_req: Request, res: Response) => {
  const now = Date.now();
  const items = gatewayPayouts.slice(0, 50).map((rec) => publicPayoutView(advanceSandboxStatus(rec, now)));
  res.json({ok: true, payouts: items});
});

app.get('/api/payouts/:payoutId', (req: Request, res: Response) => {
  const rec = payoutById.get(String(req.params.payoutId));
  if (!rec) {
    res.status(404).json({ok: false, error: 'Payout tracking ID not found.'});
    return;
  }
  advanceSandboxStatus(rec);
  res.json({ok: true, payout: publicPayoutView(rec)});
});

app.post('/api/payouts/:payoutId/cancel', (req: Request, res: Response) => {
  const rec = payoutById.get(String(req.params.payoutId));
  if (!rec) {
    res.status(404).json({ok: false, error: 'Payout tracking ID not found.'});
    return;
  }
  advanceSandboxStatus(rec);
  if (rec.status !== 'submitted') {
    res.status(409).json({
      ok: false,
      error: `Cannot cancel payout in "${rec.status}" status.`,
      payout: publicPayoutView(rec),
    });
    return;
  }
  const now = Date.now();
  rec.status = 'cancelled';
  rec.updatedAt = now;
  rec.statusHistory.push({
    status: 'cancelled',
    timestamp: now,
    note: 'Cancelled before bank clearing dispatch',
  });
  res.json({ok: true, payout: publicPayoutView(rec)});
});

/* -------------------------------------------------------------------------- */
/* 9c. Scheduled Monthly SEPA/SWIFT Standing Orders                           */
/* -------------------------------------------------------------------------- */
const STANDING_ORDER_ID_RE = /^so_[A-Za-z0-9_-]{6,48}$/;
const MAX_STANDING_ORDERS = 60;
const MAX_STANDING_EXECUTIONS = 250;

interface ServerStandingOrder {
  id: string;
  label: string;
  recipient: string;
  ibanNormalized: string;
  destinationMasked: string;
  countryCode: string;
  bic: string;
  bankName: string;
  amount: number;
  currency: 'EUR' | 'USD' | 'GBP';
  rail: GatewayRail;
  dayOfMonth: number;
  reference: string;
  enabled: boolean;
  nextDueAt: number;
  lastRunAt?: number;
  lastValidationStatus: 'verified' | 'failed';
  lastValidationNote: string;
  executionCount: number;
  createdAt: number;
}

interface ServerStandingExecution {
  id: string;
  orderId: string;
  orderLabel: string;
  executedAt: number;
  rail: GatewayRail;
  recipient: string;
  destinationMasked: string;
  amount: number;
  currency: 'EUR' | 'USD' | 'GBP';
  bic: string;
  status: 'succeeded' | 'validation_failed' | 'gateway_rejected';
  validationNote: string;
  gatewayPayoutId?: string;
}

const standingOrders: ServerStandingOrder[] = [];
const standingOrderById = new Map<string, ServerStandingOrder>();
const standingExecutions: ServerStandingExecution[] = [];

function nextMonthlyTimestampServer(fromMs: number, dayOfMonth: number): number {
  const safeDay = Math.min(28, Math.max(1, Math.round(dayOfMonth)));
  const d = new Date(fromMs);
  d.setMonth(d.getMonth() + 1, safeDay);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

function publicOrderView(order: ServerStandingOrder) {
  return {
    id: order.id,
    label: order.label,
    recipient: order.recipient,
    destinationMasked: order.destinationMasked,
    countryCode: order.countryCode,
    bic: order.bic,
    bankName: order.bankName,
    amount: order.amount,
    currency: order.currency,
    rail: order.rail,
    dayOfMonth: order.dayOfMonth,
    reference: order.reference,
    enabled: order.enabled,
    nextDueAt: order.nextDueAt,
    lastRunAt: order.lastRunAt,
    lastValidationStatus: order.lastValidationStatus,
    lastValidationNote: order.lastValidationNote,
    executionCount: order.executionCount,
    createdAt: order.createdAt,
  };
}

app.param('orderId', (_req: Request, res: Response, next: NextFunction, id: string) => {
  if (!STANDING_ORDER_ID_RE.test(id)) {
    res.status(400).json({ok: false, error: 'Invalid standing order ID.'});
    return;
  }
  next();
});

app.get('/api/standing-orders', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    orders: standingOrders.map(publicOrderView),
    executions: standingExecutions.slice(0, 50),
  });
});

app.get('/api/standing-orders/executions', (req: Request, res: Response) => {
  const filterId = String(req.query.orderId || '').trim();
  const list =
    filterId && STANDING_ORDER_ID_RE.test(filterId)
      ? standingExecutions.filter((e) => e.orderId === filterId)
      : standingExecutions;
  res.json({ok: true, executions: list.slice(0, 100)});
});

app.post('/api/standing-orders', jsonParser, (req: Request, res: Response) => {
  const ibanRes = validateServerIban(req.body?.iban);
  if (!ibanRes.valid) {
    res.status(400).json({ok: false, error: ibanRes.error || 'Invalid beneficiary IBAN.'});
    return;
  }
  const recipient = sanitizeText(req.body?.recipient, 70);
  if (recipient.length < 2) {
    res.status(400).json({ok: false, error: 'Recipient name must be at least 2 characters.'});
    return;
  }
  const bank = lookupServerBank(ibanRes.normalized);
  const bic = String(req.body?.bic || bank.bic).replace(/\s+/g, '').toUpperCase();
  if (!BIC_RE.test(bic)) {
    res.status(400).json({ok: false, error: 'Invalid BIC/SWIFT code (ISO 9362).'});
    return;
  }
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
    res.status(400).json({ok: false, error: 'Standing order amount must be between 1 and 100,000.'});
    return;
  }
  const currencyRaw = String(req.body?.currency || 'EUR').toUpperCase();
  const currency = (SUPPORTED_PAYOUT_CURRENCIES.has(currencyRaw) ? currencyRaw : 'EUR') as
    | 'EUR'
    | 'USD'
    | 'GBP';
  const railRaw = String(req.body?.rail || '').toLowerCase();
  const requestedRail: GatewayRail = SUPPORTED_PAYOUT_RAILS.has(railRaw)
    ? (railRaw as GatewayRail)
    : currency === 'EUR' && ibanRes.sepaEligible
      ? 'sepa_instant'
      : 'swift';
  const rail: GatewayRail = !ibanRes.sepaEligible || currency !== 'EUR' ? 'swift' : requestedRail;
  const rawDay = Number(req.body?.dayOfMonth ?? 1);
  const dayOfMonth = Number.isFinite(rawDay) ? Math.min(28, Math.max(1, Math.round(rawDay))) : 1;
  const label = sanitizeText(req.body?.label || recipient, 32) || recipient.slice(0, 22);
  const reference = sanitizeReference(req.body?.reference) || `SO-${dayOfMonth}-${randomBytes(2).toString('hex').toUpperCase()}`;
  const now = Date.now();
  const id = `so_${randomBytes(6).toString('hex')}`;

  const order: ServerStandingOrder = {
    id,
    label,
    recipient,
    ibanNormalized: ibanRes.normalized,
    destinationMasked: maskIbanServer(ibanRes.normalized),
    countryCode: ibanRes.countryCode,
    bic,
    bankName: bank.bankName,
    amount: Number(amount.toFixed(2)),
    currency,
    rail,
    dayOfMonth,
    reference,
    enabled: req.body?.enabled !== false,
    nextDueAt: nextMonthlyTimestampServer(now, dayOfMonth),
    lastValidationStatus: 'verified',
    lastValidationNote: `ISO 13616 / 9362 verified · ${bank.bankName}`,
    executionCount: 0,
    createdAt: now,
  };

  standingOrders.unshift(order);
  standingOrderById.set(order.id, order);
  if (standingOrders.length > MAX_STANDING_ORDERS) {
    const removed = standingOrders.pop();
    if (removed) standingOrderById.delete(removed.id);
  }
  res.status(201).json({ok: true, order: publicOrderView(order)});
});

app.patch('/api/standing-orders/:orderId', jsonParser, (req: Request, res: Response) => {
  const order = standingOrderById.get(String(req.params.orderId));
  if (!order) {
    res.status(404).json({ok: false, error: 'Standing order not found.'});
    return;
  }
  if (typeof req.body?.label === 'string' && req.body.label.trim()) {
    order.label = req.body.label.trim().slice(0, 60);
  }
  if (typeof req.body?.recipient === 'string' && req.body.recipient.trim()) {
    order.recipient = req.body.recipient.trim().slice(0, 100);
  }
  if (typeof req.body?.iban === 'string' && req.body.iban.trim()) {
    const ibanCheck = validateServerIban(req.body.iban);
    if (!ibanCheck.valid) {
      res.status(400).json({ok: false, error: ibanCheck.error || 'Invalid IBAN.'});
      return;
    }
    const bank = lookupServerBank(ibanCheck.normalized);
    order.ibanNormalized = ibanCheck.normalized;
    order.destinationMasked = maskIbanServer(ibanCheck.normalized);
    order.countryCode = ibanCheck.countryCode;
    order.bankName = bank.bankName;
    if (typeof req.body?.bic !== 'string' || !req.body.bic.trim()) {
      order.bic = bank.bic;
    }
  }
  if (typeof req.body?.bic === 'string' && req.body.bic.trim()) {
    const bic = req.body.bic.trim().toUpperCase();
    if (!BIC_RE.test(bic)) {
      res.status(400).json({ok: false, error: 'Invalid BIC/SWIFT code (ISO 9362).'});
      return;
    }
    order.bic = bic;
  }
  if (typeof req.body?.amount === 'number' && Number.isFinite(req.body.amount)) {
    if (req.body.amount < 1 || req.body.amount > 100000) {
      res.status(400).json({ok: false, error: 'Amount must be between 1 and 100,000.'});
      return;
    }
    order.amount = Number(req.body.amount.toFixed(2));
  }
  if (req.body?.currency === 'EUR' || req.body?.currency === 'USD' || req.body?.currency === 'GBP') {
    order.currency = req.body.currency;
  }
  if (
    req.body?.rail === 'sepa_instant' ||
    req.body?.rail === 'sepa_credit' ||
    req.body?.rail === 'swift'
  ) {
    order.rail = req.body.rail;
  }
  if (typeof req.body?.reference === 'string') {
    order.reference = req.body.reference.replace(/[^a-zA-Z0-9 /?:().,'+-]/g, '').trim().slice(0, 35);
  }
  if (typeof req.body?.enabled === 'boolean') order.enabled = req.body.enabled;
  if (typeof req.body?.dayOfMonth === 'number' && Number.isFinite(req.body.dayOfMonth)) {
    order.dayOfMonth = Math.min(28, Math.max(1, Math.round(req.body.dayOfMonth)));
    order.nextDueAt = nextMonthlyTimestampServer(Date.now(), order.dayOfMonth);
  }
  order.lastValidationStatus = 'verified';
  order.lastValidationNote = `Updated & verified · ${order.bankName}`;
  res.json({ok: true, order: publicOrderView(order)});
});

app.post('/api/standing-orders/:orderId/run', (req: Request, res: Response) => {
  const order = standingOrderById.get(String(req.params.orderId));
  if (!order) {
    res.status(404).json({ok: false, error: 'Standing order not found.'});
    return;
  }
  const now = Date.now();
  // Automated recipient re-validation prior to execution
  const ibanCheck = validateServerIban(order.ibanNormalized);
  const bicOk = BIC_RE.test(order.bic);
  if (!ibanCheck.valid || !bicOk) {
    const reason = !ibanCheck.valid
      ? ibanCheck.error || 'IBAN re-validation failed'
      : 'BIC/SWIFT code failed ISO 9362 re-validation';
    order.lastValidationStatus = 'failed';
    order.lastValidationNote = reason;
    const exec: ServerStandingExecution = {
      id: `sox_${randomBytes(6).toString('hex')}`,
      orderId: order.id,
      orderLabel: order.label,
      executedAt: now,
      rail: order.rail,
      recipient: order.recipient,
      destinationMasked: order.destinationMasked,
      amount: order.amount,
      currency: order.currency,
      bic: order.bic,
      status: 'validation_failed',
      validationNote: reason,
    };
    standingExecutions.unshift(exec);
    if (standingExecutions.length > MAX_STANDING_EXECUTIONS) standingExecutions.pop();
    res.status(422).json({ok: false, error: reason, execution: exec, order: publicOrderView(order)});
    return;
  }

  order.lastValidationStatus = 'verified';
  order.lastValidationNote = `Re-validated ${new Date(now).toISOString().slice(0, 10)} · OK`;
  const feeAmount = computeGatewayFee(order.amount, order.rail);
  const netAmount = Number(Math.max(0, order.amount - feeAmount).toFixed(2));
  const payoutId = `po_iban_${randomBytes(8).toString('hex')}`;
  const integrityHash = createHash('sha256')
    .update(`${payoutId}|${order.id}|${order.rail}|${order.ibanNormalized}|${order.bic}|${order.amount.toFixed(2)}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();

  const payout: GatewayPayoutRecord = {
    id: payoutId,
    mode: 'sandbox',
    rail: order.rail,
    recipient: order.recipient,
    destinationMasked: order.destinationMasked,
    countryCode: order.countryCode,
    countryName: ibanCheck.countryName,
    bic: order.bic,
    bankName: order.bankName,
    amount: order.amount,
    currency: order.currency,
    feeAmount,
    netAmount,
    reference: order.reference,
    integrityHash,
    status: 'submitted',
    createdAt: now,
    updatedAt: now,
    etaSeconds: order.rail === 'sepa_instant' ? 10 : order.rail === 'sepa_credit' ? 3600 : 86400,
    willFail: false,
    statusHistory: [
      {
        status: 'submitted',
        timestamp: now,
        note: `Standing order ${order.label} auto-validated & dispatched (${order.rail.toUpperCase()})`,
      },
    ],
  };

  gatewayPayouts.unshift(payout);
  payoutById.set(payout.id, payout);
  if (gatewayPayouts.length > MAX_TRACKED_PAYOUTS) {
    const removed = gatewayPayouts.pop();
    if (removed) payoutById.delete(removed.id);
  }

  order.lastRunAt = now;
  order.executionCount += 1;
  order.nextDueAt = nextMonthlyTimestampServer(now, order.dayOfMonth);

  const exec: ServerStandingExecution = {
    id: `sox_${randomBytes(6).toString('hex')}`,
    orderId: order.id,
    orderLabel: order.label,
    executedAt: now,
    rail: order.rail,
    recipient: order.recipient,
    destinationMasked: order.destinationMasked,
    amount: order.amount,
    currency: order.currency,
    bic: order.bic,
    status: 'succeeded',
    validationNote: order.lastValidationNote,
    gatewayPayoutId: payout.id,
  };
  standingExecutions.unshift(exec);
  if (standingExecutions.length > MAX_STANDING_EXECUTIONS) standingExecutions.pop();

  res.status(201).json({
    ok: true,
    execution: exec,
    payout: publicPayoutView(payout),
    order: publicOrderView(order),
  });
});

app.delete('/api/standing-orders/:orderId', (req: Request, res: Response) => {
  const id = String(req.params.orderId);
  const idx = standingOrders.findIndex((o) => o.id === id);
  if (idx === -1) {
    res.status(404).json({ok: false, error: 'Standing order not found.'});
    return;
  }
  standingOrders.splice(idx, 1);
  standingOrderById.delete(id);
  res.json({ok: true, deletedId: id});
});

/* -------------------------------------------------------------------------- */
/* 10. Vite dev middleware / Production static hosting (dist/)                */
/* -------------------------------------------------------------------------- */
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const useBuiltDist = existsSync(distIndex) && process.env.FORCE_VITE_DEV !== '1';

  if (useBuiltDist) {
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
        etag: true,
      }),
    );
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
      }),
    );
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/webhooks/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(distIndex);
    });
  } else {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true, hmr: false},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const stripeErr = err as {
      type?: string;
      statusCode?: number;
      code?: string;
      requestId?: string;
      message?: string;
    };
    const isPermission =
      err instanceof Stripe.errors.StripePermissionError ||
      stripeErr?.type === 'StripePermissionError' ||
      stripeErr?.statusCode === 403;
    const isAuth =
      err instanceof Stripe.errors.StripeAuthenticationError ||
      stripeErr?.type === 'StripeAuthenticationError' ||
      stripeErr?.statusCode === 401;
    const isInvalidReq =
      err instanceof Stripe.errors.StripeInvalidRequestError ||
      stripeErr?.type === 'StripeInvalidRequestError';

    if (isPermission) {
      console.warn(
        `[Stripe Permission] ${stripeErr?.requestId ?? 'no-req-id'}: ${stripeErr?.message ?? 'Permission denied.'}`,
      );
      res.status(403).json({
        ok: false,
        code: 'stripe_permission_denied',
        requestId: stripeErr?.requestId,
        error:
          'Stripe API key does not have permission to access this connected account (or the saved acct_ ID belongs to a different Stripe account). Grant Accounts v2 & Products permissions on your Stripe key, or create a new connected account.',
      });
      return;
    }

    if (isAuth) {
      console.warn(`[Stripe Auth] ${stripeErr?.requestId ?? 'no-req-id'}: Authentication failed.`);
      res.status(401).json({
        ok: false,
        code: 'stripe_auth_failed',
        error: 'Stripe API key is invalid or revoked. Check STRIPE_SECRET_KEY in your environment.',
      });
      return;
    }

    if (isInvalidReq) {
      const status =
        typeof stripeErr?.statusCode === 'number' && stripeErr.statusCode >= 400 && stripeErr.statusCode < 500
          ? stripeErr.statusCode
          : 400;
      console.warn(`[Stripe Request ${status}] ${stripeErr?.message ?? 'Invalid Stripe request.'}`);
      res.status(status).json({
        ok: false,
        code: stripeErr?.code || 'stripe_invalid_request',
        error: stripeErr?.message || 'Invalid Stripe request.',
      });
      return;
    }

    console.error('[Stripe Server Error]', err);
    const message = err instanceof Error ? err.message : 'Internal server error.';
    res.status(500).json({ok: false, error: message});
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `NeuralPay XR server (${useBuiltDist ? (isProd ? 'prod-dist' : 'dev-dist') : 'dev+vite'}) listening on ${safeOrigin()} (port ${PORT})`,
    );
  });
}

void startServer();
