// run.json의 검수를 Codex로 돌린다. 로그인은 하나라 이 자리 하나에서 몇 개씩 같이. PR·댓글 없음.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const T = process.env.RUNNER_TEMP, run = JSON.parse(fs.readFileSync("run.json", "utf8")), { readLimits } = await import(path.join(T, "orch/codex-limits.mjs"));
const env = { ...process.env }; for (const k of ["CODEX_AUTH_KEY", "BOT_PAT", "GITHUB_TOKEN", "READ_TOKEN"]) delete env[k];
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
const cards = Object.fromEntries(items.filter((x) => x.eng).map((x) => [x.k, JSON.parse(fs.readFileSync(`cards/${x.k}.json`, "utf8"))]));   // 카드 글
const states = Object.fromEntries(items.filter((x) => x.eng && fs.existsSync(`states/${x.k}.json`)).map((x) => [x.k, JSON.parse(fs.readFileSync(`states/${x.k}.json`, "utf8"))]));   // 카드의 상태: 더한 예, 앞서 돌아온 것, 만든 AI가 적은 것
for (const f of ["states", "cases", "planted", "reads", "cards", "made"]) fs.rmSync(f, { recursive: true, force: true });
async function review(x) {
  if (x.bad) return;
  if (x.eng) return real(x);
  const w = path.join(x.dir, "w"), out = path.join(x.dir, "verdict.json");
  const p = fs.existsSync(path.join(x.dir, "prompt.md")) ? { status: 0 } : spawnSync(process.execPath, [path.join(x.dir, "one/oneshot.mjs"), "prompt", x.b ? "compare" : "review"], { cwd: w, encoding: "utf8", env: { ...env, RUNNER_TEMP: x.dir, ONE_BASE: "base", CMP: "./table.txt" } });
  if (p.status) return say("결과", { ...x, dir: undefined, error: p.stderr.slice(-300) });
  const r = await exec(w, out, `${fs.readFileSync(path.join(x.dir, "prompt.md"), "utf8")}\n\n판정은 파일로 쓰지 않는다. 마지막 답 하나로 위 JSON(verdict, summary, findings)만 낸다.`, x);
  let v = null; try { v = JSON.parse(fs.readFileSync(out, "utf8")); } catch { /* 판정 없음 */ }
  say("결과", { k: x.k, b: !!x.b, m: x.m, e: x.e, ...r, verdict: v });
}
/** 진짜 엔진의 검수 자리(main.mjs review)를 그대로 돌린다. GitHub만 흉내. */
async function real(x) {
  const w = path.join(x.dir, "w"), eng = path.join(x.dir, "eng"), git = (...a) => spawnSync("git", a, { cwd: a[0] === "init" ? x.dir : a[0] === "update-ref" ? w : eng, encoding: "utf8" });
  git("init", "-q", eng); git("fetch", "-q", "--depth", "1", "https://github.com/jonghee1998/ai-orchestrator.git", x.eng); git("checkout", "-q", "FETCH_HEAD", "--", "engine"); git("update-ref", "refs/remotes/origin/main", "refs/remotes/origin/base");
  const { newState, render } = await import(path.join(eng, "engine/state.mjs")), c = cards[x.k], me = { login: "me" }, hub = path.join(x.dir, "hub.json"), tmp = path.join(x.dir, "tmp"), t = Date.now();
  fs.mkdirSync(tmp); fs.writeFileSync(hub, JSON.stringify({ issue: { number: 1, title: c.title, body: c.body, state: "open", user: me }, labels: ["orch:run"], comments: [{ id: 1, user: me, body: render({ ...newState(t), phase: "check", sha: "x", code: "x", answers: { see: false, do: true, store: false, risk: false }, done: { examples: [] }, ...states[x.k] }) }], log: [] }));
  const r = spawnSync(process.execPath, ["--import", path.join(eng, "engine/test/hub.mjs"), path.join(eng, "engine/main.mjs"), "review"], { cwd: w, encoding: "utf8", env: { ...env, GITHUB_ACTIONS: "", FAKE_HUB: hub, ISSUE: "1", WHO: "1", READ_TOKEN: "x", RUNNER_TEMP: tmp, GITHUB_REPOSITORY: "me/r", GITHUB_REPOSITORY_OWNER: "me", GITHUB_API_URL: "https://api.github.com" } });
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(tmp, "out", f), "utf8")); } catch { return null; } };
  say("결과", { k: x.k, eng: x.eng, code: r.status, seconds: Math.round((Date.now() - t) / 1000), end: (r.stdout + r.stderr).split("\n").filter((l) => /끝 코드|이어받음|Error/.test(l)), spent: read("spent-1.json"), verdict: (read("result.json") ?? {}).verdict, looked: r.stdout.split("\n").filter((l) => l.startsWith("[검수]") || l.startsWith("[codex]")) });
}
// 하나씩만 돌린다. 시작하기 전에 남은 양을 읽고, 이 검수가 쓸 양(est, 5시간 %)까지 더해 상한을 넘으면 거기서 끝낸다. 실제 일이 도는 동안은 기다린다.
const REPOS = ["ai-orchestrator", "Quant-Auto-Trade", "ai-teaching", "Personal-dashboard"], five = run.five ?? 60, week = run.week ?? 70;
const busy = async () => (await Promise.all(REPOS.map((r) => fetch(`https://api.github.com/repos/jonghee1998/${r}/actions/workflows/orch.yml/runs?per_page=15`, { headers: { authorization: `Bearer ${process.env.READ_TOKEN}` } }).then((x) => x.json()).then((x) => x.workflow_runs.some((w) => w.status !== "completed" && w.display_title.startsWith("card #")), () => false)))).some(Boolean);
for (const x of items) {
  for (let i = 0; i < 25 && await busy(); i++) { if (!i) console.log("[기다림] 실제 일이 돌고 있음"); await new Promise((r) => setTimeout(r, 60_000)); }
  const l = await limits(`앞 ${x.k}`), a = l?.fiveHour?.pct, w = l?.weekly?.pct;
  if (!(a + x.est <= five) || !(w + x.est * 0.17 <= week)) { console.log(`[멈춤] ${x.k} 앞: 5시간 ${a}% + ${x.est}% / 주간 ${w}%, 상한 ${five}%·${week}%`); break; }
  await review(x);
}
await limits("끝");
