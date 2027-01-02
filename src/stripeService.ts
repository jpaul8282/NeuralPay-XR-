/**
 * Browser client for NeuralPay XR's server-side Stripe Connect v2 endpoints (/api/stripe/*).
 * Private keys stay exclusively on the Express backend — never in client bundles.
 */

export const DEFAULT_STRIPE_EMAIL = 'joeyaleskantelt1@gmail.com';
export const DEFAULT_STRIPE_LABEL = 'Stripe Connect (Joey)';

export interface StripeBackendStatus {
  reachable: boolean;
  configured: boolean;
  hasPriceId: boolean;
  country: string;
  currency: string;
  defaultEmail: string;
}

export interface StripeAccountSummary {
  id: string;
  displayName: string;
  email: string;
  cardPaymentsActive: boolean;
  cardPaymentsStatus?: string;
  requirementsStatus: string;
  requirementsComplete?: boolean;
}

export interface StripeValidationResult {
  valid: boolean;
  kind: 'email' | 'account_id' | 'invalid';
  normalized: string;
  message: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ACCOUNT_ID_RE = /^acct_[A-Za-z0-9]+$/;

export function validateStripeDestination(raw: string): StripeValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      kind: 'invalid',
      normalized: '',
      message: `Enter Stripe email (${DEFAULT_STRIPE_EMAIL}) or acct_... ID`,
    };
  }
  if (ACCOUNT_ID_RE.test(trimmed)) {
    return {
      valid: true,
      kind: 'account_id',
      normalized: trimmed,
      message: 'Valid Stripe Connect v2 Account ID',
    };
  }
  if (EMAIL_RE.test(trimmed)) {
    return {
      valid: true,
      kind: 'email',
      normalized: trimmed.toLowerCase(),
      message: 'Valid Stripe Connect destination email',
    };
  }
  return {
    valid: false,
    kind: 'invalid',
    normalized: trimmed,
    message: 'Enter a valid email or acct_... Stripe account ID',
  };
}

export async function fetchStripeBackendStatus(): Promise<StripeBackendStatus> {
  try {
    const res = await fetch('/api/stripe/status', {
      headers: {Accept: 'application/json'},
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      throw new Error('Stripe API proxy unavailable');
    }
    const data = (await res.json()) as Partial<StripeBackendStatus>;
    return {
      reachable: true,
      configured: Boolean(data.configured),
      hasPriceId: Boolean(data.hasPriceId),
      country: typeof data.country === 'string' ? data.country : 'us',
      currency: typeof data.currency === 'string' ? data.currency : 'usd',
      defaultEmail:
        typeof data.defaultEmail === 'string' ? data.defaultEmail : DEFAULT_STRIPE_EMAIL,
    };
  } catch {
    return {
      reachable: false,
      configured: false,
      hasPriceId: false,
      country: 'us',
      currency: 'usd',
      defaultEmail: DEFAULT_STRIPE_EMAIL,
    };
  }
}

export async function createStripeConnectedAccount(params: {
  name: string;
  email: string;
  country?: string;
}): Promise<{ok: boolean; account?: StripeAccountSummary; error?: string}> {
  try {
    const res = await fetch('/api/stripe/accounts', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      account?: StripeAccountSummary;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.account) {
      return {ok: false, error: data.error || 'Could not create Stripe connected account.'};
    }
    return {ok: true, account: data.account};
  } catch {
    return {
      ok: false,
      error: 'Start the Stripe server (`bun start` or `node server.ts`) with STRIPE_SECRET_KEY in .env.',
    };
  }
}

export async function retrieveStripeConnectedAccount(
  accountId: string,
): Promise<{ok: boolean; account?: StripeAccountSummary; error?: string}> {
  if (!ACCOUNT_ID_RE.test(accountId)) {
    return {ok: false, error: 'Invalid Stripe account ID format.'};
  }
  try {
    const res = await fetch(`/api/stripe/accounts/${encodeURIComponent(accountId)}`, {
      headers: {Accept: 'application/json'},
    });
    const data = (await res.json()) as {
      ok?: boolean;
      account?: StripeAccountSummary;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.account) {
      return {ok: false, error: data.error || 'Could not retrieve Stripe account status.'};
    }
    return {ok: true, account: data.account};
  } catch {
    return {
      ok: false,
      error: 'Stripe server unreachable. Ensure server.ts is running with .env configured.',
    };
  }
}

export async function requestStripeOnboardingLink(
  accountId: string,
): Promise<{ok: boolean; url?: string; error?: string}> {
  if (!ACCOUNT_ID_RE.test(accountId)) {
    return {ok: false, error: 'Create or link an acct_... account first.'};
  }
  try {
    const res = await fetch(`/api/stripe/accounts/${encodeURIComponent(accountId)}/onboard`, {
      method: 'POST',
      headers: {Accept: 'application/json'},
    });
    const data = (await res.json()) as {ok?: boolean; url?: string; error?: string};
    if (!res.ok || !data.ok || !data.url) {
      return {ok: false, error: data.error || 'Could not generate onboarding link.'};
    }
    return {ok: true, url: data.url};
  } catch {
    return {ok: false, error: 'Stripe server unreachable.'};
  }
}

export async function requestStripePortalOrSubscribe(
  accountId: string,
  action: 'subscribe' | 'portal',
): Promise<{ok: boolean; url?: string; client_secret?: string; sessionId?: string; error?: string}> {
  if (!ACCOUNT_ID_RE.test(accountId)) {
    return {ok: false, error: 'Create or link an acct_... account first.'};
  }
  try {
    const res = await fetch(`/api/stripe/accounts/${encodeURIComponent(accountId)}/${action}`, {
      method: 'POST',
      headers: {Accept: 'application/json'},
    });
    const data = (await res.json()) as {
      ok?: boolean;
      url?: string;
      client_secret?: string;
      sessionId?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || (!data.url && !data.client_secret)) {
      return {ok: false, error: data.error || `Could not open Stripe ${action} session.`};
    }
    return {ok: true, url: data.url, client_secret: data.client_secret, sessionId: data.sessionId};
  } catch {
    return {ok: false, error: 'Stripe server unreachable.'};
  }
}

export interface StripeProduct {
  id: string;
  name: string;
  description: string;
  unitAmount: number;
  currency: string;
  isPreview?: boolean;
}

export async function listStripeProducts(
  accountId: string,
): Promise<{ok: boolean; products?: StripeProduct[]; error?: string}> {
  if (!ACCOUNT_ID_RE.test(accountId)) {
    return {ok: false, error: 'Create or link an acct_... account first.'};
  }
  try {
    const res = await fetch(`/api/stripe/accounts/${encodeURIComponent(accountId)}/products`, {
      headers: {Accept: 'application/json'},
    });
    const data = (await res.json()) as {
      ok?: boolean;
      products?: StripeProduct[];
      error?: string;
    };
    if (!res.ok || !data.ok || !Array.isArray(data.products)) {
      return {ok: false, error: data.error || 'Could not load Stripe products.'};
    }
    return {ok: true, products: data.products};
  } catch {
    return {ok: false, error: 'Stripe server unreachable.'};
  }
}

export async function createStripeProduct(
  accountId: string,
  params: {name: string; description?: string; price: number},
): Promise<{ok: boolean; product?: StripeProduct; error?: string}> {
  if (!ACCOUNT_ID_RE.test(accountId)) {
    return {ok: false, error: 'Create or link an acct_... account first.'};
  }
  try {
    const res = await fetch(`/api/stripe/accounts/${encodeURIComponent(accountId)}/products`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      productId?: string;
      name?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.productId) {
      return {ok: false, error: data.error || 'Could not create Stripe product.'};
    }
    return {
      ok: true,
      product: {
        id: data.productId,
        name: data.name || params.name,
        description: params.description || '',
        unitAmount: Math.round(params.price * 100),
        currency: 'usd',
      },
    };
  } catch {
    return {ok: false, error: 'Stripe server unreachable.'};
  }
}

export async function createStripeCheckout(
  accountId: string,
  productId: string,
): Promise<{ok: boolean; client_secret?: string; sessionId?: string; error?: string}> {
  if (!ACCOUNT_ID_RE.test(accountId)) {
    return {ok: false, error: 'Create or link an acct_... account first.'};
  }
  if (!productId || productId.length > 120) {
    return {ok: false, error: 'Invalid Stripe product ID.'};
  }
  try {
    const res = await fetch(`/api/stripe/accounts/${encodeURIComponent(accountId)}/checkout`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify({productId}),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      client_secret?: string;
      sessionId?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.client_secret) {
      return {ok: false, error: data.error || 'Could not create Stripe Checkout session.'};
    }
    return {ok: true, client_secret: data.client_secret, sessionId: data.sessionId};
  } catch {
    return {ok: false, error: 'Stripe server unreachable.'};
  }
}

interface DahliaCheckoutForm {
  mount: (selector: string) => void;
  unmount?: () => void;
  destroy?: () => void;
  on: (event: 'confirm', handler: (event: unknown) => void | Promise<void>) => void;
}

interface DahliaLoadActionsResult {
  type: 'success' | 'error';
  actions?: {
    confirm: (params: {formConfirmEvent: unknown}) => Promise<unknown>;
  };
}

interface DahliaCheckoutInstance {
  createForm: (options: {layout: 'expanded' | 'compact'}) => DahliaCheckoutForm;
  loadActions: () => Promise<DahliaLoadActionsResult>;
}

interface DahliaStripeInstance {
  initCheckoutFormSdk: (options: {
    clientSecret: string | Promise<string>;
    appearance: Record<string, unknown>;
  }) => DahliaCheckoutInstance;
}

declare global {
  interface Window {
    Stripe?: (
      publishableKey: string,
      options?: {stripeAccount?: string},
    ) => DahliaStripeInstance;
  }
  interface ImportMetaEnv {
    readonly VITE_STRIPE_PUBLISHABLE_KEY?: string;
  }
  interface ImportMeta {
    readonly env?: ImportMetaEnv;
  }
}

const CHECKOUT_FORM_APPEARANCE = {
  theme: 'stripe',
  labels: 'auto',
  inputs: 'spaced',
  variables: {
    borderRadius: '4px',
    colorBackground: '#ffffff',
    colorDanger: '#df1b41',
    colorPrimary: '#0570de',
    colorSuccess: '#00c853',
    colorText: '#30313d',
    fontFamily: 'default',
    fontSizeBase: '16px',
    spacingUnit: '4px',
  },
};

let activeCheckoutForm: DahliaCheckoutForm | null = null;
let closeBtnWired = false;

export function closeEmbeddedCheckoutForm(): void {
  if (activeCheckoutForm) {
    try {
      activeCheckoutForm.unmount?.();
      activeCheckoutForm.destroy?.();
    } catch {
      // Ignore teardown errors if the iframe was already detached.
    }
    activeCheckoutForm = null;
  }
  const container = document.getElementById('checkout-form');
  if (container) {
    container.replaceChildren();
  }
  const overlay = document.getElementById('checkout-form-overlay');
  if (overlay) {
    overlay.hidden = true;
  }
}

export async function mountEmbeddedCheckoutForm(
  clientSecret: string,
  options?: {stripeAccountId?: string; title?: string},
): Promise<{ok: boolean; error?: string}> {
  const publishableKey = String(import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY || '').trim();
  if (!publishableKey || publishableKey.includes('REPLACE_ME')) {
    return {
      ok: false,
      error: 'Set VITE_STRIPE_PUBLISHABLE_KEY in .env to render the embedded Stripe Checkout form.',
    };
  }
  if (typeof window.Stripe !== 'function') {
    return {
      ok: false,
      error: 'Stripe.js (dahlia) failed to load. Check network access to https://js.stripe.com/dahlia/stripe.js.',
    };
  }

  const overlay = document.getElementById('checkout-form-overlay');
  const container = document.getElementById('checkout-form');
  const titleEl = document.getElementById('checkout-form-title');
  const closeBtn = document.getElementById('checkout-form-close');
  if (!overlay || !container) {
    return {ok: false, error: 'Missing #checkout-form container in index.html.'};
  }

  closeEmbeddedCheckoutForm();

  if (!closeBtnWired && closeBtn) {
    closeBtnWired = true;
    closeBtn.addEventListener('click', () => closeEmbeddedCheckoutForm());
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeEmbeddedCheckoutForm();
    });
  }

  if (titleEl) {
    titleEl.textContent = options?.title ? `Checkout — ${options.title}` : 'Checkout';
  }
  overlay.hidden = false;

  try {
    const stripe = window.Stripe(
      publishableKey,
      options?.stripeAccountId ? {stripeAccount: options.stripeAccountId} : undefined,
    );
    const checkout = stripe.initCheckoutFormSdk({
      clientSecret,
      appearance: CHECKOUT_FORM_APPEARANCE,
    });
    const form = checkout.createForm({layout: 'expanded'});
    activeCheckoutForm = form;
    form.mount('#checkout-form');

    const loadActionsResult = await checkout.loadActions();
    if (loadActionsResult.type === 'success' && loadActionsResult.actions) {
      const {actions} = loadActionsResult;
      form.on('confirm', async (event) => {
        try {
          await actions.confirm({formConfirmEvent: event});
        } catch (error) {
          console.error('Payment confirmation error:', error);
        }
      });
    }
    return {ok: true};
  } catch (err) {
    closeEmbeddedCheckoutForm();
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not mount embedded Stripe Checkout form.',
    };
  }
}


