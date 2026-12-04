'use client'

import React, { useEffect } from 'react'
import type { Notif } from '../lib/api-client'

const rtf = new Intl.RelativeTimeFormat('id', { numeric: 'auto' })
export function timeAgo(iso: string, now = Date.now()) {
  const sec = Math.round((new Date(iso).getTime() - now) / 1000)
  const abs = Math.abs(sec)
  if (abs < 60) return 'baru saja'
  if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), 'hour')
  return rtf.format(Math.round(sec / 86400), 'day')
}

/** Bell button with the unread count, for the header. */
export function NotifBell({ unread, onClick }: { unread: number; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={unread ? `Notifikasi, ${unread} belum dibaca` : 'Notifikasi'}
      className="relative grid place-items-center w-11 h-11 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5" aria-hidden="true">
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {unread > 0 && (
        <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold leading-[18px] text-center tabular-nums">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  )
}

/** Inbox: bottom sheet on phones, dropdown panel on wider screens. */
export function NotifInbox({
  items,
  freshIds = new Set(),
  onClose,
  onOpenItem,
}: {
  items: Notif[]
  freshIds?: Set<string> // new since last opened: highlighted even though already marked read
  onClose: () => void
  onOpenItem: (n: Notif) => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-labelledby="inbox-title">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden="true" />
      <div className="absolute inset-x-0 bottom-0 sm:bottom-auto sm:inset-x-auto sm:right-4 sm:top-16 sm:w-96 max-h-[80vh] flex flex-col bg-surface rounded-t-3xl sm:rounded-2xl shadow-xl pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-slate-100">
          <h2 id="inbox-title" className="font-semibold text-slate-800">
            Notifikasi
          </h2>
          <button onClick={onClose} aria-label="Tutup" className="grid place-items-center w-11 h-11 -mr-2 rounded-xl text-slate-500 hover:bg-slate-100">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        {items.length === 0 ? (
          <div className="py-12 px-6 text-center">
            <p className="text-3xl" aria-hidden="true">
              🔔
            </p>
            <p className="mt-2 font-medium text-slate-700">Belum ada notifikasi</p>
            <p className="text-sm text-slate-500">Pengingat mulai makan & mulai puasa akan muncul di sini.</p>
          </div>
        ) : (
          <ul className="overflow-y-auto divide-y divide-slate-100">
            {items.map((n) => {
              const fresh = !n.read || freshIds.has(n.id)
              return (
              <li key={n.id}>
                <button
                  onClick={() => onOpenItem(n)}
                  className={`w-full text-left flex gap-3 px-4 py-3 hover:bg-slate-50 ${fresh ? 'bg-emerald-50/60' : ''}`}
                >
                  <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${fresh ? 'bg-emerald-500' : 'bg-transparent'}`} aria-hidden="true" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-slate-800">{n.title}</span>
                    <span className="block text-sm text-slate-600">{n.body}</span>
                    <span className="block mt-0.5 text-xs text-slate-400">
                      {timeAgo(n.createdAt)}
                      {fresh && <span className="sr-only"> · baru</span>}
                    </span>
                  </span>
                </button>
              </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
