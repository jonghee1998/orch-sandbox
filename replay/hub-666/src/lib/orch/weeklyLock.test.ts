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
import { resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest } from "./weekMemoSync";
import { writeWeekMemo } from "./github";
import { readWeeklyLockCached } from "./repoCache";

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
 * 2.104.6 메모 쓰기·읽기 실패 흉내(참조로 넘겨 테스트가 중간에 바꿀 수 있음, 쓸 때마다 남은 횟수가 줄어듦).
 *   failMemoWrites=N : 허브(HUB_REPO)의 WEEKLY_MEMO_LABEL 라벨 PATCH·POST 처음 N번을 500으로
 *   failMemoReads    : true면 어느 저장소든 WEEKLY_MEMO_LABEL 라벨 GET을 500으로, 숫자 N이면 처음 N번만
 */
type FakeOpts = {
  failMemoWrites?: number;
  failMemoReads?: boolean | number;
  /** 2.104.7 허브 메모 라벨 PATCH·POST 응답을 wait가 풀릴 때까지 미룬다(fail이면 풀린 뒤 500). 호출 때 읽으므로 테스트가 중간에 바꿀 수 있음. */
  holdMemoWrites?: { wait: Promise<void>; fail?: boolean } | null;
};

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
      if (method === "GET" && name === WEEKLY_MEMO_LABEL && opts.failMemoReads) {
        if (typeof opts.failMemoReads === "number") opts.failMemoReads--;
        return json(500, {});
      }
      if (method === "PATCH" && repo === HUB_REPO && name === WEEKLY_MEMO_LABEL && opts.holdMemoWrites) {
        const h = opts.holdMemoWrites;
        await h.wait;
        if (h.fail) return json(500, {});
      }
      if (method === "PATCH" && repo === HUB_REPO && name === WEEKLY_MEMO_LABEL && (opts.failMemoWrites ?? 0) > 0) { opts.failMemoWrites!--; return json(500, {}); }
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST") {
      const b = JSON.parse(String(init!.body));
      if (repo === HUB_REPO && b.name === WEEKLY_MEMO_LABEL && opts.holdMemoWrites) {
        const h = opts.holdMemoWrites;
        await h.wait;
        if (h.fail) return json(500, {});
      }
      if (repo === HUB_REPO && b.name === WEEKLY_MEMO_LABEL && (opts.failMemoWrites ?? 0) > 0) { opts.failMemoWrites!--; return json(500, {}); }
      (labels[repo] ??= {})[b.name] = b.description;
      return json(201, {});
    }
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

// 2.104.6 재발 방지: GET이 본 실시간 값을 허브 메모에 확실히 남기되(실패하면 다음 GET에서 다시), 동시 GET은 한 번만 쓰고,
// 엔진이 남긴 더 새 허브 메모는 덮지 않는다.
const MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

test("2.104.6 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써 메모 = 실시간 값, 그 뒤 GET은 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await claudeLive(process.env); // 60초 캐시를 미리 채워 이어지는 GET들이 같은 checkedAt을 씀
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 50%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기 500 → 허브 메모 없음");
    assert.equal(opts.failMemoWrites, 0);
    const second = await get();
    const live = second.weeklyLock.reading!;
    assert.equal(live.pct, 63);
    assert.equal(live.checkedAt, first.weeklyLock.reading!.checkedAt, "같은 60초 캐시 값");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const n = hubMemoWrites(calls).length;
    const third = await get();
    assert.equal(hubMemoWrites(calls).length, n, "성공한 뒤에는 다시 쓰지 않음");
    assert.equal(third.weeklyLock.locked, true);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 캐시 채운 뒤 동시 GET 두 번 → 허브 메모 PATCH 1회·POST /labels 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const [a, b] = await Promise.all([get(), get()]);
    assert.equal(calls.filter((c) => c.method === "PATCH" && c.path === MEMO_PATH).length, 1);
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.deepEqual(a.weeklyLock.reading, b.weeklyLock.reading);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a.weeklyLock.reading!));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 이 프로세스가 A를 쓴 뒤 엔진이 더 새 C로 바꾸면 GET 뒤에도 C 그대로, 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const a = (await get()).weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a), "첫 GET이 A를 씀");
    const C = weekMemo({ pct: 80, resetsAt: a.resetsAt, checkedAt: new Date(Date.parse(a.checkedAt) + 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 기록
    const n = hubMemoWrites(calls).length;
    await get(); // 주간 캐시(낡음) 그대로
    const fresh = await get("?fresh=1"); // C를 읽음 → newer
    assert.equal(hubMemoWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(fresh.weeklyLock.reading!.pct, 80, "화면은 더 새 C");
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 A 쓰기 뒤 엔진 C(더 새), C보다 오래된 B(같은 값) → PATCH·POST 0회, C 그대로", async () => {
  const resetsAt = inMs(2 * DAY);
  const opt: LiveOpt = { live: { pct: 61, resetsAt } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const a = (await get()).weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    const C = weekMemo({ pct: 60, resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    await sleep(5);
    opt.live = { pct: 60, resetsAt }; // B: A보다 새롭고 C보다 오래된 같은 값
    resetLiveCacheForTest();
    await claudeLive(process.env);
    const n = hubMemoWrites(calls).length;
    const g1 = await get(); // 낡은 주간 캐시(메모 없음) → 쓰기 직전 재조회가 C를 봄
    assert.ok(Date.parse(g1.weeklyLock.reading!.checkedAt) > Date.parse(a.checkedAt));
    await get("?fresh=1"); // C가 보임 → newer
    assert.equal(hubMemoWrites(calls).length, n, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, opt);
});

test("2.104.6 저장소 메모 C가 실시간 B보다 새로우면 값이 같아도 newer → 허브 쓰기 0회", async () => {
  const resetsAt = inMs(2 * DAY);
  const opt: LiveOpt = { live: { pct: 61, resetsAt } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    const a = (await get()).weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a), "허브에 A");
    await sleep(5);
    opt.live = { pct: 60, resetsAt };
    resetLiveCacheForTest();
    await claudeLive(process.env); // B(60%)
    (labels[REPO] ??= {})[WEEKLY_MEMO_LABEL] = weekMemo({ pct: 60, resetsAt, checkedAt: inMs(2 * 60_000) }); // 엔진이 저장소 메모에 더 새 C(같은 값)
    const n = hubMemoWrites(calls).length;
    await get("?fresh=1");
    assert.equal(hubMemoWrites(calls).length, n, "더 새 메모가 있으면 같은 값이어도 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
  }, opt);
});

test("2.104.6 skip=same이어도 이 프로세스가 다른 값 A를 썼으면 허브 메모를 B로 맞춤", async () => {
  const resetsAt = inMs(2 * DAY);
  const opt: LiveOpt = { live: { pct: 61, resetsAt } };
  await withRoute({}, ENV_LIVE, async ({ get, labels }) => {
    await claudeLive(process.env);
    const a = (await get()).weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a), "허브에 A(61%)");
    // 저장소 메모 60%: A보다 새롭고 B보다 오래됨 → 가장 새 기록이 B와 같은 값(same)
    (labels[REPO] ??= {})[WEEKLY_MEMO_LABEL] = weekMemo({ pct: 60, resetsAt, checkedAt: new Date(Date.parse(a.checkedAt) + 1).toISOString() });
    await sleep(5);
    opt.live = { pct: 60, resetsAt };
    resetLiveCacheForTest();
    await claudeLive(process.env);
    const b = (await get("?fresh=1")).weeklyLock.reading!;
    assert.equal(b.pct, 60);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(b), "허브 메모가 A로 남지 않음");
  }, opt);
});

test("2.104.6 첫 허브 읽기 500 → 쓰기 직전 재조회로 더 새 C 보존, 재조회도 500이면 쓰기 0회", async () => {
  const C = memoOf(2 * DAY, 2 * 60_000, 80);
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await claudeLive(process.env);
    const g1 = await get(); // 허브·시험장·저장소 메모 GET 3번 모두 500 → 주간 기록 없음
    assert.equal(opts.failMemoReads, 0);
    assert.equal(g1.weeklyLock.reading!.pct, 60, "화면은 실시간 값");
    assert.equal(hubMemoWrites(calls).length, 0, "재조회가 더 새 C를 봐서 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    opts.failMemoReads = true; // 이제 재조회도 실패
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "확인 불능이면 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } }, { failMemoReads: 3 });
});

test("2.104.6 낡은 주간 캐시(메모 없음)인데 허브에 더 새 C → 쓰기 0회, C 그대로", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await claudeLive(process.env);
    await readWeeklyLockCached([REPO], process.env); // 메모 없는 주간 기록이 60초 캐시에 남음
    const C = memoOf(2 * DAY, 2 * 60_000, 80);
    (labels[HUB_REPO] ??= {})[WEEKLY_MEMO_LABEL] = C;
    const g = await get();
    assert.equal(g.weeklyLock.reading!.pct, 60, "캐시는 낡아 화면은 실시간 값");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } });
});

// ---------------------------------------------------------------- 2.104.7(상황판 2.104.6 2단계) POST claude-cap: 엔진 깨우기 전에 메모부터
type H = Parameters<Parameters<typeof withRoute>[2]>[0];
const CAP_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
const isHub = (c: Call) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST");
const memoLabelWrites = (calls: Call[]) => calls.filter((c) => isHub(c) && ((c.method === "PATCH" && c.path === MEMO_PATH) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && !!c.body?.includes(WEEKLY_MEMO_LABEL))));
// cap 쓰기 시도 = PATCH 한 번(라벨이 없으면 이어서 POST /labels로 만들지만 같은 한 번의 저장이라 세지 않음)
const capLabelWrites = (calls: Call[]) => calls.filter((c) => isHub(c) && c.method === "PATCH" && c.path === CAP_PATH);
const dispatches = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches"));
const capReads = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === CAP_PATH).length;
function hold(fail = false) {
  let release!: () => void;
  const wait = new Promise<void>((r) => { release = r; });
  return { wait, fail, release };
}
async function waitFor(cond: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) { if (cond()) return; await sleep(1); }
  assert.fail(`시간 안에 ${what} 되지 않음`);
}
const syncWrite = (x: WeekReading, ctx: { stillCurrent: () => boolean }) => writeWeekMemo(x, process.env, undefined, { stillCurrent: ctx.stillCurrent });
type PostJson = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };

/** POST가 본문·조회를 끝내 동기화 지점에 닿고(허브 cap 읽기 시작 + 이벤트 루프 여러 바퀴) 나서도 cap 쓰기·dispatches가 0회인지 */
async function assertBlocked(h: H, capReadsBefore: number) {
  await waitFor(() => capReads(h.calls) > capReadsBefore, "POST가 주간 기록 조회에 닿음");
  await sleep(30);
  await Promise.resolve();
  assert.equal(capLabelWrites(h.calls).length, 0, "cap 쓰기 0회");
  assert.equal(dispatches(h.calls).length, 0, "dispatches 0회");
}

test("2.104.7 (a) 실시간만 유효 → 메모 쓰기가 dispatches·cap 저장보다 먼저, memo written", async () => {
  const resetsAt = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as PostJson;
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo({ pct: 63, resetsAt: live!.sevenDay!.resetsAt!, checkedAt: live!.checkedAt }));
    const memoAt = calls.findIndex((c) => memoLabelWrites([c]).length === 1);
    const capAt = calls.findIndex((c) => capLabelWrites([c]).length === 1);
    const dispAt = calls.findIndex((c) => dispatches([c]).length === 1);
    assert.ok(memoAt >= 0 && capAt >= 0 && dispAt >= 0);
    assert.ok(memoAt < dispAt, "메모 → dispatches");
    assert.ok(memoAt < capAt, "메모 → cap 저장");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 63, resetsAt } });
});

test("2.104.7 (b) 메모가 실시간보다 새로우면 memo skipped·메모 쓰기 0회", async () => {
  const memo = memoOf(3 * DAY, 60_000);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as PostJson).memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.equal(capLabelWrites(calls).length, 1);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.7 (c) 실시간 resetsAt 지남+유효 메모 → memo skipped·메모 쓰기 0회", async () => {
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, ENV_LIVE, async ({ post, calls }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as PostJson).memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.7 (d) 메모 쓰기 실패 → 200·memo failed·cap 저장·dispatches", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as PostJson;
    assert.equal(j.memo, "failed");
    assert.equal(j.ok, true);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
    assert.ok(dispatches(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.7 (e) GET이 쓴 뒤 메모 읽기 실패 → memo already, 메모 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    await claudeLive(process.env);
    const g = (await get()).weeklyLock.reading!;
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(g), "GET이 허브 메모를 씀");
    opts.failMemoReads = true;
    const n = hubMemoWrites(calls).length;
    const m = memoLabelWrites(calls).length;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as PostJson;
    assert.equal(j.memo, "already");
    assert.equal(memoLabelWrites(calls).length, m, "메모 라벨 PATCH·POST 늘지 않음");
    const added = hubMemoWrites(calls).slice(n);
    assert.ok(added.length >= 1 && added.every((c) => c.path === CAP_PATH || !!c.body?.includes(WEEKLY_CAP_LABEL)), "이번 POST의 허브 쓰기는 cap뿐");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.7 (f) 진행 중인 더 새 쓰기를 기다린 뒤 cap 저장(성공·실패)", async () => {
  for (const fail of [false, true]) {
    const resetsAt = inMs(2 * DAY);
    await withRoute({}, ENV_LIVE, async (h) => {
      await claudeLive(process.env); // 값 A (캐시)
      const hd = hold(fail);
      h.opts.holdMemoWrites = hd;
      const B = { pct: 70, resetsAt, checkedAt: inMs(60_000) }; // A보다 새 확인 시각
      const bP = syncWeekMemo(B, syncWrite);
      await waitFor(() => memoLabelWrites(h.calls).length === 1, "B의 메모 쓰기가 시작됨");
      const before = capReads(h.calls);
      const postP = h.post({ action: "claude-cap", value: 70 });
      await assertBlocked(h, before);
      hd.release();
      const r = await postP;
      assert.equal(r.status, 200);
      const j = (await r.json()) as PostJson;
      assert.equal(j.memo, "skipped", "낡은 A는 쓰지 않음");
      assert.equal(await bP, fail ? "failed" : "written");
      assert.equal(capLabelWrites(h.calls).length, 1);
      assert.ok(dispatches(h.calls).length >= 1);
      assert.equal(h.labels[HUB_REPO][WEEKLY_MEMO_LABEL], fail ? undefined : weekMemo(B), "A가 B를 덮지 않음");
    }, { live: { pct: 63, resetsAt } });
  }
});

test("2.104.7 (g) 실시간 값 없는 POST도 진행 중 메모 쓰기가 끝난 뒤 cap 저장", async () => {
  const cases: [Record<string, string | undefined>, LiveOpt][] = [[ENV, {}], [ENV_LIVE, { fail: true }]];
  for (const [env, liveOpt] of cases) for (const fail of [false, true]) {
    const resetsAt = inMs(3 * DAY);
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, env, async (h) => {
      const hd = hold(fail);
      h.opts.holdMemoWrites = hd;
      const bP = syncWeekMemo({ pct: 40, resetsAt, checkedAt: inMs(0) }, syncWrite);
      await waitFor(() => memoLabelWrites(h.calls).length === 1, "B의 메모 쓰기가 시작됨");
      const before = capReads(h.calls);
      const postP = h.post({ action: "claude-cap", value: 70 });
      await assertBlocked(h, before);
      hd.release();
      const r = await postP;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as PostJson).memo, "skipped");
      assert.equal(await bP, fail ? "failed" : "written");
      assert.equal(capLabelWrites(h.calls).length, 1);
      assert.ok(dispatches(h.calls).length >= 1);
    }, liveOpt);
  }
});

test("2.104.7 POST A 대기 중 GET B 등록 → A 끝 → B 지연: B가 끝나기 전 cap 저장 0회", async () => {
  for (const fail of [false, true]) {
    const resetsAt = inMs(2 * DAY);
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: "" } }, ENV_LIVE, async (h) => {
      await claudeLive(process.env); // 값 A
      const h1 = hold();
      h.opts.holdMemoWrites = h1;
      const before = capReads(h.calls);
      const postP = h.post({ action: "claude-cap", value: 70 }); // A를 씀(지연 중)
      await waitFor(() => memoLabelWrites(h.calls).length === 1, "A의 메모 쓰기가 시작됨");
      await waitFor(() => capReads(h.calls) > before, "POST 조회 끝");
      await sleep(5);
      resetLiveCacheForTest();
      const aT = weekMemoSyncStateForTest().checkedAt!;
      const getP = h.get(); // 더 새 값 B를 등록(사슬 뒤에 줄 섬)
      await waitFor(() => weekMemoSyncStateForTest().checkedAt !== aT, "GET의 B가 등록됨");
      const h2 = hold(fail); // A가 끝나면 B의 쓰기가 지연되게
      h.opts.holdMemoWrites = h2;
      h1.release();
      await waitFor(() => memoLabelWrites(h.calls).length === 2, "B의 메모 쓰기가 시작됨");
      await sleep(30);
      assert.equal(capLabelWrites(h.calls).length, 0, "B가 끝나기 전 cap 쓰기 0회");
      assert.equal(dispatches(h.calls).length, 0, "B가 끝나기 전 dispatches 0회");
      h2.release();
      const r = await postP;
      await getP;
      assert.equal(r.status, 200);
      assert.equal(capLabelWrites(h.calls).length, 1);
      assert.ok(dispatches(h.calls).length >= 1);
    }, { live: { pct: 63, resetsAt } });
  }
});

test("2.104.7 대기 중 사슬에 더 새 쓰기가 붙어도(B 등록) B가 끝날 때까지 기다림", async () => {
  const resetsAt = inMs(3 * DAY);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) }, [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: "" } }, ENV, async (h) => {
    const h1 = hold();
    h.opts.holdMemoWrites = h1;
    const xP = syncWeekMemo({ pct: 40, resetsAt, checkedAt: inMs(0) }, syncWrite);
    await waitFor(() => memoLabelWrites(h.calls).length === 1, "X의 메모 쓰기가 시작됨");
    const before = capReads(h.calls);
    const postP = h.post({ action: "claude-cap", value: 70 }); // 실시간 없음 → idle 대기
    await assertBlocked(h, before);
    const bP = syncWeekMemo({ pct: 41, resetsAt, checkedAt: inMs(1000) }, syncWrite); // 기다리는 동안 더 새 쓰기가 붙음
    const h2 = hold();
    h.opts.holdMemoWrites = h2;
    h1.release();
    await waitFor(() => memoLabelWrites(h.calls).length === 2, "B의 메모 쓰기가 시작됨");
    await sleep(30);
    assert.equal(capLabelWrites(h.calls).length, 0, "B 지연 중 cap 쓰기 0회");
    assert.equal(dispatches(h.calls).length, 0);
    h2.release();
    assert.equal((await postP).status, 200);
    assert.equal(await xP, "written");
    assert.equal(await bP, "written");
    assert.equal(capLabelWrites(h.calls).length, 1);
  });
});

test("2.104.7 대기 종료와 cap 저장 사이(마이크로태스크 틈)에 B가 등록돼도 B가 끝난 뒤 cap 저장", async () => {
  for (const fail of [false, true]) for (let delay = 0; delay <= 8; delay++) {
    const resetsAt = inMs(3 * DAY);
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) }, [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: "" } }, ENV, async (h) => {
      const h1 = hold();
      h.opts.holdMemoWrites = h1;
      const xP = syncWeekMemo({ pct: 40, resetsAt, checkedAt: inMs(0) }, syncWrite);
      await waitFor(() => memoLabelWrites(h.calls).length === 1, "X의 메모 쓰기가 시작됨");
      const before = capReads(h.calls);
      const postP = h.post({ action: "claude-cap", value: 70 }); // 실시간 없음 → idle 대기
      await assertBlocked(h, before);
      const h2 = hold(fail);
      let bP: Promise<unknown> | null = null;
      let capBeforeB = -1;
      // X 사슬이 끝난 직후 delay틱 뒤(대기 코드가 재개되기 전후 어느 틈이든)에 더 새 쓰기 B를 등록
      void xP.then(async () => {
        for (let i = 0; i < delay; i++) await Promise.resolve();
        capBeforeB = capLabelWrites(h.calls).length;
        h.opts.holdMemoWrites = h2;
        bP = syncWeekMemo({ pct: 41, resetsAt, checkedAt: inMs(1000) }, syncWrite);
      });
      h1.release();
      await waitFor(() => bP !== null, "B가 등록됨");
      if (capBeforeB === 0) {
        await waitFor(() => memoLabelWrites(h.calls).length === 2, "B의 메모 쓰기가 시작됨");
        await sleep(20);
        assert.equal(capLabelWrites(h.calls).length, 0, `delay ${delay}: B 지연 중 cap 쓰기 0회`);
        assert.equal(dispatches(h.calls).length, 0, `delay ${delay}: B 지연 중 dispatches 0회`);
      }
      h2.release();
      assert.equal((await postP).status, 200);
      assert.equal(await bP, fail ? "failed" : "written");
      assert.equal(capLabelWrites(h.calls).length, 1);
    });
  }
});

test("2.104.7 재조회 발견·실패: 더 새 메모면 memo skipped, 재조회 실패면 memo failed — 둘 다 메모 쓰기 0회·cap 저장", async () => {
  const C = memoOf(2 * DAY, 2 * 60_000, 80);
  for (const [reads, want] of [[3, "skipped"], [4, "failed"]] as const) {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ post, calls, labels }) => {
      await claudeLive(process.env);
      const r = await post({ action: "claude-cap", value: 70 }); // 첫 조회 3번 실패 → 기록 없음으로 보임
      assert.equal(r.status, 200);
      const j = (await r.json()) as PostJson;
      assert.equal(j.memo, want);
      assert.equal(memoLabelWrites(calls).length, 0, "메모 쓰기 0회");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "기존 문자열 그대로");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatches(calls).length >= 1);
    }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } }, { failMemoReads: reads });
  }
});
