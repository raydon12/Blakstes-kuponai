// Paysera callback: marks the voucher paid when Paysera reports a successful payment (status 1).
// Paysera calls this URL with data + ss1 (GET by default, POST if switched in the project settings) and expects the body "OK".
// Secrets: PAYSERA_PROJECT_ID, PAYSERA_PASSWORD; optional PAYSERA_TEST=1 to accept test payments. Deploy with JWT verification OFF.
import { createHash } from 'node:crypto';

const ok = () => new Response('OK', { headers: { 'content-type': 'text/plain' } });
const fromB64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

Deno.serve(async (req) => {
  const url = new URL(req.url);
  let q = url.searchParams;
  if (req.method === 'POST') {
    const body = await req.text();
    const form = new URLSearchParams(body);
    if (form.get('data')) q = form;
  }
  const data = q.get('data') || '', ss1 = q.get('ss1') || '';
  const password = Deno.env.get('PAYSERA_PASSWORD') || '';
  if (!data || !password || createHash('md5').update(data + password).digest('hex') !== ss1) {
    return new Response('bad signature', { status: 400 });
  }
  const p = new URLSearchParams(fromB64url(data));
  if (p.get('projectid') !== Deno.env.get('PAYSERA_PROJECT_ID')) return new Response('wrong project', { status: 400 });
  if (p.get('test') === '1' && Deno.env.get('PAYSERA_TEST') !== '1') { console.warn('test payment ignored', p.get('orderid')); return ok(); }
  // 1 = paid. 0 / 2 / 3 (not paid, accepted but not executed, extra payer info) only need an acknowledgement.
  if (p.get('status') !== '1') return ok();
  if ((p.get('currency') || 'EUR') !== 'EUR') { console.error('currency', p.get('currency')); return new Response('currency', { status: 400 }); }
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/kp_mark_paid`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ p_code: p.get('orderid'), p_session: p.get('requestid') || '', p_cents: Number(p.get('amount')), p_provider: 'paysera' }),
  });
  if (!r.ok) { console.error('mark_paid', p.get('orderid'), await r.text()); return new Response('db error', { status: 500 }); }
  return ok();
});
