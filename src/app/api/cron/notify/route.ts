import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { getRows, updateRow, SHEETS, ensureSheet } from '@/lib/sheets';
import { sendPush, deleteEndpoints } from '@/lib/push';
import { dueFastNotices } from '@/lib/fasting';

// Called every ~5 minutes by an external scheduler (e.g. cron-job.org) with
// header "Authorization: Bearer <CRON_SECRET>". Sends the diet notifications that are due:
// "eating window opens" and "fasting starts".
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

  await ensureSheet(SHEETS.PUSH);
  const [subs, settings] = await Promise.all([getRows(SHEETS.PUSH), getRows(SHEETS.SETTINGS)]);
  const byUser = new Map(settings.map((s) => [s.userId, s]));
  const now = new Date();
  const gone: string[] = [];
  let sent = 0;

  for (let i = 0; i < subs.length; i++) {
    const sub = subs[i];
    const s = byUser.get(sub.userId);
    if (!s || s.fastAck !== '1' || !s.fastProtocol) continue;
    let lastSent: Record<string, string> = {};
    try {
      lastSent = JSON.parse(sub.lastSent || '{}');
    } catch {}

    const due = dueFastNotices(now, sub.tz || 'Asia/Jakarta', s.fastProtocol, s.fastEatStart || '12:00', lastSent);
    if (!due.length) continue;
    for (const n of due) {
      const r = await sendPush(sub, { title: n.title, body: n.body, url: '/', tag: `fast-${n.key}` });
      if (r === 'gone') gone.push(sub.endpoint);
      if (r === 'ok') sent++;
      lastSent[n.key] = n.date; // mark even on error so a broken device isn't retried every 5 minutes
    }
    if (!gone.includes(sub.endpoint)) await updateRow(SHEETS.PUSH, i, { ...sub, lastSent: JSON.stringify(lastSent) });
  }
  await deleteEndpoints(gone);
  return NextResponse.json({ checked: subs.length, sent, removed: gone.length });
}

export async function GET(req: NextRequest) {
  try {
    return await run(req);
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}
export const POST = GET;
