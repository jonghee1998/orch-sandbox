import fs from "node:fs";
const j = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const uses = {}, res = {};
for (const m of j) for (const c of (Array.isArray(m?.message?.content) ? m.message.content : [])) {
  if (c.type === "tool_use" && c.name === "Bash") uses[c.id] = c.input.command;
  if (c.type === "tool_result") res[c.tool_use_id] = [c.is_error, JSON.stringify(c.content).slice(0, 400)];
}
const last = j.find((m) => m.type === "result");
const den = new Set((last?.permission_denials ?? []).map((d) => d.tool_use_id));
const init = j.find((m) => m.type === "system" && m.subtype === "init"); console.log("[probe] init " + JSON.stringify({ mode: init?.permissionMode, v: init?.claude_code_version, tools: init?.tools }));
console.log("[probe] denials " + JSON.stringify((last?.permission_denials ?? []).map((d) => [d.tool_name, d.tool_input?.command ?? d.tool_input?.file_path ?? "", res[d.tool_use_id]?.[1]])).slice(0, 3000));
for (const [id, cmd] of Object.entries(uses)) console.log(`[probe] ${res[id]?.[0] ? "ERR " : "ok  "} ${JSON.stringify(cmd)}${res[id]?.[0] ? " <- " + res[id][1] : ""}`);
