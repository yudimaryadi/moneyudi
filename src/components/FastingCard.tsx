'use client'

import React, { useEffect, useState } from 'react'
import type { Fast } from '../lib/api-client'
import { PROTOCOLS, fastingStatus, dayResults, streak, fmtDuration, type FastingStatus } from '../lib/fasting'
import { PushToggle } from './PushToggle'

export type FastingSettings = { fastProtocol?: string; fastEatStart?: string; fastAck?: string }

const hhmm = (d: Date) => d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
const addHours = (t: string, h: number) => {
  const [a, b] = t.split(':').map(Number)
  const m = (a * 60 + b + h * 60) % (24 * 60)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
// <input type="datetime-local"> value in local time
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

// Groups flagged by healthdirect (Australian Gov.), Mass General Brigham and others
const SAFETY = [
  'Sedang hamil atau menyusui',
  'Punya diabetes, terutama tipe 1 atau memakai insulin (risiko gula darah terlalu rendah)',
  'Rutin minum obat, mis. obat tekanan darah atau jantung',
  'Punya penyakit jantung atau penyakit ginjal',
  'Berat badan kurang (BMI di bawah 18,5) atau sedang kekurangan gizi',
  'Pernah atau sedang mengalami gangguan makan',
  'Berusia di bawah 18 tahun atau lansia',
]

const SOURCES = [
  { label: 'healthdirect (Pemerintah Australia)', url: 'https://www.healthdirect.gov.au/healthy-living/food-and-nutrition/intermittent-fasting' },
  { label: 'Mass General Brigham', url: 'https://www.massgeneralbrigham.org/en/health-wellness/pros-and-cons-of-intermittent-fasting' },
  { label: 'Johns Hopkins Medicine', url: 'https://www.hopkinsmedicine.org/health/expert-qa/intermittent-fasting-what-is-it-and-how-does-it-work' },
]

function Ring({ pct }: { pct: number }) {
  const r = 52
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 120 120" className="w-32 h-32 -rotate-90" aria-hidden="true">
      <circle cx="60" cy="60" r={r} fill="none" strokeWidth="10" className="stroke-slate-100" />
      <circle
        cx="60"
        cy="60"
        r={r}
        fill="none"
        strokeWidth="10"
        strokeLinecap="round"
        stroke="#11b981"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(1, pct))}
        style={{ transition: 'stroke-dashoffset .6s ease' }}
      />
    </svg>
  )
}

export function FastingCard({
  settings,
  fasts,
  status,
  onSaveSettings,
  onStart,
  onEnd,
  onFixStart,
}: {
  settings: FastingSettings
  fasts: Fast[]
  status: FastingStatus
  onSaveSettings: (s: { fastProtocol: string; fastEatStart?: string; fastAck?: boolean }) => Promise<void>
  onStart: () => Promise<void>
  onEnd: () => Promise<void>
  onFixStart: (iso: string) => Promise<void>
}) {
  const enabled = status.kind !== 'off'
  const [setup, setSetup] = useState(false)
  const [protocol, setProtocol] = useState(settings.fastProtocol || '16:8')
  const [eatStart, setEatStart] = useState(settings.fastEatStart || '12:00')
  const [ack, setAck] = useState(settings.fastAck === '1')
  const [busy, setBusy] = useState(false)
  const [fixing, setFixing] = useState(false)
  const [fixValue, setFixValue] = useState('')
  const [, tick] = useState(0)

  // Re-render every 30s so the timer moves (status itself is recomputed by the parent)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(id)
  }, [])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  // ----- not enabled yet: small invite -----
  if (!enabled && !setup)
    return (
      <button
        onClick={() => setSetup(true)}
        className="w-full flex items-center gap-3 rounded-2xl border border-slate-200 bg-surface p-4 text-left hover:bg-slate-50"
      >
        <span className="grid place-items-center w-10 h-10 rounded-xl bg-violet-100 dark:bg-violet-500/20 text-xl" aria-hidden="true">
          🌙
        </span>
        <span className="flex-1">
          <span className="block font-semibold text-slate-800">Coba diet intermiten?</span>
          <span className="block text-xs text-slate-500">Atur jendela makan, timer puasa jalan otomatis</span>
        </span>
        <span className="text-sm font-semibold text-emerald-600">Atur</span>
      </button>
    )

  // ----- setup / change protocol -----
  if (setup) {
    const p = PROTOCOLS[protocol]
    return (
      <section aria-labelledby="fast-setup" className="rounded-2xl border border-slate-200 bg-surface p-4 sm:p-5 space-y-4">
        <h2 id="fast-setup" className="font-semibold text-slate-800">
          Atur diet intermiten
        </h2>
        <div>
          <p className="text-sm font-medium text-slate-600 mb-2">Pola puasa : makan (jam)</p>
          <div role="radiogroup" aria-label="Pola puasa" className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {Object.entries(PROTOCOLS).map(([key, v]) => (
              <button
                key={key}
                role="radio"
                aria-checked={protocol === key}
                onClick={() => setProtocol(key)}
                className={`rounded-xl border px-2 py-2 text-center transition-colors ${
                  protocol === key ? 'border-[#11b981] bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-700'
                }`}
              >
                <span className="block font-semibold">{v.label}</span>
                <span className="block text-[10px] text-slate-500">{v.note}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <label htmlFor="eat-start" className="block text-sm font-medium text-slate-600 mb-1.5">
            Jendela makan mulai jam
          </label>
          <input id="eat-start" type="time" value={eatStart} onChange={(e) => setEatStart(e.target.value || '12:00')} className="w-full" />
          <p className="mt-1 text-xs text-slate-500">
            Makan pukul {eatStart}–{addHours(eatStart, p.eat)}, puasa {p.fast} jam di luar itu.
          </p>
        </div>
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-500/10 dark:border-amber-500/40 p-3">
          <p className="text-sm font-semibold text-slate-800">Konsultasikan ke dokter dulu jika kamu:</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-slate-700 space-y-0.5">
            {SAFETY.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 w-5 h-5 accent-emerald-600" />
            Saya tidak termasuk kondisi di atas, atau sudah berkonsultasi dengan dokter.
          </label>
          <p className="mt-2 text-[11px] text-slate-500">
            MoneYudi hanya mencatat waktu puasa, bukan nasihat medis. Penelitian menunjukkan diet ini membantu turun berat badan
            sebanding dengan diet kalori biasa; data jangka panjangnya masih terbatas.
          </p>
          <details className="mt-2 text-xs text-slate-600">
            <summary className="cursor-pointer font-medium text-emerald-700 py-1">Pelajari lebih lanjut</summary>
            <ul className="mt-1 space-y-1.5 pl-1">
              {SOURCES.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline">
                    {s.label} ↗
                  </a>
                </li>
              ))}
            </ul>
          </details>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setSetup(false)} className="h-11 px-4 rounded-xl border border-slate-200 text-slate-600 font-medium">
            Batal
          </button>
          <button
            disabled={!ack || busy}
            onClick={() =>
              run(async () => {
                await onSaveSettings({ fastProtocol: protocol, fastEatStart: eatStart, fastAck: true })
                setSetup(false)
              })
            }
            className="flex-1 h-11 rounded-xl bg-[#11b981] text-white font-semibold disabled:opacity-50"
          >
            {busy ? 'Menyimpan…' : enabled ? 'Simpan' : 'Mulai diet'}
          </button>
        </div>
        {enabled && (
          <button
            disabled={busy}
            onClick={() =>
              confirm('Matikan fitur diet? Riwayat puasa tetap tersimpan.') &&
              run(async () => {
                await onSaveSettings({ fastProtocol: '' })
                setSetup(false)
              })
            }
            className="w-full text-sm text-red-600 h-10"
          >
            Matikan fitur diet
          </button>
        )}
      </section>
    )
  }

  // ----- enabled: timer / window -----
  const p = PROTOCOLS[settings.fastProtocol || '16:8']
  const days = dayResults(new Date(), fasts)
  const st = streak(new Date(), fasts)

  return (
    <section aria-labelledby="fast-title" className="rounded-2xl border border-slate-200 bg-surface p-4 sm:p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 id="fast-title" className="font-semibold text-slate-800">
          🌙 Diet {p.label}
        </h2>
        <button onClick={() => setSetup(true)} className="text-xs font-medium text-slate-500 hover:text-slate-700 h-8 px-2">
          Ubah pola
        </button>
      </div>

      {status.kind === 'fasting' && (
        <div className="flex items-center gap-4">
          <div className="relative flex-shrink-0">
            <Ring pct={status.elapsedMs / status.targetMs} />
            <div className="absolute inset-0 grid place-items-center text-center">
              <div>
                <p className="text-lg font-bold text-slate-800 tabular-nums">{fmtDuration(status.elapsedMs)}</p>
                <p className="text-[10px] text-slate-500">dari {Math.round(status.targetMs / 3600_000)} jam</p>
              </div>
            </div>
          </div>
          <div className="flex-1 min-w-0 space-y-2">
            <p className="text-sm text-slate-700" aria-live="polite">
              {status.elapsedMs >= status.targetMs ? (
                <span className="font-semibold text-emerald-600">Target tercapai! Boleh buka puasa.</span>
              ) : (
                <>
                  Puasa · selesai <span className="font-semibold tabular-nums">{hhmm(status.endsAt)}</span>
                  <span className="block text-xs text-slate-500">Sisa {fmtDuration(status.targetMs - status.elapsedMs)}</span>
                </>
              )}
            </p>
            <p className="text-xs text-slate-500">💧 Air putih, teh atau kopi tanpa gula boleh.</p>
            <button
              disabled={busy}
              onClick={() =>
                (status.elapsedMs >= status.targetMs || confirm(`Belum ${Math.round(status.targetMs / 3600_000)} jam. Akhiri puasa sekarang?`)) &&
                run(onEnd)
              }
              className="w-full h-10 rounded-xl bg-[#11b981] text-white text-sm font-semibold disabled:opacity-50"
            >
              Akhiri puasa
            </button>
            {fixing ? (
              <div className="flex gap-1">
                <input
                  type="datetime-local"
                  aria-label="Jam mulai puasa"
                  value={fixValue}
                  onChange={(e) => setFixValue(e.target.value)}
                  className="flex-1 min-w-0 !py-1.5 text-sm"
                />
                <button
                  disabled={!fixValue || busy}
                  onClick={() => run(async () => {
                    await onFixStart(new Date(fixValue).toISOString())
                    setFixing(false)
                  })}
                  className="h-9 px-3 rounded-lg bg-slate-800 text-surface text-xs font-semibold disabled:opacity-50"
                >
                  Simpan
                </button>
              </div>
            ) : (
              <button
                onClick={() => {
                  setFixValue(localInput(new Date(status.fast.start)))
                  setFixing(true)
                }}
                className="w-full text-xs text-slate-500 underline"
              >
                Mulai jam {hhmm(new Date(status.fast.start))} · ubah
              </button>
            )}
          </div>
        </div>
      )}

      {status.kind === 'eating' && (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            <span className="font-semibold text-emerald-600">Jendela makan</span> · tutup {hhmm(status.end)} · sisa{' '}
            <span className="font-semibold tabular-nums">{fmtDuration(status.remainingMs)}</span>
          </p>
          <p className="text-xs text-slate-500">
            {status.phase === 'buka'
              ? 'Buka puasa dengan protein & serat, hindari yang terlalu manis/berminyak.'
              : status.phase === 'akhir'
                ? 'Sebentar lagi puasa dimulai otomatis. Makan terakhir yang mengenyangkan.'
                : 'Makan secukupnya, puasa dimulai otomatis saat jendela tutup.'}
          </p>
          <button disabled={busy} onClick={() => run(onStart)} className="w-full h-10 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 disabled:opacity-50">
            Sudah selesai makan, mulai puasa sekarang
          </button>
        </div>
      )}

      {status.kind === 'waiting' && (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            Puasa belum berjalan. Jendela makan berikutnya {hhmm(status.nextStart)}.
          </p>
          <button disabled={busy} onClick={() => run(onStart)} className="w-full h-10 rounded-xl bg-[#11b981] text-white text-sm font-semibold disabled:opacity-50">
            Mulai puasa sekarang
          </button>
        </div>
      )}

      <PushToggle />

      <div className="mt-4 flex items-center justify-between">
        <div className="flex gap-1.5" aria-label="Riwayat 7 hari">
          {days.map((d, i) => (
            <span
              key={i}
              title={d === 'ok' ? 'Berhasil' : d === 'short' ? 'Terputus' : 'Tidak ada'}
              className={`w-3 h-3 rounded-full ${d === 'ok' ? 'bg-emerald-500' : d === 'short' ? 'bg-amber-400' : 'bg-slate-200'}`}
            />
          ))}
        </div>
        <span className="text-xs text-slate-500">{st > 0 ? `🔥 ${st} hari berturut-turut` : '7 hari terakhir'}</span>
      </div>
    </section>
  )
}
