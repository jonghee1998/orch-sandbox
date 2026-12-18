// deploy.yml '업데이트 세기' 단계를 실제 bash로 돌려 실행 요약이 맞는지 본다 (상황판 2.73.0).
// 계기: 태그 prod-deployed가 없을 때도 요약이 '마지막 배포 이후 업데이트 10개'라고 거짓으로 적었다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, copyFileSync, chmodSync, existsSync } from "node:fs";
import { screenChangedResult, changedPaths, parseNameOnlyZ, buildFromHtml, screenFiles, screenCommits, driftMinutes, driftAge, SCREEN_PATH_RE, COMPARE_FILES_CAP, COMMIT_FILE_PAGES_CAP, COMMIT_FILES_API_CAP, DRIFT_BUDGET_MS, REQUEST_TIMEOUT_MS, nextLink, isGithubApiUrl, ghPage, collectCommitFiles, waitForLive, buildMatches, waitMsFrom } from "./deploy-verify.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const yml = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");

function countScript() {
  const at = yml.indexOf("id: count");
  assert.ok(at > 0, "count 단계가 있어야 함");
  const run = yml.indexOf("run: |", at);
  const end = yml.indexOf("\n      - name:", run);
  return yml.slice(run + "run: |".length, end).split("\n").map((l) => l.replace(/^ {10}/, "")).join("\n");
}

const LEAK = "LEAK-MARKER-/secret/path";

function findRealGit() {
  for (const d of (process.env.PATH ?? "").split(":")) {
    if (!d) continue;
    const p = join(d, "git");
    if (existsSync(p)) return p;
  }
  throw new Error("git을 PATH에서 못 찾음");
}

/** 가짜 git: FAKE_GIT_FAIL이 첫 인자(diff·rev-parse)와 같으면 LEAK을 stderr에 쓰고 128, 아니면 진짜 git에 그대로 넘긴다. */
function makeFakeGitBin() {
  const bin = mkdtempSync(join(tmpdir(), "fakegit-"));
  const file = join(bin, "git");
  writeFileSync(file, `#!/bin/sh\nif [ "$1" = "$FAKE_GIT_FAIL" ]; then echo "${LEAK}" >&2; exit 128; fi\nexec "${findRealGit()}" "$@"\n`);
  chmodSync(file, 0o755);
  return bin;
}

function runCount({ tag, commitsAfterTag = 0, every = "10", force = "false", files = [], base = [], moves = [], after = [], failDiff = false }) {
  const dir = mkdtempSync(join(tmpdir(), "deploy-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe", maxBuffer: 256 * 1024 * 1024 });
  const ident = ["-c", "user.email=t@t", "-c", "user.name=t"];
  git("init", "-q");
  git(...ident, "commit", "-q", "--allow-empty", "-m", "0");
  if (base.length) {
    for (const f of base) { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), "same content"); }
    git("add", "-A");
    git(...ident, "commit", "-q", "-m", "base");
  }
  if (tag) git("tag", "prod-deployed");
  if (moves.length) {
    for (const [from, to] of moves) { mkdirSync(join(dir, to, ".."), { recursive: true }); git("mv", from, to); }
    git(...ident, "commit", "-q", "-m", "move");
  }
  if (after.length) {
    for (const f of after) { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), "x"); }
    git("add", "-A");
    git(...ident, "commit", "-q", "-m", "after");
  }
  for (let i = 0; i < commitsAfterTag; i++) git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", String(i + 1));
  for (const f of files) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), "x");
    git("add", f);
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", f);
  }
  mkdirSync(join(dir, "scripts"), { recursive: true });
  copyFileSync(new URL("./deploy-verify.mjs", import.meta.url), join(dir, "scripts", "deploy-verify.mjs"));
  const out = join(dir, "out"), sum = join(dir, "sum");
  writeFileSync(out, ""); writeFileSync(sum, "");
  execFileSync("bash", ["-e", "-c", countScript()], {
    cwd: dir, stdio: "pipe",
    env: {
      ...process.env, EVERY: every, FORCE: force, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: sum,
      ...(failDiff ? { PATH: `${makeFakeGitBin()}:${process.env.PATH}`, FAKE_GIT_FAIL: "diff" } : {}),
    },
  });
  return { out: readFileSync(out, "utf8"), sum: readFileSync(sum, "utf8") };
}

test("태그가 없으면 첫 배포라고 적고 배포한다", () => {
  const r = runCount({ tag: false });
  assert.match(r.out, /go=true/);
  assert.match(r.sum, /첫 배포/);
  assert.doesNotMatch(r.sum, /마지막 배포 이후 업데이트/);
});

test("태그가 있으면 실제 개수를 적고 기준 미만이면 배포 안 함", () => {
  const r = runCount({ tag: true, commitsAfterTag: 3 });
  assert.match(r.sum, /마지막 배포 이후 업데이트 3개 \/ 기준 10개/);
  assert.doesNotMatch(r.out, /go=true/);
});

test("기준에 닿으면 배포", () => {
  const r = runCount({ tag: true, commitsAfterTag: 2, every: "2" });
  assert.match(r.out, /go=true/);
  assert.match(r.sum, /업데이트 2개 \/ 기준 2개/);
});

// 12-18: 새 화면(2.104.0)을 합쳤는데 '10개마다 배포' 때문에 실제 주소엔 옛 화면이 남았다 (상황판 2.104.5).
test("화면 파일이 바뀌면 개수가 모자라도 바로 배포", () => {
  const r = runCount({ tag: true, files: ["src/components/workspace/OrchPanels.tsx"] });
  assert.match(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: true/);
});

test("엔진·문서만 바뀌면 10개마다 배포 그대로", () => {
  const r = runCount({ tag: true, files: ["scripts/orch/core.mjs", "docs/PM_HANDOFF.md", ".github/workflows/ci.yml"] });
  assert.doesNotMatch(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: false/);
});

test("화면 파일을 문서 폴더로 옮겨도 바로 배포", () => {
  const r = runCount({ tag: true, base: ["public/a.png"], moves: [["public/a.png", "docs/a.png"]] });
  assert.match(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: true/);
});

test("문서 파일을 화면 폴더로 옮기면 바로 배포", () => {
  const r = runCount({ tag: true, base: ["docs/a.png"], moves: [["docs/a.png", "public/a.png"]] });
  assert.match(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: true/);
});

test("문서끼리 옮기면 10개마다 그대로", () => {
  const r = runCount({ tag: true, base: ["docs/a.md"], moves: [["docs/a.md", "docs/b.md"]] });
  assert.doesNotMatch(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: false/);
});

test("한글 이름 화면 파일을 문서 폴더로 옮겨도 바로 배포", () => {
  const r = runCount({ tag: true, base: ["public/그림.png"], moves: [["public/그림.png", "docs/그림.png"]] });
  assert.match(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: true/);
});

test("한글 이름 문서끼리 옮기면 10개마다 그대로", () => {
  const r = runCount({ tag: true, base: ["docs/그림.md"], moves: [["docs/그림.md", "docs/그림2.md"]] });
  assert.doesNotMatch(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: false/);
});

test("경로 출력이 1MiB를 넘어도 화면 변경을 놓치지 않음", () => {
  const dirName = "d".repeat(100);
  const docs = Array.from({ length: 6000 }, (_, i) => `docs/${dirName}/${String(i).padStart(6, "0")}${"f".repeat(94)}.md`);
  const r = runCount({ tag: true, after: [...docs, "src/z.ts"] });
  assert.match(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: true/);
});

test("태그가 있는데 마지막 배포와 비교(git diff)가 실패하면 화면 변경 true로 배포", () => {
  const r = runCount({ tag: true, commitsAfterTag: 3, failDiff: true });
  assert.match(r.out, /go=true/);
  assert.match(r.sum, /화면 변경: true/);
  assert.match(r.sum, /마지막 배포 이후 업데이트 3개/);
});

test("screenChangedResult 판정", () => {
  assert.equal(screenChangedResult({ tag: "present", files: [] }), "false");
  assert.equal(screenChangedResult({ tag: "present", files: ["src/a.ts"] }), "true");
  assert.equal(screenChangedResult({ tag: "present", files: null }), "true");
  assert.equal(screenChangedResult({ tag: "missing", files: null }), "true");
  assert.equal(screenChangedResult({ tag: "unknown", files: null }), "true");
});

// screen-changed를 자식 프로세스로 직접 실행. failOn: 가짜 git이 실패시킬 첫 인자(없으면 진짜 git).
function runCli({ tag, files = [], failOn }) {
  const dir = mkdtempSync(join(tmpdir(), "deploy-cli-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  const ident = ["-c", "user.email=t@t", "-c", "user.name=t"];
  git("init", "-q");
  git(...ident, "commit", "-q", "--allow-empty", "-m", "0");
  if (tag) git("tag", "prod-deployed");
  for (const f of files) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), "x");
    git("add", f);
    git(...ident, "commit", "-q", "-m", f);
  }
  const script = fileURLToPath(new URL("./deploy-verify.mjs", import.meta.url));
  const env = { ...process.env };
  if (failOn) { env.PATH = `${makeFakeGitBin()}:${process.env.PATH}`; env.FAKE_GIT_FAIL = failOn; }
  const r = spawnSync("node", [script, "screen-changed"], { cwd: dir, env, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const WARN = "::warning::화면 변경을 확인하지 못해 배포합니다(마지막 배포와 비교 실패)";

test("CLI: 태그 없음 → true, 경고 없음", () => {
  const r = runCli({ tag: false });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "true");
  assert.doesNotMatch(r.stderr, /::warning::/);
});

for (const [name, failOn] of [["태그 확인 실패", "rev-parse"], ["diff 실패", "diff"]]) {
  test(`CLI: ${name} → true + 경고 한 줄, 오류 원문 안 샘`, () => {
    const r = runCli({ tag: true, files: ["docs/a.md"], failOn });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "true");
    assert.equal(r.stderr.trim(), WARN);
    assert.equal(r.stderr.trim().split("\n").length, 1);
    assert.ok(!r.stdout.includes(LEAK) && !r.stderr.includes(LEAK));
  });
}

test("CLI: 태그 있음 + 문서만 바뀜 → false, 경고 없음", () => {
  const r = runCli({ tag: true, files: ["docs/a.md"] });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "false");
  assert.doesNotMatch(r.stderr, /::warning::/);
});

test("CLI: 태그 있음 + 화면 파일 바뀜 → true, 경고 없음", () => {
  const r = runCli({ tag: true, files: ["src/a.ts"] });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "true");
  assert.doesNotMatch(r.stderr, /::warning::/);
});

test("changedPaths·parseNameOnlyZ", () => {
  const rename = { filename: "docs/a.png", previous_filename: "public/a.png", status: "renamed" };
  assert.deepEqual(changedPaths([rename, { filename: "src/x.ts" }]), ["docs/a.png", "public/a.png", "src/x.ts"]);
  assert.deepEqual(changedPaths(undefined), []);
  assert.deepEqual(changedPaths(null), []);
  assert.deepEqual(screenFiles(changedPaths([rename])), ["public/a.png"]);
  assert.deepEqual(parseNameOnlyZ("public/그림.png\0docs/그림.png\0"), ["public/그림.png", "docs/그림.png"]);
  assert.deepEqual(parseNameOnlyZ(""), []);
  assert.deepEqual(parseNameOnlyZ(null), []);
  assert.deepEqual(parseNameOnlyZ(undefined), []);
});

test("화면 파일 목록", () => {
  assert.deepEqual(screenFiles(["src/app/page.tsx", "public/a.png", "package.json", "next.config.mjs", "scripts/x.mjs", "docs/a.md", "src2/x"]), ["src/app/page.tsx", "public/a.png", "package.json", "next.config.mjs"]);
  assert.ok(!SCREEN_PATH_RE.test(".github/workflows/deploy.yml"));
  // 프로젝트 등록부는 상황판 빌드에 묶인다 (Codex 지적)
  assert.ok(SCREEN_PATH_RE.test("docs/projects.json"));
  assert.ok(!SCREEN_PATH_RE.test("docs/projects.json.bak"));
});

test("src/ 밖에서 화면 빌드에 들어가는 파일은 모두 화면 파일로 본다 (빌드 입력 전수)", async () => {
  const { readdirSync, statSync } = await import("node:fs");
  const { join, resolve, relative, dirname } = await import("node:path");
  const root = resolve(new URL("..", import.meta.url).pathname);
  const outside = new Set();
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (!/\.(ts|tsx|mjs|js|css)$/.test(n)) continue;
      for (const m of readFileSync(p, "utf8").matchAll(/(?:from|import\()\s*["'](\.{1,2}\/[^"']+)["']/g)) {
        const rel = relative(root, resolve(dirname(p), m[1])).replace(/\\/g, "/");
        if (!rel.startsWith("src/")) outside.add(rel);
      }
    }
  };
  walk(join(root, "src"));
  assert.ok(outside.has("docs/projects.json"), "지금 알려진 바깥 빌드 입력");
  for (const f of outside) assert.ok(SCREEN_PATH_RE.test(f), `${f}가 화면 빌드에 들어가는데 SCREEN_PATH_RE에 없음`);
});

test("실제 주소 HTML에서 빌드 커밋 읽기", () => {
  assert.equal(buildFromHtml('<head><meta name="orch-build" content="66fc05f0123456789abcdef0123456789abcdef0"/></head>'), "66fc05f0123456789abcdef0123456789abcdef0");
  assert.equal(buildFromHtml('<meta content="abc1234" name="orch-build">'), "abc1234");
  assert.equal(buildFromHtml('<meta name="orch-build" content="local">'), null);
  assert.equal(buildFromHtml("<head></head>"), null);
});

test("남은 화면 변경이 몇 분째인지", () => {
  const now = Date.parse("2026-12-18T09:00:00Z");
  assert.equal(driftMinutes([{ date: "2026-12-18T08:00:00Z" }, { date: "2026-12-18T08:45:00Z" }], now), 60);
  assert.equal(driftMinutes([], now), null);
});

test("배포 뒤 실제 주소 확인과 매일 어긋남 확인이 연결돼 있다", () => {
  assert.match(yml, /name: Verify live site[\s\S]*deploy-verify\.mjs wait/);
  assert.match(yml, /issues: write/);
  const health = readFileSync(new URL("../.github/workflows/health.yml", import.meta.url), "utf8");
  assert.match(health, /deploy-verify\.mjs drift/);
  const layout = readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /"orch-build": process\.env\.VERCEL_GIT_COMMIT_SHA/);
});

test("유예 시간은 화면을 바꾼 커밋 시각으로만 잰다 (Codex 지적)", () => {
  const now = Date.parse("2026-12-18T09:00:00Z");
  const pending = [
    { date: "2026-12-18T07:00:00Z", files: ["docs/PM_HANDOFF.md"] },
    { date: "2026-12-18T08:59:00Z", files: ["src/app/page.tsx"] },
  ];
  assert.equal(driftMinutes(screenCommits(pending), now), 1);
  assert.equal(driftMinutes(screenCommits([{ date: "2026-12-18T07:00:00Z", files: ["scripts/x.mjs"] }]), now), null);
});

test("밀린 커밋이 100개를 넘어 화면 커밋을 못 봐도 '다 배포됨'으로 닫지 않는다 (Codex 지적)", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  // 오래된 화면 커밋 1개 + 문서 커밋 100개: 파일을 본 건 최근 100개(문서)뿐
  const listed = [{ date: "2026-12-18T08:00:00Z" }];
  const inspected = [];
  for (let i = 0; i < 100; i++) {
    const d = new Date(Date.parse("2026-12-18T09:00:00Z") + i * 60000).toISOString();
    listed.push({ date: d });
    inspected.push({ date: d, files: ["docs/x.md"] });
  }
  const age = driftAge({ changedCount: 1, inspected, listed, total: 101, now });
  assert.equal(age.stale, true);
  assert.equal(age.truncated, true);
  assert.ok(age.mins >= 120, `최소 나이는 본 커밋 중 가장 오래된 것 기준: ${age.mins}`);
  assert.equal(age.mins, 240); // 파일을 안 본 커밋은 08:00 하나뿐 → 그 커밋의 나이가 증명되는 최소값
  // 나이를 아예 모르면 "모름"으로 경고
  const unknown = driftAge({ changedCount: 2, inspected: [], listed: [], total: 0, now });
  assert.equal(unknown.stale, true);
  assert.equal(unknown.unknown, true);
  // 화면 변경 없으면 정상, 30분 안이면 기다림
  assert.equal(driftAge({ changedCount: 0, inspected: [], now }).stale, false);
  const fresh = driftAge({ changedCount: 1, inspected: [{ date: "2026-12-18T11:50:00Z", files: ["src/a.tsx"] }], total: 1, now });
  assert.equal(fresh.stale, false);
  assert.equal(fresh.mins, 10);
});

test("비교 파일 목록이 300개 상한에 닿으면 '다 배포됨'으로 닫지 않는다 (Codex 지적)", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  assert.equal(COMPARE_FILES_CAP, 300);
  // 파일 목록은 잘렸고(화면 파일 안 보임) 커밋도 다 못 봄 → 모름으로 경고
  const docs = Array.from({ length: 100 }, (_, i) => ({ date: new Date(now - (100 - i) * 60000).toISOString(), files: ["docs/x.md"] }));
  const blind = driftAge({ changedCount: 0, inspected: docs, listed: docs, total: 150, filesCapped: true, now });
  assert.equal(blind.stale, true);
  assert.equal(blind.unknown, true);
  // 잘렸지만 커밋을 다 봤고 화면 커밋이 있으면 그 커밋 시각으로 잼
  const seen = [...docs.slice(0, 99), { date: new Date(now - 40 * 60000).toISOString(), files: ["src/a.tsx"] }];
  const found = driftAge({ changedCount: 0, inspected: seen, listed: seen, total: 100, filesCapped: true, now });
  assert.equal(found.stale, true);
  assert.equal(found.mins, 40);
  // 잘렸지만 커밋을 다 봤고 화면 커밋이 없으면 정상
  assert.equal(driftAge({ changedCount: 0, inspected: docs, listed: docs, total: 100, filesCapped: true, now }).stale, false);
});

test("drift는 파일 목록이 잘렸을 때 커밋별 파일을 보고 driftAge에 알려 준다", () => {
  const src = readFileSync(new URL("./deploy-verify.mjs", import.meta.url), "utf8");
  assert.match(src, /filesCapped = cmpFiles\.length >= COMPARE_FILES_CAP/);
  assert.match(src, /if \(changed\.length \|\| filesCapped\)/);
  assert.match(src, /driftAge\(\{[^}]*filesCapped/);
});

// 2.104.8: 커밋 하나가 파일 300개를 넘으면 'Get a commit' API가 첫 페이지만 줘서 뒤쪽 화면 파일을 놓쳤다.
test("nextLink: Link 헤더에서 rel=\"next\" 주소만 뽑는다", () => {
  assert.equal(nextLink('<https://api.github.com/x?page=2>; rel="next", <https://api.github.com/x?page=5>; rel="last"'), "https://api.github.com/x?page=2");
  assert.equal(nextLink('<https://api.github.com/x?page=1>; rel="first", <https://api.github.com/x?page=5>; rel="last"'), null);
  assert.equal(nextLink(null), null);
  assert.equal(nextLink(""), null);
});

test("isGithubApiUrl: https://api.github.com 주소(사용자정보 없음)만 허용", () => {
  assert.equal(isGithubApiUrl("https://api.github.com/repos/o/r/commits/x?page=2"), true);
  for (const u of ["http://api.github.com/x", "https://evil.example/x", "https://api.github.com.evil.example/x", "https://api.github.com@evil.example/x", "https://user@api.github.com/x", "https://user:pw@api.github.com/x", "not a url"]) {
    assert.equal(isGithubApiUrl(u), false, u);
  }
});

test("ghPage: 허용 안 된 주소는 요청 전에 거부하고, 정상 주소는 타임아웃·리다이렉트 금지로 한 번 부른다", async () => {
  let calls = 0;
  const seen = [];
  const fetchImpl = async (url, init) => {
    calls++;
    seen.push({ url, init });
    return { ok: true, status: 200, headers: { get: (h) => (h.toLowerCase() === "link" ? '<https://api.github.com/x?page=3>; rel="next"' : null) }, json: async () => ({ files: [] }) };
  };
  for (const u of ["https://evil.example/x", "http://api.github.com/x", "https://user@api.github.com/x", "https://user:pw@api.github.com/x"]) {
    await assert.rejects(ghPage(u, { fetchImpl, token: "test-token" }), undefined, u);
  }
  assert.equal(calls, 0);
  const r = await ghPage("https://api.github.com/x?page=2", { fetchImpl, token: "test-token" });
  assert.equal(calls, 1);
  assert.equal(seen[0].url, "https://api.github.com/x?page=2");
  assert.equal(seen[0].init.headers.authorization, "Bearer test-token");
  assert.ok(seen[0].init.signal, "signal이 있어야 함");
  assert.equal(seen[0].init.redirect, "error");
  assert.equal(r.next, "https://api.github.com/x?page=3");
  assert.deepEqual(r.json, { files: [] });
  // 경로는 api.github.com 뒤에 붙인다
  await ghPage("/repos/o/r/commits/abc", { fetchImpl, token: "test-token" });
  assert.equal(seen[1].url, "https://api.github.com/repos/o/r/commits/abc");
  // 실패 응답은 던진다
  const bad = async () => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) });
  await assert.rejects(ghPage("/x", { fetchImpl: bad, token: "test-token" }), /GitHub 404 \/x/);
});

const docsItems = (n, prefix = "docs/d") => Array.from({ length: n }, (_, i) => ({ filename: `${prefix}${i}.md` }));

test("collectCommitFiles: 다음 페이지까지 따라가 화면 파일을 찾는다", async () => {
  const pages = [{ files: docsItems(300), next: "https://api.github.com/x?page=2" }, { files: [{ filename: "src/a.tsx" }], next: null }];
  const asked = [];
  const r = await collectCommitFiles(async (u) => { asked.push(u); return pages[asked.length - 1]; });
  assert.deepEqual(asked, [null, "https://api.github.com/x?page=2"]);
  assert.equal(r.complete, true);
  assert.ok(r.files.includes("src/a.tsx"));
  assert.equal(r.files.length, 301);
  // 한 페이지(next 없음)
  let n = 0;
  const one = await collectCommitFiles(async () => { n++; return { files: [{ filename: "docs/a.md" }], next: null }; });
  assert.equal(n, 1);
  assert.equal(one.complete, true);
  assert.deepEqual(one.files, ["docs/a.md"]);
});

test("collectCommitFiles: 페이지 상한·예외·되풀이 next에서는 complete:false", async () => {
  assert.equal(COMMIT_FILE_PAGES_CAP, 10);
  let n = 0;
  const endless = await collectCommitFiles(async () => { n++; return { files: docsItems(300), next: `https://api.github.com/x?page=${n + 1}` }; });
  assert.equal(n, 10);
  assert.equal(endless.complete, false);

  n = 0;
  const broken = await collectCommitFiles(async () => { n++; if (n === 2) throw new Error("timeout"); return { files: [{ filename: "docs/p1.md" }], next: "https://api.github.com/x?page=2" }; });
  assert.equal(broken.complete, false);
  assert.deepEqual(broken.files, ["docs/p1.md"]);

  n = 0;
  const loop = await collectCommitFiles(async () => { n++; return { files: [{ filename: "docs/a.md" }], next: "https://api.github.com/x?page=2" }; });
  assert.equal(n, 2);
  assert.equal(loop.complete, false);
});

test("collectCommitFiles: 파일 항목 3,000개에 닿으면 next가 없어도 닫지 않는다 (항목 수 기준)", async () => {
  assert.equal(COMMIT_FILES_API_CAP, 3000);
  const capped = await collectCommitFiles(async () => ({ files: docsItems(3000), next: null }));
  assert.equal(capped.complete, false);
  assert.equal(capped.files.length, 3000);
  const under = await collectCommitFiles(async () => ({ files: docsItems(2999), next: null }));
  assert.equal(under.complete, true);
  const renames = Array.from({ length: 2000 }, (_, i) => ({ filename: `docs/n${i}.md`, previous_filename: `docs/o${i}.md` }));
  const moved = await collectCommitFiles(async () => ({ files: renames, next: null }));
  assert.equal(moved.files.length, 4000);
  assert.equal(moved.complete, true);
});

test("collectCommitFiles: 시간 예산이 다 되면 더 부르지 않는다", async () => {
  let n = 0;
  const late = await collectCommitFiles(async () => { n++; return { files: [{ filename: "src/a.tsx" }], next: null }; }, { now: () => 1000, deadline: 500 });
  assert.equal(n, 0);
  assert.deepEqual(late, { files: [], complete: false });

  n = 0;
  let t = 0;
  const clock = () => { const v = t; t = 1000; return v; };
  const mid = await collectCommitFiles(async () => { n++; return { files: [{ filename: "docs/p1.md" }], next: "https://api.github.com/x?page=2" }; }, { now: clock, deadline: 500 });
  assert.equal(n, 1);
  assert.deepEqual(mid.files, ["docs/p1.md"]);
  assert.equal(mid.complete, false);
});

test("driftAge: 끝까지 못 본 커밋이 있으면 '다 배포됨'으로 닫지 않는다", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const ago = (m) => new Date(now - m * 60000).toISOString();
  const page2 = driftAge({ changedCount: 0, inspected: [{ date: ago(40), files: [...docsItems(300).map((f) => f.filename), "src/a.tsx"], complete: true }], now });
  assert.equal(page2.stale, true);
  assert.equal(page2.mins, 40);

  const blind = driftAge({ changedCount: 0, inspected: [{ date: ago(40), files: ["docs/a.md"], complete: false }], now });
  assert.equal(blind.stale, true);
  assert.equal(blind.unknown, true);
  assert.equal(blind.truncated, true);

  const clean = driftAge({ changedCount: 0, inspected: [{ date: ago(40), files: ["docs/a.md"], complete: true }, { date: ago(10), files: ["docs/b.md"], complete: true }], now });
  assert.equal(clean.stale, false);

  const olderBlind = driftAge({ changedCount: 0, inspected: [{ date: ago(90), files: ["docs/a.md"], complete: false }, { date: ago(40), files: ["src/a.tsx"], complete: true }], now });
  assert.equal(olderBlind.mins, 40);
  assert.equal(olderBlind.truncated, true);
  assert.equal(olderBlind.stale, true);

  const newerBlind = driftAge({ changedCount: 0, inspected: [{ date: ago(40), files: ["src/a.tsx"], complete: true }, { date: ago(10), files: ["docs/a.md"], complete: false }], now });
  assert.equal(newerBlind.mins, 40);
  assert.equal(newerBlind.truncated, false);
});

test("driftAge: 확인 못 한 커밋은 증명되는 최소 시간으로 재고, 30분 넘은 게 있으면 경고", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const ago = (m) => new Date(now - m * 60000).toISOString();
  const check = (name, age, mins, stale, truncated, unknown) => {
    assert.equal(age.mins, mins, `${name}.mins`);
    assert.equal(age.stale, stale, `${name}.stale`);
    assert.equal(age.truncated, truncated, `${name}.truncated`);
    assert.equal(age.unknown, unknown, `${name}.unknown`);
  };
  // A: 확인된 화면 커밋은 10분 전이지만, 90분 전 커밋을 끝까지 못 봄 → 경고
  check("A", driftAge({ changedCount: 1, inspected: [{ date: ago(90), files: ["docs/a.md"], complete: false }, { date: ago(10), files: ["src/a.tsx"], complete: true }], now }), 10, true, true, false);
  // B: 못 본 커밋이 20분 전이면 아직 기다림(최소 10분째)
  check("B", driftAge({ changedCount: 1, inspected: [{ date: ago(20), files: ["docs/a.md"], complete: false }, { date: ago(10), files: ["src/a.tsx"], complete: true }], now }), 10, false, true, false);
  // C: 못 본 커밋이 화면 커밋보다 최근이면 잘림 아님
  check("C", driftAge({ changedCount: 1, inspected: [{ date: ago(10), files: ["src/a.tsx"], complete: true }, { date: ago(5), files: ["docs/a.md"], complete: false }], now }), 10, false, false, false);
  // D: 파일을 안 본 커밋 {240, 5} → 최소값은 가장 최근 5분(240 아님), 240분 커밋 때문에 경고
  const listedD = [{ date: ago(240) }, { date: ago(5) }, { date: ago(2) }];
  check("D", driftAge({ changedCount: 1, listed: listedD, inspected: [{ date: ago(2), files: ["docs/b.md"] }], total: 3, now }), 5, true, true, false);
  // E: 파일을 안 본 커밋이 {25, 5}면 아직 기다림
  const listedE = [{ date: ago(25) }, { date: ago(5) }, { date: ago(2) }];
  check("E", driftAge({ changedCount: 1, listed: listedE, inspected: [{ date: ago(2), files: ["docs/b.md"] }], total: 3, now }), 5, false, true, false);
  // F: 목록 밖 커밋만 남음 → 본 커밋 중 가장 오래된 20분이 하한
  const seenF = [{ date: ago(20), files: ["docs/a.md"] }, { date: ago(10), files: ["docs/b.md"] }];
  check("F", driftAge({ changedCount: 1, listed: seenF, inspected: seenF, total: 5, now }), 20, true, true, false);
  // G: 날짜 모르는 불완전 커밋 → 경고, 최소 10분째
  check("G", driftAge({ changedCount: 1, inspected: [{ date: undefined, files: ["docs/a.md"], complete: false }, { date: ago(10), files: ["src/a.tsx"], complete: true }], now }), 10, true, true, false);
  // H: 화면 커밋 못 찾음, 확인 못 한 커밋은 40분 전 하나 → 40
  check("H", driftAge({ changedCount: 1, inspected: [{ date: ago(40), files: ["docs/a.md"], complete: false }, { date: ago(10), files: ["docs/b.md"], complete: true }], now }), 40, true, true, false);
  // I: 같은 커밋이 화면 커밋이면서 불완전 → 자기 때문에 잘림 아님
  check("I", driftAge({ changedCount: 1, inspected: [{ date: ago(40), files: ["src/a.tsx"], complete: false }], now }), 40, true, false, false);
  // J/K: 30분 딱은 안 넘음, 31분은 넘음
  check("J", driftAge({ changedCount: 1, inspected: [{ date: ago(30), files: ["docs/a.md"], complete: false }, { date: ago(10), files: ["src/a.tsx"], complete: true }], now }), 10, false, true, false);
  check("K", driftAge({ changedCount: 1, inspected: [{ date: ago(31), files: ["docs/a.md"], complete: false }, { date: ago(10), files: ["src/a.tsx"], complete: true }], now }), 10, true, true, false);
  // L: 날짜 모르는 확인 못 한 커밋이 더 최근일 수 있음 → 하한 증명 불가(모름)
  check("L", driftAge({ changedCount: 1, inspected: [{ date: ago(90), files: ["docs/a.md"], complete: false }, { date: undefined, files: ["docs/b.md"], complete: false }], now }), null, true, true, true);
  // M: 확인 못 한 커밋 {50, 8} + 목록 밖 → 최소 8분째, 경고
  check("M", driftAge({ changedCount: 1, listed: [{ date: ago(50) }, { date: ago(8) }], inspected: [{ date: ago(8), files: ["docs/a.md"], complete: false }], total: 4, now }), 8, true, true, false);
});

// 운영 주소를 모르면 '확인 건너뜀'으로 성공 처리했다 → [deploy] Issue에 적고 실패로 끝낸다.
// 자식 프로세스에 mock fetch 모듈을 --import로 넣는다. 정해진 주소 밖은 예외(실제 네트워크 차단).
const FAKE_EXPECT = "0123456789abcdef0123456789abcdef01234567";
// MOCK_PROD: (없음) 즉시 EXPECT 응답 / hang 응답 없음 / bodyhang 헤더만 오고 본문 멈춤 / truncated 본문이 meta 중간에서 끊김 / bodyreset 본문 읽기 중 연결 끊김 / late 응답 직전 시계 +MOCK_LATE_MIN(기본 13)분 /
// oldthenhang·oldthenfail·oldthentruncated·oldthenbodyreset 첫 응답은 옛 빌드, 그 뒤는 응답 없음·연결 실패·본문 끊김·본문 읽기 중 연결 끊김.
// hang·bodyhang은 참조된 타이머로 이벤트 루프를 붙잡고, signal이 abort될 때만 풀린다(signal 없으면 spawnSync 60초 제한까지 대기).
// AbortSignal.timeout에 넘어온 제한 시간은 method "TIMEOUT" 줄로 기록한다.
const MOCK_FETCH_SRC = `
let off = 0; const realNow = Date.now; Date.now = () => realNow() + off;
import { appendFileSync } from "node:fs";
const realTimeout = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = (ms) => { appendFileSync(process.env.MOCK_LOG, JSON.stringify({ url: "", method: "TIMEOUT", ms }) + "\\n"); return realTimeout(ms); };
const hold = (signal) => new Promise((_, reject) => {
  const timer = setInterval(() => {}, 1000);
  if (!signal) return;
  const stop = () => { clearInterval(timer); reject(signal.reason); };
  if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
});
const API = "https://api.github.com/repos/o/r";
let prodN = 0;
// oldthen*: 20초 이상 대기(재시도 간격)는 실제로 기다리지 않고 가짜 시계(off)만 앞으로 옮긴다.
if (String(process.env.MOCK_PROD).startsWith("oldthen")) {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => (ms >= 20000 ? (off += ms, realSetTimeout(fn, 0, ...a)) : realSetTimeout(fn, ms, ...a));
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const method = (init.method ?? "GET").toUpperCase();
  appendFileSync(process.env.MOCK_LOG, JSON.stringify({ url, method, body: init.body ?? null }) + "\\n");
  if (method === "GET" && url === API) return json(200, { homepage: process.env.MOCK_HOMEPAGE || null });
  if (method === "GET" && url.startsWith(API + "/issues?labels=")) return json(200, process.env.MOCK_OPEN_ISSUE ? [{ number: 7 }] : []);
  if (method === "POST" && url === API + "/issues") return json(201, {});
  if (method === "POST" && url === API + "/issues/7/comments") return json(201, {});
  if (method === "PATCH" && url === API + "/issues/7") return json(200, {});
  if (method === "GET" && url.startsWith("https://prod.example.invalid/")) {
    if (process.env.MOCK_PROD === "hang") return hold(init.signal);
    if (process.env.MOCK_PROD === "bodyhang") return { ok: true, status: 200, text: () => hold(init.signal) };
    if (process.env.MOCK_PROD === "truncated") return new Response('<html><head><meta name="orch-build" cont', { status: 200, headers: { "content-type": "text/html" } });
    if (process.env.MOCK_PROD === "bodyreset") return { ok: true, status: 200, text: () => Promise.reject(new TypeError("terminated: other side closed")) };
    if (String(process.env.MOCK_PROD).startsWith("oldthen")) {
      if (++prodN === 1) return new Response('<html><head><meta name="orch-build" content="fedcba9876543210fedcba9876543210fedcba98"></head></html>', { status: 200, headers: { "content-type": "text/html" } });
      if (process.env.MOCK_PROD === "oldthenhang") return hold(init.signal);
      if (process.env.MOCK_PROD === "oldthentruncated") return new Response('<html><head><meta name="orch-build" cont', { status: 200, headers: { "content-type": "text/html" } });
      if (process.env.MOCK_PROD === "oldthenbodyreset") return { ok: true, status: 200, text: () => Promise.reject(new TypeError("terminated: other side closed")) };
      throw new TypeError("fetch failed");
    }
    if (process.env.MOCK_PROD === "late") off = Number(process.env.MOCK_LATE_MIN || 13) * 60000;
    return new Response('<html><head><meta name="orch-build" content="' + process.env.EXPECT + '"></head></html>', { status: 200, headers: { "content-type": "text/html" } });
  }
  throw new Error("mock fetch: 허용 안 된 주소 " + method + " " + url);
};
`;

// expect·waitMin: undefined면 기본값(FAKE_EXPECT·'1'), null이면 환경변수를 넣지 않는다.
function runVerify(mode, { prodUrl, homepage, openIssue = false, stepSummary = false, mockProd, lateMin, waitMin = "1", expect = FAKE_EXPECT, noGit = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "deploy-verify-mock-"));
  const mock = join(dir, "mock-fetch.mjs");
  writeFileSync(mock, MOCK_FETCH_SRC);
  const log = join(dir, "log.jsonl");
  writeFileSync(log, "");
  const summary = join(dir, "summary.md");
  writeFileSync(summary, "");
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME ?? dir,
    GITHUB_REPOSITORY: "o/r", GITHUB_TOKEN: "x", MOCK_LOG: log,
    ...(expect !== null ? { EXPECT: expect } : {}),
    ...(waitMin !== null ? { WAIT_MIN: waitMin } : {}),
    ...(mockProd ? { MOCK_PROD: mockProd } : {}),
    ...(lateMin !== undefined ? { MOCK_LATE_MIN: String(lateMin) } : {}),
    ...(prodUrl ? { ORCH_PROD_URL: prodUrl } : {}),
    ...(homepage ? { MOCK_HOMEPAGE: homepage } : {}),
    ...(openIssue ? { MOCK_OPEN_ISSUE: "1" } : {}),
    ...(stepSummary ? { GITHUB_STEP_SUMMARY: summary } : {}),
    // noGit: 불일치 판정의 git fetch·merge-base가 네트워크 없이 바로 실패하게 없는 저장소를 가리킨다.
    ...(noGit ? { GIT_DIR: join(dir, "no-such-git-dir") } : {}),
  };
  const root = fileURLToPath(new URL("..", import.meta.url));
  const script = fileURLToPath(new URL("./deploy-verify.mjs", import.meta.url));
  const started = Date.now();
  const r = spawnSync("node", ["--import", pathToFileURL(mock).href, script, mode], { cwd: root, env, encoding: "utf8", timeout: 60000 });
  const elapsed = Date.now() - started;
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const count = (method, url) => calls.filter((c) => c.method === method && c.url === url).length;
  const why = `\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}\n--- calls ---\n${JSON.stringify(calls, null, 1)}`;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, calls, count, why, elapsed, summary: readFileSync(summary, "utf8") };
}

const API_REPO = "https://api.github.com/repos/o/r";

test("mock fetch는 정해진 주소 밖 호출에 예외를 던진다 (실제 네트워크 차단)", () => {
  const dir = mkdtempSync(join(tmpdir(), "deploy-verify-mock-"));
  const mock = join(dir, "mock-fetch.mjs");
  writeFileSync(mock, MOCK_FETCH_SRC);
  const log = join(dir, "log.jsonl");
  writeFileSync(log, "");
  const probe = `for (const u of ["https://example.com/", "https://api.github.com/repos/other/repo", "https://prod.example.invalid.evil/"]) { try { await fetch(u); console.log("NOT-BLOCKED " + u); } catch (e) { console.log("blocked " + u); } }`;
  const r = spawnSync("node", ["--import", pathToFileURL(mock).href, "--input-type=module", "-e", probe], { env: { PATH: process.env.PATH, MOCK_LOG: log, EXPECT: FAKE_EXPECT }, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.match(/^blocked /gm)?.length, 3, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /NOT-BLOCKED/);
  // drift: 정해진 밖 주소의 실제 사이트는 응답을 못 받아 빌드 표시를 못 읽음 → [deploy] Issue
  const d = runVerify("drift", { prodUrl: "https://elsewhere.example.invalid" });
  assert.ok(d.calls.some((c) => c.url.startsWith("https://elsewhere.example.invalid/")), d.why);
  assert.equal(d.count("POST", `${API_REPO}/issues`), 1, d.why);
  assert.match(JSON.parse(d.calls.find((c) => c.method === "POST").body).body, /orch-build/);
});

test("① wait: 운영 주소 모름 + 열린 Issue 없음 → 종료 코드 1, 새 [deploy] Issue, 요약 파일에 안내", () => {
  const r = runVerify("wait", { stepSummary: true });
  assert.equal(r.code, 1, r.why);
  assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
  const post = r.calls.find((c) => c.method === "POST" && c.url === `${API_REPO}/issues`);
  const body = JSON.parse(post.body);
  assert.ok(body.labels.includes("orch:deploy"), r.why);
  assert.match(body.body, /ORCH_PROD_URL/);
  assert.match(r.summary, /ORCH_PROD_URL/);
  assert.match(r.summary, /운영 주소를 모름/);
  assert.match(r.stdout, /운영 주소를 모름\(ORCH_PROD_URL 변수·저장소 Website 둘 다 비어 있음\)/);
  assert.doesNotMatch(r.stdout + r.stderr, /확인 건너뜀/);
});

test("② drift: 운영 주소 모름 → 종료 코드 1, 새 [deploy] Issue", () => {
  const r = runVerify("drift");
  assert.equal(r.code, 1, r.why);
  assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
  const body = JSON.parse(r.calls.find((c) => c.method === "POST" && c.url === `${API_REPO}/issues`).body);
  assert.ok(body.labels.includes("orch:deploy"), r.why);
  assert.match(body.body, /ORCH_PROD_URL/);
});

test("③ wait: 운영 주소 모름 + 열린 [deploy] Issue 있음 → 종료 코드 1, 그 Issue에 댓글만", () => {
  const r = runVerify("wait", { openIssue: true });
  assert.equal(r.code, 1, r.why);
  assert.equal(r.count("POST", `${API_REPO}/issues/7/comments`), 1, r.why);
  assert.equal(r.count("POST", `${API_REPO}/issues`), 0, r.why);
  const c = r.calls.find((x) => x.method === "POST" && x.url === `${API_REPO}/issues/7/comments`);
  assert.match(JSON.parse(c.body).body, /ORCH_PROD_URL/);
});

test("④ wait: ORCH_PROD_URL 없고 저장소 Website만 있으면 그 주소로 확인하고 성공", () => {
  const r = runVerify("wait", { homepage: "https://prod.example.invalid" });
  assert.equal(r.code, 0, r.why);
  assert.equal(r.count("GET", API_REPO), 1, r.why);
  assert.ok(r.calls.filter((c) => c.url.startsWith("https://prod.example.invalid/")).length >= 1, r.why);
  assert.equal(r.calls.filter((c) => c.method === "POST" && c.url.startsWith(`${API_REPO}/issues`)).length, 0, r.why);
});

test("⑤ wait: ORCH_PROD_URL이 있으면 저장소 정보(GET /repos/o/r)를 부르지 않는다", () => {
  const r = runVerify("wait", { prodUrl: "https://prod.example.invalid" });
  assert.equal(r.code, 0, r.why);
  assert.equal(r.count("GET", API_REPO), 0, r.why);
  assert.ok(r.calls.some((c) => c.url.startsWith("https://prod.example.invalid/")), r.why);
});

test("운영 주소 모름을 '확인 건너뜀'으로 성공 처리하지 않는다 (소스)", () => {
  const src = readFileSync(new URL("./deploy-verify.mjs", import.meta.url), "utf8");
  assert.ok(!src.includes("확인 건너뜀"));
});

test("drift는 커밋별 파일을 다음 페이지까지 시간 예산 안에서 보고 complete를 넘긴다", () => {
  const src = readFileSync(new URL("./deploy-verify.mjs", import.meta.url), "utf8");
  assert.match(src, /const deadline = Date\.now\(\) \+ DRIFT_BUDGET_MS/);
  assert.match(src, /await collectCommitFiles\([\s\S]*?\{ deadline \}\)/);
  assert.match(src, /inspected\.push\(\{[^}]*complete/);
  assert.equal(DRIFT_BUDGET_MS, 480000);
  assert.equal(REQUEST_TIMEOUT_MS, 20000);
});

// 재현 685 스텝 1: wait가 WAIT_MIN(기본 12분)을 반복 시작 때만 봐서, 요청·본문 읽기가 멈추거나 마감 뒤 응답이 와도
// 끝나지 않거나 성공으로 쳤다. 가짜 시계(now)와 가짜 sleep(시계를 앞으로 옮김)으로 단언한다.
function fakeClock(start = 0) {
  const c = { t: start, sleeps: [], now: () => c.t, sleep: async (ms) => { c.sleeps.push(ms); c.t += ms; } };
  return c;
}

test("waitForLive: 마감 전에 일치 응답이 오면 ok:true", async () => {
  const c = fakeClock();
  let fetches = 0;
  const r = await waitForLive({ fetchBuild: async () => { fetches++; return "abc1234"; }, matches: async (s) => s === "abc1234", deadline: 60000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: true, seen: "abc1234" });
  assert.equal(fetches, 1);
  assert.deepEqual(c.sleeps, []);
});

test("waitForLive: 응답 뒤 시계가 마감 이상이면 일치해도 ok:false", async () => {
  const c = fakeClock();
  let judged = 0;
  const r = await waitForLive({ fetchBuild: async () => { c.t = 60000; return "abc1234"; }, matches: async () => { judged++; return true; }, deadline: 60000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: "abc1234" });
  assert.equal(judged, 0, "마감 뒤 응답은 판정하지 않음");
  // 마감 1ms 넘김도 같음
  const c2 = fakeClock();
  const r2 = await waitForLive({ fetchBuild: async () => { c2.t = 60001; return "abc1234"; }, matches: async () => true, deadline: 60000, now: c2.now, sleep: c2.sleep });
  assert.deepEqual(r2, { ok: false, seen: "abc1234" });
});

test("waitForLive: matches가 시계를 마감 이상으로 진행시킨 뒤 true여도 ok:false", async () => {
  const c = fakeClock();
  let fetches = 0;
  const r = await waitForLive({ fetchBuild: async () => { fetches++; return "def5678"; }, matches: async () => { c.t = 60000; return true; }, deadline: 60000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: "def5678" });
  assert.equal(fetches, 1);
  assert.deepEqual(c.sleeps, []);
});

test("waitForLive: fetchBuild·matches 예외에도 reject 없이 다시 시도하거나 마감 종료", async () => {
  const c = fakeClock();
  let fetches = 0, judged = 0;
  const r = await waitForLive({
    fetchBuild: async () => { fetches++; if (fetches === 1) throw new Error("network"); return "abc1234"; },
    matches: async () => { judged++; if (judged === 1) throw new Error("git"); return true; },
    deadline: 120000, now: c.now, sleep: c.sleep,
  });
  assert.deepEqual(r, { ok: true, seen: "abc1234" });
  assert.equal(fetches, 3);
  assert.equal(judged, 2);
  // 늘 던지면 마감에서 ok:false로 끝난다(reject 없음)
  const c2 = fakeClock();
  const r2 = await waitForLive({ fetchBuild: async () => { throw new Error("network"); }, matches: async () => true, deadline: 60000, now: c2.now, sleep: c2.sleep });
  assert.deepEqual(r2, { ok: false, seen: null });
  const c3 = fakeClock();
  const r3 = await waitForLive({ fetchBuild: async () => "abc1234", matches: () => { throw new Error("sync"); }, deadline: 60000, now: c3.now, sleep: c3.sleep });
  assert.deepEqual(r3, { ok: false, seen: "abc1234" });
});

test("waitForLive: fetchBuild가 늘 null이면 마감까지 다시 시도하고 ok:false, seen:null", async () => {
  const c = fakeClock();
  const at = [];
  const r = await waitForLive({ fetchBuild: async () => { at.push(c.t); return null; }, matches: async () => true, deadline: 60000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: null });
  assert.deepEqual(at, [0, 20000, 40000]);
  assert.equal(c.t, 60000, "마감을 넘겨 기다리지 않음");
});

// Codex 지적: 불일치 빌드를 읽은 뒤 마지막 조회가 null·예외이면 이전 빌드가 seen에 남아 '확인 안 됨' 대신 옛 커밋을 보고했다.
test("waitForLive: 불일치 뒤 마지막 조회가 null·예외·빈 값이면 seen은 null (Codex 지적)", async () => {
  const tails = [async () => null, async () => { throw new Error("network"); }, async () => "", async () => undefined];
  for (const [i, tail] of tails.entries()) {
    const c = fakeClock();
    let n = 0;
    const r = await waitForLive({ fetchBuild: async () => (++n === 1 ? "0ld0000" : tail()), matches: async () => false, deadline: 40000, now: c.now, sleep: c.sleep });
    assert.equal(n, 2, `tail ${i}`);
    assert.deepEqual(r, { ok: false, seen: null }, `tail ${i}`);
  }
});

test("waitForLive: 불일치 뒤 null·예외가 마감에 도착해도 seen은 null (Codex 지적)", async () => {
  for (const fail of [false, true]) {
    const c = fakeClock();
    let n = 0, judged = 0;
    const r = await waitForLive({
      fetchBuild: async () => { if (++n === 1) return "0ld0000"; c.t = 60000; if (fail) throw new Error("abort"); return null; },
      matches: async () => { judged++; return false; }, deadline: 60000, now: c.now, sleep: c.sleep,
    });
    assert.deepEqual(r, { ok: false, seen: null }, `fail=${fail}`);
    assert.equal(judged, 1, "마감에 온 null은 판정하지 않음");
  }
});

test("waitForLive: 조회 순서 두 방향 — 마지막 읽은 값이 seen (Codex 지적)", async () => {
  const run = async (seq, deadline) => {
    const c = fakeClock();
    let n = 0;
    return waitForLive({ fetchBuild: async () => seq[Math.min(n++, seq.length - 1)], matches: async () => false, deadline, now: c.now, sleep: c.sleep });
  };
  assert.deepEqual(await run([null, "0ld0000"], 40000), { ok: false, seen: "0ld0000" }, "null → 불일치");
  assert.deepEqual(await run(["aaa1111", "bbb2222"], 40000), { ok: false, seen: "bbb2222" }, "불일치 A → B");
  assert.deepEqual(await run(["aaa1111", null, "bbb2222", null], 80000), { ok: false, seen: null }, "되풀이 끝이 null");
});

// 경우 표 보완: seen을 '마지막으로 읽은 값'으로 바꾼 뒤의 되풀이·판정 실패·경계.
test("waitForLive: 옛 빌드 뒤 null만 되풀이되면 마감까지 다시 시도하고 seen은 null, 판정은 옛 빌드 1회뿐", async () => {
  const c = fakeClock();
  const at = [];
  const judged = [];
  const r = await waitForLive({ fetchBuild: async () => { at.push(c.t); return at.length === 1 ? "0ld0000" : null; }, matches: async (s) => { judged.push(s); return false; }, deadline: 100000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: null });
  assert.deepEqual(at, [0, 20000, 40000, 60000, 80000], "마감까지 20초마다 다시 시도");
  assert.deepEqual(judged, ["0ld0000"], "null은 판정하지 않음");
  assert.equal(c.t, 100000);
});

test("waitForLive: matches가 예외여도 읽은 빌드는 seen에 남고 ok:false (판정 실패는 읽기 실패가 아님)", async () => {
  for (const thrower of [async () => { throw new Error("git"); }, () => { throw new Error("sync"); }]) {
    const c = fakeClock();
    let n = 0;
    const r = await waitForLive({ fetchBuild: async () => (++n === 1 ? "0ld0000" : "new1111"), matches: thrower, deadline: 40000, now: c.now, sleep: c.sleep });
    assert.equal(n, 2);
    assert.deepEqual(r, { ok: false, seen: "new1111" }, "판정 예외 뒤에도 마지막으로 읽은 값");
  }
});

test("waitForLive: 옛 빌드 뒤 일치 빌드가 정확히 마감 시각에 오면 판정 없이 ok:false, seen은 그 빌드", async () => {
  const c = fakeClock();
  let n = 0, judged = 0;
  const r = await waitForLive({
    fetchBuild: async () => { if (++n === 1) return "0ld0000"; c.t = 40000; return "abc1234"; },
    matches: async (s) => { judged++; return s === "abc1234"; }, deadline: 40000, now: c.now, sleep: c.sleep,
  });
  assert.deepEqual(r, { ok: false, seen: "abc1234" });
  assert.equal(judged, 1, "마감에 온 응답은 판정하지 않음(옛 빌드 1회만)");
  // 마감 1ms 전이면 판정해 성공
  const c2 = fakeClock();
  let m = 0;
  const r2 = await waitForLive({ fetchBuild: async () => { if (++m === 1) return "0ld0000"; c2.t = 39999; return "abc1234"; }, matches: async (s) => s === "abc1234", deadline: 40000, now: c2.now, sleep: c2.sleep });
  assert.deepEqual(r2, { ok: true, seen: "abc1234" });
});

test("waitForLive: 남은 시간이 0·음수·NaN·-Infinity면 한 번도 읽지 않고 seen은 null", async () => {
  for (const [start, deadline] of [[5000, 5000], [5000, 4999], [5000, NaN], [5000, -Infinity], [NaN, 5000]]) {
    const c = fakeClock(start);
    let fetches = 0, judged = 0;
    const r = await waitForLive({ fetchBuild: async () => { fetches++; return "abc1234"; }, matches: async () => { judged++; return true; }, deadline, now: c.now, sleep: c.sleep });
    assert.deepEqual(r, { ok: false, seen: null }, `start=${start} deadline=${deadline}`);
    assert.equal(fetches, 0);
    assert.equal(judged, 0);
    assert.deepEqual(c.sleeps, []);
  }
});

test("waitForLive: 요청 제한 시간은 min(20000, 남은 시간), 대기는 min(pollMs, 남은 시간)", async () => {
  const c = fakeClock();
  const limits = [];
  const r = await waitForLive({ fetchBuild: async (t) => { limits.push(t); return "0ld0000"; }, matches: async () => false, deadline: 45000, now: c.now, sleep: c.sleep });
  assert.deepEqual(limits, [20000, 20000, 5000], "남은 5000ms이면 5000");
  assert.deepEqual(c.sleeps, [20000, 20000, 5000]);
  assert.deepEqual(r, { ok: false, seen: "0ld0000" });
  // 요청이 시간을 쓰면 대기는 응답 뒤 남은 시간까지만
  const c2 = fakeClock();
  await waitForLive({ fetchBuild: async () => { c2.t += 3000; return null; }, matches: async () => false, deadline: 10000, now: c2.now, sleep: c2.sleep });
  assert.deepEqual(c2.sleeps, [7000]);
  // pollMs가 짧으면 pollMs씩
  const c3 = fakeClock();
  await waitForLive({ fetchBuild: async () => null, matches: async () => false, deadline: 16000, now: c3.now, sleep: c3.sleep, pollMs: 7000 });
  assert.deepEqual(c3.sleeps, [7000, 7000, 2000]);
});

test("waitForLive: 마감이 이미 지났거나 NaN이면 fetchBuild 호출 0회", async () => {
  for (const [start, deadline] of [[1000, 500], [1000, 1000], [0, NaN]]) {
    const c = fakeClock(start);
    let fetches = 0;
    const r = await waitForLive({ fetchBuild: async () => { fetches++; return "abc1234"; }, matches: async () => true, deadline, now: c.now, sleep: c.sleep });
    assert.equal(fetches, 0, `start=${start} deadline=${deadline}`);
    assert.deepEqual(r, { ok: false, seen: null });
    assert.deepEqual(c.sleeps, []);
  }
});

test("waitForLive: 기본 시계는 () => Date.now() 화살표다 (소스)", () => {
  const src = readFileSync(new URL("./deploy-verify.mjs", import.meta.url), "utf8");
  const at = src.indexOf("export async function waitForLive");
  assert.ok(at > 0);
  const end = src.indexOf("\nexport ", at + 1);
  const body = src.slice(at, end > 0 ? end : undefined);
  assert.ok(body.includes("now = () => Date.now()"), "now 기본값은 () => Date.now()");
  assert.ok(!body.includes("now = Date.now"), "now = Date.now는 진입 시점 참조를 고정함");
});

/** 가짜 git 실행기: 호출(인자·timeout)을 기록하고, on[명령]이 있으면 그 동작(시계 진행·예외)을 한다. */
function fakeRun(c, on = {}) {
  const calls = [];
  const run = async (args, timeoutMs) => { calls.push({ cmd: args[0], args, timeoutMs }); const f = on[args[0]]; if (f) return f(); return ""; };
  return { calls, run };
}

test("buildMatches: 접두사 일치면 git 0회로 true, 빈 EXPECT는 false", async () => {
  const c = fakeClock();
  const g = fakeRun(c);
  assert.equal(await buildMatches({ expect: FAKE_EXPECT, seen: FAKE_EXPECT.slice(0, 7), deadline: 60000, now: c.now, run: g.run }), true);
  assert.equal(await buildMatches({ expect: FAKE_EXPECT.slice(0, 7), seen: FAKE_EXPECT, deadline: 60000, now: c.now, run: g.run }), true);
  assert.equal(await buildMatches({ expect: "", seen: FAKE_EXPECT, deadline: 60000, now: c.now, run: g.run }), false);
  assert.equal(g.calls.length, 0);
});

test("buildMatches: 마감이 지났으면 git 0회·false, 남은 700ms면 timeout ≤ 700", async () => {
  const late = fakeClock(1000);
  const g1 = fakeRun(late);
  assert.equal(await buildMatches({ expect: FAKE_EXPECT, seen: "fedcba9", deadline: 1000, now: late.now, run: g1.run }), false);
  assert.equal(g1.calls.length, 0);
  const c = fakeClock(1000);
  const g2 = fakeRun(c);
  assert.equal(await buildMatches({ expect: FAKE_EXPECT, seen: "fedcba9", deadline: 1700, now: c.now, run: g2.run }), true);
  assert.deepEqual(g2.calls.map((x) => x.cmd), ["fetch", "merge-base"]);
  assert.deepEqual(g2.calls[0].args, ["fetch", "-q", "origin", "fedcba9"]);
  assert.deepEqual(g2.calls[1].args, ["merge-base", "--is-ancestor", FAKE_EXPECT, "fedcba9"]);
  for (const x of g2.calls) assert.ok(x.timeoutMs > 0 && x.timeoutMs <= 700, `timeout ${x.timeoutMs}`);
  assert.equal(g2.calls[0].timeoutMs, 700);
  // 남은 시간이 길어도 git 하나는 60초까지
  const g3 = fakeRun(c);
  await buildMatches({ expect: FAKE_EXPECT, seen: "fedcba9", deadline: 1000 + 600000, now: c.now, run: g3.run });
  assert.equal(g3.calls[0].timeoutMs, 60000);
});

test("buildMatches: fetch 뒤 마감 소진이면 merge-base 없이 false (fetch 예외 포함)", async () => {
  for (const throws of [false, true]) {
    const c = fakeClock(0);
    const g = fakeRun(c, { fetch: () => { c.t = 5000; if (throws) throw new Error("ETIMEDOUT"); } });
    assert.equal(await buildMatches({ expect: FAKE_EXPECT, seen: "fedcba9", deadline: 5000, now: c.now, run: g.run }), false, `throws=${throws}`);
    assert.deepEqual(g.calls.map((x) => x.cmd), ["fetch"], `throws=${throws}`);
  }
});

test("buildMatches: fetch 예외 뒤 merge-base 성공은 true, merge-base 예외·시간 초과는 false", async () => {
  const c = fakeClock(0);
  const ok = fakeRun(c, { fetch: () => { throw new Error("fetch failed"); } });
  assert.equal(await buildMatches({ expect: FAKE_EXPECT, seen: "fedcba9", deadline: 60000, now: c.now, run: ok.run }), true);
  assert.deepEqual(ok.calls.map((x) => x.cmd), ["fetch", "merge-base"]);
  const notAncestor = fakeRun(c, { "merge-base": () => { throw Object.assign(new Error("exit 1"), { status: 1 }); } });
  assert.equal(await buildMatches({ expect: FAKE_EXPECT, seen: "fedcba9", deadline: 60000, now: c.now, run: notAncestor.run }), false);
  const timedOut = fakeRun(c, { "merge-base": () => { c.t = 60000; throw Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }); } });
  assert.equal(await buildMatches({ expect: FAKE_EXPECT, seen: "fedcba9", deadline: 60000, now: c.now, run: timedOut.run }), false);
});

test("waitMsFrom: 설정 없음은 12분, 빈 값·숫자 아님·0·음수·오버플로는 null, 소수 밀리초는 내림", () => {
  assert.equal(waitMsFrom(undefined), 720000);
  assert.equal(waitMsFrom("12"), 720000);
  assert.equal(waitMsFrom("0.1"), 6000);
  assert.equal(waitMsFrom("0.016675"), 1000);
  for (const bad of ["", "   ", "abc", "0", "-1", "1e308", "Infinity", "NaN", "0.0000001"]) assert.equal(waitMsFrom(bad), null, JSON.stringify(bad));
});

const PROD = "https://prod.example.invalid";
const prodGets = (r) => r.calls.filter((c) => c.method === "GET" && c.url.startsWith(`${PROD}/`)).length;
const issueBody = (r) => JSON.parse(r.calls.find((c) => c.method === "POST" && c.url === `${API_REPO}/issues`).body).body;

function assertStuckFailsInTime(mockProd) {
    const r = runVerify("wait", { prodUrl: PROD, mockProd, waitMin: "0.1" });
    assert.notEqual(r.code, null, `60초 제한에 걸림${r.why}`);
    assert.equal(r.code, 1, r.why);
    assert.ok(prodGets(r) >= 1, r.why);
    assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
    assert.match(issueBody(r), /확인 안 됨/);
    assert.match(issueBody(r), /0\.1분이 지나도/);
    const limits = r.calls.filter((c) => c.method === "TIMEOUT").map((c) => c.ms);
    assert.ok(limits.length >= 1, `AbortSignal.timeout이 쓰여야 함${r.why}`);
    for (const ms of limits) assert.ok(Number.isInteger(ms) && ms > 0 && ms <= 6000, `제한 시간 ${ms}ms는 WAIT_MIN 0.1(6000ms) 안이어야 함`);
    assert.ok(r.elapsed < 20000, `경과 ${r.elapsed}ms`);
}

test("⑥ wait: 운영 주소가 응답하지 않으면(hang) WAIT_MIN 마감 안에 실패로 끝난다", () => {
  assertStuckFailsInTime("hang");
});

test("⑦ wait: 헤더 뒤 본문이 멈추면(bodyhang) WAIT_MIN 마감 안에 실패로 끝난다", () => {
  assertStuckFailsInTime("bodyhang");
});

test("⑬ wait: 응답 본문이 중간에 끊기면(truncated·bodyreset) 성공으로 치지 않는다", () => {
  for (const mockProd of ["truncated", "bodyreset"]) {
    const r = runVerify("wait", { prodUrl: PROD, mockProd, waitMin: "0.02" });
    assert.notEqual(r.code, null, `${mockProd}: 60초 제한에 걸림${r.why}`);
    assert.equal(r.code, 1, `${mockProd}${r.why}`);
    assert.ok(prodGets(r) >= 1, r.why);
    assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
    assert.match(issueBody(r), /확인 안 됨/, mockProd);
    assert.doesNotMatch(r.stderr ?? "", /TypeError|Unhandled/, mockProd);
  }
});

test("⑭ wait: 옛 빌드를 읽은 뒤 마지막 조회가 멈추거나 실패하면 '확인 안 됨'으로 보고 (Codex 지적)", () => {
  for (const mockProd of ["oldthenhang", "oldthenfail"]) {
    // 0.35분 = 21초: 옛 빌드 → 20초 대기(가짜 시계로 건너뜀) → 남은 약 1초 안에 두 번째 조회가 멈추거나 실패.
    const r = runVerify("wait", { prodUrl: PROD, mockProd, waitMin: "0.35", noGit: true });
    assert.notEqual(r.code, null, `${mockProd}: 60초 제한에 걸림${r.why}`);
    assert.equal(r.code, 1, mockProd + r.why);
    assert.ok(prodGets(r) >= 2, mockProd + r.why);
    assert.equal(r.count("POST", `${API_REPO}/issues`), 1, mockProd + r.why);
    assert.match(issueBody(r), /빌드가 확인 안 됨/, mockProd);
    assert.doesNotMatch(issueBody(r), /fedcba9/, mockProd);
  }
});

test("⑮ wait: 옛 빌드를 읽은 뒤 마지막 응답 본문이 끊기면(truncated·bodyreset) 옛 커밋 대신 '확인 안 됨'으로 보고", () => {
  for (const mockProd of ["oldthentruncated", "oldthenbodyreset"]) {
    const r = runVerify("wait", { prodUrl: PROD, mockProd, waitMin: "0.35", noGit: true });
    assert.notEqual(r.code, null, `${mockProd}: 60초 제한에 걸림${r.why}`);
    assert.equal(r.code, 1, mockProd + r.why);
    assert.ok(prodGets(r) >= 2, mockProd + r.why);
    assert.equal(r.count("POST", `${API_REPO}/issues`), 1, mockProd + r.why);
    assert.match(issueBody(r), /빌드가 확인 안 됨/, mockProd);
    assert.doesNotMatch(issueBody(r), /fedcba9/, mockProd);
    assert.doesNotMatch(r.stderr ?? "", /TypeError|Unhandled/, mockProd);
  }
});

test("⑧ wait: 일치 응답이 마감 뒤에 오면(late) 실패로 본다", () => {
  const r = runVerify("wait", { prodUrl: PROD, mockProd: "late", waitMin: "12" });
  assert.equal(r.code, 1, r.why);
  assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
  assert.match(issueBody(r), new RegExp(`12분이 지나도 .*빌드가 ${FAKE_EXPECT.slice(0, 7)}`));
});

test("⑨ wait: WAIT_MIN 설정 없음은 기본 12분(11분 늦음은 성공, 13분 늦음은 실패)", () => {
  const early = runVerify("wait", { prodUrl: PROD, mockProd: "late", lateMin: 11, waitMin: null });
  assert.equal(early.code, 0, early.why);
  assert.equal(early.calls.filter((c) => c.method === "POST").length, 0, early.why);
  const late = runVerify("wait", { prodUrl: PROD, mockProd: "late", lateMin: 13, waitMin: null });
  assert.equal(late.code, 1, late.why);
  assert.equal(late.count("POST", `${API_REPO}/issues`), 1, late.why);
  assert.match(issueBody(late), /12분이 지나도/);
});

test("⑩ wait: EXPECT 없음·빈 값·공백이면 종료 코드 1, Issue를 닫지 않는다", () => {
  for (const expect of [null, "", "   "]) {
    const r = runVerify("wait", { prodUrl: PROD, expect, openIssue: true });
    const tag = `EXPECT=${JSON.stringify(expect)}`;
    assert.equal(r.code, 1, tag + r.why);
    assert.equal(r.count("PATCH", `${API_REPO}/issues/7`), 0, tag + r.why);
    assert.equal(r.count("POST", `${API_REPO}/issues/7/comments`), 1, tag + r.why);
    const c = r.calls.find((x) => x.method === "POST" && x.url === `${API_REPO}/issues/7/comments`);
    assert.match(JSON.parse(c.body).body, /확인 못 함 — EXPECT 없음/);
    assert.doesNotMatch(JSON.parse(c.body).body, /^해결:/);
    assert.equal(prodGets(r), 0, tag + r.why);
    assert.doesNotMatch(r.stderr, /TypeError|Cannot read/, tag + r.why);
  }
});

test("⑪ wait: WAIT_MIN 빈 값·숫자 아님·0·음수·1e308이면 바로 종료 코드 1", () => {
  for (const waitMin of ["", "abc", "0", "-1", "1e308"]) {
    const r = runVerify("wait", { prodUrl: PROD, waitMin });
    const tag = `WAIT_MIN=${JSON.stringify(waitMin)}`;
    assert.notEqual(r.code, null, tag + r.why);
    assert.equal(r.code, 1, tag + r.why);
    assert.equal(prodGets(r), 0, tag + r.why);
    assert.equal(r.count("POST", `${API_REPO}/issues`), 1, tag + r.why);
    assert.match(issueBody(r), /확인 못 함 — WAIT_MIN/);
    assert.ok(r.elapsed < 20000, `${tag} 경과 ${r.elapsed}ms`);
  }
});

test("⑫ wait: WAIT_MIN 0.016675(소수 밀리초)도 정상 응답이면 성공", () => {
  const r = runVerify("wait", { prodUrl: PROD, waitMin: "0.016675" });
  assert.equal(r.code, 0, r.why);
  assert.ok(prodGets(r) >= 1, r.why);
  assert.equal(r.calls.filter((c) => c.method === "POST").length, 0, r.why);
  for (const ms of r.calls.filter((c) => c.method === "TIMEOUT").map((c) => c.ms)) assert.ok(Number.isInteger(ms) && ms <= 1000, `제한 시간 ${ms}`);
});

