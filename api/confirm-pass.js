/**
 * Parent "Confirm receipt" link from the Permanent Gate Pass email.
 *
 * GET  shows a small page with a Confirm button. Opening the link does NOT
 *      confirm anything: school and webmail link scanners open every link in
 *      a message, and would otherwise confirm every pass on delivery.
 * POST (the button) checks the signed token and asks the Apps Script backend
 *      to stamp ParentConfirmedAt on the student's row. Code.gs checks the
 *      same token again with its own copy of the secret.
 */
const { verify, secret } = require('./_lib/confirm-token');
const { rejected } = require('./_lib/request-guard');

// Same Web App as js/config.js. Override with SHEETS_API_URL in Vercel if the
// Apps Script deployment URL ever changes.
const DEFAULT_SHEETS_API_URL =
  'https://script.google.com/macros/s/AKfycbzac8i25a5Z-kh21dfXG20xqFi0OQ0i4YEjTHjwvaToyvfYttrEFMuo0Zk6j2wsv_IbcA/exec';

const BRAND = '#341539';
const FONT = 'Arial, Helvetica, sans-serif';

function clean(value) {
  return value == null ? '' : String(value).trim();
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function readParams(req) {
  const out = {};
  const query = req.query || {};
  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = Object.fromEntries(new URLSearchParams(body)); } catch (_) { body = {}; }
  }
  for (const key of ['id', 'pgp', 't']) {
    out[key] = clean(body[key] != null ? body[key] : query[key]).slice(0, 128);
  }
  return out;
}

function page(res, status, title, inner) {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)} · Southville Gatepass</title>
<style>
  body{margin:0;background:#f5f3f7;font-family:${FONT};color:#25212a}
  .card{max-width:440px;margin:48px auto;background:#fff;border:1px solid #e3dce8;border-radius:12px;overflow:hidden}
  .head{background:${BRAND};color:#fff;padding:18px 24px;font-weight:700;font-size:15px}
  .body{padding:24px;font-size:15px;line-height:1.6}
  .pgp{font-family:'Courier New',monospace;font-weight:700;color:${BRAND};letter-spacing:1px}
  button{margin-top:18px;width:100%;padding:13px;border:0;border-radius:8px;background:${BRAND};color:#fff;font-size:15px;font-weight:700;cursor:pointer}
  .ok{color:#0f7a55;font-weight:700}
  .err{color:#b42318;font-weight:700}
</style></head>
<body><div class="card"><div class="head">Southville Gatepass System</div><div class="body">${inner}</div></div></body></html>`);
}

async function stampConfirmation(params) {
  const base = clean(process.env.SHEETS_API_URL) || DEFAULT_SHEETS_API_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    // Apps Script answers a POST with a redirect to the response body; fetch
    // follows it. text/plain avoids a preflight, as the browser client does.
    const response = await fetch(`${base}?action=confirmParent`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ id: params.id, pgp: params.pgp, token: params.t }),
      redirect: 'follow',
      signal: controller.signal
    });
    const json = await response.json().catch(() => null);
    if (!json || !json.success) {
      throw new Error((json && json.error) || `Sheets API returned HTTP ${response.status}`);
    }
    return json.data || {};
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return page(res, 405, 'Not allowed', '<p class="err">This link only works from the gate pass email.</p>');
  }

  const params = readParams(req);
  const invalid = () => page(res, 400, 'Link not valid',
    '<p class="err">This confirmation link is not valid.</p><p>Please use the button in the latest gate pass email, or contact the school office.</p>');

  if (!secret()) {
    return page(res, 503, 'Not available',
      '<p class="err">Confirmation is not set up yet.</p><p>Please contact the school office.</p>');
  }
  if (!params.id || !verify(params.id, params.pgp || params.id, params.t)) return invalid();

  if (req.method === 'GET') {
    return page(res, 200, 'Confirm gate pass', `
<p>Please confirm that you received the Permanent Gate Pass</p>
<p>PGP No. <span class="pgp">${esc(params.pgp || params.id)}</span></p>
<form method="POST" action="/api/confirm-pass">
  <input type="hidden" name="id" value="${esc(params.id)}">
  <input type="hidden" name="pgp" value="${esc(params.pgp)}">
  <input type="hidden" name="t" value="${esc(params.t)}">
  <button type="submit">Confirm receipt</button>
</form>`);
  }

  if (rejected(req, res, { name: 'confirm', limit: 60 })) return;

  try {
    const result = await stampConfirmation(params);
    const already = result && result.alreadyConfirmed;
    return page(res, 200, 'Confirmed', `
<p class="ok">✓ ${already ? 'Already confirmed' : 'Thank you, receipt confirmed'}</p>
<p>The school can now see that you received the gate pass <span class="pgp">${esc(params.pgp || params.id)}</span>. You can close this page.</p>`);
  } catch (err) {
    console.error('CONFIRM ERROR:', err);
    return page(res, 502, 'Try again',
      '<p class="err">We could not save your confirmation just now.</p><p>Please try the link again in a few minutes.</p>');
  }
};
