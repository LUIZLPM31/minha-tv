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

function extractAttr(line: string, attr: string): string {
  const regex = new RegExp(`${attr}="([^"]*)"`, 'i')
  const match = line.match(regex)
  return match ? match[1].trim() : ''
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
      const commaIndex = currentInfo.indexOf(',')
      const rawTitle = commaIndex >= 0 ? currentInfo.slice(commaIndex + 1) : 'Canal'
      const tvgId = extractAttr(currentInfo, 'tvg-id')
      const logo = extractAttr(currentInfo, 'tvg-logo')
      const group = extractAttr(currentInfo, 'group-title') || 'Geral'
      const httpReferrerAttr = extractAttr(currentInfo, 'http-referrer') || null
      const httpUserAgentAttr = extractAttr(currentInfo, 'http-user-agent') || null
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
