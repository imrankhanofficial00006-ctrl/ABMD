// cr: Abdul MD
// .pornhub / .phub / .phdl / .phsearch — Multi-Engine Pornhub Search & MP4 Downloader
// Engines: Pornhub Direct (flashvars + get_media MP4/HLS) -> Keyless APIs -> yt-dlp -> ffmpeg HLS -> Fallback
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
const PH_COOKIE = 'accessAgeDisclaimerPH=1; accessAgeDisclaimerUK=1; age_verified=1; platform=pc'
const MAX_DOWNLOAD_BYTES = 75 * 1024 * 1024
const WA_INLINE_VIDEO_LIMIT = 15 * 1024 * 1024
const BOT_TMP = path.join(__dirname, '..', '..', 'tmp')

const PH_MIRRORS = [
  'https://www.pornhub.com',
  'https://www.pornhub.org',
  'https://rt.pornhub.com',
  'https://es.pornhub.com'
]

const PH_URL_RE = /https?:\/\/(?:[\w-]+\.)?pornhub\.(?:com|org|net)\/(?:view_video\.php\?[^\s<>'"]+|embed\/[a-z0-9_-]+|shorties\/[a-z0-9_-]+)/i

function brandName() {
  return String(global.botname || 'Abdul MD').trim() || 'Abdul MD'
}

function unescapeJsUrl(raw) {
  if (!raw) return null
  const u = String(raw).trim()
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/&amp;/gi, '&')
  return /^https?:\/\//i.test(u) ? u : null
}

function isValidVideoBuffer(buf) {
  if (!buf || buf.length < 12000) return false
  const ftyp = buf.subarray(4, 8).toString('ascii')
  if (ftyp === 'ftyp' || ftyp === 'moov' || ftyp === 'free' || ftyp === 'wide') return true
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true
  const head = buf.subarray(0, 64).toString('utf8').trim().toLowerCase()
  if (head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{') || head.startsWith('#extm3u')) return false
  return false
}

function cleanFileName(title) {
  const s = String(title || 'pornhub').replace(/[^a-z0-9 _-]+/gi, '').trim().replace(/\s+/g, '_').slice(0, 42)
  return (s || 'pornhub') + '.mp4'
}

function normalizePhUrl(url) {
  if (!url) return ''
  const embedMatch = String(url).match(/pornhub\.(?:com|org|net)\/embed\/([a-z0-9_-]+)/i)
  if (embedMatch) return `https://www.pornhub.com/view_video.php?viewkey=${embedMatch[1]}`
  return String(url).trim()
}

// ============================================================================
// 1. SEARCH PROVIDERS (Pornhub Direct Mirrors -> Keyless APIs -> Eporner Fallback)
// ============================================================================

async function searchPornhubDirect(query) {
  for (const base of PH_MIRRORS) {
    try {
      const searchUrl = query
        ? `${base}/video/search?search=${encodeURIComponent(query)}`
        : `${base}/video?o=tr`
      const { data } = await axios.get(searchUrl, {
        headers: {
          'User-Agent': UA,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Referer': `${base}/`,
          'Cookie': PH_COOKIE
        },
        timeout: 8000,
        maxRedirects: 5
      })
      if (typeof data !== 'string' || data.length < 2500) continue
      const $ = cheerio.load(data)
      const results = []
      const seen = new Set()

      $('li.pcVideoListItem, div.videoblock, li[data-video-vkey]').each((_, el) => {
        const a = $(el).find('a[href*="view_video.php?viewkey="]').first()
        const href = a.attr('href')
        if (!href || !href.includes('viewkey=')) return
        const fullUrl = href.startsWith('http') ? href : `${base}${href.startsWith('/') ? '' : '/'}${href}`
        if (seen.has(fullUrl)) return
        seen.add(fullUrl)

        const title = (
          a.attr('title') ||
          $(el).find('span.title a, .title a').first().text() ||
          $(el).find('img').first().attr('alt') ||
          'Pornhub Video'
        ).replace(/\s+/g, ' ').trim()

        const duration = $(el).find('var.duration, .duration').first().text().trim() || '?'
        const views = $(el).find('span.views var, .views').first().text().trim() || ''
        const img = $(el).find('img').first()
        const thumb = unescapeJsUrl(img.attr('data-mediabook') || img.attr('data-src') || img.attr('data-thumb_url') || img.attr('src'))

        if (title && fullUrl) {
          results.push({ title, url: fullUrl, duration, views, thumb, source: 'Pornhub' })
        }
      })

      if (results.length) return results.slice(0, 12)
    } catch {}
  }
  return []
}

async function searchPornhubApis(query) {
  const q = encodeURIComponent(query || 'trending')
  const endpoints = [
    `https://api.siputzx.my.id/api/s/pornhub?query=${q}`,
    `https://api.agatz.xyz/api/pornhub?message=${q}`,
    `https://api.vreden.my.id/api/pornhubsearch?query=${q}`,
    `https://api.giftedtech.web.id/api/search/pornhub?apikey=gifted&query=${q}`
  ]
  for (const ep of endpoints) {
    try {
      const { data } = await axios.get(ep, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        timeout: 8000
      })
      const raw = data?.data || data?.result || data?.results || []
      const arr = Array.isArray(raw) ? raw : (Array.isArray(raw?.videos) ? raw.videos : [])
      const results = []
      for (const item of arr) {
        const u = item?.url || item?.link || item?.video_url
        if (!u || !/^https?:\/\//i.test(u)) continue
        results.push({
          title: String(item.title || item.name || 'Pornhub Video').trim(),
          url: normalizePhUrl(u),
          duration: String(item.duration || item.time || '?').trim(),
          views: String(item.views || '').trim(),
          thumb: unescapeJsUrl(item.thumb || item.thumbnail || item.image),
          source: 'Pornhub API'
        })
      }
      if (results.length) return results.slice(0, 12)
    } catch {}
  }
  return []
}

async function searchFallbackEporner(query) {
  try {
    const q = encodeURIComponent(query || 'popular')
    const { data } = await axios.get(`https://www.eporner.com/api/v2/video/search/?query=${q}&per_page=10&page=1&thumbsize=medium&order=top-weekly&gay=0&lq=1&format=json`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      timeout: 12000
    })
    const arr = Array.isArray(data?.videos) ? data.videos : []
    return arr.filter((v) => v?.url).map((v) => ({
      title: String(v.title || 'Adult Video').trim(),
      url: v.url,
      duration: String(v.length_min || '?'),
      views: String(v.views || ''),
      thumb: unescapeJsUrl(v.default_thumb?.src),
      source: 'Fallback Mirror'
    }))
  } catch {
    return []
  }
}


async function searchFallbackRedgifs(query) {
  try {
    const auth = await axios.get('https://api.redgifs.com/v2/auth/temporary', {
      headers: { 'User-Agent': UA, Origin: 'https://www.redgifs.com', Referer: 'https://www.redgifs.com/' },
      timeout: 10000
    })
    const token = auth?.data?.token
    if (!token) return []
    const q = encodeURIComponent(query || 'hot')
    const url = query
      ? `https://api.redgifs.com/v2/gifs/search?search_text=${q}&order=trending&count=10`
      : `https://api.redgifs.com/v2/feeds/trending/popular?count=10`
    const { data } = await axios.get(url, {
      headers: {
        'User-Agent': UA,
        Authorization: `Bearer ${token}`,
        Origin: 'https://www.redgifs.com',
        Referer: 'https://www.redgifs.com/'
      },
      timeout: 12000
    })
    const gifs = Array.isArray(data?.gifs) ? data.gifs : []
    return gifs.filter((g) => g?.urls?.sd || g?.urls?.hd).map((g) => ({
      title: String((g.tags && g.tags.slice(0, 4).join(' ')) || g.id || 'Adult Video').trim(),
      url: `https://www.redgifs.com/watch/${g.id}`,
      duration: g.duration ? `${Math.round(g.duration)}s` : '?',
      views: String(g.views || ''),
      thumb: unescapeJsUrl(g.urls?.thumbnail || g.urls?.poster),
      directLow: unescapeJsUrl(g.urls?.sd),
      directHigh: unescapeJsUrl(g.urls?.hd),
      source: 'Cloud Fallback'
    }))
  } catch {
    return []
  }
}

async function searchAllPornhub(query) {
  const cacheKey = `pornhub.js:s:${String(query || '').toLowerCase()}`
  try {
    const hit = require('../../lib/speedcache.js').searchCache.get(cacheKey)
    if (hit && hit.length) return hit
  } catch {}
  const engines = [
    () => searchPornhubDirect(query),
    () => searchPornhubApis(query),
    () => searchFallbackEporner(query),
    () => searchFallbackRedgifs(query)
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
// 2. VIDEO URL EXTRACTION (Pornhub flashvars + get_media JSON -> Keyless APIs)
// ============================================================================

function pickBestMediaUrls(defs) {
  if (!Array.isArray(defs)) return { lowUrl: null, highUrl: null, hlsUrl: null, mediaApiUrl: null }
  const mp4s = []
  let hlsUrl = null
  let mediaApiUrl = null

  for (const d of defs) {
    if (!d || typeof d !== 'object') continue
    const fmt = String(d.format || '').toLowerCase()
    const url = unescapeJsUrl(d.videoUrl || d.url)
    if (!url) continue

    if (fmt === 'mp4' && /\/video\/get_media/i.test(url)) {
      mediaApiUrl = url
    } else if (fmt === 'mp4' || /\.mp4(\?|$)/i.test(url)) {
      const rawQ = Array.isArray(d.quality) ? d.quality[0] : d.quality
      const q = parseInt(String(rawQ || '0').replace(/\D/g, ''), 10) || 480
      mp4s.push({ q, url })
    } else if (fmt === 'hls' || /\.m3u8(\?|$)/i.test(url)) {
      if (!hlsUrl || /480|360|720/.test(String(d.quality || ''))) {
        hlsUrl = url
      }
    }
  }

  mp4s.sort((a, b) => a.q - b.q)
  const preferredLow = mp4s.find((m) => m.q >= 360 && m.q <= 480) || mp4s[0] || null
  const preferredHigh = mp4s.find((m) => m.q === 720) || mp4s[mp4s.length - 1] || preferredLow

  return {
    lowUrl: preferredLow?.url || null,
    highUrl: preferredHigh?.url || null,
    hlsUrl,
    mediaApiUrl
  }
}

async function extractFromPornhubPage(pageUrl) {
  const cleanUrl = normalizePhUrl(pageUrl)
  const origin = new URL(cleanUrl).origin
  const { data } = await axios.get(cleanUrl, {
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': `${origin}/`,
      'Cookie': PH_COOKIE
    },
    timeout: 10000,
    maxRedirects: 5
  })
  if (typeof data !== 'string' || data.length < 1500) return null

  let title = ''
  let thumb = null
  let lowUrl = null
  let highUrl = null
  let hlsUrl = null

  // Method A: Parse flashvars_<id> JSON object
  const fvMatch = data.match(/var\s+flashvars_\d+\s*=\s*(\{[\s\S]*?\});\s*(?:var|window|playerObjList|\n)/)
  if (fvMatch) {
    try {
      const fv = JSON.parse(fvMatch[1])
      title = String(fv.video_title || '').trim()
      thumb = unescapeJsUrl(fv.image_url)
      const picked = pickBestMediaUrls(fv.mediaDefinitions)
      lowUrl = picked.lowUrl
      highUrl = picked.highUrl
      hlsUrl = picked.hlsUrl

      // Pornhub often stores direct MP4 list inside a get_media JSON URL
      if (!lowUrl && picked.mediaApiUrl) {
        try {
          const gm = await axios.get(picked.mediaApiUrl, {
            headers: { 'User-Agent': UA, Referer: cleanUrl, Cookie: PH_COOKIE, Accept: 'application/json' },
            timeout: 12000
          })
          const gmPicked = pickBestMediaUrls(Array.isArray(gm.data) ? gm.data : gm.data?.mediaDefinitions)
          lowUrl = gmPicked.lowUrl || lowUrl
          highUrl = gmPicked.highUrl || highUrl
          hlsUrl = gmPicked.hlsUrl || hlsUrl
        } catch {}
      }
    } catch {}
  }

  // Method B: Regex fallback for mediaDefinitions / videoUrl inside inline script
  if (!lowUrl && !hlsUrl) {
    const mdMatch = data.match(/"mediaDefinitions"\s*:\s*(\[[\s\S]*?\])\s*,\s*"/)
    if (mdMatch) {
      try {
        const defs = JSON.parse(mdMatch[1])
        const picked = pickBestMediaUrls(defs)
        lowUrl = picked.lowUrl
        highUrl = picked.highUrl
        hlsUrl = picked.hlsUrl
      } catch {}
    }
  }

  // Method C: Generic JSON-LD / Eporner fallback
  if (!lowUrl && !hlsUrl) {
    const ldMatch = data.match(/"contentUrl"\s*:\s*"(https?:\\?\/\\?\/[^"]+\.mp4[^"]*)"/i)
    if (ldMatch) lowUrl = unescapeJsUrl(ldMatch[1])
    if (/eporner\.com/i.test(cleanUrl)) {
      const dlLinks = [...data.matchAll(/href="(\/dload\/[^"]+\.mp4[^"]*)"/gi)].map((m) => `https://www.eporner.com${m[1]}`)
      if (dlLinks.length) lowUrl = dlLinks.find((u) => /360p|480p|240p/i.test(u)) || dlLinks[0]
    }
  }

  if (!title) {
    const tm = data.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i) || data.match(/<title>([^<]+)<\/title>/i)
    title = (tm ? tm[1] : 'Pornhub Video').replace(/\s*-\s*Pornhub\.com.*$/i, '').trim()
  }
  if (!thumb) {
    const im = data.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i)
    thumb = unescapeJsUrl(im?.[1])
  }

  if (!lowUrl && !highUrl && !hlsUrl) return null
  return {
    title: title || 'Pornhub Video',
    lowUrl: lowUrl || highUrl,
    highUrl: highUrl || lowUrl,
    hlsUrl,
    thumb,
    referer: cleanUrl
  }
}

async function extractFromKeylessApis(pageUrl) {
  const enc = encodeURIComponent(pageUrl)
  const endpoints = [
    `https://api.siputzx.my.id/api/d/pornhub?url=${enc}`,
    `https://api.agatz.xyz/api/pornhubdown?url=${enc}`,
    `https://api.vreden.my.id/api/pornhubdl?url=${enc}`,
    `https://api.giftedtech.web.id/api/download/pornhubdl?apikey=gifted&url=${enc}`
  ]
  try {
    return await Promise.any(endpoints.map(async (ep) => {
      const { data } = await axios.get(ep, { headers: { 'User-Agent': UA, Accept: 'application/json' }, timeout: 9000 })
      const r = data?.data || data?.result || data || {}
      const defs = r.mediaDefinitions || r.formats || r.downloads || []
      let low = null, high = null, hls = null
      if (Array.isArray(defs) && defs.length) {
        const picked = pickBestMediaUrls(defs)
        low = picked.lowUrl
        high = picked.highUrl
        hls = picked.hlsUrl
      }
      low = low || unescapeJsUrl(r.low || r.sd || r.mp4 || r.url || r.download)
      high = high || unescapeJsUrl(r.high || r.hd || low)
      hls = hls || unescapeJsUrl(r.hls || r.m3u8)
      if (!low && !high && !hls) throw new Error('empty')
      return {
        title: String(r.title || 'Pornhub Video').trim(),
        lowUrl: low || high,
        highUrl: high || low,
        hlsUrl: hls,
        thumb: unescapeJsUrl(r.thumb || r.thumbnail || r.image),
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
  const origin = (() => { try { return new URL(referer || mp4Url).origin } catch { return 'https://www.pornhub.com' } })()
  const res = await axios.get(mp4Url, {
    responseType: 'arraybuffer',
    timeout: 90000,
    maxRedirects: 8,
    maxContentLength: MAX_DOWNLOAD_BYTES,
    headers: {
      'User-Agent': MOBILE_UA,
      'Accept': '*/*',
      'Referer': `${origin}/`,
      'Cookie': PH_COOKIE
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
  const outFile = path.join(BOT_TMP, `ph-hls-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.mp4`)
  const origin = (() => { try { return new URL(referer || hlsUrl).origin } catch { return 'https://www.pornhub.com' } })()

  try {
    await new Promise((resolve, reject) => {
      const args = [
        '-y',
        '-user_agent', UA,
        '-headers', `Referer: ${origin}/\r\nCookie: ${PH_COOKIE}\r\n`,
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
    return { buf, title: res.title || 'Pornhub Video' }
  } finally {
    try { res.cleanup() } catch {}
  }
}

async function prepareForWhatsApp(buf, thumbUrl) {
  let finalBuf = buf
  let jpegThumbnail = undefined

  if (ffm && typeof ffm.run === 'function') {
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
  if (item.directLow || item.directHigh) {
    for (const u of [item.directLow, item.directHigh].filter(Boolean)) {
      try {
        const buf = await downloadDirectMp4(u, 'https://www.redgifs.com/')
        return { buf, title: item.title || 'Adult Video', thumb: item.thumb, pageUrl: item.url, source: item.source || 'Cloud Fallback' }
      } catch {}
    }
  }
  const pageUrl = normalizePhUrl(item.url)
  let info = null

  // Parallel race: Direct page extraction vs Keyless APIs (fastest valid link wins!)
  try {
    info = await Promise.any([
      extractFromPornhubPage(pageUrl).then((r) => { if (r) return r; throw new Error('empty') }),
      extractFromKeylessApis(pageUrl).then((r) => { if (r) return r; throw new Error('empty') })
    ])
  } catch {}

  const title = (info?.title || item.title || 'Pornhub Video').trim()
  const thumb = info?.thumb || item.thumb || null

  if (info) {
    for (const mp4Url of [info.lowUrl, info.highUrl].filter(Boolean)) {
      try {
        const buf = await downloadDirectMp4(mp4Url, pageUrl)
        return { buf, title, thumb, pageUrl, source: item.source || 'Pornhub' }
      } catch {}
    }
    if (info.hlsUrl) {
      try {
        const buf = await downloadHlsViaFfmpeg(info.hlsUrl, pageUrl)
        return { buf, title, thumb, pageUrl, source: `${item.source || 'Pornhub'} HLS` }
      } catch {}
    }
  }

  // yt-dlp native Pornhub extractor
  try {
    const got = await downloadViaYtdlp(pageUrl)
    return { buf: got.buf, title: got.title || title, thumb, pageUrl, source: 'Pornhub (yt-dlp)' }
  } catch {}

  return null
}

async function checkEngineHealth() {
  const checks = await Promise.all([
    axios.get('https://www.pornhub.com/', { headers: { 'User-Agent': UA, Cookie: PH_COOKIE }, timeout: 8000 }).then(() => 'Online ✅').catch((e) => `Blocked/Err (${e?.response?.status || e.code || 'err'})`),
    axios.get('https://www.pornhub.org/', { headers: { 'User-Agent': UA, Cookie: PH_COOKIE }, timeout: 8000 }).then(() => 'Online ✅').catch((e) => `Blocked/Err (${e?.response?.status || e.code || 'err'})`),
    axios.get('https://www.eporner.com/api/v2/video/search/?query=test&per_page=1&format=json', { headers: { 'User-Agent': UA }, timeout: 8000 }).then(() => 'Online ✅').catch((e) => `Err (${e?.response?.status || e.code || 'err'})`)
  ])
  const hasFf = !!(ffm && ffm.resolveBin)
  const hasYt = !!(ytdlp && typeof ytdlp.status === 'function' && (ytdlp.status().installed || ytdlp.status().canInstall))
  return {
    pornhub: checks[0],
    mirror: checks[1],
    fallback: checks[2],
    ffmpeg: hasFf ? 'Ready ✅' : 'Missing ❌',
    ytdlp: hasYt ? 'Ready ✅' : 'Missing ❌'
  }
}

// ============================================================================
// 4. PLUGIN EXPORT
// ============================================================================

module.exports = {
  name: 'pornhub',
  command: ['pornhub', 'phub', 'phdl', 'phsearch', 'pornhubon', 'pornhuboff', 'pornhubstatus'],
  category: 'downloader',
  emoji: '🔞',
  plain: true,
  selfReact: true,
  desc: 'Pornhub videos search aur MP4 download karein (Keyword ya Direct Pornhub Link)',
  usage: '[search keyword | pornhub link | search <keyword> | status] | Owner: on|off|global on|global off',
  run: async ({ sock, msg, from, text, prefix, command, reply, isGroup, isOwner }) => {
    const p = prefix || '.'
    const brand = brandName()
    const cmd = String(command || '').toLowerCase()

    // ---------- OWNER CONTROLS: .pornhub on/off | .pornhub global on/off ----------
    {
      const parts = String(text || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
      let sub = ''
      if (cmd === 'pornhubon') sub = 'on'
      else if (cmd === 'pornhuboff') sub = 'off'
      else if (cmd === 'pornhubstatus' && !parts.length) sub = 'control'
      else if (parts.length === 1 && ['on', 'off', 'globalon', 'globaloff', 'control', 'panel'].includes(parts[0])) sub = parts[0]
      else if (parts.length === 2 && parts[0] === 'global' && ['on', 'off'].includes(parts[1])) sub = 'global' + parts[1]

      if (sub) {
        if (!isOwner) return reply('🔒 Ye command sirf *Owner* ke liye hai.')
        const stt = xcfg.status(from, isGroup)
        if (sub === 'control' || sub === 'panel') {
          return reply([
            `╭───「 🔞 *${brand.toUpperCase()} — PORNHUB CONTROL (OWNER ONLY)* 」───╮`,
            `│ ▸ *Global* : ${stt.global ? '✅ ON' : '❌ OFF'}`,
            `│ ▸ *Group*  : ${isGroup ? (stt.group ? '✅ ON' : '❌ OFF') : '✅ Private Chat'}`,
            '├────────────────────────────────────────────────┤',
            `│ • *${p}pornhub on* / *off* — Is group mein ON/OFF`,
            `│ • *${p}pornhub global on* / *off* — Poore bot mein ON/OFF`,
            '╰────────────────────────────────────────────────╯'
          ].join('\n'))
        }
        if (sub === 'globalon' || sub === 'globaloff') {
          const v = xcfg.setGlobal(sub === 'globalon')
          return reply(`✅ Global 18+ (.pornhub / .xvideo) ab *${v ? 'ON 🔞' : 'OFF 🔒'}* kar diya gaya hai.`)
        }
        if (!isGroup) {
          const v = xcfg.setGlobal(sub === 'on')
          return reply(`✅ Global 18+ (.pornhub / .xvideo) ab *${v ? 'ON 🔞' : 'OFF 🔒'}* kar diya gaya hai.\n_(Private chat mein on/off global switch badalta hai.)_`)
        }
        const v = xcfg.setGroup(from, sub === 'on')
        return reply(`✅ Is group mein .pornhub ab *${v ? 'ON 🔞' : 'OFF 🔒'}* kar diya gaya hai.`)
      }
    }

    const chk = xcfg.isAllowed(from, isGroup, isOwner, '.pornhub')
    if (!chk.ok) return reply(chk.reason)

    const react = (emoji) => sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {})

    const quoted = msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage
    const quotedText = quoted?.conversation || quoted?.extendedTextMessage?.text || quoted?.imageMessage?.caption || ''
    const raw = String(text || '').trim()
    const low = raw.toLowerCase()

    if (low === 'help') {
      return reply([
        `╭───「 🔞 *${brand.toUpperCase()} — PORNHUB DOWNLOADER* 」───╮`,
        `│ • Trending Video    : *${p}pornhub*`,
        `│ • Search & Download : *${p}pornhub <keyword>*`,
        `│ • Search List Only  : *${p}phsearch <keyword>*`,
        `│ • Direct Link MP4   : *${p}pornhub <pornhub_url>*`,
        `│ • Reply to a Link   : Reply with *${p}pornhub*`,
        `│ • Engine Status     : *${p}pornhub status*`,
        `│ • Owner ON/OFF      : *${p}pornhub on|off* / *global on|off*`,
        '╰──────────────────────────────────────────────╯',
        `_Powered by ${brand}_`
      ].join('\n'))
    }

    if (low === 'status') {
      await react('⏳')
      const h = await checkEngineHealth()
      await react('✅')
      return reply([
        `╭───「 📡 *${brand.toUpperCase()} — PORNHUB ENGINE STATUS* 」───╮`,
        `│ ▸ *Pornhub.com* : ${h.pornhub}`,
        `│ ▸ *Pornhub.org* : ${h.mirror}`,
        `│ ▸ *Fallback*    : ${h.fallback}`,
        `│ ▸ *FFmpeg*      : ${h.ffmpeg}`,
        `│ ▸ *yt-dlp*      : ${h.ytdlp}`,
        '╰────────────────────────────────────────────────╯',
        `_Powered by ${brand}_`
      ].join('\n'))
    }

    // Search-only mode: .phsearch <keyword> or .pornhub search <keyword>
    const isSearchOnly = cmd === 'phsearch' || /^search\s+/i.test(raw)
    if (isSearchOnly) {
      const q = raw.replace(/^search\s+/i, '').trim()
      await react('⏳')
      try {
        const list = await searchAllPornhub(q)
        if (!list.length) {
          await react('❌')
          return reply('❌ Koi video nahi mili. Koi doosra keyword try karein.')
        }
        await react('✅')
        const lines = [
          `╭───「 🔎 *${brand.toUpperCase()} — PORNHUB SEARCH* 」───╮`,
          `│ 📌 Query: *${q || 'Trending'}* (${list[0].source})`,
          '├──────────────────────────────────────────┤',
          ...list.slice(0, 10).map((v, i) => `│ ${i + 1}. *${v.title.slice(0, 48)}* (${v.duration})\n│    ${v.url}`),
          '╰──────────────────────────────────────────╯',
          `_Download karne ke liye bhejein: *${p}pornhub <link>*_`
        ]
        return reply(lines.join('\n'))
      } catch (err) {
        await react('❌')
        return reply(`❌ Search error: ${err.message}`)
      }
    }

    await react('⏳')

    try {
      const directMatch = raw.match(PH_URL_RE) || quotedText.match(PH_URL_RE)
      let downloaded = null

      if (directMatch) {
        const directUrl = normalizePhUrl(directMatch[0])
        downloaded = await resolveAndDownloadItem({ url: directUrl, title: 'Pornhub Video', source: 'Pornhub' })
        if (!downloaded) {
          throw new Error('Is Pornhub link se playable MP4 extract nahi ho saka. Koi aur link ya keyword try karein.')
        }
      } else {
        const query = raw || ''
        const list = await searchAllPornhub(query)
        if (!list.length) {
          throw new Error('Is search par koi video nahi mili. Koi aur keyword try karein (e.g. `.pornhub trending`).')
        }

        const previewLines = [
          `╭───「 🔞 *${brand.toUpperCase()} — PORNHUB RESULTS* 」───╮`,
          `│ 🔎 Query: *${query || 'Trending'}* (${list[0].source})`,
          '├──────────────────────────────────────────┤',
          ...list.slice(0, 5).map((v, i) => `│ ${i + 1}. *${v.title.slice(0, 46)}* (${v.duration})\n│    ${v.url}`),
          '╰──────────────────────────────────────────╯',
          '_⏳ Playable MP4 video download ho rahi hai..._'
        ]
        await reply(previewLines.join('\n')).catch(() => {})

        for (const candidate of list.slice(0, 3)) {
          downloaded = await resolveAndDownloadItem(candidate)
          if (downloaded) break
        }

        if (!downloaded && list[0]?.source !== 'Cloud Fallback') {
          const rgList = await searchFallbackRedgifs(query || 'hot')
          for (const candidate of rgList.slice(0, 3)) {
            downloaded = await resolveAndDownloadItem(candidate)
            if (downloaded) break
          }
        }

        if (!downloaded) {
          throw new Error(`Server par MP4 direct download nahi ho saka.\n*${p}pornhub status* check karein ya upar diye gaye links kholein.`)
        }
      }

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
      console.error('[PORNHUB]', err.message)
      await react('❌')
      return reply(`❌ *${brand} — Pornhub Error*\n\n${err.message}\n\n_Tip: *${p}pornhub status* bhej kar live engines check karein._`)
    }
  }
}
