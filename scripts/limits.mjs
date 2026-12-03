const { CLAUDE_OAUTH_TOKEN, OPENCODE_API_KEY } = process.env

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
