import { NextRequest, NextResponse } from 'next/server';
import { verifyToken } from '@/lib/auth';
import { generateJson, AiError } from '@/lib/gemini';

// Free lunch/dinner recommendations (no billing needed):
// 1. Nearby eateries from OpenStreetMap data via Photon (komoot), Nominatim as fallback — no key
//    (Overpass was dropped: its public servers were often at capacity, 15-45s or failing)
// 2. Gemini free tier picks 4 of them for the per-meal budget and recent meals, estimating prices
// 3. Reviews: a free Google Maps URL per place (opens Maps search; no API key, no billing)

export const maxDuration = 30; // Gemini step can take a few seconds; Vercel free default is 10s

const UA = { 'User-Agent': 'moneyudi-pwa/1.0 (personal finance app)' }; // required by both services
const AMENITIES = ['restaurant', 'fast_food', 'cafe', 'food_court'];

// Raw eatery list. The client caches it per ~1 km area for 7 days and sends it back as `pool`,
// so the map services are queried about once per area per week.
type PoolItem = { id: string; name: string; kind: string; cuisine: string; hours: string; address: string; lat: number; lng: number };
type Eatery = PoolItem & { meters: number };

// Great-circle distance in meters
function distanceM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(a)));
}

// Photon reverse: all eatery types within radius in one ~1s call (no cuisine/opening hours)
async function photon(lat: number, lng: number, radiusKm: number): Promise<PoolItem[]> {
  const tags = AMENITIES.map((t) => `osm_tag=amenity:${t}`).join('&');
  const res = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&radius=${radiusKm}&limit=50&${tags}`, {
    headers: UA,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`photon ${res.status}`);
  const j = await res.json();
  return (j.features || [])
    .map((f: any): PoolItem | null => {
      const p = f.properties || {};
      const [plng, plat] = f.geometry?.coordinates || [];
      if (!p.name || plat == null) return null;
      return {
        id: `${p.osm_type}${p.osm_id}`,
        name: String(p.name).slice(0, 80),
        kind: String(p.osm_value || ''),
        cuisine: '',
        hours: '',
        address: [p.street, p.district || p.city].filter(Boolean).join(', ').slice(0, 80),
        lat: Number(plat),
        lng: Number(plng),
      };
    })
    .filter(Boolean);
}

// Nominatim fallback (restaurants only, but includes cuisine and opening hours)
async function nominatim(lat: number, lng: number, radiusKm: number): Promise<PoolItem[]> {
  const d = radiusKm / 111; // ~degrees
  const viewbox = [lng - d, lat + d, lng + d, lat - d].join(',');
  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent('[restaurant]')}&viewbox=${viewbox}&bounded=1&limit=40&extratags=1`,
    { headers: UA, signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) throw new Error(`nominatim ${res.status}`);
  const j = await res.json();
  return (Array.isArray(j) ? j : [])
    .filter((e: any) => e.name)
    .map((e: any) => ({
      id: `${e.osm_type}${e.osm_id}`,
      name: String(e.name).slice(0, 80),
      kind: String(e.type || ''),
      cuisine: String(e.extratags?.cuisine || '').replace(/;/g, ', ').slice(0, 60),
      hours: String(e.extratags?.opening_hours || '').slice(0, 80),
      address: String(e.display_name || '').split(',').slice(1, 3).join(',').trim().slice(0, 80),
      lat: Number(e.lat),
      lng: Number(e.lon),
    }));
}

async function fetchPool(lat: number, lng: number, radiusKm: number): Promise<PoolItem[]> {
  for (const source of [photon, nominatim]) {
    try {
      const items = await source(lat, lng, radiusKm);
      if (items.length) return items;
    } catch {
      // timeout / error → next source
    }
  }
  throw new AiError('Layanan peta (OpenStreetMap) sedang sibuk. Coba lagi sebentar.', 503);
}

// Pool sent back by the client (its own cache) — validate shape and size
function cleanPool(input: any): PoolItem[] {
  if (!Array.isArray(input)) return [];
  const s = (v: any, n: number) => String(v ?? '').slice(0, n);
  return input
    .slice(0, 150)
    .map((p: any) => ({
      id: s(p?.id, 40),
      name: s(p?.name, 80),
      kind: s(p?.kind, 20),
      cuisine: s(p?.cuisine, 60),
      hours: s(p?.hours, 80),
      address: s(p?.address, 80),
      lat: Number(p?.lat),
      lng: Number(p?.lng),
    }))
    .filter((p) => p.id && p.name && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180);
}

export async function POST(req: NextRequest) {
  const userId = verifyToken(req);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  const b = await req.json().catch(() => ({}));
  const lat = Number(b.lat);
  const lng = Number(b.lng);
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return NextResponse.json({ message: 'Lokasi tidak valid' }, { status: 400 });
  const slot = b.slot === 'sore' ? 'sore' : 'siang';
  const budget = Number(b.budget) > 0 ? Math.min(10_000_000, Math.round(Number(b.budget))) : null;
  const list = (a: any, n: number) =>
    (Array.isArray(a) ? a : []).slice(0, n).map((x) => String(x).slice(0, 60)).filter(Boolean);
  const recent = list(b.recent, 10);
  const exclude = new Set(list(b.exclude, 20).map((x) => x.toLowerCase()));
  // Intermittent fasting phase (from the diet feature)
  const fastNote =
    b.mode === 'buka'
      ? 'User baru BUKA PUASA (puasa intermiten): utamakan makanan tinggi protein & serat, tidak terlalu manis/berminyak.'
      : b.mode === 'akhir'
        ? 'Ini MAKAN TERAKHIR sebelum puasa intermiten panjang: utamakan yang mengenyangkan lama (protein, serat), porsi wajar.'
        : '';

  try {
    let pool = cleanPool(b.pool);
    let freshPool: PoolItem[] | undefined;
    if (pool.length === 0) {
      // Widen once if the neighbourhood is sparse on OpenStreetMap
      pool = await fetchPool(lat, lng, 1.5);
      if (pool.length < 6) pool = await fetchPool(lat, lng, 3.5);
      freshPool = pool;
    }

    const candidates: Eatery[] = pool
      .filter((p) => !exclude.has(p.name.toLowerCase()))
      .map((p) => ({ ...p, meters: distanceM(lat, lng, p.lat, p.lng) }))
      .sort((a, b) => a.meters - b.meters)
      .slice(0, 40);
    if (candidates.length === 0)
      return NextResponse.json({ message: 'Belum ada tempat makan lain di sekitarmu yang tercatat di OpenStreetMap.', pool: freshPool }, { status: 404 });

    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', hour: '2-digit', minute: '2-digit' });
    const out = await generateJson(
      [
        {
          text: `Kamu teman yang bantu memilih tempat makan ${slot === 'siang' ? 'siang' : 'sore/malam'} di Indonesia. Sekarang ${now} WIB.
${budget ? `Budget per makan sekitar Rp${budget}. Pilih 2-3 tempat yang kira-kira masuk budget DAN 1-2 tempat bagus yang lebih mahal (tetap tampilkan, user ingin bisa memilih).` : 'Pilih tempat yang beragam harga.'}
${fastNote}
${recent.length ? `Baru-baru ini user makan: ${recent.join('; ')}. Utamakan jenis makanan yang berbeda.` : ''}
Pilih TEPAT 4 tempat dari daftar kandidat di bawah (pakai id-nya, jangan mengarang tempat lain). Utamakan yang dekat dan kemungkinan buka sekarang.
Untuk tiap tempat isi:
- id: id kandidat
- menu: menu yang cocok dipesan (tebak wajar dari nama/jenis tempat)
- price: PERKIRAAN harga satu porsi dalam rupiah (angka bulat), berdasarkan jenis tempat & harga umum di Indonesia
- openNow: true/false hanya jika jam buka (hours) diketahui dan jelas; selain itu null
- reason: alasan singkat bahasa Indonesia, maksimal 12 kata, tentang jenis makanan/variasi/suasana. JANGAN menyebut harga, budget, atau angka jarak (aplikasi sudah menampilkannya sendiri).
Kandidat (meters = jarak dari user): ${JSON.stringify(candidates.map(({ id, name, kind, cuisine, hours, meters }) => ({ id, name, kind, cuisine, hours, meters })))}`,
        },
      ],
      {
        type: 'OBJECT',
        properties: {
          picks: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                id: { type: 'STRING' },
                menu: { type: 'STRING' },
                price: { type: 'NUMBER', nullable: true },
                openNow: { type: 'BOOLEAN', nullable: true },
                reason: { type: 'STRING' },
              },
              required: ['id', 'reason'],
            },
          },
        },
        required: ['picks'],
      },
    );

    const byId = new Map(candidates.map((c) => [c.id, c]));
    const seen = new Set<string>();
    const s = (v: any, n: number) => String(v ?? '').trim().slice(0, n);
    const kinds: Record<string, string> = { restaurant: 'restoran', fast_food: 'cepat saji', cafe: 'kafe', food_court: 'food court' };
    const places = (Array.isArray(out.picks) ? out.picks : [])
      .map((p: any) => ({ p, c: byId.get(String(p.id)) }))
      .filter(({ c }: any) => c && !seen.has(c.id) && seen.add(c.id)) // only real candidates, no duplicates
      .slice(0, 4)
      .map(({ p, c }: { p: any; c: Eatery }) => ({
        name: c.name,
        kind: [c.cuisine, kinds[c.kind] || ''].filter(Boolean).join(' · '),
        menu: s(p.menu, 80),
        price: Number.isFinite(Number(p.price)) && p.price !== null ? Math.max(0, Math.round(Number(p.price) / 1000) * 1000) : null,
        distance: c.meters < 1000 ? `${c.meters} m` : `${(c.meters / 1000).toFixed(1).replace('.', ',')} km`,
        openNow: typeof p.openNow === 'boolean' && c.hours ? p.openNow : null,
        reason: s(p.reason, 160),
        // Free Google Maps URL (no key): opens the place search so the user can read reviews
        mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([c.name, c.address].filter(Boolean).join(', '))}`,
      }));

    if (places.length === 0) return NextResponse.json({ message: 'AI belum bisa memilih tempat. Coba lagi.', pool: freshPool }, { status: 502 });
    return NextResponse.json({ places, pool: freshPool });
  } catch (e: any) {
    return NextResponse.json({ message: e.message }, { status: e instanceof AiError ? e.status : 500 });
  }
}
