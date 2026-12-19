// 2.103.0 Claude 주간 사용량 잠금 — 상황판 쪽 재발 방지.
// ① weeklyLock.ts(화면) 규칙 = scripts/orch/core.mjs(엔진) 규칙 (같은 값이면 같은 잠금 %·같은 잠김 판정)
// ② POST claude-cap: 10단위만 저장, 저장한 값 = 다음 GET 화면 값, 엔진을 깨움
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import Module from "node:module";
import { WEEKLY_CAP_LABEL, WEEKLY_MEMO_LABEL, HUB_REPO, SANDBOX_REPO, capFor, capValue, parseWeekMemo, pickWeekReading, validCap, weekMemo, weeklyCapSaveText, weeklyLockLines, weeklyLockView, kstShort, type WeekReading } from "./weeklyLock";
import { resetRepoCacheForTest } from "./repoCache";
import { resetCodexCacheForTest } from "./codexLive";
import { claudeLive, resetLiveCacheForTest } from "./liveUsage";
import { awaitWeekMemoIdle, resetWeekMemoSyncForTest, syncWeekMemo } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { PATCH_NOTES } from "../patchnotes";

type Core = {
  validCap: (v: unknown) => number | null;
  capFor: (raw: unknown, nowMs: number) => number;
  capValue: (pct: unknown, resetsAt: unknown, nowMs: number) => string | null;
  weekMemo: (r: WeekReading) => string;
  parseWeekMemo: (d: unknown) => WeekReading | null;
  pickWeekReading: (rs: unknown[], nowMs: number) => WeekReading | null;
  weeklyLockReason: (r: WeekReading | null, cap: number, nowMs: number) => string | null;
  WEEKLY_CAP_STEPS: number[];
  WEEKLY_CAP_DEFAULT: number;
  WEEKLY_CAP_LABEL: string;
  WEEKLY_MEMO_LABEL: string;
};
async function core(): Promise<Core> {
  const { pathToFileURL } = await import("node:url");
  return (new Function("p", "return import(p)") as (p: string) => Promise<Core>)(pathToFileURL(path.resolve("scripts/orch/core.mjs")).href);
}

const NOW = Date.parse("2026-12-18T06:00:00Z");
const RESET = "2026-12-24T15:00:00.000Z";
const iso = (min: number) => new Date(NOW + min * 60_000).toISOString();

test("2.103.0 화면 규칙 = 엔진 규칙(10단위·초기화 후 50·메모 형식·최신 기록 고르기·잠김 판정)", async () => {
  const C = await core();
  assert.equal(C.WEEKLY_CAP_LABEL, WEEKLY_CAP_LABEL);
  assert.equal(C.WEEKLY_MEMO_LABEL, WEEKLY_MEMO_LABEL);
  assert.equal(C.WEEKLY_CAP_DEFAULT, 50);
  const caps: unknown[] = [0, 5, 10, "10", 20, 49, 50, 55, 60, 70, 80, 90, 100, 110, "abc", "", null, undefined, " 30 ", "50%", 50.5, -10];
  for (const v of caps) assert.equal(validCap(v), C.validCap(v), `validCap(${JSON.stringify(v)})`);
  const nows = [NOW, Date.parse(RESET) - 1, Date.parse(RESET), Date.parse(RESET) + 1, NOW - 9 * 24 * 3600_000];
  const raws = ["", `70@${RESET}`, `55@${RESET}`, `30@${iso(-1)}`, `100@${RESET}`, "70", `70@${new Date(NOW + 9 * 24 * 3600_000).toISOString()}`, "abc@x"];
  for (const n of nows) for (const r of raws) assert.equal(capFor(r, n), C.capFor(r, n), `capFor(${r}, ${n})`);
  for (const p of [10, 55, 70, "abc"]) for (const r of [RESET, null, iso(-1), "x"]) assert.equal(capValue(p, r, NOW), C.capValue(p, r, NOW), `capValue(${p}, ${r})`);
  const readings: WeekReading[] = [
    { pct: 63.4, resetsAt: RESET, checkedAt: iso(-5) },
    { pct: 40, resetsAt: RESET, checkedAt: iso(-60) },
    { pct: 100, resetsAt: iso(-60), checkedAt: iso(-3 * 24 * 60) },
    { pct: 90, resetsAt: RESET, checkedAt: iso(30) },
  ];
  for (const r of readings) {
    assert.equal(weekMemo(r), C.weekMemo(r));
    assert.deepEqual(parseWeekMemo(weekMemo(r)), C.parseWeekMemo(C.weekMemo(r)));
  }
  for (const set of [readings, readings.slice(1), readings.slice(2), [readings[1], readings[0]], []]) {
    assert.deepEqual(pickWeekReading(set, NOW), C.pickWeekReading(set, NOW));
  }
  // 잠김 판정: 화면의 locked = 엔진이 잠금 이유를 만드는지
  for (const cap of [`50@${RESET}`, `60@${RESET}`, `70@${RESET}`, "", `30@${iso(-1)}`]) {
    for (const set of [readings, readings.slice(1), readings.slice(2)]) {
      const v = weeklyLockView(cap, set, NOW);
      assert.equal(v.cap, C.capFor(cap, NOW));
      assert.equal(v.locked, C.weeklyLockReason(C.pickWeekReading(set, NOW), C.capFor(cap, NOW), NOW) !== null, `${cap} ${JSON.stringify(set)}`);
    }
  }
});

test("2.103.0 화면 상태: 기한 지난 저장값은 50과 기한 없음, 유효하면 그 주 초기화 시각", () => {
  assert.deepEqual(weeklyLockView(`70@${RESET}`, [], NOW), { cap: 70, stored: `70@${RESET}`, reading: null, locked: false, capUntil: RESET });
  const old = weeklyLockView(`50@${iso(-1)}`, [], NOW);
  assert.equal(old.cap, 50);
  assert.equal(old.capUntil, null, "지난 주 기한은 보여 주지 않음");
  const r = { pct: 51, resetsAt: RESET, checkedAt: iso(-1) };
  assert.equal(weeklyLockView("", [r], NOW).locked, true, "저장값 없으면 기본 50%로 잠김");
  assert.equal(weeklyLockView(`60@${RESET}`, [r], NOW).locked, false);
});

// ---------------------------------------------------------------- route.ts claude-cap

const buildRoot = path.resolve(__dirname, "../..");
type Resolve = (request: string, ...rest: unknown[]) => string;
const M = Module as unknown as { _resolveFilename: Resolve };
const origResolve = M._resolveFilename;
M._resolveFilename = function (request: string, ...rest: unknown[]) {
  return origResolve.call(this, request.startsWith("@/") ? path.join(buildRoot, request.slice(2)) : request, ...rest);
};

const ADMIN = "test-admin-token-for-weekly-lock";
const REPO = "o/r";
type Call = { host: string; method: string; path: string; body?: string };
/** 실시간 Claude(Anthropic) 가짜 응답: live 가 있으면 usage 가 그 값을 주고, fail 이면 usage 500 · messages 401. */
type LiveOpt = { live?: { pct: number; resetsAt: string }; fail?: boolean };

/**
 * 2.104.6 허브 메모 실패 흉내(선택, 테스트가 중간에 값을 바꿀 수 있게 객체를 참조로 넘긴다):
 *   failMemoWrites    = N → 허브 WEEKLY_MEMO_LABEL 라벨 PATCH·POST 처음 N번 500
 *   failMemoReads     = true → 어느 저장소든 WEEKLY_MEMO_LABEL 라벨 GET 500
 *   failHubMemoReads  = N → 허브 WEEKLY_MEMO_LABEL 라벨 GET 처음 N번 500
 *   timeoutHubMemoReads = N → 허브 WEEKLY_MEMO_LABEL 라벨 GET 처음 N번 fetch가 TimeoutError로 실패
 */
//   gateMemoWrites    = Promise → 허브 WEEKLY_MEMO_LABEL 라벨 PATCH가 이 Promise가 풀릴 때까지 기다림(진행 중 흉내)
type MemoOpts = { failMemoWrites?: number; failMemoReads?: boolean; failHubMemoReads?: number; timeoutHubMemoReads?: number; gateMemoWrites?: Promise<void> };

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, memoOpts: MemoOpts = {}) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    calls.push({ host: u.hostname, method, path: u.pathname, body: init?.body ? String(init.body) : undefined });
    const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "api.github.com") {
      const memoPath = `/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
      const isMemoGet = method === "GET" && u.pathname.endsWith(memoPath);
      const isHub = u.pathname.startsWith(`/repos/${HUB_REPO}/`);
      if (isMemoGet && memoOpts.failMemoReads) return json(500, {});
      if (isMemoGet && isHub && (memoOpts.timeoutHubMemoReads ?? 0) > 0) {
        memoOpts.timeoutHubMemoReads!--;
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      if (isMemoGet && isHub && (memoOpts.failHubMemoReads ?? 0) > 0) { memoOpts.failHubMemoReads!--; return json(500, {}); }
      const isHubMemoWrite = (method === "PATCH" && u.pathname === `/repos/${HUB_REPO}${memoPath}`)
        || (method === "POST" && u.pathname === `/repos/${HUB_REPO}/labels` && JSON.parse(String(init?.body ?? "{}")).name === WEEKLY_MEMO_LABEL);
      if (isHubMemoWrite && method === "PATCH" && memoOpts.gateMemoWrites) await memoOpts.gateMemoWrites;
      if (isHubMemoWrite && (memoOpts.failMemoWrites ?? 0) > 0) { memoOpts.failMemoWrites!--; return json(500, {}); }
    }
    if (u.hostname === "api.anthropic.com") {
      if (u.pathname === "/api/oauth/usage" && method === "GET" && liveOpt.live && !liveOpt.fail) return json(200, { seven_day: { utilization: liveOpt.live.pct, resets_at: liveOpt.live.resetsAt } });
      if (u.pathname === "/api/oauth/usage") return json(500, {});
      return json(401, {});
    }
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(u.pathname);
    if (!m) return json(404, {});
    const [, repo, rest = ""] = m;
    const lm = /^\/labels\/(.+)$/.exec(rest);
    if (lm) {
      const name = decodeURIComponent(lm[1]);
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST") { const b = JSON.parse(String(init!.body)); (labels[repo] ??= {})[b.name] = b.description; return json(201, {}); }
    if (rest === "/actions/workflows/orchestrator.yml/dispatches" && method === "POST") return new Response(null, { status: 204 });
    if (method !== "GET") return json(404, {});
    if (rest === "") return json(200, { homepage: null });
    if (rest === "/issues" || rest.endsWith("/runs") || rest === "/actions/variables") return json(200, rest === "/issues" ? [] : { total_count: 0, workflow_runs: [], variables: [] });
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  return { f, calls, labels };
}

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: MemoOpts }) => Promise<void>, liveOpt: LiveOpt = {}, opts: MemoOpts = {}) {
  const keys = ["ORCH_REPOS", "ORCH_REGISTRY", "GITHUB_REPO", "ORCH_GITHUB_TOKEN", "GITHUB_READ_TOKEN", "GITHUB_TOKEN", "CONTROL_ADMIN_TOKEN", "CONTROL_READ_TOKEN", "ORCH_SELF_REPO", "ORCH_CLAUDE_TOKEN"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const savedFetch = globalThis.fetch;
  const g = fakeGitHub(labels, liveOpt, opts);
  resetRepoCacheForTest();
  resetCodexCacheForTest();
  resetLiveCacheForTest();
  resetWeekMemoSyncForTest();
  try {
    for (const k of keys) delete process.env[k];
    for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
    globalThis.fetch = g.f;
    const { GET, POST } = await import("../../app/api/orch/route");
    const admin = { "x-admin-token": ADMIN };
    const post = (b: unknown, h: Record<string, string> = admin) => POST(new Request("http://localhost/api/orch", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(b) }));
    const get = async (q = "") => {
      const r = await GET(new Request(`http://localhost/api/orch${q}`, { headers: admin }));
      assert.equal(r.status, 200);
      return (await r.json()) as { weeklyLock: ReturnType<typeof weeklyLockView> };
    };
    await run({ post, get, calls: g.calls, labels: g.labels, opts });
  } finally {
    globalThis.fetch = savedFetch;
    for (const k of keys) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    resetRepoCacheForTest();
    resetCodexCacheForTest();
    resetLiveCacheForTest();
    resetWeekMemoSyncForTest();
  }
}
const ENV = { ORCH_REPOS: REPO, ORCH_REGISTRY: "off", ORCH_GITHUB_TOKEN: "ghp_test_write_token", CONTROL_ADMIN_TOKEN: ADMIN };

test("2.103.0 POST claude-cap: 10단위가 아니면 400, 인증 없으면 401, 쓰기 토큰 없으면 503 — GitHub 호출 0", async () => {
  const future = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: weekMemo({ pct: 30, resetsAt: future, checkedAt: new Date().toISOString() }) } }, ENV, async ({ post, calls }) => {
    for (const value of [55, 0, 5, 110, "abc", null, "50%"]) {
      const r = await post({ action: "claude-cap", value });
      assert.equal(r.status, 400, String(value));
      assert.equal(((await r.json()) as { error: string }).error, "bad_cap");
    }
    assert.equal((await post({ action: "claude-cap", value: 70 }, {})).status, 401);
    assert.equal(calls.length, 0);
  });
  await withRoute({}, { ...ENV, ORCH_GITHUB_TOKEN: undefined, GITHUB_READ_TOKEN: "ghp_read_only" }, async ({ post, calls }) => {
    assert.equal((await post({ action: "claude-cap", value: 70 })).status, 503);
    assert.equal(calls.filter((c) => c.method !== "GET").length, 0);
  });
});

test("2.103.0 POST claude-cap 70 → 허브에 '70@그 주 초기화' 저장, 엔진 깨움, 다음 GET 화면 값 = 저장 값", async () => {
  const reset = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: new Date(Date.now() - 60_000).toISOString() });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, get, calls, labels }) => {
    const before = await get();
    assert.equal(before.weeklyLock.cap, 50, "저장값 없으면 기본 50");
    assert.equal(before.weeklyLock.locked, true, "63% ≥ 50%");
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { ok: boolean; cap: number; stored: string; woke: string[] };
    assert.equal(j.ok, true);
    assert.equal(j.cap, 70);
    assert.equal(j.stored, `70@${reset}`, "기한 = 기록의 주간 초기화 시각");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some((c) => c.method === "POST" && c.path === `/repos/${REPO}/actions/workflows/orchestrator.yml/dispatches`), "엔진을 깨워 대기 작업을 이어감");
    const after = await get();
    assert.equal(after.weeklyLock.cap, 70);
    assert.equal(after.weeklyLock.stored, j.stored, "화면 값 = 저장 값");
    assert.equal(after.weeklyLock.locked, false, "63% < 70% → 풀림");
    assert.equal(after.weeklyLock.capUntil, reset);
    assert.deepEqual(Object.keys(labels).sort(), [HUB_REPO, REPO].sort(), "다른 저장소 라벨은 건드리지 않음");
    assert.ok(!(SANDBOX_REPO in labels));
  });
});

// 2.104.1 재발 방지: 저장은 GET 과 같은 규칙(pickWeekReading)으로 고른 유효 초기화 시각만 쓰고, 없으면 503 week_unknown.
const ENV_LIVE = { ...ENV, ORCH_CLAUDE_TOKEN: "sk-ant-fake-test-token" };
const DAY = 24 * 3600_000;
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
const memoOf = (resetMs: number, checkedMs = -60_000, pct = 63) => weekMemo({ pct, resetsAt: inMs(resetMs), checkedAt: inMs(checkedMs) });
const githubWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && c.method !== "GET");

async function expectWeekUnknown(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, opt: LiveOpt = {}, extra?: (calls: Call[]) => void) {
  await withRoute(labels, env, async ({ post, calls, labels: l }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 503);
    assert.equal(((await r.json()) as { error: string }).error, "week_unknown");
    assert.equal(l[HUB_REPO]?.[WEEKLY_CAP_LABEL], undefined, "허브 라벨을 만들지 않음");
    assert.equal(githubWrites(calls).length, 0, "GitHub 쓰기 0회");
    extra?.(calls);
  }, opt);
}

test("2.104.1 (a) 메모 라벨 없음·실시간 토큰 없음 → 503 week_unknown, 쓰기 0", async () => {
  await expectWeekUnknown({}, ENV);
  await expectWeekUnknown({ [REPO]: {} }, ENV);
});

test("2.104.1 (b) 메모 초기화 시각이 이미 지남 → 503 week_unknown, 쓰기 0", async () => {
  await expectWeekUnknown({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(-3600_000, -2 * 3600_000) } }, ENV);
});

test("2.104.1 (c) 실시간 resets_at 이 지남 + 유효 메모 → 메모 초기화 시각으로 저장", async () => {
  const reset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { stored: string };
    assert.equal(j.stored, `70@${reset}`);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.1 (d) 실시간·메모 모두 유효하고 메모 checkedAt 이 더 새로우면 메모 초기화 시각", async () => {
  const memoReset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: memoReset, checkedAt: inMs(60_000) }); // +5분까지 허용
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { stored: string }).stored, `70@${memoReset}`);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.1 (e) 실시간만 유효(메모 없음) → 실시간 resets_at 으로 저장", async () => {
  const liveReset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { stored: string };
    assert.equal(j.stored, `70@${liveReset}`);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 10, resetsAt: liveReset } });
});

test("2.104.1 (f) 실시간 조회 실패 + 메모 없음 → 503 week_unknown, GitHub 쓰기 0, Anthropic usage GET 1·messages POST 1", async () => {
  await expectWeekUnknown({}, ENV_LIVE, { fail: true }, (calls) => {
    const a = calls.filter((c) => c.host === "api.anthropic.com");
    assert.equal(a.filter((c) => c.method === "GET" && c.path === "/api/oauth/usage").length, 1);
    assert.equal(a.filter((c) => c.method === "POST" && c.path === "/v1/messages").length, 1);
    assert.equal(a.length, 2);
  });
});

test("2.104.1 (g) 메모 checkedAt 이 지금+10분(5분 넘게 미래) → 503 week_unknown, 쓰기 0", async () => {
  await expectWeekUnknown({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY, 10 * 60_000) } }, ENV);
});

test("2.104.1 (h) 메모 초기화 시각이 지금+9일(8일 초과) → 503 week_unknown, 쓰기 0", async () => {
  await expectWeekUnknown({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(9 * DAY) } }, ENV);
});

test("2.104.1 (i) 경계 회귀: 고른 직후 초기화 시각이 지나도 7일 대체 없이 고른 시각 그대로 저장", async () => {
  const T0 = Date.parse("2026-12-18T06:00:00Z");
  const memo = weekMemo({ pct: 63, resetsAt: new Date(T0 + 1000).toISOString(), checkedAt: new Date(T0 - 60_000).toISOString() });
  const realNow = Date.now;
  let passed = false; // pickWeekReading 이 시각을 읽은 뒤
  Date.now = () => {
    if (passed) return T0 + 2000;
    if (/pickWeekReading/.test(new Error().stack ?? "")) { passed = true; return T0; }
    return T0;
  };
  try {
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, labels }) => {
      const r = await post({ action: "claude-cap", value: 70 });
      assert.equal(r.status, 200);
      const j = (await r.json()) as { stored: string };
      assert.ok(passed, "pickWeekReading 안에서 시계를 읽었음");
      assert.equal(j.stored, `70@${new Date(T0 + 1000).toISOString()}`, "고른 직후 시각이 지나도 7일 대체 없음");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    });
  } finally {
    Date.now = realNow;
  }
});

test("2.104.1 weeklyCapSaveText: 저장 결과 문구 표(성공·write_unconfigured·week_unknown·기타 error·body null)", () => {
  const W = "쓰기 설정 안내";
  const WEEK = "주간 초기화 시각을 아직 몰라 저장하지 않았어요 · 잠시 뒤 다시 골라 주세요";
  const rows: [boolean, { ok?: boolean; cap?: number; error?: string } | null, string][] = [
    [true, { ok: true, cap: 70 }, "70%로 저장했어요"],
    [false, { error: "write_unconfigured" }, W],
    [false, { error: "week_unknown" }, WEEK],
    [false, { error: "boom" }, "저장 실패 · boom"],
    [false, null, "저장 실패"],
  ];
  for (const [httpOk, body, want] of rows) assert.equal(weeklyCapSaveText(httpOk, body, W), want);
  assert.doesNotMatch(weeklyCapSaveText(false, { error: "week_unknown" }, W), /week_unknown/);
});

// 2.104.0 재발 방지: AI ON/OFF 맨 위 주간 잠금 두 줄(사용자가 정한 문구 12-18).
test("2.104.0 weeklyLockLines: 현상태 문구 두 가지만, '지금:·넘으면:·풀림:' 없음", () => {
  const r: WeekReading = { pct: 30, resetsAt: RESET, checkedAt: iso(-1) };
  assert.equal(weeklyLockLines({ locked: false, reading: r, capUntil: null }).state, "현상태: 운영 중");
  assert.equal(weeklyLockLines({ locked: true, reading: { ...r, pct: 60 }, capUntil: null }).state, "현상태: 주간 허용 한도 초과로 멈춤");
  for (const locked of [true, false]) {
    const { state, hint } = weeklyLockLines({ locked, reading: r, capUntil: null });
    assert.doesNotMatch(state + hint, /지금:|넘으면:|풀림:/);
  }
});

test("2.104.0 weeklyLockLines: 초기화 시각은 Claude가 준 값 그대로(고정값 아님) — 값이 바뀌면 문구도 바뀜", () => {
  const a = weeklyLockLines({ locked: false, reading: { pct: 10, resetsAt: "2026-12-24T15:00:00.000Z", checkedAt: iso(-1) }, capUntil: null }).hint;
  const b = weeklyLockLines({ locked: false, reading: { pct: 10, resetsAt: "2026-12-31T06:30:00.000Z", checkedAt: iso(-1) }, capUntil: null }).hint;
  assert.equal(a, "한도가 찼을 경우: % 올리거나 12/25 0시 초기화 예정");
  assert.equal(b, "한도가 찼을 경우: % 올리거나 12/31 15시 30분 초기화 예정");
  // 사용량 기록이 없으면 잠금을 저장한 주의 초기화 시각, 그것도 없으면 '확인 중'(지어내지 않음)
  assert.equal(weeklyLockLines({ locked: false, reading: null, capUntil: "2026-12-24T15:00:00.000Z" }).hint, "한도가 찼을 경우: % 올리거나 12/25 0시 초기화 예정");
  assert.match(weeklyLockLines({ locked: false, reading: null, capUntil: null }).hint, /시각 확인 중/);
  assert.equal(kstShort("bad"), null);
});

test("2.104.0 화면 값 = 저장 값: weeklyLockView 의 cap·locked 가 두 줄과 선택 칸에 그대로", () => {
  const capRaw = capValue(70, RESET, NOW)!;
  const v = weeklyLockView(capRaw, [{ pct: 72, resetsAt: RESET, checkedAt: iso(-2) }], NOW);
  assert.equal(v.cap, 70);
  assert.equal(weeklyLockLines(v).state, "현상태: 주간 허용 한도 초과로 멈춤");
  const v2 = weeklyLockView(capRaw, [{ pct: 69, resetsAt: RESET, checkedAt: iso(-2) }], NOW);
  assert.equal(weeklyLockLines(v2).state, "현상태: 운영 중");
});

// 2.104.4 재발 방지: 초기화 안내는 운영 중·멈춤 상관없이 같은 문구로 항상 나온다(사용자 12-18).
test("2.104.4 weeklyLockLines: '한도가 찼을 경우:' 안내는 잠김 여부와 상관없이 같다", () => {
  const r = { pct: 10, resetsAt: "2026-12-24T15:00:00.000Z", checkedAt: new Date().toISOString() };
  const open = weeklyLockLines({ locked: false, reading: r, capUntil: null }).hint;
  const shut = weeklyLockLines({ locked: true, reading: r, capUntil: null }).hint;
  assert.equal(open, "한도가 찼을 경우: % 올리거나 12/25 0시 초기화 예정");
  assert.equal(shut, open);
});

// ---------------------------------------------------------------- 2.104.6 GET: 실시간 사용량 메모 다시 쓰기(weekMemoSync.ts)
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
/** 허브 메모 라벨 쓰기 호출(PATCH /repos/HUB/labels/orch:claude-week · POST /repos/HUB/labels 이름 orch:claude-week). */
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (
  (c.method === "PATCH" && c.path === MEMO_PATH)
  || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body ?? "{}").name === WEEKLY_MEMO_LABEL)));
/** 캐시를 채우는 실시간 조회 한 번 → 그 값(이어지는 GET들이 같은 checkedAt을 쓴다). */
async function primeLive(): Promise<WeekReading> {
  const live = await claudeLive(process.env);
  assert.ok(live && live.ok && live.sevenDay?.resetsAt, "가짜 실시간 값");
  return { pct: live.sevenDay!.pct, resetsAt: live.sevenDay!.resetsAt!, checkedAt: live.checkedAt };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 5));

test("2.104.6 GET: 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써 메모 = 실시간 값, 그 뒤 GET은 메모 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const r = await primeLive();
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 50% (실시간 값으로 판정)");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기 500 → 허브 메모 없음");
    assert.equal(hubMemoWrites(calls).length, 1, "첫 GET의 쓰기 시도 1회");
    await get(); // 같은 60초 캐시 값
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(r), "다음 GET에서 다시 써 메모 = 실시간 값");
    const before = hubMemoWrites(calls).length;
    const third = await get();
    assert.equal(hubMemoWrites(calls).length, before, "성공 뒤 GET은 허브 메모 PATCH·POST 0회");
    assert.equal(third.weeklyLock.locked, true);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 GET 동시 두 번(캐시 채움) → 허브 메모 PATCH 1회·POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const r = await primeLive();
    const [a, b] = await Promise.all([get(), get()]);
    assert.equal(a.weeklyLock.locked, true);
    assert.equal(b.weeklyLock.locked, true);
    assert.equal(calls.filter((c) => c.method === "PATCH" && c.path === MEMO_PATH).length, 1, "허브 메모 PATCH 정확히 1회");
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1, "POST /repos/HUB/labels 정확히 1회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(r));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: 값 A를 쓴 뒤 엔진이 더 새 C로 바꾼 허브 메모는 GET 뒤에도 C 그대로", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "첫 GET이 실시간 값 A를 씀(lastIssued = A)");
    const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: new Date(Date.parse(A.checkedAt) + 2 * 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 기록
    const before = hubMemoWrites(calls).length;
    const stale = await get(); // 낡은 60초 캐시(메모 읽기)와 같은 실시간 값
    const fresh = await get("?fresh=1"); // 새로 읽기: 더 새 허브 메모 C를 봄
    assert.equal(hubMemoWrites(calls).length, before, "허브 메모 PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 그대로");
    assert.equal(stale.weeklyLock.reading?.pct, 60, "낡은 캐시 화면은 실시간 값");
    assert.equal(fresh.weeklyLock.reading?.pct, 80, "새로 읽은 화면은 더 새 C");
  }, { live: { pct: 60, resetsAt: reset } });
});

test("2.104.6 GET: A 쓰기 뒤 엔진 C(더 새), A보다 새롭고 C보다 오래된 같은 값 B → PATCH·POST 0회, C 그대로", async () => {
  const reset = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: reset } };
  for (const q of ["", "?fresh=1"]) { // 낡은 캐시(쓰기 직전 재조회가 보존) · 새로 읽기(newer로 분류)
    await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
      liveOpt.live!.pct = 61;
      const A = await primeLive();
      await get();
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), `${q}: A를 씀`);
      const C = weekMemo({ pct: 60, resetsAt: reset, checkedAt: inMs(3 * 60_000) });
      labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 C(60%)
      await tick();
      liveOpt.live!.pct = 60; // B = C와 같은 값, A보다 새롭고 C보다 오래됨
      resetLiveCacheForTest();
      const B = await primeLive();
      assert.ok(Date.parse(B.checkedAt) > Date.parse(A.checkedAt) && Date.parse(B.checkedAt) < Date.parse(parseWeekMemo(C)!.checkedAt));
      const before = hubMemoWrites(calls).length;
      const hubMemoReads = () => calls.filter((c) => c.method === "GET" && c.path === MEMO_PATH).length;
      const readsBefore = hubMemoReads();
      const j = await get(q);
      assert.equal(hubMemoWrites(calls).length, before, `${q}: PATCH·POST 0회`);
      // 새로 읽기: 화면 읽기 1회뿐(더 새 메모 → newer로 분류, 쓰기를 시도하지 않아 재조회 없음)
      // 낡은 캐시: 화면 읽기 0회 + 쓰기 직전 재조회 1회(재조회가 C를 보고 보존)
      assert.equal(hubMemoReads() - readsBefore, 1, `${q}: 허브 메모 읽기 1회`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, `${q}: 허브 메모가 C 문자열 그대로`);
      assert.equal(j.weeklyLock.reading?.pct, 60);
    }, liveOpt);
  }
});

test("2.104.6 GET: 허브 메모 읽기 500이면 쓰지 않고, 첫 읽기만 실패하면 재조회가 더 새 C를 보존", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await primeLive();
    const j = await get();
    assert.equal(j.weeklyLock.reading?.pct, 63, "화면은 실시간 값");
    assert.equal(hubMemoWrites(calls).length, 0, "확인 불능 → PATCH·POST 0회");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
  }, { live: { pct: 63, resetsAt: reset } }, { failMemoReads: true });
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await primeLive();
    const j = await get();
    assert.equal(opts.failHubMemoReads, 0, "첫 허브 메모 읽기가 실패함");
    assert.equal(j.weeklyLock.reading?.pct, 63, "첫 읽기 실패로 C를 못 본 화면은 실시간 값");
    assert.equal(hubMemoWrites(calls).length, 0, "쓰기 직전 재조회가 더 새 C를 보고 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 63, resetsAt: reset } }, { failHubMemoReads: 1 });
});

test("2.104.6 GET: 첫 허브 메모 읽기가 시간 초과여도 화면은 실시간 값, 재조회가 더 새 C를 보고 PATCH·POST 0회", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await primeLive();
    const j = await get();
    assert.equal(opts.timeoutHubMemoReads, 0, "첫 허브 메모 읽기가 시간 초과");
    assert.equal(j.weeklyLock.reading?.pct, 63);
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 63, resetsAt: reset } }, { timeoutHubMemoReads: 1 });
});

test("2.104.6 GET: 쓰기 토큰 없으면 메모 쓰기 호출 0회, 화면 값은 실시간 값", async () => {
  await withRoute({}, { ...ENV_LIVE, ORCH_GITHUB_TOKEN: undefined, GITHUB_READ_TOKEN: "ghp_read_only" }, async ({ get, calls }) => {
    await primeLive();
    const j = await get();
    await get();
    assert.equal(j.weeklyLock.reading?.pct, 63);
    assert.equal(j.weeklyLock.locked, true);
    assert.equal(githubWrites(calls).length, 0, "GitHub 쓰기 호출 0회");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: 실시간 값이 없으면(토큰 없음·조회 실패) 메모 쓰기 0회, 화면은 기존 메모", async () => {
  const reset = inMs(2 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  for (const [env, liveOpt] of [[ENV, {}], [ENV_LIVE, { fail: true }]] as const) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, env, async ({ get, calls, labels }) => {
      const a = await get();
      const b = await get("?fresh=1");
      assert.equal(hubMemoWrites(calls).length, 0, "허브 메모 PATCH·POST 0회");
      assert.equal(githubWrites(calls).length, 0, "GitHub 쓰기 0회");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], memo, "허브 메모 그대로");
      for (const j of [a, b]) assert.equal(j.weeklyLock.reading?.checkedAt, parseWeekMemo(memo)!.checkedAt, "화면은 기존 메모");
    }, { ...liveOpt });
  }
});

test("2.104.6 GET: 허브 메모가 실시간 값과 같은 값이면 쓰지 않음", async () => {
  const reset = inMs(2 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await primeLive();
    await get();
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "같은 값(skip=same, 쓴 적 없음) → 쓰기 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 63, resetsAt: reset } });
});

// ---- 같은 확인 시각·다른 값(완료 15): GET의 사전 판단(liveMemoDecision)부터 실제 허브 저장까지 같은 규칙.
//   시계(Date.now)를 한 시각에 고정하고, 가짜 실시간 응답 값만 바꾼 뒤 60초 실시간 캐시만 비워 같은 checkedAt의 다른 값을 만든다.
//   동기화 기록(weekMemoSync)은 GET 사이에 초기화하지 않는다.
async function atFrozenNow(fn: () => Promise<void>): Promise<void> {
  const real = Date.now;
  const T = real();
  Date.now = () => T;
  try { await fn(); } finally { Date.now = real; }
}
async function relive(liveOpt: LiveOpt, v: { pct: number; resetsAt: string }): Promise<WeekReading> {
  liveOpt.live = { ...v };
  resetLiveCacheForTest();
  return primeLive();
}
const memoPatches = (calls: Call[]) => calls.filter((c) => c.method === "PATCH" && c.path === MEMO_PATH);
const memoPosts = (calls: Call[]) => hubMemoWrites(calls).filter((c) => c.method === "POST");

test("2.104.6 GET: 내가 쓴 A 뒤 같은 확인 시각 B는 fresh·캐시 GET에서 B로 갱신(60→61·61→60), 그 뒤 쓰기 0회", async () => {
  for (const [a, b] of [[60, 61], [61, 60]]) {
    for (const q of ["?fresh=1", ""]) {
      await atFrozenNow(async () => {
        const reset = inMs(2 * DAY);
        const liveOpt: LiveOpt = { live: { pct: a, resetsAt: reset } };
        await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
          const tag = `${a}→${b} ${q || "캐시"}`;
          const A = await primeLive();
          await get("?fresh=1");
          assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), `${tag}: A를 씀`);
          const B = await relive(liveOpt, { pct: b, resetsAt: reset });
          assert.equal(B.checkedAt, A.checkedAt, `${tag}: A와 B의 확인 시각이 같음`);
          const p0 = memoPatches(calls).length, s0 = memoPosts(calls).length;
          await get(q);
          assert.equal(memoPatches(calls).length - p0, 1, `${tag}: 허브 메모 PATCH 1회`);
          assert.equal(memoPosts(calls).length - s0, 0, `${tag}: POST 0회`);
          assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B), `${tag}: 최종 메모 = weekMemo(B)`);
          const w1 = hubMemoWrites(calls).length;
          await get("?fresh=1");
          await get();
          assert.equal(hubMemoWrites(calls).length, w1, `${tag}: B 성공 뒤 GET은 쓰기 0회`);
          // 같은 시각에 A가 다시(마지막으로) 등록되면 허브의 B도 내 값이라 A로 다시 맞춘다.
          await relive(liveOpt, { pct: a, resetsAt: reset });
          await get("?fresh=1");
          assert.equal(hubMemoWrites(calls).length - w1, 1, `${tag}: A 다시 → 쓰기 1회`);
          assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), `${tag}: 최종 메모 = 마지막에 등록된 A`);
        }, liveOpt);
      });
    }
  }
});

test("2.104.6 GET: 같은 확인 시각에 남이 쓴 다른 값 D는 fresh·캐시 GET 모두 쓰기 0회, D 그대로", async () => {
  for (const [a, b] of [[60, 61], [61, 60]]) {
    // (1) 내가 A를 쓴 뒤 엔진 등이 같은 시각의 D(70%)로 바꿈
    await atFrozenNow(async () => {
      const reset = inMs(2 * DAY);
      const liveOpt: LiveOpt = { live: { pct: a, resetsAt: reset } };
      await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
        const A = await primeLive();
        await get("?fresh=1");
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
        const D = weekMemo({ pct: 70, resetsAt: reset, checkedAt: A.checkedAt });
        labels[HUB_REPO][WEEKLY_MEMO_LABEL] = D;
        const B = await relive(liveOpt, { pct: b, resetsAt: reset });
        assert.equal(B.checkedAt, A.checkedAt);
        const w0 = hubMemoWrites(calls).length;
        for (const q of ["", "?fresh=1", "", "?fresh=1"]) await get(q); // 낡은 캐시(재조회가 보존)·새로 읽기(newer) 되풀이
        assert.equal(hubMemoWrites(calls).length, w0, `${a}→${b}: 허브 메모 PATCH·POST 0회`);
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], D, `${a}→${b}: D 문자열 그대로`);
      }, liveOpt);
    });
    // (2) 이 프로세스는 아무것도 보낸 적 없고, 허브·다른 저장소에 같은 시각의 남의 값 D가 있음
    for (const where of [HUB_REPO, REPO]) {
      await atFrozenNow(async () => {
        const reset = inMs(2 * DAY);
        const D = weekMemo({ pct: 70, resetsAt: reset, checkedAt: new Date(Date.now()).toISOString() });
        await withRoute({ [where]: { [WEEKLY_MEMO_LABEL]: D } }, ENV_LIVE, async ({ get, calls, labels }) => {
          const B = await primeLive();
          assert.equal(B.checkedAt, parseWeekMemo(D)!.checkedAt);
          await get("?fresh=1");
          await get();
          assert.equal(hubMemoWrites(calls).length, 0, `${where}: 쓰기 0회`);
          assert.equal(labels[where][WEEKLY_MEMO_LABEL], D);
          if (where !== HUB_REPO) assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "허브 메모를 만들지 않음");
        }, { live: { pct: b, resetsAt: reset } });
      });
    }
  }
});

test("2.104.6 GET: 같은 확인 시각 B 쓰기 실패 뒤 다음 fresh GET이 다시 써 B(60→61·61→60), resetsAt만 달라도 같음", async () => {
  const cases: [number, number, number][] = [[60, 61, 0], [61, 60, 0], [60, 60, 3600_000]]; // [A pct, B pct, B resetsAt 차이]
  for (const [a, b, dr] of cases) {
    const tag = `${a}→${b}${dr ? " resetsAt+1h" : ""}`;
    // 한 번 실패 → 다음 GET에서 다시 써 B, 그 뒤 쓰기 0회
    await atFrozenNow(async () => {
      const reset = inMs(2 * DAY);
      const liveOpt: LiveOpt = { live: { pct: a, resetsAt: reset } };
      await withRoute({}, ENV_LIVE, async ({ get, calls, labels, opts }) => {
        const A = await primeLive();
        await get("?fresh=1");
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
        const B = await relive(liveOpt, { pct: b, resetsAt: new Date(Date.parse(reset) + dr).toISOString() });
        assert.equal(B.checkedAt, A.checkedAt);
        assert.notEqual(weekMemo(B), weekMemo(A));
        opts.failMemoWrites = 1;
        const p0 = memoPatches(calls).length;
        await get("?fresh=1");
        assert.equal(memoPatches(calls).length - p0, 1, `${tag}: B PATCH 시도(500)`);
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), `${tag}: 실패 → 허브 A 그대로`);
        await get("?fresh=1");
        assert.equal(memoPatches(calls).length - p0, 2, `${tag}: 다음 GET에서 다시 PATCH`);
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B), `${tag}: 최종 메모 = weekMemo(B)`);
        assert.equal(memoPosts(calls).length, 1, `${tag}: POST는 처음 A 만들 때 1회뿐`);
        await get("?fresh=1");
        assert.equal(memoPatches(calls).length - p0, 2, `${tag}: 성공 뒤 쓰기 0회`);
      }, liveOpt);
    });
    // 계속 실패 → 같은 값은 첫 시도 포함 3회까지만, 허브 A 그대로
    await atFrozenNow(async () => {
      const reset = inMs(2 * DAY);
      const liveOpt: LiveOpt = { live: { pct: a, resetsAt: reset } };
      await withRoute({}, ENV_LIVE, async ({ get, calls, labels, opts }) => {
        const A = await primeLive();
        await get("?fresh=1");
        await relive(liveOpt, { pct: b, resetsAt: new Date(Date.parse(reset) + dr).toISOString() });
        opts.failMemoWrites = 99;
        const p0 = memoPatches(calls).length;
        for (let i = 0; i < 5; i++) await get("?fresh=1");
        assert.equal(memoPatches(calls).length - p0, 3, `${tag}: B PATCH 합계 3회(상한)`);
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
      }, liveOpt);
    });
    // 메모 읽기가 모두 500(확인 불능) → 쓰지 않음, 허브 A 그대로
    await atFrozenNow(async () => {
      const reset = inMs(2 * DAY);
      const liveOpt: LiveOpt = { live: { pct: a, resetsAt: reset } };
      await withRoute({}, ENV_LIVE, async ({ get, calls, labels, opts }) => {
        const A = await primeLive();
        await get("?fresh=1");
        await relive(liveOpt, { pct: b, resetsAt: new Date(Date.parse(reset) + dr).toISOString() });
        opts.failMemoReads = true;
        const w0 = hubMemoWrites(calls).length;
        await get("?fresh=1");
        await get("?fresh=1");
        assert.equal(hubMemoWrites(calls).length, w0, `${tag}: 확인 불능 → 쓰기 0회`);
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
      }, liveOpt);
    });
  }
});

test("2.104.6 GET: 같은 확인 시각 B 쓰기 진행 중에 C가 오면 B 뒤에 C를 써 최종 C", async () => {
  for (const [a, b, c] of [[60, 61, 62], [62, 61, 60]]) {
    await atFrozenNow(async () => {
      const reset = inMs(2 * DAY);
      const liveOpt: LiveOpt = { live: { pct: a, resetsAt: reset } };
      await withRoute({}, ENV_LIVE, async ({ get, calls, labels, opts }) => {
        const A = await primeLive();
        await get("?fresh=1");
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
        let release!: () => void;
        opts.gateMemoWrites = new Promise<void>((r) => { release = r; });
        const p0 = memoPatches(calls).length;
        const B = await relive(liveOpt, { pct: b, resetsAt: reset });
        const pB = get("?fresh=1");
        for (let i = 0; i < 200 && memoPatches(calls).length === p0; i++) await tick();
        assert.equal(memoPatches(calls).length - p0, 1, "B의 PATCH가 진행 중");
        const C = await relive(liveOpt, { pct: c, resetsAt: reset });
        assert.ok(A.checkedAt === B.checkedAt && B.checkedAt === C.checkedAt, "세 값의 확인 시각이 같음");
        const pC = get("?fresh=1"); // 새로 읽기: 허브에는 아직 내 A(B의 PATCH 진행 중)
        for (let i = 0; i < 5; i++) await tick();
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "C가 읽을 때 허브는 A");
        release();
        await Promise.all([pB, pC]);
        const bodies = memoPatches(calls).slice(p0).map((x) => JSON.parse(x.body ?? "{}").description);
        assert.deepEqual(bodies, [weekMemo(B), weekMemo(C)], `${a}·${b}·${c}: 쓰기 순서 B→C`);
        assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(C), "최종 메모 = 마지막에 등록된 C");
      }, liveOpt);
    });
  }
});

// ---------------------------------------------------------------- 2.104.6 POST claude-cap: 엔진을 깨우기 전에 메모부터
const capLabelPath = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
/** 허브 orch:claude-cap 라벨 쓰기(PATCH · POST /labels 이름 orch:claude-cap). */
const hubCapWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (
  (c.method === "PATCH" && c.path === capLabelPath)
  || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body ?? "{}").name === WEEKLY_CAP_LABEL)));
const dispatchPosts = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches"));
const repoMemoReads = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === `/repos/${REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`).length;
const writeSync = (x: WeekReading, ctx: Parameters<typeof writeWeekMemo>[3]) => writeWeekMemo(x, process.env, undefined, ctx);
async function waitFor(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400 && !cond(); i++) await tick();
  assert.ok(cond(), what);
}
/** POST가 본문 파싱·메모 읽기·실시간 조회를 끝내고 동기화 지점에 닿을 때까지 기다린 뒤 이벤트 루프를 더 돌린다. */
async function postAtSyncPoint(calls: Call[], readsBefore: number): Promise<void> {
  await waitFor(() => repoMemoReads(calls) > readsBefore, "POST가 저장소 메모를 읽음");
  for (let i = 0; i < 6; i++) await tick();
}
type CapJson = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };
const noCapNoWake = (calls: Call[], msg: string) => {
  assert.equal(hubCapWrites(calls).length, 0, `${msg}: 허브 orch:claude-cap 쓰기 0회`);
  assert.equal(dispatchPosts(calls).length, 0, `${msg}: dispatches POST 0회`);
};

test("2.104.6 POST claude-cap: 실시간만 유효(메모 없음) → 허브 메모를 cap 저장·dispatch보다 먼저 쓰고 memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const A = await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const m = calls.indexOf(hubMemoWrites(calls)[0]);
    const cap = calls.indexOf(hubCapWrites(calls)[0]);
    const d = calls.indexOf(dispatchPosts(calls)[0]);
    assert.ok(m >= 0 && cap >= 0 && d >= 0, "세 쓰기 모두 있음");
    assert.ok(m < d, "허브 메모 쓰기가 첫 dispatches POST보다 먼저");
    assert.ok(m < cap, "허브 메모 쓰기가 허브 orch:claude-cap 쓰기보다 먼저");
    assert.equal(memoPatches(calls).length, 1, "허브 메모 PATCH 1회(라벨이 없어 404 → POST로 생성)");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST claude-cap: 메모가 더 새롭거나 실시간 resetsAt이 지나면 memo skipped·허브 메모 쓰기 0회", async () => {
  const memo = memoOf(3 * DAY, 60_000); // 메모 checkedAt 지금+1분 > 실시간
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "skipped");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo, "저장소 메모 값 그대로");
    assert.ok(hubCapWrites(calls).length > 0 && dispatchPosts(calls).length > 0);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
  const memo2 = memoOf(3 * DAY);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo2 } }, ENV_LIVE, async ({ post, calls, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "skipped");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo2);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST claude-cap: 허브 메모 쓰기 실패 → 200·memo failed, cap 저장·dispatch 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "failed");
    assert.equal(j.ok, true);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored, "허브 orch:claude-cap 저장됨");
    assert.ok(dispatchPosts(calls).length > 0, "dispatches 호출 있음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 POST claude-cap: GET이 쓴 뒤 메모 읽기가 실패해도 memo already — 다시 쓰지 않음", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
    const A = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "GET이 허브 메모를 씀");
    const before = hubMemoWrites(calls).length;
    assert.ok(before > 0);
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "already");
    assert.equal(hubMemoWrites(calls).length, before, "이 POST 동안 허브 메모 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchPosts(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST claude-cap: 쓰기 직전 재조회 실패 → memo failed·메모 쓰기 0회, 더 새 메모 발견 → skipped·문자열 보존", async () => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(2 * 60_000) });
  // 첫 허브 메모 읽기만 실패 → POST는 C를 못 봤지만 쓰기 직전 재조회가 C를 보고 보존
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(opts.failHubMemoReads, 0);
    assert.equal(((await r.json()) as CapJson).memo, "skipped");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "기존 문자열 그대로");
    assert.ok(hubCapWrites(calls).length > 0 && dispatchPosts(calls).length > 0, "cap 저장·dispatch 진행");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failHubMemoReads: 1 });
  // 첫 읽기와 재조회가 모두 실패 → 쓰지 않고 failed
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(opts.failHubMemoReads, 0);
    assert.equal(((await r.json()) as CapJson).memo, "failed");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.ok(hubCapWrites(calls).length > 0 && dispatchPosts(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failHubMemoReads: 2 });
});

test("2.104.6 POST claude-cap: 더 새 값의 메모 쓰기가 진행 중이면 끝날 때까지 cap 저장·dispatch를 미룸(성공·실패 모두)", async () => {
  for (const fail of [false, true]) {
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      const A = await primeLive(); // 낡은 값 A(캐시)
      const B: WeekReading = { ...A, pct: 64, checkedAt: new Date(Date.parse(A.checkedAt) + 1000).toISOString() }; // 더 새 값
      let release!: () => void;
      opts.gateMemoWrites = new Promise<void>((r) => { release = r; });
      if (fail) opts.failMemoWrites = 1;
      const pB = syncWeekMemo(B, writeSync);
      await waitFor(() => memoPatches(calls).length === 1, "B의 허브 메모 PATCH가 진행 중");
      const reads = repoMemoReads(calls);
      const pPost = post({ action: "claude-cap", value: 70 });
      await postAtSyncPoint(calls, reads);
      noCapNoWake(calls, `fail=${fail} 해제 전`);
      await Promise.resolve();
      noCapNoWake(calls, `fail=${fail} Promise 한 번 더 뒤`);
      release();
      const r = await pPost;
      assert.equal(r.status, 200);
      const j = (await r.json()) as CapJson;
      assert.equal(j.memo, "skipped");
      assert.equal(await pB, fail ? "failed" : "written");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored, "해제 뒤 cap 저장됨");
      assert.ok(dispatchPosts(calls).length > 0, "해제 뒤 dispatches 있음");
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  }
});

test("2.104.6 POST claude-cap: 실시간 값이 없어도(조회 실패·토큰 없음) 진행 중인 메모 쓰기가 끝난 뒤에 저장", async () => {
  for (const [env, liveOpt] of [[ENV, {}], [ENV_LIVE, { fail: true }]] as const) {
    for (const fail of [false, true]) {
      await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, env, async ({ post, calls, labels, opts }) => {
        let release!: () => void;
        opts.gateMemoWrites = new Promise<void>((r) => { release = r; });
        if (fail) opts.failMemoWrites = 1;
        const B: WeekReading = { pct: 70, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) };
        const pB = syncWeekMemo(B, writeSync);
        await waitFor(() => memoPatches(calls).length === 1, "B의 쓰기 진행 중");
        const reads = repoMemoReads(calls);
        const pPost = post({ action: "claude-cap", value: 70 });
        await postAtSyncPoint(calls, reads);
        noCapNoWake(calls, `${fail ? "실패" : "성공"} 해제 전`);
        await Promise.resolve();
        noCapNoWake(calls, "Promise 한 번 더 뒤");
        release();
        const r = await pPost;
        assert.equal(r.status, 200);
        const j = (await r.json()) as CapJson;
        assert.equal(j.memo, "skipped");
        assert.equal(await pB, fail ? "failed" : "written");
        assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
        assert.ok(dispatchPosts(calls).length > 0);
      }, liveOpt);
    }
  }
});

test("2.104.6 POST claude-cap: 기다리는 동안 새 메모 쓰기가 등록돼도 마지막까지 기다린 뒤 저장(A 시작→GET B 등록→A 끝→B 지연)", async () => {
  for (const failB of [false, true]) {
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, ENV, async ({ post, calls, labels, opts }) => {
      let release1!: () => void;
      opts.gateMemoWrites = new Promise<void>((r) => { release1 = r; });
      const A: WeekReading = { pct: 70, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) };
      const B: WeekReading = { pct: 71, resetsAt: inMs(3 * DAY), checkedAt: inMs(1000) };
      const pA = syncWeekMemo(A, writeSync);
      await waitFor(() => memoPatches(calls).length === 1, "A의 쓰기 진행 중");
      // POST의 대기자보다 먼저 등록: A가 끝나 일꾼이 비는 바로 그 순간 B(GET이 등록하는 더 새 값)가 들어온다.
      let pB!: Promise<string>;
      let release2!: () => void;
      void awaitWeekMemoIdle().then(() => {
        opts.gateMemoWrites = new Promise<void>((r) => { release2 = r; });
        if (failB) opts.failMemoWrites = 1;
        pB = syncWeekMemo(B, writeSync);
      });
      const reads = repoMemoReads(calls);
      const pPost = post({ action: "claude-cap", value: 70 }); // POST A: 실시간 값 없음
      await postAtSyncPoint(calls, reads);
      noCapNoWake(calls, "A 진행 중");
      release1();
      await waitFor(() => memoPatches(calls).length === 2, "B의 PATCH가 진행 중(지연)");
      for (let i = 0; i < 6; i++) await tick();
      noCapNoWake(calls, "A 끝·B 지연 중");
      release2();
      const r = await pPost;
      assert.equal(r.status, 200);
      const j = (await r.json()) as CapJson;
      assert.equal(await pA, "written");
      assert.equal(await pB, failB ? "failed" : "written");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatchPosts(calls).length > 0);
    });
  }
});

test("2.104.6 POST claude-cap: 실시간 값 POST A의 메모 쓰기 중 GET B가 더 새 값을 등록하면 A를 풀어도 B가 끝나기 전 cap 저장·dispatch 0회", async () => {
  for (const failB of [false, true]) {
    const liveOpt: LiveOpt = { live: { pct: 63, resetsAt: inMs(2 * DAY) } };
    await withRoute({}, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
      const A = await primeLive();
      let release1!: () => void;
      let release2!: () => void;
      opts.gateMemoWrites = new Promise<void>((r) => { release1 = r; });
      const reads = repoMemoReads(calls);
      const pPost = post({ action: "claude-cap", value: 70 }); // 실시간 값 A가 있는 POST: 자기 메모 쓰기(A)가 지연됨
      await waitFor(() => memoPatches(calls).length === 1, "POST A의 허브 메모 PATCH가 진행 중");
      noCapNoWake(calls, "A 진행 중");
      await tick(); // 확인 시각이 갈리게
      const B = await relive(liveOpt, { pct: 64, resetsAt: liveOpt.live!.resetsAt });
      assert.ok(Date.parse(B.checkedAt) > Date.parse(A.checkedAt), "B가 더 새 확인 시각");
      opts.gateMemoWrites = new Promise<void>((r) => { release2 = r; }); // B의 PATCH는 새 지연에 걸림(A는 이미 앞 지연을 잡고 있음)
      const readsAfterPost = repoMemoReads(calls);
      assert.ok(readsAfterPost > reads);
      const pGet = get(); // GET B: 실시간 B를 동기화에 등록
      await waitFor(() => repoMemoReads(calls) > readsAfterPost, "GET B가 메모를 읽음");
      for (let i = 0; i < 10; i++) await tick();
      release1(); // A 끝
      await waitFor(() => memoPatches(calls).length === 2, "B의 PATCH가 진행 중(지연)");
      if (failB) opts.failMemoWrites = 1;
      for (let i = 0; i < 8; i++) await tick();
      noCapNoWake(calls, "A 끝·B 지연 중");
      release2();
      const r = await pPost;
      await pGet;
      assert.equal(r.status, 200);
      const j = (await r.json()) as CapJson;
      assert.equal(j.memo, "written");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatchPosts(calls).length > 0);
      if (!failB) assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B), "B가 마지막 메모");
    }, liveOpt);
  }
});

test("2.104.6 patchnotes: 잠금 % 저장은 엔진을 깨우기 전에 실시간 사용량 메모부터 남긴다고 안내", () => {
  assert.equal(PATCH_NOTES[0].version, "2.104.6", "새 버전을 또 만들지 않음");
  assert.ok(PATCH_NOTES[0].items.includes("잠금 %를 저장하면 엔진을 깨우기 전에 실시간 사용량부터 메모에 남기고, 진행 중인 더 새 쓰기가 있으면 끝날 때까지 기다려요"));
});
