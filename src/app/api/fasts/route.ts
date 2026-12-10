import { NextRequest, NextResponse } from 'next/server';
import { getRows, appendRow, SHEETS, generateId, ensureSheet } from '@/lib/sheets';
import { verifyToken } from '@/lib/auth';

const HOUR = 3600_000;

// Intermittent-fasting log. A fast is "active" while `end` is empty.
export async function GET(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  try {
    await ensureSheet(SHEETS.FASTS);
    const rows = (await getRows(SHEETS.FASTS)).filter((r) => r.userId === userId);
    return NextResponse.json(rows.sort((a, b) => b.start.localeCompare(a.start)).slice(0, 60));
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json().catch(() => ({}));
    const start = body.start ? new Date(body.start) : new Date();
    const now = Date.now();
    if (isNaN(start.getTime()) || start.getTime() > now + 5 * 60_000 || start.getTime() < now - 48 * HOUR)
      return NextResponse.json({ message: 'Jam mulai tidak valid' }, { status: 400 });
    const targetHours = Number(body.targetHours);
    if (![14, 16, 18, 20, 23].includes(targetHours)) return NextResponse.json({ message: 'Target jam tidak valid' }, { status: 400 });

    await ensureSheet(SHEETS.FASTS);
    // Logging a fast that already happened (e.g. "kemarin saya puasa 16 jam")
    if (body.end) {
      const end = new Date(body.end);
      const s = new Date(body.start);
      const hours = (end.getTime() - s.getTime()) / HOUR;
      if (!body.start || isNaN(s.getTime()) || isNaN(end.getTime()) || end.getTime() > now + 5 * 60_000 || s.getTime() < now - 8 * 24 * HOUR || !(hours >= 1 && hours <= 48))
        return NextResponse.json({ message: 'Jam puasa tidak valid (maks. 7 hari lalu, 1–48 jam)' }, { status: 400 });
      const mine = (await getRows(SHEETS.FASTS)).filter((r) => r.userId === userId);
      const overlap = mine.some((r) => new Date(r.start).getTime() < end.getTime() && (r.end ? new Date(r.end).getTime() : now) > s.getTime());
      if (overlap) return NextResponse.json({ message: 'Sudah ada catatan puasa di jam itu' }, { status: 409 });
      const done = { id: generateId(), userId, start: s.toISOString(), end: end.toISOString(), targetHours: String(targetHours), createdAt: new Date().toISOString() };
      await appendRow(SHEETS.FASTS, done);
      return NextResponse.json(done, { status: 201 });
    }
    // Only one active fast at a time (also guards double taps / two devices)
    const active = (await getRows(SHEETS.FASTS)).find((r) => r.userId === userId && !r.end);
    if (active) return NextResponse.json(active);

    const row = {
      id: generateId(),
      userId,
      start: start.toISOString(),
      end: '',
      targetHours: String(targetHours),
      createdAt: new Date().toISOString(),
    };
    await appendRow(SHEETS.FASTS, row);
    return NextResponse.json(row, { status: 201 });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}
