// Paysera Checkout (Modern API) webhook. Verifies X-Paysera-Signature (hex HMAC-SHA256 of the raw body, keyed with the client secret),
// then reads the order back from the Paysera API and marks the voucher paid when the order is fully paid.
// Answers 2xx once handled (other codes make Paysera retry; 401 stops retries).
// Secrets: PAYSERA_CLIENT_ID, PAYSERA_CLIENT_SECRET. Deploy with JWT verification OFF.
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.paysera.com';
const ok = () => new Response('OK');

async function token() {
  const r = await fetch(`${API}/auth/realms/Paysera/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: Deno.env.get('PAYSERA_CLIENT_ID')!, client_secret: Deno.env.get('PAYSERA_CLIENT_SECRET')! }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`paysera token ${r.status}`);
  return j.access_token as string;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  const body = await req.text();
  const secret = Deno.env.get('PAYSERA_CLIENT_SECRET') || '';
  const got = Buffer.from(req.headers.get('x-paysera-signature') || '');
  const want = Buffer.from(createHmac('sha256', secret).update(body).digest('hex'));
  if (!secret || got.length !== want.length || !timingSafeEqual(got, want)) return new Response('invalid signature', { status: 401 });

  let ev: { event?: { type?: string; name?: string }; order?: { paysera_order_id?: string } };
  try { ev = JSON.parse(body); } catch { return ok(); }
  const id = ev.order?.paysera_order_id;
  if (!id) return ok();
  try {
    // Trust the order as Paysera reports it now, not the webhook body.
    const r = await fetch(`${API}/merchant-order/integration/v1/orders/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${await token()}` } });
    if (!r.ok) throw new Error(`get order ${r.status} ${await r.text()}`);
    const o = await r.json();
    const amount = Number(o.amount), paid = Number(o.amount_paid) - Number(o.tip_amount || 0);
    if (!(o.status === 'paid' || (amount > 0 && paid >= amount))) return ok();
    if (o.currency !== 'EUR' || !o.reference) { console.error('unexpected order', id, o.currency, o.reference); return ok(); }
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const m = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/kp_mark_paid`, {
      method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_code: o.reference, p_session: id, p_cents: amount, p_provider: 'paysera' }),
    });
    if (!m.ok) throw new Error(`mark_paid ${o.reference}: ${await m.text()}`);
    return ok();
  } catch (e) {
    console.error('paysera-callback', id, String(e));
    return new Response('retry', { status: 500 });
  }
});
