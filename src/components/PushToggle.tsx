'use client'

import React, { useEffect, useState } from 'react'
import { apiClient } from '../lib/api-client'
import { showToast } from './Toast'

type State = 'checking' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on'

const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true

// VAPID public key (base64url) → Uint8Array for pushManager.subscribe
const keyBytes = (b64: string) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

/** Turn diet notifications (eating window opens / fasting starts) on or off for this device. */
export function PushToggle() {
  const [state, setState] = useState<State>('checking')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    ;(async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        // On iPhone, push only exists inside the app installed to the Home Screen
        return setState(isIOS() && !isStandalone() ? 'ios-install' : 'unsupported')
      }
      if (Notification.permission === 'denied') return setState('denied')
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      setState(sub ? 'on' : 'off')
    })().catch(() => setState('unsupported'))
  }, [])

  const enable = async () => {
    setBusy(true)
    try {
      // Must be the first await inside the tap handler (iOS requires a user gesture)
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') return setState(perm === 'denied' ? 'denied' : 'off')
      const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
      if (!key) throw new Error('Kunci notifikasi belum diset di server')
      const reg = await navigator.serviceWorker.ready
      const sub =
        (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }))
      await apiClient.subscribePush(sub.toJSON(), Intl.DateTimeFormat().resolvedOptions().timeZone)
      setState('on')
      showToast('Notifikasi diet aktif', 'success')
    } catch (e: any) {
      showToast(e?.message || 'Gagal mengaktifkan notifikasi', 'error')
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    setBusy(true)
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await apiClient.unsubscribePush(sub.endpoint).catch(() => {})
        await sub.unsubscribe()
      }
      setState('off')
      showToast('Notifikasi dimatikan', 'info')
    } finally {
      setBusy(false)
    }
  }

  const test = async () => {
    setBusy(true)
    try {
      const r = await apiClient.testPush()
      showToast(`Notifikasi tes dikirim ke ${r.sent} perangkat`, 'success')
    } catch (e: any) {
      showToast(e?.message || 'Gagal mengirim tes', 'error')
    } finally {
      setBusy(false)
    }
  }

  const hint: Partial<Record<State, string>> = {
    'ios-install': 'Di iPhone, pasang dulu: Safari → Share → Add to Home Screen, lalu buka MoneYudi dari ikon itu.',
    unsupported: 'Browser ini belum mendukung notifikasi.',
    denied: 'Notifikasi diblokir. Izinkan di Pengaturan iPhone → Notifikasi → MoneYudi.',
  }

  return (
    <div className="mt-4 rounded-xl bg-slate-50 p-3">
      <div className="flex items-center gap-3">
        <span className="text-lg" aria-hidden="true">
          🔔
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-slate-800">Notifikasi mulai makan & mulai puasa</p>
          <p className="text-xs text-slate-500">
            {state === 'on' ? 'Aktif di perangkat ini' : hint[state] || 'Pengingat saat jendela makan dibuka dan ditutup'}
          </p>
        </div>
        {(state === 'off' || state === 'on') && (
          <button
            onClick={state === 'on' ? disable : enable}
            disabled={busy}
            aria-pressed={state === 'on'}
            className={`flex-shrink-0 h-9 px-3 rounded-lg text-sm font-semibold disabled:opacity-50 ${
              state === 'on' ? 'border border-slate-200 text-slate-600' : 'bg-[#11b981] text-white'
            }`}
          >
            {busy ? '…' : state === 'on' ? 'Matikan' : 'Aktifkan'}
          </button>
        )}
      </div>
      {state === 'on' && (
        <button onClick={test} disabled={busy} className="mt-2 w-full h-9 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 disabled:opacity-50">
          Kirim notifikasi tes
        </button>
      )}
    </div>
  )
}
