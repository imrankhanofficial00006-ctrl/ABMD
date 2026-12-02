// cr: Abdul MD
// lib/xvideocfg.js — ON/OFF switches for 18+ commands (.xvideo & .pornhub, owner-controlled)
'use strict'

const st = require('./jstore.js').open('xvideo_cfg', { globalEnabled: true, groups: {} })

// Owner always allowed. Others need: global ON, and (in groups) the group switched ON by owner.
function isAllowed(from, isGroup, isOwner, cmdLabel = '.xvideo / .pornhub') {
  if (isOwner) return { ok: true }
  if (!st.data.globalEnabled) return { ok: false, reason: `🔞 ${cmdLabel} abhi Owner ki taraf se poore bot mein band hai.` }
  if (isGroup && !st.data.groups[from]) return { ok: false, reason: `🔞 Is group mein ${cmdLabel} band hai.\nSirf Owner *${cmdLabel.split(' ')[0]} on* bhej kar ON kar sakta hai.` }
  return { ok: true }
}
function setGroup(jid, val) { st.data.groups[jid] = !!val; st.save(); return st.data.groups[jid] }
function setGlobal(val) { st.data.globalEnabled = !!val; st.save(); return st.data.globalEnabled }
function status(from, isGroup) { return { global: !!st.data.globalEnabled, group: isGroup ? !!st.data.groups[from] : true } }

module.exports = { isAllowed, setGroup, setGlobal, status }
