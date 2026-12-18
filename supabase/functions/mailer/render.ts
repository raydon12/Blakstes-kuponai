// Voucher PDF and email texts. Pure functions: no network, no Deno APIs, so they can be tested with Node too.
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import qrcode from 'qrcode-generator';

export type Voucher = {
  code: string; title?: string; amount: number; balance?: number; status?: string; recipient?: string; from?: string; message?: string;
  design?: string; buyerEmail?: string; validUntil?: string; createdAt?: string; lang?: string; source?: string;
  delivery?: { mode?: string; email?: string; date?: string } | null;
  payMethod?: string; soldBy?: string; redemptions?: { amount: number; at?: string; note?: string; by?: string }[];
};
export type Fonts = Record<'anton' | 'bodoni' | 'bodoniItalic' | 'mono' | 'serifFallback', Uint8Array>;
export type Ctx = { site: string; salon: string; master: string; address?: string; booking: string; instagram: string; contact: string };
export type Mail = { subject: string; html: string; text: string; attach?: boolean };

// Same palettes as the site: [from, to, text, amount].
const DESIGNS: Record<string, string[]> = {
  noir: ['#2a2524', '#0b0a0a', '#f3eee9', '#f2b9cc'], blush: ['#f6c9d8', '#d98ba6', '#2a1219', '#2a1219'],
  bone: ['#f6f2ed', '#d9cfc5', '#151313', '#151313'], mocha: ['#6e5e57', '#2e2522', '#f3eee9', '#f3eee9'],
};
const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const mix = (a: string, b: string, t: number) => {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return rgb(...([0, 1, 2].map((i) => (p(a, i) * (1 - t) + p(b, i) * t) / 255) as [number, number, number]));
};

export const money = (n: number) => {
  const v = Math.round(Number(n) * 100) / 100;
  return (Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', ',')) + ' €';
};
const MONTHS = {
  lt: ['sausio', 'vasario', 'kovo', 'balandžio', 'gegužės', 'birželio', 'liepos', 'rugpjūčio', 'rugsėjo', 'spalio', 'lapkričio', 'gruodžio'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
};
export const fmtDate = (iso: string | undefined, lang: string) => {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return lang === 'ru' ? `${d} ${MONTHS.ru[m - 1]} ${y} г.` : lang === 'en' ? `${d} ${MONTHS.en[m - 1]} ${y}` : `${y} m. ${MONTHS.lt[m - 1]} ${d} d.`;
};
const langOf = (l?: string) => (l === 'ru' || l === 'en' ? l : 'lt');
export const qrUrl = (ctx: Ctx, code: string) => `${ctx.site}/#admin/${code}`;
export const checkUrl = (ctx: Ctx, code: string) => `${ctx.site}/?kodas=${encodeURIComponent(code)}#check`;

/* ---------------- PDF ---------------- */
const PDF_TEXT = {
  lt: { title: 'Dovanų kuponas', valid: 'Galioja iki', forWhom: 'Kam', from: 'Nuo', code: 'Kodas', addr: 'Adresas', book: 'Registracija', site: 'Svetainė',
    how: 'Kaip panaudoti', steps: [['Užsiregistruokite', 'Pasirinkite procedūrą ir laiką per Treatwell arba Instagram.'], ['Parodykite kuponą', 'Vizito metu parodykite QR kodą arba pasakykite kupono kodą meistrei.'], ['Naudokite dalimis', 'Nepanaudotas likutis lieka kupone iki galiojimo pabaigos.']],
    terms: 'Kuponas nekeičiamas į grynuosius pinigus, jo galiojimas nepratęsiamas. Likutį galite patikrinti svetainėje.', gift: 'Dovana jums' },
  ru: { title: 'Подарочный сертификат', valid: 'Действует до', forWhom: 'Кому', from: 'От', code: 'Код', addr: 'Адрес', book: 'Запись', site: 'Сайт',
    how: 'Как воспользоваться', steps: [['Запишитесь', 'Выберите процедуру и время через Treatwell или Instagram.'], ['Покажите сертификат', 'На визите покажите QR-код или назовите код сертификата мастеру.'], ['Используйте частями', 'Неиспользованный остаток сохраняется до конца срока действия.']],
    terms: 'Сертификат не обменивается на наличные, срок действия не продлевается. Остаток можно проверить на сайте.', gift: 'Подарок для вас' },
  en: { title: 'Gift voucher', valid: 'Valid until', forWhom: 'To', from: 'From', code: 'Code', addr: 'Address', book: 'Booking', site: 'Website',
    how: 'How to use it', steps: [['Book a visit', 'Choose a treatment and time on Treatwell or Instagram.'], ['Show the voucher', 'At your visit, show the QR code or tell the voucher code to the master.'], ['Use it in parts', 'Any unused balance stays on the voucher until it expires.']],
    terms: 'The voucher cannot be exchanged for cash and its validity cannot be extended. Check the balance on the website.', gift: 'A gift for you' },
};

export async function voucherPdf(v: Voucher, fonts: Fonts, ctx: Ctx): Promise<Uint8Array> {
  const lang = langOf(v.lang);
  const L = PDF_TEXT[lang];
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${L.title} ${v.code}`); doc.setAuthor(ctx.salon); doc.setCreator(ctx.salon); doc.setProducer(ctx.salon);
  const F = {
    anton: await doc.embedFont(fonts.anton, { subset: true }),
    bodoni: await doc.embedFont(fonts.bodoni, { subset: true }),
    italic: await doc.embedFont(fonts.bodoniItalic, { subset: true }),
    mono: await doc.embedFont(fonts.mono, { subset: true }),
    fb: await doc.embedFont(fonts.serifFallback, { subset: true }),
  };
  type Font = typeof F.italic;
  // Bodoni and Space Mono have no Cyrillic: use the fallback serif for any text they cannot draw.
  const sets = new Map<unknown, Set<number>>();
  const can = (font: Font, s: string) => {
    if (!sets.has(font)) sets.set(font, new Set(font.getCharacterSet()));
    const cs = sets.get(font)!;
    return [...s].every((ch) => ch === ' ' || cs.has(ch.codePointAt(0)!));
  };
  const pick = (font: Font, s: string) => (can(font, s) ? font : F.fb);

  const W = 595.28, H = 841.89, page = doc.addPage([W, H]);
  const D = DESIGNS[v.design || 'noir'] || DESIGNS.noir;
  type Color = ReturnType<typeof rgb>;
  const paper = hex('#f7f2ec'), dark = hex('#1b1716'), grey = hex('#7a706b'), line = hex('#d9cdc3'), rose = hex('#c27a93');

  const spaced = (txt: string, x: number, y: number, size: number, font: Font, color: Color, spacing: number, opacity = 1) => {
    let xx = x;
    for (const c of txt) { page.drawText(c, { x: xx, y, size, font, color, opacity }); xx += font.widthOfTextAtSize(c, size) + spacing; }
    return xx - x;
  };
  const spacedWidth = (txt: string, size: number, font: Font, spacing: number) => [...txt].reduce((a, c) => a + font.widthOfTextAtSize(c, size) + spacing, 0) - spacing;
  const centerSpaced = (txt: string, y: number, size: number, font: Font, color: Color, spacing: number, opacity = 1) =>
    spaced(txt, (W - spacedWidth(txt, size, font, spacing)) / 2, y, size, font, color, spacing, opacity);
  const centerText = (txt: string, y: number, size: number, font: Font, color: Color, x0 = 0, w = W) =>
    page.drawText(txt, { x: x0 + (w - font.widthOfTextAtSize(txt, size)) / 2, y, size, font, color });
  const diamond = (x: number, y: number, r: number, color: Color) =>
    page.drawSvgPath(`M 0 ${-r} L ${r} 0 L 0 ${r} L ${-r} 0 Z`, { x, y, color });
  const rule = (y: number, half: number, color: Color) => {
    page.drawLine({ start: { x: W / 2 - half, y }, end: { x: W / 2 - 8, y }, thickness: 0.5, color });
    page.drawLine({ start: { x: W / 2 + 8, y }, end: { x: W / 2 + half, y }, thickness: 0.5, color });
    diamond(W / 2, y, 2.6, color);
  };
  const roundRect = (x: number, y: number, w: number, h: number, r: number, opts: Record<string, unknown>) =>
    page.drawSvgPath(`M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`, { x, y: y + h, ...opts });

  // paper
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: paper });

  // header
  const salon = ctx.salon.toUpperCase(), sub = ctx.master.toUpperCase();
  centerText(L.gift, H - 70, 26, pick(F.italic, L.gift), dark);
  rule(H - 88, 60, rose);

  // card
  const cx = 48, cw = W - 96, ch = cw * 988 / 1600, cy = H - 112 - ch;
  for (let i = 1; i <= 6; i++) page.drawRectangle({ x: cx - i + 1.5, y: cy - i - 1, width: cw + 2 * i - 3, height: ch + 2 * i - 1, color: dark, opacity: 0.018 });
  const steps = 80;
  for (let i = 0; i < steps; i++) {
    page.drawRectangle({ x: cx, y: cy + ch - (i + 1) * ch / steps, width: cw, height: ch / steps + 0.6, color: mix(D[0], D[1], i / (steps - 1)) });
  }
  const ink = hex(D[2]), accent = hex(D[3]);
  page.drawRectangle({ x: cx + 10, y: cy + 10, width: cw - 20, height: ch - 20, borderColor: ink, borderWidth: 0.7, opacity: 0, borderOpacity: 0.35 });
  page.drawRectangle({ x: cx + 14, y: cy + 14, width: cw - 28, height: ch - 28, borderColor: ink, borderWidth: 0.35, opacity: 0, borderOpacity: 0.18 });
  // corner ticks
  for (const [px, py, sx, sy] of [[cx + 10, cy + 10, 1, 1], [cx + cw - 10, cy + 10, -1, 1], [cx + 10, cy + ch - 10, 1, -1], [cx + cw - 10, cy + ch - 10, -1, -1]]) {
    page.drawLine({ start: { x: px, y: py }, end: { x: px + 16 * sx, y: py }, thickness: 1.4, color: accent });
    page.drawLine({ start: { x: px, y: py }, end: { x: px, y: py + 16 * sy }, thickness: 1.4, color: accent });
  }
  const s = cw / 1600;
  const X = (px: number) => cx + px * s, Y = (px: number) => cy + ch - px * s;

  spaced(salon, X(96), Y(146), 44 * s, pick(F.bodoni, salon), ink, 8 * s);
  spaced(sub, X(96), Y(186), 19 * s, pick(F.mono, sub), ink, 7 * s, 0.65);
  if (ctx.address) {
    const a = ctx.address, i = a.indexOf(', '), al = (i > 0 ? [a.slice(0, i), a.slice(i + 2)] : [a]).map((l) => l.toUpperCase());
    al.forEach((l, k) => { const f = pick(F.mono, l), sz = 19 * s; spaced(l, X(1600 - 96) - spacedWidth(l, sz, f, 4 * s), Y(128 + k * 32), sz, f, ink, 4 * s, 0.65); });
  }

  // title + amount
  const title = v.source === 'online' || !v.title ? L.title : v.title;
  const tf = pick(F.italic, title), tSize = 74 * s;
  const lines: string[] = []; let ln = '';
  for (const w of title.split(' ')) { if (ln && tf.widthOfTextAtSize(ln + w, tSize) > 720 * s) { lines.push(ln.trim()); ln = ''; } ln += w + ' '; }
  lines.push(ln.trim());
  const shown = lines.slice(0, 3), tTop = 400 - (shown.length - 1) * 42;
  shown.forEach((l, i) => page.drawText(l, { x: X(96), y: Y(tTop + i * 84), size: tSize, font: tf, color: ink }));
  const ruleY = Y(tTop + (shown.length - 1) * 84 + 52);
  page.drawLine({ start: { x: X(96), y: ruleY }, end: { x: X(96 + 150), y: ruleY }, thickness: 1, color: accent });
  diamond(X(96 + 168), ruleY, 2, accent);

  const amt = money(v.amount);
  let amtSize = 200 * s; while (F.anton.widthOfTextAtSize(amt, amtSize) > 640 * s) amtSize -= 1;
  page.drawText(amt, { x: X(1600 - 96) - F.anton.widthOfTextAtSize(amt, amtSize), y: Y(500), size: amtSize, font: F.anton, color: accent });

  // bottom-left: message, to / from, validity
  let by = 988 - 70;
  const meta = (txt: string, op = 0.8) => {
    const f = pick(F.mono, txt); let size = 22 * s;
    while (spacedWidth(txt, size, f, 4 * s) > 900 * s && size > 6) size -= 0.5;
    spaced(txt, X(96), Y(by), size, f, ink, 4 * s, op); by -= 38;
  };
  meta(`${L.valid}: ${fmtDate(v.validUntil, lang)}`.toUpperCase(), 0.75);
  if (v.from) meta(`${L.from}: ${v.from}`.toUpperCase());
  if (v.recipient) meta(`${L.forWhom}: ${v.recipient}`.toUpperCase());
  if (v.message) {
    const m = String(v.message), msg = '“' + m.slice(0, 80) + (m.length > 80 ? '…' : '') + '”';
    const mf = pick(F.italic, msg); let size = 38 * s;
    while (mf.widthOfTextAtSize(msg, size) > 900 * s && size > 8) size -= 0.5;
    page.drawText(msg, { x: X(96), y: Y(by - 6), size, font: mf, color: ink, opacity: 0.92 });
  }

  // QR
  const q = qrcode(0, 'M'); q.addData(qrUrl(ctx, v.code)); q.make();
  const n = q.getModuleCount(), size = 240 * s, pad = 13 * s, qx = X(1600 - 96) - size, qy = Y(988 - 142);
  roundRect(qx, qy, size, size, 5, { color: rgb(1, 1, 1) });
  const cell = (size - pad * 2) / n;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (q.isDark(r, c)) page.drawRectangle({ x: qx + pad + c * cell, y: qy + size - pad - (r + 1) * cell, width: cell + 0.05, height: cell + 0.05, color: rgb(0, 0, 0) });
  }
  const codeSize = 26 * s, cwid = spacedWidth(v.code, codeSize, F.mono, 5 * s);
  spaced(v.code, X(1600 - 96) - cwid, Y(988 - 80), codeSize, F.mono, ink, 5 * s);

  // how to use
  let y = cy - 46;
  centerText(L.how, y, 20, pick(F.italic, L.how), dark);
  rule(y - 16, 40, rose);
  y -= 44;
  const colW = (cw - 40) / 3;
  L.steps.forEach(([head, body], i) => {
    const x0 = cx + i * (colW + 20), num = String(i + 1).padStart(2, '0');
    centerText(num, y - 22, 26, F.anton, rose, x0, colW);
    const hf = pick(F.bodoni, head);
    centerText(head, y - 46, 12.5, hf, dark, x0, colW);
    const bf = pick(F.italic, body);
    wrap(body, bf, 10, colW - 8).forEach((l, k) => centerText(l, y - 64 - k * 14, 10, bf, grey, x0, colW));
    if (i) page.drawLine({ start: { x: x0 - 10, y: y - 10 }, end: { x: x0 - 10, y: y - 100 }, thickness: 0.5, color: line });
  });
  y -= 118;

  // details panel
  const rows: [string, string][] = [[L.code, v.code], [L.valid, fmtDate(v.validUntil, lang)], ...(ctx.address ? [[L.addr, ctx.address] as [string, string]] : []),
    [L.book, ctx.booking.replace(/^https?:\/\//, '')], [L.site, ctx.site.replace(/^https?:\/\//, '')]];
  const ph = rows.length * 20 + 22;
  roundRect(cx, y - ph, cw, ph, 8, { color: rgb(1, 1, 1), opacity: 0.55, borderColor: line, borderWidth: 0.7 });
  let ry = y - 24;
  rows.forEach(([k, val], i) => {
    spaced(k.toUpperCase(), cx + 22, ry, 7.5, pick(F.mono, k), grey, 1.6);
    page.drawText(val, { x: cx + 150, y: ry, size: 10, font: pick(F.mono, val), color: i === 0 ? rose : dark });
    if (i < rows.length - 1) page.drawLine({ start: { x: cx + 22, y: ry - 8 }, end: { x: cx + cw - 22, y: ry - 8 }, thickness: 0.4, color: line });
    ry -= 20;
  });

  // footer
  const tfnt = pick(F.italic, L.terms);
  wrap(L.terms, tfnt, 9, cw - 60).forEach((l, k) => centerText(l, 62 - k * 12, 9, tfnt, grey));
  const foot = [ctx.site.replace(/^https?:\/\//, ''), '@' + ctx.instagram.replace(/\/$/, '').split('/').pop()].join('   ·   ');
  centerSpaced(foot.toUpperCase(), 30, 7, F.mono, grey, 2);
  return doc.save();
}
function wrap(txt: string, font: { widthOfTextAtSize: (s: string, n: number) => number }, size: number, max: number) {
  const out: string[] = []; let line = '';
  for (const w of txt.split(' ')) { if (line && font.widthOfTextAtSize(line + w, size) > max) { out.push(line.trim()); line = ''; } line += w + ' '; }
  out.push(line.trim()); return out;
}

/* ---------------- emails ---------------- */
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function layout(ctx: Ctx, lang: string, heading: string, paras: string[], card: { amount: string; code: string; valid: string } | null, cta: { href: string; label: string } | null, foot: string) {
  const p = paras.map((x) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:#2a2524">${x}</p>`).join('');
  const c = card ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 22px;background:#151313;border-radius:12px"><tr><td style="padding:22px 24px;color:#f3eee9">
      <div style="font:12px/1.4 'Courier New',monospace;letter-spacing:3px;text-transform:uppercase;opacity:.7">${esc(ctx.salon)}</div>
      <div style="font:400 44px/1.1 Georgia,'Times New Roman',serif;color:#f2b9cc;margin:10px 0 8px">${esc(card.amount)}</div>
      <div style="font:15px/1.5 'Courier New',monospace;letter-spacing:2px">${esc(card.code)}</div>
      <div style="font:12px/1.5 'Courier New',monospace;opacity:.7;margin-top:4px">${esc(card.valid)}</div></td></tr></table>` : '';
  const b = cta ? `<p style="margin:4px 0 22px"><a href="${esc(cta.href)}" style="display:inline-block;background:#f2b9cc;color:#151313;text-decoration:none;font:600 15px/1 Arial,sans-serif;padding:14px 22px;border-radius:999px">${esc(cta.label)}</a></p>` : '';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(heading)}</title></head>
<body style="margin:0;background:#f6f2ed;padding:24px 12px;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px"><tr><td style="padding:30px 28px">
<div style="font:400 22px/1.2 Georgia,'Times New Roman',serif;letter-spacing:4px;text-transform:uppercase;color:#151313">${esc(ctx.salon)}</div>
<div style="font:11px/1.4 'Courier New',monospace;letter-spacing:3px;text-transform:uppercase;color:#8a817c;margin:4px 0 26px">${esc(ctx.master)}${ctx.address ? ' · ' + esc(ctx.address) : ''}</div>
<h1 style="font:400 28px/1.2 Georgia,'Times New Roman',serif;color:#151313;margin:0 0 16px">${esc(heading)}</h1>
${p}${c}${b}
<p style="margin:18px 0 0;font-size:13px;line-height:1.5;color:#8a817c">${foot}</p>
</td></tr></table>
<p style="font-size:12px;color:#8a817c;margin:14px 0 0"><a href="${esc(ctx.site)}" style="color:#8a817c">${esc(ctx.site.replace(/^https?:\/\//, ''))}</a> · <a href="${esc(ctx.instagram)}" style="color:#8a817c">Instagram</a></p>
</td></tr></table></body></html>`;
}
const strip = (html: string) => html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<br>/g, '\n').replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, '$2: $1')
  .replace(/<\/(p|h1|div|tr)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .split('\n').map((l) => l.trim()).filter(Boolean).join('\n\n');

export function buildMail(kind: string, v: Voucher, ctx: Ctx): Mail {
  const lang = kind === 'staff' ? 'lt' : langOf(v.lang);
  const tr = (lt: string, ru: string, en: string) => (lang === 'ru' ? ru : lang === 'en' ? en : lt);
  const amount = money(v.amount), valid = tr('Galioja iki ', 'Действует до ', 'Valid until ') + fmtDate(v.validUntil, lang);
  const card = { amount, code: v.code, valid };
  const check = { href: checkUrl(ctx, v.code), label: tr('Patikrinti likutį', 'Проверить остаток', 'Check balance') };
  const book = { href: ctx.booking, label: tr('Registruotis procedūrai', 'Записаться на процедуру', 'Book a treatment') };
  const foot = tr('Kuponas prisegtas (PDF) — galite jį atsispausdinti arba parodyti telefone. Parodykite QR kodą arba pasakykite kodą meistrei. Kuponą galima naudoti dalimis. Klausimai: atsakykite į šį laišką',
    'Сертификат во вложении (PDF) — его можно распечатать или показать с телефона. Покажите QR-код или назовите код мастеру. Сертификат можно использовать частями. Вопросы: ответьте на это письмо',
    'The voucher is attached (PDF) — print it or show it on your phone. Show the QR code or tell the code to the master. The voucher can be used in parts. Questions? Just reply to this email') + (ctx.contact ? ` · ${esc(ctx.contact)}` : '') + '.';
  let subject = '', heading = '', paras: string[] = [], cta: { href: string; label: string } | null = book, attach = true, footer = foot;

  if (kind === 'buyer') {
    const toRec = v.delivery?.mode === 'recipient' && v.delivery.email;
    subject = tr(`Jūsų dovanų kuponas ${amount} — ${ctx.salon}`, `Ваш подарочный сертификат ${amount} — ${ctx.salon}`, `Your ${amount} gift voucher — ${ctx.salon}`);
    heading = tr('Ačiū už pirkinį!', 'Спасибо за покупку!', 'Thank you for your purchase!');
    paras = [tr(`Apmokėjimas gautas, <b>${esc(amount)}</b> kuponas aktyvus.`, `Оплата получена, сертификат на <b>${esc(amount)}</b> активен.`, `Payment received, your <b>${esc(amount)}</b> voucher is active.`)];
    if (toRec) {
      const when = v.delivery!.date ? fmtDate(v.delivery!.date, lang) : tr('šiandien', 'сегодня', 'today');
      paras.push(tr(`Išsiųsime jį adresu <b>${esc(v.delivery!.email)}</b> ${esc(when)}. Jūsų kopija prisegta.`,
        `Мы отправим его на <b>${esc(v.delivery!.email)}</b> ${esc(when)}. Копия для вас во вложении.`,
        `We’ll send it to <b>${esc(v.delivery!.email)}</b> ${v.delivery!.date ? 'on ' : ''}${esc(when)}. Your copy is attached.`));
    }
    cta = check;
  } else if (kind === 'recipient') {
    const from = v.from ? esc(v.from) : tr('Jums', 'Вам', 'Someone');
    subject = v.from
      ? tr(`${v.from} jums dovanoja dovanų kuponą — ${ctx.salon}`, `${v.from} дарит вам подарочный сертификат — ${ctx.salon}`, `${v.from} sent you a gift voucher — ${ctx.salon}`)
      : tr(`Jums padovanotas dovanų kuponas — ${ctx.salon}`, `Вам подарили сертификат — ${ctx.salon}`, `You’ve received a gift voucher — ${ctx.salon}`);
    heading = tr('Jums dovana!', 'Вам подарок!', 'A gift for you!');
    paras = [v.from
      ? tr(`${from} jums dovanoja <b>${esc(amount)}</b> dovanų kuponą.`, `${from} дарит вам подарочный сертификат на <b>${esc(amount)}</b>.`, `${from} has given you a <b>${esc(amount)}</b> gift voucher.`)
      : tr(`Jums padovanotas <b>${esc(amount)}</b> dovanų kuponas.`, `Вам подарили сертификат на <b>${esc(amount)}</b>.`, `You’ve received a <b>${esc(amount)}</b> gift voucher.`)];
    if (v.message) paras.push(`<i>“${esc(v.message)}”</i>`);
  } else if (kind === 'reminder') {
    const bal = money(v.balance ?? v.amount);
    subject = tr(`Jūsų kupono galiojimas baigiasi ${fmtDate(v.validUntil, lang)}`, `Срок вашего сертификата заканчивается ${fmtDate(v.validUntil, lang)}`, `Your voucher expires on ${fmtDate(v.validUntil, lang)}`);
    heading = tr('Nepamirškite kupono', 'Не забудьте про сертификат', 'Don’t forget your voucher');
    paras = [tr(`Kupone <b>${esc(v.code)}</b> liko <b>${esc(bal)}</b>. Jis galioja iki <b>${esc(fmtDate(v.validUntil, lang))}</b>, galiojimas nepratęsiamas.`,
      `На сертификате <b>${esc(v.code)}</b> осталось <b>${esc(bal)}</b>. Он действует до <b>${esc(fmtDate(v.validUntil, lang))}</b>, продлить срок нельзя.`,
      `Voucher <b>${esc(v.code)}</b> has <b>${esc(bal)}</b> left. It’s valid until <b>${esc(fmtDate(v.validUntil, lang))}</b> and can’t be extended.`),
      tr('Užsiregistruokite iš anksto, kol yra laisvo laiko.', 'Запишитесь заранее, пока есть свободное время.', 'Book in advance while there are free slots.')];
    card.amount = bal; attach = false;
    footer = tr('Klausimai: atsakykite į šį laišką.', 'Вопросы: ответьте на это письмо.', 'Questions? Just reply to this email.');
  } else if (kind === 'staff') {
    subject = `Naujas užsakymas: ${amount} · ${v.code}`;
    heading = 'Naujas kupono užsakymas';
    const rows = [['Suma', amount], ['Pirkėjas', v.buyerEmail || '—'], ['Kam', v.recipient || '—'], ['Nuo ko', v.from || '—'],
      ['Pristatymas', v.delivery?.mode === 'recipient' ? `gavėjui ${v.delivery.email || ''}${v.delivery.date ? ', ' + fmtDate(v.delivery.date, 'lt') : ''}` : 'pirkėjui'],
      ['Būsena', v.status === 'unpaid' ? 'laukia apmokėjimo' : 'apmokėtas']];
    paras = [rows.map(([k, val]) => `${esc(k)}: <b>${esc(val)}</b>`).join('<br>'),
      v.status === 'unpaid' ? 'Kai klientas sumokės, atidarykite kuponą administravime ir paspauskite „Pažymėti apmokėtu“. Tada kuponas bus automatiškai išsiųstas pirkėjui.' : ''].filter(Boolean);
    cta = { href: `${ctx.site}/#admin/${v.code}`, label: 'Atidaryti administravime' };
    attach = false; footer = 'Šis laiškas išsiųstas automatiškai iš kuponų svetainės.';
    const h = layout(ctx, 'lt', heading, paras, null, cta, footer);
    return { subject, html: h, text: strip(h), attach };
  }
  const html = layout(ctx, lang, heading, paras, card, cta, footer);
  return { subject, html, text: strip(html), attach };
}

/* ---------------- weekly backup ---------------- */
export function backupCsv(list: Voucher[]) {
  const cols: [string, (v: Voucher) => unknown][] = [
    ['code', (v) => v.code], ['status', (v) => v.status], ['amount', (v) => v.amount], ['balance', (v) => v.balance],
    ['redeemed', (v) => Math.round((Number(v.amount) - Number(v.balance ?? v.amount)) * 100) / 100],
    ['title', (v) => v.title], ['recipient', (v) => v.recipient], ['from', (v) => v.from], ['message', (v) => v.message],
    ['buyerEmail', (v) => v.buyerEmail], ['deliveryEmail', (v) => v.delivery?.email], ['deliveryDate', (v) => v.delivery?.date],
    ['createdAt', (v) => v.createdAt], ['validUntil', (v) => v.validUntil], ['source', (v) => v.source], ['payMethod', (v) => v.payMethod],
    ['soldBy', (v) => v.soldBy],
    ['redemptions', (v) => (v.redemptions || []).map((r) => `${(r.at || '').slice(0, 10)} ${r.amount}€ ${r.note || ''}`.trim()).join(' | ')],
  ];
  const q = (x: unknown) => { const t = String(x ?? ''); return /[",\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  return '\ufeff' + [cols.map((c) => c[0]).join(','), ...list.map((v) => cols.map(([, f]) => q(f(v))).join(','))].join('\n');
}
export function buildBackupMail(list: Voucher[], ctx: Ctx): Mail {
  const by = (st: string) => list.filter((v) => v.status === st);
  const sum = (a: Voucher[], f: (v: Voucher) => number) => Math.round(a.reduce((x, v) => x + f(v), 0) * 100) / 100;
  const active = by('active');
  const day = new Date().toISOString().slice(0, 10);
  const html = layout(ctx, 'lt', 'Savaitės kuponų kopija', [
    `Prisegta visų kuponų kopija (${list.length} vnt.): CSV failas atsidaro Excel ar Google Sheets, JSON – pilna atsarginė kopija.`,
    `Galiojantys: <b>${active.length}</b>, nepanaudotas likutis <b>${esc(money(sum(active, (v) => Number(v.balance ?? 0))))}</b><br>` +
      `Laukia apmokėjimo: <b>${by('unpaid').length}</b> · Panaudoti: <b>${by('used').length}</b> · Pasibaigę: <b>${by('expired').length}</b>`,
    'Šių laiškų neištrinkite: jei kas nors atsitiktų duomenų bazei, iš šios kopijos kuponus galima atkurti.',
  ], null, { href: `${ctx.site}/#admin`, label: 'Atidaryti administravimą' }, 'Šis laiškas siunčiamas automatiškai kiekvieną pirmadienį.');
  return { subject: `Kuponų kopija ${day} · ${list.length} vnt.`, html, text: strip(html) };
}
