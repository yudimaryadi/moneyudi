import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { getRows, appendRow, SHEETS, ensureSheet, generateId } from '@/lib/sheets';
import { sendPush, deleteEndpoints } from '@/lib/push';
import { dueFastNotices } from '@/lib/fasting';

// Called every ~5 minutes by an external scheduler (e.g. cron-job.org) with
// header "Authorization: Bearer <CRON_SECRET>". For every user with the diet on, it records the
// due events ("eating window opens" / "fasting starts") in the in-app inbox and pushes them to
// the user's devices with the unread count as the app-icon badge.
export const maxDuration = 30;
export const dynamic = 'force-dynamic';

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get('authorization') || '';
  if (!secret) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function run(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  await Promise.all([ensureSheet(SHEETS.PUSH), ensureSheet(SHEETS.NOTIFS)]);
  const [settings, subs, notifs] = await Promise.all([getRows(SHEETS.SETTINGS), getRows(SHEETS.PUSH), getRows(SHEETS.NOTIFS)]);
  const now = new Date();
  const gone: string[] = [];
  let created = 0;
  let pushed = 0;

  for (const s of settings) {
    if (s.fastAck !== '1' || !s.fastProtocol) continue;
    const devices = subs.filter((d) => d.userId === s.userId);
    const mine = notifs.filter((n) => n.userId === s.userId);

    // Already-recorded events → { open: '2026-12-04', close: ... } (latest date per event)
    const lastSent: Record<string, string> = {};
    for (const n of mine) {
      const [k, date] = (n.key || '').split(':');
      if (k && date && (!lastSent[k] || date > lastSent[k])) lastSent[k] = date;
    }
    const tz = devices[0]?.tz || 'Asia/Jakarta';
    const due = dueFastNotices(now, tz, s.fastProtocol, s.fastEatStart || '12:00', lastSent);
    if (!due.length) continue;

    let unread = mine.filter((n) => n.read !== '1').length;
    for (const n of due) {
      await appendRow(SHEETS.NOTIFS, {
        id: generateId(),
        userId: s.userId,
        key: `${n.key}:${n.date}`,
        title: n.title,
        body: n.body,
        url: '/',
        read: '',
        createdAt: now.toISOString(),
      });
      created++;
      unread++;
      for (const d of devices) {
        const r = await sendPush(d, { title: n.title, body: n.body, url: '/', tag: `fast-${n.key}`, badge: unread });
        if (r === 'gone') gone.push(d.endpoint);
        if (r === 'ok') pushed++;
      }
    }
  }
  await deleteEndpoints(Array.from(new Set(gone)));
  return NextResponse.json({ users: settings.length, created, pushed, removed: gone.length });
}

export async function GET(req: NextRequest) {
  try {
    return await run(req);
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}
export const POST = GET;
