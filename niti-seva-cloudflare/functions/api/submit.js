import { allow, buildEmail, claimDuplicate, checkToken, hmacHex, json, sendEmail, validate, verifyTurnstile } from '../_lib/shared.js';

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get('Origin');
  const url = new URL(request.url);
  if (!origin || origin !== url.origin) return json({ ok: false, message: 'This request is not allowed.' }, 403);
  if (!env.DB || !env.TURNSTILE_SECRET || !env.RESEND_API_KEY || !env.MAIL_FROM || !env.ADMIN_EMAIL) {
    return json({ ok: false, message: 'The form service is not fully configured. Please contact the School Office.' }, 503);
  }
  if (!(request.headers.get('content-type') || '').toLowerCase().includes('application/json')) return json({ ok: false, message: 'Unsupported request.' }, 415);
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 20000) return json({ ok: false, message: 'The form is too large.' }, 413);

  try {
    const raw = await request.text();
    if (raw.length > 20000) return json({ ok: false, message: 'The form is too large.' }, 413);
    const body = JSON.parse(raw);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipKey = (await hmacHex(env.TURNSTILE_SECRET, `ip:${ip}`)).slice(0, 32);
    const now = Date.now();
    const tenMinuteBucket = Math.floor(now / 600000);
    const dayBucket = Math.floor(now / 86400000);

    if (!await allow(env.DB, `attempt_${ipKey}`, tenMinuteBucket, 40, now + 20 * 60 * 1000)) return json({ ok: false, message: 'Too many attempts. Please wait 10 minutes.' }, 429);
    if (body.honeypot) return json({ ok: false, message: 'Your submission was blocked by the spam filter.' }, 400);
    const tokenError = await checkToken(body.formToken, env);
    if (tokenError) return json({ ok: false, message: tokenError, code: 'token' }, 400);
    const result = validate(body.form, body.fields);
    if (result.error) return json({ ok: false, message: result.error }, 400);
    if (!await verifyTurnstile(body.turnstileToken, ip, body.form, url.hostname, env)) return json({ ok: false, message: 'The security check failed. Please try it again.' }, 403);

    const duplicateHash = await hmacHex(env.TURNSTILE_SECRET, `dup:${body.form}:${JSON.stringify(result.values.map((v) => v.value.toLowerCase()))}`);
    const state = await claimDuplicate(env.DB, duplicateHash, now);
    if (state === 'sent') return json({ ok: true, message: 'We already received this exact submission, so it was not sent twice.', duplicate: true });
    if (state === 'pending') return json({ ok: false, message: 'This submission is still being sent. Please wait a minute.' }, 409);

    const reference = `NS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    try {
      if (!await allow(env.DB, `send_${ipKey}`, tenMinuteBucket, 15, now + 20 * 60 * 1000)
        || !await allow(env.DB, 'send_all', dayBucket, 300, now + 48 * 60 * 60 * 1000)) {
        await env.DB.prepare('DELETE FROM submission_locks WHERE hash = ?').bind(duplicateHash).run();
        return json({ ok: false, message: 'The submission limit has been reached. Please try later.' }, 429);
      }
      const email = buildEmail({ title: result.title, values: result.values, date: new Date(now), reference });
      await sendEmail(email, env);
    } catch (error) {
      await env.DB.prepare('DELETE FROM submission_locks WHERE hash = ?').bind(duplicateHash).run();
      throw error;
    }
    await env.DB.prepare("UPDATE submission_locks SET status = 'sent', at = ? WHERE hash = ?").bind(now, duplicateHash).run();
    // Expired counters/locks are metadata only; prune opportunistically.
    await env.DB.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(now).run();
    await env.DB.prepare('DELETE FROM submission_locks WHERE at < ?').bind(now - 24 * 60 * 60 * 1000).run();
    console.log('NITI SEVA submission sent', { form: body.form, reference });
    return json({ ok: true, message: `Sent to the school. Your reference is ${reference}.`, reference });
  } catch (error) {
    console.error('NITI SEVA submission failed', error.name || 'Error');
    return json({ ok: false, message: 'Your form was NOT sent because of a server problem.' }, 502);
  }
}

export async function onRequest({ request }) {
  return json({ ok: false, message: 'Method not allowed.' }, 405);
}
