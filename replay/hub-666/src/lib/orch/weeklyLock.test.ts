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
import { setWeekMemoTimeoutForTest, writeWeekMemo } from "./github";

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
/** 사용량 메모 라벨(orch:claude-week) 고장·지연. 참조로 넘기므로 테스트가 중간에 바꿀 수 있다. */
type MemoOpt = {
  /** 허브 메모 라벨 PATCH·POST 를 앞으로 N번 500 으로. */
  failMemoWrites?: number;
  /** 모든 저장소의 메모 라벨 GET 을 500 으로. */
  failMemoReads?: boolean;
  /** 허브 메모 라벨 PATCH 마다 하나씩 꺼내, 풀릴 때까지 응답(실패 포함)을 미룬다. */
  holdMemoWrites?: Promise<void>[];
  /** 허브 메모 라벨 GET 마다(1부터 센 순번) 먼저 부른다. "hang" = 영영 응답 없음, "fail" = 500. */
  onHubMemoRead?: (n: number) => "hang" | "fail" | void;
};

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, opts: MemoOpt = {}) {
  const calls: Call[] = [];
  let hubMemoReads = 0;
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
    const memoCall = lm ? decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL : rest === "/labels" && method === "POST" && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL;
    if (memoCall && method === "GET") {
      const act = repo === HUB_REPO ? opts.onHubMemoRead?.(++hubMemoReads) : undefined;
      if (act === "hang") return new Promise<Response>(() => undefined);
      if (opts.failMemoReads || act === "fail") return json(500, {});
    }
    if (memoCall && repo === HUB_REPO && method !== "GET") {
      if (method === "PATCH") await opts.holdMemoWrites?.shift();
      if (opts.failMemoWrites) { opts.failMemoWrites--; return json(500, {}); }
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
    setWeekMemoTimeoutForTest(null);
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

// ---------------------------------------------------------------- 2.104.6 실시간 사용량 → 허브 메모
// 화면이 본 실시간 값이 메모에 안 남으면 엔진과 상황판의 잠금 판정이 갈렸다. 쓰기 규칙 자체는 weekMemoSync.test.ts.

const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const CAP_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
/** 허브 라벨 name 을 쓰는 호출(PATCH, 또는 POST /labels)의 순번. */
const hubLabelWrites = (calls: Call[], name: string) => calls.flatMap((c, i) =>
  (c.method === "PATCH" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(name)}`)
  || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body!).name === name) ? [i] : []);
const memoWrites = (calls: Call[]) => hubLabelWrites(calls, WEEKLY_MEMO_LABEL);
const capWrites = (calls: Call[]) => hubLabelWrites(calls, WEEKLY_CAP_LABEL);
const dispatches = (calls: Call[]) => calls.flatMap((c, i) => (c.method === "POST" && c.path.endsWith("/orchestrator.yml/dispatches") ? [i] : []));
const hubMemo = (labels: Record<string, Record<string, string>>): string | undefined => labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL];

/** 실시간 캐시를 채우고 그 값을 주간 기록으로 돌려준다 — 이어지는 요청은 같은 checkedAt 을 쓴다. */
async function fillLive(): Promise<WeekReading> {
  const r = await claudeLive(process.env);
  assert.ok(r?.ok && r.sevenDay?.resetsAt);
  return { pct: r.sevenDay.pct, resetsAt: r.sevenDay.resetsAt, checkedAt: r.checkedAt };
}
/** 새 실시간 값(확인 시각이 반드시 더 늦음)으로 캐시를 바꾼다. */
async function nextLive(liveOpt: LiveOpt, pct: number): Promise<WeekReading> {
  await new Promise((r) => setTimeout(r, 5));
  resetLiveCacheForTest();
  liveOpt.live = { ...liveOpt.live!, pct };
  return fillLive();
}
const live63 = (): LiveOpt => ({ live: { pct: 63, resetsAt: inMs(2 * DAY) } });
/** 가짜 응답은 즉시 오므로, 막혀 있지 않은 요청은 이만큼 돌리면 끝난다(아래 waitsForMemo 가 매번 확인). */
const turns = async (n = 60) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (what: string, ok: () => boolean) => { for (let i = 0; i < 2000; i++) { if (ok()) return; await turns(1); } assert.fail(`기다리던 일이 없음: ${what}`); };
function gate() { let open!: () => void; const promise = new Promise<void>((r) => { open = r; }); return { promise, open }; }
type CapReply = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };

test("2.104.6 GET: 허브 메모 쓰기가 500 이면 다음 GET 에서 다시 쓰고, 성공 뒤에는 더 쓰지 않음", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "메모를 못 써도 화면은 실시간 값으로 판정");
    assert.deepEqual(first.weeklyLock.reading, live);
    assert.equal(hubMemo(labels), undefined);
    await get();
    assert.equal(hubMemo(labels), weekMemo(live));
    const n = memoWrites(calls).length;
    await get();
    await get("?fresh=1");
    assert.equal(memoWrites(calls).length, n);
  }, live63(), { failMemoWrites: 1 });
});

test("2.104.6 GET: 계속 실패하면 같은 값은 3번까지만 시도, 새 실시간 값이면 다시 시도", async () => {
  const liveOpt = live63();
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await fillLive();
    for (let i = 0; i < 5; i++) await get();
    assert.equal(memoWrites(calls).length, 3);
    opts.failMemoWrites = 0;
    await get();
    assert.equal(memoWrites(calls).length, 3);
    const next = await nextLive(liveOpt, 64);
    await get();
    assert.equal(hubMemo(labels), weekMemo(next));
  }, liveOpt, { failMemoWrites: 99 });
});

test("2.104.6 GET 동시 두 번: 허브 메모 PATCH 1회·POST /labels 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    await Promise.all([get(), get()]);
    assert.equal(calls.filter((c) => c.method === "PATCH" && c.path === MEMO_PATH).length, 1);
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.equal(hubMemo(labels), weekMemo(live));
  }, live63());
});

test("2.104.6 GET: 이 프로세스가 쓴 뒤 엔진이 기록한 더 새 메모는 덮지 않음", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    await get();
    assert.equal(hubMemo(labels), weekMemo(live));
    const n = memoWrites(calls).length;
    const C = memoOf(2 * DAY, 60_000, 80);
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    for (const q of ["", "?fresh=1"]) await get(q);
    assert.equal(memoWrites(calls).length, n);
    assert.equal(hubMemo(labels), C);
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: A(61%) 뒤 엔진 C(60%), C 보다 오래된 B(60%) — 값이 같아도 newer 라 쓰기 0회", async () => {
  // 새로 읽은 메모로 판단 / 낡은 캐시로 판단하고 쓰기 직전 재조회에서 발견 / 엔진이 다른 저장소에 기록(허브 재조회로는 안 보임)
  for (const [q, repo] of [["?fresh=1", HUB_REPO], ["", HUB_REPO], ["?fresh=1", REPO]]) {
    const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
    await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
      await fillLive();
      await get();
      const n = memoWrites(calls).length;
      const B = await nextLive(liveOpt, 60);
      const C = weekMemo({ ...B, checkedAt: inMs(60_000) });
      (labels[repo] ??= {})[WEEKLY_MEMO_LABEL] = C;
      const hubBefore = hubMemo(labels);
      await get(q);
      assert.equal(memoWrites(calls).length, n, `${repo}${q}`);
      assert.equal(labels[repo][WEEKLY_MEMO_LABEL], C);
      assert.equal(hubMemo(labels), hubBefore);
    }, liveOpt);
  }
});

test("2.104.6 GET: 첫 허브 메모 읽기가 500·응답 없음이어도 쓰기 직전 재조회로 더 새 허브 값을 지킴", async () => {
  for (const act of ["fail", "hang"] as const) {
    const C = memoOf(2 * DAY, 60_000, 80);
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels }) => {
      setWeekMemoTimeoutForTest(20);
      await fillLive();
      await get();
      assert.equal(memoWrites(calls).length, 0, act);
      assert.equal(hubMemo(labels), C, act);
      assert.equal(calls.filter((c) => c.method === "GET" && c.path === MEMO_PATH).length, 2, "첫 읽기 + 쓰기 직전 재조회");
    }, live63(), { onHubMemoRead: (n) => (n === 1 ? act : undefined) });
  }
});

test("2.104.6 GET: 쓰기 차례를 기다리는 동안 엔진이 더 새 값을 쓰면 덮지 않고, 같은 값이 다시 와도 쓰기 0회", async () => {
  const liveOpt = live63();
  const hold = gate();
  let released = false;
  let C = "";
  const store = { [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -10 * 60_000, 40) } };
  await withRoute(store, ENV_LIVE, async ({ get, calls, labels }) => {
    await fillLive();
    const a = get();
    await until("A 의 PATCH 시작", () => memoWrites(calls).length === 1);
    await nextLive(liveOpt, 64);
    const b = get();
    await turns();
    C = memoOf(2 * DAY, 60_000, 80);
    released = true;
    hold.open();
    await Promise.all([a, b]);
    assert.equal(memoWrites(calls).length, 1, "A 만 썼고 B 는 쓰지 않음");
    assert.equal(hubMemo(labels), C);
    await get();
    assert.equal(memoWrites(calls).length, 1);
    assert.equal(hubMemo(labels), C);
  }, liveOpt, { holdMemoWrites: [hold.promise], onHubMemoRead: () => { if (released) store[HUB_REPO][WEEKLY_MEMO_LABEL] = C; } });
});

test("2.104.6 POST (a) 실시간만 유효: 메모를 먼저 쓰고 그다음 잠금 % 저장·엔진 깨우기, memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapReply;
    assert.equal(j.memo, "written");
    assert.deepEqual([j.ok, j.cap, j.stored, j.woke], [true, 70, `70@${live.resetsAt}`, [REPO]], "기존 필드 그대로");
    assert.equal(hubMemo(labels), weekMemo(live));
    const lastMemo = memoWrites(calls).at(-1)!;
    assert.ok(lastMemo < capWrites(calls)[0], "메모 → 잠금 %");
    assert.ok(lastMemo < dispatches(calls)[0], "메모 → 깨우기");
  }, live63());
});

test("2.104.6 POST (b)(c) 메모가 더 새롭거나 실시간 초기화 시각이 지났으면 memo skipped·메모 쓰기 0회", async () => {
  const rows: [string, string, LiveOpt][] = [
    ["메모가 더 새로움", memoOf(3 * DAY, 60_000), { live: { pct: 10, resetsAt: inMs(2 * DAY) } }],
    ["실시간 시각 지남", memoOf(3 * DAY), { live: { pct: 10, resetsAt: inMs(-3600_000) } }],
  ];
  for (const [name, memo, liveOpt] of rows) {
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
      const r = await post({ action: "claude-cap", value: 70 });
      assert.equal(r.status, 200, name);
      assert.equal(((await r.json()) as CapReply).memo, "skipped", name);
      assert.equal(memoWrites(calls).length, 0, name);
      assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo, name);
      assert.equal(hubMemo(labels), undefined, name);
    }, liveOpt);
  }
});

test("2.104.6 POST (d) 메모를 못 쓰거나(500) 허브 메모를 확인 못 해도(조회 500·응답 없음·잘못된 글) 200·memo failed, 잠금 % 저장·깨우기는 함", async () => {
  const old = memoOf(2 * DAY, -10 * 60_000, 40);
  const rows: [string, string, MemoOpt, number][] = [
    ["PATCH 500", old, { failMemoWrites: 1 }, 1],
    ["재조회 500", old, { onHubMemoRead: (n) => (n === 2 ? "fail" : undefined) }, 0],
    ["재조회 응답 없음", old, { onHubMemoRead: (n) => (n === 2 ? "hang" : undefined) }, 0],
    ["잘못된 글", "7일 80%", {}, 0],
  ];
  for (const [name, memo, opts, writes] of rows) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
      setWeekMemoTimeoutForTest(20);
      await fillLive();
      const r = await post({ action: "claude-cap", value: 70 });
      assert.equal(r.status, 200, name);
      const j = (await r.json()) as CapReply;
      assert.equal(j.memo, "failed", name);
      assert.equal(memoWrites(calls).length, writes, name);
      assert.equal(hubMemo(labels), memo, name);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored, name);
      assert.equal(dispatches(calls).length, 1, name);
    }, live63(), opts);
  }
});

test("2.104.6 POST: 첫 조회 뒤 엔진이 더 새 메모를 쓰면 memo skipped·메모 쓰기 0회·글 그대로, 잠금 % 저장·깨우기는 함", async () => {
  const store = { [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -10 * 60_000, 40) } };
  const C = memoOf(2 * DAY, 60_000, 80);
  await withRoute(store, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapReply;
    assert.equal(j.memo, "skipped");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(hubMemo(labels), C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.equal(dispatches(calls).length, 1);
  }, live63(), { onHubMemoRead: (n) => { if (n === 2) store[HUB_REPO][WEEKLY_MEMO_LABEL] = C; } });
});

test("2.104.6 POST (e) GET 이 이미 쓴 값이면 메모 읽기가 실패해도 다시 쓰지 않고 memo already", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
    const live = await fillLive();
    await get();
    assert.equal(hubMemo(labels), weekMemo(live));
    const n = memoWrites(calls).length;
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapReply;
    assert.equal(j.memo, "already");
    assert.equal(memoWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.equal(dispatches(calls).length, 1);
  }, live63());
});

/** 더 새 값 B 의 허브 메모 쓰기를 붙잡아 둔 채 POST 70 → 풀리기 전에는 저장·깨우기 0회, 풀린 뒤(성공/500) 200. */
async function waitsForMemo(env: typeof ENV, labels: () => Record<string, Record<string, string>>, liveOpt: () => LiveOpt, bWriteFails: boolean, held = true) {
  const hold = gate();
  await withRoute(labels(), env, async ({ post, calls, opts }) => {
    if (liveOpt().live) await fillLive(); // 낡은 값 A 를 캐시에
    const B: WeekReading = { pct: 66, resetsAt: inMs(2 * DAY), checkedAt: inMs(60_000) };
    const b = syncWeekMemo(B, (r, isLatest) => writeWeekMemo(r, process.env, undefined, { isLatest }));
    await until("B 의 PATCH 시작", () => memoWrites(calls).length >= 1);
    const from = calls.length;
    const p = post({ action: "claude-cap", value: 70 });
    // POST 가 본문 파싱과 조회를 마쳤다는 신호: 잠금 % 읽기와 저장소별 메모 읽기 3개가 모두 나갔음. 그 뒤 넉넉히 더 돌린다.
    await until("POST 의 조회", () => calls.slice(from).filter((c) => c.method === "GET" && (c.path === CAP_PATH || c.path.endsWith(`/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`))).length === 4);
    await turns();
    if (!held) { // 붙잡지 않으면 같은 시간 안에 저장까지 끝난다 — 위 기다림이 충분하다는 증거
      assert.equal(capWrites(calls).length > 0 && dispatches(calls).length > 0, true, "대조군: 붙잡지 않으면 진행");
      return void (await Promise.all([p, b]));
    }
    assert.deepEqual([capWrites(calls).length, dispatches(calls).length], [0, 0], "메모 쓰기가 끝나기 전에는 저장·깨우기 0회");
    if (bWriteFails) opts.failMemoWrites = 1;
    hold.open();
    assert.equal(await b, bWriteFails ? "failed" : "written");
    const r = await p;
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapReply).memo, "skipped");
    assert.ok(capWrites(calls).length > 0 && dispatches(calls).length > 0);
  }, liveOpt(), held ? { holdMemoWrites: [hold.promise] } : {});
}

test("2.104.6 POST (f) 낡은 실시간 값으로 저장해도 진행 중인 더 새 메모 쓰기가 성공·실패로 끝난 뒤에만 저장·깨우기", async () => {
  await waitsForMemo(ENV_LIVE, () => ({}), live63, false, false);
  for (const fails of [false, true]) await waitsForMemo(ENV_LIVE, () => ({}), live63, fails);
});

test("2.104.6 POST (g) 실시간 값이 없는(토큰 없음·조회 실패) 저장도 진행 중인 메모 쓰기가 끝난 뒤에만", async () => {
  const labels = () => ({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } });
  await waitsForMemo(ENV, labels, () => ({}), false, false);
  for (const fails of [false, true]) {
    await waitsForMemo(ENV, labels, () => ({}), fails);
    await waitsForMemo(ENV_LIVE, labels, () => ({ fail: true }), fails);
  }
});

test("2.104.6 POST A 쓰는 중 → GET 이 더 새 B 등록 → A 끝 → B 지연: B 가 성공·실패하기 전에는 저장·깨우기 0회", async () => {
  for (const fails of [false, true]) {
    const liveOpt = live63();
    const [holdA, holdB] = [gate(), gate()];
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -10 * 60_000, 40) } }, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
      const A = await fillLive();
      const p = post({ action: "claude-cap", value: 70 });
      await until("A 의 PATCH 시작", () => memoWrites(calls).length === 1);
      const B = await nextLive(liveOpt, 64);
      const g = get();
      await turns();
      assert.equal(memoWrites(calls).length, 1, "B 는 A 뒤에서 기다림");
      holdA.open();
      await until("B 의 PATCH 시작", () => memoWrites(calls).length === 2);
      assert.equal(hubMemo(labels), weekMemo(A));
      await turns();
      assert.deepEqual([capWrites(calls).length, dispatches(calls).length], [0, 0], "자기 쓰기 A 가 끝났어도 B 를 기다림");
      if (fails) opts.failMemoWrites = 1;
      holdB.open();
      const r = await p;
      await g;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapReply).memo, "written", "이 POST 의 값 A 는 썼음");
      assert.equal(hubMemo(labels), weekMemo(fails ? A : B));
      assert.ok(capWrites(calls)[0] > memoWrites(calls)[1] && dispatches(calls).length === 1);
    }, liveOpt, { holdMemoWrites: [holdA.promise, holdB.promise] });
  }
});

test("2.104.6 POST: 앞선 메모 쓰기가 응답 없이 멈춰도 제한 시간 뒤 저장·깨우기까지 진행", async () => {
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -10 * 60_000, 40) } }, ENV_LIVE, async ({ post, calls }) => {
    setWeekMemoTimeoutForTest(20);
    await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapReply).memo, "failed");
    assert.ok(capWrites(calls).length > 0 && dispatches(calls).length === 1);
  }, live63(), { holdMemoWrites: [new Promise<void>(() => undefined)] });
});
