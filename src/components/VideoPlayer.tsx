import { useEffect, useState, useRef } from 'react'
import Hls from 'hls.js'
import {
  AlertTriangle,
  Check,
  Copy,
  Heart,
  Link2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Tv
} from 'lucide-react'
import { Channel, copyText, getInitials } from '../lib/m3u'

type PlayerState = 'idle' | 'loading' | 'playing' | 'mixed-content' | 'error'

type VideoPlayerProps = {
  channel: Channel | null
  isFavorite: boolean
  onToggleFavorite: (channel: Channel) => void
  onOpenPlaylistLinks: () => void
  playlistUrl: string
}

export function VideoPlayer({
  channel,
  isFavorite,
  onToggleFavorite,
  onOpenPlaylistLinks,
  playlistUrl
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const hlsRef = useRef<Hls | null>(null)
  const [status, setStatus] = useState<PlayerState>('idle')
  const [errorMsg, setErrorMsg] = useState<string>('')
  const [retryToken, setRetryToken] = useState(0)
  const [copiedKey, setCopiedKey] = useState<'channel' | 'playlist' | null>(null)
  const [logoError, setLogoError] = useState(false)

  useEffect(() => {
    setLogoError(false)
  }, [channel?.id])

  useEffect(() => {
    const video = videoRef.current
    if (hlsRef.current) {
      hlsRef.current.destroy()
      hlsRef.current = null
    }

    if (!channel || !video) {
      setStatus('idle')
      setErrorMsg('')
      return
    }

    const pageIsHttps = window.location.protocol === 'https:'
    if (pageIsHttps && !channel.isHttps) {
      video.removeAttribute('src')
      video.load()
      setStatus('mixed-content')
      setErrorMsg('Este canal transmite via HTTP (sem SSL). Navegadores modernos bloqueiam HTTP dentro de sites HTTPS.')
      return
    }

    setStatus('loading')
    setErrorMsg('')

    const handlePlaying = () => {
      setStatus('playing')
    }

    const handleNativeError = () => {
      setStatus('error')
      setErrorMsg('Não foi possível abrir este canal no navegador (pode estar offline ou bloquear acesso web via CORS).')
    }

    video.addEventListener('playing', handlePlaying)
    video.addEventListener('canplay', handlePlaying)

    const isLikelyHls = /\.m3u8(\?|$)/i.test(channel.url) || channel.url.includes('plu-')

    if (Hls.isSupported() && (isLikelyHls || !video.canPlayType('application/vnd.apple.mpegurl'))) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        maxBufferLength: 20,
        manifestLoadingTimeOut: 12000,
        levelLoadingTimeOut: 12000
      })
      hlsRef.current = hls

      hls.loadSource(channel.url)
      hls.attachMedia(video)

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video
          .play()
          .then(() => setStatus('playing'))
          .catch(() => {
            setStatus('playing')
          })
      })

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError()
          return
        }
        hls.destroy()
        hlsRef.current = null
        setStatus('error')
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          setErrorMsg(
            'A emissora recusou o sinal no navegador (bloqueio CORS, geolocalização ou stream fora do ar). Tente abrir no VLC ou Televizo!'
          )
        } else {
          setErrorMsg('Formato de vídeo não suportado pelo navegador. Use o botão abaixo para abrir em um app IPTV.')
        }
      })
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = channel.url
      video.addEventListener('error', handleNativeError)
      video
        .play()
        .then(() => setStatus('playing'))
        .catch(() => {
          setStatus('playing')
        })
    } else {
      video.src = channel.url
      video.addEventListener('error', handleNativeError)
      video.play().catch(() => {
        setStatus('playing')
      })
    }

    return () => {
      video.removeEventListener('playing', handlePlaying)
      video.removeEventListener('canplay', handlePlaying)
      video.removeEventListener('error', handleNativeError)
      if (hlsRef.current) {
        hlsRef.current.destroy()
        hlsRef.current = null
      }
    }
  }, [channel, retryToken])

  const handleCopy = async (key: 'channel' | 'playlist', text: string) => {
    const ok = await copyText(text)
    if (ok) {
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(null), 2200)
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-stone-200/80 bg-stone-50/90 shadow-lg shadow-stone-200/50 backdrop-blur">
      <div className="relative aspect-video w-full overflow-hidden bg-stone-900">
        <video
          ref={videoRef}
          controls
          playsInline
          autoPlay
          className={`h-full w-full object-contain transition-opacity duration-300 ${
            channel && (status === 'playing' || status === 'loading') ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {!channel && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-stone-800 via-stone-900 to-rose-950/60 px-6 text-center text-stone-100">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-600/20 text-rose-400 ring-1 ring-rose-500/30">
              <Tv className="h-8 w-8" />
            </div>
            <h2 className="text-xl font-bold tracking-tight">Escolha um canal para assistir</h2>
            <p className="mt-2 max-w-sm text-sm text-stone-300 leading-relaxed">
              Toque em qualquer canal da lista abaixo para abrir aqui no navegador, ou copie o link
              <span className="font-semibold text-rose-300"> .m3u</span> para assistir em apps IPTV.
            </p>
            <button
              type="button"
              onClick={onOpenPlaylistLinks}
              className="mt-5 inline-flex items-center gap-2 rounded-full bg-rose-600 px-5 py-2.5 text-sm font-medium text-stone-50 shadow-lg shadow-rose-950/40 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:ring-offset-2 focus:ring-offset-stone-900"
            >
              <Link2 className="h-4 w-4" />
              Pegar links .m3u
            </button>
          </div>
        )}

        {channel && status === 'loading' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-stone-900/75 text-stone-100 backdrop-blur-[2px]">
            <Loader2 className="h-9 w-9 animate-spin text-rose-400" />
            <p className="mt-3 text-sm font-medium text-stone-200">Conectando ao sinal...</p>
          </div>
        )}

        {channel && status === 'mixed-content' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-stone-900 to-amber-950/70 px-5 py-4 text-center text-stone-100">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <h3 className="text-base font-bold sm:text-lg">Canal exclusivo para App IPTV</h3>
            <p className="mt-1.5 max-w-md text-xs text-stone-300 leading-relaxed sm:text-sm">
              {errorMsg}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => handleCopy('channel', channel.url)}
                className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-4 py-2 text-xs font-medium text-stone-50 shadow-lg shadow-rose-950/40 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-rose-700 sm:text-sm"
              >
                {copiedKey === 'channel' ? (
                  <Check className="h-4 w-4 text-emerald-300" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                {copiedKey === 'channel' ? 'Link copiado!' : 'Copiar link do canal (VLC)'}
              </button>
              <button
                type="button"
                onClick={() => handleCopy('playlist', playlistUrl)}
                className="inline-flex items-center gap-2 rounded-full border border-stone-600 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-100 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:border-amber-400/60 hover:bg-stone-700 sm:text-sm"
              >
                {copiedKey === 'playlist' ? (
                  <Check className="h-4 w-4 text-emerald-300" />
                ) : (
                  <Link2 className="h-4 w-4" />
                )}
                {copiedKey === 'playlist' ? 'Playlist copiada!' : 'Copiar playlist .m3u'}
              </button>
            </div>
          </div>
        )}

        {channel && status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-stone-900 to-rose-950/75 px-5 py-4 text-center text-stone-100">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/30">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h3 className="text-base font-bold sm:text-lg">Sinal indisponível no navegador</h3>
            <p className="mt-1.5 max-w-md text-xs text-stone-300 leading-relaxed sm:text-sm">
              {errorMsg}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setRetryToken(prev => prev + 1)}
                className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-4 py-2 text-xs font-medium text-stone-50 shadow-lg shadow-rose-950/40 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-rose-700 sm:text-sm"
              >
                <RefreshCw className="h-4 w-4" />
                Tentar novamente
              </button>
              <button
                type="button"
                onClick={() => handleCopy('channel', channel.url)}
                className="inline-flex items-center gap-2 rounded-full border border-stone-600 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-100 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:border-rose-400/60 hover:bg-stone-700 sm:text-sm"
              >
                {copiedKey === 'channel' ? (
                  <Check className="h-4 w-4 text-emerald-300" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                {copiedKey === 'channel' ? 'Link copiado!' : 'Copiar link para VLC/App'}
              </button>
            </div>
          </div>
        )}
      </div>

      {channel && (
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-stone-200 bg-stone-100 text-xs font-bold text-stone-600">
              {channel.logo && !logoError ? (
                <img
                  src={channel.logo}
                  alt={channel.name}
                  className="h-full w-full object-contain p-1"
                  onError={() => setLogoError(true)}
                />
              ) : (
                getInitials(channel.name)
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-bold text-stone-900 sm:text-lg">
                  {channel.name}
                </h2>
                {status === 'playing' && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                    AO VIVO
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
                <span className="truncate">{channel.group}</span>
                {channel.quality && (
                  <span className="rounded-md bg-orange-100/80 px-1.5 py-0.5 text-[11px] font-medium text-orange-800">
                    {channel.quality}
                  </span>
                )}
                {!channel.isHttps && (
                  <span className="rounded-md bg-amber-100/80 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                    App IPTV (HTTP)
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => handleCopy('channel', channel.url)}
              title="Copiar link do canal"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-stone-200 bg-stone-100/80 text-stone-600 transition-all duration-300 ease-in-out hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 focus:outline-none focus:ring-2 focus:ring-rose-500"
            >
              {copiedKey === 'channel' ? (
                <Check className="h-4 w-4 text-emerald-600" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onToggleFavorite(channel)}
              title={isFavorite ? 'Remover dos favoritos' : 'Salvar nos favoritos'}
              className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-all duration-300 ease-in-out focus:outline-none focus:ring-2 focus:ring-rose-500 ${
                isFavorite
                  ? 'border-rose-200 bg-rose-50 text-rose-600'
                  : 'border-stone-200 bg-stone-100/80 text-stone-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600'
              }`}
            >
              <Heart className={`h-4 w-4 ${isFavorite ? 'fill-rose-600' : ''}`} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
