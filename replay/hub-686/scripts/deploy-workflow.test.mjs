// deploy.yml '업데이트 세기' 단계를 실제 bash로 돌려 실행 요약이 맞는지 본다 (상황판 2.73.0).
// 계기: 태그 prod-deployed가 없을 때도 요약이 '마지막 배포 이후 업데이트 10개'라고 거짓으로 적었다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, copyFileSync, chmodSync, existsSync } from "node:fs";
import { screenChangedResult, changedPaths, parseNameOnlyZ, buildFromHtml, screenFiles, screenCommits, driftMinutes, driftAge, SCREEN_PATH_RE, COMPARE_FILES_CAP, COMMIT_FILE_PAGES_CAP, COMMIT_FILES_API_CAP, DRIFT_BUDGET_MS, REQUEST_TIMEOUT_MS, nextLink, isGithubApiUrl, ghPage, collectCommitFiles, waitForLive, buildMatches, parseWaitMin } from "./deploy-verify.mjs";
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
const MOCK_FETCH_SRC = `
import { appendFileSync } from "node:fs";
// 가변 시계: MOCK_PROD=late가 off를 올려 '응답이 마감 뒤에 옴'을 만든다(waitForLive의 () => Date.now()가 읽는다).
let off = 0;
const realNow = Date.now;
Date.now = () => realNow() + off;
// AbortSignal.timeout에 넘어온 제한 시간을 기록한다(WAIT_MIN 제한이 실제로 쓰였는지 단언용).
const realTimeout = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = (ms) => { appendFileSync(process.env.MOCK_LOG, JSON.stringify({ url: "", method: "TIMEOUT", ms }) + "\\n"); return realTimeout(ms); };
// 참조된 타이머로 이벤트 루프를 붙잡고, signal이 중단되면 풀고 reject한다. signal이 없으면 끝없이 기다린다.
const hang = (signal) => new Promise((_, reject) => {
  const keep = setInterval(() => {}, 1000);
  if (!signal) return;
  const stop = () => { clearInterval(keep); reject(signal.reason); };
  if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
});
const API = "https://api.github.com/repos/o/r";
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const method = (init.method ?? "GET").toUpperCase();
  appendFileSync(process.env.MOCK_LOG, JSON.stringify({ url, method, body: init.body ?? null }) + "\\n");
  if (method === "GET" && url === API) return json(200, { homepage: process.env.MOCK_HOMEPAGE || null });
  if (method === "GET" && url.startsWith(API + "/issues?labels=")) return json(200, process.env.MOCK_OPEN_ISSUE ? [{ number: 7 }] : []);
  if (method === "POST" && url === API + "/issues") return json(201, {});
  if (method === "POST" && url === API + "/issues/7/comments") return json(201, {});
  if (method === "GET" && url.startsWith("https://prod.example.invalid/")) {
    const mode = process.env.MOCK_PROD;
    if (mode === "hang") return hang(init.signal);
    if (mode === "bodyhang") return { ok: true, status: 200, text: () => hang(init.signal) };
    if (mode === "late") off = 13 * 60000;
    return new Response('<html><head><meta name="orch-build" content="' + process.env.EXPECT + '"></head></html>', { status: 200, headers: { "content-type": "text/html" } });
  }
  throw new Error("mock fetch: 허용 안 된 주소 " + method + " " + url);
};
`;

// waitMin: 문자열이면 WAIT_MIN으로, null이면 WAIT_MIN을 넣지 않는다(기본 12분 확인용). expect: null이면 EXPECT를 넣지 않는다.
function runVerify(mode, { prodUrl, homepage, openIssue = false, stepSummary = false, mockProd, waitMin = "1", expect = FAKE_EXPECT } = {}) {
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
    ...(prodUrl ? { ORCH_PROD_URL: prodUrl } : {}),
    ...(homepage ? { MOCK_HOMEPAGE: homepage } : {}),
    ...(openIssue ? { MOCK_OPEN_ISSUE: "1" } : {}),
    ...(stepSummary ? { GITHUB_STEP_SUMMARY: summary } : {}),
  };
  const root = fileURLToPath(new URL("..", import.meta.url));
  const script = fileURLToPath(new URL("./deploy-verify.mjs", import.meta.url));
  const t0 = Date.now();
  const r = spawnSync("node", ["--import", pathToFileURL(mock).href, script, mode], { cwd: root, env, encoding: "utf8", timeout: 60000 });
  const elapsedMs = Date.now() - t0;
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const count = (method, url) => calls.filter((c) => c.method === method && c.url === url).length;
  const why = `\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}\n--- calls ---\n${JSON.stringify(calls, null, 1)}`;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, calls, count, why, elapsedMs, summary: readFileSync(summary, "utf8") };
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

// ── wait 마감(WAIT_MIN)을 요청·본문 읽기·대기·git 호출 모두에서 지킨다 ──
// 가짜 시계: t는 손으로 옮기고, sleep은 시계를 앞으로 옮긴다.
function fakeClock(start = 1_000_000) {
  const c = { t: start, sleeps: [] };
  c.now = () => c.t;
  c.sleep = async (ms) => { c.sleeps.push(ms); c.t += ms; };
  return c;
}
const MATCH = "abcdef1234567890abcdef1234567890abcdef12";

test("waitForLive: 소스의 now 기본값은 () => Date.now() 화살표다", () => {
  const src = readFileSync(new URL("./deploy-verify.mjs", import.meta.url), "utf8");
  const at = src.indexOf("export async function waitForLive");
  assert.ok(at > 0);
  const head = src.slice(at, src.indexOf("\n", at));
  assert.ok(head.includes("now = () => Date.now()"), head);
  assert.ok(!head.includes("now = Date.now"), head);
  const bm = src.slice(src.indexOf("export async function buildMatches"));
  assert.ok(bm.slice(0, bm.indexOf("\n")).includes("now = () => Date.now()"));
});

test("waitForLive: 마감 전에 일치하면 ok:true", async () => {
  const c = fakeClock();
  const answers = ["0000000", MATCH];
  const r = await waitForLive({ fetchBuild: async () => answers.shift(), matches: async (s) => s === MATCH, deadline: c.t + 60000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: true, seen: MATCH });
  assert.deepEqual(c.sleeps, [20000]);
});

test("waitForLive: 응답 뒤 시계가 마감 이상이면 일치해도 ok:false", async () => {
  const c = fakeClock();
  const deadline = c.t + 60000;
  let matchCalls = 0;
  const r = await waitForLive({ fetchBuild: async () => { c.t = deadline; return MATCH; }, matches: async () => { matchCalls++; return true; }, deadline, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: MATCH });
  assert.equal(matchCalls, 0);
});

test("waitForLive: matches가 시계를 마감 이상으로 옮긴 뒤 true여도 ok:false", async () => {
  const c = fakeClock();
  const deadline = c.t + 60000;
  const r = await waitForLive({ fetchBuild: async () => MATCH, matches: async () => { c.t = deadline + 1; return true; }, deadline, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: MATCH });
});

test("waitForLive: fetchBuild 제한 시간은 min(20000, 남은 시간), sleep은 min(pollMs, 남은 시간)", async () => {
  const c = fakeClock();
  const timeouts = [];
  const r = await waitForLive({ fetchBuild: async (t) => { timeouts.push(t); return null; }, matches: async () => true, deadline: c.t + 45000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: null });
  // 남은 45000 → 20000, 25000 → 20000, 5000 → 5000
  assert.deepEqual(timeouts, [20000, 20000, 5000]);
  assert.deepEqual(c.sleeps, [20000, 20000, 5000]);
  // pollMs가 다르면 그 값과 남은 시간 중 작은 쪽
  const c2 = fakeClock();
  await waitForLive({ fetchBuild: async () => null, matches: async () => true, deadline: c2.t + 7000, now: c2.now, sleep: c2.sleep, pollMs: 3000 });
  assert.deepEqual(c2.sleeps, [3000, 3000, 1000]);
});

test("waitForLive: fetchBuild가 늘 null이면 마감까지 다시 시도하고 ok:false, seen:null", async () => {
  const c = fakeClock();
  let calls = 0;
  const r = await waitForLive({ fetchBuild: async () => { calls++; return null; }, matches: async () => true, deadline: c.t + 100000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: null });
  assert.equal(calls, 5);
  assert.equal(c.t, 1_000_000 + 100000);
});

test("waitForLive: 앞 회차 값이 있어도 마지막 회차가 null이면 seen은 null", async () => {
  const c = fakeClock();
  const answers = ["1111111", null];
  const r = await waitForLive({ fetchBuild: async () => answers.shift() ?? null, matches: async () => false, deadline: c.t + 40000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: null });
});

test("waitForLive: 마감이 이미 지났거나 NaN이면 fetchBuild 0회", async () => {
  for (const off of [0, -1]) {
    const c = fakeClock();
    let calls = 0;
    const r = await waitForLive({ fetchBuild: async () => { calls++; return MATCH; }, matches: async () => true, deadline: c.t + off, now: c.now, sleep: c.sleep });
    assert.deepEqual(r, { ok: false, seen: null });
    assert.equal(calls, 0);
  }
  let calls = 0;
  const r = await waitForLive({ fetchBuild: async () => { calls++; return MATCH; }, matches: async () => true, deadline: NaN, sleep: async () => {} });
  assert.deepEqual(r, { ok: false, seen: null });
  assert.equal(calls, 0);
});

test("waitForLive: fetchBuild·matches가 던져도 reject하지 않는다", async () => {
  const c = fakeClock();
  let fetches = 0;
  const r = await waitForLive({ fetchBuild: async () => { fetches++; throw new Error("boom"); }, matches: async () => true, deadline: c.t + 30000, now: c.now, sleep: c.sleep });
  assert.deepEqual(r, { ok: false, seen: null });
  assert.equal(fetches, 2);
  // matches가 던지면 false로 보고 다시 시도 → 두 번째에 true
  const c2 = fakeClock();
  let n = 0;
  const r2 = await waitForLive({ fetchBuild: async () => MATCH, matches: async () => { if (++n === 1) throw new Error("git boom"); return true; }, deadline: c2.t + 60000, now: c2.now, sleep: c2.sleep });
  assert.deepEqual(r2, { ok: true, seen: MATCH });
  assert.equal(n, 2);
  // matches가 늘 던지면 마감 종료(reject 없음)
  const c3 = fakeClock();
  const r3 = await waitForLive({ fetchBuild: async () => MATCH, matches: async () => { throw new Error("x"); }, deadline: c3.t + 30000, now: c3.now, sleep: c3.sleep });
  assert.deepEqual(r3, { ok: false, seen: MATCH });
});

test("buildMatches: 접두사 일치면 run 0회로 true", async () => {
  let runs = 0;
  const run = () => { runs++; };
  assert.equal(await buildMatches({ expect: MATCH, seen: MATCH.slice(0, 7), deadline: 0, now: () => 1, run }), true);
  assert.equal(await buildMatches({ expect: MATCH.slice(0, 7), seen: MATCH, deadline: 0, now: () => 1, run }), true);
  assert.equal(runs, 0);
});

test("buildMatches: 마감이 지났으면 run 0회·false, 남은 700ms면 timeout ≤ 700", async () => {
  const calls = [];
  const run = (args, t) => { calls.push({ args, t }); };
  assert.equal(await buildMatches({ expect: MATCH, seen: "1234567", deadline: 1000, now: () => 1000, run }), false);
  assert.equal(await buildMatches({ expect: MATCH, seen: "1234567", deadline: 1000, now: () => 2000, run }), false);
  assert.equal(calls.length, 0);
  assert.equal(await buildMatches({ expect: MATCH, seen: "1234567", deadline: 1700, now: () => 1000, run }), true);
  assert.deepEqual(calls.map((c) => c.args[0]), ["fetch", "merge-base"]);
  assert.deepEqual(calls[0].args, ["fetch", "-q", "origin", "1234567"]);
  assert.deepEqual(calls[1].args, ["merge-base", "--is-ancestor", MATCH, "1234567"]);
  for (const c of calls) assert.ok(c.t <= 700 && c.t >= 1, String(c.t));
  // 남은 시간이 길어도 60000을 넘지 않는다
  const long = [];
  await buildMatches({ expect: MATCH, seen: "1234567", deadline: 10_000_000, now: () => 0, run: (a, t) => { long.push(t); } });
  assert.deepEqual(long, [60000, 60000]);
});

test("buildMatches: fetch 뒤 시계가 마감 이상이면 merge-base를 부르지 않고 false", async () => {
  let t = 0;
  const calls = [];
  const r = await buildMatches({ expect: MATCH, seen: "1234567", deadline: 5000, now: () => t, run: (args) => { calls.push(args[0]); t = 5000; } });
  assert.equal(r, false);
  assert.deepEqual(calls, ["fetch"]);
});

test("buildMatches: fetch 예외 뒤 마감이 소진되면 merge-base 없이 false", async () => {
  let t = 0;
  const calls = [];
  const r = await buildMatches({ expect: MATCH, seen: "1234567", deadline: 5000, now: () => t, run: (args) => { calls.push(args[0]); t = 6000; throw new Error("timeout"); } });
  assert.equal(r, false);
  assert.deepEqual(calls, ["fetch"]);
});

test("buildMatches: run 예외를 호출별로 잡고 merge-base 성공이면 true, 실패·시간 초과면 false", async () => {
  const base = { expect: MATCH, seen: "1234567", deadline: 100000, now: () => 0 };
  // fetch 예외 → 무시하고 merge-base 성공 → true
  const seq = [];
  assert.equal(await buildMatches({ ...base, run: (a) => { seq.push(a[0]); if (a[0] === "fetch") throw new Error("fetch fail"); } }), true);
  assert.deepEqual(seq, ["fetch", "merge-base"]);
  // merge-base 실패(조상 아님) → false
  assert.equal(await buildMatches({ ...base, run: (a) => { if (a[0] === "merge-base") throw Object.assign(new Error("not ancestor"), { status: 1 }); } }), false);
  // merge-base 시간 초과(execFileSync ETIMEDOUT) → false, 던지지 않음
  assert.equal(await buildMatches({ ...base, run: (a) => { if (a[0] === "merge-base") throw Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }); } }), false);
  // async run의 reject도 잡는다
  assert.equal(await buildMatches({ ...base, run: async () => { throw new Error("x"); } }), false);
  // 빈 값은 비교하지 않고 false
  assert.equal(await buildMatches({ ...base, expect: "", run: () => {} }), false);
});

test("parseWaitMin: 설정 없음은 12분, 소수 밀리초는 내림, 잘못된 값·오버플로는 null", () => {
  assert.equal(parseWaitMin(undefined), 720000);
  assert.equal(parseWaitMin("12"), 720000);
  assert.equal(parseWaitMin("0.1"), 6000);
  assert.equal(parseWaitMin("0.016675"), 1000);
  for (const bad of ["", "  ", "abc", "0", "-1", "NaN", "Infinity", "1e308", "1e20"]) assert.equal(parseWaitMin(bad), null, bad);
});

const timeoutsOf = (r) => r.calls.filter((c) => c.method === "TIMEOUT").map((c) => c.ms);

test("wait: 운영 주소가 응답하지 않으면(hang) WAIT_MIN=0.1 제한 안에 끝나고 종료 코드 1, [deploy] Issue", () => {
  const r = runVerify("wait", { prodUrl: "https://prod.example.invalid", mockProd: "hang", waitMin: "0.1" });
  assert.notEqual(r.code, null, r.why);
  assert.equal(r.code, 1, r.why);
  assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
  assert.match(JSON.parse(r.calls.find((c) => c.method === "POST" && c.url === `${API_REPO}/issues`).body).body, /확인 안 됨/);
  const ts = timeoutsOf(r);
  assert.ok(ts.length >= 1 && ts.every((ms) => ms > 0 && ms <= 6000), `${JSON.stringify(ts)}${r.why}`);
  assert.ok(r.elapsedMs < 20000, String(r.elapsedMs));
});

test("wait: 본문 읽기가 멈춰도(bodyhang) WAIT_MIN=0.1 제한 안에 끝나고 종료 코드 1, [deploy] Issue", () => {
  const r = runVerify("wait", { prodUrl: "https://prod.example.invalid", mockProd: "bodyhang", waitMin: "0.1" });
  assert.notEqual(r.code, null, r.why);
  assert.equal(r.code, 1, r.why);
  assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
  assert.match(JSON.parse(r.calls.find((c) => c.method === "POST" && c.url === `${API_REPO}/issues`).body).body, /확인 안 됨/);
  const ts = timeoutsOf(r);
  assert.ok(ts.length >= 1 && ts.every((ms) => ms > 0 && ms <= 6000), `${JSON.stringify(ts)}${r.why}`);
  assert.ok(r.elapsedMs < 20000, String(r.elapsedMs));
});

test("wait: 응답 직전 시계가 13분 지나면(late, WAIT_MIN=12) 같은 빌드여도 종료 코드 1, [deploy] Issue", () => {
  const r = runVerify("wait", { prodUrl: "https://prod.example.invalid", mockProd: "late", waitMin: "12" });
  assert.equal(r.code, 1, r.why);
  assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
  assert.match(r.stdout, /12분이 지나도/);
});

test("wait: WAIT_MIN 설정 없음은 기본 12분 — 즉시 일치면 성공, 13분 뒤 응답이면 실패", () => {
  const ok = runVerify("wait", { prodUrl: "https://prod.example.invalid", waitMin: null });
  assert.equal(ok.code, 0, ok.why);
  assert.deepEqual(timeoutsOf(ok), [REQUEST_TIMEOUT_MS], ok.why);
  const late = runVerify("wait", { prodUrl: "https://prod.example.invalid", waitMin: null, mockProd: "late" });
  assert.equal(late.code, 1, late.why);
  assert.match(late.stdout, /12분이 지나도/);
});

test("wait: WAIT_MIN 0.016675(소수 밀리초)는 정상 응답이면 성공", () => {
  const r = runVerify("wait", { prodUrl: "https://prod.example.invalid", waitMin: "0.016675" });
  assert.equal(r.code, 0, r.why);
  assert.doesNotMatch(r.stderr, /RangeError|ERR_OUT_OF_RANGE/);
  assert.ok(timeoutsOf(r).every((ms) => Number.isInteger(ms) && ms <= 1000), r.why);
});

test("wait: WAIT_MIN이 빈 값·숫자 아님·0·음수·1e308이면 바로 종료 코드 1로 실패 보고", () => {
  for (const waitMin of ["", "abc", "0", "-5", "1e308"]) {
    const r = runVerify("wait", { prodUrl: "https://prod.example.invalid", waitMin });
    assert.equal(r.code, 1, `${waitMin}${r.why}`);
    assert.ok(r.elapsedMs < 20000, String(r.elapsedMs));
    assert.equal(r.calls.filter((c) => c.url.startsWith("https://prod.example.invalid/")).length, 0, r.why);
    assert.equal(r.count("POST", `${API_REPO}/issues`), 1, r.why);
    assert.match(r.stdout, /WAIT_MIN 값이 잘못됨/);
  }
});

test("wait: EXPECT 없음·빈 값·공백이면 종료 코드 1, 예외 없이 실패 보고, [deploy] Issue를 닫지 않는다", () => {
  for (const expect of [null, "", "   "]) {
    const r = runVerify("wait", { prodUrl: "https://prod.example.invalid", openIssue: true, expect });
    assert.equal(r.code, 1, `${JSON.stringify(expect)}${r.why}`);
    assert.doesNotMatch(r.stderr, /TypeError|Cannot read/, r.why);
    assert.match(r.stdout, /확인 못 함 — EXPECT 없음/);
    assert.equal(r.calls.filter((c) => c.method === "PATCH").length, 0, r.why);
    assert.equal(r.count("POST", `${API_REPO}/issues/7/comments`), 1, r.why);
    assert.match(JSON.parse(r.calls.find((c) => c.method === "POST").body).body, /EXPECT 없음/);
  }
});

