import { useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  Globe,
  Heart,
  Link2,
  Loader2,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  Tv,
  X
} from 'lucide-react'
import { Channel, getInitials, parseM3U } from './lib/m3u'
import { VideoPlayer } from './components/VideoPlayer'
import { PlaylistLinksModal } from './components/PlaylistLinksModal'

type Tab = 'brazil' | 'global' | 'favorites'

const FAVORITES_KEY = 'minha-tv:favorites'
const PAGE_SIZE = 60

function normalizeForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function compactForSearch(text: string): string {
  return normalizeForSearch(text).replace(/[^a-z0-9]/g, '')
}

function matchesSearchQuery(channel: Channel, query: string): boolean {
  const normalizedQuery = normalizeForSearch(query.trim())
  if (!normalizedQuery) return true

  const compactQuery = normalizedQuery.replace(/[^a-z0-9]/g, '')
  const normalizedName = normalizeForSearch(channel.name)
  const normalizedGroup = normalizeForSearch(channel.group)

  if (normalizedName.includes(normalizedQuery) || normalizedGroup.includes(normalizedQuery)) {
    return true
  }

  if (compactQuery) {
    const compactName = compactForSearch(channel.name)
    const compactGroup = compactForSearch(channel.group)
    return compactName.includes(compactQuery) || compactGroup.includes(compactQuery)
  }

  return false
}

function loadStoredFavorites(): Channel[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Channel[]) : []
  } catch {
    return []
  }
}

type ChannelCardProps = {
  channel: Channel
  isActive: boolean
  isFavorite: boolean
  onSelect: (channel: Channel) => void
  onToggleFavorite: (channel: Channel) => void
}

function ChannelCard({
  channel,
  isActive,
  isFavorite,
  onSelect,
  onToggleFavorite
}: ChannelCardProps) {
  const [logoError, setLogoError] = useState(false)

  return (
    <div
      className={`group flex items-center gap-3 rounded-2xl border p-2.5 transition-all duration-300 ease-in-out sm:p-3 ${
        isActive
          ? 'border-rose-300 bg-rose-50/90 shadow-md shadow-rose-200/50'
          : 'border-stone-200/80 bg-stone-50/90 shadow-sm shadow-stone-200/40 hover:-translate-y-0.5 hover:border-rose-200 hover:bg-orange-50/40 hover:shadow-lg hover:shadow-stone-200/50'
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(channel)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
      >
        <div
          className={`relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border text-xs font-bold transition-colors duration-300 ${
            isActive
              ? 'border-rose-200 bg-rose-100/80 text-rose-700'
              : 'border-stone-200/80 bg-stone-100 text-stone-600 group-hover:border-rose-200 group-hover:bg-rose-50 group-hover:text-rose-600'
          }`}
        >
          {channel.logo && !logoError ? (
            <img
              src={channel.logo}
              alt={channel.name}
              loading="lazy"
              className="h-full w-full object-contain p-1"
              onError={() => setLogoError(true)}
            />
          ) : (
            getInitials(channel.name)
          )}
          {isActive && (
            <span className="absolute right-1 bottom-1 flex h-2.5 w-2.5 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p
            className={`truncate text-sm font-semibold sm:text-[15px] ${
              isActive ? 'text-rose-800' : 'text-stone-900'
            }`}
          >
            {channel.name}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="truncate text-stone-500">{channel.group}</span>
            {channel.quality && (
              <span className="rounded-md bg-orange-100/90 px-1.5 py-0.5 font-medium text-orange-800">
                {channel.quality}
              </span>
            )}
            <span
              className={`rounded-md px-1.5 py-0.5 font-medium ${
                channel.isHttps
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70'
                  : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/70'
              }`}
            >
              {channel.isHttps ? 'HTTPS' : 'Proxy'}
            </span>
          </div>
        </div>

        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-300 ease-in-out ${
            isActive
              ? 'bg-rose-600 text-stone-50 shadow-sm shadow-rose-500/30'
              : 'bg-stone-100 text-stone-500 group-hover:bg-rose-600 group-hover:text-stone-50'
          }`}
        >
          <Play className="h-4 w-4 translate-x-[1px] fill-current" />
        </span>
      </button>

      <button
        type="button"
        onClick={() => onToggleFavorite(channel)}
        aria-label={isFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-300 ease-in-out focus:outline-none focus:ring-2 focus:ring-rose-500 ${
          isFavorite
            ? 'bg-rose-100 text-rose-600'
            : 'text-stone-400 hover:bg-stone-200/70 hover:text-rose-600'
        }`}
      >
        <Heart className={`h-4 w-4 ${isFavorite ? 'fill-rose-600' : ''}`} />
      </button>
    </div>
  )
}

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('brazil')
  const [brazilChannels, setBrazilChannels] = useState<Channel[]>([])
  const [globalChannels, setGlobalChannels] = useState<Channel[]>([])
  const [loadingBrazil, setLoadingBrazil] = useState(true)
  const [loadingGlobal, setLoadingGlobal] = useState(false)
  const [globalLoaded, setGlobalLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [favorites, setFavorites] = useState<Channel[]>(loadStoredFavorites)
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedGroup, setSelectedGroup] = useState('Todos')
  const [onlyHttps, setOnlyHttps] = useState(false)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [linksModalOpen, setLinksModalOpen] = useState(false)

  const brazilPlaylistUrl = useMemo(
    () => new URL('./playlists/brasil-online.m3u', window.location.href).href,
    []
  )
  const globalPlaylistUrl = useMemo(
    () => new URL('./playlists/todos-paises-brasil-primeiro.m3u', window.location.href).href,
    []
  )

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

    fetch('./playlists/brasil-online.m3u')
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.text()
      })
      .then(text => {
        if (!active) return
        setBrazilChannels(parseM3U(text))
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

    fetch('./playlists/todos-paises-brasil-primeiro.m3u')
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.text()
      })
      .then(text => {
        if (!active) return
        setGlobalChannels(parseM3U(text))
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
    setSelectedGroup('Todos')
    setVisibleCount(PAGE_SIZE)
  }, [activeTab])

  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
  }, [searchQuery, selectedGroup, onlyHttps])

  const favoriteUrls = useMemo(() => new Set(favorites.map(ch => ch.url)), [favorites])

  const toggleFavorite = (channel: Channel) => {
    setFavorites(prev => {
      const exists = prev.some(item => item.url === channel.url)
      if (exists) {
        return prev.filter(item => item.url !== channel.url)
      }
      return [channel, ...prev]
    })
  }

  const baseChannels = useMemo(() => {
    if (activeTab === 'brazil') return brazilChannels
    if (activeTab === 'global') return globalChannels
    return favorites
  }, [activeTab, brazilChannels, globalChannels, favorites])

  const groups = useMemo(() => {
    const counts = new Map<string, number>()
    for (const ch of baseChannels) {
      if (onlyHttps && !ch.isHttps) continue
      counts.set(ch.group, (counts.get(ch.group) || 0) + 1)
    }
    const list = Array.from(counts.keys())
    if (activeTab === 'brazil') {
      list.sort((a, b) => a.localeCompare(b, 'pt-BR'))
    }
    return ['Todos', ...list]
  }, [baseChannels, onlyHttps, activeTab])

  const filteredChannels = useMemo(() => {
    return baseChannels.filter(ch => {
      if (onlyHttps && !ch.isHttps) return false
      if (selectedGroup !== 'Todos' && ch.group !== selectedGroup) return false
      return matchesSearchQuery(ch, searchQuery)
    })
  }, [baseChannels, onlyHttps, selectedGroup, searchQuery])

  const hiddenHttpMatches = useMemo(() => {
    if (!onlyHttps || !searchQuery.trim()) return 0
    return baseChannels.filter(ch => {
      if (ch.isHttps) return false
      if (selectedGroup !== 'Todos' && ch.group !== selectedGroup) return false
      return matchesSearchQuery(ch, searchQuery)
    }).length
  }, [baseChannels, onlyHttps, searchQuery, selectedGroup])

  const visibleChannels = useMemo(
    () => filteredChannels.slice(0, visibleCount),
    [filteredChannels, visibleCount]
  )

  const isLoading =
    (activeTab === 'brazil' && loadingBrazil) || (activeTab === 'global' && loadingGlobal)

  const activePlaylistUrl = activeTab === 'global' ? globalPlaylistUrl : brazilPlaylistUrl

  return (
    <div className="min-h-screen bg-gradient-to-br from-stone-50 via-orange-50/30 to-rose-50/20 text-stone-900">
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-stone-50/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-rose-600 to-orange-500 text-stone-50 shadow-md shadow-rose-500/25">
              <Tv className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-stone-900 sm:text-xl">
                Minha TV
              </h1>
              <p className="hidden text-xs text-stone-500 sm:block">
                Canais ao vivo direto no celular ou app IPTV
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setLinksModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-4 py-2 text-xs font-medium text-stone-50 shadow-md shadow-rose-500/25 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-rose-700 hover:shadow-lg hover:shadow-rose-500/35 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:ring-offset-2 focus:ring-offset-stone-50 sm:text-sm"
          >
            <Link2 className="h-4 w-4" />
            <span className="hidden sm:inline">Links .m3u (Apps IPTV)</span>
            <span className="sm:hidden">Links .m3u</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start lg:gap-6">
          {/* Coluna do Player (sticky no mobile abaixo do header e sticky no desktop) */}
          <section className="sticky top-[65px] z-20 lg:top-[84px] lg:col-span-7">
            <VideoPlayer
              channel={selectedChannel}
              isFavorite={selectedChannel ? favoriteUrls.has(selectedChannel.url) : false}
              onToggleFavorite={toggleFavorite}
              onOpenPlaylistLinks={() => setLinksModalOpen(true)}
              playlistUrl={activePlaylistUrl}
            />

            <div className="mt-3 hidden rounded-2xl border border-stone-200/70 bg-stone-50/80 p-4 text-xs text-stone-600 leading-relaxed shadow-sm shadow-stone-200/40 lg:block">
              <p>
                <span className="font-semibold text-stone-800">Dica para o celular:</span> abra este
                link no Chrome ou Safari e toque em{' '}
                <span className="font-medium text-rose-700">Adicionar à tela inicial</span> para
                usar como aplicativo. Canais marcados como{' '}
                <span className="font-medium text-amber-800">Proxy</span> agora tocam direto no
                navegador (Chrome, Edge e Android) via proxy seguro. No iPhone ou Smart TV, cole o
                link <span className="font-medium">.m3u</span> no VLC, Televizo ou TiviMate.
              </p>
            </div>
          </section>

          {/* Coluna de Navegação e Lista de Canais */}
          <section className="space-y-3.5 lg:col-span-5">
            {/* Abas */}
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-stone-200/80 bg-stone-100/80 p-1.5 shadow-sm shadow-stone-200/40">
              <button
                type="button"
                onClick={() => setActiveTab('brazil')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition-all duration-300 ease-in-out sm:text-sm ${
                  activeTab === 'brazil'
                    ? 'bg-rose-600 text-stone-50 shadow-md shadow-rose-500/25'
                    : 'text-stone-600 hover:bg-stone-50 hover:text-stone-900'
                }`}
              >
                <Tv className="h-4 w-4" />
                Brasil
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('global')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition-all duration-300 ease-in-out sm:text-sm ${
                  activeTab === 'global'
                    ? 'bg-rose-600 text-stone-50 shadow-md shadow-rose-500/25'
                    : 'text-stone-600 hover:bg-stone-50 hover:text-stone-900'
                }`}
              >
                <Globe className="h-4 w-4" />
                Países
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('favorites')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition-all duration-300 ease-in-out sm:text-sm ${
                  activeTab === 'favorites'
                    ? 'bg-rose-600 text-stone-50 shadow-md shadow-rose-500/25'
                    : 'text-stone-600 hover:bg-stone-50 hover:text-stone-900'
                }`}
              >
                <Heart className={`h-4 w-4 ${activeTab === 'favorites' ? 'fill-stone-50' : ''}`} />
                Favoritos
                {favorites.length > 0 && (
                  <span
                    className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      activeTab === 'favorites'
                        ? 'bg-stone-50/20 text-stone-50'
                        : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {favorites.length}
                  </span>
                )}
              </button>
            </div>

            {/* Busca + Toggle HTTPS */}
            <div className="space-y-2.5 rounded-2xl border border-stone-200/80 bg-stone-50/90 p-3 shadow-sm shadow-stone-200/40">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={event => setSearchQuery(event.target.value)}
                  placeholder="Buscar canal, série, filme ou país..."
                  className="w-full rounded-xl border border-stone-200 bg-stone-100/70 py-2.5 pr-9 pl-10 text-sm text-stone-900 placeholder:text-stone-400 transition-all duration-300 ease-in-out focus:border-rose-400 focus:bg-stone-50 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Limpar busca"
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-stone-400 transition-colors hover:bg-stone-200/70 hover:text-stone-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setOnlyHttps(prev => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all duration-300 ease-in-out ${
                    onlyHttps
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-stone-200 bg-stone-100 text-stone-600 hover:border-stone-300'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Só direto (HTTPS)
                </button>
                <span className="text-xs font-medium text-stone-500">
                  {filteredChannels.length} canal(is)
                </span>
              </div>
            </div>

            {/* Chips de categorias/países */}
            {groups.length > 1 && (
              <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                {groups.map(group => {
                  const selected = selectedGroup === group
                  return (
                    <button
                      key={group}
                      type="button"
                      onClick={() => setSelectedGroup(group)}
                      className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all duration-300 ease-in-out ${
                        selected
                          ? 'border-rose-600 bg-rose-600 text-stone-50 shadow-sm shadow-rose-500/25'
                          : 'border-stone-200 bg-stone-50/90 text-stone-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700'
                      }`}
                    >
                      {group}
                    </button>
                  )
                })}
              </div>
            )}

            {/* Aviso de canais HTTP ocultos pelo filtro HTTPS */}
            {!isLoading && hiddenHttpMatches > 0 && (
              <div className="flex flex-col gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5 text-amber-900 shadow-sm shadow-stone-200/40 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <p className="text-xs leading-relaxed">
                    Encontramos{' '}
                    <span className="font-bold">
                      {hiddenHttpMatches}{' '}
                      {hiddenHttpMatches === 1 ? 'canal HTTP oculto' : 'canais HTTP ocultos'}
                    </span>{' '}
                    para &quot;{searchQuery.trim()}&quot; pelo filtro HTTPS (funcionam em apps
                    IPTV).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOnlyHttps(false)}
                  className="shrink-0 rounded-full bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-stone-50 shadow-sm transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:bg-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  Mostrar todos (HTTPS + Proxy)
                </button>
              </div>
            )}

            {/* Estado de erro/carregamento/lista */}
            {loadError && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-center text-sm text-rose-800">
                {loadError}
              </div>
            )}

            {isLoading ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-200/80 bg-stone-50/80 py-14 text-stone-500">
                <Loader2 className="h-7 w-7 animate-spin text-rose-600" />
                <p className="mt-3 text-sm font-medium">
                  {activeTab === 'global'
                    ? 'Carregando lista com mais de 13 mil canais...'
                    : 'Carregando canais do Brasil...'}
                </p>
              </div>
            ) : filteredChannels.length === 0 ? (
              <div className="rounded-2xl border border-stone-200/80 bg-stone-50/80 px-5 py-12 text-center">
                <Tv className="mx-auto h-9 w-9 text-stone-300" />
                <p className="mt-3 text-sm font-semibold text-stone-700">
                  {activeTab === 'favorites'
                    ? 'Você ainda não favoritou nenhum canal'
                    : 'Nenhum canal encontrado'}
                </p>
                <p className="mt-1 text-xs text-stone-500">
                  {activeTab === 'favorites'
                    ? 'Toque no coração em qualquer canal para salvá-lo aqui.'
                    : onlyHttps
                      ? 'Tente desligar o filtro "Só navegador (HTTPS)" ou mudar a busca.'
                      : 'Tente buscar por outro termo ou trocar a categoria.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {visibleChannels.map(channel => (
                  <ChannelCard
                    key={channel.id}
                    channel={channel}
                    isActive={selectedChannel?.url === channel.url}
                    isFavorite={favoriteUrls.has(channel.url)}
                    onSelect={setSelectedChannel}
                    onToggleFavorite={toggleFavorite}
                  />
                ))}

                {visibleCount < filteredChannels.length && (
                  <button
                    type="button"
                    onClick={() => setVisibleCount(prev => prev + PAGE_SIZE)}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl border border-stone-200 bg-stone-50 py-3 text-sm font-semibold text-stone-700 shadow-sm shadow-stone-200/40 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <ChevronDown className="h-4 w-4" />
                    Carregar mais canais ({filteredChannels.length - visibleCount} restantes)
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </main>

      <PlaylistLinksModal
        isOpen={linksModalOpen}
        onClose={() => setLinksModalOpen(false)}
        brazilUrl={brazilPlaylistUrl}
        globalUrl={globalPlaylistUrl}
      />
    </div>
  )
}
