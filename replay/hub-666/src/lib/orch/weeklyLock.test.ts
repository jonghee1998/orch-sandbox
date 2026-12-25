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
import { writeWeekMemo } from "./github";
import { resetWeekMemoSyncForTest, syncWeekMemo } from "./weekMemoSync";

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

/** 허브 메모 라벨 가짜 장애(테스트가 중간에 바꿀 수 있게 객체를 그대로 참조). */
type MemoOpt = {
  /** 허브 메모 PATCH·POST 를 앞으로 N번 500 */
  failMemoWrites?: number;
  /** 라벨 생성(POST /labels)만 500 */
  failMemoCreate?: boolean;
  /** 모든 저장소의 메모 라벨 GET 을 500 */
  failMemoReads?: boolean;
  /** 허브 메모 PATCH·POST 응답을 풀 때까지 미룸 */
  holdMemoWrites?: Promise<unknown>;
  /** 허브 메모 GET 마다 부름(n = 1부터). Response 를 주면 그 응답, 아니면 평소대로 */
  onHubRead?: (n: number) => unknown;
  /** 이 방식의 허브 메모 호출을 앞으로 N번 응답하지 않음(중단 신호도 무시) */
  hang?: { method: string; times: number };
};

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, memoOpt: MemoOpt = {}) {
  let hubReads = 0;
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
    const isMemo = (lm && decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL) || (rest === "/labels" && method === "POST" && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL);
    if (isMemo) {
      if (repo === HUB_REPO && memoOpt.hang?.method === method && memoOpt.hang.times-- > 0) return new Promise<Response>(() => {});
      if (method === "GET") {
        if (memoOpt.failMemoReads) return json(500, {});
        if (repo === HUB_REPO) { const x = await memoOpt.onHubRead?.(++hubReads); if (x instanceof Response) return x; }
      } else if (repo === HUB_REPO) {
        await memoOpt.holdMemoWrites;
        if (memoOpt.failMemoWrites) { memoOpt.failMemoWrites--; return json(500, {}); }
        if (memoOpt.failMemoCreate && method === "POST") return json(500, {});
      }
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

// ---------------------------------------------------------------- 2.104.6 실시간 사용량 메모 쓰기

const HUB_MEMO_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
const HUB_CAP_PATH = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
/** 허브 라벨 name 을 쓴 호출(PATCH 또는 POST /labels)의 순번. */
const hubWrites = (calls: Call[], name: string): number[] => calls.flatMap((c, i) =>
  (c.method === "PATCH" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(name)}`) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body!).name === name) ? [i] : []);
const memoWrites = (calls: Call[]) => hubWrites(calls, WEEKLY_MEMO_LABEL);
const dispatches = (calls: Call[]) => calls.flatMap((c, i) => (c.method === "POST" && c.path.endsWith("/orchestrator.yml/dispatches") ? [i] : []));
/** 잠금 % 저장·엔진 깨우기 호출 수 */
const capAndWake = (calls: Call[]) => [hubWrites(calls, WEEKLY_CAP_LABEL).length > 0, dispatches(calls).length > 0];
const reading = (pct: number, checkedMs: number, resetMs = 2 * DAY): WeekReading => ({ pct, resetsAt: inMs(resetMs), checkedAt: inMs(checkedMs) });
const LIVE = () => ({ live: { pct: 63, resetsAt: inMs(2 * DAY) } });
const turns = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (what: string, cond: () => boolean) => { for (let i = 0; i < 500 && !cond(); i++) await turns(1); assert.ok(cond(), what); };
const gateOpen = () => { let open!: () => void; const promise = new Promise<void>((r) => { open = r; }); return { promise, open }; };
/** 캐시를 채우고 그 실시간 값을 돌려준다(agoMs 만큼 전에 확인한 것으로). */
async function fillLive(agoMs = 0): Promise<WeekReading> {
  const v = await claudeLive(process.env, true, Date.now() - agoMs);
  assert.ok(v?.ok && v.sevenDay?.resetsAt);
  return { pct: v.sevenDay.pct, resetsAt: v.sevenDay.resetsAt, checkedAt: v.checkedAt };
}
/** 라우트와 같은 길로 허브 메모 쓰기를 직접 시작한다. */
const syncHub = (r: WeekReading, skip?: "same" | "newer", timeoutMs?: number) =>
  syncWeekMemo(r, (x, mayWrite) => writeWeekMemo(x, process.env, fetch, { mayWrite, timeoutMs }), { skip });
/** POST 가 본문 파싱·메모와 잠금 % 조회를 모두 마치고 동기화 지점에 닿을 때까지 기다린 뒤, 이벤트 루프를 더 돌린다. */
async function postAtSync(calls: Call[], from: number) {
  const reads = [HUB_CAP_PATH, HUB_MEMO_PATH, ...[SANDBOX_REPO, REPO].map((r) => `/repos/${r}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`)];
  await until("POST 가 조회를 마침", () => reads.every((p) => calls.slice(from).some((c) => c.method === "GET" && c.path === p)));
  await turns();
}
const capBody = async (r: Response) => { assert.equal(r.status, 200); return (await r.json()) as { ok: boolean; cap: number; stored: string; woke: string[]; memo: string }; };
const save70 = { action: "claude-cap", value: 70 };

test("2.104.6 GET: 첫 허브 메모 쓰기가 500 이면 다음 GET 이 같은 값을 다시 쓰고, 그 뒤에는 쓰지 않음", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    assert.equal((await get()).weeklyLock.locked, true, "메모 쓰기 실패와 상관없이 화면은 실시간 값");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const n = memoWrites(calls).length;
    await get();
    assert.equal(memoWrites(calls).length, n);
  }, LIVE(), { failMemoWrites: 1 });
});

test("2.104.6 GET 두 번이 동시에 와도 허브 메모 PATCH 1회·POST /labels 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    await Promise.all([get(), get()]);
    assert.deepEqual(memoWrites(calls).map((i) => calls[i].method), ["PATCH", "POST"]);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
  }, LIVE());
});

test("2.104.6 GET: 이 서버가 A 를 쓴 뒤 엔진이 기록한 더 새 C 는 덮어쓰지 않음(값이 달라도, 새 실시간 B 와 같아도)", async () => {
  const liveOpt: LiveOpt = { live: { pct: 60, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const a = await fillLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    const c = labels[HUB_REPO][WEEKLY_MEMO_LABEL] = weekMemo({ ...a, pct: 80, checkedAt: inMs(60_000) });
    const n = memoWrites(calls).length;
    for (const q of ["", "?fresh=1"]) await get(q);
    assert.equal(memoWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, liveOpt);
  // A(61%) → 엔진 C(60%, 가장 새) → 그 사이 시각의 실시간 B(60%, C 와 같은 값)
  liveOpt.live = { ...liveOpt.live!, pct: 61 };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const a = await fillLive(30_000);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    const c = labels[HUB_REPO][WEEKLY_MEMO_LABEL] = weekMemo({ ...a, pct: 60, checkedAt: inMs(-10_000) });
    const n = memoWrites(calls).length;
    liveOpt.live = { ...liveOpt.live!, pct: 60 };
    assert.equal((await fillLive(20_000)).pct, 60);
    await get("?fresh=1");
    assert.equal(memoWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, liveOpt);
});

test("2.104.6 첫 허브 읽기 500·시간 초과: 쓰기 직전에 다시 읽어 더 새 허브 값을 보존", async () => {
  const cases: [string, () => unknown][] = [["500", () => new Response("{}", { status: 500 })], ["시간 초과", () => { throw new DOMException("timeout", "TimeoutError"); }]];
  for (const [name, bad] of cases) {
    const c = weekMemo(reading(80, 60_000));
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: c } }, ENV_LIVE, async ({ get, calls, labels }) => {
      await fillLive();
      await get();
      assert.ok(calls.filter((x) => x.method === "GET" && x.path === HUB_MEMO_PATH).length >= 2, "다시 읽음");
      assert.equal(memoWrites(calls).length, 0, name);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c, name);
    }, LIVE(), { onHubRead: (n) => (n === 1 ? bad() : undefined) });
  }
});

test("2.104.6 낡은 60초 캐시: 캐시에 메모가 없어도 허브의 더 새 값을 보존", async () => {
  const liveOpt: LiveOpt = { fail: true, ...LIVE() };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await get(); // 메모 없음을 캐시에 담음
    const c = weekMemo(reading(80, 60_000));
    labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: c };
    liveOpt.fail = false;
    await fillLive();
    await get();
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, liveOpt);
});

test("2.104.6 대기 중 엔진 갱신: 차례가 왔을 때 더 새 값이 있으면 쓰지 않고(skipped), 같은 값을 다시 요청해도 보존", async () => {
  const hold = gateOpen();
  await withRoute({}, ENV_LIVE, async ({ calls, labels }) => {
    const x = syncHub(reading(61, -30_000));
    await until("X 쓰기 시작", () => memoWrites(calls).length === 1);
    const a = reading(62, -20_000);
    const waiting = syncHub(a);
    const c = weekMemo(reading(80, -10_000));
    labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: c };
    hold.open();
    assert.deepEqual([await x, await waiting, await syncHub(a)], ["failed", "skipped", "skipped"]);
    assert.equal(memoWrites(calls).length, 1, "X 의 실패한 PATCH 하나뿐");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, {}, { holdMemoWrites: hold.promise, failMemoWrites: 1 });
});

test("2.104.6 A 의 쓰기 직전 재조회가 늦는 사이 더 새 B(same)가 등록되면 A 는 쓰지 않고 메모 보존", async () => {
  const hold = gateOpen();
  const memo = weekMemo(reading(60, -30_000));
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ calls, labels }) => {
    const a = syncHub(reading(61, -20_000));
    await until("A 재조회 시작", () => calls.some((c) => c.path === HUB_MEMO_PATH));
    const b = syncHub(reading(60, -10_000), "same");
    hold.open();
    assert.deepEqual([await a, await b], ["stale", "skipped"]);
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], memo);
  }, {}, { onHubRead: () => hold.promise });
});

test("2.104.6 같은 확인 시각·다른 값: 나중 값이 허브에 남고, 재조회 실패 뒤에도 다시 써서 맞춤", async () => {
  await withRoute({}, ENV, async ({ labels }) => {
    const a = reading(61, -10_000), b = { ...a, pct: 60 };
    assert.equal(await syncHub(a), "written");
    assert.equal(await syncHub(b), "failed", "재조회 500");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    assert.equal(await syncHub(b), "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(b));
  }, {}, { onHubRead: (n) => (n === 2 ? new Response("{}", { status: 500 }) : undefined) });
});

test("2.104.6 writeWeekMemo: 쓰기 직전 허브 상태별 결과(없음·빈 설명·지난 메모는 쓰고, 더 새 값은 보존, 확인 불가는 0회·failed)", async () => {
  const r = reading(63, -10_000);
  const raw = (body: string, status = 200) => () => new Response(body, { status });
  // [이름, 허브 라벨 설명(undefined = 라벨 없음), 재조회 응답 바꿔치기, 결과]
  const rows: [string, string | undefined, (() => Response) | undefined, string][] = [
    ["404 라벨 없음", undefined, undefined, "written"],
    ["빈 설명", "", undefined, "written"],
    ["설명 null(GitHub 의 빈 설명)", "", raw(`{"description":null}`), "written"],
    ["낡은 메모", weekMemo(reading(50, -60_000)), undefined, "written"],
    ["초기화 시각이 지난 메모", weekMemo(reading(99, -5_000, -1_000)), undefined, "written"],
    ["확인 시각이 5분 넘게 미래인 메모", weekMemo(reading(99, 10 * 60_000)), undefined, "written"],
    ["더 새 메모", weekMemo(reading(80, -5_000)), undefined, "skipped"],
    ["500", "", raw("{}", 500), "failed"],
    ["403", "", raw("{}", 403), "failed"],
    ["description 키 없음", "", raw(`{"name":"x"}`), "failed"],
    ["description 타입 틀림", "", raw(`{"description":5}`), "failed"],
    ["응답이 null", "", raw("null"), "failed"],
    ["JSON 파싱 예외", "", raw("<html>"), "failed"],
    ["잘린 메모", weekMemo(reading(80, -5_000)).slice(0, 30), undefined, "failed"],
    ["다른 글", "메모", undefined, "failed"],
  ];
  for (const [name, desc, answer, want] of rows) {
    const labels: Record<string, Record<string, string>> = { [HUB_REPO]: desc === undefined ? {} : { [WEEKLY_MEMO_LABEL]: desc } };
    const g = fakeGitHub(labels, {}, { onHubRead: () => answer?.() });
    assert.equal(await writeWeekMemo(r, ENV, g.f), want, name);
    const puts = memoWrites(g.calls).map((i) => g.calls[i].method);
    assert.deepEqual(puts, want !== "written" ? [] : desc === undefined ? ["PATCH", "POST"] : ["PATCH"], name);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], want === "written" ? weekMemo(r) : desc, name);
  }
});

test("2.104.6 writeWeekMemo: 쓰기 토큰 없음(호출 0)·PATCH 404 뒤 생성 실패·응답 없음(제한 시간 뒤 중단) → failed", async () => {
  const r = reading(63, -10_000);
  const none = fakeGitHub({});
  assert.equal(await writeWeekMemo(r, { GITHUB_READ_TOKEN: "ghp_read_only" }, none.f), "failed");
  assert.equal(none.calls.length, 0);
  const create = fakeGitHub({}, {}, { failMemoCreate: true });
  assert.equal(await writeWeekMemo(r, ENV, create.f), "failed");
  assert.deepEqual(memoWrites(create.calls).map((i) => create.calls[i].method), ["PATCH", "POST"]);
  let signal: AbortSignal | null | undefined;
  const silent = ((_: unknown, init?: RequestInit) => { signal = init?.signal; return new Promise(() => {}); }) as typeof fetch;
  assert.equal(await writeWeekMemo(r, ENV, silent, { timeoutMs: 20 }), "failed");
  assert.equal(signal?.aborted, true, "요청을 중단함");
});

test("2.104.6 응답 없는 재조회·PATCH·POST: 제한 시간 뒤 failed 로 끝나고 다음 쓰기와 POST claude-cap 이 진행됨", async () => {
  for (const method of ["GET", "PATCH", "POST"]) {
    const memoOpt: MemoOpt = {};
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels, opts }) => {
      await fillLive(20_000);
      opts.hang = { method, times: 1 };
      const a = syncHub(reading(61, -10_000), undefined, 40);
      await until("A 가 응답 없는 호출에 닿음", () => opts.hang!.times === 0);
      const next = reading(62, -5_000);
      const b = syncHub(next);
      const j = await capBody(await post(save70));
      assert.deepEqual([await a, await b, j.memo], ["failed", "written", "skipped"], method);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(next));
      assert.deepEqual(capAndWake(calls), [true, true]);
      assert.ok(Math.max(...memoWrites(calls)) < hubWrites(calls, WEEKLY_CAP_LABEL)[0], method);
    }, LIVE(), memoOpt);
  }
});

test("2.104.6 POST claude-cap: 실시간만 유효 → 메모를 먼저 쓰고(written) 잠금 %·엔진 깨우기는 그 뒤", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive();
    const j = await capBody(await post(save70));
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const last = Math.max(...memoWrites(calls));
    assert.ok(last < hubWrites(calls, WEEKLY_CAP_LABEL)[0] && last < dispatches(calls)[0]);
  }, LIVE());
});

test("2.104.6 POST claude-cap: 메모가 더 새롭거나 실시간 초기화 시각이 지났으면 memo skipped·메모 쓰기 0회", async () => {
  for (const [checkedMs, liveResetMs] of [[60_000, 2 * DAY], [-60_000, -3600_000]]) {
    const memo = memoOf(3 * DAY, checkedMs);
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
      await fillLive();
      assert.equal((await capBody(await post(save70))).memo, "skipped");
      assert.equal(memoWrites(calls).length, 0);
      assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
      assert.deepEqual(capAndWake(calls), [true, true]);
    }, { live: { pct: 10, resetsAt: inMs(liveResetMs) } });
  }
});

test("2.104.6 POST claude-cap: 메모 쓰기가 실패해도 200·memo failed, 잠금 % 저장과 엔진 깨우기는 함", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const j = await capBody(await post(save70));
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.deepEqual(capAndWake(calls), [true, true]);
  }, LIVE(), { failMemoWrites: 1 });
});

test("2.104.6 POST claude-cap: GET 이 쓴 뒤 메모 읽기가 실패하면 memo already·메모 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    const live = await fillLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const n = memoWrites(calls).length;
    opts.failMemoReads = true;
    const j = await capBody(await post(save70));
    assert.equal(j.memo, "already");
    assert.equal(memoWrites(calls).length, n);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.deepEqual(capAndWake(calls), [true, true]);
  }, LIVE());
});

test("2.104.6 POST claude-cap: 조회 뒤 엔진이 더 새 메모를 쓰면 skipped, 쓰기 직전 재조회가 실패하면 failed — 둘 다 메모 쓰기 0회, 저장은 진행", async () => {
  const c = weekMemo(reading(80, 60_000));
  for (const want of ["skipped", "failed"]) {
    const labels: Record<string, Record<string, string>> = {};
    await withRoute(labels, ENV_LIVE, async ({ post, calls }) => {
      await fillLive();
      const j = await capBody(await post(save70));
      assert.equal(j.memo, want);
      assert.equal(memoWrites(calls).length, 0);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.deepEqual(capAndWake(calls), [true, true]);
    }, LIVE(), { onHubRead: (n) => { // 1 = POST 의 최초 조회(아직 메모 없음), 2 = 쓰기 직전 재조회
      if (n === 1) return new Response("{}", { status: 404 });
      labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: c };
      return want === "failed" ? new Response("{}", { status: 500 }) : undefined;
    } });
  }
});

test("2.104.6 POST claude-cap: 더 새 값 B 의 메모 쓰기가 진행 중이면 성공·실패로 끝난 뒤에만 저장·깨우기(실시간 값이 낡음·조회 실패·토큰 없음 모두)", async () => {
  const cases: [string, Record<string, string | undefined>, LiveOpt][] = [["낡은 실시간 값", ENV_LIVE, LIVE()], ["실시간 조회 실패", ENV_LIVE, { fail: true }], ["실시간 토큰 없음", ENV, {}]];
  for (const [name, env, liveOpt] of cases) for (const ok of [true, false]) {
    const hold = gateOpen();
    // 낡은 실시간 값이면 메모 없음, 실시간 값이 없으면 유효한 저장소 메모가 있어야 저장할 수 있다.
    await withRoute(liveOpt.live ? {} : { [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, env, async ({ post, calls, labels, opts }) => {
      if (liveOpt.live) await fillLive(20_000);
      const next = reading(62, -5_000);
      const b = syncHub(next);
      await until("B 쓰기 시작", () => memoWrites(calls).length === 1);
      const from = calls.length;
      const p = post(save70);
      await postAtSync(calls, from);
      assert.deepEqual(capAndWake(calls), [false, false], `${name}: B 가 끝나기 전`);
      if (!ok) opts.failMemoWrites = 1;
      hold.open();
      assert.equal((await capBody(await p)).memo, "skipped", name);
      assert.equal(await b, ok ? "written" : "failed");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], ok ? weekMemo(next) : undefined);
      assert.deepEqual(capAndWake(calls), [true, true]);
    }, liveOpt, { holdMemoWrites: hold.promise });
  }
});

test("2.104.6 POST claude-cap: 자기 메모(A)를 쓰는 사이 GET 이 등록한 더 새 B 쓰기까지 끝난 뒤에만 저장·깨우기", async () => {
  for (const ok of [true, false]) {
    const [holdA, holdB] = [gateOpen(), gateOpen()];
    const liveOpt = LIVE();
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -60_000, 50) } }, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
      const a = await fillLive(20_000);
      const from = calls.length;
      const p = post(save70);
      await until("A 쓰기 시작", () => memoWrites(calls).length === 1);
      await postAtSync(calls, from);
      liveOpt.live.pct = 64;
      const b = await fillLive(10_000);
      const g = get();
      await turns();
      opts.holdMemoWrites = holdB.promise;
      holdA.open();
      await until("B 쓰기 시작", () => memoWrites(calls).length === 2);
      await turns();
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
      assert.deepEqual(capAndWake(calls), [false, false], "B 가 끝나기 전");
      if (!ok) opts.failMemoWrites = 1;
      holdB.open();
      assert.equal((await capBody(await p)).memo, "written");
      await g;
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(ok ? b : a));
      assert.deepEqual(capAndWake(calls), [true, true]);
    }, liveOpt, { holdMemoWrites: holdA.promise });
  }
});
