import webpush from 'web-push';
import { getRows, deleteRow, SHEETS } from './sheets';

// Only real browser push services may be stored/called — otherwise a client could make our
// server send requests to any URL (SSRF).
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
export function isPushEndpoint(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

let configured = false;
function configure() {
  if (configured) return;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new Error('Kunci VAPID belum diset di environment');
  // Apple rejects localhost/missing subjects with "BadJwtToken" (verified) → fail loudly instead
  const subject = process.env.VAPID_SUBJECT || '';
  if (!/^(mailto:.+@.+|https:\/\/(?!localhost)[^/]+)/.test(subject))
    throw new Error('VAPID_SUBJECT harus diisi URL https aplikasi (mis. https://nama-app.vercel.app) atau mailto:');
  webpush.setVapidDetails(subject, pub, priv);
  configured = true;
}

export type PushRow = Record<string, string>;
export type PushPayload = { title: string; body: string; url?: string; tag?: string; badge?: number }; // badge = unread count for the app icon

/** Send one notification. Returns 'gone' when the subscription expired (should be deleted). */
export async function sendPush(row: PushRow, payload: PushPayload): Promise<'ok' | 'gone' | 'error'> {
  configure();
  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      JSON.stringify(payload),
      { TTL: 60 * 60 }, // drop it if the phone is offline for over an hour (a stale "waktunya makan" is useless)
    );
    return 'ok';
  } catch (e: any) {
    return e?.statusCode === 404 || e?.statusCode === 410 ? 'gone' : 'error';
  }
}

/** Remove expired subscriptions (bottom-up so row indices stay valid). */
export async function deleteEndpoints(endpoints: string[]) {
  if (!endpoints.length) return;
  const rows = await getRows(SHEETS.PUSH);
  const idx = rows.map((r, i) => (endpoints.includes(r.endpoint) ? i : -1)).filter((i) => i >= 0).reverse();
  for (const i of idx) await deleteRow(SHEETS.PUSH, i);
}
