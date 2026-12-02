// cr: Abdul MD
// lib/paircode.js — custom 8-char pairing code (default ABDULMD1) with safe fallback to the official random code.
'use strict'

const DEFAULT_CODE = 'ABDULMD1'

// Set PAIRING_CODE in .env to change it. Set PAIRING_CODE=random to always use WhatsApp's random code.
function customCode() {
  const raw = String(process.env.PAIRING_CODE || global.pairingCode || DEFAULT_CODE).trim().toUpperCase()
  if (raw === 'RANDOM' || raw === 'OFF' || raw === 'NONE') return null
  return /^[A-Z0-9]{8}$/.test(raw) ? raw : DEFAULT_CODE
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Request a pairing code. Tries the custom code first (2 attempts), then falls back to the random one,
// so linking never gets stuck just because the custom code was rejected.
async function requestCode(sock, phone, log = () => {}) {
  const custom = customCode()
  let lastErr = null
  if (custom) {
    for (let i = 1; i <= 2; i++) {
      try {
        const code = await sock.requestPairingCode(phone, custom)
        return { code: String(code || custom), custom: true }
      } catch (err) {
        lastErr = err
        log(`custom code attempt ${i} failed: ${err?.message || err}`)
        await sleep(1200)
      }
    }
    log('falling back to random official code')
  }
  for (let i = 1; i <= 3; i++) {
    try {
      const code = await sock.requestPairingCode(phone)
      return { code: String(code), custom: false }
    } catch (err) {
      lastErr = err
      log(`random code attempt ${i} failed: ${err?.message || err}`)
      await sleep(1500)
    }
  }
  throw lastErr || new Error('Pairing code request failed')
}

module.exports = { requestCode, customCode, DEFAULT_CODE }
