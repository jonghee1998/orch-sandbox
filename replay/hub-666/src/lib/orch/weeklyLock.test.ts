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
/** 2.104.6 허브 메모 라벨 실패 흉내(참조로 넘겨 테스트 중간에 바꿀 수 있음): failMemoWrites=N → 허브 메모 PATCH·POST 처음 N번 500, failMemoReads → 메모 라벨 GET 500. */
type GhOpt = { failMemoWrites?: number; failMemoReads?: boolean; timeoutHubMemoReads?: number; holdMemoWrites?: Promise<void> };

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, ghOpt: GhOpt = {}) {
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
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && ghOpt.failMemoReads) return json(500, {});
      // timeoutHubMemoReads=N: 허브 메모 라벨 GET 처음 N번은 시간 초과(fetch 가 TimeoutError 로 reject)
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && repo === HUB_REPO && (ghOpt.timeoutHubMemoReads ?? 0) > 0) { ghOpt.timeoutHubMemoReads!--; throw new DOMException("The operation timed out.", "TimeoutError"); }
      // holdMemoWrites: 허브 메모 라벨 PATCH 는 이 Promise 가 풀릴 때까지 응답을 미룸(호출 시점의 값을 잡음)
      if (name === WEEKLY_MEMO_LABEL && method === "PATCH" && repo === HUB_REPO && ghOpt.holdMemoWrites) await ghOpt.holdMemoWrites;
      if (name === WEEKLY_MEMO_LABEL && method === "PATCH" && repo === HUB_REPO && (ghOpt.failMemoWrites ?? 0) > 0) { ghOpt.failMemoWrites!--; return json(500, {}); }
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST") {
      const b = JSON.parse(String(init!.body));
      if (b.name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && ghOpt.holdMemoWrites) await ghOpt.holdMemoWrites;
      if (b.name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && (ghOpt.failMemoWrites ?? 0) > 0) { ghOpt.failMemoWrites!--; return json(500, {}); } (labels[repo] ??= {})[b.name] = b.description; return json(201, {});
    }
    if (rest === "/actions/workflows/orchestrator.yml/dispatches" && method === "POST") return new Response(null, { status: 204 });
    if (method !== "GET") return json(404, {});
    if (rest === "") return json(200, { homepage: null });
    if (rest === "/issues" || rest.endsWith("/runs") || rest === "/actions/variables") return json(200, rest === "/issues" ? [] : { total_count: 0, workflow_runs: [], variables: [] });
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  return { f, calls, labels };
}

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: GhOpt }) => Promise<void>, liveOpt: LiveOpt = {}, opts: GhOpt = {}) {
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

// 2.104.6 재발 방지: GET 이 본 실시간 값을 허브 메모에 확실히 남긴다(실패하면 다시 씀, 동시 GET 은 한 번, 더 새 허브 메모는 보존).
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
/** 허브 메모 라벨 쓰기 호출(PATCH /labels/orch:claude-week · POST /labels). */
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`));
const liveChecked = (v: unknown) => (v as { ok: boolean; checkedAt: string }).checkedAt;

test("2.104.6 첫 허브 메모 쓰기 500 → 다음 GET 에서 다시 써서 메모 = 실시간 값, 그 뒤 쓰기 호출 안 늘어남", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const checkedAt = liveChecked(await claudeLive(process.env)); // 60초 캐시를 채워 이어지는 GET 이 같은 값을 씀
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 기본 50%");
    assert.equal(first.weeklyLock.reading?.pct, 63, "쓰기 실패와 상관없이 화면 값은 실시간 값");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기 500 → 허브 메모 없음");
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ ...live, checkedAt }), "둘째 GET 이 다시 씀");
    const before = hubMemoWrites(calls).length;
    await get();
    assert.equal(hubMemoWrites(calls).length, before, "성공 뒤에는 더 쓰지 않음");
  }, { live }, { failMemoWrites: 1 });
});

test("2.104.6 캐시를 채운 뒤 동시 GET 두 번 → 허브 메모 PATCH 1회·POST 1회", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const checkedAt = liveChecked(await claudeLive(process.env));
    await Promise.all([get(), get()]);
    assert.equal(calls.filter((c) => c.method === "PATCH" && c.path === MEMO_PATH).length, 1);
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ ...live, checkedAt }));
  }, { live });
});

test("2.104.6 이 프로세스가 A 를 쓴 뒤 엔진이 더 새 C 로 바꾼 허브 메모는 GET 뒤에도 C 그대로", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const checkedAt = liveChecked(await claudeLive(process.env));
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ ...live, checkedAt }), "A 를 씀");
    const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: new Date(Date.parse(checkedAt) + 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 기록
    const before = hubMemoWrites(calls).length;
    await get(); // 같은 실시간 캐시 값·같은 주간 캐시
    await get("?fresh=1"); // 주간 기록을 새로 읽으면 '더 새 메모' → 생략
    assert.equal(hubMemoWrites(calls).length, before);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live });
});

test("2.104.6 허브 메모 읽기 500 → 확인 불능이라 쓰지 않고 더 새 허브 메모 보존", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    for (let i = 0; i < 4; i++) {
      const j = await get();
      assert.equal(j.weeklyLock.reading?.pct, 60, "화면은 실시간 값(GET 200)");
    }
    assert.equal(hubMemoWrites(calls).length, 0, "첫 읽기·쓰기 직전 재조회 모두 실패 → 쓰기 0");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live }, { failMemoReads: true });
});

test("2.104.6 낡은 캐시: 첫 쓰기 실패 뒤 엔진이 더 새 C 를 쓰면 재조회로 보존", async () => {
  const live = { pct: 61, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const checkedAt = liveChecked(await claudeLive(process.env));
    await get(); // 쓰기 500, 주간 기록(메모 없음)은 60초 캐시에 남음
    assert.equal(hubMemoWrites(calls).length, 1);
    const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: new Date(Date.parse(checkedAt) + 60_000).toISOString() });
    labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: C };
    await get(); // 캐시는 여전히 '메모 없음' → 써야 한다고 보지만, 쓰기 직전 재조회가 C 를 봄
    assert.equal(hubMemoWrites(calls).length, 1, "더 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live }, { failMemoWrites: 1 });
});

test("2.104.6 A 쓴 뒤 엔진이 더 새 C(60%) → C 보다 옛 B(60%) 는 쓰지 않음", async () => {
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const aAt = liveChecked(await claudeLive(process.env));
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ ...liveOpt.live!, checkedAt: aAt }), "A(61%) 를 씀");
    const C = weekMemo({ pct: 60, resetsAt: liveOpt.live!.resetsAt, checkedAt: new Date(Date.parse(aAt) + 120_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진: 더 새 C(60%)
    await new Promise((r) => setTimeout(r, 5));
    liveOpt.live = { ...liveOpt.live!, pct: 60 };
    const bAt = liveChecked(await claudeLive(process.env, true)); // B(60%): A 보다 새롭고 C 보다 옛
    assert.ok(Date.parse(bAt) > Date.parse(aAt) && Date.parse(bAt) < Date.parse(aAt) + 120_000);
    const before = hubMemoWrites(calls).length;
    await get(); // 주간 캐시는 낡음(메모 없음) → 재조회가 C 를 보고 보존
    const memoGets = () => calls.filter((c) => c.method === "GET" && c.path === MEMO_PATH).length;
    const g0 = memoGets();
    await get("?fresh=1"); // 새로 읽으면 C 가 더 새로움 → newer
    assert.equal(memoGets() - g0, 1, "주간 기록 읽기 1번뿐: newer 로 판단해 쓰기 직전 재조회도 없음");
    assert.equal(hubMemoWrites(calls).length, before, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
  }, liveOpt);
});

test("2.104.6 실시간 값 = 메모 값(시각만 더 새)이면 생략, 쓰기 0", async () => {
  const reset = inMs(2 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ get, calls }) => {
    await claudeLive(process.env);
    const j = await get();
    assert.equal(j.weeklyLock.reading?.pct, 63);
    assert.equal(githubWrites(calls).length, 0, "skip=same · 이 프로세스가 쓴 적 없음 → 생략");
    assert.equal(calls.filter((c) => c.method === "GET" && c.path === MEMO_PATH).length, 1, "주간 기록 첫 읽기뿐(쓰기 직전 재조회 없음)");
  }, { live: { pct: 63, resetsAt: reset } });
});

test("2.104.6 실시간 값 없음·무효 → 허브 메모 쓰기 0", async () => {
  await withRoute({}, ENV, async ({ get, calls }) => {
    await get();
    assert.equal(githubWrites(calls).length, 0, "실시간 토큰 없음");
  });
  await withRoute({}, ENV_LIVE, async ({ get, calls }) => {
    await get();
    assert.equal(githubWrites(calls).length, 0, "실시간 초기화 시각이 지남(무효)");
  }, { live: { pct: 70, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 첫 허브 메모 읽기 시간 초과 → 쓰기 직전 재조회가 더 새 C 를 보고 쓰지 않음", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const j = await get(); // 주간 기록 읽기에서 허브 메모가 시간 초과로 빠짐 → '써야 함'으로 판단
    assert.equal(j.weeklyLock.reading?.pct, 60);
    assert.equal(calls.filter((c) => c.method === "GET" && c.path === MEMO_PATH).length, 2, "첫 읽기(시간 초과) + 쓰기 직전 재조회");
    assert.equal(hubMemoWrites(calls).length, 0, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
  }, { live }, { timeoutHubMemoReads: 1 });
});

// ---------------------------------------------------------------- 2.104.6 POST claude-cap: 엔진을 깨우기 전에 메모부터
const CAP_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
const labelWrite = (c: Call, label: string, path: string) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && (c.path === path || (c.path === `/repos/${HUB_REPO}/labels` && (c.body ?? "").includes(`"name":"${label}"`)));
/** 허브 메모(orch:claude-week) 라벨 쓰기 / 허브 잠금 %(orch:claude-cap) 라벨 쓰기 / 엔진 깨우기. */
const memoWrites = (calls: Call[]) => calls.filter((c) => labelWrite(c, WEEKLY_MEMO_LABEL, MEMO_PATH));
const capWrites = (calls: Call[]) => calls.filter((c) => labelWrite(c, WEEKLY_CAP_LABEL, CAP_PATH));
const isDispatch = (c: Call) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches");
const dispatches = (calls: Call[]) => calls.filter(isDispatch);
type CapJson = { ok: boolean; stored: string; woke: string[]; memo: string };
const holdOf = () => { let release!: () => void; const p = new Promise<void>((r) => { release = r; }); return { p, release }; };
/** 이벤트 루프를 여러 바퀴 돌려 POST 가 본문 파싱·조회를 끝내고 대기 지점에 닿게 한다. */
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 20)); };
const untilTrue = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(f(), "기다린 조건이 생기지 않음"); };
/** GET 과 같은 방식(begin 으로 쓰기 직전 재확인)으로 메모 쓰기를 직접 등록. */
const memoSync = (r: WeekReading) => syncWeekMemo(r, (x, ctx) => writeWeekMemo(x, process.env, undefined, { begin: ctx.begin }));
const plusMs = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

test("2.104.6 POST (a) 실시간만 유효 → 메모를 cap 저장·dispatch 보다 먼저 쓰고 memo written", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const checkedAt = liveChecked(await claudeLive(process.env));
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "written");
    assert.equal(j.stored, `70@${live.resetsAt}`);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ ...live, checkedAt }));
    const m = calls.findIndex((c) => labelWrite(c, WEEKLY_MEMO_LABEL, MEMO_PATH));
    const cap = calls.findIndex((c) => labelWrite(c, WEEKLY_CAP_LABEL, CAP_PATH));
    const d = calls.findIndex(isDispatch);
    assert.ok(m >= 0 && cap >= 0 && d >= 0);
    assert.ok(m < cap, "메모 쓰기가 허브 cap 쓰기보다 앞");
    assert.ok(m < d, "메모 쓰기가 첫 dispatch 보다 앞");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live });
});

test("2.104.6 POST (b) 메모가 실시간보다 새로움 → memo skipped·메모 쓰기 0", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "skipped");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo, "저장소 메모 값 그대로");
    assert.ok(capWrites(calls).length >= 1 && dispatches(calls).length >= 1);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (c) 실시간 resetsAt 지남 + 유효 메모 → memo skipped·메모 쓰기 0", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "skipped");
    assert.equal(memoWrites(calls).length, 0);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST (d) 허브 메모 쓰기 실패 → 200·memo failed·cap 저장·dispatch", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapJson;
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${live.resetsAt}`, "사용자가 고른 값은 저장");
    assert.ok(dispatches(calls).length >= 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
  }, { live }, { failMemoWrites: 1 });
});

test("2.104.6 POST (e) GET 이 쓴 뒤 메모 읽기 실패 → memo already·메모 쓰기 0", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    const checkedAt = liveChecked(await claudeLive(process.env));
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ ...live, checkedAt }), "GET 이 씀");
    opts.failMemoReads = true;
    const before = memoWrites(calls).length;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "already");
    assert.equal(memoWrites(calls).length, before, "이 POST 동안 허브 메모 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${live.resetsAt}`);
    assert.ok(dispatches(calls).length >= 1);
  }, { live });
});

const caseF = (fail: boolean) => async () => {
    const live = { pct: 63, resetsAt: inMs(2 * DAY) };
    await withRoute({}, ENV_LIVE, async ({ post, calls, opts }) => {
      const aAt = liveChecked(await claudeLive(process.env)); // 캐시 값 A
      const h = holdOf();
      opts.holdMemoWrites = h.p;
      if (fail) opts.failMemoWrites = 1;
      const bp = memoSync({ ...live, pct: 64, checkedAt: plusMs(aAt, 60_000) }); // 더 새 B, 쓰기가 지연됨
      await untilTrue(() => memoWrites(calls).length >= 1);
      const pp = post({ action: "claude-cap", value: 70 }); // 낡은 A 로 POST
      await settle();
      assert.equal(capWrites(calls).length, 0, "지연 해제 전 cap 쓰기 0");
      assert.equal(dispatches(calls).length, 0, "지연 해제 전 dispatch 0");
      await Promise.resolve();
      assert.equal(capWrites(calls).length + dispatches(calls).length, 0);
      h.release();
      const r = await pp;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapJson).memo, "skipped");
      assert.equal(await bp, fail ? "failed" : "written");
      assert.ok(capWrites(calls).length >= 1 && dispatches(calls).length >= 1);
    }, { live });
};

const caseG = (fail: boolean) => async () => {
    const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(-60_000) });
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, calls, opts }) => {
      const h = holdOf();
      opts.holdMemoWrites = h.p;
      if (fail) opts.failMemoWrites = 1;
      const bp = memoSync({ pct: 64, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) });
      await untilTrue(() => memoWrites(calls).length >= 1);
      const pp = post({ action: "claude-cap", value: 70 }); // 실시간 토큰 없음 → liveReading null
      await settle();
      assert.equal(capWrites(calls).length, 0);
      assert.equal(dispatches(calls).length, 0);
      await Promise.resolve();
      assert.equal(capWrites(calls).length + dispatches(calls).length, 0);
      h.release();
      const r = await pp;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapJson).memo, "skipped");
      assert.equal(await bp, fail ? "failed" : "written");
      assert.ok(capWrites(calls).length >= 1 && dispatches(calls).length >= 1);
    });
};

const caseH = (fail: boolean) => async () => {
    const live = { pct: 63, resetsAt: inMs(2 * DAY) };
    const hubOld = weekMemo({ pct: 50, resetsAt: live.resetsAt, checkedAt: inMs(-10 * 60_000) }); // 허브 라벨이 있어야 PATCH 한 번으로 끝남
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: hubOld } }, ENV_LIVE, async ({ post, calls, opts }) => {
      const aAt = liveChecked(await claudeLive(process.env));
      const h1 = holdOf(), h2 = holdOf();
      opts.holdMemoWrites = h1.p;
      const pp = post({ action: "claude-cap", value: 70 }); // POST A: 자기 쓰기를 시작하고 기다림
      await untilTrue(() => memoWrites(calls).length >= 1);
      opts.holdMemoWrites = h2.p;
      const bp = memoSync({ ...live, pct: 64, checkedAt: plusMs(aAt, 60_000) }); // GET B 등록
      h1.release(); // A 끝
      await settle();
      assert.equal(capWrites(calls).length, 0, "B 가 끝나기 전 cap 저장 0");
      assert.equal(dispatches(calls).length, 0, "B 가 끝나기 전 엔진 깨우기 0");
      if (fail) opts.failMemoWrites = 1;
      h2.release();
      const r = await pp;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapJson).memo, "written");
      assert.equal(await bp, fail ? "failed" : "written");
      assert.ok(capWrites(calls).length >= 1 && dispatches(calls).length >= 1);
    }, { live });
};
test("2.104.6 POST (f) 진행 중인 더 새 쓰기를 기다림 — B 쓰기 성공", caseF(false));
test("2.104.6 POST (f) 진행 중인 더 새 쓰기를 기다림 — B 쓰기 실패", caseF(true));
test("2.104.6 POST (g) 실시간 값이 없는 유효한 POST 도 진행 중인 메모 쓰기를 기다림 — B 쓰기 성공", caseG(false));
test("2.104.6 POST (g) 실시간 값이 없는 유효한 POST 도 진행 중인 메모 쓰기를 기다림 — B 쓰기 실패", caseG(true));
test("2.104.6 POST (h) 대기 중 새 쓰기 B 가 등록되면 B 가 끝날 때까지 cap·dispatch 0 — B 성공", caseH(false));
test("2.104.6 POST (h) 대기 중 새 쓰기 B 가 등록되면 B 가 끝날 때까지 cap·dispatch 0 — B 실패", caseH(true));

const caseK = (k: number) => async () => {
    const live = { pct: 63, resetsAt: inMs(2 * DAY) };
    const hubOld = weekMemo({ pct: 50, resetsAt: live.resetsAt, checkedAt: inMs(-10 * 60_000) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: hubOld } }, ENV_LIVE, async ({ post, calls, opts }) => {
      const aAt = liveChecked(await claudeLive(process.env));
      const h1 = holdOf(), h2 = holdOf();
      opts.holdMemoWrites = h1.p;
      const pp = post({ action: "claude-cap", value: 70 });
      await untilTrue(() => memoWrites(calls).length >= 1);
      h1.release(); // A 끝
      for (let i = 0; i < k; i++) await Promise.resolve();
      opts.holdMemoWrites = h2.p;
      const capsAtRegister = capWrites(calls).length;
      const bp = memoSync({ ...live, pct: 64, checkedAt: plusMs(aAt, 60_000) });
      await settle();
      assert.equal(capWrites(calls).length, capsAtRegister, "새 쓰기가 끝나기 전에는 cap 쓰기가 늘지 않음");
      h2.release();
      const r = await pp;
      assert.equal(r.status, 200);
      await bp;
      assert.ok(capWrites(calls).length >= 1 && dispatches(calls).length >= 1);
    }, { live });
};
test("2.104.6 POST (k) 앞 쓰기가 끝난 뒤 await 0번 사이에 새 쓰기가 들어와도 cap 저장은 그 뒤", caseK(0));
test("2.104.6 POST (k) 앞 쓰기가 끝난 뒤 await 1번 사이에 새 쓰기가 들어와도 cap 저장은 그 뒤", caseK(1));
test("2.104.6 POST (k) 앞 쓰기가 끝난 뒤 await 2번 사이에 새 쓰기가 들어와도 cap 저장은 그 뒤", caseK(2));

/** POST 가 이미 awaitWeekMemoIdle() 에서 쓰기 X 를 기다리는 중에 새 쓰기 B(·C)가 등록되는 순서. 대기를 1회로 줄이면 실패. */
const caseM = (mode: "ok" | "fail" | "chain") => async () => {
    const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(-60_000) });
    const hubOld = weekMemo({ pct: 50, resetsAt: inMs(3 * DAY), checkedAt: inMs(-10 * 60_000) }); // 허브 라벨이 있어야 PATCH 한 번으로 끝남
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo }, [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: hubOld } }, ENV, async ({ post, calls, opts }) => {
      const h1 = holdOf(), h2 = holdOf(), h3 = holdOf();
      opts.holdMemoWrites = h1.p;
      const xp = memoSync({ pct: 64, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) }); // X: 진행 중
      await untilTrue(() => memoWrites(calls).length >= 1);
      const pp = post({ action: "claude-cap", value: 70 }); // 실시간 없음 → X 만 기다리는 지점에 닿음
      await settle();
      assert.equal(capWrites(calls).length + dispatches(calls).length, 0);
      opts.holdMemoWrites = h2.p;
      const bp = memoSync({ pct: 65, resetsAt: inMs(3 * DAY), checkedAt: inMs(60_000) }); // 대기 중에 더 새 B 등록
      h1.release(); // X 끝
      await settle();
      assert.equal(await xp, "written");
      assert.equal(capWrites(calls).length, 0, "X 가 끝나도 B 가 끝나기 전 cap 쓰기 0");
      assert.equal(dispatches(calls).length, 0, "X 가 끝나도 B 가 끝나기 전 dispatch 0");
      if (mode === "fail") opts.failMemoWrites = 1; // X 가 끝난 뒤에 켜서 B 의 쓰기만 실패시킴
      let cp: Promise<unknown> | undefined;
      if (mode === "chain") {
        opts.holdMemoWrites = h3.p;
        cp = memoSync({ pct: 66, resetsAt: inMs(3 * DAY), checkedAt: inMs(120_000) }); // B 진행 중에 C 등록
        h2.release();
        await settle();
        assert.equal(capWrites(calls).length + dispatches(calls).length, 0, "C 가 끝나기 전 0");
        h3.release();
      } else h2.release();
      const r = await pp;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapJson).memo, "skipped");
      await bp; await cp;
      assert.ok(capWrites(calls).length >= 1 && dispatches(calls).length >= 1);
    });
};
test("2.104.6 POST (m) 대기 중(X 진행)에 새 쓰기 B 가 등록돼도 B 가 끝날 때까지 cap·dispatch 0 — B 성공", caseM("ok"));
test("2.104.6 POST (m) 대기 중(X 진행)에 새 쓰기 B 가 등록돼도 B 가 끝날 때까지 cap·dispatch 0 — B 실패", caseM("fail"));
test("2.104.6 POST (m) 대기 중(X 진행)에 B 와 이어서 C 가 등록돼도 C 가 끝날 때까지 cap·dispatch 0", caseM("chain"));

test("2.104.6 POST (i) 쓰기 직전 재조회가 더 새 메모를 보면 memo skipped·메모 쓰기 0·cap 저장·dispatch", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 }); // 첫 조회는 시간 초과로 C 를 못 봄
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "skipped");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "기존 문자열 그대로");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${live.resetsAt}`);
    assert.ok(dispatches(calls).length >= 1);
  }, { live }, { timeoutHubMemoReads: 1 });
});

test("2.104.6 POST (j) 쓰기 직전 재조회 실패 → memo failed·메모 쓰기 0·cap 저장·dispatch", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapJson).memo, "failed");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${live.resetsAt}`);
    assert.ok(dispatches(calls).length >= 1);
  }, { live }, { failMemoReads: true });
});
