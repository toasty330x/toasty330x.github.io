// Usage: bun run usage
// Scans local Claude Code and OpenCode logs into src/data/ai-usage.json and
// public/ai-usage.json. Nothing leaves this machine except aggregate counts.
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"

const CLAUDE_DIR =
  process.env.CLAUDE_PROJECTS_DIR ?? join(homedir(), ".claude", "projects")
const OPENCODE_DB =
  process.env.OPENCODE_DB ??
  join(homedir(), ".local", "share", "opencode", "opencode.db")
const OUT_FILE = new URL("../src/data/ai-usage.json", import.meta.url)
const PUBLIC_FILE = new URL("../public/ai-usage.json", import.meta.url)

const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
const totalUsage = (usage) =>
  usage.input + usage.output + usage.cacheRead + usage.cacheWrite
const dayKey = (timestamp) => new Date(timestamp).toISOString().slice(0, 10)
const byTokens = (a, b) => b.tokens.total - a.tokens.total

function newTool(id, label) {
  return {
    id,
    label,
    sessions: new Set(),
    days: new Set(),
    messages: 0,
    tokens: emptyUsage(),
    models: new Map(),
    daily: new Map(),
    first: null,
    last: null,
  }
}

function record(tool, { session, timestamp, model, usage }) {
  if (totalUsage(usage) === 0) return

  const day = dayKey(timestamp)
  tool.sessions.add(session)
  tool.days.add(day)
  tool.messages += 1
  tool.tokens.input += usage.input
  tool.tokens.output += usage.output
  tool.tokens.cacheRead += usage.cacheRead
  tool.tokens.cacheWrite += usage.cacheWrite
  tool.daily.set(day, (tool.daily.get(day) ?? 0) + totalUsage(usage))
  if (!tool.first || day < tool.first) tool.first = day
  if (!tool.last || day > tool.last) tool.last = day

  const entry = tool.models.get(model) ?? { messages: 0, tokens: emptyUsage() }
  entry.messages += 1
  entry.tokens.input += usage.input
  entry.tokens.output += usage.output
  entry.tokens.cacheRead += usage.cacheRead
  entry.tokens.cacheWrite += usage.cacheWrite
  tool.models.set(model, entry)
}

function jsonlFiles(dir) {
  if (!existsSync(dir)) return []
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...jsonlFiles(path))
    else if (entry.name.endsWith(".jsonl")) files.push(path)
  }
  return files
}

function scanClaude() {
  const tool = newTool("claude-code", "Claude Code")
  const seen = new Set()

  for (const file of jsonlFiles(CLAUDE_DIR)) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue

      let row
      try {
        row = JSON.parse(line)
      } catch {
        continue
      }
      if (row.type !== "assistant" || !row.message?.usage) continue

      // Claude Code writes one JSONL line per content block, repeating the
      // same message id and usage. Keep the first row per message.
      const id = row.message.id
      if (id) {
        if (seen.has(id)) continue
        seen.add(id)
      }

      const model = row.message.model ?? "unknown"
      if (model === "<synthetic>") continue

      const u = row.message.usage
      record(tool, {
        session: row.sessionId ?? file,
        timestamp: row.timestamp,
        model,
        usage: {
          input: u.input_tokens ?? 0,
          output: u.output_tokens ?? 0,
          cacheRead: u.cache_read_input_tokens ?? 0,
          cacheWrite: u.cache_creation_input_tokens ?? 0,
        },
      })
    }
  }

  return tool
}

function scanOpenCode() {
  const tool = newTool("opencode", "OpenCode")
  if (!existsSync(OPENCODE_DB)) return tool

  let db
  try {
    db = new DatabaseSync(OPENCODE_DB, { readOnly: true })
  } catch {
    db = new DatabaseSync(OPENCODE_DB)
  }

  try {
    const rows = db
      .prepare(
        "select session_id, time_created, data from session_message where type = 'assistant'",
      )
      .all()

    for (const row of rows) {
      let data
      try {
        data = JSON.parse(row.data)
      } catch {
        continue
      }
      if (!data.tokens) continue

      record(tool, {
        session: row.session_id,
        timestamp: data.time?.created ?? row.time_created,
        model: data.model?.id ?? "unknown",
        usage: {
          input: data.tokens.input ?? 0,
          output: data.tokens.output ?? 0,
          cacheRead: data.tokens.cache?.read ?? 0,
          cacheWrite: data.tokens.cache?.write ?? 0,
        },
      })
    }
  } finally {
    db.close()
  }

  return tool
}

const tools = [scanClaude(), scanOpenCode()].filter((tool) => tool.messages > 0)

if (tools.length === 0) {
  console.error("No Claude Code or OpenCode usage found.")
  process.exit(1)
}

const activeDays = new Set()
const models = new Set()
for (const tool of tools) {
  for (const day of tool.days) activeDays.add(day)
  for (const model of tool.models.keys()) models.add(model)
}

const serialized = tools
  .map((tool) => ({
    id: tool.id,
    label: tool.label,
    sessions: tool.sessions.size,
    activeDays: tool.days.size,
    messages: tool.messages,
    first: tool.first,
    last: tool.last,
    tokens: { ...tool.tokens, total: totalUsage(tool.tokens) },
    models: [...tool.models]
      .map(([name, entry]) => ({
        name,
        messages: entry.messages,
        tokens: { ...entry.tokens, total: totalUsage(entry.tokens) },
      }))
      .sort(byTokens),
    daily: [...tool.daily]
      .map(([date, tokens]) => ({ date, tokens }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  }))
  .sort((a, b) => b.tokens.total - a.tokens.total)

const payload = {
  generatedAt: new Date().toISOString(),
  totalTokens: serialized.reduce((sum, tool) => sum + tool.tokens.total, 0),
  first: serialized.map((tool) => tool.first).sort()[0],
  last: serialized
    .map((tool) => tool.last)
    .sort()
    .at(-1),
  totals: {
    sessions: serialized.reduce((sum, tool) => sum + tool.sessions, 0),
    activeDays: activeDays.size,
    messages: serialized.reduce((sum, tool) => sum + tool.messages, 0),
    models: models.size,
  },
  tools: serialized,
}

// Keep the timestamp stable when nothing has been used since the last run, so
// a scheduled publish doesn't create empty commits.
if (existsSync(OUT_FILE)) {
  try {
    const previous = JSON.parse(readFileSync(OUT_FILE, "utf8"))
    if (
      previous.totalTokens === payload.totalTokens &&
      JSON.stringify(previous.tools) === JSON.stringify(payload.tools)
    ) {
      payload.generatedAt = previous.generatedAt
    }
  } catch {
    // A malformed previous file is replaced by this run.
  }
}

mkdirSync(new URL("../src/data/", import.meta.url), { recursive: true })
mkdirSync(new URL("../public/", import.meta.url), { recursive: true })
const json = `${JSON.stringify(payload, null, 2)}\n`
writeFileSync(OUT_FILE, json)
writeFileSync(PUBLIC_FILE, json)

const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
})
for (const tool of serialized) {
  console.log(
    `${tool.label}: ${compact.format(tool.tokens.total)} tokens, ${tool.sessions} sessions, ${tool.activeDays} active days`,
  )
}
console.log(`Wrote ${OUT_FILE.pathname}`)

if (process.argv.includes("--publish")) {
  const files = [OUT_FILE, PUBLIC_FILE].map((file) => fileURLToPath(file))
  execFileSync("git", ["add", "--", ...files], { stdio: "inherit" })
  try {
    execFileSync("git", ["diff", "--cached", "--quiet"])
    console.log("Usage unchanged; nothing to publish.")
  } catch {
    execFileSync(
      "git",
      ["commit", "-m", "chore: update AI usage", "--", ...files],
      { stdio: "inherit" },
    )
    execFileSync("git", ["push", "--set-upstream", "origin", "HEAD"], {
      stdio: "inherit",
    })
  }
}
