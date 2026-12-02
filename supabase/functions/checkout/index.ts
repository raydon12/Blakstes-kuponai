// Builds a Paysera Checkout payment link for an online voucher order (status "unpaid").
// Secrets: PAYSERA_PROJECT_ID, PAYSERA_PASSWORD, SITE_URL; optional PAYSERA_TEST=1 (test payments).
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided by Supabase. Deploy with JWT verification OFF.
import { createHash } from 'node:crypto';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'content-type': 'application/json' } });

async function rpc(fn: string, args: Record<string, unknown>) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${fn}: ${await r.text()}`);
  return r.json();
}

// Paysera: data = URL-safe base64 of the query string, sign = md5(data + project password).
const b64url = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\//g, '_').replace(/\+/g, '-');
const LANGS: Record<string, string> = { lt: 'LIT', ru: 'RUS', en: 'ENG' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  try {
    const project = Deno.env.get('PAYSERA_PROJECT_ID'), password = Deno.env.get('PAYSERA_PASSWORD');
    if (!project || !password) { console.error('paysera secrets missing'); return json({ error: 'not_configured' }, 503); }
    const { code, lang } = await req.json();
    const v = await rpc('kp_pay_info', { p_code: String(code || '') });
    if (!v) return json({ error: 'not_found' }, 404);
    if (v.source !== 'online' || v.status !== 'unpaid') return json({ error: 'not_payable' }, 409);
    const site = (Deno.env.get('SITE_URL') || 'https://blakstes-kuponai.vercel.app').replace(/\/$/, '');
    const p = new URLSearchParams({
      projectid: project,
      orderid: v.code,
      amount: String(Math.round(v.amount * 100)),
      currency: 'EUR',
      country: 'LT',
      lang: LANGS[lang] || 'LIT',
      paytext: 'Dovanų kuponas [order_nr] ([site_name])',
      accepturl: `${site}/?paid=${encodeURIComponent(v.code)}`,
      cancelurl: `${site}/?cancelled=${encodeURIComponent(v.code)}`,
      callbackurl: `${Deno.env.get('SUPABASE_URL')}/functions/v1/paysera-callback`,
      version: '1.6',
    });
    if (v.email) p.set('p_email', v.email);
    if (Deno.env.get('PAYSERA_TEST') === '1') p.set('test', '1');
    const data = b64url(p.toString());
    const sign = createHash('md5').update(data + password).digest('hex');
    return json({ url: `https://www.paysera.com/pay/?data=${encodeURIComponent(data)}&sign=${sign}` });
  } catch (e) {
    console.error(e);
    return json({ error: 'server' }, 500);
  }
});
