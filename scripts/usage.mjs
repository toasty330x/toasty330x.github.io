// Usage: npm run usage
// Totals token usage from the local Claude Code and OpenCode logs into
// src/data/ai-usage.json, which the homepage card renders at build time.
// Commit that file to publish new numbers.
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

const CLAUDE_DIR = join(homedir(), ".claude", "projects")
const OPENCODE_DB = join(homedir(), ".local/share/opencode/opencode.db")
const OUT_FILE = new URL("../src/data/ai-usage.json", import.meta.url)
const DAY_MS = 86_400_000
const SPARK_DAYS = 28

const day = (timestamp) => new Date(timestamp).toISOString().slice(0, 10)

function claudeCode() {
  const rows = []
  const seen = new Set()

  for (const name of readdirSync(CLAUDE_DIR, { recursive: true })) {
    if (!name.endsWith(".jsonl")) continue

    const file = join(CLAUDE_DIR, name)
    for (const line of readFileSync(file, "utf8").split("\n")) {
      let row
      try {
        row = JSON.parse(line)
      } catch {
        // Blank lines, and the half-written last line of a live session.
        continue
      }
      if (row.type !== "assistant" || !row.message?.usage) continue

      // Claude Code writes one line per content block, each repeating the
      // message's id and usage, and resumed sessions copy earlier messages.
      const { id, model, usage } = row.message
      if (seen.has(id) || model === "<synthetic>") continue
      seen.add(id)

      rows.push({
        session: row.sessionId,
        day: day(row.timestamp),
        model,
        tokens:
          (usage.input_tokens ?? 0) +
          (usage.output_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0) +
          (usage.cache_creation_input_tokens ?? 0),
      })
    }
  }
  return rows
}

function openCode() {
  const db = new DatabaseSync(OPENCODE_DB, { readOnly: true })
  const messages = db
    .prepare(
      "select session_id, time_created, data from session_message where type = 'assistant'",
    )
    .all()
  db.close()

  return messages.map((message) => {
    const { model, tokens } = JSON.parse(message.data)
    return {
      session: message.session_id,
      day: day(message.time_created),
      model: model?.id,
      tokens:
        (tokens?.input ?? 0) +
        (tokens?.output ?? 0) +
        (tokens?.cache?.read ?? 0) +
        (tokens?.cache?.write ?? 0),
    }
  })
}

const count = (rows, key) => new Set(rows.map((row) => row[key])).size
const summarize = (rows) => ({
  tokens: rows.reduce((sum, row) => sum + row.tokens, 0),
  sessions: count(rows, "session"),
  activeDays: count(rows, "day"),
})

const tools = [
  { id: "claude", label: "Claude Code", rows: claudeCode() },
  { id: "opencode", label: "OpenCode", rows: openCode() },
].map((tool) => ({ ...tool, rows: tool.rows.filter((row) => row.tokens > 0) }))
const rows = tools.flatMap((tool) => tool.rows)
const activeDays = rows.map((row) => row.day).sort()

const today = Date.parse(day(Date.now()))
const days = Array.from({ length: SPARK_DAYS }, (_, i) =>
  day(today - (SPARK_DAYS - 1 - i) * DAY_MS),
)
const tokensOn = (rows, date) =>
  rows.reduce((sum, row) => sum + (row.day === date ? row.tokens : 0), 0)

const usage = {
  generatedAt: new Date().toISOString(),
  ...summarize(rows),
  models: count(rows, "model"),
  first: activeDays[0],
  last: activeDays.at(-1),
  // The chart's dates; each tool's `daily` lines up with them.
  days,
  tools: tools
    .map(({ id, label, rows }) => ({
      id,
      label,
      ...summarize(rows),
      daily: days.map((date) => tokensOn(rows, date)),
    }))
    .sort((a, b) => b.tokens - a.tokens),
}

writeFileSync(OUT_FILE, `${JSON.stringify(usage, null, 2)}\n`)
console.log(
  `${usage.tokens.toLocaleString("en-US")} tokens across ${usage.sessions} sessions`,
)
