import { NextRequest, NextResponse } from 'next/server';
import { verifyToken } from '@/lib/auth';
import { generateJson, AiError } from '@/lib/gemini';

// One "word of the day" for an Indonesian learner, on a random everyday topic (not only money).
// Body: { avoid: string[] (words already in their deck) }
export async function POST(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const clean = (a: any, max: number) =>
    (Array.isArray(a) ? a : []).slice(0, max).map((x) => String(x).slice(0, 40)).filter(Boolean);
  const avoid = clean(body.avoid, 300);
  // Rotate the theme server-side so words don't cluster around one subject
  const THEMES = ['pekerjaan & kantor', 'perasaan & emosi', 'perjalanan & liburan', 'kesehatan & olahraga', 'makanan & memasak',
    'hubungan & pertemanan', 'teknologi & internet', 'rumah & kegiatan harian', 'alam & cuaca', 'belajar & sekolah',
    'hiburan, film & musik', 'belanja & uang', 'percakapan santai & ungkapan', 'sifat & kepribadian', 'kota & transportasi'];
  const theme = THEMES[Math.floor(Math.random() * THEMES.length)];

  const prompt = `Kamu guru bahasa Inggris untuk orang Indonesia (level menengah, B1-B2).
Pilih SATU kata bahasa Inggris yang berguna dalam kehidupan sehari-hari. Tema kali ini: ${theme}.
JANGAN pilih kata ini (sudah dipelajari): ${JSON.stringify(avoid)}.
Hindari kata terlalu dasar (buy, money, food) dan terlalu langka.
Isi:
- word: kata dasar huruf kecil (boleh phrasal verb 2 kata)
- partOfSpeech: noun/verb/adjective/adverb/phrasal verb
- phonetic: IPA
- meaningId: arti bahasa Indonesia yang natural (singkat)
- meaningEn: definisi bahasa Inggris sederhana
- examples: 2 kalimat contoh natural dalam situasi sehari-hari, masing-masing dengan terjemahan Indonesia (en, id)
- tip: 1 kalimat tips mengingat atau pengucapan, dalam bahasa Indonesia`;

  try {
    const out = await generateJson([{ text: prompt }], {
      type: 'OBJECT',
      properties: {
        word: { type: 'STRING' },
        partOfSpeech: { type: 'STRING' },
        phonetic: { type: 'STRING' },
        meaningId: { type: 'STRING' },
        meaningEn: { type: 'STRING' },
        examples: {
          type: 'ARRAY',
          items: { type: 'OBJECT', properties: { en: { type: 'STRING' }, id: { type: 'STRING' } }, required: ['en', 'id'] },
        },
        tip: { type: 'STRING' },
      },
      required: ['word', 'meaningId', 'meaningEn', 'examples'],
    });

    const word = String(out.word || '').trim().toLowerCase().slice(0, 40);
    if (!/^[a-z][a-z' -]*$/.test(word)) return NextResponse.json({ message: 'AI tidak memberi kata yang valid, coba lagi' }, { status: 502 });
    const s = (v: any, n: number) => String(v || '').trim().slice(0, n);
    return NextResponse.json({
      word,
      partOfSpeech: s(out.partOfSpeech, 20),
      phonetic: s(out.phonetic, 40),
      meaningId: s(out.meaningId, 120),
      meaningEn: s(out.meaningEn, 200),
      examples: (Array.isArray(out.examples) ? out.examples : [])
        .slice(0, 2)
        .map((e: any) => ({ en: s(e?.en, 200), id: s(e?.id, 200) }))
        .filter((e: any) => e.en),
      tip: s(out.tip, 200),
    });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: e instanceof AiError ? e.status : 500 });
  }
}
