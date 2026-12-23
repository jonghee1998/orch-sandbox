import fs from "node:fs";
const j = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const lab = {}, size = {}, reqs = new Map(); let agents = 0;
for (const m of j) for (const c of (Array.isArray(m?.message?.content) ? m.message.content : [])) {
  if (m.type === "assistant" && m.message.id) reqs.set(m.message.id, m.message.usage);
  if (c.type === "tool_use") { lab[c.id] = c.name + " " + String(c.input.file_path ?? c.input.command ?? c.input.pattern ?? "").replace(/\s+/g, " ").slice(0, 110) + (c.input.offset ? ` @${c.input.offset}+${c.input.limit}` : ""); if (/Task|Agent/.test(c.name)) agents++; }
  if (c.type === "tool_result") size[c.tool_use_id] = typeof c.content === "string" ? c.content.length : (c.content ?? []).reduce((a, x) => a + (x.text?.length ?? 0), 0);
}
const r = j.findLast((m) => m.type === "result");
console.log("[probe] " + JSON.stringify({ turns: r?.num_turns, reqs: reqs.size, agents, calls: Object.keys(lab).length, usd: r?.total_cost_usd, sec: Math.round((r?.duration_ms ?? 0) / 1000), usage: r?.usage && { cr: r.usage.cache_read_input_tokens, cw: r.usage.cache_creation_input_tokens, out: r.usage.output_tokens }, model: r?.modelUsage, denied: (r?.permission_denials ?? []).map((d) => [d.tool_name, String(d.tool_input?.command ?? d.tool_input?.file_path ?? "").slice(0, 200), size[d.tool_use_id]]) }));
for (const [id, l] of Object.entries(lab).sort((a, b) => (size[b[0]] ?? 0) - (size[a[0]] ?? 0)).slice(0, 22)) console.log(`[probe] ${size[id]} ${l}`);
