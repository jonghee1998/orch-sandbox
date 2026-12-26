// run.json의 검수를 Codex로 돌린다. 로그인은 하나라 이 자리 하나에서 몇 개씩 같이. PR·댓글 없음.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const T = process.env.RUNNER_TEMP, run = JSON.parse(fs.readFileSync("run.json", "utf8")), { readLimits } = await import(path.join(T, "orch/codex-limits.mjs"));
const env = { ...process.env }; for (const k of ["CODEX_AUTH_KEY", "BOT_PAT", "GITHUB_TOKEN"]) delete env[k];
const say = (k, v) => console.log(`[${k}] ${JSON.stringify(v)}`), limits = async (k) => { const l = await readLimits().catch((e) => ({ error: e.message })); say(k, l); return l; };
/** app-server에 한 번 묻는다. */
const rpc = (method, params = {}) => new Promise((ok) => {
  const p = spawn("codex", ["app-server"], { env, stdio: ["pipe", "pipe", "ignore"] }), send = (m) => p.stdin.write(`${JSON.stringify(m)}\n`), end = (v) => { clearTimeout(t); p.kill(); ok(v); }, t = setTimeout(() => end({ error: "시간 넘음" }), 45_000);
  let buf = ""; p.on("error", (e) => end({ error: e.message }));
  p.stdout.on("data", (d) => { buf += d; for (let i; (i = buf.indexOf("\n")) >= 0;) { let m; try { m = JSON.parse(buf.slice(0, i)); } catch { /* 빈 줄 */ } buf = buf.slice(i + 1); if (m?.id === 0) { send({ method: "initialized" }); send({ id: 1, method, params }); } else if (m?.id === 1) end(m.result ?? { error: m.error?.message }); } });
  send({ id: 0, method: "initialize", params: { clientInfo: { name: "bench", title: "bench", version: "1" } } });
});
const schema = path.join(T, "schema.json"), obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
fs.writeFileSync(schema, JSON.stringify(obj({ verdict: { type: "string", enum: ["PASS", "FAIL"] }, summary: { type: "string" }, findings: { type: "array", items: obj({ path: { type: "string" }, line: { type: ["integer", "null"] }, body: { type: "string" } }) } })));
const exec = (cwd, out, prompt, x) => new Promise((ok) => {
  const { m, e } = x, t = Date.now(), args = ["exec", "--json", "-s", "workspace-write", "--skip-git-repo-check", ...(m ? ["-m", m] : []), ...(e ? ["-c", `model_reasoning_effort="${e}"`] : []), "--output-schema", schema, "-o", out, "-"];
  const p = spawn("codex", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] }), kill = setTimeout(() => p.kill("SIGKILL"), (x.minutes ?? run.minutes ?? 20) * 60_000); let text = "", err = "";
  p.stdin.end(prompt); p.stdout.on("data", (d) => { text += d; }); p.stderr.on("data", (d) => { err += d; });
  p.on("close", (code) => {
    clearTimeout(kill); const ev = text.split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    ok({ code, seconds: Math.round((Date.now() - t) / 1000), usage: ev.filter((x) => x.usage).at(-1)?.usage, commands: ev.filter((x) => x.type === "item.completed" && x.item?.type === "command_execution").length, error: code ? ((ev.filter((x) => x.type === "error" || x.error).map((x) => x.message ?? x.error?.message).at(-1)) ?? err.slice(-300)) : undefined });
  });
});
say("판", spawnSync("codex", ["--version"], { encoding: "utf8" }).stdout.trim());
await limits("한도 전");
if (run.probe) {
  const l = await rpc("model/list", { includeHidden: true }); say("모델", l.error ? l : (l.data ?? l.items ?? l).map?.((x) => ({ id: x.id, model: x.model, name: x.displayName, about: x.description, hidden: x.hidden, efforts: x.supportedReasoningEfforts?.map((y) => y.reasoningEffort ?? y), default: x.defaultReasoningEffort, isDefault: x.isDefault })) ?? l);
  const d = path.join(T, "probe"); fs.mkdirSync(d); fs.writeFileSync(path.join(d, "a.mjs"), "export const add = (a, b) => a - b;   // 두 수를 더한다\n");
  say("작은 것", { ...await exec(d, path.join(d, "out.json"), "a.mjs를 읽고 주석과 코드가 다르면 FAIL, 같으면 PASS로 답한다.", run.probe), answer: fs.existsSync(path.join(d, "out.json")) ? JSON.parse(fs.readFileSync(path.join(d, "out.json"), "utf8")) : null });
}
const items = (run.items ?? []).map((x, i) => ({ ...x, i, dir: path.join(T, `i${i}`) }));
for (const x of items) { const r = spawnSync("bash", ["prep.sh", x.k, x.dir], { encoding: "utf8" }); say("준비", { k: x.k, code: r.status, out: (r.stdout + r.stderr).trim().slice(-200) }); x.bad = r.status !== 0; }
for (const f of ["cases", "planted", "reads"]) fs.rmSync(f, { recursive: true, force: true });
async function review(x) {
  if (x.bad) return;
  const w = path.join(x.dir, "w"), out = path.join(x.dir, "verdict.json");
  const p = fs.existsSync(path.join(x.dir, "prompt.md")) ? { status: 0 } : spawnSync(process.execPath, [path.join(x.dir, "one/oneshot.mjs"), "prompt", x.b ? "compare" : "review"], { cwd: w, encoding: "utf8", env: { ...env, RUNNER_TEMP: x.dir, ONE_BASE: "base", CMP: "./table.txt" } });
  if (p.status) return say("결과", { ...x, dir: undefined, error: p.stderr.slice(-300) });
  const r = await exec(w, out, `${fs.readFileSync(path.join(x.dir, "prompt.md"), "utf8")}\n\n판정은 파일로 쓰지 않는다. 마지막 답 하나로 위 JSON(verdict, summary, findings)만 낸다.`, x);
  let v = null; try { v = JSON.parse(fs.readFileSync(out, "utf8")); } catch { /* 판정 없음 */ }
  say("결과", { k: x.k, b: !!x.b, m: x.m, e: x.e, ...r, verdict: v });
}
// 무리(g)마다 한도를 읽어 모델마다 얼마나 쓰는지 가르고, 5시간 한도가 stop%에 닿으면 남은 무리는 안 돈다.
for (const g of [...new Set(items.map((x) => x.g ?? 0))]) {
  const line = items.filter((x) => (x.g ?? 0) === g), many = async () => { for (let x; (x = line.shift());) await review(x); };
  await Promise.all(Array.from({ length: run.together ?? 1 }, many));
  const l = await limits(`한도 뒤 ${g}`); if (l?.fiveHour?.pct >= (run.stop ?? 80)) { console.log(`[멈춤] ${g} 뒤 ${l.fiveHour.pct}%`); break; }
}
