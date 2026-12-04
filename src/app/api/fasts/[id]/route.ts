import { NextRequest, NextResponse } from 'next/server';
import { getRows, updateRow, SHEETS, ensureSheet } from '@/lib/sheets';
import { verifyToken } from '@/lib/auth';

// End a fast or correct its start/end time
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  try {
    await ensureSheet(SHEETS.FASTS);
    const rows = await getRows(SHEETS.FASTS);
    const idx = rows.findIndex((r) => r.id === params.id && r.userId === userId);
    if (idx === -1) return NextResponse.json({ message: 'Tidak ditemukan' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const updated = { ...rows[idx] };
    const now = Date.now();
    for (const key of ['start', 'end'] as const) {
      if (body[key] === undefined) continue;
      const t = new Date(body[key]);
      if (isNaN(t.getTime()) || t.getTime() > now + 5 * 60_000 || t.getTime() < now - 72 * 3600_000)
        return NextResponse.json({ message: 'Jam tidak valid' }, { status: 400 });
      updated[key] = t.toISOString();
    }
    if (updated.end && updated.end < updated.start)
      return NextResponse.json({ message: 'Jam selesai harus setelah jam mulai' }, { status: 400 });

    await updateRow(SHEETS.FASTS, idx, updated);
    return NextResponse.json(updated);
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}
