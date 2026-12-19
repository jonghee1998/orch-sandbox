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

/**
 * 2.104.6 허브 메모 실패 흉내(테스트가 중간에 값을 바꿀 수 있게 객체를 참조로 넘긴다):
 * failMemoWrites=N → 허브 WEEKLY_MEMO_LABEL 라벨 PATCH·POST 처음 N번 500, failMemoReads → 어느 저장소든 WEEKLY_MEMO_LABEL 라벨 GET 500.
 * failMemoReads="timeout" → 허브 WEEKLY_MEMO_LABEL 라벨 첫 GET 한 번만 시간 초과(fetch 가 AbortError 로 reject), 그 뒤는 정상.
 */
/** holdMemoWrites: 허브 메모 라벨 PATCH·POST 응답을 gate 가 풀릴 때까지 미룬다(fail 이면 풀린 뒤 500). */
type FakeOpts = { failMemoWrites?: number; failMemoReads?: boolean | "timeout"; holdMemoWrites?: { gate: Promise<void>; fail?: boolean } };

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
    const isMemoLabel = !!lm && decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL;
    const memoCreate = rest === "/labels" && method === "POST" && (() => { try { return JSON.parse(String(init?.body)).name === WEEKLY_MEMO_LABEL; } catch { return false; } })();
    const isHubMemoWrite = repo === HUB_REPO && ((isMemoLabel && (method === "PATCH" || method === "POST")) || memoCreate);
    if (isHubMemoWrite && opts.holdMemoWrites) {
      const h = opts.holdMemoWrites;
      await h.gate;
      if (h.fail) return json(500, { message: "fake held memo write failure" });
    }
    if (isHubMemoWrite && (opts.failMemoWrites ?? 0) > 0) {
      opts.failMemoWrites = (opts.failMemoWrites ?? 0) - 1;
      return json(500, { message: "fake memo write failure" });
    }
    if (isMemoLabel && method === "GET" && opts.failMemoReads === "timeout" && repo === HUB_REPO) {
      opts.failMemoReads = false; // 첫 읽기만
      throw new DOMException("The operation timed out.", "TimeoutError");
    }
    if (isMemoLabel && method === "GET" && opts.failMemoReads === true) return json(500, { message: "fake memo read failure" });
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

// 2.104.6 재발 방지: GET 이 본 실시간 값을 허브 메모에 확실히 남긴다(실패하면 다음 GET 에서 다시, 더 새 허브 메모는 덮지 않음).
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`));
const hubMemoReads = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && c.method === "GET" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("2.104.6 GET: 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써 메모 = 실시간 값, 그 뒤 GET은 메모 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env); // 60초 캐시를 채워 GET 들이 같은 checkedAt 을 쓴다
    const g1 = await get();
    assert.equal(g1.weeklyLock.locked, true, "화면 값은 쓰기 실패와 상관없이 실시간 63%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기는 500");
    assert.equal(hubMemoWrites(calls).length, 1);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(g1.weeklyLock.reading!), "다음 GET 에서 다시 씀");
    const before = hubMemoWrites(calls).length;
    await get();
    assert.equal(hubMemoWrites(calls).length, before, "성공 뒤에는 쓰지 않음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 GET 동시 두 번(캐시 채움) → 허브 메모 PATCH 1회·POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const [a] = await Promise.all([get(), get()]);
    const w = hubMemoWrites(calls);
    assert.equal(w.filter((c) => c.method === "PATCH").length, 1);
    assert.equal(w.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a.weeklyLock.reading!));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: 이 프로세스가 A를 쓴 뒤 엔진이 바꾼 더 새 허브 메모 C는 GET 뒤에도 그대로", async () => {
  const reset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const g1 = await get();
    const A = g1.weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "lastIssued = A");
    const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: new Date(Date.parse(A.checkedAt) + 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 기록
    const before = hubMemoWrites(calls).length;
    await get(); // 같은 캐시 값(메모 읽기도 캐시)
    const reads = hubMemoReads(calls).length;
    await get("?fresh=1"); // 메모를 새로 읽음 → 더 새 C → newer: 쓰기 직전 재조회도 하지 않음
    assert.equal(hubMemoReads(calls).length, reads + 1, "메모 읽기 1회(상태 읽기)뿐, 쓰기 시도 없음");
    assert.equal(hubMemoWrites(calls).length, before, "허브 메모 쓰기 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: reset } });
});

test("2.104.6 GET: 허브 읽기 500이면 메모를 쓰지 않고, 낡은 캐시로 다시 시도해도 재조회가 더 새 C를 보존", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await claudeLive(process.env);
    const g1 = await get(); // 메모 읽기 500 → 메모 없음으로 보여도 쓰기 직전 재조회도 500 → 쓰지 않음
    assert.equal(g1.weeklyLock.reading?.pct, 63);
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    opts.failMemoReads = false;
    await get(); // 캐시에는 '메모 없음'이 남아 있어 다시 쓰려 하지만, 재조회가 더 새 C 를 보고 보존
    await get("?fresh=1"); // 새로 읽으면 C 가 더 새로움 → newer
    assert.equal(hubMemoWrites(calls).length, 0, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 63, resetsAt: reset } }, { failMemoReads: true });
});

test("2.104.6 GET: 첫 허브 메모 읽기가 시간 초과여도 화면은 실시간 값, 재조회가 더 새 C를 보고 PATCH·POST 0회", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await claudeLive(process.env);
    const g = await get(); // 상태 읽기(readWeeklyLock)의 허브 메모 GET 이 시간 초과 → 메모 없음처럼 보여 쓰려 함
    assert.equal(opts.failMemoReads, false, "첫 허브 메모 읽기가 시간 초과로 실패했음");
    assert.equal(g.weeklyLock.reading?.pct, 63, "화면 값은 200·실시간 값");
    assert.equal(hubMemoReads(calls).length, 2, "상태 읽기 1회 + 쓰기 직전 재조회 1회");
    assert.equal(hubMemoWrites(calls).length, 0, "재조회가 더 새 C 를 보고 보존 → PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 63, resetsAt: reset } }, { failMemoReads: "timeout" });
});

test("2.104.6 GET: A 쓰기 뒤 엔진 C(더 새·같은 값), A보다 새롭고 C보다 오래된 B → PATCH·POST 0회, C 그대로", async () => {
  const reset = inMs(2 * DAY);
  const live: LiveOpt = { live: { pct: 61, resetsAt: reset } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const A = (await get()).weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const C = weekMemo({ pct: 60, resetsAt: reset, checkedAt: new Date(Date.now() + 120_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새(+2분) 60% 기록
    await sleep(5);
    live.live = { pct: 60, resetsAt: reset };
    await claudeLive(process.env, true); // 실시간 B(60%): A 보다 새롭고 C 보다 오래됨
    const before = hubMemoWrites(calls).length;
    const b1 = await get(); // 메모 읽기 캐시(A 이전) → 쓰려 하지만 재조회가 더 새 C 보존
    const B = b1.weeklyLock.reading!;
    assert.ok(Date.parse(B.checkedAt) > Date.parse(A.checkedAt) && B.pct === 60);
    const reads = hubMemoReads(calls).length;
    await get("?fresh=1"); // 메모 C 가 더 새로움 → 값이 같아도 newer(쓰기 시도 없음)
    assert.equal(hubMemoReads(calls).length, reads + 1, "메모 읽기 1회(상태 읽기)뿐, 쓰기 직전 재조회 없음");
    assert.equal(hubMemoWrites(calls).length, before, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
  }, live);
});

test("2.104.6 GET: 쓰기 토큰 없으면 메모 쓰기 호출 0회, 화면 값은 실시간 값", async () => {
  await withRoute({}, { ...ENV_LIVE, ORCH_GITHUB_TOKEN: undefined, GITHUB_READ_TOKEN: "ghp_read_only" }, async ({ get, calls }) => {
    const g = await get();
    assert.equal(g.weeklyLock.reading?.pct, 63);
    assert.equal(g.weeklyLock.locked, true);
    assert.equal(githubWrites(calls).length, 0);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

// 2.104.6 재발 방지: POST claude-cap 은 엔진을 깨우기 전에 실시간 값 메모부터 맞추고, 진행 중인 최신 메모 쓰기가 끝나길 기다린다.
const memoLabelPath = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const hubMemoLabelWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === memoLabelPath) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body ?? "{}").name === WEEKLY_MEMO_LABEL)));
const hubCapWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}`) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body ?? "{}").name === WEEKLY_CAP_LABEL)));
const dispatchCalls = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path === `/repos/${REPO}/actions/workflows/orchestrator.yml/dispatches`);
type CapRes = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };
const capBody = async (r: Response) => (await r.json()) as CapRes;
const deferred = () => { let release!: () => void; const gate = new Promise<void>((res) => { release = res; }); return { gate, release }; };
const waitFor = async (cond: () => boolean) => { for (let i = 0; i < 2000 && !cond(); i++) await sleep(1); assert.ok(cond(), "waitFor 시간 초과"); };
/** 이벤트 루프를 충분히 돌려 보낸다(Promise 한 번 더 기다리는 것 포함). */
const settle = async () => { await Promise.resolve(); await sleep(30); await Promise.resolve(); };
const liveCall = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && c.method === "GET" && c.path === `/repos/${REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`).length;

test("2.104.6 POST claude-cap (a) 메모 없음+실시간만 유효 → 메모 먼저 쓰고 written", async () => {
  const liveReset = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const l = await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = await capBody(r);
    assert.equal(j.memo, "written");
    assert.equal(j.stored, `70@${liveReset}`);
    const reading = { pct: 63, resetsAt: liveReset, checkedAt: (l as { checkedAt: string }).checkedAt };
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(reading));
    const memoIdx = calls.indexOf(hubMemoLabelWrites(calls)[0]);
    const capIdx = calls.indexOf(hubCapWrites(calls)[0]);
    const dispIdx = calls.indexOf(dispatchCalls(calls)[0]);
    assert.ok(memoIdx >= 0 && capIdx >= 0 && dispIdx >= 0);
    assert.ok(memoIdx < dispIdx, "메모 쓰기가 첫 dispatch 보다 앞");
    assert.ok(memoIdx < capIdx, "메모 쓰기가 허브 cap 저장보다 앞");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 63, resetsAt: liveReset } });
});

test("2.104.6 POST claude-cap (b) 메모가 더 새로우면 skipped·쓰기 0회", async () => {
  const memoReset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: memoReset, checkedAt: inMs(60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal((await capBody(r)).memo, "skipped");
    assert.equal(hubMemoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST claude-cap (c) 실시간 resetsAt 지남 → skipped·쓰기 0회", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal((await capBody(r)).memo, "skipped");
    assert.equal(hubMemoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST claude-cap (d) 메모 쓰기 실패여도 200·failed, cap 저장·깨우기 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = await capBody(r);
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchCalls(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 POST claude-cap (e) GET이 쓴 뒤 메모 읽기 실패 → already·재쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    await claudeLive(process.env);
    await get();
    const wrote = labels[HUB_REPO][WEEKLY_MEMO_LABEL];
    assert.ok(wrote, "GET 이 허브 메모를 씀");
    const before = hubMemoLabelWrites(calls).length;
    assert.ok(before >= 1);
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = await capBody(r);
    assert.equal(j.memo, "already");
    assert.equal(hubMemoLabelWrites(calls).length, before, "이 POST 동안 허브 메모 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], wrote);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchCalls(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST claude-cap 재조회가 더 새 메모를 발견 → skipped·문자열 보존", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 }); // 최초 조회의 허브 메모 읽기는 시간 초과 → 메모 없음처럼 보임
    assert.equal(opts.failMemoReads, false, "최초 허브 메모 읽기가 시간 초과로 실패했음");
    assert.equal(r.status, 200);
    const j = await capBody(r);
    assert.equal(j.memo, "skipped");
    assert.equal(hubMemoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "기존 문자열 그대로");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchCalls(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: reset } }, { failMemoReads: "timeout" });
});

test("2.104.6 POST claude-cap 재조회 실패 → failed·메모 쓰기 0회", async () => {
  const reset = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt: reset, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = await capBody(r);
    assert.equal(j.memo, "failed");
    assert.equal(hubMemoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatchCalls(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: reset } }, { failMemoReads: true });
});

/** 더 새 값 B 의 허브 메모 쓰기를 지연시켜 두고(PATCH 가 허브에 닿을 때까지 기다림) 반환한다. */
async function startHeldWrite(r: WeekReading, calls: Call[], opts: FakeOpts, fail: boolean) {
  const hold = { ...deferred(), fail };
  opts.holdMemoWrites = hold;
  const before = hubMemoLabelWrites(calls).length;
  const p = syncWeekMemo(r, (x, ctx) => writeWeekMemo(x, process.env, undefined, ctx));
  await waitFor(() => hubMemoLabelWrites(calls).length > before);
  return { hold, p };
}

/** POST 를 시작해 본문 파싱·조회(허브 메모 읽기)가 끝나 동기화 지점에 닿을 때까지 기다린다. */
async function startPost(post: (b: unknown) => Promise<Response>, calls: Call[]) {
  const reads = liveCall(calls);
  const p = post({ action: "claude-cap", value: 70 });
  await waitFor(() => liveCall(calls) > reads);
  await settle();
  return { p }; // async 함수가 Promise 를 그대로 돌려주면 끝까지 기다리게 되므로 감싸서 돌려준다
}

for (const fail of [false, true]) {
  test(`2.104.6 POST claude-cap (f) 진행 중인 더 새 쓰기가 끝날 때까지 cap 저장·깨우기를 미룸 — B 쓰기 ${fail ? "500 실패" : "성공"}`, async () => {
    const reset = inMs(2 * DAY);
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      const a = (await claudeLive(process.env)) as { checkedAt: string };
      const B = { pct: 64, resetsAt: reset, checkedAt: new Date(Date.parse(a.checkedAt) + 1000).toISOString() };
      const { hold, p } = await startHeldWrite(B, calls, opts, fail);
      const postP = (await startPost((b) => post(b), calls)).p;
      let done = false;
      void postP.then(() => { done = true; });
      await settle();
      assert.equal(hubCapWrites(calls).length, 0, "지연 해제 전 허브 cap 쓰기 0회");
      assert.equal(dispatchCalls(calls).length, 0, "지연 해제 전 dispatches 0회");
      assert.equal(done, false);
      hold.release();
      await p;
      const r = await postP;
      assert.equal(r.status, 200);
      const j = await capBody(r);
      assert.equal(j.memo, "skipped");
      assert.equal(hubCapWrites(calls).length >= 1, true);
      assert.ok(dispatchCalls(calls).length >= 1);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      if (!fail) assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B), "B 가 메모에 남음(낡은 A 가 덮지 않음)");
    }, { live: { pct: 63, resetsAt: reset } });
  });
}

for (const [name, env, liveOpt] of [
  ["조회 실패", ENV_LIVE, { fail: true }],
  ["토큰 없음", ENV, {}],
] as [string, Record<string, string | undefined>, LiveOpt][]) {
  for (const fail of [false, true]) {
    test(`2.104.6 POST claude-cap (g) 실시간 값 없는 POST도 진행 중 쓰기를 기다림 — ${name}, B 쓰기 ${fail ? "500 실패" : "성공"}`, async () => {
      const reset = inMs(3 * DAY);
      const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
      await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, env, async ({ post, calls, labels, opts }) => {
        const B = { pct: 65, resetsAt: reset, checkedAt: new Date().toISOString() };
        const { hold, p } = await startHeldWrite(B, calls, opts, fail);
        const postP = (await startPost((b) => post(b), calls)).p;
        let done = false;
        void postP.then(() => { done = true; });
        await settle();
        assert.equal(hubCapWrites(calls).length, 0, "지연 해제 전 허브 cap 쓰기 0회");
        assert.equal(dispatchCalls(calls).length, 0, "지연 해제 전 dispatches 0회");
        assert.equal(done, false);
        hold.release();
        await p;
        const r = await postP;
        assert.equal(r.status, 200);
        const j = await capBody(r);
        assert.equal(j.memo, "skipped");
        assert.equal(j.stored, `70@${reset}`);
        assert.ok(hubCapWrites(calls).length >= 1);
        assert.ok(dispatchCalls(calls).length >= 1);
        assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      }, liveOpt);
    });
  }
}

// 앞 쓰기가 끝난 뒤 POST 가 이어 달리기 전 0·1번 await 사이에 B 가 등록되는 경우(그보다 늦으면 POST 가 이미 마지막 확인을 마친 뒤라 기다릴 대상이 아님)
for (const ticks of [0, 1]) {
  test(`2.104.6 POST claude-cap: 기다림이 끝난 직후 등록된 새 쓰기도 기다림 — 앞 쓰기 끝난 뒤 await ${ticks}번 뒤 B 등록`, async () => {
    const reset = inMs(2 * DAY);
    // 허브 메모 라벨이 이미 있어야 PATCH 가 바로 성공한다(404 → POST 로 한 번 더 가지 않음)
    const old = weekMemo({ pct: 10, resetsAt: reset, checkedAt: inMs(-3600_000) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, calls, opts }) => {
      const a = (await claudeLive(process.env)) as { checkedAt: string };
      const t0 = Date.parse(a.checkedAt);
      const first = await startHeldWrite({ pct: 64, resetsAt: reset, checkedAt: new Date(t0 + 1000).toISOString() }, calls, opts, false);
      const postP = (await startPost((b) => post(b), calls)).p; // POST A 시작
      let done = false;
      void postP.then(() => { done = true; });
      const second = deferred();
      opts.holdMemoWrites = { gate: second.gate }; // 앞 쓰기가 풀린 뒤 시작하는 쓰기는 다시 지연
      first.hold.release();
      await first.p; // A 의 앞 쓰기 끝
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      const before = hubMemoLabelWrites(calls).length;
      assert.equal(hubCapWrites(calls).length, 0, "B 등록 시점에 POST 는 아직 cap 저장을 시작하지 않음");
      const p2 = syncWeekMemo({ pct: 66, resetsAt: reset, checkedAt: new Date(t0 + 2000).toISOString() }, (x, ctx) => writeWeekMemo(x, process.env, undefined, ctx)); // GET B 등록
      await waitFor(() => hubMemoLabelWrites(calls).length > before);
      await settle();
      assert.equal(hubCapWrites(calls).length, 0, "B 가 끝나기 전 cap 저장 0회");
      assert.equal(dispatchCalls(calls).length, 0, "B 가 끝나기 전 엔진 깨우기 0회");
      assert.equal(done, false);
      second.release();
      await p2;
      assert.equal((await postP).status, 200);
      assert.ok(hubCapWrites(calls).length >= 1);
      assert.ok(dispatchCalls(calls).length >= 1);
    }, { live: { pct: 63, resetsAt: reset } });
  });
}

test("2.104.6 POST claude-cap 순서 B→A: 더 새 쓰기가 먼저 진행 중이면 끝나기 전 cap 저장·깨우기 0회", async () => {
  const reset = inMs(2 * DAY);
  // B→A: 더 새 쓰기 B 가 먼저 진행 중, 그 뒤 POST(낡은 A)
  await withRoute({}, ENV_LIVE, async ({ post, calls, opts }) => {
    const a = (await claudeLive(process.env)) as { checkedAt: string };
    const { hold, p } = await startHeldWrite({ pct: 64, resetsAt: reset, checkedAt: new Date(Date.parse(a.checkedAt) + 1000).toISOString() }, calls, opts, false);
    const postP = (await startPost((b) => post(b), calls)).p;
    await settle();
    assert.equal(hubCapWrites(calls).length + dispatchCalls(calls).length, 0);
    hold.release();
    await p;
    assert.equal((await postP).status, 200);
    assert.ok(hubCapWrites(calls).length >= 1 && dispatchCalls(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: reset } });
});

// POST A 시작 → GET B 등록 → A 끝 → B 지연: A 와 B 는 서로 다른 게이트. A 만 풀어도 B 가 끝나기 전엔 cap 저장·깨우기 0회.
for (const fail of [false, true]) {
  test(`2.104.6 POST claude-cap A→B: A 해제 뒤에도 B 쓰기가 끝나기 전 cap 저장·깨우기 0회 — B 쓰기 ${fail ? "500 실패" : "성공"}`, async () => {
    const reset = inMs(2 * DAY);
    // 허브 메모 라벨이 이미 있어야 PATCH 한 번으로 끝난다(404 → POST 로 두 번째 호출이 생기지 않음)
    const old = weekMemo({ pct: 10, resetsAt: reset, checkedAt: inMs(-3600_000) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      const a = (await claudeLive(process.env)) as { checkedAt: string };
      const gateA = deferred();
      opts.holdMemoWrites = { gate: gateA.gate };
      const postP = post({ action: "claude-cap", value: 70 });
      await waitFor(() => hubMemoLabelWrites(calls).length > 0); // POST 자신의 메모 쓰기(A)가 허브에 닿아 지연 중
      let done = false;
      void postP.then(() => { done = true; });
      // GET B 등록: 더 새 확인 시각. 이 쓰기는 별도 게이트(gateB)에서 지연된다 — A 의 요청은 이미 gateA 를 잡고 있다.
      const gateB = { ...deferred(), fail };
      opts.holdMemoWrites = gateB;
      const B = { pct: 64, resetsAt: reset, checkedAt: new Date(Date.parse(a.checkedAt) + 1000).toISOString() };
      const p2 = syncWeekMemo(B, (x, ctx) => writeWeekMemo(x, process.env, undefined, ctx));
      await settle();
      assert.equal(hubCapWrites(calls).length + dispatchCalls(calls).length, 0, "A 가 끝나기 전 0회");
      const writesBeforeB = hubMemoLabelWrites(calls).length;
      gateA.release(); // A 만 푼다
      await waitFor(() => hubMemoLabelWrites(calls).length > writesBeforeB); // B 의 쓰기가 허브에 닿아 gateB 에서 지연 중
      await settle();
      assert.equal(hubCapWrites(calls).length, 0, "A 끝난 뒤에도 B 가 끝나기 전 허브 cap 쓰기 0회");
      assert.equal(dispatchCalls(calls).length, 0, "A 끝난 뒤에도 B 가 끝나기 전 dispatches 0회");
      assert.equal(done, false, "B 가 끝나기 전 POST 는 끝나지 않음");
      gateB.release();
      await p2;
      const r = await postP;
      assert.equal(r.status, 200);
      assert.ok(hubCapWrites(calls).length >= 1);
      assert.ok(dispatchCalls(calls).length >= 1);
      const j = await capBody(r);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(["written", "skipped"].includes(j.memo));
    }, { live: { pct: 63, resetsAt: reset } });
  });
}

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
