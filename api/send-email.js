const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { rejected, rejectedUnlessStaff } = require('./_lib/request-guard');
const { confirmUrl } = require('./_lib/confirm-token');

const DEFAULT_FROM_NAME = 'Southville Gatepass System';
const BRAND = '#341539';
const ACCENT = '#00c9b1';
const INK = '#25212a';
const MUTED = '#68616d';
const BORDER = '#e3dce8';
const PANEL = '#f8f5fa';
const FONT = "Arial, Helvetica, sans-serif";

let _oauthTokenCache = null;
let _oauthTokenPromise = null;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

function clean(value, fallback = '') {
  const text = value == null ? '' : String(value).trim();
  return text || fallback;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body); } catch (_) { return {}; }
}

function formatDate(value) {
  const raw = clean(value);
  if (!raw || raw.toUpperCase() === 'N/A') {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      timeZone: 'Asia/Manila'
    }).format(new Date());
  }

  // Avoid interpreting YYYY-MM-DD as UTC and accidentally moving the date.
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
    }).format(date);
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      timeZone: 'Asia/Manila'
    }).format(parsed);
  }

  return raw;
}

function getLogoUrl(req) {
  const configured = clean(process.env.APP_BASE_URL);
  if (configured) return configured.replace(/\/$/, '') + '/SISC_logo.png';

  const host = clean(req.headers && req.headers.host);
  if (host && /^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return `https://${host}/SISC_logo.png`;
  // Prefer an explicit deployment URL rather than silently falling back to an
  // old Vercel project name. Missing configuration degrades to no logo.
  return '';
}

function decodeAttachment(body) {
  const raw = clean(body.attachment_base64);
  if (!raw) return null;

  const declaredName = path.basename(clean(body.attachment_name, 'Permanent_Gate_Pass.jpg'));
  const base64 = raw.replace(/^data:image\/[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length < 16) return null;

  // Reject payloads that cannot fit within a bounded decoded attachment size
  // before allocating a large Buffer.
  const estimatedBytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
  if (estimatedBytes <= 0 || estimatedBytes > MAX_ATTACHMENT_BYTES) return null;

  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length || buffer.length > MAX_ATTACHMENT_BYTES) return null;

  let contentType = '';
  let extension = '';
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    contentType = 'image/png';
    extension = '.png';
  } else if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    contentType = 'image/jpeg';
    extension = '.jpg';
  } else {
    return null;
  }

  const baseName = path.basename(declaredName, path.extname(declaredName))
    .replace(/[^a-zA-Z0-9_-]+/g, '_') || 'Permanent_Gate_Pass';
  return { buffer, contentType, filename: baseName + extension };
}

function detailsTable(rows) {
  return rows.filter(([, value]) => value).map(([label, value]) => `
    <tr>
      <td style="padding:9px 12px 9px 0;font-family:${FONT};font-size:12px;line-height:1.4;color:${MUTED};font-weight:700;text-transform:uppercase;letter-spacing:.4px;white-space:nowrap;border-bottom:1px solid ${BORDER};">${escapeHtml(label)}</td>
      <td style="padding:9px 0;font-family:${FONT};font-size:14px;line-height:1.45;color:${INK};font-weight:700;border-bottom:1px solid ${BORDER};">${value}</td>
    </tr>`).join('');
}

function buildShell({ body, preheader, logoUrl }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>Southville International School and Colleges</title>
<style>
  body{margin:0!important;padding:0!important;width:100%!important;background:#f5f3f7}
  @media only screen and (max-width:620px){.gp-pad{padding-left:20px!important;padding-right:20px!important}.gp-title{font-size:17px!important}}
</style>
</head>
<body style="margin:0;padding:0;background:#f5f3f7;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f5f3f7;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#f5f3f7;">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:640px;background:#fff;border:1px solid ${BORDER};border-radius:10px;overflow:hidden;">
<tr><td class="gp-pad" style="padding:22px 28px;background:${BRAND};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="72" style="width:72px;padding-right:14px;vertical-align:middle;">
<img src="${escapeHtml(logoUrl)}" alt="SISC" width="58" height="58" style="display:block;width:58px;height:58px;border:0;border-radius:8px;background:#fff;">
</td>
<td style="vertical-align:middle;">
<h1 class="gp-title" style="margin:0;font-family:${FONT};font-size:20px;line-height:1.25;font-weight:700;color:#fff;">Southville International School and Colleges</h1>
<p style="margin:6px 0 0;font-family:${FONT};font-size:10px;line-height:1.55;color:#e8dfea;">1281 Tropical Ave. Cor. Luxembourg St., BF Homes Int'l., Las Piñas City, Metro Manila, Philippines<br>Tel. Nos. 8825-6374 (PR Office) / 8820-8702 &nbsp;|&nbsp; Mobile No. +63 917 853 2450<br>Fax No. (632) 829-1675</p>
</td></tr></table>
</td></tr>
<tr><td style="height:4px;line-height:4px;font-size:0;background:${ACCENT};">&nbsp;</td></tr>
<tr><td class="gp-pad" style="padding:30px 32px;">${body}</td></tr>
<tr><td class="gp-pad" style="padding:18px 28px;background:#f8f6f9;border-top:1px solid #e8e2eb;text-align:center;">
<p style="margin:0;font-family:${FONT};font-size:11px;line-height:1.6;color:#77717a;">This is an automated message from the Southville International School and Colleges e-Gatepass System.<br>Please do not reply to this email.</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function confirmButton(link) {
  if (!link) return '';
  const href = escapeHtml(link);
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;"><tr><td align="center" style="padding:20px 22px;background:#eefaf6;border:1px solid #c9eee2;border-radius:6px;">
<p style="margin:0 0 14px;font-family:${FONT};font-size:14px;line-height:1.6;color:${INK};">Please let the school know you received this pass.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="${BRAND}" style="border-radius:6px;">
<a href="${href}" target="_blank" style="display:inline-block;padding:12px 28px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:6px;">Confirm receipt</a>
</td></tr></table>
</td></tr></table>`;
}

function buildPgpEmail(data, attachment, logoUrl, confirmLink) {
  const student = escapeHtml(data.studentName);
  const grade = escapeHtml(data.grade || '—');
  const pgpNo = escapeHtml(data.pgpNo || '—');
  const parent = escapeHtml(data.toName || 'Parent/Guardian');

  const body = `
<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:1.65;color:${INK};">Dear ${parent},</p>
<p style="margin:0 0 22px;font-family:${FONT};font-size:15px;line-height:1.7;color:${INK};">The complete Permanent Gate Pass ID for <strong style="color:${BRAND};">${student}</strong> is attached to this email. Please keep the attached pass on your child's device or print it for use at the gate.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 26px;"><tr><td style="padding:20px 22px;background:${PANEL};border-left:4px solid ${BRAND};border-radius:6px;">
<p style="margin:0 0 12px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:${BRAND};">Permanent Gate Pass</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${detailsTable([
  ['Name', student],
  ['Grade & Section', grade],
  ['PGP No.', `<span style="font-family:'Courier New',monospace;color:${BRAND};letter-spacing:1px;">${pgpNo}</span>`]
])}</table>
</td></tr></table>${confirmButton(confirmLink)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:14px 16px;background:#fff8e6;border:1px solid #f3e3b3;border-radius:6px;font-family:${FONT};font-size:13px;line-height:1.6;color:#6b5312;"><strong>Keep this pass private.</strong> The QR code and pass information identify your child at the gate.</td></tr></table>`;

  return {
    subject: `Permanent Gate Pass - ${data.studentName}`,
    preheader: `Permanent Gate Pass for ${data.studentName}. The complete pass is attached.`,
    html: buildShell({ body, preheader: `Permanent Gate Pass for ${data.studentName}. The complete pass is attached.`, logoUrl }),
    text: `Dear ${data.toName || 'Parent/Guardian'},\n\nThe complete Permanent Gate Pass ID for ${data.studentName} is attached to this email.\n\nName: ${data.studentName}\nGrade & Section: ${data.grade || '—'}\nPGP No.: ${data.pgpNo || '—'}\n\n${confirmLink ? `Please confirm you received this pass: ${confirmLink}\n\n` : ''}Please keep the attached pass private.\n`,
    attachments: attachment ? [{ filename: attachment.filename, content: attachment.buffer, contentType: attachment.contentType }] : []
  };
}

// Sent from the registry's "Send to student" button once a parent has
// confirmed. Same pass card, addressed to the student, no confirm button.
function buildStudentPgpEmail(data, attachment, logoUrl) {
  const student = escapeHtml(data.studentName);
  const grade = escapeHtml(data.grade || '—');
  const pgpNo = escapeHtml(data.pgpNo || '—');
  const preheader = `Your Permanent Gate Pass is attached.`;

  const body = `
<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:1.65;color:${INK};">Hi ${student},</p>
<p style="margin:0 0 22px;font-family:${FONT};font-size:15px;line-height:1.7;color:${INK};">Your Permanent Gate Pass is attached to this email. Your parent or guardian has confirmed it. Keep it on your phone or print it, and show it at the gate when you leave campus.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 26px;"><tr><td style="padding:20px 22px;background:${PANEL};border-left:4px solid ${BRAND};border-radius:6px;">
<p style="margin:0 0 12px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:${BRAND};">Permanent Gate Pass</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${detailsTable([
  ['Name', student],
  ['Grade & Section', grade],
  ['PGP No.', `<span style="font-family:'Courier New',monospace;color:${BRAND};letter-spacing:1px;">${pgpNo}</span>`]
])}</table>
</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:14px 16px;background:#fff8e6;border:1px solid #f3e3b3;border-radius:6px;font-family:${FONT};font-size:13px;line-height:1.6;color:#6b5312;"><strong>Keep this pass private.</strong> Don't share the QR code. It identifies you at the gate.</td></tr></table>`;

  return {
    subject: `Your Permanent Gate Pass - ${data.studentName}`,
    preheader,
    html: buildShell({ body, preheader, logoUrl }),
    text: `Hi ${data.studentName},\n\nYour Permanent Gate Pass is attached to this email. Your parent or guardian has confirmed it.\n\nName: ${data.studentName}\nGrade & Section: ${data.grade || '—'}\nPGP No.: ${data.pgpNo || '—'}\n\nKeep this pass private.\n`,
    attachments: attachment ? [{ filename: attachment.filename, content: attachment.buffer, contentType: attachment.contentType }] : []
  };
}

function buildExitEmail(data, logoUrl) {
  const student = escapeHtml(data.studentName);
  const parent = escapeHtml(data.toName || 'Parent/Guardian');
  const date = escapeHtml(formatDate(data.exitDate));
  const time = escapeHtml(data.exitTime || '—');
  const gate = escapeHtml(data.gateName || '—');

  const body = `
<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:1.65;color:${INK};">Dear ${parent},</p>
<p style="margin:0 0 22px;font-family:${FONT};font-size:15px;line-height:1.7;color:${INK};">This is to confirm that <strong style="color:${BRAND};">${student}</strong> has exited the school premises.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 26px;"><tr><td style="padding:20px 22px;background:${PANEL};border-left:4px solid ${BRAND};border-radius:6px;">
<p style="margin:0 0 12px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:${BRAND};">Gate Pass Information</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${detailsTable([
  ['Date', date],
  ['Time', time],
  ['Gate', gate]
])}</table>
</td></tr></table>
<p style="margin:0;font-family:${FONT};font-size:13px;line-height:1.65;color:${MUTED};">No action is required unless you believe this notification was sent in error. Please contact the Student Affairs Office if you need assistance.</p>`;

  return {
    subject: `Gate Pass Notification - ${data.studentName}`,
    preheader: `${data.studentName} exited via ${data.gateName || 'the gate'}.`,
    html: buildShell({ body, preheader: `${data.studentName} exited via ${data.gateName || 'the gate'}.`, logoUrl }),
    text: `Dear ${data.toName || 'Parent/Guardian'},\n\nThis is to confirm that ${data.studentName} has exited the school premises.\n\nDate: ${formatDate(data.exitDate)}\nTime: ${data.exitTime || '—'}\nGate: ${data.gateName || '—'}\n\nNo action is required unless you believe this notification was sent in error.\n`,
    attachments: []
  };
}


function getOAuthConfig() {
  return {
    clientId: clean(process.env.GMAIL_CLIENT_ID),
    clientSecret: clean(process.env.GMAIL_CLIENT_SECRET),
    refreshToken: clean(process.env.GMAIL_REFRESH_TOKEN),
    userEmail: clean(process.env.GMAIL_USER_EMAIL),
    fromName: clean(process.env.GMAIL_FROM_NAME, DEFAULT_FROM_NAME)
  };
}

async function getAccessToken({ clientId, clientSecret, refreshToken }) {
  const now = Date.now();
  if (_oauthTokenCache && _oauthTokenCache.expiresAt > now + 60_000) {
    return _oauthTokenCache.token;
  }
  if (_oauthTokenPromise) return _oauthTokenPromise;

  _oauthTokenPromise = (async () => {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      const detail = [data.error, data.error_description].filter(Boolean).join(': ') ||
        'No access token returned.';
      throw new Error(`Google OAuth token refresh failed (HTTP ${response.status}): ${detail}`);
    }

    const expiresInMs = Math.max(60_000, Number(data.expires_in || 3600) * 1000);
    _oauthTokenCache = { token: data.access_token, expiresAt: Date.now() + expiresInMs };
    return data.access_token;
  })().finally(() => {
    _oauthTokenPromise = null;
  });

  return _oauthTokenPromise;
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');

  // GET ?selftest=1 answers one question — can this deployment obtain a Gmail
  // access token — and sends nothing. A failing send returns 502 with Google's
  // reason inside, but the only way to see it used to be to try to mail a real
  // parent. This separates "is the mail configuration working" from "deliver
  // this message". It never echoes a secret, only whether each variable is set.
  const isSelfTest = req.method === 'GET' &&
    String((req.query && req.query.selftest) || '') === '1';

  if (req.method !== 'POST' && !isSelfTest) {
    return res.status(405).json({ success: false, message: 'POST request required.' });
  }

  // This endpoint sends mail from the school's own address. Without a caller
  // check anyone who knows the URL can do that too. See api/_lib/request-guard.
  if (rejected(req, res, { name: 'email' })) return;
  // Only a logged-in staff member may send mail or run the self-test.
  if (rejectedUnlessStaff(req, res)) return;

  const config = getOAuthConfig();
  const missing = Object.entries({
    GMAIL_CLIENT_ID: config.clientId,
    GMAIL_CLIENT_SECRET: config.clientSecret,
    GMAIL_REFRESH_TOKEN: config.refreshToken,
    GMAIL_USER_EMAIL: config.userEmail
  }).filter(([, value]) => !value).map(([name]) => name);

  if (isSelfTest) {
    const present = {
      GMAIL_CLIENT_ID: !!config.clientId,
      GMAIL_CLIENT_SECRET: !!config.clientSecret,
      GMAIL_REFRESH_TOKEN: !!config.refreshToken,
      GMAIL_USER_EMAIL: !!config.userEmail
    };

    if (missing.length) {
      return res.status(200).json({
        selftest: true, ok: false, stage: 'configuration', present,
        sender: config.userEmail || null,
        reason: `Missing environment variable(s): ${missing.join(', ')}.`,
        fix: 'Add them in Vercel > Settings > Environment Variables (Production), then redeploy.'
      });
    }

    try {
      const accessToken = await getAccessToken(config);
      const checks = [{ stage: 'oauth', ok: true, detail: 'Google issued an access token.' }];

      // Which mailbox does this token actually control? A token minted by the
      // wrong Google account refreshes perfectly and then fails at the SMTP
      // handshake with 535-5.7.8, because the account that consented is not
      // the account nodemailer authenticates as. Comparing the two separates
      // that from a Workspace policy problem. https://mail.google.com/ is the
      // full-access scope, so this profile read is already permitted.
      let tokenOwner = null;
      try {
        const profileRes = await fetch(
          'https://gmail.googleapis.com/gmail/v1/users/me/profile',
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        const profile = await profileRes.json().catch(() => ({}));
        if (profileRes.ok && profile.emailAddress) {
          tokenOwner = profile.emailAddress;
          const matches = tokenOwner.toLowerCase() === config.userEmail.toLowerCase();
          checks.push({
            stage: 'identity', ok: matches,
            detail: matches
              ? `The token belongs to ${tokenOwner}, which matches GMAIL_USER_EMAIL.`
              : `The token belongs to ${tokenOwner}, but GMAIL_USER_EMAIL is ${config.userEmail}.`
          });
        } else {
          checks.push({
            stage: 'identity', ok: false,
            detail: `Could not read the mailbox profile: ${profile.error && profile.error.message
              ? profile.error.message : `HTTP ${profileRes.status}`}.`
          });
        }
      } catch (e) {
        checks.push({ stage: 'identity', ok: false, detail: `Profile lookup failed: ${e.message}` });
      }

      // Authenticate against Gmail's SMTP server without sending anything.
      // verify() runs the same handshake a real send would, so a 535 shows up
      // here instead of only when a parent's message fails.
      let smtpOk = false, smtpDetail = '';
      try {
        await nodemailer.createTransport({
          service: 'gmail',
          auth: {
            type: 'OAuth2', user: config.userEmail,
            clientId: config.clientId, clientSecret: config.clientSecret,
            refreshToken: config.refreshToken, accessToken
          }
        }).verify();
        smtpOk = true;
        smtpDetail = 'Gmail accepted the SMTP login.';
      } catch (e) {
        smtpDetail = (e && e.message) || String(e);
      }
      checks.push({ stage: 'smtp', ok: smtpOk, detail: smtpDetail });

      // The SMTP login is the verdict: it is exactly what a real send does.
      // The identity probe only explains a failure — a token whose profile
      // cannot be read still sends mail perfectly well, so it must not by
      // itself report the configuration as broken.
      const identityMismatch = !!tokenOwner &&
        tokenOwner.toLowerCase() !== config.userEmail.toLowerCase();

      let stage = 'ready', reason, fix = null;
      if (smtpOk) {
        reason = 'Gmail accepted the SMTP login. Sending works. No message was sent by this check.';
        if (identityMismatch) {
          reason += ` Note: the token belongs to ${tokenOwner}, not ${config.userEmail}.`;
        }
      } else if (identityMismatch) {
        stage = 'identity';
        reason = `The token belongs to ${tokenOwner}, but GMAIL_USER_EMAIL is ${config.userEmail}. ` +
                 `Gmail refused the SMTP login: ${smtpDetail}`;
        fix = `Re-run /api/oauth-start while signed in as ${config.userEmail} — not ${tokenOwner} — ` +
              `and save the token it returns as GMAIL_REFRESH_TOKEN. Alternatively set ` +
              `GMAIL_USER_EMAIL to ${tokenOwner} if that is the address mail should come from.`;
      } else {
        stage = 'smtp';
        reason = smtpDetail;
        fix = /535|BadCredentials|Username and Password not accepted/i.test(smtpDetail)
          ? 'The OAuth token is valid but Gmail refused the SMTP session. Most often the Workspace ' +
            'admin has not enabled IMAP/SMTP for this mailbox: Admin console > Apps > Google ' +
            'Workspace > Gmail > End User Access > turn on IMAP access, then wait a few minutes. ' +
            'If that is already on, re-mint the token at /api/oauth-start signed in as ' +
            config.userEmail + '.'
          : 'See the failing stage below.';
      }

      return res.status(200).json({
        selftest: true, ok: smtpOk, stage,
        present, sender: config.userEmail, tokenOwner, checks, reason, fix
      });
    } catch (err) {
      const text = (err && err.message) || String(err);
      // Map Google's two usual refusals onto what actually has to change.
      let fix = 'Check the four GMAIL_* values in Vercel, then redeploy.';
      if (/invalid_grant|expired or revoked/i.test(text)) {
        fix = 'The refresh token is no longer valid — it was revoked, or it expired because the ' +
              'Google Cloud OAuth consent screen is still in Testing (tokens last 7 days there). ' +
              'Set the consent screen to Internal, then mint a new token at /api/oauth-start and ' +
              'save it as GMAIL_REFRESH_TOKEN.';
      } else if (/invalid_client|unauthorized_client/i.test(text)) {
        fix = 'GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET do not belong to the same OAuth client, or ' +
              'the secret was reset in Google Cloud Console. Copy both from the same client.';
      }
      return res.status(200).json({
        selftest: true, ok: false, stage: 'oauth', present,
        sender: config.userEmail, reason: text, fix
      });
    }
  }

  if (missing.length) {
    return res.status(500).json({
      success: false,
      message: `Email configuration is incomplete. Missing: ${missing.join(', ')}. Add them to Vercel Environment Variables and redeploy.`
    });
  }

  const contentLength = Number(req.headers && req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > 12 * 1024 * 1024) {
    return res.status(413).json({ success: false, message: 'Request payload is too large.' });
  }

  const body = parseBody(req);
  const toEmail = clean(body.to_email);
  if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
    return res.status(400).json({ success: false, message: 'A valid recipient email address is required.' });
  }

  const emailType = clean(body.email_type, 'exit_notification');
  if (!['pgp_delivery', 'pgp_student', 'exit_notification'].includes(emailType)) {
    return res.status(400).json({ success: false, message: 'Unsupported email type.' });
  }
  const data = {
    toName: clean(body.to_name, 'Parent/Guardian'),
    toEmail,
    studentName: clean(body.student_name, 'Student'),
    grade: clean(body.grade),
    pgpNo: clean(body.pgp_no),
    studentId: clean(body.student_id),
    gateName: clean(body.gate_name),
    exitTime: clean(body.exit_time),
    exitDate: clean(body.exit_date)
  };

  for (const [key, max] of [
    ['to_name', 200], ['student_name', 200], ['grade', 120], ['pgp_no', 80], ['student_id', 80],
    ['gate_name', 120], ['exit_time', 80], ['exit_date', 120]
  ]) {
    if (String(body[key] ?? '').length > max) {
      return res.status(400).json({ success: false, message: `Field ${key} is too long.` });
    }
  }

  const needsAttachment = emailType === 'pgp_delivery' || emailType === 'pgp_student';
  const attachment = needsAttachment ? decodeAttachment(body) : null;
  if (needsAttachment && !attachment) {
    return res.status(400).json({ success: false, message: 'The Permanent Gate Pass image attachment is missing or invalid.' });
  }

  const logoUrl = getLogoUrl(req);
  // The confirm link is added only when PASS_CONFIRM_SECRET is set and the
  // caller named the student, so deployments without the secret keep sending
  // the same email as before.
  let message;
  if (emailType === 'pgp_delivery') {
    const link = data.studentId ? confirmUrl(req, data.studentId, data.pgpNo || data.studentId) : '';
    message = buildPgpEmail(data, attachment, logoUrl, link);
  } else if (emailType === 'pgp_student') {
    message = buildStudentPgpEmail(data, attachment, logoUrl);
  } else {
    message = buildExitEmail(data, logoUrl);
  }

  try {
    const accessToken = await getAccessToken(config);
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        type: 'OAuth2',
        user: config.userEmail,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        refreshToken: config.refreshToken,
        accessToken
      }
    });

    const info = await transporter.sendMail({
      from: `"${config.fromName}" <${config.userEmail}>`,
      replyTo: config.userEmail,
      to: data.toEmail,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: message.attachments
    });

    return res.status(200).json({
      success: true,
      message: 'Email sent successfully.',
      recipient: data.toEmail,
      sender: config.userEmail,
      email_type: emailType,
      attached: message.attachments.length > 0,
      messageId: info.messageId
    });
  } catch (error) {
    console.error('EMAIL ERROR:', error);
    return res.status(502).json({
      success: false,
      message: 'Email could not be sent.',
      error: error && error.message ? error.message : String(error)
    });
  }
};
