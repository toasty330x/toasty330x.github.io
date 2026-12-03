// Usage: CLAUDE_OAUTH_TOKEN=... bun run scripts/claude-usage.mjs
// Fetches live Claude plan usage into public/claude-usage.json. The GitHub
// Action publishes the result to the `usage-data` branch, so refreshing it
// never redeploys the site.
import { mkdirSync, writeFileSync } from "node:fs"

const token = process.env.CLAUDE_OAUTH_TOKEN
if (!token) {
  console.error("CLAUDE_OAUTH_TOKEN is not set.")
  process.exit(1)
}

const response = await fetch("https://api.anthropic.com/api/oauth/usage", {
  headers: {
    authorization: `Bearer ${token}`,
    "anthropic-beta": "oauth-2025-04-20",
  },
})
if (!response.ok) {
  console.error(
    `Usage request failed: ${response.status} ${response.statusText}`,
  )
  console.error(await response.text())
  process.exit(1)
}

const data = await response.json()
const limits = Array.isArray(data.limits) ? data.limits : []
const findLimit = (kind) => limits.find((limit) => limit.kind === kind)
const percent = (limit) => limit?.percent_precise ?? limit?.percent ?? null

const session = findLimit("session")
const weekly = findLimit("weekly_all")
const scoped = limits.filter(
  (limit) => limit.kind === "weekly_scoped" && limit.scope?.model?.display_name,
)

const payload = {
  generatedAt: new Date().toISOString(),
  session: session
    ? { percent: percent(session), resetsAt: session.resets_at }
    : null,
  weekly: weekly
    ? { percent: percent(weekly), resetsAt: weekly.resets_at }
    : null,
  scoped: scoped.map((limit) => ({
    name: limit.scope.model.display_name,
    percent: percent(limit),
    resetsAt: limit.resets_at,
  })),
}

mkdirSync(new URL("../public/", import.meta.url), { recursive: true })
writeFileSync(
  new URL("../public/claude-usage.json", import.meta.url),
  `${JSON.stringify(payload, null, 2)}\n`,
)

const fmt = (value) => (value === null ? "?" : `${value.toFixed(1)}%`)
console.log(
  `Claude usage: 5h ${fmt(payload.session?.percent)}, weekly ${fmt(payload.weekly?.percent)}`,
)
