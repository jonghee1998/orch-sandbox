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
import { resetWeekMemoSyncForTest, syncWeekMemo, weekMemoSyncStateForTest, type WeekMemoWriteCtx } from "./weekMemoSync";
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
/** 2.104.6: failMemoWrites=N → 허브 메모 라벨 PATCH·POST 처음 N번 500, failMemoReads → 어느 저장소든 메모 라벨 GET 500. 참조로 넘겨 테스트 중간에 바꿀 수 있다. */
type MemoOpt = {
  failMemoWrites?: number; failMemoReads?: boolean;
  /** 2.104.7: 허브 메모 라벨 쓰기(PATCH·POST) 응답을 이 Promise 가 풀릴 때까지 미룬다(호출은 calls 에 먼저 남음). */
  holdMemoWrites?: Promise<void>;
  /** 2.104.7: 허브 메모 라벨 GET n번째(1부터) 직전에 부른다. "fail" 이면 500, 문자열이면 그 값으로 허브 메모를 바꾼다. */
  hubMemoRead?: (n: number) => string | "fail" | void;
};

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, memoOpt: MemoOpt = {}) {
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
    const memoWrite = repo === HUB_REPO && (method === "PATCH" || method === "POST") && (lm ? decodeURIComponent(lm[1]) : rest === "/labels" && init?.body ? JSON.parse(String(init.body)).name : "") === WEEKLY_MEMO_LABEL;
    if (memoWrite && memoOpt.holdMemoWrites) await memoOpt.holdMemoWrites;
    if (memoWrite && (memoOpt.failMemoWrites ?? 0) > 0) { memoOpt.failMemoWrites!--; return json(500, {}); }
    if (lm && method === "GET" && repo === HUB_REPO && decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL && memoOpt.hubMemoRead) {
      const v = memoOpt.hubMemoRead(++hubMemoReads);
      if (v === "fail") return json(500, {});
      if (typeof v === "string") (labels[repo] ??= {})[WEEKLY_MEMO_LABEL] = v;
    }
    if (lm && method === "GET" && memoOpt.failMemoReads && decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL) return json(500, {});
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

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: MemoOpt }) => Promise<void>, liveOpt: LiveOpt = {}, memoOpt: MemoOpt = {}) {
  const keys = ["ORCH_REPOS", "ORCH_REGISTRY", "GITHUB_REPO", "ORCH_GITHUB_TOKEN", "GITHUB_READ_TOKEN", "GITHUB_TOKEN", "CONTROL_ADMIN_TOKEN", "CONTROL_READ_TOKEN", "ORCH_SELF_REPO", "ORCH_CLAUDE_TOKEN"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const savedFetch = globalThis.fetch;
  const g = fakeGitHub(labels, liveOpt, memoOpt);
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
    await run({ post, get, calls: g.calls, labels: g.labels, opts: memoOpt });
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

// 2.104.6 재발 방지: GET 이 본 실시간 값은 허브 메모에 확실히 남고(실패하면 다음 GET 에서 다시), 엔진이 쓴 더 새 메모는 덮지 않는다.
// 허브 메모(orch:claude-week) 라벨 쓰기만 센다 — 허브 orch:claude-cap 저장(같은 허브 라벨 경로)은 isCapWrite 로 따로 센다.
const memoLabelWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`) && !isCapWrite(c));
const hubMemoGets = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`);
/** 실시간 캐시를 미리 채우고 그 값(이어지는 GET 들이 같은 checkedAt 을 씀)을 돌려준다. */
async function primeLive(): Promise<WeekReading> {
  const lv = await claudeLive(process.env);
  if (!lv?.ok || !lv.sevenDay?.resetsAt) throw new Error("실시간 가짜 응답이 없음");
  return { pct: lv.sevenDay.pct, resetsAt: lv.sevenDay.resetsAt, checkedAt: lv.checkedAt };
}

test("2.104.6 GET: 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써 실시간 값과 같아지고, 그 뒤 GET은 쓰지 않음", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 기본 50%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기는 500");
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), "같은 캐시 값으로 다시 써서 맞춤");
    const n = memoLabelWrites(calls).length;
    await get();
    assert.equal(memoLabelWrites(calls).length, n, "성공 뒤에는 쓰지 않음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 GET: 캐시를 채운 동시 GET 두 번 → 허브 메모 PATCH 1회·POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    await Promise.all([get(), get()]);
    assert.equal(calls.filter((c) => c.method === "PATCH" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`).length, 1);
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: 이 프로세스가 A를 쓴 뒤 엔진이 바꾼 더 새 허브 메모 C는 GET 뒤에도 그대로", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), "A 를 씀");
    const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: new Date(Date.parse(live.checkedAt) + 2 * 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 기록
    const n = memoLabelWrites(calls).length;
    await get();
    assert.equal(memoLabelWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    await get("?fresh=1");
    assert.equal(memoLabelWrites(calls).length, n, "새로 읽어도 newer 라 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 GET: 메모 라벨 읽기 500이면 허브 메모를 쓰지 않고(더 새 값 보존), 읽기가 돌아와도 newer라 쓰지 않음", async () => {
  const C = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await primeLive();
    const v = await get();
    assert.equal(v.weeklyLock.reading?.pct, 60, "화면은 실시간 값(메모를 못 읽음)");
    assert.equal(memoLabelWrites(calls).length, 0, "확인 불가면 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    opts.failMemoReads = false;
    await get("?fresh=1");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt: inMs(2 * DAY) } }, { failMemoReads: true });
});

test("2.104.6 GET: 주간 기록 캐시가 낡아도 실시간보다 더 새 엔진 메모를 덮지 않음", async () => {
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const a = await primeLive();
    await get(); // 주간 기록 캐시 = 메모 없음(60초 유지), 허브 메모 = A
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    const C = weekMemo({ pct: 70, resetsAt: a.resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    liveOpt.live = { pct: 62, resetsAt: a.resetsAt };
    resetLiveCacheForTest();
    const b = await primeLive(); // A 보다 새롭고 C 보다 오래된 새 실시간 값
    assert.ok(Date.parse(b.checkedAt) < Date.parse(parseWeekMemo(C)!.checkedAt));
    const n = memoLabelWrites(calls).length;
    await get();
    assert.equal(memoLabelWrites(calls).length, n, "쓰기 직전 재조회로 C 를 봄");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, liveOpt);
});

test("2.104.6 GET: A 쓴 뒤 엔진 C(60%), A보다 새롭고 C보다 오래된 B(60%) → 쓰기 0회, C 그대로", async () => {
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const a = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    const C = weekMemo({ pct: 60, resetsAt: a.resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    liveOpt.live = { pct: 60, resetsAt: a.resetsAt };
    resetLiveCacheForTest();
    const b = await primeLive();
    const n = memoLabelWrites(calls).length;
    const g = hubMemoGets(calls).length;
    await get("?fresh=1");
    assert.equal(memoLabelWrites(calls).length, n, "PATCH·POST 0회");
    assert.equal(hubMemoGets(calls).length, g + 1, "주간 기록 읽기 1회뿐 — newer 로 먼저 분류해 쓰기 재조회도 없음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(weekMemoSyncStateForTest().cur, b.checkedAt, "쓰지 않아도 최신 확인 시각은 등록(줄 선 낡은 쓰기를 취소하려고)");
  }, liveOpt);
});

// ---------------------------------------------------------------- 2.104.7 POST claude-cap: 엔진을 깨우기 전에 메모부터
const tick = () => new Promise<void>((r) => setImmediate(r));
const ticks = async (n = 30) => { for (let i = 0; i < n; i++) await tick(); };
const isCapWrite = (c: Call) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && (c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}` || (c.path === `/repos/${HUB_REPO}/labels` && (c.body ?? "").includes(`"${WEEKLY_CAP_LABEL}"`)));
const isDispatch = (c: Call) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches");
const capWrites = (calls: Call[]) => calls.filter(isCapWrite);
const dispatches = (calls: Call[]) => calls.filter(isDispatch);
const memoWriter = (x: WeekReading, ctx: WeekMemoWriteCtx) => writeWeekMemo(x, process.env, undefined, { ctx });
function deferred() { let go!: () => void; const p = new Promise<void>((r) => { go = r; }); return { p, go }; }
/** POST 가 본문 파싱·주간 기록 읽기를 마치고(메모 라벨 GET 이 from 뒤에 생김) 동기화 지점에 닿은 뒤 이벤트 루프를 더 돌린다. */
async function reachedSync(calls: Call[], from: number) {
  for (let i = 0; i < 500 && !calls.slice(from).some((c) => c.method === "GET" && c.path.endsWith(`/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`)); i++) await tick();
  await ticks();
}
async function untilTrue(f: () => boolean) { for (let i = 0; i < 500 && !f(); i++) await tick(); assert.ok(f(), "조건이 안 됨"); }
type CapRes = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };

test("2.104.7 POST (a) 실시간만 유효 → memo written, 허브 메모 쓰기가 dispatches·cap 저장보다 먼저", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapRes;
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const w = calls.findIndex((c) => memoLabelWrites([c]).length === 1);
    const cap = calls.findIndex(isCapWrite);
    const dsp = calls.findIndex(isDispatch);
    assert.ok(w >= 0 && cap >= 0 && dsp >= 0);
    assert.ok(w < dsp, "메모 쓰기가 첫 dispatches 보다 먼저");
    assert.ok(w < cap, "메모 쓰기가 cap 저장보다 먼저");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.7 POST (b) 메모가 실시간보다 새로우면 memo skipped, 메모 쓰기 0회, 저장소 메모 그대로", async () => {
  const memo = memoOf(3 * DAY, 60_000);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.7 POST (c) 실시간 resetsAt이 지남 + 유효 메모 → memo skipped, 메모 쓰기 0회", async () => {
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, ENV_LIVE, async ({ post, calls }) => {
    await claudeLive(process.env);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.7 POST (d) 메모 쓰기 실패 → 200, memo failed, cap 저장·dispatches 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapRes;
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.7 POST (e) GET 성공 뒤 메모 읽기 실패 → memo already, 이 POST 동안 메모 쓰기 0회, cap·dispatches 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    const live = await primeLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const n = memoLabelWrites(calls).length;
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapRes;
    assert.equal(j.memo, "already");
    assert.equal(memoLabelWrites(calls).length, n, "PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

{
  const runF = (fail: boolean) => async () => {
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      const a = await primeLive();
      const b: WeekReading = { pct: 64, resetsAt: a.resetsAt, checkedAt: new Date(Date.parse(a.checkedAt) + 1000).toISOString() };
      const hold = deferred();
      opts.holdMemoWrites = hold.p;
      if (fail) opts.failMemoWrites = 1;
      const bp = syncWeekMemo(b, memoWriter);
      await untilTrue(() => memoLabelWrites(calls).length >= 1);
      const from = calls.length;
      let done = false;
      const pp = post({ action: "claude-cap", value: 70 }).then((r) => { done = true; return r; });
      await reachedSync(calls, from);
      await Promise.resolve();
      assert.equal(done, false);
      assert.equal(capWrites(calls).length, 0, "지연 해제 전 cap 쓰기 0회");
      assert.equal(dispatches(calls).length, 0, "지연 해제 전 dispatches 0회");
      hold.go();
      const r = await pp;
      assert.equal(r.status, 200);
      const j = (await r.json()) as CapRes;
      assert.equal(await bp, fail ? "failed" : "written");
      assert.equal(j.memo, "skipped", "낡은 값 A 는 쓰지 않음");
      assert.ok(capWrites(calls).length >= 1);
      assert.ok(dispatches(calls).length >= 1);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      if (!fail) assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(b));
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  };
  const runG = (fail: boolean) => async () => {
    const reset = inMs(3 * DAY);
    const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, calls, labels, opts }) => {
      const b: WeekReading = { pct: 40, resetsAt: reset, checkedAt: inMs(0) };
      const hold = deferred();
      opts.holdMemoWrites = hold.p;
      if (fail) opts.failMemoWrites = 1;
      const bp = syncWeekMemo(b, memoWriter);
      await untilTrue(() => memoLabelWrites(calls).length >= 1);
      const from = calls.length;
      let done = false;
      const pp = post({ action: "claude-cap", value: 70 }).then((r) => { done = true; return r; });
      await reachedSync(calls, from);
      assert.equal(done, false);
      assert.equal(capWrites(calls).length, 0);
      assert.equal(dispatches(calls).length, 0);
      hold.go();
      const r = await pp;
      assert.equal(r.status, 200);
      const j = (await r.json()) as CapRes;
      await bp;
      assert.equal(j.memo, "skipped");
      assert.equal(j.stored, `70@${reset}`);
      assert.ok(capWrites(calls).length >= 1);
      assert.ok(dispatches(calls).length >= 1);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    });
  };
  test("2.104.7 POST (f) 진행 중인 더 새 쓰기를 기다림 — B 쓰기 성공", runF(false));
  test("2.104.7 POST (f) 진행 중인 더 새 쓰기를 기다림 — B 쓰기 500 실패", runF(true));
  test("2.104.7 POST (g) 실시간 값 없는 POST도 진행 중 메모 쓰기를 기다림 — 쓰기 성공", runG(false));
  test("2.104.7 POST (g) 실시간 값 없는 POST도 진행 중 메모 쓰기를 기다림 — 쓰기 500 실패", runG(true));
}

test("2.104.7 POST 기다리는 사이 새 GET이 등록한 쓰기도 기다림(POST A 시작 → GET B 등록 → A 끝 → B 지연)", async () => {
  const liveOpt: LiveOpt = { live: { pct: 63, resetsAt: inMs(2 * DAY) } };
  const reset = (liveOpt.live as { resetsAt: string }).resetsAt;
  const old = weekMemo({ pct: 10, resetsAt: reset, checkedAt: inMs(-120_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, get, calls, opts }) => {
    const a = await primeLive();
    const h1 = deferred();
    opts.holdMemoWrites = h1.p;
    let done = false;
    const pp = post({ action: "claude-cap", value: 70 }).then((r) => { done = true; return r; });
    await untilTrue(() => memoLabelWrites(calls).length >= 1); // POST 의 A 쓰기가 PATCH 에서 지연 중
    await new Promise((r) => setTimeout(r, 5));
    liveOpt.live = { pct: 65, resetsAt: reset };
    resetLiveCacheForTest();
    const gp = get("?fresh=1"); // B 등록(더 새 checkedAt)
    await untilTrue(() => weekMemoSyncStateForTest().cur !== a.checkedAt);
    const h2 = deferred();
    h1.go();
    opts.holdMemoWrites = h2.p; // A 의 PATCH 는 이미 h1 을 잡았고, B 의 PATCH 는 h2 에서 지연
    await untilTrue(() => memoLabelWrites(calls).length >= 2);
    await ticks();
    assert.equal(done, false);
    assert.equal(capWrites(calls).length, 0, "B 가 끝나기 전 cap 저장 0회");
    assert.equal(dispatches(calls).length, 0, "B 가 끝나기 전 엔진 깨우기 0회");
    h2.go();
    const r = await pp;
    assert.equal(r.status, 200);
    await gp;
    assert.ok(capWrites(calls).length >= 1);
    assert.ok(dispatches(calls).length >= 1);
  }, liveOpt);
});

const runLate = (n: number) => async () => {
  const reset = inMs(3 * DAY);
  const old = weekMemo({ pct: 10, resetsAt: reset, checkedAt: inMs(-120_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old }, [REPO]: { [WEEKLY_MEMO_LABEL]: weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) }) } }, ENV, async ({ post, calls, opts }) => {
    const x: WeekReading = { pct: 40, resetsAt: reset, checkedAt: inMs(0) };
    const h1 = deferred();
    opts.holdMemoWrites = h1.p;
    const xp = syncWeekMemo(x, memoWriter);
    await untilTrue(() => memoLabelWrites(calls).length >= 1);
    const from = calls.length;
    const pp = post({ action: "claude-cap", value: 70 }); // 실시간 값 없음 → 진행 중 X 만 기다림
    await reachedSync(calls, from);
    const y: WeekReading = { pct: 41, resetsAt: reset, checkedAt: new Date(Date.parse(x.checkedAt) + 1000).toISOString() };
    const h2 = deferred();
    let yp: Promise<string> | undefined;
    let capAtReg = -1;
    // X 가 끝난 뒤 await n번(0·1·2) 사이에 더 새 Y 등록 — POST 의 대기가 돌아오기 전 한 박자
    void xp.then(async () => {
      for (let i = 0; i < n; i++) await Promise.resolve();
      capAtReg = capWrites(calls).length;
      yp = syncWeekMemo(y, memoWriter);
    });
    h1.go();
    opts.holdMemoWrites = h2.p;
    await untilTrue(() => yp !== undefined);
    await ticks();
    // Y 등록 때 cap 저장이 아직 시작 전이었다면(= 마지막 확인 앞) Y 가 끝나기 전에는 시작하면 안 된다.
    // 이미 시작한 뒤 등록된 Y 는 막을 수 없는 정상 순서(마지막 확인과 저장 사이에 await 없음)다.
    if (capAtReg === 0) {
      assert.equal(capWrites(calls).length, 0, "Y 가 끝나기 전 cap 저장 0회");
      assert.equal(dispatches(calls).length, 0);
    }
    if (n === 0) assert.equal(capAtReg, 0, "await 0번이면 저장 시작 전에 등록됨");
    h2.go();
    assert.equal(await yp, "written");
    assert.equal((await pp).status, 200);
    assert.ok(capWrites(calls).length >= 1);
    assert.ok(dispatches(calls).length >= 1);
  });
};
test("2.104.7 POST 대기 끝난 뒤 await 0번 사이 새 쓰기가 들어오면 cap 저장 전에 다시 기다림", runLate(0));
test("2.104.7 POST 대기 끝난 뒤 await 1번 사이 새 쓰기가 들어오면 cap 저장 전에 다시 기다림", runLate(1));
test("2.104.7 POST 대기 끝난 뒤 await 2번 사이 새 쓰기가 들어오면 cap 저장 전에 다시 기다림", runLate(2));

test("2.104.7 POST 쓰기 직전 재조회로 더 새 메모 발견 → memo skipped, 메모 쓰기 0회, 기존 문자열 그대로, cap·dispatch 진행", async () => {
  const C = memoOf(2 * DAY, 2 * 60_000, 80);
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapRes;
    assert.equal(j.memo, "skipped");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { hubMemoRead: (n) => (n === 2 ? C : undefined) });
});

test("2.104.7 POST 쓰기 직전 재조회 실패 → memo failed, 메모 쓰기 0회, cap·dispatch 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await primeLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapRes;
    assert.equal(j.memo, "failed");
    assert.equal(memoLabelWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(dispatches(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { hubMemoRead: (n) => (n === 2 ? "fail" : undefined) });
});
