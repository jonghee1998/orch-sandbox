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
import { awaitWeekMemoIdle, onWeekMemoWaitForTest, resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoWrite } from "./weekMemoSync";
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
/**
 * 메모 라벨 고장 흉내(테스트가 중간에 바꿀 수 있게 참조로 넘긴다).
 *   failMemoWrites: 허브 메모 PATCH·POST 를 처음 N번 500 · failMemoReads: 모든 저장소 메모 GET 500
 *   onHubMemo: 허브 메모 요청마다 먼저 불림 — 응답을 주면 그 응답, 없으면 원래대로
 */
type MemoOpt = { failMemoWrites?: number; failMemoReads?: boolean; onHubMemo?: (method: string, init?: RequestInit) => Promise<Response | void> | Response | void };

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, opts: MemoOpt = {}) {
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
    const isMemo = lm ? decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL : rest === "/labels" && method === "POST" && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL;
    if (isMemo) {
      if (repo === HUB_REPO) {
        const custom = await opts.onHubMemo?.(method, init);
        if (custom) return custom;
        if (method !== "GET" && opts.failMemoWrites) { opts.failMemoWrites--; return json(500, {}); }
      }
      if (method === "GET" && opts.failMemoReads) return json(500, {});
    }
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

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: MemoOpt }) => Promise<void>, liveOpt: LiveOpt = {}, opts: MemoOpt = {}) {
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

// 2.104.6 재발 방지: 상황판이 본 실시간 사용량이 허브 메모에 확실히 남고, 엔진이 쓴 더 새 값은 덮지 않는다.
const HUB_LABELS = `/repos/${HUB_REPO}/labels`;
const HUB_MEMO = `${HUB_LABELS}/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const memoPatches = (calls: Call[]) => calls.filter((c) => c.method === "PATCH" && c.path === HUB_MEMO).length;
const memoPosts = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path === HUB_LABELS && !!c.body?.includes(WEEKLY_MEMO_LABEL)).length;
const memoWrites = (calls: Call[]) => memoPatches(calls) + memoPosts(calls);
/** 실시간 값을 캐시에 채우고(agoMs 전에 확인한 것으로) 그 주간 기록을 돌려준다. */
async function seedLive(agoMs = 0): Promise<WeekReading> {
  const live = await claudeLive(process.env, agoMs > 0, Date.now() - agoMs);
  assert.ok(live?.ok && live.sevenDay?.resetsAt);
  return { pct: live.sevenDay.pct!, resetsAt: live.sevenDay.resetsAt, checkedAt: live.checkedAt };
}

test("첫 허브 메모 쓰기가 500이면 다음 GET이 다시 쓰고 그 뒤에는 쓰지 않는다", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const r = await seedLive();
    assert.equal((await get()).weeklyLock.locked, true);
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기는 실패");
    await get();
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], weekMemo(r));
    const n = memoWrites(calls);
    await get();
    await get("?fresh=1");
    assert.equal(memoWrites(calls), n, "성공 뒤에는 PATCH·POST 0회");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("동시 GET 두 번은 허브 메모 PATCH 1회와 생성 POST 1회만 보낸다", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const r = await seedLive();
    await Promise.all([get(), get()]);
    assert.equal(memoPatches(calls), 1);
    assert.equal(memoPosts(calls), 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(r));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("이 프로세스가 A를 쓴 뒤 엔진이 바꾼 더 새 메모 C는 다음 GET 뒤에도 그대로다", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const a = await seedLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    const c = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = c;
    const n = memoWrites(calls);
    await get();
    assert.equal((await get("?fresh=1")).weeklyLock.reading?.pct, 80);
    assert.equal(memoWrites(calls), n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, { live: { pct: 60, resetsAt: reset } });
});

test("A 쓰기 뒤 엔진이 더 새 C를 쓰면 그보다 오래된 B는 값이 같아도 쓰지 않는다", async () => {
  const live = { pct: 61, resetsAt: inMs(2 * DAY) };
  for (const q of ["", "?fresh=1"]) { // 저장소 캐시가 낡은 경우와 새로 읽은 경우
    live.pct = 61;
    await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
      const a = await seedLive(20_000);
      await get();
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
      const c = weekMemo({ pct: 60, resetsAt: live.resetsAt, checkedAt: inMs(-2_000) });
      labels[HUB_REPO][WEEKLY_MEMO_LABEL] = c;
      live.pct = 60;
      const b = await seedLive(10_000);
      assert.ok(b.pct === 60 && b.checkedAt > a.checkedAt);
      const n = memoWrites(calls);
      await get(q);
      await get(q);
      assert.equal(memoWrites(calls), n, "PATCH·POST 0회");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
    }, { live });
  }
});

test("GET 판단: 확인 시각과 값에 따라 쓰거나 건너뛴다", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  // [메모 값, 메모 확인 시각 - 실시간 확인 시각(ms), 판단]
  const rows: [number, number, "write" | "same" | "newer"][] = [
    [61, -1, "write"],
    [60, -1, "same"],
    [60, 0, "same"],
    [61, 0, "newer"],
    [60, 1, "newer"],
    [61, 1, "newer"],
  ];
  for (const [pct, diff, want] of rows) {
    const label = `메모 ${pct}% ${diff}ms`;
    const labels: Record<string, Record<string, string>> = {};
    const memoFor = (r: WeekReading) => weekMemo({ pct, resetsAt: live.resetsAt, checkedAt: new Date(Date.parse(r.checkedAt) + diff).toISOString() });
    await withRoute(labels, ENV_LIVE, async ({ get, calls }) => {
      const r = await seedLive(5_000);
      labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: memoFor(r) };
      await get();
      assert.equal(memoWrites(calls), want === "write" ? 1 : 0, label);
      assert.equal(calls.filter((c) => c.method === "GET" && c.path === HUB_MEMO).length, want === "write" ? 2 : 1, `${label}: 쓸 때만 쓰기 직전 다시 읽음`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], want === "write" ? weekMemo(r) : memoFor(r), label);
    }, { live });
    if (want === "write") continue;
    // same 과 newer 의 차이: 이 프로세스가 다른 값을 쓴 뒤라면 same 은 다시 맞추고 newer 는 그래도 쓰지 않는다
    await withRoute(labels, ENV_LIVE, async ({ get, calls }) => {
      const r = await seedLive(5_000);
      labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: memoFor(r) };
      const other = { pct: 5, resetsAt: live.resetsAt, checkedAt: new Date(Date.parse(r.checkedAt) - 1000).toISOString() };
      assert.equal(await syncWeekMemo(other, async () => true), "written");
      labels[HUB_REPO][WEEKLY_MEMO_LABEL] = memoFor(r);
      const before = calls.filter((c) => c.method === "GET" && c.path === HUB_MEMO).length;
      await get();
      const reads = calls.filter((c) => c.method === "GET" && c.path === HUB_MEMO).length - before;
      assert.equal(reads, want === "same" ? 2 : 1, `${label}: 앞 쓰기 뒤 쓰기 규칙을 따르는지`);
    }, { live });
  }
});

test("GET이 메모 쓰기를 건너뛰어도 최신 확인 시각을 등록해 그 뒤의 낡은 쓰기를 막는다", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  // newer: 허브 메모가 더 새로움 · same: 허브 메모가 더 오래됐지만 값이 같음
  for (const [skip, pct, checkedMs] of [["newer", 80, 60_000], ["same", 60, -3600_000]] as const) {
    const memo = weekMemo({ pct, resetsAt: live.resetsAt, checkedAt: inMs(checkedMs) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ get, calls, labels }) => {
      const r = await seedLive(5_000);
      await get();
      let writes = 0;
      const older = { pct: 61, resetsAt: live.resetsAt, checkedAt: new Date(Date.parse(r.checkedAt) - 1).toISOString() };
      assert.equal(await syncWeekMemo(older, async () => { writes++; return true; }), "stale", skip);
      assert.equal(writes, 0, skip);
      assert.equal(memoWrites(calls), 0, skip);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], memo, skip);
    }, { live });
  }
});

/** 허브에 더 새 C 가 있는데 첫 허브 읽기가 실패하면: 쓰기 직전 다시 읽어 C 를 남긴다. */
async function expectNewerKept(firstRead: () => Response) {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  const c = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
  let reads = 0;
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: c } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await seedLive();
    await get();
    assert.equal(reads, 2, "첫 읽기 실패 → 쓰기 직전 다시 읽음");
    assert.equal(memoWrites(calls), 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, { live }, { onHubMemo: (m) => { if (m === "GET" && ++reads === 1) return firstRead(); } });
}

test("첫 허브 읽기가 500이어도 더 새 허브 메모를 덮지 않는다", async () => {
  await expectNewerKept(() => new Response("{}", { status: 500 }));
});

test("첫 허브 읽기가 시간 초과여도 더 새 허브 메모를 덮지 않는다", async () => {
  await expectNewerKept(() => { throw new DOMException("timed out", "TimeoutError"); });
});

test("저장소 캐시가 낡아도 더 새 허브 메모를 덮지 않는다", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -3600_000, 10) } }, ENV, async ({ get, calls, labels }) => {
    await get(); // 실시간 값 없이 낡은 메모만 60초 캐시에 담음
    const c = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = c;
    process.env.ORCH_CLAUDE_TOKEN = ENV_LIVE.ORCH_CLAUDE_TOKEN; // withRoute 가 끝에서 되돌림
    const reads = () => calls.filter((x) => x.method === "GET" && x.path === HUB_MEMO).length;
    const n = reads();
    await get();
    assert.equal(reads() - n, 1, "캐시로 판단하고 쓰기 직전에만 다시 읽음");
    assert.equal(memoWrites(calls), 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, { live });
});

test("쓰기를 기다리는 동안 엔진이 더 새 값을 쓰면 덮지 않는다", async () => {
  const live = { pct: 61, resetsAt: inMs(2 * DAY) };
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -3600_000, 10) } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    let free!: () => void, reached!: () => void;
    const held = new Promise<void>((r) => { free = r; });
    const sending = new Promise<void>((r) => { reached = r; });
    const c = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
    let reads = 0;
    opts.onHubMemo = async (m) => {
      if (m === "PATCH" && memoPatches(calls) === 1) { reached(); await held; }
      // GET1 첫 읽기 · A 재조회 · (GET2 는 캐시) · B 재조회: 그 직전에 엔진이 기록
      if (m === "GET" && ++reads === 3) labels[HUB_REPO][WEEKLY_MEMO_LABEL] = c;
    };
    await seedLive(20_000);
    const g1 = get();
    await sending;
    live.pct = 63;
    await seedLive(10_000);
    const g2 = get();
    await new Promise((r) => setTimeout(r, 20)); // g2 가 대기 칸에 들어갈 때까지
    free();
    await Promise.all([g1, g2]);
    assert.equal(reads, 3);
    assert.equal(memoWrites(calls), 1, "A 의 PATCH 하나뿐");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, { live });
});

test("메모를 전혀 못 읽으면 쓰지 않고 화면 값과 GET 200은 그대로", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, opts, labels }) => {
    const r = await seedLive();
    const v = (await get()).weeklyLock;
    assert.deepEqual(v.reading, r);
    assert.equal(v.locked, true);
    assert.equal(memoWrites(calls), 0, "확인 불능이면 쓰지 않음");
    opts.failMemoReads = false;
    await get();
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], weekMemo(r), "다시 읽히면 씀");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoReads: true });
});

test("메모 쓰기가 응답하지 않아도 제한 시간 뒤 다음 쓰기와 POST claude-cap이 진행된다", async () => {
  const reset = inMs(2 * DAY);
  const old = weekMemo({ pct: 10, resetsAt: reset, checkedAt: inMs(-3600_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV, async ({ post, labels, opts }) => {
    let patches = 0, aborted = 0;
    opts.onHubMemo = (m, init) => {
      if (m !== "PATCH" || ++patches > 1) return;
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => { aborted++; reject(init.signal!.reason); }));
    };
    const write: WeekMemoWrite = (x, gate) => writeWeekMemo(x, process.env, undefined, { gate, timeoutMs: 100 });
    const a = syncWeekMemo({ pct: 61, resetsAt: reset, checkedAt: inMs(-2_000) }, write);
    while (!patches) await new Promise((r) => setImmediate(r));
    const next = { pct: 63, resetsAt: reset, checkedAt: inMs(-1_000) };
    // A 가 응답 없이 막혀 있는 동안 다음 쓰기 B 와, 메모 쓰기가 끝나기를 기다렸다가 저장하는 POST 가 들어온다
    const b = syncWeekMemo(next, write);
    let postDone = false;
    const p = (async () => {
      await awaitWeekMemoIdle();
      const at = { aborted, memo: labels[HUB_REPO][WEEKLY_MEMO_LABEL] }; // POST 가 진행되기 시작한 때
      const r = await post({ action: "claude-cap", value: 70 });
      postDone = true;
      return { at, r };
    })();
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    assert.equal(aborted, 0, "아직 제한 시간 전");
    assert.equal(postDone, false, "A 가 중단되기 전에는 POST 가 끝나지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], undefined);
    assert.equal(await a, "failed");
    assert.equal(aborted, 1, "제한 시간이 지나 중단됨");
    assert.equal(await b, "written");
    const { at, r } = await p;
    assert.deepEqual(at, { aborted: 1, memo: weekMemo(next) }, "A 중단·B 쓰기가 끝난 뒤에 진행");
    assert.equal(r.status, 200);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(next));
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${reset}`);
  });
});

// 2.104.6 재발 방지: 잠금 % 저장은 메모부터 맞추고(진행 중인 최신 쓰기도 기다림) 그 뒤에 저장·엔진 깨우기.
const HUB_CAP = `${HUB_LABELS}/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
const isCapWrite = (c: Call) => (c.method === "PATCH" && c.path === HUB_CAP) || (c.method === "POST" && c.path === HUB_LABELS && !!c.body?.includes(WEEKLY_CAP_LABEL));
const isMemoWrite = (c: Call) => (c.method === "PATCH" && c.path === HUB_MEMO) || (c.method === "POST" && c.path === HUB_LABELS && !!c.body?.includes(WEEKLY_MEMO_LABEL));
const isDispatch = (c: Call) => c.method === "POST" && c.path === `/repos/${REPO}/actions/workflows/orchestrator.yml/dispatches`;
const capWrites = (calls: Call[]) => calls.filter(isCapWrite).length;
const dispatches = (calls: Call[]) => calls.filter(isDispatch).length;
type CapBody = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };
async function capBody(r: Response): Promise<CapBody> {
  assert.equal(r.status, 200);
  return (await r.json()) as CapBody;
}
/** cap 저장과 엔진 깨우기가 실제로 일어났는지. */
function assertSaved(j: CapBody, calls: Call[], labels: Record<string, Record<string, string>>) {
  assert.equal(j.ok, true);
  assert.equal(j.cap, 70);
  assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  assert.deepEqual(j.woke, [REPO]);
  assert.ok(dispatches(calls) >= 1);
}
const spin = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
async function until(cond: () => boolean) {
  for (let i = 0; i < 1000 && !cond(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(cond(), "기다리던 상태가 오지 않음");
}
/** 허브 메모 PATCH 를 붙잡아 둔다. held[i](true) 는 500, held[i]() 는 원래대로 응답. */
function holdMemoPatches(opts: MemoOpt) {
  const held: ((fail?: boolean) => void)[] = [];
  opts.onHubMemo = (m) => {
    if (m !== "PATCH") return;
    return new Promise<Response | void>((res) => held.push((fail) => res(fail ? new Response("{}", { status: 500 }) : undefined)));
  };
  return held;
}
const realWrite: WeekMemoWrite = (x, gate) => writeWeekMemo(x, process.env, undefined, { gate });
/** 부른 쪽(POST 등)이 진행 중인 쓰기를 기다리기 시작하면 resolve. */
const waitReached = () => new Promise<void>((r) => onWeekMemoWaitForTest(r));
/** POST 가 동기화 지점에 닿은(또는 기다리지 않고 끝나 버린) 뒤, 이벤트 루프를 더 돌려도 저장·깨우기가 없는지. */
async function assertStillWaiting(reached: Promise<void>, post: Promise<Response>, calls: Call[]) {
  await Promise.race([reached, post]);
  await spin();
  assert.equal(capWrites(calls), 0, "cap 저장 0회");
  assert.equal(dispatches(calls), 0, "dispatches 0회");
}

test("POST claude-cap: 실시간만 유효하면 cap 저장과 dispatch 전에 메모를 쓰고 memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const r = await seedLive();
    const j = await capBody(await post({ action: "claude-cap", value: 70 }));
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(r));
    const lastMemo = calls.map(isMemoWrite).lastIndexOf(true);
    assert.ok(lastMemo >= 0);
    assert.ok(lastMemo < calls.findIndex(isCapWrite), "메모 → cap 저장");
    assert.ok(lastMemo < calls.findIndex(isDispatch), "메모 → 엔진 깨우기");
    assertSaved(j, calls, labels);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("POST claude-cap: 메모가 더 새롭거나 실시간 시각이 지났으면 memo skipped이고 메모 쓰기 0회", async () => {
  const reset = inMs(3 * DAY);
  const newer = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(60_000) });
  const valid = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  for (const [label, memo, live] of [
    ["메모가 더 새로움", newer, { pct: 10, resetsAt: inMs(2 * DAY) }],
    ["실시간 resets_at 이 지남", valid, { pct: 10, resetsAt: inMs(-3600_000) }],
  ] as const) {
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
      const j = await capBody(await post({ action: "claude-cap", value: 70 }));
      assert.equal(j.memo, "skipped", label);
      assert.equal(memoWrites(calls), 0, label);
      assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo, label);
      assertSaved(j, calls, labels);
    }, { live });
  }
  // 같은 값·같은 확인 시각의 메모 → 쓰지 않음
  const labels: Record<string, Record<string, string>> = {};
  await withRoute(labels, ENV_LIVE, async ({ post, calls }) => {
    const memo = weekMemo(await seedLive());
    labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: memo };
    const j = await capBody(await post({ action: "claude-cap", value: 70 }));
    assert.equal(j.memo, "skipped");
    assert.equal(memoWrites(calls), 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 63, resetsAt: reset } });
});

test("POST claude-cap: 메모 쓰기가 실패해도 200·memo failed이고 cap 저장과 dispatch는 한다", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const j = await capBody(await post({ action: "claude-cap", value: 70 }));
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
    assert.ok(memoWrites(calls) >= 1, "쓰기는 시도함");
    assertSaved(j, calls, labels);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 99 });
});

test("POST claude-cap: 메모 PATCH 404 뒤 생성 POST가 500이면 memo failed이고 cap 저장과 dispatch는 한다", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    opts.onHubMemo = (m) => (m === "POST" ? new Response("{}", { status: 500 }) : undefined);
    const j = await capBody(await post({ action: "claude-cap", value: 70 }));
    assert.equal(j.memo, "failed");
    assert.equal(memoPatches(calls), 1, "라벨이 없어 PATCH 는 404");
    assert.equal(memoPosts(calls), 1, "생성 POST 까지 감");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
    assertSaved(j, calls, labels);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("POST claude-cap: GET이 먼저 쓴 값은 메모 읽기가 실패해도 다시 쓰지 않고 memo already", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
    const r = await seedLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(r));
    const n = memoWrites(calls);
    opts.failMemoReads = true;
    const j = await capBody(await post({ action: "claude-cap", value: 70 }));
    assert.equal(j.memo, "already");
    assert.equal(memoWrites(calls), n, "POST 동안 메모 PATCH·POST 0회");
    assertSaved(j, calls, labels);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("POST claude-cap: 더 새 값의 메모 쓰기가 끝나기 전에는 낡은 값으로 cap 저장·dispatch를 하지 않는다", async () => {
  for (const fail of [false, true]) {
    const live = { pct: 63, resetsAt: inMs(2 * DAY) };
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      const a = await seedLive(20_000);
      const held = holdMemoPatches(opts);
      const newB = { pct: 70, resetsAt: a.resetsAt, checkedAt: inMs(-1_000) };
      const b = syncWeekMemo(newB, realWrite);
      await until(() => held.length === 1);
      const reached = waitReached();
      const p = post({ action: "claude-cap", value: 70 });
      await assertStillWaiting(reached, p, calls);
      held[0](fail);
      assert.equal(await b, fail ? "failed" : "written");
      const j = await capBody(await p);
      assert.equal(j.memo, "skipped", "낡은 값 A 는 쓰지 않음");
      assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], fail ? undefined : weekMemo(newB));
      assertSaved(j, calls, labels);
    }, { live });
  }
});

test("POST claude-cap: 실시간 값이 없어도 진행 중인 메모 쓰기가 끝날 때까지 기다린다", async () => {
  const cases: [string, Record<string, string | undefined>, LiveOpt][] = [["토큰 없음", ENV, {}], ["조회 실패", ENV_LIVE, { fail: true }]];
  for (const [label, env, liveOpt] of cases) for (const fail of [false, true]) {
    const old = memoOf(3 * DAY, -60_000, 10);
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, env, async ({ post, calls, labels, opts }) => {
      const held = holdMemoPatches(opts);
      const newB = { pct: 70, resetsAt: inMs(3 * DAY), checkedAt: inMs(-1_000) };
      const b = syncWeekMemo(newB, realWrite);
      await until(() => held.length === 1);
      const reached = waitReached();
      const p = post({ action: "claude-cap", value: 70 });
      await assertStillWaiting(reached, p, calls);
      held[0](fail);
      assert.equal(await b, fail ? "failed" : "written", label);
      const j = await capBody(await p);
      assert.equal(j.memo, "skipped", label);
      assert.equal(memoWrites(calls), 1, "B 의 PATCH 하나뿐");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], fail ? old : weekMemo(newB), label);
      assertSaved(j, calls, labels);
    }, liveOpt);
  }
});

test("POST claude-cap A 중에 GET B가 등록되면 A가 끝나도 B가 끝날 때까지 기다린다", async () => {
  for (const fail of [false, true]) {
    const live = { pct: 61, resetsAt: inMs(2 * DAY) };
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -3600_000, 10) } }, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
      await seedLive(20_000);
      const held = holdMemoPatches(opts);
      const p = post({ action: "claude-cap", value: 70 });
      await until(() => held.length === 1); // A 의 PATCH
      live.pct = 63;
      const newB = await seedLive(10_000);
      const g = get();
      await new Promise((r) => setTimeout(r, 100)); // GET B 가 대기 칸에 들어갈 때까지
      const reached = waitReached();
      held[0]();
      await until(() => held.length === 2); // A 끝, B 의 PATCH 지연
      await assertStillWaiting(reached, p, calls);
      held[1](fail);
      await g;
      const j = await capBody(await p);
      assert.equal(j.memo, "written", "POST 자신의 값 A 는 썼음");
      if (!fail) assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(newB));
      assertSaved(j, calls, labels);
    }, { live });
  }
});

test("POST claude-cap A가 GET B를 기다리는 중에 새 쓰기 C가 등록되면 C가 끝나기 전에는 cap 저장·dispatch를 하지 않는다", async () => {
  for (const fail of [false, true]) {
    const live = { pct: 61, resetsAt: inMs(2 * DAY) };
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -3600_000, 10) } }, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
      await seedLive(20_000);
      const held = holdMemoPatches(opts);
      const p = post({ action: "claude-cap", value: 70 });
      await until(() => held.length === 1); // A 의 PATCH
      live.pct = 63;
      await seedLive(10_000);
      const g = get();
      await new Promise((r) => setTimeout(r, 100)); // GET B 가 대기 칸에 들어갈 때까지
      const reached = waitReached();
      held[0]();
      await until(() => held.length === 2); // A 끝, B 의 PATCH 지연
      await assertStillWaiting(reached, p, calls); // POST A 는 B 를 기다리는 중
      const newC = { pct: 75, resetsAt: live.resetsAt, checkedAt: inMs(-1_000) };
      const c = syncWeekMemo(newC, realWrite);
      held[1](fail);
      await until(() => held.length === 3); // B 끝, C 의 PATCH 지연
      await assertStillWaiting(Promise.resolve(), p, calls);
      held[2]();
      assert.equal(await c, "written");
      await g;
      const j = await capBody(await p);
      assert.equal(j.memo, "written", "POST 자신의 값 A 는 썼음");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(newC));
      assertSaved(j, calls, labels);
    }, { live });
  }
});

test("POST claude-cap: 기다리는 동안 새로 등록된 쓰기까지 기다린다", async () => {
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY, -60_000, 10) } }, ENV, async ({ post, calls, labels, opts }) => {
    const held = holdMemoPatches(opts);
    const resetsAt = inMs(3 * DAY);
    const b = syncWeekMemo({ pct: 70, resetsAt, checkedAt: inMs(-2_000) }, realWrite);
    await until(() => held.length === 1);
    const reached = waitReached();
    const p = post({ action: "claude-cap", value: 70 });
    await assertStillWaiting(reached, p, calls);
    const newC = { pct: 75, resetsAt, checkedAt: inMs(-1_000) };
    const c = syncWeekMemo(newC, realWrite); // POST 가 이미 B 를 기다리는 중
    held[0]();
    assert.equal(await b, "written");
    await until(() => held.length === 2); // C 의 PATCH 지연
    await assertStillWaiting(Promise.resolve(), p, calls);
    held[1]();
    assert.equal(await c, "written");
    const j = await capBody(await p);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(newC));
    assertSaved(j, calls, labels);
  });
});

test("POST claude-cap: 대기가 풀린 직후 await 0~4번 사이에 등록된 쓰기도 놓치지 않는다", async () => {
  let beforeSave = 0;
  for (let ticks = 0; ticks <= 4; ticks++) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY, -60_000, 10) } }, ENV, async ({ post, calls, labels, opts }) => {
      const held = holdMemoPatches(opts);
      const resetsAt = inMs(3 * DAY);
      const b = syncWeekMemo({ pct: 70, resetsAt, checkedAt: inMs(-2_000) }, realWrite);
      await until(() => held.length === 1);
      const reached = waitReached();
      const p = post({ action: "claude-cap", value: 70 });
      await assertStillWaiting(reached, p, calls);
      held[0]();
      await b;
      for (let i = 0; i < ticks; i++) await null;
      const savedAlready = capWrites(calls) > 0;
      const c = syncWeekMemo({ pct: 75, resetsAt, checkedAt: inMs(-1_000) }, realWrite);
      await until(() => held.length === 2);
      await spin();
      if (!savedAlready) {
        beforeSave++;
        assert.equal(capWrites(calls), 0, `await ${ticks}번: C 가 끝나기 전 cap 저장 0회`);
        assert.equal(dispatches(calls), 0, `await ${ticks}번`);
      }
      held[1]();
      await c;
      assertSaved(await capBody(await p), calls, labels);
    });
  }
  assert.ok(beforeSave >= 1, "저장 전에 등록된 경우를 실제로 지나감");
});

test("POST claude-cap: 400·503 거절은 진행 중인 메모 쓰기를 기다리지 않고 GitHub 쓰기 0회", async () => {
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(-3600_000, -2 * 3600_000, 10) } }, ENV, async ({ post, calls, opts }) => {
    const held = holdMemoPatches(opts);
    const b = syncWeekMemo({ pct: 70, resetsAt: inMs(3 * DAY), checkedAt: inMs(-1_000) }, realWrite);
    await until(() => held.length === 1);
    const writes = githubWrites(calls).length;
    let waited = 0;
    onWeekMemoWaitForTest(() => { waited++; });
    assert.equal((await post({ action: "claude-cap", value: 55 })).status, 400);
    assert.equal((await post({ action: "claude-cap", value: 70 }, {})).status, 401);
    assert.equal((await post({ action: "claude-cap", value: 70 })).status, 503); // week_unknown: 읽히는 메모는 지난 값뿐
    assert.equal(waited, 0);
    assert.equal(githubWrites(calls).length, writes);
    held[0]();
    await b;
  });
});

test("POST claude-cap: 쓰기 직전에 더 새 메모를 보면 memo skipped, 못 읽으면 memo failed", async () => {
  for (const [want, second] of [["skipped", "newer"], ["failed", "error"]] as const) {
    const live = { pct: 61, resetsAt: inMs(2 * DAY) };
    const old = memoOf(2 * DAY, -3600_000, 10);
    const c = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      let reads = 0;
      opts.onHubMemo = (m) => {
        if (m !== "GET" || ++reads !== 2) return;
        if (second === "error") return new Response("{}", { status: 500 });
        labels[HUB_REPO][WEEKLY_MEMO_LABEL] = c; // 최초 조회 뒤 엔진이 기록
      };
      const j = await capBody(await post({ action: "claude-cap", value: 70 }));
      assert.equal(reads, 2, "쓰기 직전 다시 읽음");
      assert.equal(j.memo, want);
      assert.equal(memoWrites(calls), 0);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], second === "newer" ? c : old);
      assertSaved(j, calls, labels);
    }, { live });
  }
});

test("POST claude-cap: 같은 값 쓰기 3회가 모두 실패한 뒤에는 더 쓰지 않고 memo failed", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, get, calls, labels }) => {
    await seedLive();
    await get();
    await get();
    await get();
    const n = memoWrites(calls);
    const j = await capBody(await post({ action: "claude-cap", value: 70 }));
    assert.equal(j.memo, "failed");
    assert.equal(memoWrites(calls), n);
    assertSaved(j, calls, labels);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 99 });
});

test("POST claude-cap 두 번이 겹치면 메모는 한 번만 쓰고 둘 다 memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await seedLive();
    const all = await Promise.all([post({ action: "claude-cap", value: 70 }), post({ action: "claude-cap", value: 70 })]);
    for (const r of all) assert.equal((await capBody(r)).memo, "written");
    assert.equal(memoPatches(calls), 1);
    assert.equal(memoPosts(calls), 1);
    assert.ok(labels[HUB_REPO][WEEKLY_MEMO_LABEL]);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("POST claude-cap: 첫 POST가 재조회 중이거나 전송 중일 때 온 같은 값 POST는 합류해 메모를 한 번만 쓴다", async () => {
  for (const phase of ["재조회", "전송"] as const) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -3600_000, 10) } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      const r = await seedLive();
      let reads = 0, stopped = false, release!: () => void;
      const held = new Promise<void>((res) => { release = res; });
      // 허브 메모 GET: 1 = 첫 POST 의 조회, 2 = 첫 POST 의 쓰기 직전 재조회, 3 = 두 번째 POST 의 조회
      opts.onHubMemo = async (m) => {
        if (m === "GET") reads++;
        if (phase === "재조회" ? m === "GET" && reads === 2 : m === "PATCH") { stopped = true; await held; }
      };
      const first = post({ action: "claude-cap", value: 70 });
      await until(() => stopped);
      const second = post({ action: "claude-cap", value: 70 });
      await until(() => reads === 3);
      await spin(); // 두 번째 POST 가 쓰기 등록까지 가도록
      assert.equal(capWrites(calls), 0, `${phase}: 풀기 전에는 저장 없음`);
      release();
      for (const p of [first, second]) assert.equal((await capBody(await p)).memo, "written", phase);
      assert.equal(memoWrites(calls), 1, `${phase}: 실제 메모 쓰기 한 번`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(r), phase);
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  }
});
