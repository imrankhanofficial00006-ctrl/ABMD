// cr: Abdul MD
'use strict'
const P = require('../../lib/pack3500.js')

module.exports = {
  name: "changelog",
  command: ["changelog"],
  category: "info",
  emoji: "📝",
  desc: "Abdul MD Version Changelog",
  usage: "",
  run: async (ctx) => {
    return ctx.reply(P.runGuideCard("📝 *ABDUL MD VERSION CHANGELOG*", ["v36: 3,500+ Commands, 3 New Categories, H.264 Baseline GIF Fix", "v35: .vv & .autoview private upload to (You) personal chat", "v34: Strict Owner Lock (923079908206), Referral Premium Gate & Owner Web Menu"], 'ℹ️ Abdul MD Info'))
  }
}
