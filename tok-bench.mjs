import fs from "node:fs";
const j = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const uses = {}, res = {};
for (const m of j) for (const c of (Array.isArray(m?.message?.content) ? m.message.content : [])) {
  if (c.type === "tool_use" && c.name === "Bash") uses[c.id] = c.input.command;
  if (c.type === "tool_result") res[c.tool_use_id] = [c.is_error, JSON.stringify(c.content).slice(0, 110)];
}
const last = j.find((m) => m.type === "result");
const den = new Set((last?.permission_denials ?? []).map((d) => d.tool_use_id));
for (const [id, cmd] of Object.entries(uses)) console.log(`[probe] ${den.has(id) ? "DENY" : "ok  "} ${JSON.stringify(cmd)}${den.has(id) ? " <- " + res[id]?.[1] : ""}`);
