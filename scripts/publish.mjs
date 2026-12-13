import { execFileSync } from "node:child_process"

function git(args, input) {
  return execFileSync("git", args, {
    cwd: new URL("..", import.meta.url),
    input,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
  }).trim()
}

export function publish(branch, file, data) {
  const blob = git(
    ["hash-object", "-w", "--stdin"],
    `${JSON.stringify(data)}\n`,
  )
  const tree = git(["mktree"], `100644 blob ${blob}\t${file}\n`)
  const commit = git(["commit-tree", tree, "-m", `chore: publish ${file}`])
  git([
    "push",
    "--force",
    "--quiet",
    "origin",
    `${commit}:refs/heads/${branch}`,
  ])
}
