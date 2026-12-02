// cr: Abdul MD
// lib/subbot.js — Multi-Device Sub-Bot Manager (10 Servers x 50 Slots = 500 Slots + Auto ForceJoin Channel & Group)
'use strict'

const fs = require('fs')
const path = require('path')
const pino = require('pino')
const QRCode = require('qrcode')
const referral = require('./referral.js')
const forcejoin = require('./forcejoin.js')

const SESSIONS_ROOT = path.join(__dirname, '..', 'sessions', 'subbots')
const silentLogger = pino({ level: 'silent' })
const activeSockets = new Map() // ownerId -> { sock, phone, dir, serverId, status, qrDataUrl, pairingCode, connectedAt, retries, stopped }

const TOTAL_SERVERS = 10
const MAX_SLOTS_PER_SERVER = 50

function normServerId(raw) {
  const n = parseInt(raw, 10)
  if (isNaN(n) || n < 1) return 1
  return Math.min(TOTAL_SERVERS, n)
}

function getServerList() {
  const counts = {}
  for (let i = 1; i <= TOTAL_SERVERS; i++) counts[i] = 0
  for (const [, entry] of activeSockets.entries()) {
    if (entry.stopped) continue
    const sid = normServerId(entry.serverId)
    counts[sid] = (counts[sid] || 0) + 1
  }
  const list = []
  for (let i = 1; i <= TOTAL_SERVERS; i++) {
    const used = counts[i] || 0
    list.push({
      id: i,
      name: `Server ${i}`,
      used,
      max: MAX_SLOTS_PER_SERVER,
      available: Math.max(0, MAX_SLOTS_PER_SERVER - used),
      full: used >= MAX_SLOTS_PER_SERVER
    })
  }
  return list
}

function getServerUsage(serverId) {
  const sid = normServerId(serverId)
  let used = 0
  for (const [, entry] of activeSockets.entries()) {
    if (!entry.stopped && normServerId(entry.serverId) === sid) used++
  }
  return {
    id: sid,
    name: `Server ${sid}`,
    used,
    max: MAX_SLOTS_PER_SERVER,
    available: Math.max(0, MAX_SLOTS_PER_SERVER - used),
    full: used >= MAX_SLOTS_PER_SERVER
  }
}

function findNextAvailableServer() {
  const list = getServerList()
  const open = list.find((s) => !s.full)
  return open ? open.id : null
}

function pickSubBrowser(state, Browsers) {
  const web = Browsers.ubuntu ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '20.0.04']
  if (!state?.creds?.registered) return web
  try {
    const platform = String(state.creds.platform || '').toLowerCase()
    if (platform.startsWith('smb') && Browsers.SMB_ANDROID) return Browsers.SMB_ANDROID
    if (typeof Browsers.android === 'function') return Browsers.android('13')
  } catch {}
  return web
}

function cleanPhone(raw) {
  return String(raw || '').replace(/\D/g, '')
}

function getStatus(ownerId) {
  const id = referral.normId(ownerId)
  const e = activeSockets.get(id)
  if (!e) return { status: 'idle' }
  return {
    status: e.status,
    phone: e.phone,
    serverId: normServerId(e.serverId),
    pairingCode: e.pairingCode || null,
    qrDataUrl: e.qrDataUrl || null,
    connectedAt: e.connectedAt || null
  }
}

function stopSession(ownerId, reason = '', deleteFiles = true) {
  const id = referral.normId(ownerId)
  const entry = activeSockets.get(id)
  if (!entry) return false
  entry.stopped = true
  try { entry.sock?.ev?.removeAllListeners?.() } catch {}
  try { entry.sock?.end?.() } catch {}
  if (deleteFiles) {
    try { if (entry.dir && fs.existsSync(entry.dir)) fs.rmSync(entry.dir, { recursive: true, force: true }) } catch {}
  }
  activeSockets.delete(id)
  referral.markDisconnected(id)
  if (reason && global.sock) {
    global.sock.sendMessage(referral.toJid(id), { text: reason }).catch(() => {})
  }
  return true
}

async function openSubSocket(ownerId, phone, sessDir, mode, mainSock, isReconnect = false, serverId = 1) {
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers
  } = require('@whiskeysockets/baileys')

  const sid = normServerId(serverId)
  fs.mkdirSync(sessDir, { recursive: true })
  try { fs.writeFileSync(path.join(sessDir, 'server.json'), JSON.stringify({ serverId: sid })) } catch {}

  const { state, saveCreds } = await useMultiFileAuthState(sessDir)

  const speedcache = require('./speedcache.js')
  let version = global.__cachedSubWaVersion
  if (!version) {
    try {
      version = (await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))
      ])).version
      global.__cachedSubWaVersion = version
    } catch {}
  }

  const subSock = makeWASocket({
    ...(version ? { version } : {}),
    logger: silentLogger,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, silentLogger)
    },
    browser: pickSubBrowser(state, Browsers),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    connectTimeoutMs: 45000,
    keepAliveIntervalMs: 25000,
    defaultQueryTimeoutMs: 45000,
    retryRequestDelayMs: 150,
    msgRetryCounterCache: speedcache.msgRetryCounterCache,
    cachedGroupMetadata: async (jid) => speedcache.cachedGroupMetadata(jid),
    getMessage: async (key) => require('./viewonce.js').getStoredWAMessage(key)
  })

  subSock.ev.on('creds.update', saveCreds)

  if (typeof global.__abdulAttachFullBot === 'function') {
    await global.__abdulAttachFullBot(subSock, { isMain: false })
  }

  let entry = activeSockets.get(ownerId)
  if (!entry) {
    entry = {
      sock: subSock,
      phone,
      dir: sessDir,
      serverId: sid,
      status: isReconnect ? 'logging_in' : 'initializing',
      qrDataUrl: null,
      pairingCode: null,
      connectedAt: null,
      retries: 0,
      stopped: false,
      forceJoined: false
    }
    activeSockets.set(ownerId, entry)
  } else {
    entry.sock = subSock
    entry.serverId = sid
    if (isReconnect) entry.status = 'logging_in'
  }

  let codeRequested = false
  let resolveInitial = null
  const initialPromise = new Promise((res) => { resolveInitial = res })
  const initialTimeout = setTimeout(() => {
    if (resolveInitial) {
      resolveInitial({ ok: false, error: 'WhatsApp server se jawab der se aaya, dobara try karein.' })
      resolveInitial = null
    }
  }, 30000)

  const finishInitial = (payload) => {
    clearTimeout(initialTimeout)
    if (resolveInitial) {
      resolveInitial(payload)
      resolveInitial = null
    }
  }

  subSock.ev.on('connection.update', async (upd) => {
    if (entry.stopped) return
    const { connection, lastDisconnect, qr } = upd

    if (qr && !state.creds.registered) {
      try {
        entry.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 })
      } catch {}

      if (mode === 'qr') {
        entry.status = 'waiting_qr'
        finishInitial({ ok: true, mode: 'qr', target: 'sub', phone, serverId: sid, qrDataUrl: entry.qrDataUrl, connectDays: referral.cfg().connectDays })
      } else if (mode === 'code' && !codeRequested && !isReconnect) {
        codeRequested = true
        entry.status = 'requesting_code'
        try {
          const { code } = await require('./paircode.js').requestCode(subSock, phone, (m) => console.log(`[SUBBOT:S${sid}:${phone}] ${m}`))
          entry.pairingCode = code
          entry.status = 'waiting_code'
          console.log(`[SUBBOT:S${sid}:${phone}] Pairing code generated: ${code}`)

          // User ke mobile phone par WhatsApp notification/message mein verification/pairing code bhejein
          const prettyCode = String(code).replace(/(.{4})(.{4})/, '$1-$2')
          const notifySock = mainSock || global.sock
          let waNotified = false
          if (notifySock && phone && typeof notifySock.sendMessage === 'function') {
            try {
              await notifySock.sendMessage(`${phone}@s.whatsapp.net`, {
                text: [
                  `🔐 *${prettyCode}* — Aap ka Abdul MD Verification / Pairing Code`,
                  '',
                  '╭───「 📩 *WHATSAPP VERIFICATION CODE* 」───╮',
                  `│ 🔑 *Code*   : *${prettyCode}*`,
                  `│ 📱 *Number* : +${phone}`,
                  `│ 🖥️ *Server* : Server ${sid}`,
                  '├──────────────────────────────────────────┤',
                  '│ 1. WhatsApp → *Linked Devices*',
                  '│ 2. *Link a Device* → *Link with phone number*',
                  `│ 3. Ye code enter karein: *${prettyCode}*`,
                  '╰──────────────────────────────────────────╯'
                ].join('\n')
              })
              waNotified = true
            } catch {}
          }

          finishInitial({ ok: true, mode: 'code', target: 'sub', phone, serverId: sid, pairingCode: code, waNotified, connectDays: referral.cfg().connectDays })
        } catch (err) {
          finishInitial({ ok: false, error: 'Pairing code nahi ban saka: ' + (err?.message || err) })
        }
      }
    }

    if (connection === 'open') {
      entry.status = 'connected'
      entry.qrDataUrl = null
      entry.pairingCode = null
      entry.retries = 0
      entry.connectedAt = Date.now()
      referral.markConnected(ownerId)

      console.log(`[SUBBOT:S${sid}:${phone}] ✅ Connected & Full Bot Active!`)
      finishInitial({ ok: true, mode, target: 'sub', phone, serverId: sid, alreadyLinked: true, connectDays: referral.cfg().connectDays })

      // Automatically follow ALL configured channels & join ALL configured groups (6s sync wait + 15s retry pass)
      forcejoin.applyToSocket(subSock, { delayMs: 6000, retryDelayMs: 15000 }).catch((e) => {
        console.log(`[SUBBOT:S${sid}:${phone}] ForceJoin warning:`, e.message)
      })

      const c = referral.cfg()
      const notifySock = mainSock || global.sock
      if (notifySock && !isReconnect) {
        notifySock.sendMessage(referral.toJid(ownerId), {
          text: [
            '╭───「 ✅ *WHATSAPP CONNECT HO GAYA!* 」───╮',
            `│ ▸ *Number* : +${phone}`,
            `│ ▸ *Server* : Server ${sid} (50 Slots)`,
            `│ ▸ *Status* : Connected (Full Abdul MD Bot ⚡)`,
            `│ ▸ *Shield* : Anti-Call & Anti-Ban Active 🛡️`,
            `│ ▸ *Rule*   : *${c.connectDays} din* connected rahein taake referral VALID ho jaye!`,
            '╰────────────────────────────────────────╯',
            '_Ab aap apne WhatsApp mein *.menu*, *.ping*, *.vv*, *.htmlgames* sab chala sakte hain!_'
          ].join('\n')
        }).catch(() => {})
      }
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode
      const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401
      const isRestartReq = statusCode === DisconnectReason.restartRequired || statusCode === 515

      if (isLoggedOut) {
        finishInitial({ ok: false, error: 'Session logout ho gaya. Dobara pair karein.' })
        stopSession(ownerId, '🔌 Aap ka WhatsApp disconnect ho gaya hai. Agar 2 din poore nahi hue thay to referral abhi pending rahega.', true)
        return
      }

      if (!entry.stopped && (isRestartReq || entry.retries < 6)) {
        entry.retries = isRestartReq ? 0 : (entry.retries + 1)
        entry.status = 'logging_in'
        const delay = isRestartReq ? 1500 : Math.min(10000, 2000 * entry.retries)
        console.log(`[SUBBOT:S${sid}:${phone}] Reconnecting (code ${statusCode}, restartReq=${isRestartReq}) in ${delay}ms...`)
        try { subSock.ev.removeAllListeners() } catch {}
        try { subSock.end() } catch {}
        setTimeout(() => {
          if (!entry.stopped) {
            openSubSocket(ownerId, phone, sessDir, mode, mainSock, true, sid).catch(() => {})
          }
        }, delay)
      } else {
        finishInitial({ ok: false, error: 'Connection band ho gaya (code ' + statusCode + '). Dobara try karein.' })
        stopSession(ownerId, '', false)
      }
    }
  })

  return initialPromise
}

async function startConnect(ownerJid, rawPhone, mainSock, opts = {}) {
  const mode = opts.mode === 'qr' ? 'qr' : 'code'
  const ownerId = referral.normId(ownerJid)
  const phone = cleanPhone(rawPhone) || cleanPhone(ownerId.split('@')[0])
  if (mode === 'code' && (phone.length < 10 || phone.length > 15)) {
    return { ok: false, error: 'Sahi WhatsApp number likhein (country code ke sath, baghair +). Example: 923079908206' }
  }

  let sid = normServerId(opts.serverId || 1)
  const hadExisting = activeSockets.has(ownerId)

  // Check 50-slot cap on selected server
  if (!hadExisting) {
    const usage = getServerUsage(sid)
    if (usage.full) {
      const alt = findNextAvailableServer()
      return {
        ok: false,
        error: alt
          ? `Server ${sid} full ho chuka hai (${usage.used}/${usage.max} slots)! Meherbani kar ke *Server ${alt}* select karein.`
          : `Tamam 10 servers (${TOTAL_SERVERS * MAX_SLOTS_PER_SERVER} slots) is waqt full hain. Thori der baad try karein.`
      }
    }
  } else {
    stopSession(ownerId, '', true)
  }

  const sessDir = path.join(SESSIONS_ROOT, phone || ('qr_' + Date.now()))
  if (fs.existsSync(sessDir)) {
    try { fs.rmSync(sessDir, { recursive: true, force: true }) } catch {}
  }

  return openSubSocket(ownerId, phone, sessDir, mode, mainSock, false, sid)
}

function restoreAll() {
  try {
    if (!fs.existsSync(SESSIONS_ROOT)) return
    const dirs = fs.readdirSync(SESSIONS_ROOT)
    for (const d of dirs) {
      const full = path.join(SESSIONS_ROOT, d)
      const credsFile = path.join(full, 'creds.json')
      if (!fs.existsSync(credsFile)) continue
      try {
        const creds = JSON.parse(fs.readFileSync(credsFile, 'utf8'))
        if (!creds.registered) continue
        const phone = cleanPhone(d)
        if (!phone) continue
        const ownerId = referral.normId(`${phone}@s.whatsapp.net`)
        if (activeSockets.has(ownerId)) continue
        let sid = 1
        try {
          const sm = JSON.parse(fs.readFileSync(path.join(full, 'server.json'), 'utf8'))
          sid = normServerId(sm.serverId)
        } catch {}
        console.log(`[SUBBOT:S${sid}] Auto-restoring paired bot session: +${phone}`)
        openSubSocket(ownerId, phone, full, 'code', global.sock, true, sid).catch(() => {})
      } catch {}
    }
  } catch (e) {
    console.log('[SUBBOT] restoreAll warning:', e.message)
  }
}

function activeCount() {
  let n = 0
  for (const e of activeSockets.values()) if (e.status === 'connected') n++
  return n
}

function sweepExpired() {
  referral.sweepValidations(global.sock)
}

module.exports = {
  TOTAL_SERVERS,
  MAX_SLOTS_PER_SERVER,
  getServerList,
  getServerUsage,
  findNextAvailableServer,
  startConnect,
  stopSession,
  getStatus,
  activeCount,
  sweepExpired,
  restoreAll,
  activeSockets
}
