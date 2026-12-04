import { NextRequest, NextResponse } from 'next/server';
import { getRows, SHEETS, ensureSheet } from '@/lib/sheets';
import { verifyToken } from '@/lib/auth';
import { sendPush, deleteEndpoints } from '@/lib/push';

// Send a test notification to all of this user's devices
export async function POST(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  try {
    await ensureSheet(SHEETS.PUSH);
    const mine = (await getRows(SHEETS.PUSH)).filter((r) => r.userId === userId);
    if (!mine.length) return NextResponse.json({ message: 'Belum ada perangkat terdaftar' }, { status: 404 });
    const results = await Promise.all(
      mine.map((r) => sendPush(r, { title: '🔔 Tes notifikasi MoneYudi', body: 'Notifikasi diet sudah aktif di perangkat ini.', url: '/', tag: 'test' })),
    );
    await deleteEndpoints(mine.filter((_, i) => results[i] === 'gone').map((r) => r.endpoint));
    const sent = results.filter((r) => r === 'ok').length;
    if (!sent) return NextResponse.json({ message: 'Gagal mengirim notifikasi. Coba aktifkan ulang.' }, { status: 502 });
    return NextResponse.json({ sent });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: 500 });
  }
}
