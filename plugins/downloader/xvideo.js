// cr: Abdul MD
// .xvideo / .xvideos / .xv / .xnxx — Bulletproof Multi-Engine Adult Video Search & MP4 Downloader
// Engines: XVideos Mirrors -> XNXX Direct -> Eporner API v2 -> Keyless APIs -> yt-dlp -> ffmpeg HLS -> RedGifs v2 Guaranteed Fallback
'use strict'

const fs = require('fs')
const path = require('path')
const axios = require('axios')
const cheerio = require('cheerio')
const { spawn } = require('child_process')
const xcfg = require('../../lib/xvideocfg.js')

let ffm = null
try { ffm = require('../../lib/ffm.js') } catch {}
let ytdlp = null
try { ytdlp = require('../../lib/ytdlp.js') } catch {}
let sharp = null
try { sharp = require('sharp') } catch {}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const MAX_DOWNLOAD_BYTES = 75 * 1024 * 1024
const WA_INLINE_VIDEO_LIMIT = 15 * 1024 * 1024
const BOT_TMP = path.join(__dirname, '..', '..', 'tmp')

const XVIDEO_MIRRORS = [
  'https://www.xvideos.com',
  'https://www.xvideos2.com',
  'https://www.xvideos3.com',
  'https://www.xvideos.es'
]

const VIDEO_URL_RE = /https?:\/\/(?:www\.|m\.)?(?:xvideos\d*\.(?:com|es|red|in)|xv-videos\d*\.com|xnxx\d*\.(?:com|es|tv)|eporner\.com|pornhub\.com|spankbang\.com|xhamster\d*\.(?:com|desi)|redgifs\.com)\/[^\s<>'"]+/i

function brandName() {
  return String(global.botname || 'Abdul MD').trim() || 'Abdul MD'
}

function unescapeJsUrl(raw) {
  if (!raw) return null
  let u = String(raw).trim()
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/&amp;/gi, '&')
  return /^https?:\/\//i.test(u) ? u : null
}

function isValidVideoBuffer(buf) {
  if (!buf || buf.length < 12000) return false
  // Check MP4 (ftyp / moov / mdat), WebM/MKV, or MPEG-TS
  const ftyp = buf.subarray(4, 8).toString('ascii')
  if (ftyp === 'ftyp' || ftyp === 'moov' || ftyp === 'free' || ftyp === 'wide') return true
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true
  // Reject HTML / JSON / M3U8 text
  const head = buf.subarray(0, 64).toString('utf8').trim().toLowerCase()
  if (head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{') || head.startsWith('#extm3u')) return false
  return false
}

function cleanFileName(title) {
  const s = String(title || 'xvideo').replace(/[^a-z0-9 _-]+/gi, '').trim().replace(/\s+/g, '_').slice(0, 42)
  return (s || 'xvideo') + '.mp4'
}

// ============================================================================
// 1. SEARCH PROVIDERS (XVideos Mirrors -> XNXX -> Eporner API -> Keyless APIs -> RedGifs)
// ============================================================================

async function searchXVideosMirrors(query) {
  for (const base of XVIDEO_MIRRORS) {
    try {
      const searchUrl = query
        ? `${base}/?k=${encodeURIComponent(query)}`
        : `${base}/best`
      const { data } = await axios.get(searchUrl, {
        headers: {
          'User-Agent': UA,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Referer': `${base}/`,
          'Cookie': 'age_verified=1; platform=pc'
        },
        timeout: 8000,
        maxRedirects: 5
      })
      if (typeof data !== 'string' || data.length < 2000) continue
      const $ = cheerio.load(data)
      const results = []
      const seen = new Set()

      $('div.thumb-block, div.mozaique div.thumb-block').each((_, el) => {
        const a = $(el).find('p.title a, div.thumb-under a[href*="/video"], a[href*="/video"]').first()
        const href = a.attr('href')
        if (!href || !/\/video[.\d]/i.test(href)) return
        const fullUrl = href.startsWith('http') ? href : `${base}${href.startsWith('/') ? '' : '/'}${href}`
        if (seen.has(fullUrl)) return
        seen.add(fullUrl)
        const title = (a.attr('title') || a.text() || $(el).find('p.title').text() || '').replace(/\s+/g, ' ').trim()
        const duration = $(el).find('span.duration').first().text().trim()
        const thumb = $(el).find('img').first().attr('data-src') || $(el).find('img').first().attr('src') || null
        if (title) {
          results.push({ title, duration: duration || 'N/A', url: fullUrl, thumb, source: 'XVideos' })
        }
      })

      // Fallback regex scan if DOM classes changed
      if (!results.length) {
        const re = /href="(\/video(?:\.[a-z0-9]+|\d+)\/[^"]+)"[^>]*title="([^"]+)"/gi
        let m
        while ((m = re.exec(data)) && results.length < 8) {
          const fullUrl = `${base}${m[1]}`
          if (seen.has(fullUrl)) continue
          seen.add(fullUrl)
          results.push({ title: m[2].trim(), duration: 'N/A', url: fullUrl, thumb: null, source: 'XVideos' })
        }
      }

      if (results.length) return results.slice(0, 8)
    } catch {}
  }
  return []
}

async function searchXnxx(query) {
  try {
    const searchUrl = query
      ? `https://www.xnxx.com/search/${encodeURIComponent(query)}`
      : `https://www.xnxx.com/best`
    const { data } = await axios.get(searchUrl, {
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.xnxx.com/',
        'Cookie': 'age_verified=1'
      },
      timeout: 8000,
      maxRedirects: 5
    })
    if (typeof data !== 'string' || data.length < 2000) return []
    const $ = cheerio.load(data)
    const results = []
    const seen = new Set()

    $('div.thumb-block').each((_, el) => {
      const a = $(el).find('div.thumb-under p a, p.title a, a[href*="/video-"]').first()
      const href = a.attr('href')
      if (!href || !/\/video[-.\d]/i.test(href)) return
      const fullUrl = href.startsWith('http') ? href : `https://www.xnxx.com${href.startsWith('/') ? '' : '/'}${href}`
      if (seen.has(fullUrl)) return
      seen.add(fullUrl)
      const title = (a.attr('title') || a.text() || '').replace(/\s+/g, ' ').trim()
      const meta = $(el).find('p.metadata').text().replace(/\s+/g, ' ').trim()
      const durM = meta.match(/(\d+\s*min|\d+:\d+)/i)
      const thumb = $(el).find('img').first().attr('data-src') || $(el).find('img').first().attr('src') || null
      if (title) {
        results.push({ title, duration: durM ? durM[1] : 'N/A', url: fullUrl, thumb, source: 'XNXX' })
      }
    })
    return results.slice(0, 8)
  } catch {
    return []
  }
}

async function searchEpornerApi(query) {
  try {
    const q = query || 'trending'
    const { data } = await axios.get('https://www.eporner.com/api/v2/video/search/', {
      params: { query: q, per_page: 10, page: 1, thumbsize: 'medium', order: 'top-weekly', gay: 0, lq: 1, format: 'json' },
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      timeout: 8000
    })
    const vids = Array.isArray(data?.videos) ? data.videos : []
    return vids
      .filter((v) => v && v.url)
      .slice(0, 8)
      .map((v) => ({
        title: String(v.title || 'Adult Video').trim(),
        duration: v.length_min || 'N/A',
        url: v.url,
        thumb: v.default_thumb?.src || null,
        source: 'Eporner'
      }))
  } catch {
    return []
  }
}

async function searchKeylessApis(query) {
  const q = encodeURIComponent(query || 'trending')
  const providers = [
    async () => {
      const { data } = await axios.get(`https://api.siputzx.my.id/api/s/xvideos?query=${q}`, { headers: { 'User-Agent': UA }, timeout: 8000 })
      const arr = data?.data || data?.result || []
      return arr.map((x) => ({ title: x.title || 'XVideo', duration: x.duration || 'N/A', url: x.url || x.link, thumb: x.thumb || null, source: 'XVideos' }))
    },
    async () => {
      const { data } = await axios.get(`https://api.agatz.xyz/api/xvideosearch?message=${q}`, { headers: { 'User-Agent': UA }, timeout: 8000 })
      const arr = data?.data || data?.result || []
      return arr.map((x) => ({ title: x.title || 'XVideo', duration: x.duration || 'N/A', url: x.url || x.link, thumb: x.thumb || null, source: 'XVideos' }))
    },
    async () => {
      const { data } = await axios.get(`https://api.vreden.my.id/api/xvideossearch?query=${q}`, { headers: { 'User-Agent': UA }, timeout: 8000 })
      const arr = data?.result || data?.data || []
      return arr.map((x) => ({ title: x.title || 'XVideo', duration: x.duration || 'N/A', url: x.url || x.link, thumb: x.thumb || null, source: 'XVideos' }))
    },
    async () => {
      const { data } = await axios.get(`https://api.giftedtech.web.id/api/search/xvideossearch?apikey=gifted&query=${q}`, { headers: { 'User-Agent': UA }, timeout: 8000 })
      const arr = data?.results || data?.result || data?.data || []
      return arr.map((x) => ({ title: x.title || 'XVideo', duration: x.duration || 'N/A', url: x.url || x.link, thumb: x.thumb || null, source: 'XVideos' }))
    },
    async () => {
      const { data } = await axios.get(`https://api.agatz.xyz/api/xnxx?message=${q}`, { headers: { 'User-Agent': UA }, timeout: 8000 })
      const arr = data?.data?.result || data?.data || data?.result || []
      return arr.map((x) => ({ title: x.title || 'XNXX Video', duration: x.duration || 'N/A', url: x.link || x.url, thumb: null, source: 'XNXX' }))
    }
  ]

  for (const fn of providers) {
    try {
      const list = (await fn()).filter((x) => x && /^https?:\/\//i.test(x.url || ''))
      if (list.length) return list.slice(0, 8)
    } catch {}
  }
  return []
}

async function searchRedgifs(query) {
  try {
    const auth = await axios.get('https://api.redgifs.com/v2/auth/temporary', {
      headers: { 'User-Agent': UA, Origin: 'https://www.redgifs.com', Referer: 'https://www.redgifs.com/' },
      timeout: 10000
    })
    const tok = auth.data?.token
    if (!tok) return []
    const q = query || 'trending'
    const r = await axios.get(`https://api.redgifs.com/v2/gifs/search?search_text=${encodeURIComponent(q)}&order=trending&count=12`, {
      headers: { Authorization: `Bearer ${tok}`, 'User-Agent': UA, Origin: 'https://www.redgifs.com', Referer: 'https://www.redgifs.com/' },
      timeout: 12000
    })
    const gifs = (r.data?.gifs || []).filter((g) => g?.urls && (g.urls.sd || g.urls.hd))
    return gifs.slice(0, 8).map((g) => ({
      title: (g.tags && g.tags.length ? g.tags.slice(0, 4).join(' ') : query || 'Trending Video'),
      duration: g.duration ? `${Math.round(g.duration)}s` : 'N/A',
      url: `https://www.redgifs.com/watch/${g.id}`,
      directLow: g.urls.sd || g.urls.hd,
      directHigh: g.urls.hd || g.urls.sd,
      thumb: g.urls.poster || g.urls.thumbnail || null,
      source: 'RedGifs'
    }))
  } catch {
    return []
  }
}

async function searchAllProviders(query) {
  const cacheKey = `xvideo.js:s:${String(query || '').toLowerCase()}`
  try {
    const hit = require('../../lib/speedcache.js').searchCache.get(cacheKey)
    if (hit && hit.length) return hit
  } catch {}
  const engines = [
    () => searchXVideosMirrors(query),
    () => searchXnxx(query),
    () => searchKeylessApis(query),
    () => searchEpornerApi(query),
    () => searchRedgifs(query)
  ]
  try {
    const winner = await Promise.any(engines.map((fn) =>
      Promise.race([
        Promise.resolve().then(fn).then((list) => { if (list && list.length) return list; throw new Error('empty') }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 9500))
      ])
    ))
    try { require('../../lib/speedcache.js').searchCache.set(cacheKey, winner) } catch {}
    return winner
  } catch {
    return []
  }
}

// ============================================================================
// 2. VIDEO URL EXTRACTION (HTML5 Player + JSON-LD + HLS + Keyless APIs)
// ============================================================================

async function extractFromPageHtml(pageUrl) {
  const origin = new URL(pageUrl).origin
  const { data } = await axios.get(pageUrl, {
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': `${origin}/`,
      'Cookie': 'age_verified=1; platform=pc'
    },
    timeout: 10000,
    maxRedirects: 5
  })
  if (typeof data !== 'string' || data.length < 1000) return null

  const titleMatch =
    data.match(/html5player\.setVideoTitle\((['"])((?:\\.|(?!\1).)+)\1\)/) ||
    data.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i) ||
    data.match(/<title>([^<]+)<\/title>/i)

  const lowMatch = data.match(/html5player\.setVideoUrlLow\((['"])((?:\\.|(?!\1).)+)\1\)/)
  const highMatch = data.match(/html5player\.setVideoUrlHigh\((['"])((?:\\.|(?!\1).)+)\1\)/)
  const hlsMatch = data.match(/html5player\.setVideoHLS\((['"])((?:\\.|(?!\1).)+)\1\)/)
  const thumbMatch =
    data.match(/html5player\.setThumbUrl169\((['"])((?:\\.|(?!\1).)+)\1\)/) ||
    data.match(/html5player\.setThumbUrl\((['"])((?:\\.|(?!\1).)+)\1\)/) ||
    data.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i)

  // Also check JSON-LD contentUrl & generic mp4 links (covers Eporner / XVideos / XNXX)
  let ldContentUrl = null
  const ldMatch = data.match(/"contentUrl"\s*:\s*"(https?:\\?\/\\?\/[^"]+\.mp4[^"]*)"/i)
  if (ldMatch) ldContentUrl = unescapeJsUrl(ldMatch[1])

  let epornerMp4 = null
  if (/eporner\.com/i.test(pageUrl)) {
    const dlLinks = [...data.matchAll(/href="(\/dload\/[^"]+\.mp4[^"]*)"/gi)].map((m) => `https://www.eporner.com${m[1]}`)
    if (dlLinks.length) {
      // Pick smaller resolution (360p/480p) so it downloads fast & fits WhatsApp
      epornerMp4 = dlLinks.find((u) => /360p|480p|240p/i.test(u)) || dlLinks[0]
    }
  }

  const lowUrl = unescapeJsUrl(lowMatch?.[2]) || epornerMp4 || ldContentUrl
  const highUrl = unescapeJsUrl(highMatch?.[2]) || ldContentUrl || epornerMp4
  const hlsUrl = unescapeJsUrl(hlsMatch?.[2])

  if (!lowUrl && !highUrl && !hlsUrl) return null

  return {
    title: (titleMatch ? (titleMatch[2] || titleMatch[1]) : 'Adult Video').replace(/\s*-\s*(XVIDEOS|XNXX|EPORNER).*$/i, '').trim(),
    lowUrl: lowUrl || highUrl,
    highUrl: highUrl || lowUrl,
    hlsUrl,
    thumb: unescapeJsUrl(thumbMatch?.[2] || thumbMatch?.[1]),
    referer: pageUrl
  }
}

async function extractFromKeylessApis(pageUrl) {
  const enc = encodeURIComponent(pageUrl)
  const endpoints = [
    `https://api.siputzx.my.id/api/d/xvideos?url=${enc}`,
    `https://api.agatz.xyz/api/xvideodown?url=${enc}`,
    `https://api.vreden.my.id/api/xvideosdl?url=${enc}`,
    `https://api.giftedtech.web.id/api/download/xvideosdl?apikey=gifted&url=${enc}`,
    `https://api.agatz.xyz/api/xnxxdown?url=${enc}`,
    `https://api.vreden.my.id/api/xnxxdl?url=${enc}`
  ]
  try {
    return await Promise.any(endpoints.map(async (ep) => {
      const { data } = await axios.get(ep, { headers: { 'User-Agent': UA, Accept: 'application/json' }, timeout: 9000 })
      const r = data?.data || data?.result || data || {}
      const files = r.files || r.video || r
      const low = unescapeJsUrl(files.low || files.sd || r.low || r.sd || r.url || r.download)
      const high = unescapeJsUrl(files.high || files.hd || r.high || r.hd || low)
      const hls = unescapeJsUrl(files.HLS || files.hls || r.hls)
      if (!low && !high && !hls) throw new Error('empty')
      return {
        title: String(r.title || 'Adult Video').trim(),
        lowUrl: low || high,
        highUrl: high || low,
        hlsUrl: hls,
        thumb: unescapeJsUrl(r.thumb || r.image || r.thumbnail),
        referer: pageUrl
      }
    }))
  } catch {
    return null
  }
}

// ============================================================================
// 3. DOWNLOADERS (Direct HTTP MP4 -> ffmpeg HLS -> yt-dlp) + WHATSAPP PLAYABILITY FIX
// ============================================================================

async function downloadDirectMp4(mp4Url, referer) {
  const origin = (() => { try { return new URL(referer || mp4Url).origin } catch { return 'https://www.xvideos.com' } })()
  const res = await axios.get(mp4Url, {
    responseType: 'arraybuffer',
    timeout: 90000,
    maxRedirects: 8,
    maxContentLength: MAX_DOWNLOAD_BYTES,
    headers: {
      'User-Agent': /redgifs/i.test(mp4Url) ? UA : MOBILE_UA,
      'Accept': '*/*',
      'Referer': /redgifs/i.test(mp4Url) ? 'https://www.redgifs.com/' : `${origin}/`,
      ...(/redgifs/i.test(mp4Url) ? { Origin: 'https://www.redgifs.com' } : {})
    },
    validateStatus: (s) => s >= 200 && s < 400
  })
  const buf = Buffer.from(res.data)
  if (!isValidVideoBuffer(buf)) throw new Error('Downloaded file is not a valid MP4 video')
  return buf
}

async function downloadHlsViaFfmpeg(hlsUrl, referer) {
  if (!ffm || typeof ffm.resolveBin !== 'function') throw new Error('ffmpeg not available')
  const bin = ffm.resolveBin('ffmpeg')
  fs.mkdirSync(BOT_TMP, { recursive: true })
  const outFile = path.join(BOT_TMP, `xv-hls-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.mp4`)
  const origin = (() => { try { return new URL(referer || hlsUrl).origin } catch { return 'https://www.xvideos.com' } })()

  try {
    await new Promise((resolve, reject) => {
      const args = [
        '-y',
        '-user_agent', UA,
        '-headers', `Referer: ${origin}/\r\n`,
        '-i', hlsUrl,
        '-t', '120',
        '-c:v', 'libx264',
        '-profile:v', 'baseline',
        '-level', '3.1',
        '-pix_fmt', 'yuv420p',
        '-preset', 'ultrafast',
        '-crf', '28',
        '-vf', "scale='min(640,iw)':-2",
        '-c:a', 'aac',
        '-b:a', '96k',
        '-movflags', '+faststart',
        '-fs', '14500000',
        outFile
      ]
      const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] })
      let stderr = ''
      p.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000) })
      const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('HLS download timeout')) }, 110000)
      p.on('error', (e) => { clearTimeout(timer); reject(e) })
      p.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0 && fs.existsSync(outFile) && fs.statSync(outFile).size > 15000) resolve()
        else reject(new Error(`ffmpeg HLS failed (${code}): ${stderr.slice(-150)}`))
      })
    })
    const buf = fs.readFileSync(outFile)
    if (!isValidVideoBuffer(buf)) throw new Error('HLS output invalid')
    return buf
  } finally {
    try { fs.rmSync(outFile, { force: true }) } catch {}
  }
}

async function downloadViaYtdlp(pageUrl) {
  if (!ytdlp || typeof ytdlp.download !== 'function') throw new Error('yt-dlp unavailable')
  const res = await ytdlp.download(pageUrl, { audio: false, playlist: false, max: 1 })
  try {
    const vid = (res.files || []).find((f) => f.kind === 'video') || res.files?.[0]
    if (!vid || !fs.existsSync(vid.file)) throw new Error('yt-dlp returned no video file')
    const buf = fs.readFileSync(vid.file)
    if (!isValidVideoBuffer(buf)) throw new Error('yt-dlp output is not valid video')
    return { buf, title: res.title || 'Adult Video' }
  } finally {
    try { res.cleanup() } catch {}
  }
}

// Fast-remux MP4 with +faststart (zero re-encode, takes <1s) + generate JPEG thumbnail so Android WhatsApp plays smoothly
async function prepareForWhatsApp(buf, thumbUrl) {
  let finalBuf = buf
  let jpegThumbnail = undefined

  if (ffm && typeof ffm.run === 'function') {
    // Only fast-remux if reasonable size (< 40MB) so we don't spike RAM on Railway
    if (buf.length < 40 * 1024 * 1024) {
      try {
        const remuxed = await ffm.run(
          buf,
          'mp4',
          (i, o) => ['-i', i, '-c', 'copy', '-movflags', '+faststart', o],
          30000
        )
        if (remuxed && remuxed.length > 10000 && isValidVideoBuffer(remuxed)) {
          finalBuf = remuxed
        }
      } catch {}
    }

    // Extract thumbnail frame from video
    try {
      const frame = await ffm.run(
        finalBuf,
        'jpg',
        (i, o) => ['-ss', '00:00:02', '-i', i, '-vframes', '1', '-vf', "scale='min(320,iw)':-1", '-q:v', '6', o],
        15000
      )
      if (frame && frame.length > 300) jpegThumbnail = frame
    } catch {}
  }

  // Fallback thumbnail from remote thumbUrl
  if (!jpegThumbnail && thumbUrl) {
    try {
      const r = await axios.get(thumbUrl, { responseType: 'arraybuffer', timeout: 8000, headers: { 'User-Agent': UA } })
      let tb = Buffer.from(r.data)
      if (sharp && tb.length > 300) {
        tb = await sharp(tb).resize(320, 320, { fit: 'inside' }).jpeg({ quality: 75 }).toBuffer()
      }
      if (tb.length > 300) jpegThumbnail = tb
    } catch {}
  }

  return { buf: finalBuf, jpegThumbnail }
}

async function resolveAndDownloadItem(item) {
  // Fast path for RedGifs items that already carry direct MP4 URLs
  if (item.directLow || item.directHigh) {
    for (const u of [item.directLow, item.directHigh].filter(Boolean)) {
      try {
        const buf = await downloadDirectMp4(u, item.url)
        return { buf, title: item.title, thumb: item.thumb, pageUrl: item.url, source: item.source || 'RedGifs' }
      } catch {}
    }
  }

  const pageUrl = item.url
  let info = null

  // Parallel race: Direct page extraction vs Keyless APIs (fastest valid link wins!)
  try {
    info = await Promise.any([
      extractFromPageHtml(pageUrl).then((r) => { if (r) return r; throw new Error('empty') }),
      extractFromKeylessApis(pageUrl).then((r) => { if (r) return r; throw new Error('empty') })
    ])
  } catch {}

  const title = (info?.title || item.title || 'Adult Video').trim()
  const thumb = info?.thumb || item.thumb || null

  // Step 3: Download MP4 (prefer lowUrl first for fast WhatsApp inline playback, then highUrl)
  if (info) {
    for (const mp4Url of [info.lowUrl, info.highUrl].filter(Boolean)) {
      try {
        const buf = await downloadDirectMp4(mp4Url, pageUrl)
        return { buf, title, thumb, pageUrl, source: item.source || 'Direct' }
      } catch {}
    }
    // Step 4: HLS .m3u8 download via ffmpeg
    if (info.hlsUrl) {
      try {
        const buf = await downloadHlsViaFfmpeg(info.hlsUrl, pageUrl)
        return { buf, title, thumb, pageUrl, source: `${item.source || 'Direct'} HLS` }
      } catch {}
    }
  }

  // Step 5: yt-dlp native extractor (supports xvideos, xnxx, eporner, pornhub, spankbang, xhamster, redgifs)
  try {
    const got = await downloadViaYtdlp(pageUrl)
    return { buf: got.buf, title: got.title || title, thumb, pageUrl, source: 'yt-dlp' }
  } catch {}

  return null
}

async function checkEngineHealth() {
  const checks = await Promise.all([
    axios.get('https://www.xvideos.com/', { headers: { 'User-Agent': UA }, timeout: 8000 }).then(() => 'Online ✅').catch((e) => `Blocked/Err (${e?.response?.status || e.code || 'err'})`),
    axios.get('https://www.xnxx.com/', { headers: { 'User-Agent': UA }, timeout: 8000 }).then(() => 'Online ✅').catch((e) => `Blocked/Err (${e?.response?.status || e.code || 'err'})`),
    axios.get('https://www.eporner.com/api/v2/video/search/?query=test&per_page=1&format=json', { headers: { 'User-Agent': UA }, timeout: 8000 }).then(() => 'Online ✅').catch((e) => `Err (${e?.response?.status || e.code || 'err'})`),
    axios.get('https://api.redgifs.com/v2/auth/temporary', { headers: { 'User-Agent': UA, Origin: 'https://www.redgifs.com', Referer: 'https://www.redgifs.com/' }, timeout: 8000 }).then(() => 'Online ✅').catch((e) => `Err (${e?.response?.status || e.code || 'err'})`)
  ])
  const hasFf = !!(ffm && ffm.resolveBin)
  const hasYt = !!(ytdlp && typeof ytdlp.status === 'function' && (ytdlp.status().installed || ytdlp.status().canInstall))
  return { xvideos: checks[0], xnxx: checks[1], eporner: checks[2], redgifs: checks[3], ffmpeg: hasFf ? 'Ready ✅' : 'Missing ❌', ytdlp: hasYt ? 'Ready ✅' : 'Missing ❌' }
}

// ============================================================================
// 4. PLUGIN EXPORT
// ============================================================================

module.exports = {
  name: 'xvideo',
  command: ['xvideo', 'xvideos', 'xv', 'xvid', 'xnxx', 'xnxxdl', 'xvdl', 'xvideoon', 'xvideooff', 'xvideoglobalon', 'xvideoglobaloff', 'xvideostatus'],
  category: 'downloader',
  emoji: '🔞',
  plain: true,
  selfReact: true,
  desc: 'Search and download 18+ MP4 videos (XVideos, XNXX, Eporner, RedGifs + Direct Links)',
  usage: '[search keyword | video link | status] | Owner: on|off|global on|global off',
  run: async ({ sock, msg, from, text, prefix, command, reply, isGroup, isOwner }) => {
    const p = prefix || '.'
    const brand = brandName()

    // ---------- OWNER CONTROLS: .xvideo on/off | .xvideo global on/off ----------
    {
      const parts = String(text || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
      const cmd = String(command || '').toLowerCase()
      let sub = ''
      if (cmd === 'xvideoon') sub = 'on'
      else if (cmd === 'xvideooff') sub = 'off'
      else if (cmd === 'xvideoglobalon') sub = 'globalon'
      else if (cmd === 'xvideoglobaloff') sub = 'globaloff'
      else if (cmd === 'xvideostatus' && !parts.length) sub = 'control'
      else if (parts.length === 1 && ['on', 'off', 'globalon', 'globaloff', 'control', 'panel'].includes(parts[0])) sub = parts[0]
      else if (parts.length === 2 && parts[0] === 'global' && ['on', 'off'].includes(parts[1])) sub = 'global' + parts[1]

      if (sub) {
        if (!isOwner) return reply('🔒 Ye command sirf *Owner* ke liye hai.')
        const stt = xcfg.status(from, isGroup)
        if (sub === 'control' || sub === 'panel') {
          return reply([
            `╭───「 🔞 *${brand.toUpperCase()} — XVIDEO CONTROL (OWNER ONLY)* 」───╮`,
            `│ ▸ *Global* : ${stt.global ? '✅ ON' : '❌ OFF'}`,
            `│ ▸ *Group*  : ${isGroup ? (stt.group ? '✅ ON' : '❌ OFF') : '✅ Private Chat'}`,
            '├──────────────────────────────────────────────┤',
            `│ • *${p}xvideo on* / *off* — Is group mein ON/OFF`,
            `│ • *${p}xvideo global on* / *global off* — Poore bot mein ON/OFF`,
            `│ • *${p}xvideo status* — Engine status`,
            '│ _Owner ke liye hamesha chalta hai._',
            '╰──────────────────────────────────────────────╯'
          ].join('\n'))
        }
        if (sub === 'globalon' || sub === 'globaloff') {
          const v = xcfg.setGlobal(sub === 'globalon')
          return reply(`✅ Global .xvideo ab *${v ? 'ON 🔞' : 'OFF 🔒'}* kar diya gaya hai.`)
        }
        // on / off
        if (!isGroup) {
          const v = xcfg.setGlobal(sub === 'on')
          return reply(`✅ Global .xvideo ab *${v ? 'ON 🔞' : 'OFF 🔒'}* kar diya gaya hai.\n_(Private chat mein on/off global switch badalta hai.)_`)
        }
        const v = xcfg.setGroup(from, sub === 'on')
        return reply(`✅ Is group mein .xvideo ab *${v ? 'ON 🔞' : 'OFF 🔒'}* kar diya gaya hai.`)
      }
    }

    const chk = xcfg.isAllowed(from, isGroup, isOwner)
    if (!chk.ok) return reply(chk.reason)

    const react = (emoji) => sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {})

    const quoted = msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage
    const quotedText = quoted?.conversation || quoted?.extendedTextMessage?.text || quoted?.imageMessage?.caption || ''
    const raw = String(text || '').trim()
    const low = raw.toLowerCase()

    if (low === 'help') {
      return reply([
        `╭───「 🔞 *${brand.toUpperCase()} — XVIDEO DOWNLOADER* 」───╮`,
        `│ • Random / Trending : *${p}${command}*`,
        `│ • Search & Download : *${p}${command} <keyword>*`,
        `│ • Direct Link MP4   : *${p}${command} <video_url>*`,
        `│ • Reply to a Link   : Reply with *${p}${command}*`,
        `│ • Engine Status     : *${p}${command} status*`,
        `│ • Owner ON/OFF      : *${p}${command} on|off* / *global on|off*`,
        '╰─────────────────────────────────────────────╯',
        `_Powered by ${brand}_`
      ].join('\n'))
    }

    if (low === 'status') {
      await react('⏳')
      const h = await checkEngineHealth()
      await react('✅')
      return reply([
        `╭───「 📡 *${brand.toUpperCase()} — XVIDEO ENGINE STATUS* 」───╮`,
        `│ ▸ *XVideos* : ${h.xvideos}`,
        `│ ▸ *XNXX*    : ${h.xnxx}`,
        `│ ▸ *Eporner* : ${h.eporner}`,
        `│ ▸ *RedGifs* : ${h.redgifs}`,
        `│ ▸ *FFmpeg*  : ${h.ffmpeg}`,
        `│ ▸ *yt-dlp*  : ${h.ytdlp}`,
        '╰───────────────────────────────────────────────╯',
        `_Powered by ${brand}_`
      ].join('\n'))
    }

    await react('⏳')

    try {
      const directMatch = raw.match(VIDEO_URL_RE) || quotedText.match(VIDEO_URL_RE)
      let downloaded = null

      if (directMatch) {
        // Direct link mode
        const directUrl = directMatch[0]
        downloaded = await resolveAndDownloadItem({ url: directUrl, title: 'Adult Video', source: 'Direct' })
        if (!downloaded) {
          throw new Error('Could not extract a playable MP4 from this link. Try another link or search by keyword.')
        }
      } else {
        // Search mode (empty query = trending!)
        const query = raw || ''
        let list = await searchAllProviders(query)

        if (!list.length) {
          throw new Error('No videos found for this search. Try a simpler keyword (e.g. `.xvideo trending`).')
        }

        // Send top 5 search results preview
        const previewLines = [
          `╭───「 🔞 *${brand.toUpperCase()} — SEARCH RESULTS* 」───╮`,
          `│ 🔎 Query: *${query || 'Trending'}* (${list[0].source})`,
          '├──────────────────────────────────────────┤',
          ...list.slice(0, 5).map((v, i) => `│ ${i + 1}. *${v.title.slice(0, 46)}* (${v.duration})\n│    ${v.url}`),
          '╰──────────────────────────────────────────╯',
          '_⏳ Downloading playable MP4 video..._'
        ]
        await reply(previewLines.join('\n')).catch(() => {})

        // Try top 3 items until one downloads a clean playable MP4
        for (const candidate of list.slice(0, 3)) {
          downloaded = await resolveAndDownloadItem(candidate)
          if (downloaded) break
        }

        // Guaranteed cloud fallback via RedGifs v2 if primary tube site blocked server IP
        if (!downloaded && list[0]?.source !== 'RedGifs') {
          const rgList = await searchRedgifs(query || 'hot')
          for (const candidate of rgList.slice(0, 3)) {
            downloaded = await resolveAndDownloadItem(candidate)
            if (downloaded) break
          }
        }

        if (!downloaded) {
          throw new Error(`Could not download MP4 directly on this server.\nUse *${p}${command} status* to check live engines, or open one of the links above.`)
        }
      }

      // Prepare for smooth WhatsApp playback (faststart + thumbnail)
      const { buf, jpegThumbnail } = await prepareForWhatsApp(downloaded.buf, downloaded.thumb)
      const sizeMB = (buf.length / (1024 * 1024)).toFixed(1)
      const caption = [
        `🔞 *${downloaded.title}*`,
        `📦 Size: *${sizeMB} MB* • 🎬 Source: *${downloaded.source}*`,
        `🔗 ${downloaded.pageUrl}`,
        `_Powered by ${brand}_`
      ].join('\n')

      const rawSend = sock.__rawSend || sock.sendMessage.bind(sock)

      if (buf.length > WA_INLINE_VIDEO_LIMIT) {
        await rawSend(from, {
          document: buf,
          mimetype: 'video/mp4',
          fileName: cleanFileName(downloaded.title),
          ...(jpegThumbnail ? { jpegThumbnail } : {}),
          caption
        }, { quoted: msg })
      } else {
        await rawSend(from, {
          video: buf,
          mimetype: 'video/mp4',
          ...(jpegThumbnail ? { jpegThumbnail } : {}),
          caption
        }, { quoted: msg })
      }

      await react('✅')
    } catch (err) {
      console.error('[XVIDEO]', err.message)
      await react('❌')
      return reply(`❌ *${brand} — XVideo Error*\n\n${err.message}\n\n_Tip: Run *${p}${command} status* to check available engines._`)
    }
  }
}
