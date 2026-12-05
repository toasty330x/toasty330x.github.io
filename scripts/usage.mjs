import { execFileSync } from "node:child_process"
import { readFileSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

const CLAUDE_DIR = join(homedir(), ".claude", "projects")
const OPENCODE_DB = join(homedir(), ".local/share/opencode/opencode.db")
const BRANCH = "usage-tokens"
const DAY_MS = 86_400_000
const WINDOW_DAYS = 28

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
        continue
      }
      if (row.type !== "assistant" || !row.message?.usage) continue

      const { id, model, usage } = row.message
      if (seen.has(id) || model === "<synthetic>") continue
      seen.add(id)

      rows.push({
        tool: "claude",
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
      tool: "opencode",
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

const ids = new Map()
function anonymous(name) {
  if (!ids.has(name)) ids.set(name, ids.size)
  return ids.get(name)
}

const since = day(Date.now() - (WINDOW_DAYS - 1) * DAY_MS)
const totals = new Map()
for (const row of [...claudeCode(), ...openCode()]) {
  if (row.tokens === 0 || row.day < since) continue

  const session = anonymous(row.session)
  const model = anonymous(row.model)
  const key = `${row.day} ${row.tool} ${session} ${model}`
  const total = totals.get(key) ?? { ...row, session, model, tokens: 0 }
  total.tokens += row.tokens
  totals.set(key, total)
}

const usage = {
  generatedAt: new Date().toISOString(),
  rows: [...totals.values()].sort((a, b) => a.day.localeCompare(b.day)),
}

function git(args, input) {
  return execFileSync("git", args, {
    cwd: new URL("..", import.meta.url),
    input,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
  }).trim()
}

const blob = git(["hash-object", "-w", "--stdin"], `${JSON.stringify(usage)}\n`)
const tree = git(["mktree"], `100644 blob ${blob}\tusage.json\n`)
const commit = git(["commit-tree", tree, "-m", "chore: publish usage"])
git(["push", "--force", "--quiet", "origin", `${commit}:refs/heads/${BRANCH}`])

console.log(`published ${usage.rows.length} rows since ${since}`)
