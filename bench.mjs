// 만들기 자리만 진짜 엔진(main.mjs make)으로 돌려 두 엔진을 비교한다. GitHub는 흉내, Claude는 진짜. 이 갈래의 workflow가 주는 열두 자리 가운데 열을 쓴다.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const [, , eng, name, who] = process.argv, T = process.env.RUNNER_TEMP, plan = JSON.parse(fs.readFileSync("make.json", "utf8"));
const slot = JSON.parse(fs.readFileSync("run.json", "utf8")).indexOf(name) * 3 + ["1", "2", "[1,2]"].indexOf(who);
if (slot < 0 || slot >= plan.runs) { console.log("쉬는 자리"); process.exit(0); }
const how = Object.keys(plan.engines)[slot % 2], git = (d, ...a) => execFileSync("git", ["-C", d, ...a], { encoding: "utf8" }).trim(), w = path.join(T, "make");
git(eng, "fetch", "-q", "https://github.com/jonghee1998/ai-orchestrator.git", "improve"); git(eng, "checkout", "-q", plan.engines[how]);
execFileSync("git", ["clone", "-q", "https://github.com/jonghee1998/orch-sandbox.git", w]); git(w, "checkout", "-q", "--detach", plan.base);
const { newState, render } = await import(path.resolve(eng, "engine/state.mjs")), body = fs.readFileSync("cases/specA.md", "utf8"), me = { login: "me" }, hub = path.join(T, "hub.json");
fs.writeFileSync(hub, JSON.stringify({ issue: { number: 1, title: "[카드] 자료 API 사용량의 달을 한국 시각으로", body, state: "open", user: me }, labels: ["orch:run"], comments: [{ id: 1, user: me, body: render(newState(Date.now())) }], log: [] }));
const t = Date.now(), env = { ...process.env, FAKE_HUB: hub, ISSUE: "1", READ_TOKEN: "x", GITHUB_REPOSITORY: "me/r", GITHUB_REPOSITORY_OWNER: "me", GITHUB_API_URL: "https://api.github.com" };
const r = spawnSync(process.execPath, ["--import", path.resolve(eng, "engine/test/hub.mjs"), path.resolve(eng, "engine/main.mjs"), "make"], { cwd: w, env, stdio: "inherit", timeout: 10 * 60_000 });
const out = path.join(T, "out"), read = (f) => { try { return fs.readFileSync(path.join(out, f), "utf8"); } catch { return ""; } }, json = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };
const files = [...read("work.patch").matchAll(/^diff --git a\/(\S+)/gm)].map((m) => m[1]), spent = (fs.existsSync(out) ? fs.readdirSync(out) : []).filter((f) => f.startsWith("spent")).map(json);
const line = { slot, how, code: r.status, seconds: Math.round((Date.now() - t) / 1000), files, found: files.includes("scripts/quota-line.mjs"), end: json("result.json")?.end, left: json("result.json")?.left, spent, examples: json("done.json")?.examples, extra: json("done.json")?.extra };
console.log(`[결과] ${JSON.stringify(line)}`);
