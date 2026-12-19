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
import { awaitWeekMemoIdle, gatedWeekMemoWrite, resetWeekMemoSyncForTest, syncWeekMemo } from "./weekMemoSync";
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
/** 2.104.6 허브 메모 라벨 실패 흉내(테스트가 중간에 바꿀 수 있게 참조로 넘김): failMemoWrites=N → 허브 메모 PATCH·POST 처음 N번 500, failMemoReads → 메모 라벨 GET 500. */
// failHubMemoReads=N → 허브 메모 라벨 GET 처음 N번 500, abortHubMemoReads=N → 처음 N번 fetch가 중단(AbortError throw, 시간 초과와 같음).
type FakeOpts = { holdMemoWrites?: Promise<void> | null; failMemoWrites?: number; failMemoReads?: boolean; failHubMemoReads?: number; abortHubMemoReads?: number };

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, opts: FakeOpts = {}) {
  const calls: Call[] = [];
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
    if (lm) {
      const name = decodeURIComponent(lm[1]);
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && opts.failMemoReads) return json(500, {});
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && repo === HUB_REPO && (opts.failHubMemoReads ?? 0) > 0) { opts.failHubMemoReads!--; return json(500, {}); }
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && repo === HUB_REPO && (opts.abortHubMemoReads ?? 0) > 0) { opts.abortHubMemoReads!--; throw new DOMException("aborted", "AbortError"); }
      if (name === WEEKLY_MEMO_LABEL && method === "PATCH" && repo === HUB_REPO && opts.holdMemoWrites) await opts.holdMemoWrites; // 풀 때까지 응답을 미룸
      if (name === WEEKLY_MEMO_LABEL && method === "PATCH" && repo === HUB_REPO && (opts.failMemoWrites ?? 0) > 0) { opts.failMemoWrites!--; return json(500, {}); }
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST") { const b = JSON.parse(String(init!.body)); if (b.name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && opts.holdMemoWrites) await opts.holdMemoWrites; if (b.name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && (opts.failMemoWrites ?? 0) > 0) { opts.failMemoWrites!--; return json(500, {}); } (labels[repo] ??= {})[b.name] = b.description; return json(201, {}); }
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
  resetWeekMemoSyncForTest();
  resetCodexCacheForTest();
  resetLiveCacheForTest();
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

// ---------------------------------------------------------------- 2.104.6 GET 실시간 사용량 → 허브 메모 다시 쓰기(weekMemoSync.ts)

const HUB_MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const hubMemoPatches = (calls: Call[]) => calls.filter((c) => c.method === "PATCH" && c.path === HUB_MEMO_PATH);
const hubLabelPosts = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`);
const hubMemoWrites = (calls: Call[]) => [...hubMemoPatches(calls), ...hubLabelPosts(calls)];
const hubMemoGets = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === HUB_MEMO_PATH);
/** 실시간 캐시를 미리 채우고 그 값(이어지는 GET이 같은 checkedAt을 씀)을 돌려준다. */
async function primeLive(): Promise<WeekReading> {
  const l = await claudeLive(process.env);
  assert.ok(l?.ok && l.sevenDay?.resetsAt, "실시간 값 있음");
  return { pct: l.sevenDay.pct, resetsAt: l.sevenDay.resetsAt, checkedAt: l.checkedAt };
}
const later = (r: WeekReading, ms: number) => new Date(Date.parse(r.checkedAt) + ms).toISOString();

test("2.104.6 GET: 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써 실시간 값과 같아지고, 그 뒤 GET은 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 기본 50%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기는 500");
    assert.equal(hubMemoWrites(calls).length, 1);
    await get(); // 같은 60초 캐시 값
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const n = hubMemoWrites(calls).length;
    const third = await get();
    assert.equal(hubMemoWrites(calls).length, n, "성공 뒤에는 다시 쓰지 않음");
    assert.equal(third.weeklyLock.locked, true);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 GET 동시 두 번(캐시 채움) → 허브 메모 PATCH 1회·POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    await Promise.all([get(), get()]);
    assert.equal(hubMemoPatches(calls).length, 1);
    assert.equal(hubLabelPosts(calls).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: 이 프로세스가 A를 쓴 뒤 엔진이 바꾼 더 새 허브 메모 C는 그대로", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "lastIssued = A");
    const C = weekMemo({ pct: 80, resetsAt: A.resetsAt, checkedAt: later(A, 2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 씀
    const n = hubMemoWrites(calls).length;
    await get(); // 주간 기록 캐시(쓰기 전 값)
    await get("?fresh=1"); // 새로 읽어 C를 봄
    assert.equal(hubMemoWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: A 쓰기 뒤 엔진 C(더 새·같은 값), A보다 새롭고 C보다 오래된 B → 쓰기 0회, C 그대로", async () => {
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const C = weekMemo({ pct: 60, resetsAt: A.resetsAt, checkedAt: later(A, 2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    liveOpt.live!.pct = 60;
    resetLiveCacheForTest();
    await new Promise((r) => setTimeout(r, 5));
    const B = await primeLive();
    assert.ok(Date.parse(A.checkedAt) < Date.parse(B.checkedAt) && Date.parse(B.checkedAt) < Date.parse(later(A, 2 * 60_000)));
    const writes = hubMemoWrites(calls).length, reads = hubMemoGets(calls).length;
    await get("?fresh=1");
    assert.equal(hubMemoGets(calls).length, reads + 1, "주간 기록 읽기 1회뿐 — newer로 분류돼 쓰기 직전 다시 읽기도 없음");
    await get();
    assert.equal(hubMemoWrites(calls).length, writes, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, liveOpt);
});

test("2.104.6 GET: 허브 메모 읽기 500이면 쓰지 않음(확인 불능은 실패)", async () => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await primeLive();
    const v = await get();
    assert.equal(v.weeklyLock.locked, true, "화면은 실시간 값으로 그대로");
    assert.ok(hubMemoGets(calls).length >= 2, "주간 기록 읽기 + 쓰기 직전 다시 읽기");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    opts.failMemoReads = false;
    await get("?fresh=1");
    assert.equal(hubMemoWrites(calls).length, 0, "읽히면 더 새 C → newer, 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoReads: true });
});

test("2.104.6 GET: 낡은 캐시가 메모 없음을 보여도 쓰기 직전 다시 읽어 더 새 허브 메모를 보존", async () => {
  const liveOpt: LiveOpt = { live: { pct: 60, resetsAt: inMs(2 * DAY) }, fail: true };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await get(); // 실시간 실패 · 주간 기록 캐시 = 메모 없음
    const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: C };
    liveOpt.fail = false;
    resetLiveCacheForTest();
    const reads = hubMemoGets(calls).length;
    await get(); // 캐시는 아직 메모 없음 → 써야 한다고 판단하지만 다시 읽어 C를 봄
    assert.equal(hubMemoGets(calls).length, reads + 1, "쓰기 직전 다시 읽기");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, liveOpt);
});

test("2.104.6 GET: 첫 주간 기록 읽기(허브 메모 GET)만 500·시간 초과로 실패해도 쓰기 직전 다시 읽어 더 새 허브 메모 C를 보존", async () => {
  for (const kind of ["500", "timeout"] as const) {
    const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(2 * 60_000) }); // 실시간보다 나중 checkedAt
    const opts: FakeOpts = kind === "500" ? { failHubMemoReads: 1 } : { abortHubMemoReads: 1 };
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels }) => {
      await primeLive();
      const v = await get(); // 200 (get 안에서 단언)
      assert.equal(v.weeklyLock.locked, true, `${kind}: 화면은 실시간 63%로 그대로`);
      assert.equal(opts.failHubMemoReads ?? opts.abortHubMemoReads, 0, `${kind}: 첫 읽기는 실패했음(빈 값으로 삼켜져 메모 없음으로 판단)`);
      assert.equal(hubMemoGets(calls).length, 2, `${kind}: 첫 읽기(실패) + 쓰기 직전 다시 읽기(200, C)`);
      assert.equal(hubMemoWrites(calls).length, 0, `${kind}: 허브 메모 PATCH·POST 0회`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, kind);
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, opts);
  }
});

/** 실시간 캐시를 정해진 시각 nowMs의 값으로 채운다(같은 checkedAt에 다른 값을 만들 때). */
async function primeLiveAt(nowMs: number): Promise<WeekReading> {
  const l = await claudeLive(process.env, true, nowMs);
  assert.ok(l?.ok && l.sevenDay?.resetsAt, "실시간 값 있음");
  return { pct: l.sevenDay.pct, resetsAt: l.sevenDay.resetsAt, checkedAt: l.checkedAt };
}

test("2.104.6 GET: 같은 확인 시각에 자기 메모 X를 다시 읽고 다른 실시간 값 Y를 받으면 Y로 바꾸고, Y 쓰기 500이면 다음 GET에서 다시 씀(두 순서·pct만·resetsAt만)", async () => {
  const R1 = inMs(2 * DAY), R2 = inMs(3 * DAY);
  const pairs: [string, { pct: number; resetsAt: string }, { pct: number; resetsAt: string }][] = [
    ["pct 60→61", { pct: 60, resetsAt: R1 }, { pct: 61, resetsAt: R1 }],
    ["pct 61→60", { pct: 61, resetsAt: R1 }, { pct: 60, resetsAt: R1 }],
    ["resetsAt만", { pct: 60, resetsAt: R1 }, { pct: 60, resetsAt: R2 }],
    ["resetsAt만 역순", { pct: 60, resetsAt: R2 }, { pct: 60, resetsAt: R1 }],
  ];
  for (const [name, x, y] of pairs) {
    const liveOpt: LiveOpt = { live: { ...x } };
    await withRoute({}, ENV_LIVE, async ({ get, calls, labels, opts }) => {
      const N = Date.now();
      const X = await primeLiveAt(N);
      await get();
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(X), `${name}: 첫 GET이 X를 씀`);
      liveOpt.live = { ...y };
      const Y = await primeLiveAt(N);
      assert.equal(Y.checkedAt, X.checkedAt, `${name}: 같은 확인 시각`);
      opts.failMemoWrites = 1;
      const n = hubMemoPatches(calls).length;
      await get("?fresh=1"); // 허브에서 자기 메모 X(같은 시각·다른 값)를 읽음 → newer로 막지 않고 Y를 써 봄 → 500
      assert.equal(hubMemoPatches(calls).length, n + 1, `${name}: Y 쓰기 시도`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(X), `${name}: 500이라 아직 X`);
      await get("?fresh=1"); // 다시 X를 읽음 → 자기 메모라 Y 재시도
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(Y), `${name}: 다음 GET에서 Y로`);
      assert.equal(hubMemoPatches(calls).length, n + 2, name);
      const m = hubMemoWrites(calls).length;
      await get("?fresh=1");
      await get();
      assert.equal(hubMemoWrites(calls).length, m, `${name}: Y 성공 뒤 쓰기 0`);
    }, liveOpt);
  }
});

test("2.104.6 GET: 같은 확인 시각의 외부(엔진) 메모 E는 값이 달라도 덮지 않음", async () => {
  const N = Date.now();
  const E = weekMemo({ pct: 70, resetsAt: inMs(2 * DAY), checkedAt: new Date(N).toISOString() });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: E } }, ENV_LIVE, async ({ get, calls, labels }) => {
    const L = await primeLiveAt(N);
    assert.equal(Date.parse(L.checkedAt), Date.parse(parseWeekMemo(E)!.checkedAt), "같은 확인 시각");
    await get();
    await get("?fresh=1");
    assert.equal(hubMemoWrites(calls).length, 0, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], E);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

// ---------------------------------------------------------------- 2.104.6 POST claude-cap: 엔진을 깨우기 전에 실시간 사용량 메모부터

const HUB_CAP_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
const bodyHas = (c: Call, name: string) => (c.body ?? "").includes(`"name":"${name}"`);
const isMemoWrite = (c: Call) => (c.method === "PATCH" && c.path === HUB_MEMO_PATH) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && bodyHas(c, WEEKLY_MEMO_LABEL));
const isCapWrite = (c: Call) => (c.method === "PATCH" && c.path === HUB_CAP_PATH) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && bodyHas(c, WEEKLY_CAP_LABEL));
const isDispatch = (c: Call) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches");
const memoWriteIdx = (calls: Call[]) => calls.findIndex(isMemoWrite);
const capWriteIdx = (calls: Call[]) => calls.findIndex(isCapWrite);
const dispatchIdx = (calls: Call[]) => calls.findIndex(isDispatch);
const memoWriteCount = (calls: Call[]) => calls.filter(isMemoWrite).length;
const capWriteCount = (calls: Call[]) => calls.filter(isCapWrite).length;
const dispatchCount = (calls: Call[]) => calls.filter(isDispatch).length;
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); return { promise, resolve }; };
/** 이벤트 루프를 충분히 돌려 이미 갈 수 있는 일은 모두 가게 한다. */
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const until = async (cond: () => boolean) => { for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setImmediate(r)); assert.ok(cond(), "조건이 갖춰짐"); };
const gatedHub = () => gatedWeekMemoWrite((x, gate) => writeWeekMemo(x, process.env, undefined, { gate }));
type CapBody = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };

test("2.104.6 POST (a) 메모 없음·실시간만 유효 → 엔진 깨우기 전에 허브 메모부터 쓰고 memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "written");
    assert.equal(j.cap, 70);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const m = memoWriteIdx(calls), c = capWriteIdx(calls), d = dispatchIdx(calls);
    assert.ok(m >= 0 && c >= 0 && d >= 0);
    assert.ok(m < d, "메모 쓰기가 첫 dispatches보다 먼저");
    assert.ok(m < c, "메모 쓰기가 orch:claude-cap 저장보다 먼저");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (b) 메모가 실시간보다 새로움 → memo skipped·메모 쓰기 0회", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapBody).memo, "skipped");
    assert.equal(memoWriteCount(calls), 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.ok(capWriteIdx(calls) >= 0 && dispatchIdx(calls) >= 0);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (c) 실시간 resetsAt 지남 + 유효 메모 → memo skipped·메모 쓰기 0회", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapBody).memo, "skipped");
    assert.equal(memoWriteCount(calls), 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST (d) 허브 메모 쓰기 실패 → 200·memo failed·cap 저장·dispatches", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchIdx(calls) >= 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 POST (e) GET이 메모를 쓴 뒤 메모 읽기 실패 → memo already·메모 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    const live = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const writes = memoWriteCount(calls);
    assert.ok(writes >= 1);
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "already");
    assert.equal(memoWriteCount(calls), writes, "이 POST 동안 허브 메모 PATCH·POST 0회");
    assert.ok(capWriteIdx(calls) >= 0 && dispatchIdx(calls) >= 0);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (f) 진행 중인 더 새 쓰기를 기다림(성공·실패)", async () => {
  for (const fail of [false, true]) {
    const hold = deferred();
    await withRoute({}, ENV_LIVE, async ({ post, calls, opts }) => {
      const A = await primeLive();
      const B: WeekReading = { pct: 64, resetsAt: A.resetsAt, checkedAt: later(A, 5_000) };
      opts.holdMemoWrites = hold.promise;
      if (fail) opts.failMemoWrites = 1;
      const bp = syncWeekMemo(B, gatedHub());
      await until(() => memoWriteCount(calls) === 1); // B의 PATCH가 지연 중
      let done = false;
      const pp = post({ action: "claude-cap", value: 70 }).then((r) => { done = true; return r; });
      await until(() => hubMemoGets(calls).length >= 2); // POST가 본문·조회를 마치고 동기화 지점에 닿음
      await settle();
      await Promise.resolve();
      assert.equal(capWriteCount(calls), 0, `${fail}: 해제 전 cap 쓰기 0회`);
      assert.equal(dispatchCount(calls), 0, `${fail}: 해제 전 dispatches 0회`);
      assert.equal(done, false);
      hold.resolve();
      const r = await pp;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapBody).memo, "skipped");
      assert.equal(await bp, fail ? "failed" : "written");
      assert.ok(capWriteCount(calls) >= 1 && dispatchCount(calls) >= 1);
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  }
});

test("2.104.6 POST (g) 실시간 값이 없는 유효한 POST도 진행 중인 메모 쓰기가 끝날 때까지 기다림", async () => {
  for (const noLive of ["token", "fetch500"] as const) {
    for (const fail of [false, true]) {
      const hold = deferred();
      const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(-60_000) });
      await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, noLive === "token" ? ENV : ENV_LIVE, async ({ post, calls, opts }) => {
        opts.holdMemoWrites = hold.promise;
        if (fail) opts.failMemoWrites = 1;
        const B: WeekReading = { pct: 64, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) };
        const bp = syncWeekMemo(B, gatedHub());
        await until(() => memoWriteCount(calls) === 1);
        let done = false;
        const pp = post({ action: "claude-cap", value: 70 }).then((r) => { done = true; return r; });
        await until(() => hubMemoGets(calls).length >= 2);
        await settle();
        await Promise.resolve();
        assert.equal(capWriteCount(calls), 0, `${noLive}/${fail}: cap 쓰기 0회`);
        assert.equal(dispatchCount(calls), 0, `${noLive}/${fail}: dispatches 0회`);
        assert.equal(done, false);
        hold.resolve();
        const r = await pp;
        assert.equal(r.status, 200);
        assert.equal(((await r.json()) as CapBody).memo, "skipped");
        assert.equal(await bp, fail ? "failed" : "written");
        assert.ok(capWriteCount(calls) >= 1 && dispatchCount(calls) >= 1);
      }, { fail: noLive === "fetch500" });
    }
  }
});

test("2.104.6 POST: POST A 시작 → B 등록 → A 끝 → B 지연: B가 끝나기 전 cap 저장·엔진 깨우기 0회", async () => {
  for (const fail of [false, true]) {
    const hold1 = deferred(), hold2 = deferred();
    const old = weekMemo({ pct: 40, resetsAt: inMs(3 * DAY), checkedAt: inMs(-3600_000) }); // 허브에 메모 라벨이 있어 PATCH만 쓰임
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, calls, opts }) => {
      const A = await primeLive();
      opts.holdMemoWrites = hold1.promise;
      const pp = post({ action: "claude-cap", value: 70 }); // A의 쓰기가 지연 중
      await until(() => memoWriteCount(calls) === 1);
      const B: WeekReading = { pct: 64, resetsAt: A.resetsAt, checkedAt: later(A, 5_000) };
      const bp = syncWeekMemo(B, gatedHub()); // 대기 중으로 등록
      opts.holdMemoWrites = hold2.promise;
      hold1.resolve(); // A 끝 → B 시작(지연)
      await until(() => memoWriteCount(calls) >= 2);
      if (fail) opts.failMemoWrites = 1; // A의 쓰기가 끝난 뒤, B의 지연된 PATCH가 풀릴 때 500
      await settle();
      assert.equal(capWriteCount(calls), 0, "B가 끝나기 전 cap 쓰기 0회");
      assert.equal(dispatchCount(calls), 0, "B가 끝나기 전 dispatches 0회");
      hold2.resolve();
      const r = await pp;
      assert.equal(r.status, 200);
      assert.equal(await bp, fail ? "failed" : "written");
      assert.ok(capWriteCount(calls) >= 1 && dispatchCount(calls) >= 1);
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  }
});

test("2.104.6 POST: 기다림이 끝난 뒤 한 박자 사이에 등록된 새 쓰기도 기다림(A 시작 → B 등록 → A 끝 → B 지연)", async () => {
  for (const fail of [false, true]) {
    const hold1 = deferred(), hold2 = deferred();
    const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(-60_000) });
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, calls, opts }) => {
      opts.holdMemoWrites = hold1.promise;
      const X: WeekReading = { pct: 64, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) };
      const xp = syncWeekMemo(X, gatedHub());
      await until(() => memoWriteCount(calls) === 1);
      // 쉬는 때 알림을 POST보다 먼저 받아, POST의 await가 돌아오기 전에 새 쓰기 Y를 등록한다.
      let yp: Promise<unknown> = Promise.resolve();
      void awaitWeekMemoIdle().then(() => {
        opts.holdMemoWrites = hold2.promise;
        if (fail) opts.failMemoWrites = 1;
        yp = syncWeekMemo({ ...X, pct: 65, checkedAt: inMs(1_000) }, gatedHub());
      });
      const pp = post({ action: "claude-cap", value: 70 });
      await until(() => hubMemoGets(calls).length >= 2);
      await settle();
      assert.equal(capWriteCount(calls), 0);
      hold1.resolve();
      await xp;
      await until(() => memoWriteCount(calls) >= 3);
      await settle();
      assert.equal(capWriteCount(calls), 0, "Y가 끝나기 전 cap 쓰기 0회");
      assert.equal(dispatchCount(calls), 0, "Y가 끝나기 전 dispatches 0회");
      hold2.resolve();
      const r = await pp;
      assert.equal(r.status, 200);
      await yp;
      assert.ok(capWriteCount(calls) >= 1 && dispatchCount(calls) >= 1);
    });
  }
});

test("2.104.6 POST: 쓰기 직전 재조회로 더 새 메모 발견 → memo skipped·메모 쓰기 0회·기존 문자열 그대로", async () => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "skipped");
    assert.equal(memoWriteCount(calls), 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(hubMemoGets(calls).length, 2, "첫 읽기(실패) + 쓰기 직전 재조회");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchIdx(calls) >= 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failHubMemoReads: 1 });
});

test("2.104.6 POST: 쓰기 직전 재조회 실패 → memo failed·메모 쓰기 0회·cap·dispatch 진행", async () => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "failed");
    assert.equal(memoWriteCount(calls), 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchIdx(calls) >= 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failHubMemoReads: 2 });
});
