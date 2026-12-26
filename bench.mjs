// 검수 자리 하나를 진짜 엔진(main.mjs review)으로 돌린다. GitHub는 흉내, Claude는 진짜: node bench.mjs <엔진 폴더> <문제> <검수들>
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const [, , eng, name, who] = process.argv, T = process.env.RUNNER_TEMP, c = JSON.parse(fs.readFileSync(`cases/${name}.json`, "utf8"));
const { newState, render } = await import(path.resolve(eng, "engine/state.mjs")), many = who.startsWith("[");
const state = { ...newState(Date.now()), phase: "check", sha: "x", answers: { see: false, do: true, store: false, risk: false }, done: { examples: [] } }, me = { login: "me" }, hub = path.join(T, "hub.json");
fs.writeFileSync(hub, JSON.stringify({ issue: { number: 1, title: c.title, body: c.body, state: "open", user: me }, labels: ["orch:run"], comments: [{ id: 1, user: me, body: render(state) }], log: [] }));
const t = Date.now(), env = { ...process.env, FAKE_HUB: hub, ISSUE: "1", WHO: who, READ_TOKEN: "x", GITHUB_REPOSITORY: "me/r", GITHUB_REPOSITORY_OWNER: "me", GITHUB_API_URL: "https://api.github.com" };
const r = spawnSync(process.execPath, ["--import", path.resolve(eng, "engine/test/hub.mjs"), path.resolve(eng, "engine/main.mjs"), "review"], { cwd: path.join(T, "w"), env, stdio: "inherit" });
const out = path.join(T, "out"), read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(out, f), "utf8")); } catch { return null; } };
const spent = (fs.existsSync(out) ? fs.readdirSync(out) : []).filter((f) => f.startsWith("spent")).map(read);
console.log(`[결과] ${JSON.stringify({ name, how: many ? "한 번 읽기" : "따로", who, code: r.status, seconds: Math.round((Date.now() - t) / 1000), spent, verdicts: Object.fromEntries([1, 2].map((w) => [w, read(`verdict-${w}.json`)])) })}`);
