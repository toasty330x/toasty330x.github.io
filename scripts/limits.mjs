// Usage: CLAUDE_OAUTH_TOKEN=... OPENCODE_API_KEY=... node scripts/limits.mjs > limits.json
// Prints how much of each coding plan's rate limits is used, for the homepage
// card. A plan whose key isn't set is left out.
const { CLAUDE_OAUTH_TOKEN, OPENCODE_API_KEY } = process.env

// A `claude setup-token` credential can't read Claude's usage endpoint (it
// lacks the user:profile scope), but every inference response reports the same
// numbers in its rate-limit headers, a 429 included. So this sends a one-token
// request and reads those.
async function claude() {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      authorization: `Bearer ${CLAUDE_OAUTH_TOKEN}`,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "oauth-2025-04-20",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5",
      max_tokens: 1,
      messages: [{ role: "user", content: "hi" }],
    }),
  })

  const limit = (window) => {
    const header = (name) =>
      response.headers.get(`anthropic-ratelimit-unified-${window}-${name}`)
    const used = header("utilization")
    const reset = header("reset")
    if (!used || !reset) return null

    return {
      percent: Math.round(Number(used) * 100),
      resetsAt: new Date(Number(reset) * 1000).toISOString(),
    }
  }

  const limits = { "5h": limit("5h"), weekly: limit("7d") }
  if (!limits["5h"] && !limits.weekly) {
    throw new Error(
      `Claude: no rate-limit headers on a ${response.status}: ${await response.text()}`,
    )
  }
  return limits
}

// See the Usage section of https://opencode.ai/docs/go
async function openCodeGo() {
  const response = await fetch("https://opencode.ai/inference/go/v1/usage", {
    headers: { authorization: `Bearer ${OPENCODE_API_KEY}` },
  })
  if (!response.ok) {
    throw new Error(`OpenCode Go: ${response.status} ${await response.text()}`)
  }

  const { rolling, weekly, monthly } = (await response.json()).usage
  return { "5h": rolling, weekly, monthly }
}

const plans = {}
if (CLAUDE_OAUTH_TOKEN) plans.claude = await claude()
if (OPENCODE_API_KEY) plans.opencode = await openCodeGo()
if (Object.keys(plans).length === 0) throw new Error("No plan keys are set.")

console.log(
  JSON.stringify({ generatedAt: new Date().toISOString(), plans }, null, 2),
)
