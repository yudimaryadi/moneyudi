import { NextRequest, NextResponse } from 'next/server';
import { getRows, appendRow, updateRow, SHEETS, generateId, ensureSheet } from '@/lib/sheets';
import { verifyToken } from '@/lib/auth';
import { isPushEndpoint, deleteEndpoints } from '@/lib/push';

// Register this device for push notifications (upsert by endpoint)
export async function POST(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  try {
    const { subscription, tz } = await req.json();
    const endpoint = String(subscription?.endpoint || '');
    const p256dh = String(subscription?.keys?.p256dh || '');
    const auth = String(subscription?.keys?.auth || '');
    if (!isPushEndpoint(endpoint) || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100)
      return NextResponse.json({ message: 'Langganan notifikasi tidak valid' }, { status: 400 });
    let zone = 'Asia/Jakarta';
    try {
      if (typeof tz === 'string' && tz.length < 60) {
        new Intl.DateTimeFormat('en', { timeZone: tz });
        zone = tz;
      }
    } catch {}

    await ensureSheet(SHEETS.PUSH);
    const rows = await getRows(SHEETS.PUSH);
    const idx = rows.findIndex((r) => r.endpoint === endpoint);
    if (idx === -1) {
      await appendRow(SHEETS.PUSH, { id: generateId(), userId, endpoint, p256dh, auth, tz: zone, lastSent: '{}', createdAt: new Date().toISOString() });
    } else {
      await updateRow(SHEETS.PUSH, idx, { ...rows[idx], userId, p256dh, auth, tz: zone });
    }
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}

// Unregister this device
export async function DELETE(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  try {
    const { endpoint } = await req.json();
    await ensureSheet(SHEETS.PUSH);
    const rows = await getRows(SHEETS.PUSH);
    if (rows.some((r) => r.endpoint === endpoint && r.userId === userId)) await deleteEndpoints([endpoint]);
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}
