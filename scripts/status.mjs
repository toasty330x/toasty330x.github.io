import { publish } from "./publish.mjs"

const [text, emoji] = process.argv.slice(2)
if (!text) {
  console.error('Usage: npm run status "status text" [emoji]')
  process.exit(1)
}

publish("status", "status.json", {
  text,
  emoji,
  date: new Date().toISOString(),
})
console.log("published status")
