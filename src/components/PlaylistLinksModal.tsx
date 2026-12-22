import { useState } from 'react'
import { Check, Copy, Globe, Link2, Smartphone, Tv, X } from 'lucide-react'
import { copyText } from '../lib/m3u'

type PlaylistLinksModalProps = {
  isOpen: boolean
  onClose: () => void
  brazilUrl: string
  globalUrl: string
}

export function PlaylistLinksModal({
  isOpen,
  onClose,
  brazilUrl,
  globalUrl
}: PlaylistLinksModalProps) {
  const [copiedId, setCopiedId] = useState<'br' | 'all' | null>(null)

  if (!isOpen) return null

  const handleCopy = async (id: 'br' | 'all', url: string) => {
    const ok = await copyText(url)
    if (ok) {
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 2200)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/50 p-3 backdrop-blur-sm sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-stone-200 bg-stone-50 shadow-2xl shadow-stone-900/20"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-stone-200/80 bg-gradient-to-r from-orange-50/80 to-rose-50/80 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-600 text-stone-50 shadow-md shadow-rose-500/30">
              <Link2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-stone-900">Links .m3u para Apps IPTV</h2>
              <p className="text-xs text-stone-600">
                Funciona no 4G/5G com o PC desligado (todos os canais, inclusive HTTP)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-stone-500 transition-all duration-300 ease-in-out hover:bg-stone-200/70 hover:text-stone-900 focus:outline-none focus:ring-2 focus:ring-rose-500"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-2xl border border-stone-200 bg-stone-100/70 p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-stone-900">
              <Tv className="h-4 w-4 text-rose-600" />
              Brasil (Online) — Lista limpa e rápida
            </div>
            <p className="mt-1 break-all rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-600 select-all">
              {brazilUrl}
            </p>
            <button
              type="button"
              onClick={() => handleCopy('br', brazilUrl)}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full bg-rose-600 px-4 py-2.5 text-sm font-medium text-stone-50 shadow-md shadow-rose-500/25 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-rose-700"
            >
              {copiedId === 'br' ? (
                <Check className="h-4 w-4 text-emerald-200" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copiedId === 'br' ? 'Link Brasil copiado!' : 'Copiar link Brasil (.m3u)'}
            </button>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-stone-100/70 p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-stone-900">
              <Globe className="h-4 w-4 text-orange-600" />
              Todos os Países (Brasil no topo)
            </div>
            <p className="mt-1 break-all rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-600 select-all">
              {globalUrl}
            </p>
            <button
              type="button"
              onClick={() => handleCopy('all', globalUrl)}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full border border-stone-300 bg-stone-50 px-4 py-2.5 text-sm font-medium text-stone-800 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
            >
              {copiedId === 'all' ? (
                <Check className="h-4 w-4 text-emerald-600" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copiedId === 'all' ? 'Link Global copiado!' : 'Copiar link Todos os Países (.m3u)'}
            </button>
          </div>

          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/70 p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
              <Smartphone className="h-4 w-4 text-emerald-600" />
              Como adicionar no celular (3 passos)
            </div>
            <ol className="mt-2 space-y-1.5 text-xs text-emerald-900/85 leading-relaxed">
              <li>
                <span className="font-bold">1.</span> Copie um dos links acima.
              </li>
              <li>
                <span className="font-bold">2.</span> Abra o{' '}
                <span className="font-semibold">Televizo</span>,{' '}
                <span className="font-semibold">TiviMate</span>,{' '}
                <span className="font-semibold">IPTV Smarters</span> ou{' '}
                <span className="font-semibold">VLC</span>.
              </li>
              <li>
                <span className="font-bold">3.</span> Escolha &quot;Adicionar playlist por URL /
                M3U&quot;, cole o link e aproveite no 4G/5G ou Wi-Fi!
              </li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  )
}
