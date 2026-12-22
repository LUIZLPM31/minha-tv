import { useEffect, useState, useRef } from 'react'
import Hls from 'hls.js'
import mpegts from 'mpegts.js'
import {
  AlertTriangle,
  Check,
  Copy,
  Gauge,
  Heart,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal
} from 'lucide-react'
import { Channel, buildProxyUrl, copyText, getInitials, isLikelyHlsUrl } from '../lib/m3u'

type PlayerState = 'idle' | 'loading' | 'playing' | 'unsupported' | 'error'

type QualityOption = {
  index: number
  label: string
  height: number
  bitrate: number
}

const ANTI_STUTTER_KEY = 'minha-tv:anti-stutter'

function loadAntiStutter(): boolean {
  try {
    return localStorage.getItem(ANTI_STUTTER_KEY) === 'true'
  } catch {
    return false
  }
}

type VideoPlayerProps = {
  channel: Channel | null
  isFavorite: boolean
  onToggleFavorite: (channel: Channel) => void
}

export function VideoPlayer({
  channel,
  isFavorite,
  onToggleFavorite
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const hlsRef = useRef<Hls | null>(null)
  const mpegtsRef = useRef<mpegts.Player | null>(null)
  const [status, setStatus] = useState<PlayerState>('idle')
  const [isBuffering, setIsBuffering] = useState(false)
  const [usingProxy, setUsingProxy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string>('')
  const [retryToken, setRetryToken] = useState(0)
  const [copiedKey, setCopiedKey] = useState<'channel' | null>(null)
  const [logoError, setLogoError] = useState(false)
  const [antiStutter, setAntiStutter] = useState<boolean>(loadAntiStutter)
  const [qualityLevels, setQualityLevels] = useState<QualityOption[]>([])
  const [selectedLevel, setSelectedLevel] = useState<number>(-1)

  useEffect(() => {
    setLogoError(false)
    setQualityLevels([])
    setSelectedLevel(-1)
  }, [channel?.id])

  useEffect(() => {
    try {
      localStorage.setItem(ANTI_STUTTER_KEY, antiStutter ? 'true' : 'false')
    } catch {
      // ignore storage errors
    }
  }, [antiStutter])

  useEffect(() => {
    const video = videoRef.current

    const destroyPlayers = () => {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy()
        } catch {
          // ignore cleanup errors
        }
        hlsRef.current = null
      }
      if (mpegtsRef.current) {
        try {
          mpegtsRef.current.pause()
          mpegtsRef.current.unload()
          mpegtsRef.current.detachMediaElement()
          mpegtsRef.current.destroy()
        } catch {
          // ignore cleanup errors
        }
        mpegtsRef.current = null
      }
    }

    destroyPlayers()

    if (!channel || !video) {
      setStatus('idle')
      setIsBuffering(false)
      setUsingProxy(false)
      setErrorMsg('')
      setQualityLevels([])
      setSelectedLevel(-1)
      return
    }

    let cancelled = false
    let proxyAttempted = false

    setStatus('loading')
    setIsBuffering(false)
    setErrorMsg('')
    setQualityLevels([])
    setSelectedLevel(-1)

    const handlePlaying = () => {
      if (!cancelled) {
        setStatus('playing')
        setIsBuffering(false)
      }
    }

    const handleTimeUpdate = () => {
      if (!cancelled) {
        setIsBuffering(false)
      }
    }

    const handleWaiting = () => {
      if (!cancelled) {
        setIsBuffering(true)
      }
    }

    const handleNativeError = () => {
      if (cancelled) return
      setStatus('error')
      setIsBuffering(false)
      setErrorMsg(
        'Não foi possível abrir este canal no navegador (pode estar offline ou usar codec não suportado). Tente copiar o link para o VLC ou Televizo!'
      )
    }

    video.addEventListener('playing', handlePlaying)
    video.addEventListener('loadeddata', handlePlaying)
    video.addEventListener('canplay', handlePlaying)
    video.addEventListener('timeupdate', handleTimeUpdate)
    video.addEventListener('waiting', handleWaiting)

    const startHls = (targetUrl: string, isProxy: boolean) => {
      if (cancelled) return
      destroyPlayers()
      setUsingProxy(isProxy)

      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: antiStutter ? 60 : 30,
          maxMaxBufferLength: antiStutter ? 90 : 60,
          backBufferLength: 20,
          liveSyncDurationCount: antiStutter ? 6 : 4,
          liveMaxLatencyDurationCount: antiStutter ? 16 : 12,
          manifestLoadingTimeOut: 15000,
          levelLoadingTimeOut: 15000,
          fragLoadingTimeOut: 20000,
          manifestLoadingMaxRetry: 4,
          levelLoadingMaxRetry: 4,
          fragLoadingMaxRetry: 6
        })
        hlsRef.current = hls

        hls.loadSource(targetUrl)
        hls.attachMedia(video)

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return

          const rawLevels: QualityOption[] = hls.levels.map((level, index) => ({
            index,
            height: level.height || 0,
            bitrate: level.bitrate || 0,
            label: level.height
              ? `${level.height}p`
              : level.bitrate
                ? `${Math.round(level.bitrate / 1000)} kbps`
                : `Nível ${index + 1}`
          }))

          const dedupedMap = new Map<string, QualityOption>()
          for (const opt of rawLevels) {
            const existing = dedupedMap.get(opt.label)
            if (!existing || opt.bitrate < existing.bitrate) {
              dedupedMap.set(opt.label, opt)
            }
          }

          const sortedLevels = Array.from(dedupedMap.values()).sort((a, b) => {
            if (a.height !== b.height) return a.height - b.height
            return a.bitrate - b.bitrate
          })

          setQualityLevels(sortedLevels)

          if (antiStutter && sortedLevels.length > 1) {
            const lowest = sortedLevels[0]
            hls.autoLevelCapping = lowest.index
            hls.currentLevel = lowest.index
            setSelectedLevel(lowest.index)
          } else {
            hls.autoLevelCapping = -1
            hls.currentLevel = -1
            setSelectedLevel(-1)
          }

          video
            .play()
            .then(() => {
              if (!cancelled) setStatus('playing')
            })
            .catch(() => {
              if (!cancelled) setStatus('playing')
            })
        })

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (cancelled || !data.fatal) return
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError()
            return
          }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !isProxy && !proxyAttempted) {
            proxyAttempted = true
            startHls(buildProxyUrl(channel), true)
            return
          }
          destroyPlayers()
          setStatus('error')
          setIsBuffering(false)
          setErrorMsg(
            'A emissora recusou o sinal no navegador (pode estar offline, com bloqueio regional ou codec incompatível). Tente abrir no VLC ou Televizo!'
          )
        })
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = targetUrl
        video.addEventListener('error', handleNativeError)
        video
          .play()
          .then(() => {
            if (!cancelled) setStatus('playing')
          })
          .catch(() => {
            if (!cancelled) setStatus('playing')
          })
      } else {
        setStatus('unsupported')
        setIsBuffering(false)
        setErrorMsg(
          'Seu navegador não oferece suporte nativo para este formato. Use o link abaixo no VLC ou Televizo.'
        )
      }
    }

    const startMpegTs = (targetUrl: string, isProxy: boolean) => {
      if (cancelled) return
      destroyPlayers()
      setUsingProxy(isProxy)

      if (!mpegts.isSupported()) {
        setStatus('unsupported')
        setIsBuffering(false)
        setErrorMsg(
          'O Safari no iPhone não suporta streams MPEG-TS direto no navegador. Copie o link abaixo para assistir no VLC ou em um app IPTV!'
        )
        return
      }

      const player = mpegts.createPlayer(
        {
          type: 'mpegts',
          isLive: true,
          url: targetUrl
        },
        {
          enableWorker: true,
          enableStashBuffer: true,
          stashInitialSize: antiStutter ? 1536 : 512,
          liveBufferLatencyChasing: false,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: antiStutter ? 30 : 20,
          autoCleanupMinBackwardDuration: 10,
          fixAudioTimestampGap: true,
          lazyLoad: false
        }
      )
      mpegtsRef.current = player

      player.attachMediaElement(video)
      player.load()

      player.on(mpegts.Events.ERROR, () => {
        if (cancelled) return
        destroyPlayers()
        setStatus('error')
        setIsBuffering(false)
        setErrorMsg(
          'Falha ao reproduzir o stream MPEG-TS neste navegador (o canal pode estar instável ou offline). Tente novamente ou abra no VLC/Televizo!'
        )
      })

      Promise.resolve(player.play()).catch(() => {
        if (!cancelled) {
          setStatus('playing')
        }
      })
    }

    const isHls = isLikelyHlsUrl(channel.url)
    if (isHls) {
      if (channel.isHttps) {
        startHls(channel.url, false)
      } else {
        proxyAttempted = true
        startHls(buildProxyUrl(channel), true)
      }
    } else {
      startMpegTs(buildProxyUrl(channel), true)
    }

    return () => {
      cancelled = true
      video.removeEventListener('playing', handlePlaying)
      video.removeEventListener('loadeddata', handlePlaying)
      video.removeEventListener('canplay', handlePlaying)
      video.removeEventListener('timeupdate', handleTimeUpdate)
      video.removeEventListener('waiting', handleWaiting)
      video.removeEventListener('error', handleNativeError)
      destroyPlayers()
    }
  }, [channel, retryToken, antiStutter])

  // Watchdog suave para destravar pausas em streams ao vivo (MPEG-TS / HLS)
  useEffect(() => {
    if (!channel || status !== 'playing') return

    let lastTime = videoRef.current?.currentTime ?? 0
    let stuckSince: number | null = null
    let jumpedBuffer = false

    const interval = window.setInterval(() => {
      const video = videoRef.current
      if (!video || video.paused) {
        lastTime = video?.currentTime ?? 0
        stuckSince = null
        jumpedBuffer = false
        return
      }

      const currentTime = video.currentTime
      if (Math.abs(currentTime - lastTime) > 0.05) {
        lastTime = currentTime
        stuckSince = null
        jumpedBuffer = false
        return
      }

      const now = Date.now()
      if (stuckSince === null) {
        stuckSince = now
        return
      }

      if (now - stuckSince >= 10000) {
        if (!jumpedBuffer) {
          for (let i = 0; i < video.buffered.length; i++) {
            const start = video.buffered.start(i)
            const end = video.buffered.end(i)
            if (start > currentTime + 0.1 && end > start + 0.2) {
              try {
                video.currentTime = start + 0.05
                jumpedBuffer = true
                stuckSince = now
                setIsBuffering(false)
                return
              } catch {
                // fallback to reconnect below
              }
            }
          }
        }
        window.clearInterval(interval)
        setRetryToken(prev => prev + 1)
      }
    }, 4000)

    return () => {
      window.clearInterval(interval)
    }
  }, [channel, status, retryToken])

  const handleQualityChange = (value: string) => {
    const levelIndex = Number(value)
    setSelectedLevel(levelIndex)
    const hls = hlsRef.current
    if (!hls) return

    if (levelIndex < 0) {
      hls.autoLevelCapping = -1
      hls.currentLevel = -1
    } else {
      hls.autoLevelCapping = levelIndex
      hls.currentLevel = levelIndex
    }
  }

  const handleCopy = async (key: 'channel', text: string) => {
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

        {channel && status === 'playing' && isBuffering && (
          <div className="pointer-events-none absolute top-3 left-3 inline-flex items-center gap-2 rounded-full border border-stone-700/70 bg-stone-900/80 px-3 py-1 text-xs font-medium text-stone-100 shadow-md backdrop-blur-sm">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
            Carregando buffer...
          </div>
        )}

        {!channel && (
          <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-stone-800 via-stone-900 to-rose-950/60">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-rose-600/20 text-rose-400 ring-1 ring-rose-500/30">
              <Play className="h-9 w-9 translate-x-0.5 fill-current" />
            </div>
          </div>
        )}

        {channel && status === 'loading' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-stone-900/75 text-stone-100 backdrop-blur-[2px]">
            <Loader2 className="h-9 w-9 animate-spin text-rose-400" />
            <p className="mt-3 text-sm font-medium text-stone-200">
              {usingProxy ? 'Conectando via proxy seguro...' : 'Conectando ao sinal...'}
            </p>
          </div>
        )}

        {channel && status === 'unsupported' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-stone-900 to-amber-950/70 px-5 py-4 text-center text-stone-100">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <h3 className="text-base font-bold sm:text-lg">Formato não suportado neste navegador</h3>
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
        <div className="space-y-3 px-4 py-3.5 sm:px-5">
          <div className="flex items-center justify-between gap-3">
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
                  {usingProxy && (
                    <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                      Via Proxy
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
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setRetryToken(prev => prev + 1)}
                title="Reconectar canal"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-stone-200 bg-stone-100/80 text-stone-600 transition-all duration-300 ease-in-out hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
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

          <div className="flex flex-wrap items-center gap-2 border-t border-stone-200/70 pt-2.5">
            <button
              type="button"
              onClick={() => setAntiStutter(prev => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all duration-300 ease-in-out focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                antiStutter
                  ? 'border-amber-300 bg-amber-100 text-amber-900 shadow-sm'
                  : 'border-stone-200 bg-stone-100/80 text-stone-600 hover:border-amber-200 hover:bg-amber-50 hover:text-amber-800'
              }`}
            >
              <Gauge className="h-3.5 w-3.5" />
              Anti-trava {antiStutter ? 'ativo' : ''}
            </button>

            {qualityLevels.length > 1 ? (
              <label className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-100/80 px-3 py-1 text-xs font-medium text-stone-700 transition-all duration-300 ease-in-out focus-within:border-rose-300 focus-within:ring-2 focus-within:ring-rose-500/20">
                <SlidersHorizontal className="h-3.5 w-3.5 text-stone-500" />
                <span className="sr-only">Qualidade de vídeo</span>
                <select
                  value={selectedLevel}
                  onChange={event => handleQualityChange(event.target.value)}
                  className="bg-transparent py-0.5 text-xs font-semibold text-stone-800 focus:outline-none"
                >
                  <option value={-1}>Auto</option>
                  {qualityLevels.map(level => (
                    <option key={level.index} value={level.index}>
                      {level.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              antiStutter && (
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                  Buffer 3x
                </span>
              )
            )}
          </div>
        </div>
      )}
    </div>
  )
}
