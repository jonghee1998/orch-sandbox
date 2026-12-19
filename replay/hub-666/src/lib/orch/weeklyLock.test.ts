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
import { resetWeekMemoSyncForTest, syncWeekMemo } from "./weekMemoSync";
import { writeWeekMemo } from "./github";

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
/** 2.104.6 허브 메모 실패 흉내(참조로 넘겨 테스트가 중간에 바꿀 수 있음): failMemoWrites=N → 허브 메모 라벨 PATCH·POST 처음 N번 500,
 * failMemoReads → 어느 저장소든 메모 라벨 GET 500, holdMemoWrites → 허브 메모 라벨 PATCH 를 그 Promise 가 풀릴 때까지 붙잡음,
 * timeoutMemoReads=N → 허브 메모 라벨 GET 처음 N번을 시간 초과(fetch 가 TimeoutError 로 reject)로 흉내. */
type FakeOpts = { failMemoWrites?: number; failMemoReads?: boolean; holdMemoWrites?: Promise<void>; timeoutMemoReads?: number; onHubMemoRead?: (n: number) => void };

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, opts: FakeOpts = {}) {
  const calls: Call[] = [];
  let hubMemoReadCount = 0;
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    calls.push({ host: u.hostname, method, path: u.pathname, body: init?.body ? String(init.body) : undefined });
    const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "api.anthropic.com") {
      if (u.pathname === "/api/oauth/usage" && method === "GET" && liveOpt.live && !liveOpt.fail) return json(200, { seven_day: { utilization: liveOpt.live.pct, resets_at: liveOpt.live.resetsAt } });
      if (u.pathname === "/api/oauth/usage") return json(500, {});
      return json(401, {});
    }
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(u.pathname);
    if (!m) return json(404, {});
    const [, repo, rest = ""] = m;
    const lm = /^\/labels\/(.+)$/.exec(rest);
    const failWrite = () => { if (repo === HUB_REPO && (opts.failMemoWrites ?? 0) > 0) { opts.failMemoWrites!--; return true; } return false; };
    if (lm) {
      const name = decodeURIComponent(lm[1]);
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && repo === HUB_REPO && (opts.timeoutMemoReads ?? 0) > 0) {
        opts.timeoutMemoReads!--;
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && repo === HUB_REPO) opts.onHubMemoRead?.(++hubMemoReadCount);
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && opts.failMemoReads) return json(500, {});
      if (name === WEEKLY_MEMO_LABEL && method === "PATCH" && repo === HUB_REPO && opts.holdMemoWrites) await opts.holdMemoWrites;
      if (name === WEEKLY_MEMO_LABEL && method === "PATCH" && failWrite()) return json(500, {});
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST" && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL && failWrite()) return json(500, {});
    if (rest === "/labels" && method === "POST") { const b = JSON.parse(String(init!.body)); (labels[repo] ??= {})[b.name] = b.description; return json(201, {}); }
    if (rest === "/actions/workflows/orchestrator.yml/dispatches" && method === "POST") return new Response(null, { status: 204 });
    if (method !== "GET") return json(404, {});
    if (rest === "") return json(200, { homepage: null });
    if (rest === "/issues" || rest.endsWith("/runs") || rest === "/actions/variables") return json(200, rest === "/issues" ? [] : { total_count: 0, workflow_runs: [], variables: [] });
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  return { f, calls, labels };
}

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: FakeOpts }) => Promise<void>, liveOpt: LiveOpt = {}, opts: FakeOpts = {}) {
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

// 2.104.6 재발 방지: 상황판이 본 실시간 주간 사용량이 허브 메모에 확실히 남는다(실패하면 다시, 더 새 값은 덮지 않음).
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`));
const hubMemoReads = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && c.method === "GET" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("2.104.6 첫 허브 메모 쓰기 500 → 다음 GET에서 메모 = 실시간 값, 그 뒤 GET은 메모 쓰기 호출 없음", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env); // 60초 캐시를 채워 이어지는 GET 이 같은 checkedAt 을 쓰게
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 기본 50%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기는 500");
    await get();
    const reading = first.weeklyLock.reading!;
    assert.equal(reading.pct, 63);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(reading), "다음 GET 에서 다시 써서 메모 = 실시간 값");
    const n = hubMemoWrites(calls).length;
    await get();
    assert.equal(hubMemoWrites(calls).length, n, "성공 뒤에는 PATCH·POST 가 늘지 않음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 캐시를 채운 동시 GET 두 번 → 허브 메모 PATCH 1회·POST /labels 1회", async () => {
  let release!: () => void;
  const hold = new Promise<void>((r) => { release = r; });
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const both = Promise.all([get(), get()]);
    await sleep(50); // 첫 GET 의 PATCH 를 붙잡은 동안 둘째 GET 도 메모 쓰기에 들어옴
    release();
    const [a] = await both;
    assert.equal(hubMemoReads(calls).length, 3, "잠금 읽기 2회 + 쓰기 직전 다시 읽기 1회(둘째 GET 은 진행 중 쓰기에 합류)");
    const w = hubMemoWrites(calls);
    assert.equal(w.filter((c) => c.method === "PATCH").length, 1, "PATCH 1회");
    assert.equal(w.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1, "POST /labels 1회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a.weeklyLock.reading!));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { holdMemoWrites: hold });
});

test("2.104.6 이 프로세스가 A를 쓴 뒤 엔진이 쓴 더 새 C는 GET 뒤에도 그대로", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const first = await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(first.weeklyLock.reading!), "A 를 씀");
    const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(2 * 60_000) }); // 엔진이 실시간보다 나중에 기록
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    const n = hubMemoWrites(calls).length;
    await get(); // 같은 캐시 값
    await get("?fresh=1"); // 저장소 캐시 없이 다시 읽어도
    assert.equal(hubMemoWrites(calls).length, n, "허브 메모 PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: reset } });
});

test("2.104.6 A 뒤 엔진이 같은 값 C를 더 새로 쓰면 그 사이 B는 newer라 PATCH·POST 0회", async () => {
  const reset = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: reset } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    await get();
    assert.match(labels[HUB_REPO][WEEKLY_MEMO_LABEL], /^7일 61%/, "A(61%) 를 씀");
    const C = weekMemo({ pct: 60, resetsAt: reset, checkedAt: inMs(3 * 60_000) }); // 엔진: 같은 값, 더 새 시각
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    await sleep(5);
    resetLiveCacheForTest();
    liveOpt.live = { pct: 60, resetsAt: reset };
    const B = await claudeLive(process.env); // A 보다 새롭고 C 보다 오래된 B(60%)
    assert.ok(B?.ok);
    const w = hubMemoWrites(calls).length, r = hubMemoReads(calls).length;
    const after = await get("?fresh=1");
    assert.equal(after.weeklyLock.reading?.pct, 60);
    assert.equal(hubMemoWrites(calls).length, w, "PATCH·POST 0회");
    assert.equal(hubMemoReads(calls).length, r + 1, "newer 로 분류해 쓰기 직전 다시 읽기도 하지 않음(잠금 읽기 1회뿐)");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
  }, liveOpt);
});

test("2.104.6 첫 허브 읽기 500이면 더 새 허브 메모를 덮지 않음", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const v = await get();
    assert.equal(v.weeklyLock.reading?.pct, 60, "화면은 실시간 값");
    assert.equal(hubMemoWrites(calls).length, 0, "메모를 몰라 쓰기 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: reset } }, { failMemoReads: true });
});

test("2.104.6 낡은 캐시: 캐시에 없는 더 새 엔진 메모를 쓰기 직전 재조회로 지킴", async () => {
  const reset = inMs(2 * DAY);
  const O = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-3600_000) });
  const liveOpt: LiveOpt = { live: { pct: 63, resetsAt: reset } };
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: O } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    await get(); // 같은 값 → 쓰지 않음, 저장소 캐시에 O 가 남음
    assert.equal(hubMemoWrites(calls).length, 0);
    const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값 기록(캐시는 모름)
    resetLiveCacheForTest();
    liveOpt.live = { pct: 70, resetsAt: reset };
    await claudeLive(process.env);
    await get(); // 캐시의 O 보다 새롭고 다른 값 → 쓰려 하지만 직전에 다시 읽어 C 를 봄
    assert.equal(hubMemoWrites(calls).length, 0, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, liveOpt);
});

test("2.104.6 첫 허브 읽기 시간 초과: 재조회에서 더 새 엔진 메모면 PATCH·POST 0회, 재조회도 시간 초과면 0회, 지난 메모면 1회", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(2 * 60_000) }); // 엔진이 실시간보다 나중에 기록
  const O = weekMemo({ pct: 50, resetsAt: reset, checkedAt: inMs(-3600_000) }); // 지난 메모
  const cases: [string, string, number, number][] = [["재조회에서 더 새 C", C, 1, 0], ["재조회도 시간 초과", C, 2, 0], ["재조회에서 지난 메모", O, 1, 1]];
  for (const [name, memo, timeouts, expectWrites] of cases) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
      await claudeLive(process.env);
      const v = await get();
      assert.equal(opts.timeoutMemoReads, 0, `${name}: 시간 초과를 모두 거침`);
      assert.equal(v.weeklyLock.reading?.pct, 60, `${name}: 화면은 실시간 값`);
      assert.equal(hubMemoReads(calls).length, 2, `${name}: 잠금 읽기 1회 + 쓰기 직전 다시 읽기 1회`);
      assert.equal(hubMemoWrites(calls).length, expectWrites, `${name}: 허브 메모 PATCH·POST ${expectWrites}회`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], expectWrites ? weekMemo(v.weeklyLock.reading!) : memo, `${name}: 메모`);
    }, { live: { pct: 60, resetsAt: reset } }, { timeoutMemoReads: timeouts });
  }
});

test("2.104.6 허브의 오래된 같은 값 메모와 다른 저장소의 더 새 다른 값 메모가 엇갈리면 허브 메모를 실시간 값으로 새로 씀(두 배치)", async () => {
  const reset = inMs(2 * DAY);
  for (const [hubPct, otherPct] of [[60, 40], [40, 60]]) {
    const hubOld = weekMemo({ pct: hubPct, resetsAt: reset, checkedAt: inMs(-3600_000) });
    const other = weekMemo({ pct: otherPct, resetsAt: reset, checkedAt: inMs(-600_000) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: hubOld }, [REPO]: { [WEEKLY_MEMO_LABEL]: other } }, ENV_LIVE, async ({ get, calls, labels }) => {
      await claudeLive(process.env);
      const v = await get();
      const live = v.weeklyLock.reading!;
      assert.equal(live.pct, hubPct, `${hubPct}/${otherPct}: 화면은 실시간 값`);
      assert.equal(hubMemoWrites(calls).filter((c) => c.method === "PATCH").length, 1, `${hubPct}/${otherPct}: 허브 메모 PATCH 1회`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), `${hubPct}/${otherPct}: 허브 메모 = 실시간 값(새 확인 시각)`);
      const engine = pickWeekReading([labels[HUB_REPO][WEEKLY_MEMO_LABEL], labels[REPO][WEEKLY_MEMO_LABEL]].map(parseWeekMemo));
      assert.equal(engine?.pct, hubPct, `${hubPct}/${otherPct}: 엔진이 고르는 값도 실시간 값`);
    }, { live: { pct: hubPct, resetsAt: reset } });
  }
});

test("2.104.6 메모와 실시간 값의 확인 시각·값이 모두 같으면 same: 마지막 실제 쓰기가 다른 값이면 허브 메모를 복구", async () => {
  const reset = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: reset } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    await get();
    assert.match(labels[HUB_REPO][WEEKLY_MEMO_LABEL], /^7일 61%/, "A(61%) 를 씀");
    await sleep(5);
    resetLiveCacheForTest();
    liveOpt.live = { pct: 60, resetsAt: reset };
    const B = (await claudeLive(process.env))!;
    // 다른 저장소에 실시간과 확인 시각·값이 똑같은 메모가 있다(같은 시각이니 newer 가 아니라 same)
    labels[REPO] = { [WEEKLY_MEMO_LABEL]: weekMemo({ pct: 60, resetsAt: reset, checkedAt: B.checkedAt }) };
    const w = hubMemoWrites(calls).length;
    const after = await get("?fresh=1");
    assert.equal(after.weeklyLock.reading?.pct, 60);
    assert.equal(hubMemoWrites(calls).length, w + 1, "마지막 실제 쓰기(A 61%)와 달라 허브 메모 PATCH 1회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(after.weeklyLock.reading!), "허브 메모 = 실시간 값");
    const n = hubMemoWrites(calls).length;
    await get("?fresh=1");
    assert.equal(hubMemoWrites(calls).length, n, "복구 뒤에는 쓰지 않음");
  }, liveOpt);
});

test("2.104.6 같은 확인 시각에 값이 다른 메모는 newer라 쓰지 않음", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const L = (await claudeLive(process.env))!;
    const M = weekMemo({ pct: 70, resetsAt: reset, checkedAt: L.checkedAt });
    labels[REPO] = { [WEEKLY_MEMO_LABEL]: M };
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "PATCH·POST 0회");
    assert.equal(hubMemoReads(calls).length, 1, "newer 라 쓰기 직전 다시 읽기도 없음");
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], M);
  }, { live: { pct: 60, resetsAt: reset } });
});

test("2.104.6 실시간 값이 메모와 같은 값이면 쓰지 않고 다르면 씀", async () => {
  const reset = inMs(2 * DAY);
  const O = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  const liveOpt: LiveOpt = { live: { pct: 63, resetsAt: reset } };
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: O } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "같은 값(skip=same) → 쓰지 않음");
    resetLiveCacheForTest();
    liveOpt.live = { pct: 70, resetsAt: reset };
    await claudeLive(process.env);
    const v = await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(v.weeklyLock.reading!), "다른 값 → 허브 메모를 실시간 값으로");
    assert.equal(v.weeklyLock.reading?.pct, 70);
  }, liveOpt);
});

test("2.104.6 실시간 값이 없거나 무효(초기화 지남)면 허브 메모를 쓰지 않음", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls }) => {
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "실시간 초기화 시각이 이미 지남");
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
  const memo = memoOf(2 * DAY);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ get, calls }) => {
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "실시간 토큰 없음");
  });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ get, calls }) => {
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "실시간 조회 실패");
  }, { fail: true });
});

// 2.104.6 POST claude-cap: 엔진을 깨우기 전에 실시간 사용량 메모부터 저장(진행 중인 최신 쓰기도 기다림).
const labelWrites = (calls: Call[], label: string, repo = HUB_REPO) =>
  githubWrites(calls).filter((c) => c.path === `/repos/${repo}/labels/${encodeURIComponent(label)}` || (c.path === `/repos/${repo}/labels` && c.body !== undefined && JSON.parse(c.body).name === label));
const memoLabelWrites = (calls: Call[]) => labelWrites(calls, WEEKLY_MEMO_LABEL);
const capLabelWrites = (calls: Call[]) => labelWrites(calls, WEEKLY_CAP_LABEL);
const dispatchPosts = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches"));
const repoMemoReads = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === `/repos/${REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`);
const waitFor = async (what: string, pred: () => boolean) => {
  for (let i = 0; i < 400 && !pred(); i++) await sleep(5);
  assert.ok(pred(), `기다리던 일이 일어나지 않음: ${what}`);
};
/** 이벤트 루프를 충분히 돌린다(Promise 한 번 더 + 타이머). */
const spin = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await sleep(40); };
/** 하네스 밖에서 직접 등록하는 허브 메모 쓰기(GET 이 하는 것과 같은 guarded 쓰기). */
const syncDirect = (r: WeekReading) => syncWeekMemo(r, (x, ctx) => writeWeekMemo(x, process.env, fetch, { begin: ctx.begin }), { guarded: true });
type CapJson = { ok?: boolean; cap?: number; stored?: string; woke?: string[]; memo?: string };

test("2.104.6 (a) 메모 없음·실시간만 유효 → POST 70: memo written, 메모 쓰기가 dispatches·허브 cap 저장보다 먼저", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await claudeLive(process.env);
    assert.ok(live?.ok);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "written");
    assert.equal(j.cap, 70);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ pct: 63, resetsAt: reset, checkedAt: live!.checkedAt }));
    const iMemo = calls.findIndex((c) => memoLabelWrites([c]).length > 0);
    const iCap = calls.findIndex((c) => capLabelWrites([c]).length > 0);
    const iDisp = calls.findIndex((c) => dispatchPosts([c]).length > 0);
    assert.ok(iMemo >= 0 && iCap >= 0 && iDisp >= 0, "세 호출 모두 있음");
    assert.ok(iMemo < iDisp, "메모 쓰기가 첫 dispatches 보다 먼저");
    assert.ok(iMemo < iCap, "메모 쓰기가 허브 cap 저장보다 먼저");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 63, resetsAt: reset } });
});

test("2.104.6 (b) 메모가 실시간보다 새로움 → memo skipped, 허브 메모 쓰기 0회, 저장소 메모 그대로", async () => {
  const memoReset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: memoReset, checkedAt: inMs(60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "skipped");
    assert.equal(j.stored, `70@${memoReset}`);
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
    assert.ok(capLabelWrites(calls).length > 0 && dispatchPosts(calls).length > 0);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 (c) 실시간 초기화 지남 + 유효 메모 → memo skipped·메모 쓰기 0회", async () => {
  const reset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "skipped");
    assert.equal(j.stored, `70@${reset}`);
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 (d) 메모 쓰기 실패 → 200·memo failed·cap 저장·dispatches", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "failed");
    assert.equal(j.ok, true);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined, "메모 쓰기는 실패");
    assert.ok(dispatchPosts(calls).length > 0, "엔진은 깨움");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 (e) GET 성공 뒤 메모 읽기 실패 → memo already·메모 쓰기 0회·cap 저장·dispatches", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
    await claudeLive(process.env);
    const first = await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(first.weeklyLock.reading!), "GET 이 메모를 씀");
    const n = hubMemoWrites(calls).length;
    const m = memoLabelWrites(calls).length;
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "already");
    assert.equal(memoLabelWrites(calls).length, m, "이 POST 동안 허브 메모 PATCH·POST 0회");
    const capWrites = capLabelWrites(calls).length;
    assert.ok(capWrites > 0 && hubMemoWrites(calls).length === n + capWrites, "늘어난 허브 라벨 쓰기는 cap 뿐");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchPosts(calls).length > 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 (f) 진행 중인 더 새 쓰기를 기다림: 풀리기 전 cap 쓰기·dispatches 0회, 성공·실패 뒤 200", async () => {
  for (const fail of [false, true]) {
    let release!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    const reset = inMs(2 * DAY);
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
      const live = await claudeLive(process.env);
      assert.ok(live?.ok);
      const B = { pct: 64, resetsAt: reset, checkedAt: new Date(Date.parse(live!.checkedAt) + 5000).toISOString() };
      const bDone = syncDirect(B);
      await waitFor("B 의 허브 메모 PATCH 시작", () => memoLabelWrites(calls).length === 1);
      const p = post({ action: "claude-cap", value: 70 }); // 캐시 값 A(낡은 checkedAt)
      await waitFor("POST 가 메모를 읽음", () => repoMemoReads(calls).length >= 1);
      await spin();
      assert.equal(capLabelWrites(calls).length, 0, `fail=${fail}: 풀기 전 cap 쓰기 0회`);
      assert.equal(dispatchPosts(calls).length, 0, `fail=${fail}: 풀기 전 dispatches 0회`);
      release();
      const r = await p;
      assert.equal(r.status, 200);
      const j = (await r.json()) as CapJson;
      assert.equal(j.memo, "skipped");
      assert.equal(await bDone, fail ? "failed" : "written");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], fail ? undefined : weekMemo(B));
      assert.ok(capLabelWrites(calls).length > 0 && dispatchPosts(calls).length > 0);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    }, { live: { pct: 63, resetsAt: reset } }, { holdMemoWrites: hold, failMemoWrites: fail ? 1 : 0 });
  }
});

test("2.104.6 (g) 실시간 값이 없는 유효한 POST도 진행 중인 메모 쓰기가 끝나야 cap 저장 → memo skipped", async () => {
  const cases: [string, Record<string, string | undefined>, LiveOpt][] = [["토큰 없음", ENV, {}], ["조회 실패", ENV_LIVE, { fail: true }]];
  for (const [name, env, liveOpt] of cases) {
    for (const fail of [false, true]) {
      let release!: () => void;
      const hold = new Promise<void>((r) => { release = r; });
      const reset = inMs(3 * DAY);
      const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
      await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, env, async ({ post, calls }) => {
        const bDone = syncDirect({ pct: 40, resetsAt: reset, checkedAt: new Date().toISOString() });
        await waitFor("B 의 허브 메모 PATCH 시작", () => memoLabelWrites(calls).length === 1);
        const p = post({ action: "claude-cap", value: 70 });
        await waitFor("POST 가 메모를 읽음", () => repoMemoReads(calls).length >= 1);
        await spin();
        assert.equal(capLabelWrites(calls).length, 0, `${name} fail=${fail}: 풀기 전 cap 쓰기 0회`);
        assert.equal(dispatchPosts(calls).length, 0, `${name} fail=${fail}: 풀기 전 dispatches 0회`);
        release();
        const r = await p;
        assert.equal(r.status, 200);
        const j = (await r.json()) as CapJson;
        assert.equal(j.memo, "skipped");
        assert.equal(j.stored, `70@${reset}`);
        assert.equal(await bDone, fail ? "failed" : "written");
        assert.ok(capLabelWrites(calls).length > 0 && dispatchPosts(calls).length > 0);
      }, liveOpt, { holdMemoWrites: hold, failMemoWrites: fail ? 1 : 0 });
    }
  }
});

test("2.104.6 POST A 시작 → GET B 등록 → A 끝 → B 지연: B 가 끝나기 전 cap 저장·dispatches 0회", async () => {
  for (const fail of [false, true]) {
    let rel1!: () => void, rel2!: () => void;
    const hold1 = new Promise<void>((r) => { rel1 = r; });
    const hold2 = new Promise<void>((r) => { rel2 = r; });
    const reset = inMs(2 * DAY);
    await withRoute({}, ENV_LIVE, async ({ post, calls, opts }) => {
      const live = await claudeLive(process.env);
      assert.ok(live?.ok);
      const p = post({ action: "claude-cap", value: 70 }); // A: 자기 값을 쓰는 중(PATCH 붙잡힘)
      await waitFor("A 의 허브 메모 PATCH 시작", () => memoLabelWrites(calls).length === 1);
      const B = { pct: 64, resetsAt: reset, checkedAt: new Date(Date.parse(live!.checkedAt) + 5000).toISOString() };
      const bDone = syncDirect(B); // 그 사이 GET 이 더 새 값 B 를 등록
      opts.holdMemoWrites = hold2; // B 의 PATCH 는 따로 붙잡음
      rel1(); // A 끝
      await waitFor("B 의 허브 메모 PATCH 시작", () => memoLabelWrites(calls).length === 3);
      await spin();
      assert.equal(capLabelWrites(calls).length, 0, `fail=${fail}: B 가 끝나기 전 cap 쓰기 0회`);
      assert.equal(dispatchPosts(calls).length, 0, `fail=${fail}: B 가 끝나기 전 엔진 깨우기 0회`);
      if (fail) opts.failMemoWrites = 1;
      rel2();
      const r = await p;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapJson).memo, "written");
      assert.equal(await bDone, fail ? "failed" : "written");
      assert.ok(capLabelWrites(calls).length > 0 && dispatchPosts(calls).length > 0);
    }, { live: { pct: 63, resetsAt: reset } }, { holdMemoWrites: hold1 });
  }
});

test("2.104.6 POST 기다림이 끝난 직후 한 박자(await 0·1번)에 새 쓰기가 등록돼도 그 쓰기까지 기다림", async () => {
  // ticks 2 는 POST 가 이미 cap 저장으로 넘어간 뒤라 기다릴 수 없는(정당한) 순서라 0·1 만 단언한다.
  for (const ticks of [0, 1]) {
    let rel1!: () => void, rel2!: () => void;
    const hold1 = new Promise<void>((r) => { rel1 = r; });
    const hold2 = new Promise<void>((r) => { rel2 = r; });
    const reset = inMs(3 * DAY);
    const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, calls, opts }) => {
      const first = syncDirect({ pct: 40, resetsAt: reset, checkedAt: new Date().toISOString() });
      await waitFor("첫 쓰기 PATCH 시작", () => memoLabelWrites(calls).length === 1);
      const p = post({ action: "claude-cap", value: 70 });
      await waitFor("POST 가 메모를 읽음", () => repoMemoReads(calls).length >= 1);
      await spin();
      let second: Promise<unknown> | null = null;
      // 첫 쓰기가 끝난 뒤 await 0·1·2번 사이에 더 새 쓰기를 등록한다.
      void first.then(async () => {
        opts.holdMemoWrites = hold2;
        for (let i = 0; i < ticks; i++) await Promise.resolve();
        second = syncDirect({ pct: 41, resetsAt: reset, checkedAt: new Date(Date.now() + 1000).toISOString() });
      });
      rel1();
      await waitFor("둘째 쓰기 PATCH 시작", () => memoLabelWrites(calls).length === 3);
      await spin();
      assert.ok(second, `ticks=${ticks}: 새 쓰기가 등록됨`);
      assert.equal(capLabelWrites(calls).length, 0, `ticks=${ticks}: 새 쓰기가 끝나기 전 cap 쓰기 0회`);
      assert.equal(dispatchPosts(calls).length, 0, `ticks=${ticks}: 새 쓰기가 끝나기 전 dispatches 0회`);
      rel2();
      const r = await p;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapJson).memo, "skipped");
      await second;
      assert.ok(capLabelWrites(calls).length > 0 && dispatchPosts(calls).length > 0);
    }, {}, { holdMemoWrites: hold1 });
  }
});

test("2.104.6 POST 쓰기 직전 재조회에서 더 새 엔진 메모 발견 → memo skipped·메모 쓰기 0회·문자열 보존·cap 저장·dispatch", async () => {
  const reset = inMs(2 * DAY);
  const O = weekMemo({ pct: 50, resetsAt: reset, checkedAt: inMs(-3600_000) });
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: O } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    opts.onHubMemoRead = (n) => { if (n >= 2) labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; }; // 최초 조회 뒤 엔진이 더 새 메모를 씀
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchPosts(calls).length > 0);
  }, { live: { pct: 60, resetsAt: reset } });
});

test("2.104.6 POST 쓰기 직전 재조회 실패 → memo failed·메모 쓰기 0회·cap 저장·dispatch", async () => {
  const reset = inMs(2 * DAY);
  const O = weekMemo({ pct: 50, resetsAt: reset, checkedAt: inMs(-3600_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: O } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    opts.onHubMemoRead = (n) => { if (n >= 2) opts.failMemoReads = true; };
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "failed");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], O);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchPosts(calls).length > 0);
  }, { live: { pct: 60, resetsAt: reset } });
});
