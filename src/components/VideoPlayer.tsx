import { useEffect, useState, useRef } from 'react'
import Hls from 'hls.js'
import mpegts from 'mpegts.js'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Database,
  Gauge,
  Heart,
  Loader2,
  Maximize2,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal
} from 'lucide-react'
import {
  GroupedChannel,
  buildProxyUrl,
  copyText,
  getInitials,
  isLikelyHlsUrl
} from '../lib/m3u'

type PlayerState = 'idle' | 'loading' | 'playing' | 'unsupported' | 'error'

type QualityOption = {
  index: number
  label: string
  height: number
  bitrate: number
}

const ANTI_STUTTER_KEY = 'minha-tv:anti-stutter'
const CACHE_SECONDS_KEY = 'minha-tv:cache-seconds'

const CACHE_OPTIONS = [
  { value: 3, label: 'Rápido (3s)' },
  { value: 15, label: 'Normal (15s)' },
  { value: 25, label: 'Cache Alto (25s)' },
  { value: 40, label: 'Máximo (40s)' }
] as const

const DEFAULT_CACHE_SECONDS = 15

function loadAntiStutter(): boolean {
  try {
    return localStorage.getItem(ANTI_STUTTER_KEY) === 'true'
  } catch {
    return false
  }
}

function loadCacheSeconds(): number {
  try {
    const raw = Number(localStorage.getItem(CACHE_SECONDS_KEY))
    if (CACHE_OPTIONS.some(opt => opt.value === raw)) {
      return raw
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_CACHE_SECONDS
}

function getBufferedAhead(video: HTMLVideoElement): number {
  const { buffered, currentTime } = video
  if (!buffered || buffered.length === 0) return 0

  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i)
    const end = buffered.end(i)
    if (currentTime >= start - 0.5 && currentTime <= end + 0.1) {
      return Math.max(0, end - Math.max(currentTime, start))
    }
  }

  // Em streams ao vivo antes do primeiro play, currentTime pode estar em 0
  // enquanto o buffer já cresce em outro offset do timeline.
  if (currentTime <= 0.1) {
    const start = buffered.start(0)
    const end = buffered.end(0)
    return Math.max(0, end - start)
  }

  return 0
}

type VideoPlayerProps = {
  groupedChannel: GroupedChannel | null
  activeSourceIndex: number
  onSelectSourceIndex: (index: number) => void
  isFavorite: boolean
  onToggleFavorite: (channel: GroupedChannel) => void
  onBack?: () => void
}

export function VideoPlayer({
  groupedChannel,
  activeSourceIndex,
  onSelectSourceIndex,
  isFavorite,
  onToggleFavorite,
  onBack
}: VideoPlayerProps) {
  const sources = groupedChannel?.sources || []
  const safeIndex = activeSourceIndex >= 0 && activeSourceIndex < sources.length ? activeSourceIndex : 0
  const channel = sources[safeIndex] || null
  const nextSourceIndex =
    sources.length > 1 ? (safeIndex + 1) % sources.length : null

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const hlsRef = useRef<Hls | null>(null)
  const mpegtsRef = useRef<mpegts.Player | null>(null)
  const forcePlayRef = useRef(false)
  const userPausedRef = useRef(false)
  const autoPausingRef = useRef(false)
  const isPrebufferingRef = useRef(false)
  const prebufferTargetRef = useRef(DEFAULT_CACHE_SECONDS)
  const prebufferStartRef = useRef(0)
  const maxAheadRef = useRef(0)
  const lastGrowthAtRef = useRef(0)
  const releasePlaybackRef = useRef<() => void>(() => {})

  const [status, setStatus] = useState<PlayerState>('idle')
  const [isBuffering, setIsBuffering] = useState(false)
  const [isPrebuffering, setIsPrebuffering] = useState(false)
  const [bufferedSeconds, setBufferedSeconds] = useState(0)
  const [cacheSeconds, setCacheSeconds] = useState<number>(loadCacheSeconds)
  const [prebufferTarget, setPrebufferTarget] = useState<number>(loadCacheSeconds)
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
  }, [groupedChannel?.key])

  useEffect(() => {
    try {
      localStorage.setItem(ANTI_STUTTER_KEY, antiStutter ? 'true' : 'false')
    } catch {
      // ignore storage errors
    }
  }, [antiStutter])

  useEffect(() => {
    try {
      localStorage.setItem(CACHE_SECONDS_KEY, String(cacheSeconds))
    } catch {
      // ignore storage errors
    }
  }, [cacheSeconds])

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
      isPrebufferingRef.current = false
      forcePlayRef.current = false
      userPausedRef.current = false
      autoPausingRef.current = false
      setStatus('idle')
      setIsBuffering(false)
      setIsPrebuffering(false)
      setBufferedSeconds(0)
      setUsingProxy(false)
      setErrorMsg('')
      setQualityLevels([])
      setSelectedLevel(-1)
      return
    }

    let cancelled = false
    let proxyAttempted = false

    forcePlayRef.current = false
    userPausedRef.current = false
    autoPausingRef.current = false
    isPrebufferingRef.current = false
    prebufferTargetRef.current = cacheSeconds

    setStatus('loading')
    setIsBuffering(false)
    setIsPrebuffering(false)
    setBufferedSeconds(0)
    setPrebufferTarget(cacheSeconds)
    setErrorMsg('')
    setQualityLevels([])
    setSelectedLevel(-1)

    const releasePlayback = () => {
      if (cancelled) return
      isPrebufferingRef.current = false
      forcePlayRef.current = false
      setIsPrebuffering(false)
      setIsBuffering(false)
      setStatus('playing')

      if (video.buffered && video.buffered.length > 0 && video.currentTime <= 0.1) {
        const firstStart = video.buffered.start(0)
        if (firstStart > 0.5) {
          try {
            video.currentTime = firstStart + 0.05
          } catch {
            // ignore seek errors before metadata stabilizes
          }
        }
      }

      const activeMpegts = mpegtsRef.current
      Promise.resolve(video.play())
        .catch(() => {
          if (activeMpegts) {
            return Promise.resolve(activeMpegts.play()).catch(() => undefined)
          }
          return undefined
        })
        .finally(() => {
          if (!cancelled) {
            autoPausingRef.current = false
          }
        })
    }

    releasePlaybackRef.current = releasePlayback

    const beginPrebuffer = (targetSeconds: number) => {
      if (cancelled) return
      forcePlayRef.current = false
      prebufferTargetRef.current = targetSeconds
      prebufferStartRef.current = Date.now()
      maxAheadRef.current = 0
      lastGrowthAtRef.current = Date.now()
      isPrebufferingRef.current = true
      autoPausingRef.current = true

      try {
        video.pause()
      } catch {
        // ignore pause errors
      }

      setPrebufferTarget(targetSeconds)
      setBufferedSeconds(getBufferedAhead(video))
      setIsBuffering(false)
      setIsPrebuffering(true)
    }

    const handlePlaying = () => {
      if (cancelled) return
      if (isPrebufferingRef.current) {
        setStatus('playing')
        return
      }
      setStatus('playing')
      setIsBuffering(false)
    }

    const handleTimeUpdate = () => {
      if (!cancelled && !isPrebufferingRef.current) {
        setIsBuffering(false)
      }
    }

    const handleWaiting = () => {
      if (cancelled || isPrebufferingRef.current) return
      const ahead = getBufferedAhead(video)
      if (ahead < 0.6 && cacheSeconds >= 15 && !userPausedRef.current) {
        beginPrebuffer(Math.max(8, Math.round(cacheSeconds * 0.5)))
        return
      }
      setIsBuffering(true)
    }

    const handlePause = () => {
      if (cancelled) return
      if (!autoPausingRef.current && !isPrebufferingRef.current) {
        userPausedRef.current = true
      }
    }

    const handleResumePlay = () => {
      if (cancelled) return
      if (!isPrebufferingRef.current) {
        userPausedRef.current = false
        autoPausingRef.current = false
      }
    }

    const handleNativeError = () => {
      if (cancelled) return
      isPrebufferingRef.current = false
      setIsPrebuffering(false)
      setStatus('error')
      setIsBuffering(false)
      setErrorMsg(
        'Não foi possível abrir esta opção no navegador (pode estar offline ou usar codec incompatível).'
      )
    }

    video.addEventListener('playing', handlePlaying)
    video.addEventListener('loadeddata', handlePlaying)
    video.addEventListener('canplay', handlePlaying)
    video.addEventListener('timeupdate', handleTimeUpdate)
    video.addEventListener('waiting', handleWaiting)
    video.addEventListener('pause', handlePause)
    video.addEventListener('play', handleResumePlay)

    const startHls = (targetUrl: string, isProxy: boolean) => {
      if (cancelled) return
      destroyPlayers()
      setUsingProxy(isProxy)

      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          liveSyncDuration: Math.max(8, cacheSeconds),
          liveMaxLatencyDuration: Math.max(30, cacheSeconds + 30),
          maxBufferLength: Math.max(45, cacheSeconds * 2),
          maxMaxBufferLength: Math.max(90, cacheSeconds * 3),
          backBufferLength: 20,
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

          if (cacheSeconds > 3) {
            beginPrebuffer(cacheSeconds)
            hls.startLoad()
          } else {
            releasePlayback()
          }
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
          isPrebufferingRef.current = false
          setIsPrebuffering(false)
          setStatus('error')
          setIsBuffering(false)
          setErrorMsg(
            'A emissora recusou o sinal nesta opção (pode estar offline, com bloqueio regional ou codec incompatível).'
          )
        })
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = targetUrl
        video.addEventListener('error', handleNativeError)
        video.load()
        if (cacheSeconds > 3) {
          beginPrebuffer(cacheSeconds)
        } else {
          releasePlayback()
        }
      } else {
        setStatus('unsupported')
        setIsBuffering(false)
        setErrorMsg(
          'Seu navegador não oferece suporte nativo para este formato. Use o botão abaixo para abrir no VLC ou Televizo.'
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
          'O Safari no iPhone não suporta streams MPEG-TS direto no navegador. Copie o link abaixo para assistir no VLC ou em um app IPTV.'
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
          stashInitialSize: cacheSeconds >= 25 ? 1024 : cacheSeconds >= 15 ? 512 : 384,
          liveBufferLatencyChasing: false,
          lazyLoad: false,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: 25,
          autoCleanupMinBackwardDuration: 12,
          fixAudioTimestampGap: true
        }
      )
      mpegtsRef.current = player

      player.attachMediaElement(video)
      player.load()

      player.on(mpegts.Events.ERROR, () => {
        if (cancelled) return
        destroyPlayers()
        isPrebufferingRef.current = false
        setIsPrebuffering(false)
        setStatus('error')
        setIsBuffering(false)
        setErrorMsg(
          'Falha ao reproduzir o stream MPEG-TS nesta opção (o sinal pode estar instável ou offline).'
        )
      })

      if (cacheSeconds > 3) {
        beginPrebuffer(cacheSeconds)
      } else {
        releasePlayback()
      }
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
      isPrebufferingRef.current = false
      releasePlaybackRef.current = () => {}
      video.removeEventListener('playing', handlePlaying)
      video.removeEventListener('loadeddata', handlePlaying)
      video.removeEventListener('canplay', handlePlaying)
      video.removeEventListener('timeupdate', handleTimeUpdate)
      video.removeEventListener('waiting', handleWaiting)
      video.removeEventListener('pause', handlePause)
      video.removeEventListener('play', handleResumePlay)
      video.removeEventListener('error', handleNativeError)
      destroyPlayers()
    }
  }, [channel, retryToken, antiStutter, cacheSeconds])

  // Monitoramento do pré-buffer a cada 250ms enquanto guarda vídeo no cache
  useEffect(() => {
    if (!isPrebuffering) return

    const interval = window.setInterval(() => {
      const video = videoRef.current
      if (!video || !isPrebufferingRef.current) return

      const ahead = getBufferedAhead(video)
      setBufferedSeconds(ahead)

      const now = Date.now()
      if (ahead > maxAheadRef.current + 0.15) {
        maxAheadRef.current = ahead
        lastGrowthAtRef.current = now
      }

      const target = prebufferTargetRef.current
      const reachedTarget = ahead >= target
      const stalledWithEnoughBuffer = ahead >= 2 && now - lastGrowthAtRef.current >= 4500
      const hitMaxWait = ahead >= 1.5 && now - prebufferStartRef.current >= Math.min(45000, target * 2200)

      if (forcePlayRef.current || reachedTarget || stalledWithEnoughBuffer || hitMaxWait) {
        window.clearInterval(interval)
        releasePlaybackRef.current()
      }
    }, 250)

    return () => {
      window.clearInterval(interval)
    }
  }, [isPrebuffering, prebufferTarget])

  // Atualização contínua do medidor de cache ao vivo durante reprodução
  useEffect(() => {
    if (!channel || status !== 'playing' || isPrebuffering) return

    const updateBuffer = () => {
      const video = videoRef.current
      if (!video) return
      setBufferedSeconds(getBufferedAhead(video))
    }

    updateBuffer()
    const interval = window.setInterval(updateBuffer, 500)

    return () => {
      window.clearInterval(interval)
    }
  }, [channel, status, isPrebuffering])

  // Watchdog suave para destravar pausas em streams ao vivo (MPEG-TS / HLS)
  useEffect(() => {
    if (!channel || status !== 'playing' || isPrebuffering) return

    let lastTime = videoRef.current?.currentTime ?? 0
    let stuckSince: number | null = null
    let jumpedBuffer = false

    const interval = window.setInterval(() => {
      const video = videoRef.current
      if (!video || video.paused || isPrebufferingRef.current) {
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
  }, [channel, status, retryToken, isPrebuffering])

  const handleWatchNow = () => {
    forcePlayRef.current = true
    userPausedRef.current = false
    releasePlaybackRef.current()
  }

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

  const handleFullscreen = () => {
    const video = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void
    }) | null
    if (!video) return
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        // ignore
      })
      return
    }
    if (video.requestFullscreen) {
      video.requestFullscreen().catch(() => {
        video.webkitEnterFullscreen?.()
      })
    } else {
      video.webkitEnterFullscreen?.()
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
    <div className="space-y-3">
      {groupedChannel && onBack && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 rounded-full border border-stone-700/80 bg-stone-900/90 px-3.5 py-1.5 text-xs font-medium text-stone-200 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:border-rose-500/60 hover:bg-stone-800 hover:text-stone-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para a grade
          </button>
          <span className="text-xs font-medium text-stone-400">
            {groupedChannel.category} · <span className="text-stone-200">{groupedChannel.name}</span>
          </span>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-stone-800/90 bg-stone-900/95 shadow-2xl shadow-stone-950/70">
        <div className="relative aspect-video w-full overflow-hidden bg-stone-950">
          <video
            ref={videoRef}
            controls
            playsInline
            className={`h-full w-full object-contain transition-opacity duration-300 ${
              channel && (status === 'playing' || status === 'loading') ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {channel && status === 'playing' && isBuffering && !isPrebuffering && (
            <div className="pointer-events-none absolute top-3 left-3 inline-flex items-center gap-2 rounded-full border border-stone-700/80 bg-stone-900/85 px-3 py-1 text-xs font-medium text-stone-100 shadow-lg backdrop-blur-sm">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              Carregando buffer...
            </div>
          )}

          {!channel && (
            <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-stone-900 via-stone-950 to-rose-950/50">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-rose-600/20 text-rose-400 ring-1 ring-rose-500/35">
                <Play className="h-9 w-9 translate-x-0.5 fill-current" />
              </div>
            </div>
          )}

          {channel && status === 'loading' && !isPrebuffering && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-stone-950/75 text-stone-100 backdrop-blur-[2px]">
              <Loader2 className="h-9 w-9 animate-spin text-rose-500" />
              <p className="mt-3 text-sm font-medium text-stone-200">
                {usingProxy ? 'Conectando via proxy seguro...' : 'Conectando ao sinal...'}
              </p>
            </div>
          )}

          {channel && isPrebuffering && status !== 'error' && status !== 'unsupported' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-stone-950/75 px-5 py-4 text-center text-stone-100 backdrop-blur-sm">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-600/20 text-rose-400 ring-1 ring-rose-500/35">
                <Database className="h-6 w-6 animate-pulse" />
              </div>
              <h3 className="mt-3 text-base font-bold text-stone-50 sm:text-lg">
                Guardando vídeo no cache...
              </h3>
              <p className="mt-1 text-xs font-medium text-stone-300 sm:text-sm">
                {Math.floor(bufferedSeconds)}s / {prebufferTarget}s
              </p>
              <div className="mt-3 h-2 w-full max-w-xs overflow-hidden rounded-full bg-stone-800/90 ring-1 ring-stone-700/70">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-rose-600 to-amber-500 transition-all duration-300 ease-in-out"
                  style={{
                    width: `${Math.min(100, Math.round((bufferedSeconds / Math.max(1, prebufferTarget)) * 100))}%`
                  }}
                />
              </div>
              <p className="mt-2 max-w-sm text-[11px] text-stone-400 sm:text-xs">
                O vídeo atrasa alguns segundos do ao vivo para rodar liso sem travar.
              </p>
              <button
                type="button"
                onClick={handleWatchNow}
                className={`mt-4 inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold transition-all duration-300 ease-in-out focus:outline-none focus:ring-2 focus:ring-rose-500 sm:text-sm ${
                  bufferedSeconds >= 1
                    ? 'bg-rose-600 text-stone-50 shadow-lg shadow-rose-950/60 hover:-translate-y-0.5 hover:bg-rose-700'
                    : 'border border-stone-600 bg-stone-800/90 text-stone-200 hover:border-rose-500/60 hover:bg-stone-700'
                }`}
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Assistir agora
              </button>
            </div>
          )}

          {channel && status === 'unsupported' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-stone-950 to-amber-950/60 px-5 py-4 text-center text-stone-100">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <h3 className="text-base font-bold sm:text-lg">
                Formato não suportado neste navegador
              </h3>
              <p className="mt-1.5 max-w-md text-xs text-stone-300 leading-relaxed sm:text-sm">
                {errorMsg}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                {nextSourceIndex !== null && (
                  <button
                    type="button"
                    onClick={() => onSelectSourceIndex(nextSourceIndex)}
                    className="inline-flex items-center gap-2 rounded-full bg-amber-600 px-4 py-2 text-xs font-semibold text-stone-50 shadow-lg transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-amber-700 sm:text-sm"
                  >
                    Testar Opção {nextSourceIndex + 1}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleCopy('channel', channel.url)}
                  className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-4 py-2 text-xs font-medium text-stone-50 shadow-lg shadow-rose-950/50 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-rose-700 sm:text-sm"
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
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-stone-950 to-rose-950/70 px-5 py-4 text-center text-stone-100">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/30">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <h3 className="text-base font-bold sm:text-lg">Sinal indisponível nesta opção</h3>
              <p className="mt-1.5 max-w-md text-xs text-stone-300 leading-relaxed sm:text-sm">
                {errorMsg}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                {nextSourceIndex !== null && (
                  <button
                    type="button"
                    onClick={() => onSelectSourceIndex(nextSourceIndex)}
                    className="inline-flex items-center gap-2 rounded-full bg-amber-600 px-4 py-2 text-xs font-semibold text-stone-50 shadow-lg transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-amber-700 sm:text-sm"
                  >
                    Testar Opção {nextSourceIndex + 1}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRetryToken(prev => prev + 1)}
                  className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-4 py-2 text-xs font-medium text-stone-50 shadow-lg shadow-rose-950/50 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-rose-700 sm:text-sm"
                >
                  <RefreshCw className="h-4 w-4" />
                  Tentar novamente
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy('channel', channel.url)}
                  className="inline-flex items-center gap-2 rounded-full border border-stone-600 bg-stone-800/90 px-4 py-2 text-xs font-medium text-stone-100 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:border-rose-400/60 hover:bg-stone-700 sm:text-sm"
                >
                  {copiedKey === 'channel' ? (
                    <Check className="h-4 w-4 text-emerald-300" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  {copiedKey === 'channel' ? 'Link copiado!' : 'Copiar link (VLC)'}
                </button>
              </div>
            </div>
          )}
        </div>

        {groupedChannel && channel && (
          <div className="space-y-3 px-4 py-3.5 sm:px-5 sm:py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border text-xs font-bold ${
                    groupedChannel.logo && !logoError
                      ? 'border-stone-700 bg-stone-100'
                      : 'border-stone-700 bg-stone-800 text-stone-200'
                  }`}
                >
                  {groupedChannel.logo && !logoError ? (
                    <img
                      src={groupedChannel.logo}
                      alt={groupedChannel.name}
                      className="h-full w-full object-contain p-1"
                      onError={() => setLogoError(true)}
                    />
                  ) : (
                    getInitials(groupedChannel.name)
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-bold text-stone-50 sm:text-xl">
                      {groupedChannel.name}
                    </h2>
                    {status === 'playing' && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400 ring-1 ring-emerald-500/30">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                        AO VIVO
                      </span>
                    )}
                    {(status === 'playing' || isPrebuffering) && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${
                          bufferedSeconds >= 6
                            ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                            : bufferedSeconds >= 2
                              ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                              : 'bg-rose-500/15 text-rose-300 ring-rose-500/30'
                        }`}
                      >
                        <Database className="h-3 w-3" />
                        Cache: {Math.floor(bufferedSeconds)}s
                      </span>
                    )}
                    {usingProxy && (
                      <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                        Via Proxy
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-stone-400">
                    <span className="truncate">{groupedChannel.category}</span>
                    {channel.quality && (
                      <span className="rounded-md bg-orange-500/15 px-1.5 py-0.5 text-[11px] font-medium text-orange-300">
                        {channel.quality}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={handleFullscreen}
                  title="Tela cheia"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-stone-700 bg-stone-800/90 text-stone-300 transition-all duration-300 ease-in-out hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-300 focus:outline-none focus:ring-2 focus:ring-rose-500"
                >
                  <Maximize2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRetryToken(prev => prev + 1)}
                  title="Reconectar canal"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-stone-700 bg-stone-800/90 text-stone-300 transition-all duration-300 ease-in-out hover:border-amber-500/60 hover:bg-amber-500/15 hover:text-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy('channel', channel.url)}
                  title="Copiar link do canal"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-stone-700 bg-stone-800/90 text-stone-300 transition-all duration-300 ease-in-out hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-300 focus:outline-none focus:ring-2 focus:ring-rose-500"
                >
                  {copiedKey === 'channel' ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleFavorite(groupedChannel)}
                  title={isFavorite ? 'Remover dos favoritos' : 'Salvar nos favoritos'}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-all duration-300 ease-in-out focus:outline-none focus:ring-2 focus:ring-rose-500 ${
                    isFavorite
                      ? 'border-rose-500/50 bg-rose-600/20 text-rose-400'
                      : 'border-stone-700 bg-stone-800/90 text-stone-400 hover:border-rose-500/50 hover:bg-rose-500/15 hover:text-rose-300'
                  }`}
                >
                  <Heart className={`h-4 w-4 ${isFavorite ? 'fill-rose-500 text-rose-500' : ''}`} />
                </button>
              </div>
            </div>

            {/* Opção 1 / Opção 2 / Opção 3 + Controles de Cache, Menor qualidade e Qualidade */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-800 pt-3">
              {sources.length > 1 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {sources.map((src, idx) => {
                    const active = idx === safeIndex
                    return (
                      <button
                        key={src.url}
                        type="button"
                        onClick={() => onSelectSourceIndex(idx)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-300 ease-in-out ${
                          active
                            ? 'border-rose-500 bg-rose-600 text-stone-50 shadow-md shadow-rose-950/60'
                            : 'border-stone-700 bg-stone-800/90 text-stone-300 hover:border-rose-500/50 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        Opção {idx + 1}
                        {src.quality && (
                          <span
                            className={`text-[10px] font-medium ${
                              active ? 'text-rose-100' : 'text-stone-400'
                            }`}
                          >
                            · {src.quality}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div />
              )}

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-full border border-stone-700 bg-stone-800/90 px-3 py-1 text-xs font-medium text-stone-200 transition-all duration-300 ease-in-out focus-within:border-amber-500/60 focus-within:ring-2 focus-within:ring-amber-500/20">
                  <Database className="h-3.5 w-3.5 text-amber-400" />
                  <span className="sr-only">Tamanho do cache</span>
                  <select
                    value={cacheSeconds}
                    onChange={event => setCacheSeconds(Number(event.target.value))}
                    className="bg-stone-800 py-0.5 text-xs font-semibold text-stone-100 focus:outline-none"
                  >
                    {CACHE_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => setAntiStutter(prev => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all duration-300 ease-in-out focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                    antiStutter
                      ? 'border-amber-500/50 bg-amber-500/20 text-amber-200 shadow-sm'
                      : 'border-stone-700 bg-stone-800/90 text-stone-300 hover:border-amber-500/40 hover:text-amber-200'
                  }`}
                >
                  <Gauge className="h-3.5 w-3.5" />
                  Menor qualidade {antiStutter ? 'ativo' : ''}
                </button>

                {qualityLevels.length > 1 && (
                  <label className="inline-flex items-center gap-1.5 rounded-full border border-stone-700 bg-stone-800/90 px-3 py-1 text-xs font-medium text-stone-200 transition-all duration-300 ease-in-out focus-within:border-rose-500/60 focus-within:ring-2 focus-within:ring-rose-500/20">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-stone-400" />
                    <span className="sr-only">Qualidade de vídeo</span>
                    <select
                      value={selectedLevel}
                      onChange={event => handleQualityChange(event.target.value)}
                      className="bg-stone-800 py-0.5 text-xs font-semibold text-stone-100 focus:outline-none"
                    >
                      <option value={-1}>Auto</option>
                      {qualityLevels.map(level => (
                        <option key={level.index} value={level.index}>
                          {level.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
