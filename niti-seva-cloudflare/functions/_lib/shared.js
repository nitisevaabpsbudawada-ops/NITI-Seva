const FORMS = {
  'activity-consent': { title: 'Activity Consent', fields: [
    ['student-name', 'Student name', true, 100],
    ['class-section', 'Class & section', true, 60],
    ['activity', 'Activity / programme', true, 150],
    ['guardian-name', 'Parent / guardian name', true, 100],
    ['consent-response', 'Parent / guardian response', true, 40, ['Consent given', 'Consent not given']],
    ['note', 'Optional note', false, 2000],
  ] },
  'academic-support': { title: 'Academic Support', fields: [
    ['student-name', 'Student name', true, 100],
    ['class-subject', 'Class & subject', true, 100],
    ['topic-difficulty', 'Topic / difficulty', true, 2000],
    ['contact-name', 'Parent / guardian or contact name', false, 100],
  ] },
  'speak-up-concern': { title: 'Speak Up / Concern', fields: [
    ['concern-category', 'Concern category', true, 60, ['Bullying / peer concern', 'Safety concern', 'Online behaviour', 'Respect / inappropriate language', 'Other concern']],
    ['reporter-name', 'Reporter name', false, 100],
    ['class-section', 'Class', false, 60],
    ['concern-details', 'Concern details', true, 4000],
    ['contact-info', 'How to contact', false, 200],
  ] },
};

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const clean = (v) => v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '').trim();

function validate(formName, input) {
  if (!Object.hasOwn(FORMS, formName)) return { error: 'Unknown form.' };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Invalid form data.' };
  const form = FORMS[formName];
  const known = new Set(form.fields.map((f) => f[0]));
  if (Object.keys(input).some((k) => !known.has(k))) return { error: 'Unexpected field in form data.' };
  const values = [];
  for (const [name, label, required, max, allowed] of form.fields) {
    const raw = Object.hasOwn(input, name) ? input[name] : '';
    if (typeof raw !== 'string') return { error: `${label} is not valid.` };
    const value = clean(raw);
    if (required && !value) return { error: `${label} is required.` };
    if (value.length > max) return { error: `${label} must be ${max} characters or fewer.` };
    if (value && allowed && !allowed.includes(value)) return { error: `${label} has an invalid choice.` };
    values.push({ name, label, value });
  }
  return { title: form.title, values };
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function issueToken(env) {
  const issued = Date.now();
  return `${issued}.${await hmacHex(env.TURNSTILE_SECRET, `form:${issued}`)}`;
}
async function checkToken(token, env) {
  const [issuedText, signature] = typeof token === 'string' ? token.split('.') : [];
  if (!issuedText || !signature || !/^\d+$/.test(issuedText)) return 'Your form session is not valid. Please send again in a few seconds.';
  const expected = await hmacHex(env.TURNSTILE_SECRET, `form:${issuedText}`);
  if (signature.length !== expected.length) return 'Your form session is not valid. Please send again in a few seconds.';
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  if (diff !== 0) return 'Your form session is not valid. Please send again in a few seconds.';
  const age = Date.now() - Number(issuedText);
  if (age < 3000) return 'That was very quick. Please check your entries and send again.';
  if (age > 6 * 60 * 60 * 1000) return 'Your form session expired. Please send again in a few seconds.';
  return null;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function buildEmail({ title, values, date, reference }) {
  const when = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'long' }).format(date);
  const rows = [['Form', title], ['Submitted', when], ['Reference', reference], ...values.map((v) => [v.label, v.value || '(not provided)'])];
  return {
    subject: `[NITI SEVA] ${title} (${reference})`,
    text: rows.map(([k, v]) => `${k}: ${v}`).join('\n'),
    html: `<h2 style="color:#7D2438;font-family:Arial,sans-serif">NITI SEVA — ${escapeHtml(title)}</h2><table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">${rows.map(([k, v]) => `<tr><th style="border:1px solid #ddd;padding:8px;text-align:left;vertical-align:top;background:#F7F1E7">${escapeHtml(k)}</th><td style="border:1px solid #ddd;padding:8px;white-space:pre-wrap">${escapeHtml(v)}</td></tr>`).join('')}</table>`,
  };
}
async function allow(db, key, bucket, limit, expiresAt) {
  const result = await db.prepare(`INSERT INTO rate_limits (key, bucket, count, expires_at) VALUES (?, ?, 1, ?)
    ON CONFLICT(key, bucket) DO UPDATE SET count = count + 1, expires_at = excluded.expires_at
    WHERE count < ? RETURNING count`).bind(key, bucket, expiresAt, limit).all();
  return result.results.length > 0;
}
async function claimDuplicate(db, hash, now) {
  const inserted = await db.prepare("INSERT OR IGNORE INTO submission_locks (hash, status, at) VALUES (?, 'pending', ?)").bind(hash, now).run();
  if (inserted.meta.changes) return 'new';
  let row = await db.prepare('SELECT status, at FROM submission_locks WHERE hash = ?').bind(hash).first();
  if (row.status === 'sent' && now - row.at < 10 * 60 * 1000) return 'sent';
  if (row.status === 'pending' && now - row.at < 60 * 1000) return 'pending';
  const updated = await db.prepare("UPDATE submission_locks SET status = 'pending', at = ? WHERE hash = ? AND at = ?").bind(now, hash, row.at).run();
  if (updated.meta.changes) return 'new';
  row = await db.prepare('SELECT status, at FROM submission_locks WHERE hash = ?').bind(hash).first();
  if (row.status === 'sent' && now - row.at < 10 * 60 * 1000) return 'sent';
  return 'pending';
}
async function verifyTurnstile(token, ip, action, hostname, env) {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Turnstile unavailable');
  const data = await response.json();
  return data.success === true && data.action === action && data.hostname === hostname;
}
async function sendEmail(message, env) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [env.ADMIN_EMAIL || 'nitiseva.abpsbudawada@gmail.com'], subject: message.subject, text: message.text, html: message.html }),
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error('Email provider rejected message', response.status, detail.slice(0, 500));
    throw new Error('Email provider rejected message');
  }
}

export { FORMS, json, validate, hmacHex, issueToken, checkToken, buildEmail, allow, claimDuplicate, verifyTurnstile, sendEmail };
