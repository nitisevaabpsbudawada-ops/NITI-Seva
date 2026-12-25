import { issueToken, json } from '../_lib/shared.js';

export async function onRequestGet({ env }) {
  if (!env.TURNSTILE_SECRET) return json({ message: 'The form service is not configured.' }, 503);
  try {
    return json({ token: await issueToken(env) });
  } catch (error) {
    console.error('Could not issue form token', error.name);
    return json({ message: 'The form service is temporarily unavailable.' }, 503);
  }
}
