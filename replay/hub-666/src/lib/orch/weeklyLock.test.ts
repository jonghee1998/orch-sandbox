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
import { resetWeekMemoSyncForTest, syncWeekMemo, weekMemoIdleWaitersForTest } from "./weekMemoSync";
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
/** 2.104.6 허브 메모 라벨 실패 흉내(테스트가 중간에 값을 바꿀 수 있게 객체 참조로 넘김): failMemoWrites=N 이면 허브 메모 라벨 PATCH·POST 처음 N번 500,
 *  failMemoReads 면 어느 저장소든 메모 라벨 GET 500. */
type MemoOpt = {
  failMemoWrites?: number;
  failMemoReads?: boolean;
  /** 2.104.7 허브 메모 라벨 쓰기(PATCH·POST)를 release 될 때까지 미룬다. fail 이면 풀린 뒤 500. 쓰기 시작 시점의 값을 쓴다(중간에 바꿔 다음 쓰기만 미룰 수 있음). */
  holdMemoWrites?: Hold;
  /** 허브 메모 라벨 GET 응답 직전에 부른다(n = 지금까지 허브 메모 GET 횟수, 이번 포함). 쓰기 직전 재조회 사이에 엔진이 쓴 값을 흉내. */
  onHubMemoGet?: (n: number) => void;
};
type Hold = { promise: Promise<void>; release: () => void; fail: boolean };
function hold(fail = false): Hold {
  let release!: () => void;
  const promise = new Promise<void>((r) => { release = r; });
  return { promise, release, fail };
}

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, opts: MemoOpt = {}) {
  const calls: Call[] = [];
  let hubMemoGets = 0;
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
      if (method === "GET" && name === WEEKLY_MEMO_LABEL && repo === HUB_REPO) opts.onHubMemoGet?.(++hubMemoGets);
      if (method === "GET" && name === WEEKLY_MEMO_LABEL && opts.failMemoReads) return json(500, {});
      if (method === "PATCH" && repo === HUB_REPO && name === WEEKLY_MEMO_LABEL) {
        const h = opts.holdMemoWrites;
        if (h) { await h.promise; if (h.fail) return json(500, {}); }
      }
      if (method === "PATCH" && repo === HUB_REPO && name === WEEKLY_MEMO_LABEL && (opts.failMemoWrites ?? 0) > 0) { opts.failMemoWrites!--; return json(500, {}); }
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST" && repo === HUB_REPO && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL && opts.holdMemoWrites) {
      const h = opts.holdMemoWrites;
      await h.promise;
      if (h.fail) return json(500, {});
    }
    if (rest === "/labels" && method === "POST" && repo === HUB_REPO && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL && (opts.failMemoWrites ?? 0) > 0) { opts.failMemoWrites!--; return json(500, {}); }
    if (rest === "/labels" && method === "POST") { const b = JSON.parse(String(init!.body)); (labels[repo] ??= {})[b.name] = b.description; return json(201, {}); }
    if (rest === "/actions/workflows/orchestrator.yml/dispatches" && method === "POST") return new Response(null, { status: 204 });
    if (method !== "GET") return json(404, {});
    if (rest === "") return json(200, { homepage: null });
    if (rest === "/issues" || rest.endsWith("/runs") || rest === "/actions/variables") return json(200, rest === "/issues" ? [] : { total_count: 0, workflow_runs: [], variables: [] });
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  return { f, calls, labels };
}

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: MemoOpt; liveOpt: LiveOpt }) => Promise<void>, liveOpt: LiveOpt = {}, opts: MemoOpt = {}) {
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
    await run({ post, get, calls: g.calls, labels: g.labels, opts, liveOpt });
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

// 2.104.6 재발 방지: GET이 본 실시간 사용량을 허브 메모에 확실히 남긴다(실패하면 다음 GET에서 다시, 더 새 허브 값은 보존).
const HUB_MEMO_PREFIX = `/repos/${HUB_REPO}/labels`;
const MEMO_LABEL_PATH = `${HUB_MEMO_PREFIX}/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(HUB_MEMO_PREFIX)).length;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("2.104.6 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써서 메모 = 실시간 값, 그 뒤 GET은 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    assert.ok((await claudeLive(process.env))?.ok, "실시간 캐시를 먼저 채움");
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 50%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기는 500으로 실패");
    const reading = first.weeklyLock.reading!;
    assert.equal(reading.pct, 63);
    await get(); // 같은 60초 캐시 값
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(reading), "다시 써서 메모 = 실시간 값");
    const n = hubMemoWrites(calls);
    await get();
    assert.equal(hubMemoWrites(calls), n, "성공 뒤에는 허브 메모 PATCH·POST가 늘지 않음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 캐시 채운 동시 GET 두 번 → 허브 메모 PATCH 1회·POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const [a] = await Promise.all([get(), get()]);
    assert.equal(calls.filter((c) => c.method === "PATCH" && c.path === MEMO_LABEL_PATH).length, 1, "PATCH 정확히 1회");
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === HUB_MEMO_PREFIX).length, 1, "POST /labels 정확히 1회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a.weeklyLock.reading!));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 이 프로세스가 A를 쓴 뒤 엔진이 바꾼 더 새 메모 C는 GET 뒤에도 그대로", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const first = await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(first.weeklyLock.reading!), "A를 씀");
    const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 씀
    const n = hubMemoWrites(calls);
    await get();
    assert.equal(hubMemoWrites(calls), n, "허브 메모 PATCH·POST가 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: reset } });
});

test("2.104.6 A 뒤 엔진 C(같은 값·더 새), A보다 새롭고 C보다 오래된 B → PATCH·POST 0회, C 그대로", async () => {
  const reset = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: reset } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const first = await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(first.weeklyLock.reading!), "A(61%)를 씀");
    const C = weekMemo({ pct: 60, resetsAt: reset, checkedAt: inMs(120_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    await sleep(5);
    liveOpt.live = { pct: 60, resetsAt: reset };
    const b = await claudeLive(process.env, true); // B: A보다 새롭고 C보다 오래됨, C와 같은 값
    assert.ok(b?.ok && Date.parse(b.checkedAt) > Date.parse(first.weeklyLock.reading!.checkedAt));
    const n = hubMemoWrites(calls);
    const reads = calls.length;
    const after = await get("?fresh=1"); // 저장소 캐시를 건너뛰어 C를 읽음
    assert.equal(hubMemoWrites(calls), n, "PATCH·POST 0회");
    assert.equal(calls.slice(reads).filter((c) => c.method === "GET" && c.path === MEMO_LABEL_PATH).length, 1, "newer로 분류되어 쓰기 직전 재조회도 없음(화면 읽기 1회뿐)");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
    assert.equal(after.weeklyLock.reading?.checkedAt, parseWeekMemo(C)!.checkedAt, "화면도 더 새 C");
  }, liveOpt);
});

test("2.104.6 첫 허브 읽기 500 → 쓰기 0회, 더 새 허브 값 보존, 읽기가 돌아와도 보존", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await claudeLive(process.env);
    await get();
    assert.equal(hubMemoWrites(calls), 0, "확인 불능이면 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    opts.failMemoReads = false;
    await get(); // 저장소 캐시는 아직 '메모 없음'이지만 쓰기 직전 다시 읽어 C를 봄
    assert.equal(hubMemoWrites(calls), 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 61, resetsAt: reset } }, { failMemoReads: true });
});

test("2.104.6 낡은 저장소 캐시(60초)로 쓰기를 판단해도 쓰기 직전 다시 읽어 더 새 허브 값 보존", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    await get(); // 첫 쓰기 500
    assert.equal(hubMemoWrites(calls), 1);
    const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
    (labels[HUB_REPO] ??= {})[WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 씀(저장소 캐시는 모름)
    await get();
    assert.equal(hubMemoWrites(calls), 1, "다시 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 61, resetsAt: reset } }, { failMemoWrites: 1 });
});

test("2.104.6 실시간 값이 있다가 다음 조회가 실패하면 메모를 건드리지 않음", async () => {
  const liveOpt: LiveOpt = { live: { pct: 63, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const first = await get();
    const A = weekMemo(first.weeklyLock.reading!);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], A);
    liveOpt.fail = true;
    assert.equal((await claudeLive(process.env, true))?.ok, false, "다음 실시간 조회 실패");
    const n = hubMemoWrites(calls);
    await get();
    assert.equal(hubMemoWrites(calls), n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], A, "앞 값 그대로");
  }, liveOpt);
});

// 2.104.7 재발 방지: POST claude-cap은 엔진을 깨우기 전에 실시간 값을 허브 메모에 맞추고, 진행 중인 최신 메모 쓰기가 끝날 때까지 기다린다.
const CAP_PATH = `${HUB_MEMO_PREFIX}/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
const DISPATCH_PATH = `/repos/${REPO}/actions/workflows/orchestrator.yml/dispatches`;
const labelPost = (c: Call, name: string) => c.method === "POST" && c.path === HUB_MEMO_PREFIX && JSON.parse(c.body ?? "{}").name === name;
const isMemoWrite = (c: Call) => (c.method === "PATCH" && c.path === MEMO_LABEL_PATH) || labelPost(c, WEEKLY_MEMO_LABEL);
const isCapWrite = (c: Call) => (c.method === "PATCH" && c.path === CAP_PATH) || labelPost(c, WEEKLY_CAP_LABEL);
const isDispatch = (c: Call) => c.method === "POST" && c.path === DISPATCH_PATH;
const memoPatches = (calls: Call[]) => calls.filter((c) => c.method === "PATCH" && c.path === MEMO_LABEL_PATH).length;
type PostJson = { ok: boolean; stored: string; woke: string[]; memo: string };

async function until(cond: () => boolean, what: string) {
  for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(cond(), what);
}
async function spin(n = 20) {
  for (let i = 0; i < n; i++) { await new Promise((r) => setImmediate(r)); await Promise.resolve(); }
}
async function liveA(): Promise<WeekReading> {
  const live = await claudeLive(process.env);
  assert.ok(live?.ok && live.sevenDay, "실시간 캐시를 먼저 채움");
  return { pct: live.sevenDay.pct!, resetsAt: live.sevenDay.resetsAt!, checkedAt: live.checkedAt };
}
const later = (r: WeekReading, ms = 1000): WeekReading => ({ ...r, pct: r.pct + 1, checkedAt: new Date(Date.parse(r.checkedAt) + ms).toISOString() });
const direct = (r: WeekReading) => syncWeekMemo(r, (x, begin) => writeWeekMemo(x, process.env, undefined, { begin }));

test("2.104.7 (a) 실시간만 유효 → 메모 쓰기가 dispatches·cap 저장보다 먼저, memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const A = await liveA();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as PostJson;
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const m = calls.findIndex(isMemoWrite), d = calls.findIndex(isDispatch), c = calls.findIndex(isCapWrite);
    assert.ok(m >= 0 && d >= 0 && c >= 0);
    assert.ok(m < d, "메모 쓰기가 첫 dispatches보다 앞");
    assert.ok(m < c, "메모 쓰기가 cap 저장보다 앞");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.7 (b) 메모가 실시간보다 새로우면 memo skipped·허브 메모 쓰기 0·저장소 메모 그대로", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await liveA();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as PostJson).memo, "skipped");
    assert.equal(calls.filter(isMemoWrite).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.7 (c) 실시간 resetsAt이 지남 + 유효 메모 → memo skipped·메모 쓰기 0", async () => {
  const memo = memoOf(3 * DAY);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await liveA();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as PostJson).memo, "skipped");
    assert.equal(calls.filter(isMemoWrite).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.7 (d) 허브 메모 쓰기 실패 → 200·memo failed, cap 저장·dispatches 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await liveA();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as PostJson;
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some(isDispatch));
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 2 });
});

test("2.104.7 (e) GET이 쓴 뒤 메모 읽기 실패 → POST memo already·허브 메모 쓰기 0·cap 저장·dispatches 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    const A = await liveA();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "GET이 씀");
    opts.failMemoReads = true;
    const n = calls.filter(isMemoWrite).length;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as PostJson;
    assert.equal(j.memo, "already");
    assert.equal(calls.filter(isMemoWrite).length, n, "이 POST 동안 허브 메모 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some(isDispatch));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.7 (f) 더 새 값의 메모 쓰기가 진행 중이면 낡은 값 POST는 끝날 때까지 cap 저장·깨우기를 미룸(성공·실패)", async () => {
  for (const fail of [false, true]) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: "" } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      const A = await liveA();
      const h = hold(fail);
      opts.holdMemoWrites = h;
      const bp = direct(later(A));
      await until(() => memoPatches(calls) === 1, "B의 PATCH가 지연 중");
      const pp = post({ action: "claude-cap", value: 70 });
      await until(() => weekMemoIdleWaitersForTest() >= 1, "POST가 동기화 지점에 닿음");
      await spin();
      assert.equal(calls.filter(isCapWrite).length, 0, "지연 중 cap 저장 0");
      assert.equal(calls.filter(isDispatch).length, 0, "지연 중 dispatches 0");
      h.release();
      const r = await pp;
      assert.equal(r.status, 200);
      const j = (await r.json()) as PostJson;
      assert.equal(j.memo, "skipped");
      assert.equal(await bp, fail ? "failed" : "written");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(calls.some(isDispatch));
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  }
});

test("2.104.7 (g) 실시간 값이 없는 유효한 POST도 진행 중인 메모 쓰기가 끝나길 기다림(성공·실패, 토큰 없음·조회 실패)", async () => {
  for (const [env, liveOpt] of [[ENV, {}], [ENV_LIVE, { fail: true }]] as [Record<string, string>, LiveOpt][]) {
    for (const fail of [false, true]) {
      await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) }, [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: "" } }, env, async ({ post, calls, labels, opts }) => {
        const h = hold(fail);
        opts.holdMemoWrites = h;
        const bp = direct({ pct: 70, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) });
        await until(() => memoPatches(calls) === 1, "B의 PATCH가 지연 중");
        const pp = post({ action: "claude-cap", value: 70 });
        await until(() => weekMemoIdleWaitersForTest() >= 1, "POST가 동기화 지점에 닿음");
        await spin();
        assert.equal(calls.filter(isCapWrite).length, 0);
        assert.equal(calls.filter(isDispatch).length, 0);
        h.release();
        const r = await pp;
        assert.equal(r.status, 200);
        const j = (await r.json()) as PostJson;
        assert.equal(j.memo, "skipped");
        assert.equal(await bp, fail ? "failed" : "written");
        assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
        assert.ok(calls.some(isDispatch));
      }, liveOpt);
    }
  }
});

test("2.104.7 POST A 시작 → GET B 등록 → A 끝 → B 지연: B가 끝나기 전 cap 저장·깨우기 0", async () => {
  for (const fail of [false, true]) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: "" } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      const A = await liveA();
      const hA = hold();
      opts.holdMemoWrites = hA;
      const pp = post({ action: "claude-cap", value: 70 });
      await until(() => memoPatches(calls) === 1, "POST의 A 쓰기가 지연 중");
      const bp = direct(later(A)); // GET이 더 새 값 B를 등록(칸에서 대기)
      const hB = hold(fail);
      opts.holdMemoWrites = hB; // A가 끝난 뒤 시작하는 B는 지연
      hA.release();
      await until(() => memoPatches(calls) === 2, "B의 PATCH가 지연 중");
      await until(() => weekMemoIdleWaitersForTest() >= 1, "POST가 B를 기다리는 중");
      await spin();
      assert.equal(calls.filter(isCapWrite).length, 0, "B가 끝나기 전 cap 저장 0");
      assert.equal(calls.filter(isDispatch).length, 0, "B가 끝나기 전 깨우기 0");
      hB.release();
      const r = await pp;
      assert.equal(r.status, 200);
      const j = (await r.json()) as PostJson;
      assert.equal(j.memo, "written");
      assert.equal(await bp, fail ? "failed" : "written");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(calls.some(isDispatch));
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  }
});

test("2.104.7 (h) 쓰기 직전 재조회 실패 → memo failed·메모 쓰기 0·cap 저장·dispatches 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await liveA();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as PostJson;
    assert.equal(j.memo, "failed");
    assert.equal(calls.filter(isMemoWrite).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some(isDispatch));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoReads: true });
});

test("2.104.7 (i) 쓰기 직전 재조회에서 더 새 메모 발견 → memo skipped·메모 쓰기 0·문자열 보존·cap 저장·dispatches 진행", async () => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(60_000) });
  const labels0: Record<string, Record<string, string>> = {};
  await withRoute(labels0, ENV_LIVE, async ({ post, calls, labels }) => {
    await liveA();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as PostJson;
    assert.equal(j.memo, "skipped");
    assert.equal(calls.filter(isMemoWrite).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some(isDispatch));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { onHubMemoGet: (n) => { if (n === 2) (labels0[HUB_REPO] ??= {})[WEEKLY_MEMO_LABEL] = C; } }); // 최초 읽기 뒤 엔진이 더 새 값을 씀
});

test("2.104.7 (j) 같은 값 메모 쓰기가 계속 실패하면 POST 4번에도 PATCH 3번까지만, 4번째 memo failed·cap 저장·dispatches 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await liveA();
    const memos: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await post({ action: "claude-cap", value: 70 });
      assert.equal(r.status, 200);
      const j = (await r.json()) as PostJson;
      memos.push(j.memo);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    }
    assert.deepEqual(memos, ["failed", "failed", "failed", "failed"]);
    assert.equal(memoPatches(calls), 3, "첫 시도 포함 3번 상한");
    assert.equal(calls.filter(isDispatch).length, 4, "매번 엔진을 깨움");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 99 });
});
