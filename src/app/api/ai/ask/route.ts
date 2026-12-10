import { NextRequest, NextResponse } from 'next/server';
import { getRows, SHEETS, ensureSheet } from '@/lib/sheets';
import { verifyToken } from '@/lib/auth';
import { generateJson, AiError } from '@/lib/gemini';
import { localParts, PROTOCOLS, zonedToUtc } from '@/lib/fasting';

// Ask the AI about your own money ("berapa pengeluaran saya hari ini?", "kapan terakhir beli nasi?")
// or tell it to change a setting ("atur anggaran makanan 1 juta"). Totals are computed HERE and given
// to the model as facts, so it never has to add numbers itself. Commands come back as validated
// actions the user still has to confirm in the app.
export const maxDuration = 30;

const pad = (n: number) => String(n).padStart(2, '0');
const shift = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
// Pay-period (cut-off day) containing a local date, as YYYY-MM-DD strings
function periodOf(ymd: string, cutoff: number) {
  const [y, m, d] = ymd.split('-').map(Number);
  let sy = y, sm = m;
  if (d < cutoff) (sm -= 1), sm < 1 && ((sm = 12), (sy -= 1));
  let ny = sy, nm = sm + 1;
  if (nm > 12) (nm = 1), (ny += 1);
  const start = `${sy}-${pad(sm)}-${pad(Math.min(cutoff, daysIn(sy, sm)))}`;
  const next = `${ny}-${pad(nm)}-${pad(Math.min(cutoff, daysIn(ny, nm)))}`;
  return { start, end: shift(next, -1) };
}
const rupiah = (n: number) => 'Rp' + Math.round(n).toLocaleString('id-ID');
const ICON_HINTS: Record<string, string> = {
  'makan|kuliner|food|resto': '🍽️',
  'kopi|cafe|coffee': '☕',
  'bensin|bbm|parkir|transport|ojek|grab|gojek': '⛽',
  'belanja|groceries|minimarket': '🛒',
  'sehat|obat|dokter|medis': '💊',
  'listrik|air|internet|pulsa|tagihan': '💡',
  'hiburan|game|film|nonton': '🎮',
  'gaji|bonus|pendapatan': '💰',
  'pendidikan|kursus|buku': '📚',
  'pakaian|baju|fashion': '👕',
};
// "makanan " → "Makanan" (category names as the AI wrote them)
const tidy = (v: any) => {
  const s = String(v || '').trim().slice(0, 30);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const ACTIONS = ['set_budget', 'add_category', 'set_cutoff', 'set_diet', 'log_fast'] as const;
// A transaction row with its amount and local date/time in the user's time zone
type Tx = { type: string; categoryId: string; note: string; details: string; amt: number; day: string; hhmm: string };

export async function POST(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const question = String(body.text || '').trim();
  if (!question || question.length > 500) return NextResponse.json({ message: 'Pertanyaan tidak valid' }, { status: 400 });
  let tz = 'Asia/Jakarta';
  try {
    if (typeof body.tz === 'string' && body.tz.length < 60) (new Intl.DateTimeFormat('en', { timeZone: body.tz }), (tz = body.tz));
  } catch {}

  try {
    await ensureSheet(SHEETS.FASTS);
    const [txRows, catRows, budgetRows, settingRows, fastRows] = await Promise.all([
      getRows(SHEETS.TRANSACTIONS),
      getRows(SHEETS.CATEGORIES),
      getRows(SHEETS.BUDGETS),
      getRows(SHEETS.SETTINGS),
      getRows(SHEETS.FASTS),
    ]);
    const cats = catRows.filter((c) => c.userId === userId);
    const catName = (id: string) => cats.find((c) => c.id === id)?.name || 'Tanpa Kategori';
    const settings = settingRows.find((s) => s.userId === userId) || {};
    const cutoff = Number(settings.monthlyCutoffDay) || 1;

    const now = new Date();
    const { date: today } = localParts(now, tz);
    const txs = txRows
      .filter((t) => t.userId === userId)
      .map((t): Tx => {
        const when = localParts(new Date(t.date), tz);
        return {
          type: t.type,
          categoryId: t.categoryId,
          note: t.note,
          details: t.details,
          amt: Number(t.amount) || 0,
          day: when.date,
          hhmm: `${pad(Math.floor(when.minutes / 60))}:${pad(when.minutes % 60)}`,
        };
      })
      .sort((a, b) => (b.day + b.hhmm).localeCompare(a.day + a.hhmm));

    const sum = (list: typeof txs, type: string) => list.filter((t) => t.type === type).reduce((a, t) => a + t.amt, 0);
    const inRange = (from: string, to: string) => txs.filter((t) => t.day >= from && t.day <= to);
    const byCat = (list: typeof txs) => {
      const m: Record<string, number> = {};
      list.filter((t) => t.type === 'expense').forEach((t) => (m[catName(t.categoryId)] = (m[catName(t.categoryId)] || 0) + t.amt));
      return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${rupiah(v)}`).join(', ') || '-';
    };
    const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
    const cur = periodOf(today, cutoff);
    const prev = periodOf(shift(cur.start, -1), cutoff);
    const todayTx = inRange(today, today);
    const yday = shift(today, -1);
    const curTx = inRange(cur.start, cur.end);
    const prevTx = inRange(prev.start, prev.end);

    const budgets = budgetRows
      .filter((b) => b.userId === userId && Number(b.amount) > 0)
      .map((b) => {
        const spent = curTx.filter((t) => t.type === 'expense' && t.categoryId === b.categoryId).reduce((a, t) => a + t.amt, 0);
        return `${catName(b.categoryId)}: terpakai ${rupiah(spent)} dari ${rupiah(Number(b.amount))} (${Math.round((spent / Number(b.amount)) * 100)}%)`;
      });
    const fasts = fastRows
      .filter((f) => f.userId === userId)
      .sort((a, b) => b.start.localeCompare(a.start))
      .slice(0, 7)
      .map((f) => {
        const h = f.end ? ((new Date(f.end).getTime() - new Date(f.start).getTime()) / 3600_000).toFixed(1) : null;
        return `${localParts(new Date(f.start), tz).date}: ${h ? `${h} jam dari target ${f.targetHours}` : 'sedang berjalan'}`;
      });

    const facts = [
      `Hari ini ${today} (${['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'][dow]}).`,
      `Hari ini: pengeluaran ${rupiah(sum(todayTx, 'expense'))} (${todayTx.filter((t) => t.type === 'expense').length} transaksi), pemasukan ${rupiah(sum(todayTx, 'income'))}. Per kategori: ${byCat(todayTx)}.`,
      `Kemarin (${yday}): pengeluaran ${rupiah(sum(inRange(yday, yday), 'expense'))}.`,
      `Minggu ini (${shift(today, -dow)} s/d ${today}): pengeluaran ${rupiah(sum(inRange(shift(today, -dow), today), 'expense'))}.`,
      `Periode gajian sekarang (cut-off tgl ${cutoff}): ${cur.start} s/d ${cur.end}. Pengeluaran ${rupiah(sum(curTx, 'expense'))}, pemasukan ${rupiah(sum(curTx, 'income'))}. Per kategori: ${byCat(curTx)}.`,
      `Periode sebelumnya ${prev.start} s/d ${prev.end}: pengeluaran ${rupiah(sum(prevTx, 'expense'))}, pemasukan ${rupiah(sum(prevTx, 'income'))}. Per kategori: ${byCat(prevTx)}.`,
      `Anggaran periode ini: ${budgets.join('; ') || 'belum ada anggaran'}.`,
      `Diet intermiten: ${settings.fastAck === '1' && settings.fastProtocol ? `pola ${settings.fastProtocol}, jendela makan mulai ${settings.fastEatStart || '12:00'}` : 'tidak aktif'}. Riwayat puasa: ${fasts.join('; ') || '-'}.`,
      `Total semua transaksi tercatat: ${txs.length}.`,
    ].join('\n');

    const since = shift(today, -120);
    const lines = txs
      .filter((t) => t.day >= since)
      .slice(0, 400)
      .map((t) => {
        let items = '';
        try {
          const d = JSON.parse(t.details || '[]');
          if (Array.isArray(d) && d.length) items = ' | barang: ' + d.map((x: any) => x.name).join(', ');
        } catch {}
        return `${t.day} ${t.hhmm}|${t.type === 'expense' ? '-' : '+'}${t.amt}|${catName(t.categoryId)}|${(t.note || '').slice(0, 80)}${items.slice(0, 120)}`;
      })
      .join('\n');

    const out = await generateJson(
      [
        {
          text: `Kamu asisten keuangan pribadi di aplikasi MoneYudi. Jawab dalam bahasa Indonesia yang santai dan singkat (maksimal 5 kalimat, atau daftar pendek pakai "- "). Format uang: Rp25.000.
Aturan:
- Untuk total/jumlah, PAKAI angka di RINGKASAN (sudah dihitung akurat). Jangan menjumlah sendiri kalau angkanya sudah ada.
- Untuk pertanyaan riwayat spesifik (mis. "kapan terakhir beli nasi"), cari di TRANSAKSI (format: tanggal jam|±nominal|kategori|catatan | barang). Sebut tanggal dan nominalnya.
- Jika data tidak ada, bilang jujur. Jangan mengarang angka atau transaksi.
- Jika user minta mengubah pengaturan, isi "actions" (maks 3). Di "answer" JANGAN bilang sudah diubah/berhasil: katakan apa yang AKAN diubah dan minta user menekan tombol "Terapkan" di bawah. Untuk add_category pilih emoji yang cocok (mis. 🍽️ makanan, ⛽ bensin, 💊 kesehatan). Tipe action:
  set_budget {categoryId, amount} · add_category {name, icon (1 emoji), typeScope expense/income/both} · set_cutoff {day 1-31} · set_diet {protocol salah satu ${Object.keys(PROTOCOLS).join('/')}, eatStart "HH:MM"} · log_fast {date "YYYY-MM-DD" = tanggal puasa SELESAI/buka, endTime "HH:MM" jam buka (kosongkan kalau tidak disebut), hours lama puasa dalam jam (kosongkan kalau user cuma bilang berhasil/sesuai target)}
  log_fast untuk mencatat puasa yang SUDAH terjadi (mis. "kemarin saya puasa dan berhasil", "tadi pagi puasa 18 jam"). Hitung tanggal dari RINGKASAN (hari ini/kemarin). Kalau user bilang gagal/batal tanpa jam, tanya berapa jam dan actions = [].
  SELALU cek daftar KATEGORI dulu (abaikan huruf besar/kecil): kalau kategorinya SUDAH ada, pakai categoryId-nya dan JANGAN usulkan add_category atau bilang "kategori baru".
  categoryId WAJIB dari daftar KATEGORI. Kalau kategori yang diminta belum ada: usulkan add_category DULU, lalu set_budget dengan "name" kategori baru itu (categoryId dikosongkan).
- Jika bukan permintaan mengubah pengaturan, actions = [].

KATEGORI: ${JSON.stringify(cats.map((c) => ({ id: c.id, name: c.name, typeScope: c.typeScope })))}

RINGKASAN:
${facts}

TRANSAKSI (120 hari terakhir, terbaru dulu):
${lines || '(belum ada transaksi)'}

PERTANYAAN USER: ${JSON.stringify(question)}`,
        },
      ],
      {
        type: 'OBJECT',
        properties: {
          answer: { type: 'STRING' },
          actions: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                type: { type: 'STRING', enum: [...ACTIONS] },
                categoryId: { type: 'STRING' },
                amount: { type: 'NUMBER' },
                name: { type: 'STRING' },
                icon: { type: 'STRING' },
                typeScope: { type: 'STRING', enum: ['expense', 'income', 'both'] },
                day: { type: 'NUMBER' },
                protocol: { type: 'STRING' },
                eatStart: { type: 'STRING' },
                date: { type: 'STRING' },
                endTime: { type: 'STRING' },
                hours: { type: 'NUMBER' },
              },
              required: ['type'],
            },
          },
        },
        required: ['answer', 'actions'],
      },
    );

    // Never trust model output: keep only valid actions and write the button label ourselves
    const actions = (Array.isArray(out.actions) ? out.actions : [])
      .slice(0, 3)
      .map((a: any) => {
        if (a.type === 'set_budget') {
          const amount = Math.round(Number(a.amount));
          if (!(amount > 0 && amount <= 1_000_000_000)) return null;
          // The model sometimes gives the category name instead of its id → accept either
          const c = cats.find((x) => x.id === a.categoryId) || cats.find((x) => x.name.toLowerCase() === tidy(a.categoryId || a.name).toLowerCase());
          if (c) return { type: a.type, categoryId: c.id, amount, label: `Atur anggaran ${c.icon || ''} ${c.name} jadi ${rupiah(amount)}` };
          // Budget for a category proposed in the same answer (created first, resolved by name in the app)
          const pending = (out.actions as any[]).find((x) => x?.type === 'add_category' && tidy(x.name).toLowerCase() === tidy(a.name).toLowerCase());
          if (!pending) return null;
          return { type: a.type, categoryId: '', name: tidy(a.name), amount, label: `Atur anggaran ${tidy(a.name)} jadi ${rupiah(amount)}` };
        }
        if (a.type === 'add_category') {
          const name = tidy(a.name);
          if (!name || cats.some((c) => c.name.toLowerCase() === name.toLowerCase())) return null;
          // The model often leaves icon empty → pick one from the name for common categories
          const guess = Object.entries(ICON_HINTS).find(([re]) => new RegExp(re, 'i').test(name))?.[1];
          const icon = Array.from(String(a.icon || guess || '📦').trim())[0] || '📦';
          const typeScope = ['expense', 'income', 'both'].includes(a.typeScope) ? a.typeScope : 'expense';
          return { type: a.type, name, icon, typeScope, label: `Tambah kategori ${icon} ${name}` };
        }
        if (a.type === 'set_cutoff') {
          const day = Math.round(Number(a.day));
          if (!(day >= 1 && day <= 31)) return null;
          return { type: a.type, day, label: `Ubah tanggal cut-off jadi tanggal ${day}` };
        }
        if (a.type === 'set_diet') {
          if (!PROTOCOLS[a.protocol]) return null;
          const eatStart = /^([01]\d|2[0-3]):[0-5]\d$/.test(a.eatStart) ? a.eatStart : settings.fastEatStart || '12:00';
          return { type: a.type, protocol: a.protocol, eatStart, label: `Atur diet ${PROTOCOLS[a.protocol].label}, makan mulai ${eatStart}` };
        }
        if (a.type === 'log_fast') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date || '')) return null;
          const target = PROTOCOLS[settings.fastProtocol]?.fast;
          const hours = Number(a.hours) > 0 ? Math.round(Number(a.hours) * 2) / 2 : target || 16;
          if (!(hours >= 1 && hours <= 48)) return null;
          const endTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(a.endTime) ? a.endTime : settings.fastEatStart || '12:00';
          let end = zonedToUtc(a.date, endTime, tz);
          if (end.getTime() > now.getTime()) end = now; // "tadi" → can't end in the future
          const start = new Date(end.getTime() - hours * 3600_000);
          if (start.getTime() < now.getTime() - 7 * 24 * 3600_000) return null;
          const targetHours = target || ([14, 16, 18, 20, 23].includes(hours) ? hours : 16);
          const fmt = (d: Date) => new Intl.DateTimeFormat('id-ID', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
          return {
            type: a.type,
            start: start.toISOString(),
            end: end.toISOString(),
            targetHours,
            label: `Catat puasa ${hours} jam (${fmt(start)} → ${fmt(end)})${hours >= targetHours ? ' ✓ berhasil' : ''}`,
          };
        }
        return null;
      })
      .filter(Boolean);

    let answer = String(out.answer || '').trim().slice(0, 1200) || 'Maaf, aku belum bisa menjawab itu.';
    // Model proposed changes but none survived validation → don't leave the user looking for a button
    if (!actions.length && Array.isArray(out.actions) && out.actions.length)
      answer += '\n\n(Maaf, perubahannya belum bisa disiapkan. Coba sebut nama kategori yang ada, mis. "atur anggaran Makanan 1 juta".)';
    return NextResponse.json({ answer, actions });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: e instanceof AiError ? e.status : 500 });
  }
}
