// Starts a Paysera Checkout (Modern API) payment for an online voucher order (status "unpaid"):
// OAuth2 token -> create order -> create payment link -> the site redirects the buyer to payment_URL.
// Secrets: PAYSERA_CLIENT_ID, PAYSERA_CLIENT_SECRET (project settings > Integrations), SITE_URL.
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided by Supabase. Deploy with JWT verification OFF.
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'content-type': 'application/json' } });
const API = 'https://api.paysera.com';

async function rpc(fn: string, args: Record<string, unknown>) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${fn}: ${await r.text()}`);
  return r.json();
}

// Access tokens live 1 hour; keep one per instance and renew a minute early.
let tok: { v: string; until: number } | null = null;
async function token() {
  if (tok && Date.now() < tok.until) return tok.v;
  const r = await fetch(`${API}/auth/realms/Paysera/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: Deno.env.get('PAYSERA_CLIENT_ID')!, client_secret: Deno.env.get('PAYSERA_CLIENT_SECRET')! }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`paysera token ${r.status} ${JSON.stringify(j)}`);
  tok = { v: j.access_token, until: Date.now() + (Number(j.expires_in || 3600) - 60) * 1000 };
  return tok.v;
}
async function paysera(path: string, body: unknown) {
  const r = await fetch(API + path, {
    method: 'POST', headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`paysera ${path} ${r.status} ${JSON.stringify(j)}`);
  return j;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  try {
    if (!Deno.env.get('PAYSERA_CLIENT_ID') || !Deno.env.get('PAYSERA_CLIENT_SECRET')) { console.error('paysera secrets missing'); return json({ error: 'not_configured' }, 503); }
    const { code, lang } = await req.json();
    const v = await rpc('kp_pay_info', { p_code: String(code || '') });
    if (!v) return json({ error: 'not_found' }, 404);
    if (v.source !== 'online' || v.status !== 'unpaid') return json({ error: 'not_payable' }, 409);
    const site = (Deno.env.get('SITE_URL') || 'https://grinlashes.lt').replace(/\/$/, '');
    const cents = Math.round(v.amount * 100);
    const order = await paysera('/merchant-order/integration/v1/orders', {
      purchase: { reference: v.code, amount: cents, currency: 'EUR' },
      redirect_urls: {
        success_url: `${site}/?paid=${encodeURIComponent(v.code)}`,
        failure_url: `${site}/?cancelled=${encodeURIComponent(v.code)}`,
        callback_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/paysera-callback`,
      },
      metadata: { platform: 'grinlashes-kuponai', platform_version: '1' },
    });
    const link = await paysera('/checkout-payment-link/integration/v1/payment-links', {
      order_id: order.order_id,
      name: `Dovanų kuponas ${v.code} ${Date.now()}`,
      lifetime: 3600,
      experience: { language: ['lt', 'ru', 'en'].includes(lang) ? lang : 'lt' },
      purchase: { amount: cents },
      ...(v.email ? { payer_information: { email: v.email } } : {}),
    });
    if (!link.payment_URL) throw new Error(`no payment_URL ${JSON.stringify(link)}`);
    return json({ url: link.payment_URL });
  } catch (e) {
    console.error(e);
    return json({ error: 'server' }, 500);
  }
});
