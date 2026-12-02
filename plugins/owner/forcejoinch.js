// cr: Abdul MD
// Owner Command: .forcejoinch — Manage up to 50 Auto-Follow Channels & Auto-Join Groups on Bot Pair
'use strict'
const fj = require('../../lib/forcejoin.js')

module.exports = {
  name: 'forcejoinch',
  command: ['forcejoinch', 'forcejoingc', 'autofollow', 'autojoinch'],
  category: 'owner',
  owner: true,
  emoji: '📢',
  desc: 'Owner ke liye 50 nahi Channels aur Groups set karein jo har paired user automatic follow/join karega',
  usage: '<add|addgc|del|delgc|clear|cleargc|on|off|test|link> [link/number]',
  run: async ({ sock, args, text, prefix, reply, isOwner }) => {
    if (!isOwner) {
      return reply('❌ Ye command sirf *Owner* istemal kar sakte hain.')
    }
    const p = prefix || '.'
    const sub = (args[0] || '').toLowerCase()
    const val = (args.slice(1).join(' ') || '').trim()
    const fullText = String(text || '').trim()
    const d = fj.getData()

    // Direct link shortcut: `.forcejoinch https://whatsapp.com/channel/...` or `.forcejoinch https://chat.whatsapp.com/...`
    if (/whatsapp\.com\/channel\//i.test(fullText) && !['add', 'addgc', 'del', 'delgc'].includes(sub)) {
      const r = fj.addChannel(fullText)
      return reply(r.ok ? `✅ Channel add ho gaya! (${r.count}/${fj.MAX_ITEMS})\n🔗 ${r.url}\n_Ab jab bhi koi user bot pair karega, automatic follow ho jayega!_` : `❌ ${r.error}`)
    }
    if (/chat\.whatsapp\.com\//i.test(fullText) && !['add', 'addgc', 'del', 'delgc'].includes(sub)) {
      const r = fj.addGroup(fullText)
      return reply(r.ok ? `✅ Group add ho gaya! (${r.count}/${fj.MAX_ITEMS})\n🔗 ${r.url}\n_Ab jab bhi koi user bot pair karega, automatic join ho jayega!_` : `❌ ${r.error}`)
    }

    if (!sub || sub === 'list') {
      const chList = d.channels.length
        ? d.channels.map((c, i) => `│ ${i + 1}. ${c.url}${c.jid ? ' ✓' : ''}`).join('\n')
        : '│ _Koi channel set nahi hai_'
      const gcList = d.groups.length
        ? d.groups.map((g, i) => `│ ${i + 1}. ${g.url}`).join('\n')
        : '│ _Koi group set nahi hai_'
      return reply([
        '╭───「 📢 *AUTO-FOLLOW CHANNELS & GROUPS* 」───╮',
        `│ ▸ *Status*   : ${d.enabled ? '✅ ON' : '❌ OFF'}`,
        `│ ▸ *Channels* : ${d.channels.length} / ${fj.MAX_ITEMS}`,
        `│ ▸ *Groups*   : ${d.groups.length} / ${fj.MAX_ITEMS}`,
        '├─────────────────────────────────────────────┤',
        '│ *CHANNELS:*',
        chList,
        '├─────────────────────────────────────────────┤',
        '│ *GROUPS:*',
        gcList,
        '├─────────────────────────────────────────────┤',
        '│ *ISTEMAL:*',
        `│ • *${p}forcejoinch add <channel_link / jid>*`,
        `│ • *${p}forcejoinch addgc <group_link>*`,
        `│ • *${p}forcejoinch del <number>* / *delgc <number>*`,
        `│ • *${p}forcejoinch clear* / *cleargc*`,
        `│ • *${p}forcejoinch on* / *off*`,
        `│ • *${p}forcejoinch test* — Abhi follow/join test karein`,
        '╰─────────────────────────────────────────────╯'
      ].join('\n'))
    }

    if (sub === 'on' || sub === 'off') {
      const en = fj.setEnabled(sub === 'on')
      return reply(`✅ Auto-Follow Channels & Groups ab *${en ? 'ON' : 'OFF'}* kar diya gaya hai.`)
    }
    if (sub === 'test' || sub === 'run') {
      await reply('⏳ Auto-Follow Channels & Auto-Join Groups test ho raha hai...')
      const res = await fj.applyToSocket(sock, { delayMs: 500, retryDelayMs: 0, noRetry: true })
      const errTxt = res.errors && res.errors.length ? `\n\n⚠️ *Errors:*\n${res.errors.map((e) => `• ${e}`).join('\n')}` : ''
      return reply(`✅ *ForceJoin Test Complete!*\n• Channels Followed: *${res.channels}/${res.totalChannels}*\n• Groups Joined: *${res.groups}/${res.totalGroups}*${errTxt}`)
    }
    if (sub === 'add') {
      if (/chat\.whatsapp\.com\//i.test(val)) {
        const r = fj.addGroup(val)
        return reply(r.ok ? `✅ Group add ho gaya! (${r.count}/${fj.MAX_ITEMS})\n🔗 ${r.url}` : `❌ ${r.error}`)
      }
      const r = fj.addChannel(val)
      return reply(r.ok ? `✅ Channel add ho gaya! (${r.count}/${fj.MAX_ITEMS})\n🔗 ${r.url}` : `❌ ${r.error}`)
    }
    if (sub === 'addgc' || sub === 'addgroup') {
      const r = fj.addGroup(val)
      return reply(r.ok ? `✅ Group add ho gaya! (${r.count}/${fj.MAX_ITEMS})\n🔗 ${r.url}` : `❌ ${r.error}`)
    }
    if (sub === 'del' || sub === 'delch') {
      const r = fj.delChannel(val)
      return reply(r.ok ? `✅ Channel #${val} hata diya gaya. Baqi: ${r.count}` : `❌ ${r.error}`)
    }
    if (sub === 'delgc' || sub === 'delgroup') {
      const r = fj.delGroup(val)
      return reply(r.ok ? `✅ Group #${val} hata diya gaya. Baqi: ${r.count}` : `❌ ${r.error}`)
    }
    if (sub === 'clear' || sub === 'clearch') {
      fj.clearChannels()
      return reply('✅ Tamam channels list se saaf kar diye gaye.')
    }
    if (sub === 'cleargc') {
      fj.clearGroups()
      return reply('✅ Tamam groups list se saaf kar diye gaye.')
    }
    return reply(`Ghalat option. Mukammal list aur madad ke liye *${p}forcejoinch* bhejein.`)
  }
}
