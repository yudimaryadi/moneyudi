'use client'

import React, { useEffect, useState } from 'react'
import { apiClient } from '../lib/api-client'

export type Place = Awaited<ReturnType<typeof apiClient.foodAi>>['places'][number]
export type MealBudget = { perMeal: number | null; source: 'anggaran' | 'riwayat' | null }
type Slot = 'siang' | 'sore'

const KEY = 'moneyudi_food_v1'
const fmt = (n: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
const fmtK = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}rb` : `${n}`)
export const slotNow = (d = new Date()): Slot => (d.getHours() < 15 ? 'siang' : 'sore')

type Cache = { date: string; slot: Slot; places: Place[] }
const today = () => new Date().toLocaleDateString('sv-SE')
const loadCache = (slot: Slot): Place[] | null => {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null') as Cache | null
    return c && c.date === today() && c.slot === slot ? c.places : null
  } catch {
    return null
  }
}
const saveCache = (slot: Slot, places: Place[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ date: today(), slot, places }))
  } catch {}
}

// OpenStreetMap eatery list per ~1 km area (2-decimal lat/lng), reused for 7 days so the
// slow public Overpass servers are queried rarely. Only rounded area key is stored, not your position.
const POOL_KEY = 'moneyudi_food_pool_v1'
const POOL_TTL = 7 * 24 * 60 * 60 * 1000
const areaKey = (lat: number, lng: number) => `${lat.toFixed(2)},${lng.toFixed(2)}`
const loadPool = (lat: number, lng: number): unknown[] | undefined => {
  try {
    const c = JSON.parse(localStorage.getItem(POOL_KEY) || 'null')
    if (c && c.key === areaKey(lat, lng) && Date.now() - c.at < POOL_TTL && Array.isArray(c.pool)) return c.pool
  } catch {}
}
const savePool = (lat: number, lng: number, pool: unknown[]) => {
  try {
    localStorage.setItem(POOL_KEY, JSON.stringify({ key: areaKey(lat, lng), at: Date.now(), pool }))
  } catch {}
}

// Browser location, asked only when the user taps search; never stored
const locate = () =>
  new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Browser tidak mendukung lokasi'))
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60 * 1000 })
  })

export function FoodCard({
  budget,
  recent,
  onLog,
  mode = null,
}: {
  budget: MealBudget
  recent: string[]
  onLog: (p: Place) => void
  mode?: 'buka' | 'akhir' | null // intermittent fasting phase, when the diet feature is on
}) {
  const slot = slotNow()
  const [places, setPlaces] = useState<Place[] | null>(null)
  const [status, setStatus] = useState<'idle' | 'locating' | 'loading'>('idle')
  const [error, setError] = useState('')

  useEffect(() => setPlaces(loadCache(slot)), [slot])

  const search = async (more = false) => {
    setError('')
    try {
      setStatus('locating')
      const pos = await locate()
      setStatus('loading')
      const { latitude: lat, longitude: lng } = pos.coords
      const r = await apiClient.foodAi({
        lat,
        lng,
        slot,
        budget: budget.perMeal,
        recent,
        exclude: more && places ? places.map((p) => p.name) : [],
        mode,
        pool: loadPool(lat, lng),
      })
      if (r.pool) savePool(lat, lng, r.pool)
      setPlaces(r.places)
      saveCache(slot, r.places)
    } catch (e: any) {
      // GeolocationPositionError: 1 = denied, 2 = unavailable, 3 = timeout
      if (e?.code === 1) setError('Izin lokasi ditolak. Aktifkan lokasi untuk situs ini di pengaturan browser.')
      else if (e?.code) setError('Lokasi tidak bisa didapat. Pastikan GPS aktif lalu coba lagi.')
      else setError(e?.message || 'Gagal mencari rekomendasi')
    } finally {
      setStatus('idle')
    }
  }

  // Over-budget places are still shown (user's choice), just after the ones that fit
  const overBy = (p: Place) => (budget.perMeal !== null && p.price !== null && p.price > budget.perMeal ? p.price - budget.perMeal : 0)
  const sorted = places ? [...places].sort((a, b) => Number(overBy(a) > 0) - Number(overBy(b) > 0)) : []

  const busy = status !== 'idle'
  const title =
    mode === 'buka' ? 'Mau buka puasa pakai apa?' : mode === 'akhir' ? 'Makan terakhir sebelum puasa' : slot === 'siang' ? 'Mau makan apa siang ini?' : 'Mau makan apa sore ini?'

  return (
    <section aria-labelledby="food-title" className="rounded-2xl border border-slate-200 bg-surface p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid place-items-center w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-500/20 text-xl flex-shrink-0" aria-hidden="true">
          🍽️
        </span>
        <div className="flex-1 min-w-0">
          <h2 id="food-title" className="font-semibold text-slate-800 leading-tight">{title}</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {budget.perMeal !== null ? (
              <>
                Budget ±<span className="font-semibold text-slate-700">{fmt(budget.perMeal)}</span>/makan
                {budget.source === 'anggaran' ? ' · dari sisa anggaran makan' : ' · dari rata-rata makanmu'}
              </>
            ) : (
              'Rekomendasi tempat makan di dekatmu'
            )}
          </p>
        </div>
      </div>

      {!places && (
        <button
          onClick={() => search()}
          disabled={busy}
          className="mt-4 w-full h-11 rounded-xl bg-[#11b981] text-white font-semibold hover:bg-[#0f9f73] disabled:opacity-60 flex items-center justify-center gap-2"
        >
          {busy && <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />}
          {status === 'locating' ? 'Mencari lokasimu…' : status === 'loading' ? 'Mencari tempat makan…' : '📍 Cari dekat saya'}
        </button>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      )}

      {places && (
        <>
          <ul className="mt-4 space-y-3">
            {sorted.map((p) => (
              <li key={p.mapsUrl || p.name} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 break-words">{p.name}</p>
                    {p.menu && <p className="text-sm text-slate-600">{p.menu}</p>}
                    {p.kind && <p className="text-xs text-slate-400 capitalize">{p.kind}</p>}
                  </div>
                  {p.price !== null && (
                    <span className="flex-shrink-0 text-right">
                      <span
                        className={`inline-block rounded-lg px-2 py-1 text-xs font-semibold tabular-nums ${
                          overBy(p) ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        ±{fmtK(p.price)}
                      </span>
                      <span className={`block mt-0.5 text-[10px] font-medium ${overBy(p) ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700'}`}>
                        {overBy(p) ? `+${fmtK(overBy(p))} dari budget` : budget.perMeal !== null ? 'Masuk budget' : ''}
                      </span>
                      <span className="block text-[10px] text-slate-400">perkiraan</span>
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">
                  {['📍 ' + p.distance, p.openNow === true ? 'Buka' : p.openNow === false ? 'Tutup' : null].filter(Boolean).join(' · ')}
                </p>
                {p.reason && <p className="mt-2 text-sm text-emerald-700">✨ {p.reason}</p>}
                <div className="mt-3 flex gap-2">
                  <a
                    href={p.mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Lihat ulasan ${p.name} di Google Maps`}
                    className="flex-1 h-10 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1"
                  >
                    ⭐ Ulasan di <span translate="no">Google Maps</span>
                  </a>
                  <button
                    onClick={() => onLog(p)}
                    className="flex-1 h-10 rounded-lg bg-[#11b981] text-white text-sm font-semibold hover:bg-[#0f9f73]"
                  >
                    Catat makan di sini
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <button
            onClick={() => search(true)}
            disabled={busy}
            className="mt-3 w-full h-11 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {busy && <span className="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />}
            {busy ? 'Mencari…' : '🔄 Pilihan lain'}
          </button>
          <p className="mt-3 text-[11px] text-slate-400">
            Data tempat ©{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
              OpenStreetMap contributors
            </a>
            . Harga adalah perkiraan AI; cek ulasan dan jam buka di <span translate="no">Google Maps</span>.
          </p>
        </>
      )}
    </section>
  )
}
