import { NextRequest, NextResponse } from 'next/server';
import { getRows, appendRow, updateRow, SHEETS } from '@/lib/sheets';
import { verifyToken } from '@/lib/auth';

export async function GET(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  try {
    const rows = await getRows(SHEETS.SETTINGS);
    const setting = rows.find(r => r.userId === userId);
    return NextResponse.json(setting || { userId, monthlyCutoffDay: '1' });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const rows = await getRows(SHEETS.SETTINGS);
    const idx = rows.findIndex(r => r.userId === userId);
    // Merge: only the fields sent change (other settings stay as they are)
    const data: Record<string, string> = { monthlyCutoffDay: '1', ...(idx === -1 ? {} : rows[idx]), userId };
    if (body.monthlyCutoffDay !== undefined) {
      const d = Math.round(Number(body.monthlyCutoffDay));
      if (!(d >= 1 && d <= 31)) return NextResponse.json({ message: 'Tanggal cut-off 1-31' }, { status: 400 });
      data.monthlyCutoffDay = String(d);
    }
    if (body.fastProtocol !== undefined) {
      if (!['', '14:10', '16:8', '18:6', '20:4', '23:1'].includes(body.fastProtocol))
        return NextResponse.json({ message: 'Pola puasa tidak valid' }, { status: 400 });
      data.fastProtocol = body.fastProtocol; // '' = fitur diet dimatikan
    }
    if (body.fastEatStart !== undefined) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(body.fastEatStart)) return NextResponse.json({ message: 'Jam tidak valid' }, { status: 400 });
      data.fastEatStart = body.fastEatStart;
    }
    if (body.fastAck !== undefined) data.fastAck = body.fastAck ? '1' : '';

    if (idx === -1) {
      await appendRow(SHEETS.SETTINGS, data);
    } else {
      await updateRow(SHEETS.SETTINGS, idx, data);
    }
    return NextResponse.json(data);
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}
