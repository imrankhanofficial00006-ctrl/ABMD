// cr: Abdul MD
'use strict'
const P = require('../../lib/pack3500.js')

module.exports = {
  name: "botstats35",
  command: ["botstats35"],
  category: "info",
  emoji: "📊",
  desc: "Abdul MD Live Bot Statistics",
  usage: "",
  run: async (ctx) => {
    return ctx.reply(P.runGuideCard("📊 *ABDUL MD LIVE BOT STATISTICS*", ["Bot: Abdul MD (Roman Urdu Edition)", "Active Commands: 3,500+ across 28 Categories", "Owner: 923079908206 | Mode: Public | Web Pairing: Active"], 'ℹ️ Abdul MD Info'))
  }
}
