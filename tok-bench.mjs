import { spawnSync } from "node:child_process";
const V = process.env.V, env = { ...process.env };
const args = ["-p", `(${process.env.GITHUB_RUN_ID}-${V}) docs/ORCH_MANUAL.md 와 CLAUDE.md 를 Read 로 하나씩 차례로 읽고, git log -3 을 Bash 로 본 뒤, 한 문장으로 요약해라.`, "--model", "claude-opus-5-6", "--output-format", "stream-json", "--verbose", "--max-turns", "12", "--allowedTools", "Read,Glob,Grep,Bash(git log:*)"];
if (V !== "base") env.CLAUDE_CODE_PROMPT_CACHE_TTL = "5m";
if (V === "tools" || V === "slim") args.push("--tools", "Read,Glob,Grep,Write,Edit,Bash");
if (V === "slim") { env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS = "1"; env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1"; env.CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS = "1"; }
const r = spawnSync(process.env.HOME + "/.local/bin/claude", args, { env, encoding: "utf8", maxBuffer: 1e9 });
const seen = new Set();
for (const l of r.stdout.split("\n")) {
  let e; try { e = JSON.parse(l); } catch { continue; }
  if (e.type === "system" && e.subtype === "init") console.log("INIT", JSON.stringify({ tools: e.tools?.length, t: e.tools, skills: e.skills?.length, sk: e.skills, agents: e.agents, cmds: e.slash_commands?.length, mcp: e.mcp_servers }));
  if (e.type === "assistant" && !seen.has(e.message.id)) { seen.add(e.message.id); console.log("REQ", JSON.stringify(e.message.usage)); }
  if (e.type === "rate_limit_event") console.log("RL", JSON.stringify(e.rate_limit_info));
  if (e.type === "result") console.log("RES", JSON.stringify({ turns: e.num_turns, cost: e.total_cost_usd, usage: e.usage, mu: e.modelUsage }));
}
if (r.status) console.log("ERR", r.status, r.stderr.slice(0, 500));
