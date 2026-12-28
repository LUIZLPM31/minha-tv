import { useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  Globe,
  Heart,
  Loader2,
  Play,
  Search,
  Tv,
  X
} from 'lucide-react'
import {
  Channel,
  GroupedChannel,
  compactText,
  getInitials,
  groupChannels,
  mapBrazilCategory,
  normalizeText,
  parseM3U
} from './lib/m3u'
import { VideoPlayer } from './components/VideoPlayer'

type Tab = 'brazil' | 'global' | 'favorites'

const FAVORITES_KEY = 'minha-tv:favorites'
const PAGE_SIZE = 60

const BRAZIL_CATEGORY_ORDER = [
  'Todos',
  'Esportes',
  'Filmes',
  'Séries',
  'Notícias',
  'Infantil & Animes',
  'Entretenimento',
  'Pluto TV',
  'Documentários',
  'Música',
  'Religioso',
  'Geral'
]

function matchesSearchQuery(channel: GroupedChannel, query: string): boolean {
  const normalizedQuery = normalizeText(query.trim())
  if (!normalizedQuery) return true

  const compactQuery = compactText(normalizedQuery)
  const fields = [channel.name, channel.category, channel.group]

  for (const field of fields) {
    if (normalizeText(field).includes(normalizedQuery)) {
      return true
    }
    if (compactQuery && compactText(field).includes(compactQuery)) {
      return true
    }
  }

  return false
}

const REMOTE_PLAYLISTS_BASE = 'https://luizlpm31.github.io/minha-tv/playlists'

async function fetchPlaylistText(filename: string): Promise<string> {
  const isPackagedApp =
    window.location.hostname === 'localhost' && window.location.protocol === 'https:'
  if (isPackagedApp) {
    try {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 6000)
      try {
        const remoteRes = await fetch(`${REMOTE_PLAYLISTS_BASE}/${filename}`, {
          cache: 'no-cache',
          signal: controller.signal
        })
        if (remoteRes.ok) {
          const text = await remoteRes.text()
          if (text.includes('#EXTM3U')) return text
        }
      } finally {
        window.clearTimeout(timer)
      }
    } catch {
      // fallback para playlist embutida no APK
    }
  }

  const localRes = await fetch(`./playlists/${filename}`)
  if (!localRes.ok) {
    throw new Error(`HTTP ${localRes.status}`)
  }
  return localRes.text()
}

function loadStoredFavorites(): GroupedChannel[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []

    const migrated: GroupedChannel[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      if (Array.isArray((item as GroupedChannel).sources) && (item as GroupedChannel).sources.length > 0) {
        migrated.push(item as GroupedChannel)
        continue
      }
      const legacy = item as Channel
      if (typeof legacy.url === 'string' && typeof legacy.name === 'string') {
        migrated.push({
          key: legacy.id || legacy.url,
          name: legacy.name,
          logo: legacy.logo || '',
          group: legacy.group || 'Geral',
          category:
            legacy.group && legacy.group.startsWith('Brasil - ')
              ? mapBrazilCategory(legacy.group)
              : legacy.group || 'Geral',
          sources: [legacy]
        })
      }
    }
    return migrated
  } catch {
    return []
  }
}

type ChannelGridCardProps = {
  channel: GroupedChannel
  isActive: boolean
  isFavorite: boolean
  onSelect: (channel: GroupedChannel) => void
  onToggleFavorite: (channel: GroupedChannel) => void
}

function ChannelGridCard({
  channel,
  isActive,
  isFavorite,
  onSelect,
  onToggleFavorite
}: ChannelGridCardProps) {
  const [logoError, setLogoError] = useState(false)
  const primary = channel.sources[0]
  const optionsCount = channel.sources.length

  return (
    <div
      className={`group relative flex flex-col overflow-hidden rounded-2xl border transition-all duration-300 ease-in-out ${
        isActive
          ? 'border-rose-500 bg-stone-800/95 shadow-xl shadow-rose-950/50 ring-1 ring-rose-500/40'
          : 'border-stone-800 bg-stone-900/90 hover:-translate-y-1 hover:border-rose-500/60 hover:bg-stone-800/90 hover:shadow-xl hover:shadow-rose-950/35'
      }`}
    >
      {/* Botão Favorito flutuante */}
      <button
        type="button"
        onClick={event => {
          event.stopPropagation()
          onToggleFavorite(channel)
        }}
        aria-label={isFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
        className={`absolute top-2 right-2 z-10 flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-sm transition-all duration-300 ease-in-out focus:outline-none focus:ring-2 focus:ring-rose-500 ${
          isFavorite
            ? 'border-rose-500/50 bg-stone-900/85 text-rose-400'
            : 'border-stone-700/60 bg-stone-900/70 text-stone-300 hover:border-rose-500/50 hover:text-rose-400'
        }`}
      >
        <Heart className={`h-3.5 w-3.5 ${isFavorite ? 'fill-rose-500 text-rose-500' : ''}`} />
      </button>

      <button
        type="button"
        onClick={() => onSelect(channel)}
        className="flex flex-1 flex-col text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2 focus-visible:ring-offset-stone-950"
      >
        {/* Área da Logo */}
        <div
          className={`relative flex h-24 w-full items-center justify-center overflow-hidden p-3 sm:h-28 ${
            channel.logo && !logoError
              ? 'bg-stone-100/95'
              : 'bg-gradient-to-br from-stone-800 to-stone-900'
          }`}
        >
          {channel.logo && !logoError ? (
            <img
              src={channel.logo}
              alt={channel.name}
              loading="lazy"
              className="max-h-full max-w-full object-contain transition-transform duration-300 ease-in-out group-hover:scale-105"
              onError={() => setLogoError(true)}
            />
          ) : (
            <span className="text-xl font-bold tracking-tight text-stone-200">
              {getInitials(channel.name)}
            </span>
          )}

          {/* Badge AO VIVO / Opções */}
          <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1">
            {isActive ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/95 px-2 py-0.5 text-[10px] font-bold text-stone-50 shadow-sm">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-stone-50" />
                NO AR
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-stone-900/80 px-2 py-0.5 text-[10px] font-semibold text-stone-100 backdrop-blur-sm">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                AO VIVO
              </span>
            )}
            {optionsCount > 1 && (
              <span className="rounded-full bg-rose-600/95 px-2 py-0.5 text-[10px] font-bold text-stone-50 shadow-sm">
                {optionsCount} opções
              </span>
            )}
          </div>

          {/* Overlay de Play no hover */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-stone-950/35 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-600 text-stone-50 shadow-lg shadow-stone-950/60">
              <Play className="h-5 w-5 translate-x-0.5 fill-current" />
            </span>
          </div>
        </div>

        {/* Rodapé do Card */}
        <div className="flex flex-1 flex-col justify-between gap-1.5 p-3">
          <h3
            className={`line-clamp-1 text-sm font-semibold transition-colors ${
              isActive ? 'text-rose-400' : 'text-stone-100 group-hover:text-rose-300'
            }`}
          >
            {channel.name}
          </h3>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="truncate text-stone-400">{channel.category}</span>
            {primary?.quality && (
              <span className="shrink-0 rounded-md bg-orange-500/15 px-1.5 py-0.5 font-medium text-orange-300">
                {primary.quality}
              </span>
            )}
          </div>
        </div>
      </button>
    </div>
  )
}

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('brazil')
  const [brazilChannels, setBrazilChannels] = useState<GroupedChannel[]>([])
  const [globalChannels, setGlobalChannels] = useState<GroupedChannel[]>([])
  const [loadingBrazil, setLoadingBrazil] = useState(true)
  const [loadingGlobal, setLoadingGlobal] = useState(false)
  const [globalLoaded, setGlobalLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [favorites, setFavorites] = useState<GroupedChannel[]>(loadStoredFavorites)
  const [selectedChannel, setSelectedChannel] = useState<GroupedChannel | null>(null)
  const [activeSourceIndex, setActiveSourceIndex] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('Todos')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites))
    } catch {
      // ignore storage quota errors
    }
  }, [favorites])

  useEffect(() => {
    let active = true
    setLoadingBrazil(true)
    setLoadError(null)

    fetchPlaylistText('brasil-online.m3u')
      .then(text => {
        if (!active) return
        setBrazilChannels(groupChannels(parseM3U(text), true))
      })
      .catch(() => {
        if (!active) return
        setLoadError('Não foi possível carregar a lista do Brasil.')
      })
      .finally(() => {
        if (active) setLoadingBrazil(false)
      })

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (activeTab !== 'global' || globalLoaded || loadingGlobal) return

    let active = true
    setLoadingGlobal(true)
    setLoadError(null)

    fetchPlaylistText('todos-paises-brasil-primeiro.m3u')
      .then(text => {
        if (!active) return
        setGlobalChannels(groupChannels(parseM3U(text), false))
        setGlobalLoaded(true)
      })
      .catch(() => {
        if (!active) return
        setLoadError('Não foi possível carregar a lista de todos os países.')
      })
      .finally(() => {
        if (active) setLoadingGlobal(false)
      })

    return () => {
      active = false
    }
  }, [activeTab, globalLoaded, loadingGlobal])

  useEffect(() => {
    setSelectedCategory('Todos')
    setVisibleCount(PAGE_SIZE)
  }, [activeTab])

  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
  }, [searchQuery, selectedCategory])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!selectedChannel) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      const isEditing = tag === 'input' || tag === 'textarea' || tag === 'select'

      if (event.key === 'Escape' || (event.key === 'Backspace' && !isEditing)) {
        if (document.fullscreenElement) return
        event.preventDefault()
        setSelectedChannel(null)
        setActiveSourceIndex(0)
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedChannel])

  const favoriteKeys = useMemo(() => new Set(favorites.map(ch => ch.key)), [favorites])

  const toggleFavorite = (channel: GroupedChannel) => {
    setFavorites(prev => {
      const exists = prev.some(item => item.key === channel.key)
      if (exists) {
        return prev.filter(item => item.key !== channel.key)
      }
      return [channel, ...prev]
    })
  }

  const handleSelectChannel = (channel: GroupedChannel) => {
    setSelectedChannel(channel)
    setActiveSourceIndex(0)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleGoHome = () => {
    setSelectedChannel(null)
    setActiveSourceIndex(0)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const baseChannels = useMemo(() => {
    if (activeTab === 'brazil') return brazilChannels
    if (activeTab === 'global') return globalChannels
    return favorites
  }, [activeTab, brazilChannels, globalChannels, favorites])

  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const ch of baseChannels) {
      counts.set(ch.category, (counts.get(ch.category) || 0) + 1)
    }
    const list = Array.from(counts.keys())
    if (activeTab === 'brazil') {
      list.sort((a, b) => {
        const idxA = BRAZIL_CATEGORY_ORDER.indexOf(a)
        const idxB = BRAZIL_CATEGORY_ORDER.indexOf(b)
        const orderA = idxA === -1 ? 999 : idxA
        const orderB = idxB === -1 ? 999 : idxB
        if (orderA !== orderB) return orderA - orderB
        return a.localeCompare(b, 'pt-BR')
      })
    }
    return ['Todos', ...list]
  }, [baseChannels, activeTab])

  const filteredChannels = useMemo(() => {
    return baseChannels.filter(ch => {
      if (selectedCategory !== 'Todos' && ch.category !== selectedCategory) return false
      return matchesSearchQuery(ch, searchQuery)
    })
  }, [baseChannels, selectedCategory, searchQuery])

  const visibleChannels = useMemo(
    () => filteredChannels.slice(0, visibleCount),
    [filteredChannels, visibleCount]
  )

  const relatedChannels = useMemo(() => {
    if (!selectedChannel) return []
    const pool = activeTab === 'global' ? globalChannels : brazilChannels
    const sameCategory = pool.filter(
      ch => ch.category === selectedChannel.category && ch.key !== selectedChannel.key
    )
    if (sameCategory.length >= 6) {
      return sameCategory.slice(0, 12)
    }
    const extras = pool.filter(
      ch => ch.category !== selectedChannel.category && ch.key !== selectedChannel.key
    )
    return [...sameCategory, ...extras].slice(0, 12)
  }, [selectedChannel, activeTab, brazilChannels, globalChannels])

  const isLoading =
    (activeTab === 'brazil' && loadingBrazil) || (activeTab === 'global' && loadingGlobal)

  const totalOptionsCount = useMemo(
    () => baseChannels.reduce((sum, ch) => sum + ch.sources.length, 0),
    [baseChannels]
  )

  return (
    <div className="min-h-screen bg-gradient-to-b from-stone-950 via-stone-900 to-stone-950 text-stone-100">
      {/* Header fixo */}
      <header className="sticky top-0 z-30 border-b border-stone-800/80 bg-stone-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleGoHome}
              className="group flex items-center gap-3 text-left focus:outline-none"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-rose-600 to-orange-500 text-stone-50 shadow-lg shadow-rose-950/60 transition-transform duration-300 group-hover:scale-105">
                <Tv className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-stone-50 sm:text-xl">
                  Minha TV
                </h1>
                <p className="hidden text-[11px] text-stone-400 sm:block">Canais ao vivo</p>
              </div>
            </button>

            {/* Abas no mobile */}
            <div className="flex items-center gap-1 rounded-full border border-stone-800 bg-stone-900 p-1 sm:hidden">
              <button
                type="button"
                onClick={() => setActiveTab('brazil')}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all duration-300 ${
                  activeTab === 'brazil'
                    ? 'bg-rose-600 text-stone-50'
                    : 'text-stone-400 hover:text-stone-100'
                }`}
              >
                Brasil
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('global')}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all duration-300 ${
                  activeTab === 'global'
                    ? 'bg-rose-600 text-stone-50'
                    : 'text-stone-400 hover:text-stone-100'
                }`}
              >
                Países
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('favorites')}
                aria-label="Favoritos"
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-semibold transition-all duration-300 ${
                  activeTab === 'favorites'
                    ? 'bg-rose-600 text-stone-50'
                    : 'text-stone-400 hover:text-stone-100'
                }`}
              >
                <Heart className={`h-3.5 w-3.5 ${activeTab === 'favorites' ? 'fill-stone-50' : ''}`} />
                {favorites.length > 0 && <span>{favorites.length}</span>}
              </button>
            </div>
          </div>

          {/* Abas no desktop */}
          <nav className="hidden items-center gap-1.5 rounded-full border border-stone-800 bg-stone-900/90 p-1 sm:flex">
            <button
              type="button"
              onClick={() => setActiveTab('brazil')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold transition-all duration-300 ${
                activeTab === 'brazil'
                  ? 'bg-rose-600 text-stone-50 shadow-md shadow-rose-950/60'
                  : 'text-stone-300 hover:bg-stone-800 hover:text-stone-50'
              }`}
            >
              <Tv className="h-4 w-4" />
              Brasil
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('global')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold transition-all duration-300 ${
                activeTab === 'global'
                  ? 'bg-rose-600 text-stone-50 shadow-md shadow-rose-950/60'
                  : 'text-stone-300 hover:bg-stone-800 hover:text-stone-50'
              }`}
            >
              <Globe className="h-4 w-4" />
              Países
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('favorites')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold transition-all duration-300 ${
                activeTab === 'favorites'
                  ? 'bg-rose-600 text-stone-50 shadow-md shadow-rose-950/60'
                  : 'text-stone-300 hover:bg-stone-800 hover:text-stone-50'
              }`}
            >
              <Heart className={`h-4 w-4 ${activeTab === 'favorites' ? 'fill-stone-50' : ''}`} />
              Favoritos
              {favorites.length > 0 && (
                <span
                  className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    activeTab === 'favorites'
                      ? 'bg-stone-50/20 text-stone-50'
                      : 'bg-rose-500/20 text-rose-300'
                  }`}
                >
                  {favorites.length}
                </span>
              )}
            </button>
          </nav>

          {/* Busca rápida no header */}
          <div className="relative w-full sm:w-72 md:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
              placeholder="Buscar canal, filme, série..."
              className="w-full rounded-full border border-stone-700/80 bg-stone-900 py-2 pr-9 pl-10 text-sm text-stone-100 placeholder:text-stone-500 transition-all duration-300 ease-in-out focus:border-rose-500/70 focus:bg-stone-800/90 focus:outline-none focus:ring-2 focus:ring-rose-500/25"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar busca"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-stone-400 transition-colors hover:bg-stone-700 hover:text-stone-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-4 py-5 sm:px-6 sm:py-6">
        {/* Player em Destaque (estilo página de canal) */}
        {selectedChannel && (
          <section className="mx-auto max-w-5xl space-y-8">
            <VideoPlayer
              groupedChannel={selectedChannel}
              activeSourceIndex={activeSourceIndex}
              onSelectSourceIndex={setActiveSourceIndex}
              isFavorite={favoriteKeys.has(selectedChannel.key)}
              onToggleFavorite={toggleFavorite}
              onBack={handleGoHome}
            />

            {/* Canais Relacionados (oculto quando há busca ativa para priorizar os resultados) */}
            {!searchQuery.trim() && relatedChannels.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold tracking-tight text-stone-100">
                    Canais Relacionados
                  </h2>
                  <span className="text-xs font-medium text-stone-400">
                    {selectedChannel.category}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 sm:gap-4">
                  {relatedChannels.map(ch => (
                    <ChannelGridCard
                      key={ch.key}
                      channel={ch}
                      isActive={selectedChannel.key === ch.key}
                      isFavorite={favoriteKeys.has(ch.key)}
                      onSelect={handleSelectChannel}
                      onToggleFavorite={toggleFavorite}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Barra de Categorias + Contagem */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold tracking-tight text-stone-50">
              {searchQuery.trim()
                ? `Resultados para "${searchQuery.trim()}"`
                : activeTab === 'brazil'
                  ? 'Canais ao Vivo — Brasil'
                  : activeTab === 'global'
                    ? 'Canais ao Vivo — Todos os Países'
                    : 'Seus Canais Favoritos'}
            </h2>
            <span className="rounded-full border border-stone-800 bg-stone-900 px-3 py-1 text-xs font-medium text-stone-400">
              {filteredChannels.length} canal(is)
              {activeTab === 'brazil' && totalOptionsCount > baseChannels.length
                ? ` · ${totalOptionsCount} sinais`
                : ''}
            </span>
          </div>

          {categories.length > 1 && (
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
              {categories.map(category => {
                const selected = selectedCategory === category
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setSelectedCategory(category)}
                    className={`shrink-0 rounded-full border px-4 py-1.5 text-xs font-semibold transition-all duration-300 ease-in-out sm:text-sm ${
                      selected
                        ? 'border-rose-500 bg-rose-600 text-stone-50 shadow-md shadow-rose-950/50'
                        : 'border-stone-800 bg-stone-900/90 text-stone-300 hover:border-rose-500/40 hover:bg-stone-800 hover:text-stone-50'
                    }`}
                  >
                    {category}
                  </button>
                )
              })}
            </div>
          )}

          {loadError && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-950/40 p-4 text-center text-sm text-rose-200">
              {loadError}
            </div>
          )}

          {isLoading ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800 bg-stone-900/70 py-16 text-stone-400">
              <Loader2 className="h-8 w-8 animate-spin text-rose-500" />
              <p className="mt-3 text-sm font-medium">
                {activeTab === 'global'
                  ? 'Carregando canais de todos os países...'
                  : 'Carregando canais do Brasil...'}
              </p>
            </div>
          ) : filteredChannels.length === 0 ? (
            <div className="rounded-2xl border border-stone-800 bg-stone-900/70 px-5 py-14 text-center">
              <Tv className="mx-auto h-10 w-10 text-stone-600" />
              <p className="mt-3 text-sm font-semibold text-stone-200">
                {activeTab === 'favorites'
                  ? 'Você ainda não favoritou nenhum canal'
                  : 'Nenhum canal encontrado'}
              </p>
              <p className="mt-1 text-xs text-stone-400">
                {activeTab === 'favorites'
                  ? 'Toque no coração em qualquer card para salvá-lo aqui.'
                  : 'Tente buscar por outro termo ou trocar a categoria.'}
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 sm:gap-4">
                {visibleChannels.map(channel => (
                  <ChannelGridCard
                    key={channel.key}
                    channel={channel}
                    isActive={selectedChannel?.key === channel.key}
                    isFavorite={favoriteKeys.has(channel.key)}
                    onSelect={handleSelectChannel}
                    onToggleFavorite={toggleFavorite}
                  />
                ))}
              </div>

              {visibleCount < filteredChannels.length && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount(prev => prev + PAGE_SIZE)}
                    className="inline-flex items-center gap-2 rounded-full border border-stone-700 bg-stone-900 px-6 py-3 text-sm font-semibold text-stone-200 shadow-lg shadow-stone-950/40 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:border-rose-500/60 hover:bg-rose-600 hover:text-stone-50"
                  >
                    <ChevronDown className="h-4 w-4" />
                    Carregar mais canais ({filteredChannels.length - visibleCount} restantes)
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
