/**
 * Signed tokens for the parent "Confirm receipt" link in the gate pass email.
 *
 * The token is HMAC-SHA256(PASS_CONFIRM_SECRET, "<PassID>|<PassID>") written
 * as lowercase hex. Code.gs computes the same value with the same secret
 * (stored there as the Script Property PASS_CONFIRM_SECRET), so the sheet only
 * accepts a confirmation that came from a link this deployment signed.
 * Nobody can confirm a student by guessing a URL.
 *
 * The message carries the PassID twice on purpose: the first part names the
 * student row, the second names the pass that was emailed. Today they are the
 * same value; keeping both lets a future re-issued pass invalidate old links.
 */
const crypto = require('crypto');

function secret() {
  return String(process.env.PASS_CONFIRM_SECRET || '').trim();
}

function sign(studentId, pgpNo) {
  const key = secret();
  if (!key || !studentId) return '';
  return crypto
    .createHmac('sha256', key)
    .update(`${String(studentId).trim()}|${String(pgpNo || studentId).trim()}`)
    .digest('hex');
}

function verify(studentId, pgpNo, token) {
  const expected = sign(studentId, pgpNo);
  const given = String(token || '').trim().toLowerCase();
  if (!expected || !/^[0-9a-f]{64}$/.test(given)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(given, 'hex'));
}

function baseUrl(req) {
  const configured = String(process.env.APP_BASE_URL || '').trim();
  if (configured) return configured.replace(/\/$/, '');
  const host = String((req && req.headers && req.headers.host) || '').trim();
  if (host && /^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return `https://${host}`;
  return '';
}

/** The full link for the email, or '' when it cannot be built. */
function confirmUrl(req, studentId, pgpNo) {
  const token = sign(studentId, pgpNo);
  const base = baseUrl(req);
  if (!token || !base) return '';
  const q = new URLSearchParams({ id: String(studentId), pgp: String(pgpNo || studentId), t: token });
  return `${base}/api/confirm-pass?${q.toString()}`;
}

module.exports = { sign, verify, confirmUrl, secret };
