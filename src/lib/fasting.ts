// Intermittent fasting: pure logic (no React, no I/O) so it can be unit-tested.
import type { Fast } from './api-client'

const HOUR = 3600_000

export const PROTOCOLS: Record<string, { fast: number; eat: number; meals: number; label: string; note: string }> = {
  '14:10': { fast: 14, eat: 10, meals: 2, label: '14:10', note: 'Pemula' },
  '16:8': { fast: 16, eat: 8, meals: 2, label: '16:8', note: 'Paling populer' },
  '18:6': { fast: 18, eat: 6, meals: 2, label: '18:6', note: 'Menengah' },
  '20:4': { fast: 20, eat: 4, meals: 1, label: '20:4', note: 'Lanjutan' },
  '23:1': { fast: 23, eat: 1, meals: 1, label: 'OMAD', note: 'Makan sekali sehari' },
}

export type FastingStatus =
  | { kind: 'off' }
  | { kind: 'fasting'; fast: Fast; elapsedMs: number; targetMs: number; endsAt: Date }
  | { kind: 'eating'; start: Date; end: Date; remainingMs: number; phase: 'buka' | 'tengah' | 'akhir' }
  | { kind: 'waiting'; nextStart: Date } // outside the window, no active fast (e.g. fast was broken)

/** Eating windows that could matter around `now`: yesterday's, today's and tomorrow's. */
function windowsAround(now: Date, eatStart: string, eatHours: number) {
  const [h, m] = eatStart.split(':').map(Number)
  return [-1, 0, 1].map((dayOffset) => {
    const start = new Date(now)
    start.setDate(start.getDate() + dayOffset)
    start.setHours(h, m, 0, 0)
    return { start, end: new Date(start.getTime() + eatHours * HOUR) }
  })
}

export function currentWindow(now: Date, eatStart: string, eatHours: number) {
  return windowsAround(now, eatStart, eatHours).find((w) => now >= w.start && now < w.end) || null
}

/** End of the most recent eating window that already closed (when the overnight fast should begin). */
export function lastWindowEnd(now: Date, eatStart: string, eatHours: number) {
  return windowsAround(now, eatStart, eatHours)
    .map((w) => w.end)
    .filter((e) => e <= now)
    .sort((a, b) => b.getTime() - a.getTime())[0]
}

export function activeFast(fasts: Fast[]) {
  return fasts.find((f) => !f.end) || null
}

export function fastingStatus(now: Date, protocol: string, eatStart: string, fasts: Fast[]): FastingStatus {
  const p = PROTOCOLS[protocol]
  if (!p) return { kind: 'off' }
  const active = activeFast(fasts)
  if (active) {
    const start = new Date(active.start)
    const targetMs = (Number(active.targetHours) || p.fast) * HOUR
    return { kind: 'fasting', fast: active, elapsedMs: now.getTime() - start.getTime(), targetMs, endsAt: new Date(start.getTime() + targetMs) }
  }
  const w = currentWindow(now, eatStart, p.eat)
  if (w) {
    const remainingMs = w.end.getTime() - now.getTime()
    const sinceStart = now.getTime() - w.start.getTime()
    const edge = Math.min(2 * HOUR, (p.eat * HOUR) / 2)
    const phase = sinceStart < edge ? 'buka' : remainingMs < Math.min(1.5 * HOUR, (p.eat * HOUR) / 2) ? 'akhir' : 'tengah'
    return { kind: 'eating', start: w.start, end: w.end, remainingMs, phase }
  }
  const next = windowsAround(now, eatStart, p.eat).find((x) => x.start > now)!
  return { kind: 'waiting', nextStart: next.start }
}

/**
 * When the app is opened after the eating window closed and nothing is running, the overnight
 * fast should already have started at that window's end. Returns that start time, or null when
 * not needed (inside the window, a fast is active, or a fast already began after that point —
 * e.g. the user broke it by eating late, which we must not silently restart).
 */
export function autoStartAt(now: Date, protocol: string, eatStart: string, fasts: Fast[]): Date | null {
  const p = PROTOCOLS[protocol]
  if (!p || activeFast(fasts) || currentWindow(now, eatStart, p.eat)) return null
  const from = lastWindowEnd(now, eatStart, p.eat)
  if (!from) return null
  const latest = fasts.reduce<number>((t, f) => Math.max(t, new Date(f.start).getTime()), 0)
  return latest >= from.getTime() ? null : from
}

export const fastHours = (f: Fast) => (new Date(f.end).getTime() - new Date(f.start).getTime()) / HOUR
export const fastSucceeded = (f: Fast) => !!f.end && fastHours(f) >= (Number(f.targetHours) || 0)

/** Per day, oldest → today: 'ok' if a fast ending that day hit its target, 'short' if not, null if none. */
export function dayResults(now: Date, fasts: Fast[], span = 7): ('ok' | 'short' | null)[] {
  return Array.from({ length: span }, (_, i) => {
    const day = new Date(now)
    day.setDate(day.getDate() - (span - 1 - i))
    const key = day.toLocaleDateString('sv-SE')
    const ended = fasts.filter((f) => f.end && new Date(f.end).toLocaleDateString('sv-SE') === key)
    return ended.some(fastSucceeded) ? 'ok' : ended.length ? 'short' : null
  })
}

/** Consecutive successful days ending today (or yesterday, if today's fast hasn't finished). */
export function streak(now: Date, fasts: Fast[]) {
  const days = dayResults(now, fasts, 60)
  let i = days.length - 1
  if (days[i] !== 'ok') i--
  let n = 0
  while (i >= 0 && days[i] === 'ok') {
    n++
    i--
  }
  return n
}

// ---- Push notification schedule (runs on the server, in the user's own time zone) ----

export type FastNotice = { key: 'open' | 'close'; date: string; title: string; body: string }

/** Local wall-clock parts of `now` in an IANA time zone (e.g. "Asia/Jakarta"). */
export function localParts(now: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) }
}

/** Wall-clock "YYYY-MM-DD" + "HH:MM" in `tz` → the real instant. */
export function zonedToUtc(ymd: string, hhmm: string, tz: string) {
  const guess = new Date(`${ymd}T${hhmm}:00Z`)
  const p = localParts(guess, tz)
  const [h, m] = hhmm.split(':').map(Number)
  const drift = (Date.parse(`${p.date}T00:00:00Z`) - Date.parse(`${ymd}T00:00:00Z`)) / 60000 + p.minutes - (h * 60 + m)
  return new Date(guess.getTime() - drift * 60000)
}

const shiftDate = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const clock = (min: number) => `${String(Math.floor((((min % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String(((min % 60) + 60) % 60).padStart(2, '0')}`

/**
 * Notifications due now: "eating window opens" and "fasting starts" (window closes).
 * Due when the event happened within the last `graceMin` minutes (cron runs every ~5-10 min)
 * and wasn't sent yet for that event's date (`lastSent[key] === date`).
 */
export function dueFastNotices(
  now: Date,
  tz: string,
  protocol: string,
  eatStart: string,
  lastSent: Record<string, string>,
  graceMin = 20,
): FastNotice[] {
  const p = PROTOCOLS[protocol]
  if (!p) return []
  const { date: today, minutes: nowMin } = localParts(now, tz)
  const [h, m] = eatStart.split(':').map(Number)
  const open = h * 60 + m
  const close = open + p.eat * 60 // may pass midnight
  const out: FastNotice[] = []
  for (const dayOff of [-1, 0]) {
    const events: [FastNotice['key'], number][] = [
      ['open', dayOff * 1440 + open],
      ['close', dayOff * 1440 + close],
    ]
    for (const [key, at] of events) {
      const ago = nowMin - at
      if (ago < 0 || ago >= graceMin) continue
      const date = shiftDate(today, Math.floor(at / 1440))
      if (lastSent[key] === date) continue
      out.push(
        key === 'open'
          ? { key, date, title: '🍽️ Waktunya makan', body: `Jendela makan dibuka sampai ${clock(close)}. Buka puasa dengan protein & serat.` }
          : { key, date, title: '🌙 Waktunya mulai puasa', body: `Jendela makan sudah tutup. Puasa ${p.fast} jam sampai ${clock(close + p.fast * 60)}.` },
      )
    }
  }
  return out
}

export const fmtDuration = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  return `${Math.floor(m / 60)}j ${String(m % 60).padStart(2, '0')}m`
}
