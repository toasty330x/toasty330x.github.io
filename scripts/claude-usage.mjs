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

const percent = (value) => (value == null ? null : Number(value) * 100)
const resetsAt = (value) =>
  value ? new Date(Number(value) * 1000).toISOString() : null

async function fromUsageEndpoint() {
  const response = await fetch("https://api.anthropic.com/api/oauth/usage", {
    headers: {
      authorization: `Bearer ${token}`,
      "anthropic-beta": "oauth-2025-04-20",
    },
  })
  if (response.status === 403 || response.status === 429) return null
  if (!response.ok) {
    console.error(`Usage request failed: ${response.status}`)
    console.error(await response.text())
    process.exit(1)
  }

  const data = await response.json()
  const limits = Array.isArray(data.limits) ? data.limits : []
  const findLimit = (kind) => limits.find((limit) => limit.kind === kind)
  const limitPercent = (limit) =>
    limit?.percent_precise ?? limit?.percent ?? null
  const session = findLimit("session")
  const weekly = findLimit("weekly_all")
  const scoped = limits.filter(
    (limit) =>
      limit.kind === "weekly_scoped" && limit.scope?.model?.display_name,
  )

  return {
    generatedAt: new Date().toISOString(),
    session: session
      ? { percent: limitPercent(session), resetsAt: session.resets_at }
      : null,
    weekly: weekly
      ? { percent: limitPercent(weekly), resetsAt: weekly.resets_at }
      : null,
    scoped: scoped.map((limit) => ({
      name: limit.scope.model.display_name,
      percent: limitPercent(limit),
      resetsAt: limit.resets_at,
    })),
  }
}

// Long-lived `claude setup-token` credentials only have user:inference, so the
// usage endpoint rejects them. Every inference response still carries the
// unified rate-limit headers, so spend one token to read those instead.
async function fromInferenceProbe() {
  const models = ["claude-haiku-4-5", "claude-fable-5-2"]
  for (const model of models) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "oauth-2025-04-20",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1,
        messages: [{ role: "user", content: "hi" }],
      }),
    })

    const fiveHour = response.headers.get(
      "anthropic-ratelimit-unified-5h-utilization",
    )
    const weekly = response.headers.get(
      "anthropic-ratelimit-unified-7d-utilization",
    )
    if (fiveHour || weekly) {
      return {
        generatedAt: new Date().toISOString(),
        session: fiveHour
          ? {
              percent: percent(fiveHour),
              resetsAt: resetsAt(
                response.headers.get("anthropic-ratelimit-unified-5h-reset"),
              ),
            }
          : null,
        weekly: weekly
          ? {
              percent: percent(weekly),
              resetsAt: resetsAt(
                response.headers.get("anthropic-ratelimit-unified-7d-reset"),
              ),
            }
          : null,
        scoped: [],
      }
    }

    if (response.status !== 429) {
      console.error(`Inference probe failed: ${response.status} ${model}`)
      console.error(await response.text())
    }
  }
  process.exit(1)
}

const payload = (await fromUsageEndpoint()) ?? (await fromInferenceProbe())

mkdirSync(new URL("../public/", import.meta.url), { recursive: true })
writeFileSync(
  new URL("../public/claude-usage.json", import.meta.url),
  `${JSON.stringify(payload, null, 2)}\n`,
)

const fmt = (value) => (value == null ? "?" : `${value.toFixed(1)}%`)
console.log(
  `Claude usage: 5h ${fmt(payload.session?.percent)}, weekly ${fmt(payload.weekly?.percent)}`,
)
