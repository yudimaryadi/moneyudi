import { NextRequest, NextResponse } from 'next/server';
import { getRows, updateCells, SHEETS, ensureSheet } from '@/lib/sheets';
import { verifyToken } from '@/lib/auth';

// In-app notification inbox (filled by /api/cron/notify)
export async function GET(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  try {
    await ensureSheet(SHEETS.NOTIFS);
    const mine = (await getRows(SHEETS.NOTIFS)).filter((r) => r.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return NextResponse.json({
      items: mine.slice(0, 50).map(({ id, title, body, url, read, createdAt }) => ({ id, title, body, url, read: read === '1', createdAt })),
      unread: mine.filter((r) => r.read !== '1').length,
    });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}

// Mark notifications as read: { ids: string[] } or { all: true }
export async function PATCH(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json().catch(() => ({}));
    const ids = new Set<string>(Array.isArray(body.ids) ? body.ids.slice(0, 100).map(String) : []);
    await ensureSheet(SHEETS.NOTIFS);
    const rows = await getRows(SHEETS.NOTIFS);
    const idx = rows
      .map((r, i) => (r.userId === userId && r.read !== '1' && (body.all === true || ids.has(r.id)) ? i : -1))
      .filter((i) => i >= 0);
    await updateCells(SHEETS.NOTIFS, 'read', idx, '1'); // one API call, not one per row
    return NextResponse.json({ marked: idx.length });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}
