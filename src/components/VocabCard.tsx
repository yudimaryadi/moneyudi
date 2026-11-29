'use client'

import React, { useEffect, useRef, useState } from 'react'
import { apiClient } from '../lib/api-client'

// ---------- data + spaced repetition (Leitner) ----------
type Vocab = Awaited<ReturnType<typeof apiClient.vocabAi>>
export type Card = Vocab & { box: number; due: string; added: string }
export type Store = { todayDate?: string; todayWord?: string; deck: Card[]; streak: { last: string; count: number } }

const KEY = 'moneyudi_vocab_v2'
// Days until next review after a correct answer, by the box the card moves into
export const INTERVALS = [0, 1, 3, 7, 14, 30]
export const MASTERED_BOX = 5

export const ymdLocal = (d = new Date()) => d.toLocaleDateString('sv-SE')
export const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T12:00`)
  d.setDate(d.getDate() + n)
  return ymdLocal(d)
}

/** Ingat → move up a box and wait longer; Lupa → back to box 1, review tomorrow. */
export function answer(card: Card, remembered: boolean, today: string): Card {
  const box = remembered ? Math.min(MASTERED_BOX, card.box + 1) : 1
  return { ...card, box, due: addDays(today, remembered ? INTERVALS[box] : 1) }
}

/** A day counts once; consecutive days grow the streak, a gap resets it. */
export function markActive(streak: Store['streak'], today: string): Store['streak'] {
  if (streak.last === today) return streak
  return { last: today, count: streak.last === addDays(today, -1) ? streak.count + 1 : 1 }
}

const load = (): Store => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (s && Array.isArray(s.deck)) return s
  } catch {}
  return { deck: [], streak: { last: '', count: 0 } }
}
const save = (s: Store) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {}
}

const speak = (text: string) => {
  if (!text || typeof window === 'undefined' || !window.speechSynthesis) return
  window.speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'en-US'
  u.rate = 0.85
  window.speechSynthesis.speak(u)
}

// ---------- small UI bits ----------
function SpeakBtn({ text, label }: { text: string; label: string }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        speak(text)
      }}
      aria-label={label}
      className="grid place-items-center w-9 h-9 rounded-lg text-indigo-600 hover:bg-indigo-50 flex-shrink-0"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4" aria-hidden="true">
        <path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
      </svg>
    </button>
  )
}

function WordHead({ c }: { c: Vocab }) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-2xl font-bold text-indigo-900 break-all">{c.word}</span>
      {c.phonetic && <span className="text-sm text-slate-500">{c.phonetic}</span>}
      <SpeakBtn text={c.word} label={`Dengarkan ${c.word}`} />
      {c.partOfSpeech && (
        <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-900">{c.partOfSpeech}</span>
      )}
    </div>
  )
}

function Meaning({ c }: { c: Vocab }) {
  return (
    <div className="space-y-3">
      <div>
        <p className="font-semibold text-slate-800">{c.meaningId}</p>
        <p className="text-sm text-slate-500">{c.meaningEn}</p>
      </div>
      {c.examples.length > 0 && (
        <ul className="space-y-2">
          {c.examples.map((e, i) => (
            <li key={i} className="flex gap-2 rounded-xl bg-surface/70 p-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-slate-800 italic">"{e.en}"</p>
                <p className="text-xs text-slate-500 mt-0.5">{e.id}</p>
              </div>
              <SpeakBtn text={e.en} label="Dengarkan contoh kalimat" />
            </li>
          ))}
        </ul>
      )}
      {c.tip && <p className="text-xs text-slate-600 rounded-lg bg-amber-50 dark:bg-amber-500/10 px-3 py-2">💡 {c.tip}</p>}
    </div>
  )
}

// ======================= COMPONENT =======================
export function VocabCard({ topics = [] }: { topics?: string[] }) {
  const [store, setStore] = useState<Store | null>(null)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'today' | 'review'>('today')
  const [revealed, setReveal] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [error, setError] = useState('')
  const today = ymdLocal()

  const update = (fn: (s: Store) => Store) =>
    setStore((prev) => {
      const next = fn(prev || load())
      save(next)
      return next
    })

  // New word once per day (one AI call/day); it joins the deck for review from tomorrow
  const fetchToday = async () => {
    setFetching(true)
    setError('')
    try {
      const cur = load()
      const v = await apiClient.vocabAi({ avoid: cur.deck.map((c) => c.word), topics })
      update((s) => {
        const deck = s.deck.some((c) => c.word === v.word)
          ? s.deck
          : [...s.deck, { ...v, box: 1, due: addDays(today, 1), added: today }]
        return { ...s, deck, todayDate: today, todayWord: v.word }
      })
    } catch (e: any) {
      setError(e.message || 'Gagal memuat kata hari ini')
    } finally {
      setFetching(false)
    }
  }

  const started = useRef(false) // dev StrictMode runs effects twice → would fetch two words
  useEffect(() => {
    const s = load()
    setStore(s)
    if (s.todayDate !== today && !started.current) {
      started.current = true
      fetchToday()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!store) return null
  const todayCard = store.deck.find((c) => c.word === store.todayWord && store.todayDate === today)
  const due = store.deck.filter((c) => c.due <= today)
  const mastered = store.deck.filter((c) => c.box >= MASTERED_BOX).length
  const current = due[0]

  const respond = (remembered: boolean) => {
    if (!current) return
    update((s) => ({
      ...s,
      deck: s.deck.map((c) => (c.word === current.word ? answer(c, remembered, today) : c)),
      streak: markActive(s.streak, today),
    }))
    setReveal(false)
  }

  return (
    <section aria-labelledby="vocab-title" className="rounded-2xl border border-indigo-100 dark:border-slate-200 bg-gradient-to-br from-blue-50 to-indigo-50">
      {/* Compact summary row; tap to expand */}
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="vocab-body"
        className="w-full flex items-center gap-3 p-4 text-left"
      >
        <span className="grid place-items-center w-10 h-10 rounded-xl bg-indigo-600 text-white text-lg flex-shrink-0" aria-hidden="true">
          📚
        </span>
        <span className="flex-1 min-w-0">
          <span id="vocab-title" className="block text-xs font-medium text-slate-500">English · kata hari ini</span>
          <span className="block truncate text-slate-800">
            {todayCard ? (
              <>
                <span className="font-semibold">{todayCard.word}</span>
                <span className="text-slate-500"> — {todayCard.meaningId}</span>
              </>
            ) : fetching ? (
              'Menyiapkan kata…'
            ) : (
              'Ketuk untuk belajar'
            )}
          </span>
        </span>
        {due.length > 0 && (
          <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white tabular-nums" title="Kartu menunggu diulang">
            {due.length}
          </span>
        )}
        {store.streak.count > 0 && (
          <span className="text-xs font-semibold text-amber-600 tabular-nums" title="Hari berturut-turut">
            🔥{store.streak.count}
          </span>
        )}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={`w-5 h-5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div id="vocab-body" className="px-4 pb-4">
          <div role="tablist" aria-label="Mode belajar" className="grid grid-cols-2 gap-1 rounded-xl bg-surface/60 p-1 mb-4">
            {([
              ['today', 'Kata hari ini'],
              ['review', `Hafalan${due.length ? ` (${due.length})` : ''}`],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={view === id}
                onClick={() => {
                  setView(id)
                  setReveal(false)
                }}
                className={`h-10 rounded-lg text-sm font-semibold transition-colors ${
                  view === id ? 'bg-surface dark:bg-slate-200 shadow-sm text-indigo-900' : 'text-slate-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {view === 'today' &&
            (todayCard ? (
              <div className="space-y-3">
                <WordHead c={todayCard} />
                <Meaning c={todayCard} />
                <button
                  onClick={() => update((s) => ({ ...s, streak: markActive(s.streak, today) }))}
                  disabled={store.streak.last === today}
                  className="w-full h-11 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:bg-indigo-100 disabled:text-indigo-900"
                >
                  {store.streak.last === today ? '✓ Sudah belajar hari ini' : 'Paham ✓'}
                </button>
                <p className="text-[11px] text-slate-500 text-center">Kata ini masuk hafalan dan muncul lagi besok.</p>
              </div>
            ) : (
              <div className="py-6 text-center text-sm text-slate-600 space-y-3">
                {fetching ? (
                  <p>Menyiapkan kata hari ini…</p>
                ) : (
                  <>
                    <p>{error || 'Belum ada kata hari ini.'}</p>
                    <button onClick={fetchToday} className="h-10 px-4 rounded-xl bg-indigo-600 text-white font-semibold">
                      Coba lagi
                    </button>
                  </>
                )}
              </div>
            ))}

          {view === 'review' &&
            (current ? (
              <div className="space-y-4">
                <div className="flex justify-between text-xs text-slate-500">
                  <span>{due.length} kartu tersisa hari ini</span>
                  <span>Kotak {current.box}/{MASTERED_BOX}</span>
                </div>
                <div className="rounded-2xl bg-surface p-4 min-h-[9rem]">
                  <WordHead c={current} />
                  {revealed ? (
                    <div className="mt-3">
                      <Meaning c={current} />
                    </div>
                  ) : (
                    <p className="mt-4 text-sm text-slate-500">Ingat artinya? Coba jawab dalam hati dulu.</p>
                  )}
                </div>
                {revealed ? (
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => respond(false)} className="h-12 rounded-xl border border-red-200 text-red-600 font-semibold hover:bg-red-50">
                      Lupa
                    </button>
                    <button onClick={() => respond(true)} className="h-12 rounded-xl bg-[#11b981] text-white font-semibold hover:bg-[#0f9f73]">
                      Ingat
                    </button>
                  </div>
                ) : (
                  <button onClick={() => setReveal(true)} className="w-full h-12 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                    Lihat arti
                  </button>
                )}
              </div>
            ) : (
              <div className="py-6 text-center space-y-1">
                <p className="text-2xl" aria-hidden="true">🎉</p>
                <p className="font-semibold text-slate-800">Tidak ada kartu untuk diulang</p>
                <p className="text-sm text-slate-500">
                  {store.deck.length ? 'Kartu berikutnya muncul sesuai jadwal.' : 'Kata harian akan masuk ke sini mulai besok.'}
                </p>
              </div>
            ))}

          <div className="mt-4 flex justify-between text-xs text-slate-500 tabular-nums">
            <span>{store.deck.length} kata dipelajari</span>
            <span>{mastered} dikuasai</span>
          </div>
        </div>
      )}
    </section>
  )
}
