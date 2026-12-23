import fs from "node:fs";
const a = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); const seen = new Set();
for (const e of a) {
  if (e.type === "system" && e.subtype === "init") console.log("INIT", JSON.stringify({ t: e.tools, sk: e.skills, agents: e.agents }));
  if (e.type === "assistant" && !seen.has(e.message.id)) { seen.add(e.message.id); console.log("REQ", e.parent_tool_use_id ? "SUB" : "", JSON.stringify([e.message.usage.cache_creation_input_tokens, e.message.usage.cache_read_input_tokens, e.message.usage.cache_creation]), (e.message.content ?? []).map((c) => c.name ?? c.type).join()); }
  if (e.type === "result") console.log("RES", JSON.stringify({ turns: e.num_turns, u: e.usage, mu: e.modelUsage, d: e.permission_denials }));
}
