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
import { resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncSnapshotForTest } from "./weekMemoSync";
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
 * 2.104.6 선택 옵션(참조로 넘겨 테스트가 중간에 바꿀 수 있음). failMemoWrites=N: 허브 WEEKLY_MEMO_LABEL 라벨 PATCH·POST 를 처음 N번 500.
 * failMemoReads: true면 어느 저장소든 WEEKLY_MEMO_LABEL 라벨 GET 을 500, 숫자면 처음 그 횟수만.
 */
type HarnessOpts = { failMemoWrites?: number; failMemoReads?: boolean | number; onMemoGet?: (repo: string) => Promise<void> | void; timeoutHubMemoReads?: number; holdMemoWrites?: () => Promise<void> | undefined };

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, opts: HarnessOpts = {}) {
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
      if (name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && method === "GET" && (opts.timeoutHubMemoReads ?? 0) > 0) {
        // 시간 초과 흉내: fetch 가 TimeoutError 로 reject(AbortSignal.timeout 이 끊었을 때와 같은 오류)
        opts.timeoutHubMemoReads = (opts.timeoutHubMemoReads ?? 0) - 1;
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && opts.failMemoReads) {
        if (typeof opts.failMemoReads === "number") opts.failMemoReads--;
        return json(500, {});
      }
      if (name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && method === "PATCH") { const h = opts.holdMemoWrites?.(); if (h) await h; } // 호출은 기록된 뒤 여기서 멈춤
      if (name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && method === "PATCH" && (opts.failMemoWrites ?? 0) > 0) { opts.failMemoWrites = (opts.failMemoWrites ?? 0) - 1; return json(500, {}); }
      if (method === "GET" && name === WEEKLY_MEMO_LABEL && opts.onMemoGet) {
        // 응답은 요청 시점 값으로 만들고, 돌려주기만 늦춘다(느린 다시 읽기 흉내).
        const res = labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
        await opts.onMemoGet(repo);
        return res;
      }
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST" && repo === HUB_REPO && (opts.failMemoWrites ?? 0) > 0 && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL) { opts.failMemoWrites = (opts.failMemoWrites ?? 0) - 1; return json(500, {}); }
    if (rest === "/labels" && method === "POST") { const b = JSON.parse(String(init!.body)); (labels[repo] ??= {})[b.name] = b.description; return json(201, {}); }
    if (rest === "/actions/workflows/orchestrator.yml/dispatches" && method === "POST") return new Response(null, { status: 204 });
    if (method !== "GET") return json(404, {});
    if (rest === "") return json(200, { homepage: null });
    if (rest === "/issues" || rest.endsWith("/runs") || rest === "/actions/variables") return json(200, rest === "/issues" ? [] : { total_count: 0, workflow_runs: [], variables: [] });
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  return { f, calls, labels };
}

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: HarnessOpts }) => Promise<void>, liveOpt: LiveOpt = {}, opts: HarnessOpts = {}) {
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

// ---------------------------------------------------------------- 2.104.6 GET 실시간 사용량 → 허브 메모 (weekMemoSync)

const HUB_LABELS = `/repos/${HUB_REPO}/labels`;
const MEMO_GET = `${HUB_LABELS}/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
/** 허브 메모 라벨 경로의 PATCH·POST 수 */
const hubLabelWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(HUB_LABELS)).length;
const hubMemoReads = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === MEMO_GET).length;
/** 실시간 캐시를 미리 채우고 그 값(=이어지는 GET들이 쓸 값)을 주간 기록으로 돌려준다. */
async function primeLive(pct: number, resetsAt: string): Promise<WeekReading> {
  const l = await claudeLive(process.env);
  if (!l?.ok) throw new Error("실시간 캐시를 못 채움");
  return { pct, resetsAt, checkedAt: l.checkedAt };
}

test("2.104.6 GET: 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써서 실시간 값과 같아지고, 그 뒤엔 쓰기 없음", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    const reading = await primeLive(63, live.resetsAt);
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "화면 값은 쓰기 실패와 상관없이 실시간 63% ≥ 50%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기 500 → 허브 메모 없음");
    assert.equal(opts.failMemoWrites, 0);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(reading), "같은 60초 캐시 값으로 다시 써서 맞춤");
    const n = hubLabelWrites(calls);
    await get();
    assert.equal(hubLabelWrites(calls), n, "성공 뒤에는 허브 메모 PATCH·POST가 늘지 않음");
  }, { live }, { failMemoWrites: 1 });
});

test("2.104.6 GET: 캐시를 채운 뒤 동시 GET 두 번 → 허브 메모 PATCH 1회·POST 1회", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const reading = await primeLive(63, live.resetsAt);
    await Promise.all([get(), get()]);
    assert.equal(calls.filter((c) => c.method === "PATCH" && c.path === MEMO_GET).length, 1);
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === HUB_LABELS).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(reading));
  }, { live });
});

test("2.104.6 GET: 이 프로세스가 A를 쓴 뒤 엔진이 쓴 더 새 C는 GET 뒤에도 그대로", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await primeLive(60, live.resetsAt);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "lastIssued = A");
    const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: new Date(Date.parse(A.checkedAt) + 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 기록
    const n = hubLabelWrites(calls);
    assert.equal((await get()).weeklyLock.reading?.pct, 60, "화면은 캐시된 기록 + 실시간 값");
    await get("?fresh=1");
    assert.equal(hubLabelWrites(calls), n, "허브 메모 PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live });
});

test("2.104.6 GET: A 쓰기 뒤 엔진 C(더 새, 같은 값), 그 사이 시각의 B → 쓰기 0회, C 그대로", async () => {
  const liveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await primeLive(61, liveOpt.live.resetsAt);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const C = weekMemo({ pct: 60, resetsAt: liveOpt.live.resetsAt, checkedAt: inMs(3 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진: A보다 새 C(60%)
    await new Promise((r) => setTimeout(r, 5));
    resetLiveCacheForTest();
    liveOpt.live.pct = 60;
    const B = await primeLive(60, liveOpt.live.resetsAt); // A < B < C, 값은 C와 같음
    assert.ok(Date.parse(A.checkedAt) < Date.parse(B.checkedAt) && Date.parse(B.checkedAt) < Date.parse(parseWeekMemo(C)!.checkedAt));
    const n = hubLabelWrites(calls);
    // 낡은 캐시(허브 C를 아직 못 봄): 써야 한다고 판단해도 쓰기 직전 다시 읽어 C를 보존
    await get();
    assert.equal(hubLabelWrites(calls), n, "낡은 캐시: PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    // 새로 읽기: C가 더 새로우니 값이 같아도 newer로 먼저 분류 → 다시 읽기조차 하지 않음
    const reads = hubMemoReads(calls);
    await get("?fresh=1");
    assert.equal(hubMemoReads(calls) - reads, 1, "기록 읽기 1회뿐(쓰기 직전 다시 읽기 없음)");
    assert.equal(hubLabelWrites(calls), n, "새 읽기: PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
  }, liveOpt);
});

test("2.104.6 GET: 첫 허브 읽기 500 → 다시 읽기도 실패면 안 쓰고, 다시 읽기가 되면 더 새 C 보존", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(3 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await primeLive(60, live.resetsAt);
    const first = await get();
    assert.equal(first.weeklyLock.reading?.pct, 60, "허브 메모를 못 읽어 실시간 값만 보임");
    assert.ok(hubMemoReads(calls) >= 2, "기록 읽기 + 쓰기 직전 다시 읽기");
    assert.equal(hubLabelWrites(calls), 0, "다시 읽기도 실패 → 확인 불능 → 쓰기 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    opts.failMemoReads = false; // 이제 다시 읽기는 됨(기록 캐시는 여전히 C를 모름)
    await get();
    assert.equal(hubLabelWrites(calls), 0, "다시 읽어 더 새 C를 보고 보존");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live }, { failMemoReads: true });
});

test("2.104.6 GET: 첫 허브 읽기 시간 초과 → 다시 읽기에서 더 새 C를 보고 보존", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(3 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await primeLive(60, live.resetsAt);
    const r = await get(); // 200 은 get() 이 단언
    assert.equal(opts.timeoutHubMemoReads, 0, "첫 허브 메모 읽기가 시간 초과로 끝남");
    assert.equal(r.weeklyLock.reading?.pct, 60, "허브 메모를 못 읽어 실시간 값만 보임");
    assert.equal(hubMemoReads(calls), 2, "첫 읽기(시간 초과) + 쓰기 직전 다시 읽기(성공)");
    assert.equal(hubLabelWrites(calls), 0, "다시 읽기가 더 새 C를 봐서 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
  }, { live }, { timeoutHubMemoReads: 1 });
});

test("2.104.6 GET: 이 프로세스가 쓴 A와 같은 값의 더 새 실시간 A'는 same 생략 → PATCH·POST 0회", async () => {
  const liveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await primeLive(61, liveOpt.live.resetsAt);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    await new Promise((r) => setTimeout(r, 5));
    resetLiveCacheForTest();
    const A2 = await primeLive(61, liveOpt.live.resetsAt); // 같은 값, 더 새 확인 시각
    assert.ok(Date.parse(A2.checkedAt) > Date.parse(A.checkedAt));
    const n = hubLabelWrites(calls), reads = hubMemoReads(calls);
    await get("?fresh=1"); // 기록에 A가 보임 → skip:"same", lastIssued=A·lastOk=true → 생략
    assert.equal(hubLabelWrites(calls), n, "PATCH·POST 0회");
    assert.equal(hubMemoReads(calls) - reads, 1, "기록 읽기뿐, 쓰기 직전 다시 읽기 없음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
  }, liveOpt);
});

test("2.104.6 GET: 허브 메모와 실시간 확인 시각이 같고 값이 다르면 덮어쓰지 않음", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const L = await primeLive(60, live.resetsAt);
    const same = weekMemo({ ...L, pct: 70 });
    labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: same };
    await get();
    assert.equal(hubLabelWrites(calls), 0);
    assert.equal(hubMemoReads(calls), 1, "newer로 분류되어 다시 읽기도 없음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], same);
  }, { live });
});

test("2.104.6 GET: 생략(skip) 판단인 GET도 최신 확인 시각을 등록해 대기 중인 낡은 쓰기를 취소", async () => {
  const liveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  const O = weekMemo({ pct: 60, resetsAt: liveOpt.live.resetsAt, checkedAt: inMs(-10 * 60_000) });
  let hubGets = 0;
  let entered!: () => void;
  const reread = new Promise<void>((r) => { entered = r; });
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const opts: HarnessOpts = {
    onMemoGet: async (repo) => {
      if (repo !== HUB_REPO || ++hubGets !== 2) return; // 1번째 = 기록 읽기, 2번째 = A 쓰기 직전 다시 읽기
      entered();
      await gate;
    },
  };
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: O } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await primeLive(61, liveOpt.live.resetsAt);
    const p1 = get(); // A(61%)가 O(60%)보다 새롭고 다름 → 쓰기 시작, 다시 읽기에서 멈춤
    await reread;
    await new Promise((r) => setTimeout(r, 5));
    resetLiveCacheForTest();
    liveOpt.live.pct = 60;
    const B = await primeLive(60, liveOpt.live.resetsAt); // B(60%) = 메모 O와 같은 값, 더 새 시각
    const p2 = get("?fresh=1"); // skip="same"
    for (let i = 0; i < 500 && weekMemoSyncSnapshotForTest().checkedAt !== B.checkedAt; i++) await new Promise((r) => setTimeout(r, 2));
    release();
    await Promise.all([p1, p2]);
    assert.equal(hubLabelWrites(calls), 0, "낡은 A는 PATCH 직전에 취소됨");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], O, "메모는 실시간 B와 같은 값 그대로");
  }, liveOpt, opts);
});

test("2.104.6 GET: 실시간 값이 없거나 무효면 허브 메모를 쓰지 않음", async () => {
  const cases: [string, Record<string, string | undefined>, LiveOpt][] = [
    ["실시간 토큰 없음", ENV, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }],
    ["실시간 조회 실패", ENV_LIVE, { fail: true }],
    ["실시간 초기화 시각이 지남", ENV_LIVE, { live: { pct: 63, resetsAt: inMs(-3600_000) } }],
  ];
  for (const [name, env, opt] of cases) {
    await withRoute({}, env, async ({ get, calls, labels }) => {
      await get();
      assert.equal(hubLabelWrites(calls), 0, name);
      assert.equal(hubMemoReads(calls), 1, `${name}: 기록 읽기만(쓰기 직전 다시 읽기 없음)`);
      assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
    }, opt);
  }
});

// ---------------------------------------------------------------- 2.104.6 POST claude-cap: 엔진을 깨우기 전에 실시간 사용량 메모부터

const CAP_PATH = `${HUB_LABELS}/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
const isMemoWrite = (c: Call) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === MEMO_GET) || (c.method === "POST" && c.path === HUB_LABELS && !!c.body?.includes(WEEKLY_MEMO_LABEL)));
const isCapWrite = (c: Call) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === CAP_PATH) || (c.method === "POST" && c.path === HUB_LABELS && !!c.body?.includes(WEEKLY_CAP_LABEL)));
const isDispatch = (c: Call) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches");
const memoWrites = (calls: Call[]) => calls.filter(isMemoWrite).length;
const capWrites = (calls: Call[]) => calls.filter(isCapWrite).length;
const dispatches = (calls: Call[]) => calls.filter(isDispatch).length;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (cond: () => boolean) => { for (let i = 0; i < 1000 && !cond(); i++) await sleep(2); assert.ok(cond(), "기다리던 조건이 안 됨"); };
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); return { promise, resolve }; };
const rd = (checkedMs: number, pct = 63, resetMs = 2 * DAY): WeekReading => ({ pct, resetsAt: inMs(resetMs), checkedAt: inMs(checkedMs) });
const memoWriter = (x: WeekReading, ctx: { begin: () => boolean }) => writeWeekMemo(x, process.env, undefined, { begin: ctx.begin });
const labelGets = (calls: Call[], from: number) => calls.slice(from).filter((c) => c.method === "GET" && c.path.includes("/labels/")).length;
type Body = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };

/** POST 70 을 시작하고, 본문 파싱·허브 읽기(cap 1 + 메모 3)를 모두 끝내 동기화 지점에 닿은 뒤 이벤트 루프를 더 돌려 둔다. */
async function startCapPost(post: (b: unknown) => Promise<Response>, calls: Call[]): Promise<{ p: Promise<Response> }> {
  const from = calls.length;
  const p = post({ action: "claude-cap", value: 70 });
  await until(() => labelGets(calls, from) >= 4);
  await sleep(30);
  return { p }; // 객체로 감싼다: async 함수가 Promise 를 그대로 돌려주면 POST 가 끝나야 돌아옴
}
const noCapYet = async (calls: Call[]) => {
  for (let i = 0; i < 3; i++) await Promise.resolve();
  await sleep(20);
  assert.equal(capWrites(calls), 0, "cap 저장 0회");
  assert.equal(dispatches(calls), 0, "dispatches 0회");
};

test("2.104.6 POST (a) 실시간만 유효 → 허브 메모를 먼저 쓰고 memo written", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const A = await primeLive(63, live.resetsAt);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as Body;
    assert.equal(j.memo, "written");
    assert.equal(j.stored, `70@${new Date(Date.parse(live.resetsAt)).toISOString()}`);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const m = calls.findIndex(isMemoWrite), c = calls.findIndex(isCapWrite), d = calls.findIndex(isDispatch);
    assert.ok(m >= 0 && c >= 0 && d >= 0);
    assert.ok(m < d, "메모 쓰기가 첫 dispatches 보다 앞");
    assert.ok(m < c, "메모 쓰기가 orch:claude-cap 저장보다 앞");
  }, { live });
});

test("2.104.6 POST (b)(c) 메모가 더 새롭거나 실시간 초기화 시각이 지남 → memo skipped, 허브 메모 쓰기 0회", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  const newer = memoOf(2 * DAY, 60_000);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: newer } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive(63, live.resetsAt);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as Body).memo, "skipped");
    assert.equal(memoWrites(calls), 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], newer, "저장소 메모 값 그대로");
    assert.ok(capWrites(calls) >= 1 && dispatches(calls) >= 1);
  }, { live });
  const valid = memoOf(3 * DAY);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: valid } }, ENV_LIVE, async ({ post, calls }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as Body).memo, "skipped");
    assert.equal(memoWrites(calls), 0);
    assert.ok(capWrites(calls) >= 1 && dispatches(calls) >= 1);
  }, { live: { pct: 63, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST (d) 허브 메모 쓰기 500 → 200, memo failed, cap 저장·dispatches는 함", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive(63, live.resetsAt);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as Body;
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored, "허브 orch:claude-cap 저장됨");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
    assert.ok(dispatches(calls) >= 1);
  }, { live }, { failMemoWrites: 1 });
});

test("2.104.6 POST (e) GET이 쓴 뒤 메모 읽기 실패 → memo already, 메모 PATCH·POST 0회", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    const A = await primeLive(63, live.resetsAt);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const n = memoWrites(calls);
    assert.ok(n >= 1);
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as Body;
    assert.equal(j.memo, "already");
    assert.equal(memoWrites(calls), n, "이 POST 동안 허브 메모 PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls) >= 1);
  }, { live });
});

test("2.104.6 POST (f) 더 새 값의 쓰기가 진행 중이면 끝날 때까지 cap 저장·dispatches를 미루고 성공·실패 뒤에만 진행", async () => {
  for (const failB of [false, true]) {
    const live = { pct: 63, resetsAt: inMs(2 * DAY) };
    const gate = deferred();
    await withRoute({}, ENV_LIVE, async ({ post, calls, opts }) => {
      const A = await primeLive(63, live.resetsAt);
      const B = { ...A, checkedAt: new Date(Date.parse(A.checkedAt) + 60_000).toISOString() };
      if (failB) opts.failMemoWrites = 1;
      const pb = syncWeekMemo(B, memoWriter, { staged: true });
      await until(() => memoWrites(calls) >= 1); // B 의 PATCH 가 지연 중
      const { p } = await startCapPost(post, calls);
      await noCapYet(calls);
      gate.resolve();
      const r = await p;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as Body).memo, "skipped", "낡은 A 는 쓰지 않음");
      assert.equal(await pb, failB ? "failed" : "written");
      assert.ok(capWrites(calls) >= 1 && dispatches(calls) >= 1);
    }, { live }, { holdMemoWrites: () => gate.promise });
  }
});

test("2.104.6 POST (g) 실시간 값이 없는 유효한 POST도 진행 중인 메모 쓰기가 끝나야 cap 저장·dispatches", async () => {
  const cases: [string, Record<string, string | undefined>, LiveOpt][] = [["토큰 없음", ENV, {}], ["조회 실패", ENV_LIVE, { fail: true }]];
  for (const [name, env, opt] of cases) for (const failB of [false, true]) {
    const gate = deferred();
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, env, async ({ post, calls, opts }) => {
      if (failB) opts.failMemoWrites = 1;
      const pb = syncWeekMemo(rd(0), memoWriter, { staged: true });
      await until(() => memoWrites(calls) >= 1);
      const { p } = await startCapPost(post, calls);
      await noCapYet(calls);
      gate.resolve();
      const r = await p;
      assert.equal(r.status, 200, name);
      assert.equal(((await r.json()) as Body).memo, "skipped", name);
      assert.equal(await pb, failB ? "failed" : "written");
      assert.ok(capWrites(calls) >= 1 && dispatches(calls) >= 1);
    }, opt, { holdMemoWrites: () => gate.promise });
  }
});

test("2.104.6 POST 대기 중 새 쓰기가 들어오면 그것도 기다림(반복 확인)", async () => {
  const g1 = deferred(), g2 = deferred();
  const gates = [g1, g2];
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, ENV, async ({ post, calls }) => {
    const p1 = syncWeekMemo(rd(0), memoWriter, { staged: true });
    await until(() => memoWrites(calls) >= 1);
    const { p } = await startCapPost(post, calls); // 이미 첫 쓰기를 기다리는 중
    const p2 = syncWeekMemo(rd(5_000), memoWriter, { staged: true }); // 대기 중에 더 새 쓰기가 들어옴
    g1.resolve();
    assert.equal(await p1, "written");
    await until(() => weekMemoSyncSnapshotForTest().busy);
    await noCapYet(calls);
    g2.resolve();
    assert.equal(((await (await p).json()) as Body).memo, "skipped");
    assert.equal(await p2, "written");
    assert.ok(capWrites(calls) >= 1 && dispatches(calls) >= 1);
  }, {}, { holdMemoWrites: () => gates.shift()?.promise });
});

test("2.104.6 POST A 시작 → GET B 등록 → A 끝 → B 지연: B 끝나기 전 cap 저장·dispatches 0회", async () => {
  for (const failB of [false, true]) {
    const g1 = deferred(), g2 = deferred();
    const gates = [g1, g2];
    const liveOpt = { live: { pct: 63, resetsAt: inMs(2 * DAY) } };
    await withRoute({}, ENV_LIVE, async ({ post, get, calls, opts }) => {
      await primeLive(63, liveOpt.live.resetsAt);
      const pp = post({ action: "claude-cap", value: 70 }); // A 의 쓰기가 지연 중
      await until(() => memoWrites(calls) >= 1);
      await sleep(5);
      resetLiveCacheForTest();
      const B = await primeLive(63, liveOpt.live.resetsAt); // 더 새 확인 시각
      const pg = get("?fresh=1");
      await until(() => weekMemoSyncSnapshotForTest().checkedAt === B.checkedAt);
      await noCapYet(calls);
      if (failB) opts.failMemoWrites = 1;
      g1.resolve(); // A 끝
      await until(() => calls.filter((c) => c.method === "PATCH" && c.path === MEMO_GET).length >= 2); // B 의 PATCH
      for (let i = 0; i < 2; i++) await Promise.resolve();
      await noCapYet(calls); // B 는 g2 에서 지연
      g2.resolve();
      const r = await pp;
      assert.equal(r.status, 200);
      await pg;
      assert.ok(capWrites(calls) >= 1 && dispatches(calls) >= 1);
    }, liveOpt, { holdMemoWrites: () => gates.shift()?.promise });
  }
});

test("2.104.6 POST 쓰기 직전 재조회에서 더 새 메모 발견 → memo skipped, 쓰기 0회, 문자열 보존", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  const old = weekMemo({ pct: 60, resetsAt: live.resetsAt, checkedAt: inMs(-10 * 60_000) });
  const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(3 * 60_000) });
  const labels0: Record<string, Record<string, string>> = { [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } };
  let hubGets = 0;
  await withRoute(labels0, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive(63, live.resetsAt);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as Body;
    assert.equal(j.memo, "skipped");
    assert.equal(memoWrites(calls), 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "엔진이 쓴 더 새 문자열 그대로");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls) >= 1);
  }, { live }, { onMemoGet: (repo) => { if (repo === HUB_REPO && ++hubGets === 1) labels0[HUB_REPO][WEEKLY_MEMO_LABEL] = C; } });
});

test("2.104.6 POST 쓰기 직전 재조회 실패 → memo failed, 메모 쓰기 0회, cap 저장·dispatches 진행", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  const old = weekMemo({ pct: 60, resetsAt: live.resetsAt, checkedAt: inMs(-10 * 60_000) });
  let hubGets = 0;
  const opts: HarnessOpts = { onMemoGet: (repo) => { if (repo === HUB_REPO && ++hubGets === 1) opts.failMemoReads = true; } };
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive(63, live.resetsAt);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as Body;
    assert.equal(j.memo, "failed");
    assert.equal(memoWrites(calls), 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], old);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls) >= 1);
  }, { live }, opts);
});
