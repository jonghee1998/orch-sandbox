// 만들기 자리만 진짜 엔진(main.mjs make)으로 돌려 두 엔진을 비교한다. GitHub는 흉내, Claude는 진짜. 이 갈래의 workflow가 주는 열두 자리 가운데 열을 쓴다.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const [, , eng, name, who] = process.argv, T = process.env.RUNNER_TEMP, plan = JSON.parse(fs.readFileSync("make.json", "utf8"));
const slot = JSON.parse(fs.readFileSync("run.json", "utf8")).indexOf(name) * 3 + ["1", "2", "[1,2]"].indexOf(who), x = plan.items[slot];
if (!x) { console.log("쉬는 자리"); process.exit(0); }
const how = x.how, git = (d, ...a) => execFileSync("git", ["-C", d, ...a], { encoding: "utf8" }).trim(), w = path.join(T, "make"), bin = path.join(T, "bin"), times = path.join(T, "times.jsonl");
git(eng, "fetch", "-q", "https://github.com/jonghee1998/ai-orchestrator.git", "improve", "own-helper"); git(eng, "fetch", "-q", "https://github.com/jonghee1998/ai-orchestrator.git", x.eng); git(eng, "checkout", "-q", x.eng);
execFileSync("git", ["clone", "-q", `https://github.com/jonghee1998/${x.repo}.git`, w]); git(w, "checkout", "-q", "--detach", x.base);
if (x.pre) { git(w, "apply", "--index", path.resolve(`pre/${x.pre}.patch`)); git(w, "-c", "user.name=o", "-c", "user.email=o@x", "commit", "-qm", "앞 카드"); }
const given = `cases/state-${x.card}.json`, old = x.round > 1 ? JSON.parse(fs.readFileSync(given, "utf8")) : null;
if (old) {   // 돌아온 것: 앞서 낸 것이 갈래에 있는 저장소를 흉내 낸다. 상태도 진짜 엔진이 적는 모양 그대로
  const o = path.join(T, "origin.git"), me = ["-c", "user.name=o", "-c", "user.email=o@x"]; execFileSync("git", ["init", "-q", "--bare", o]); const at = git(w, "rev-parse", "HEAD");
  git(w, "apply", "--index", path.resolve(`pre/prev-${x.card}.patch`)); git(w, ...me, "commit", "-qm", "앞서 낸 것"); old.sha = old.code = git(w, "rev-parse", "HEAD"); old.fails.at(-1).sha = old.sha;
  git(w, "push", "-q", o, "HEAD:refs/heads/orch/card-1"); git(w, "checkout", "-q", "--detach", at); git(w, "remote", "set-url", "origin", o);
}
if (x.py) { const r = spawnSync("bash", ["-c", "set -o pipefail; P=$(ls -d /opt/hostedtoolcache/Python/3.12.*/x64/bin/python3 | tail -1); ${P:-python3} -m venv ~/.venv-b && ~/.venv-b/bin/pip install -q -r requirements.txt pytest 2>&1 | tail -2"], { cwd: w, stdio: "inherit" }); process.env.PATH = `${process.env.HOME}/.venv-b/bin:${process.env.PATH}`; if (r.status) console.log("pip 실패"); }
// 진짜 claude를 부르면서, 말하는 시간과 도구가 도는 시간만 따로 적는다. 명령의 내용은 종류만 남긴다.
fs.mkdirSync(bin); const real = execFileSync("bash", ["-c", "command -v claude"], { encoding: "utf8" }).trim();
fs.writeFileSync(path.join(bin, "claude"), `#!${process.execPath}
const { spawn } = require("child_process"), fs = require("fs"), p = spawn(${JSON.stringify(real)}, process.argv.slice(2), { stdio: ["inherit", "pipe", "inherit"] }); let buf = "";
const kind = (c) => /tests\\.mjs/.test(c) ? "시험 도구" : /pytest|node --test/.test(c) ? "시험 직접" : /^\\s*(python3?|node)\\b|<<|&& (python3?|node) /.test(c) ? "짧은 프로그램" : /\\bgit\\b/.test(c) ? "git" : "읽기";
p.stdout.on("data", (d) => { process.stdout.write(d); buf += d; for (let i; (i = buf.indexOf("\\n")) >= 0;) { let e; try { e = JSON.parse(buf.slice(0, i)); } catch {} buf = buf.slice(i + 1); if (!e) continue;
  for (const b of Array.isArray(e.message?.content) ? e.message.content : []) { if (b.type === "tool_use") fs.appendFileSync(${JSON.stringify(times)}, JSON.stringify({ t: Date.now(), id: b.id, tool: b.name, kind: b.name === "Bash" ? kind(b.input?.command ?? "") : b.name, size: JSON.stringify(b.input ?? {}).length }) + "\\n"); if (b.type === "tool_result") fs.appendFileSync(${JSON.stringify(times)}, JSON.stringify({ t: Date.now(), done: b.tool_use_id }) + "\\n"); }
  const u = e.type === "assistant" && !e.parent_tool_use_id && e.message?.usage; if (u) fs.appendFileSync(${JSON.stringify(times)}, JSON.stringify({ u: [e.message.id, u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens] }) + "\\n"); if (e.type === "result" && e.usage) fs.appendFileSync(${JSON.stringify(times)}, JSON.stringify({ all: [e.usage.input_tokens, e.usage.output_tokens, e.usage.cache_read_input_tokens, e.usage.cache_creation_input_tokens, e.num_turns, e.duration_ms] }) + "\\n");
  if (e.type === "result" || e.type === "system") fs.appendFileSync(${JSON.stringify(times)}, JSON.stringify({ t: Date.now(), mark: e.type }) + "\\n"); } });
p.on("close", (c) => process.exit(c ?? 1)); for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => p.kill(s));
`, { mode: 0o755 }); process.env.PATH = `${bin}:${process.env.PATH}`;
const { newState, render } = await import(path.resolve(eng, "engine/state.mjs")), card = JSON.parse(fs.readFileSync(`cases/card-${x.card}.json`, "utf8")), me = { login: "me" }, hub = path.join(T, "hub.json");
fs.writeFileSync(hub, JSON.stringify({ issue: { number: 1, title: card.title, body: card.body, state: "open", user: me }, labels: ["orch:run"], comments: [{ id: 1, user: me, body: render({ ...newState(Date.now()), ...old }) }], log: [] }));
const t = Date.now(), env = { ...process.env, FAKE_HUB: hub, ISSUE: "1", READ_TOKEN: "x", GITHUB_REPOSITORY: "me/r", GITHUB_REPOSITORY_OWNER: "me", GITHUB_API_URL: "https://api.github.com" };
const r = spawnSync(process.execPath, ["--import", path.resolve(eng, "engine/test/hub.mjs"), path.resolve(eng, "engine/main.mjs"), "make"], { cwd: w, env, stdio: "inherit", timeout: 20 * 60_000 });
const out = path.join(T, "out"), read = (f) => { try { return fs.readFileSync(path.join(out, f), "utf8"); } catch { return ""; } }, json = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };
const spents = fs.readdirSync(out).filter((f) => f.startsWith("spent")).map((f) => json(f)), files = [...read("work.patch").matchAll(/^diff --git a\/(\S+)/gm)].map((m) => m[1]), spent = [];
const T2 = (fs.existsSync(times) ? fs.readFileSync(times, "utf8") : "").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)), use = {}, runs = [];
{ const open = new Map; let last = null, think = 0; for (const e of T2.filter((e) => e.t)) { if (e.id) { if (last !== null && !open.size) think += e.t - last; open.set(e.id, e); } else if (e.done && open.has(e.done)) { const o = open.get(e.done), s = (e.t - o.t) / 1000; open.delete(e.done); const u = use[o.kind] ??= { n: 0, s: 0, size: 0 }; u.n++; u.s += s; u.size += o.size; runs.push([o.kind, Math.round(s * 10) / 10]); } else if (e.mark && last !== null && !open.size) think += e.t - last; last = e.t; } use.말하기 = { s: think / 1000 }; }
console.log(`[읽은 양] ${JSON.stringify({ all: T2.filter((e) => e.all).map((e) => e.all), u: [...new Map(T2.filter((e) => e.u).map((e) => [e.u[0], e.u.slice(1)])).values()] })}`);
console.log(`[시간] ${JSON.stringify({ slot, card: x.card, use, runs })}`);
const line = { slot, how, code: r.status, seconds: Math.round((Date.now() - t) / 1000), files, card: x.card, end: json("result.json")?.end, left: json("result.json")?.left, more: json("result.json")?.more, answers: json("result.json")?.answers, spent: spents, done: json("done.json"), examples: json("done.json")?.examples, extra: json("done.json")?.extra };
console.log(`[결과] ${JSON.stringify(line)}`);
const b64 = (await import("node:zlib")).gzipSync(read("work.patch")).toString("base64"); for (let i = 0; i < b64.length; i += 4000) console.log(`[고침] ${b64.slice(i, i + 4000)}`);   // 다음 시험(검수)이 읽을 것. 공개 저장소의 코드뿐이고, 비밀값은 엔진이 이미 가렸다
