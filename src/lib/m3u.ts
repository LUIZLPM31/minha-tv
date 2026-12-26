export type Channel = {
  id: string
  name: string
  tvgId: string
  logo: string
  group: string
  url: string
  isHttps: boolean
  quality: string | null
  labels: string[]
  referrer: string | null
  userAgent: string | null
}

export type GroupedChannel = {
  key: string
  name: string
  logo: string
  group: string
  category: string
  sources: Channel[]
}

function extractAttr(line: string, attr: string): string {
  const regex = new RegExp(`${attr}="([^"]*)"`, 'i')
  const match = line.match(regex)
  return match ? match[1].trim() : ''
}

function findTitleCommaIndex(line: string): number {
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"' && line[i - 1] !== '\\') {
      inQuotes = !inQuotes
    } else if (ch === ',' && !inQuotes) {
      return i
    }
  }
  return line.lastIndexOf(',')
}

function parseTitleMeta(rawTitle: string): {
  name: string
  quality: string | null
  labels: string[]
} {
  let title = rawTitle.trim()
  const labels: string[] = []
  let quality: string | null = null

  const labelMatch = title.match(/\s*\[([^\]]+)\]\s*$/)
  if (labelMatch) {
    labelMatch[1]
      .split(';')
      .map(item => item.trim())
      .filter(Boolean)
      .forEach(item => labels.push(item))
    title = title.slice(0, labelMatch.index).trim()
  }

  const qualityMatch = title.match(/\s*\((\d{3,4}[pi])\)\s*$/i)
  if (qualityMatch) {
    quality = qualityMatch[1]
    title = title.slice(0, qualityMatch.index).trim()
  }

  return {
    name: title || rawTitle.trim() || 'Canal sem nome',
    quality,
    labels
  }
}

export function parseM3U(content: string): Channel[] {
  const lines = content.split(/\r?\n/)
  const channels: Channel[] = []

  let currentInfo: string | null = null
  let currentReferrer: string | null = null
  let currentUserAgent: string | null = null

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    if (line.startsWith('#EXTINF')) {
      currentInfo = line
      currentReferrer = null
      currentUserAgent = null
      continue
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice('#EXTVLCOPT:'.length)
      if (opt.toLowerCase().startsWith('http-referrer=')) {
        currentReferrer = opt.slice('http-referrer='.length).trim() || null
      } else if (opt.toLowerCase().startsWith('http-user-agent=')) {
        currentUserAgent = opt.slice('http-user-agent='.length).trim() || null
      }
      continue
    }

    if (line.startsWith('#')) {
      continue
    }

    if (currentInfo && /^https?:\/\//i.test(line)) {
      const commaIndex = findTitleCommaIndex(currentInfo)
      const attrsPart = commaIndex >= 0 ? currentInfo.slice(0, commaIndex) : currentInfo
      const rawTitle = commaIndex >= 0 ? currentInfo.slice(commaIndex + 1) : 'Canal'
      const tvgId = extractAttr(attrsPart, 'tvg-id')
      const logo = extractAttr(attrsPart, 'tvg-logo')
      const group = extractAttr(attrsPart, 'group-title') || 'Geral'
      const httpReferrerAttr = extractAttr(attrsPart, 'http-referrer') || null
      const httpUserAgentAttr = extractAttr(attrsPart, 'http-user-agent') || null
      const { name, quality, labels } = parseTitleMeta(rawTitle)

      channels.push({
        id: `${group}::${line}`,
        name,
        tvgId,
        logo,
        group,
        url: line,
        isHttps: line.toLowerCase().startsWith('https://'),
        quality,
        labels,
        referrer: currentReferrer || httpReferrerAttr,
        userAgent: currentUserAgent || httpUserAgentAttr
      })

      currentInfo = null
      currentReferrer = null
      currentUserAgent = null
    }
  }

  return channels
}

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function compactText(text: string): string {
  return normalizeText(text).replace(/[^a-z0-9]/g, '')
}

export function mapBrazilCategory(group: string): string {
  switch (group) {
    case 'Brasil - Movies':
      return 'Filmes'
    case 'Brasil - Series':
    case 'Brasil - Comedy':
    case 'Brasil - Classic':
      return 'Séries'
    case 'Brasil - Sports':
    case 'Brasil - Outdoor':
    case 'Brasil - Auto':
      return 'Esportes'
    case 'Brasil - News':
    case 'Brasil - Legislative':
      return 'Notícias'
    case 'Brasil - Animation':
    case 'Brasil - Kids':
    case 'Brasil - Family':
      return 'Infantil & Animes'
    case 'Brasil - Entertainment':
    case 'Brasil - Lifestyle':
    case 'Brasil - Cooking':
    case 'Brasil - Travel':
    case 'Brasil - Shop':
      return 'Entretenimento'
    case 'Brasil - Pluto TV':
      return 'Pluto TV'
    case 'Brasil - Documentary':
    case 'Brasil - Education':
    case 'Brasil - Culture':
      return 'Documentários'
    case 'Brasil - Music':
      return 'Música'
    case 'Brasil - Religious':
      return 'Religioso'
    case 'Brasil - General':
    case 'Brasil - Geral':
    case 'Brasil - Public':
    default:
      return 'Geral'
  }
}

function getResolutionValue(quality: string | null): number {
  if (!quality) return 0
  const match = quality.match(/(\d{3,4})/)
  return match ? Number(match[1]) : 0
}

export function groupChannels(channels: Channel[], isBrazilTab: boolean): GroupedChannel[] {
  const map = new Map<string, { name: string; group: string; sources: Channel[]; seenUrls: Set<string> }>()

  for (const ch of channels) {
    const baseKey = compactText(ch.name) || normalizeText(ch.name).trim() || ch.url
    const key = isBrazilTab ? `br::${baseKey}` : `${compactText(ch.group)}::${baseKey}`

    let bucket = map.get(key)
    if (!bucket) {
      bucket = {
        name: ch.name,
        group: ch.group,
        sources: [],
        seenUrls: new Set<string>()
      }
      map.set(key, bucket)
    }

    if (!bucket.seenUrls.has(ch.url)) {
      bucket.seenUrls.add(ch.url)
      bucket.sources.push(ch)
    }
  }

  const result: GroupedChannel[] = []
  for (const [key, bucket] of map.entries()) {
    const sortedSources = [...bucket.sources].sort((a, b) => {
      if (a.isHttps !== b.isHttps) return a.isHttps ? -1 : 1
      return getResolutionValue(b.quality) - getResolutionValue(a.quality)
    })

    const primary = sortedSources[0]
    const logo = sortedSources.find(item => Boolean(item.logo))?.logo || ''
    const category = isBrazilTab ? mapBrazilCategory(primary.group) : primary.group

    result.push({
      key,
      name: bucket.name,
      logo,
      group: primary.group,
      category,
      sources: sortedSources
    })
  }

  return result
}

export const PROXY_URL = 'https://minha-tv-proxy.pedidoagil.workers.dev/stream'

export function isLikelyHlsUrl(url: string): boolean {
  return /\.m3u8(\?|$)/i.test(url) || url.includes('plu-')
}

export function buildProxyUrl(channel: Channel): string {
  const params = new URLSearchParams({ url: channel.url })
  if (channel.referrer) {
    params.set('ref', channel.referrer)
  }
  if (channel.userAgent) {
    params.set('ua', channel.userAgent)
  }
  return `${PROXY_URL}?${params.toString()}`
}

export function getInitials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return 'TV'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.focus()
      textarea.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(textarea)
      return ok
    } catch {
      return false
    }
  }
}
