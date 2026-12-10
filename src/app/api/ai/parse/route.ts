import { NextRequest, NextResponse } from 'next/server';
import { getRows, SHEETS, cleanDetails } from '@/lib/sheets';
import { verifyToken } from '@/lib/auth';
import { generateJson, AiError } from '@/lib/gemini';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_B64 = 3_000_000; // ~2.2MB; client mengecilkan foto dulu

export async function POST(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  const { text = '', image, mimeType } = await req.json();
  if (typeof text !== 'string' || text.length > 500) {
    return NextResponse.json({ message: 'Teks tidak valid' }, { status: 400 });
  }
  if (image && (typeof image !== 'string' || image.length > MAX_IMAGE_B64 || !IMAGE_TYPES.includes(mimeType))) {
    return NextResponse.json({ message: 'Gambar tidak valid / terlalu besar' }, { status: 400 });
  }
  if (!text.trim() && !image) return NextResponse.json({ message: 'Isi teks atau foto struk' }, { status: 400 });

  try {
    const cats = (await getRows(SHEETS.CATEGORIES)).filter(c => c.userId === userId);
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }); // YYYY-MM-DD

    const prompt = `Kamu parser transaksi keuangan. Hari ini ${today}.
Tentukan dulu intent input user:
- "transaksi": user mencatat pengeluaran/pemasukan (mis. "nasi 20k", "gajian 8jt", atau foto struk).
- "pertanyaan": user BERTANYA tentang data keuangannya, laporan, riwayat, anggaran, atau diet (mis. "berapa pengeluaran saya hari ini?", "kapan terakhir beli nasi?", "kategori apa paling boros bulan ini?").
- "perintah": user MINTA MENGUBAH pengaturan: anggaran kategori, tambah kategori, tanggal cut-off, pola diet, atau MENCATAT puasa yang sudah dilakukan (mis. "atur anggaran makanan 1 juta", "ubah cut-off ke tanggal 25", "kemarin saya puasa dan berhasil").
Foto struk selalu "transaksi". Jika intent bukan "transaksi", items = [].
Jika intent "transaksi", ubah input menjadi daftar transaksi (items).
Aturan transaksi:
- Satu teks bisa berisi beberapa transaksi ("nasi 20k, kopi 15k" = 2 item). Satu barang/aktivitas = satu item.
- Jika ada foto struk/nota: buat SATU item dengan TOTAL yang dibayar, title = nama toko/jenis belanja, description = ringkasan barang, date = tanggal di struk (jika terbaca). Isi details dengan setiap baris barang di struk: name (nama barang, rapikan singkatan), qty (jumlah, default 1), price (harga ASLI per satuan sebelum diskon). Jika barang itu kena diskon/potongan/promo/hemat (biasanya baris di bawahnya, mis. "DISC", "POT", "HEMAT", "PROMO", angka minus, atau harga dicoret), isi discount = total potongan rupiah untuk baris barang itu (angka positif); jika tidak ada diskon, discount = 0. Jangan masukkan baris diskon, TOTAL, TUNAI, KEMBALI, PPN sebagai barang terpisah. Amount transaksi tetap TOTAL yang dibayar.
- Untuk input teks biasa, details = [].
- amount dalam rupiah, angka bulat. "20K"/"20rb" = 20000, "1.5jt" = 1500000, "25 ribu" = 25000.
- type "income" untuk gaji/terima/dapat uang, selain itu "expense".
- categoryId = id dari daftar kategori di bawah yang cocok (sesuai typeScope). Jika TIDAK ADA yang benar-benar cocok, isi categoryId = "" dan isi newCategory dengan saran kategori baru: name (1-2 kata, umum, mis. "Transportasi", "Kesehatan") dan icon (1 emoji). Jika ada yang cocok, newCategory dikosongkan.
- title singkat (maks 4 kata), description satu kalimat pendek, bahasa Indonesia.
- date format YYYY-MM-DD; "kemarin" = sehari sebelum hari ini; default hari ini.
Kategori: ${JSON.stringify(cats.map(c => ({ id: c.id, name: c.name, typeScope: c.typeScope })))}
Teks: ${JSON.stringify(text)}`;

    const parts: any[] = [{ text: prompt }];
    if (image) parts.push({ inlineData: { mimeType, data: image } });

    const out = await generateJson(
      parts,
      {
        type: 'OBJECT',
        properties: {
          intent: { type: 'STRING', enum: ['transaksi', 'pertanyaan', 'perintah'] },
          items: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                amount: { type: 'NUMBER' },
                type: { type: 'STRING', enum: ['expense', 'income'] },
                categoryId: { type: 'STRING' },
                newCategory: {
                  type: 'OBJECT',
                  properties: { name: { type: 'STRING' }, icon: { type: 'STRING' } },
                },
                title: { type: 'STRING' },
                description: { type: 'STRING' },
                date: { type: 'STRING' },
                details: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      name: { type: 'STRING' },
                      qty: { type: 'NUMBER' },
                      price: { type: 'NUMBER' },
                      discount: { type: 'NUMBER' },
                    },
                    required: ['name', 'price'],
                  },
                },
              },
              required: ['amount', 'type', 'categoryId', 'title', 'date'],
            },
          },
        },
        required: ['intent', 'items'],
      },
      image ? 30000 : 15000,
    );

    // Valid existing category, else a cleaned suggestion (reusing an existing one if the name matches)
    const pickCategory = (o: any): { categoryId: string; suggestedCategory?: { name: string; icon: string } } => {
      if (cats.some(c => c.id === o.categoryId)) return { categoryId: o.categoryId };
      const name = String(o.newCategory?.name || '').trim().slice(0, 30);
      if (!name) return { categoryId: '' };
      const same = cats.find(c => c.name.trim().toLowerCase() === name.toLowerCase());
      if (same) return { categoryId: same.id };
      const icon = Array.from(String(o.newCategory?.icon || '📦').trim())[0] || '📦'; // one emoji
      return { categoryId: '', suggestedCategory: { name, icon } };
    };

    // Jangan percaya output AI mentah-mentah
    const items = (Array.isArray(out.items) ? out.items : [])
      .slice(0, 20)
      .map((o: any) => ({
        amount: Math.max(0, Math.round(Number(o.amount) || 0)),
        type: o.type === 'income' ? 'income' : 'expense',
        ...pickCategory(o),
        title: String(o.title || '').slice(0, 60),
        description: String(o.description || '').slice(0, 200),
        date: /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : today,
        details: cleanDetails(o.details),
      }))
      .filter((o: any) => o.amount > 0);
    // Questions/commands are answered by /api/ai/ask (it loads the user's data); photos are always transactions
    if (!image && (out.intent === 'pertanyaan' || out.intent === 'perintah')) return NextResponse.json({ intent: out.intent, items: [] });
    if (items.length === 0) return NextResponse.json({ message: 'Tidak ada transaksi terbaca' }, { status: 422 });

    return NextResponse.json({ intent: 'transaksi', items });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: e instanceof AiError ? e.status : 500 });
  }
}
