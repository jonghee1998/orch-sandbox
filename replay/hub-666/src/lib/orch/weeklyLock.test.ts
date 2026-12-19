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

/** 2.104.6 허브 메모 실패 흉내(참조로 넘겨 테스트 중간에 바꿀 수 있음): failMemoWrites=N → 허브 메모 라벨 PATCH·POST 처음 N번 500, failMemoReads → 메모 라벨 GET 500, holdHubMemoRead → 허브 메모 GET nth번째를 gate가 풀릴 때까지 멈춤. */
type GhOpt = { failMemoWrites?: number; failMemoReads?: boolean; holdHubMemoRead?: { nth: number; gate: Promise<void> }; holdMemoWrites?: { gate: Promise<void>; fail?: boolean }[] };
// holdMemoWrites: 허브 메모 라벨 PATCH를 차례로 gate가 풀릴 때까지 멈춘다(fail이면 풀린 뒤 500). 2.104.6 POST 대기 시험용.

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, opts: GhOpt = {}) {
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
    const failWrite = () => repo === HUB_REPO && (opts.failMemoWrites ?? 0) > 0 && (opts.failMemoWrites = opts.failMemoWrites! - 1, true);
    if (lm) {
      const name = decodeURIComponent(lm[1]);
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && repo === HUB_REPO && ++hubMemoReads === opts.holdHubMemoRead?.nth) await opts.holdHubMemoRead.gate;
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && opts.failMemoReads) return json(500, {});
      if (name === WEEKLY_MEMO_LABEL && method === "PATCH" && repo === HUB_REPO && opts.holdMemoWrites?.length) {
        const h = opts.holdMemoWrites.shift()!;
        await h.gate;
        if (h.fail) return json(500, {});
      }
      if (name === WEEKLY_MEMO_LABEL && method === "PATCH" && failWrite()) return json(500, {});
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST") {
      const b = JSON.parse(String(init!.body));
      if (b.name === WEEKLY_MEMO_LABEL && failWrite()) return json(500, {});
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

async function withRoute(labels: Record<string, Record<string, string>>, env: Record<string, string | undefined>, run: (h: { post: (b: unknown, h?: Record<string, string>) => Promise<Response>; get: (q?: string) => Promise<{ weeklyLock: ReturnType<typeof weeklyLockView> }>; calls: Call[]; labels: typeof labels; opts: GhOpt; liveOpt: LiveOpt }) => Promise<void>, liveOpt: LiveOpt = {}, opts: GhOpt = {}) {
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

// ---------------------------------------------------------------- 2.104.6 GET: 실시간 사용량을 허브 메모에 확실히 남김
// 재발 방지: 첫 쓰기가 실패하면 같은 실시간 값을 다시 쓰지 않아 엔진(허브 메모만 읽음)과 상황판 판정이 갈릴 수 있었다.

const memoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`));
/** 실시간 캐시를 채우고 그 값(=이어지는 GET들이 쓰는 값)을 주간 기록으로 돌려준다. */
async function fillLive(resetsAt: string, pct: number): Promise<WeekReading> {
  const lv = await claudeLive(process.env);
  assert.ok(lv?.ok, "가짜 실시간 조회 성공");
  return { pct, resetsAt, checkedAt: lv.checkedAt };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("2.104.6 GET: 첫 허브 메모 쓰기 500 → 다음 GET에서 실시간 값으로 다시 씀, 그 뒤 GET은 쓰기 0회", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const reading = await fillLive(live.resetsAt, 63);
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 기본 50%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기 500 → 허브 메모 없음");
    await get(); // 같은 60초 캐시 값
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(reading));
    const n = memoWrites(calls).length;
    const third = await get();
    assert.equal(memoWrites(calls).length, n, "성공 뒤 PATCH·POST 늘지 않음");
    assert.equal(third.weeklyLock.locked, true);
  }, { live }, { failMemoWrites: 1 });
});

test("2.104.6 GET 동시 두 번(캐시 채움): 허브 메모 PATCH 1회·POST 1회", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const reading = await fillLive(live.resetsAt, 63);
    await Promise.all([get(), get()]);
    const w = memoWrites(calls);
    assert.equal(w.filter((c) => c.method === "PATCH").length, 1);
    assert.equal(w.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(reading));
  }, { live });
});

test("2.104.6 GET: 이 프로세스가 A를 쓴 뒤 엔진이 바꾼 더 새 허브 메모 C는 그대로", async () => {
  const live = { pct: 60, resetsAt: inMs(2 * DAY) };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await fillLive(live.resetsAt, 60);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "A를 씀");
    const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 엔진이 더 새 값을 기록
    const n = memoWrites(calls).length;
    // 캐시 GET(옛 기록 → '써야 함'이지만 이미 성공한 A라 쓰기 없음) → fresh GET(C가 더 새로움 → newer) → 캐시 GET(이제 C)
    for (const [q, pct] of [["", 60], ["?fresh=1", 80], ["", 80]] as const) assert.equal((await get(q)).weeklyLock.reading?.pct, pct, q);
    assert.equal(memoWrites(calls).length, n, "PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live });
});

test("2.104.6 GET: A 쓴 뒤 엔진이 더 새 C(같은 값)를 쓰면 B가 와도 쓰기 0회, C 문자열 그대로", async () => {
  const resetsAt = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels, liveOpt }) => {
    await fillLive(resetsAt, 61);
    await get(); // A(61%) 씀
    const C = weekMemo({ pct: 60, resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    await pause(2);
    resetLiveCacheForTest();
    liveOpt.live = { pct: 60, resetsAt };
    const B = await fillLive(resetsAt, 60); // A보다 새롭고 C보다 옛것, C와 같은 값
    assert.ok(Date.parse(B.checkedAt) < Date.parse(parseWeekMemo(C)!.checkedAt));
    const n = memoWrites(calls).length;
    const memoReads = () => calls.filter((c) => c.method === "GET" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`).length;
    const r0 = memoReads();
    await get("?fresh=1");
    assert.equal(memoReads() - r0, 1, "더 새 메모는 값이 같아도 newer로 먼저 분류 → 쓰기 직전 다시 읽기조차 안 함");
    await get();
    assert.equal(memoWrites(calls).length, n, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 61, resetsAt } });
});

test("2.104.6 GET: 허브 메모 읽기 500이면 쓰지 않고, 다시 읽히면 더 새 값 C를 보존", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  const C = weekMemo({ pct: 80, resetsAt: live.resetsAt, checkedAt: inMs(60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await fillLive(live.resetsAt, 63);
    const v = await get();
    assert.equal(v.weeklyLock.reading?.pct, 63, "메모를 못 읽어도 화면은 실시간 값");
    assert.equal(memoWrites(calls).length, 0, "확인 불능 → 쓰기 0회");
    opts.failMemoReads = false;
    await get(); // 주간 기록 캐시는 아직 빈 값(낡음) → 쓰기 직전 다시 읽어 C 보존
    await get("?fresh=1");
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live }, { failMemoReads: true });
});

test("2.104.6 GET: 낡은 캐시여도 쓰기 직전 다시 읽어 엔진이 쓴 더 새 C를 보존", async () => {
  const resetsAt = inMs(2 * DAY);
  const old = weekMemo({ pct: 40, resetsAt, checkedAt: inMs(-10 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ get, calls, labels, liveOpt }) => {
    assert.equal((await get()).weeklyLock.reading?.pct, 40, "실시간 실패 → 주간 기록 캐시에 옛 메모");
    const C = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C; // 캐시가 모르는 사이 엔진이 기록
    liveOpt.fail = false;
    resetLiveCacheForTest();
    await fillLive(resetsAt, 63);
    await get(); // 캐시는 옛 메모 → '써야 함'으로 판단하지만 다시 읽어 보존
    assert.equal(memoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 63, resetsAt }, fail: true });
});

test("2.104.6 GET: A 다시 읽기가 늦는 동안 더 새 B(same) GET이 오면 A는 쓰지 않고 메모 보존", async () => {
  const resetsAt = inMs(2 * DAY);
  const memo = weekMemo({ pct: 60, resetsAt, checkedAt: inMs(-10 * 60_000) });
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  // 허브 메모 GET 1번째 = 첫 GET의 주간 기록 읽기, 2번째 = A 쓰기 직전 다시 읽기(여기서 멈춤)
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ get, calls, labels, liveOpt }) => {
    await fillLive(resetsAt, 61);
    const g1 = get(); // A(61%) → 써야 함 → 다시 읽기에서 멈춤
    await pause(20);
    resetLiveCacheForTest();
    liveOpt.live = { pct: 60, resetsAt };
    await pause(2);
    await fillLive(resetsAt, 60); // B(60%) = 허브 메모와 같은 값, 더 새 확인 시각
    const g2 = get("?fresh=1"); // B → skip "same"이어도 syncWeekMemo를 불러 최신으로 등록
    await pause(20);
    release();
    await Promise.all([g1, g2]);
    assert.equal(memoWrites(calls).length, 0, "낡은 A는 PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 61, resetsAt } }, { holdHubMemoRead: { nth: 2, gate } });
});

test("2.104.6 GET: 쓰기 토큰이 없으면 메모 쓰기 호출 0회, 화면 값은 그대로", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({}, { ...ENV_LIVE, ORCH_GITHUB_TOKEN: undefined, GITHUB_READ_TOKEN: "ghp_read_only" }, async ({ get, calls }) => {
    const reading = await fillLive(live.resetsAt, 63);
    for (let i = 0; i < 2; i++) {
      const v = await get();
      assert.deepEqual(v.weeklyLock.reading, reading);
      assert.equal(v.weeklyLock.locked, true);
    }
    assert.equal(githubWrites(calls).length, 0);
  }, { live });
});

test("2.104.6 GET 경계: 허브 메모 확인 시각이 실시간과 같으면 같은 값·다른 값 모두 쓰지 않음", async () => {
  const live = { pct: 63, resetsAt: inMs(2 * DAY) };
  await withRoute({ [HUB_REPO]: {} }, ENV_LIVE, async ({ get, calls, labels }) => {
    const r = await fillLive(live.resetsAt, 63);
    for (const memo of [weekMemo({ ...r, pct: 70 }), weekMemo(r)]) {
      labels[HUB_REPO][WEEKLY_MEMO_LABEL] = memo;
      await get("?fresh=1");
      assert.equal(memoWrites(calls).length, 0);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], memo);
    }
  }, { live });
});

// ---------------------------------------------------------------- 2.104.6 POST claude-cap: 엔진을 깨우기 전에 실시간 사용량 메모부터
// 재발 방지: 잠금 % 저장이 메모보다 먼저 엔진을 깨우면, 엔진이 옛 메모를 읽고 상황판과 다르게 판정할 수 있었다.

const encLabel = (n: string) => encodeURIComponent(n);
const labelWrites = (calls: Call[], label: string) => calls.filter((c) => c.host === "api.github.com" && c.path.startsWith(`/repos/${HUB_REPO}/labels`) && ((c.method === "PATCH" && c.path.endsWith(`/${encLabel(label)}`)) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body ?? "{}").name === label)));
const hubMemoWrites = (calls: Call[]) => labelWrites(calls, WEEKLY_MEMO_LABEL);
const capWrites = (calls: Call[]) => labelWrites(calls, WEEKLY_CAP_LABEL);
const memoPatches = (calls: Call[]) => calls.filter((c) => c.method === "PATCH" && c.path === `/repos/${HUB_REPO}/labels/${encLabel(WEEKLY_MEMO_LABEL)}`);
const dispatchCalls = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches"));
const deferred = () => { let resolve!: () => void; const gate = new Promise<void>((r) => { resolve = r; }); return { gate, resolve }; };
async function until(cond: () => boolean, what: string) {
  for (let i = 0; i < 500 && !cond(); i++) await pause(2);
  assert.ok(cond(), what);
}
/** 이벤트 루프를 충분히 돌린다(가짜 fetch는 즉시 응답하므로 이 안에 갈 데까지 간다). */
const settle = async () => { for (let i = 0; i < 5; i++) { await pause(10); await Promise.resolve(); } };
const syncWrite = (x: WeekReading, ctx: { beginWrite: () => boolean }) => writeWeekMemo(x, process.env, undefined, { beginWrite: ctx.beginWrite });
const repoMemoReads = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === `/repos/${REPO}/labels/${encLabel(WEEKLY_MEMO_LABEL)}`).length;
type CapBody = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };

test("2.104.6 POST (a) 실시간만 유효(메모 없음): memo written, 허브 메모 쓰기가 첫 dispatches·허브 cap 저장보다 먼저", async () => {
  const resetsAt = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const A = await fillLive(resetsAt, 63);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "written");
    assert.equal(j.stored, `70@${resetsAt}`);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    const m = calls.indexOf(hubMemoWrites(calls)[0]);
    const cap = calls.indexOf(capWrites(calls)[0]);
    const dis = calls.indexOf(dispatchCalls(calls)[0]);
    assert.ok(m >= 0 && cap >= 0 && dis >= 0);
    assert.ok(m < dis, "메모 쓰기 < 첫 dispatches");
    assert.ok(m < cap, "메모 쓰기 < 허브 cap 저장");
  }, { live: { pct: 63, resetsAt } });
});

test("2.104.6 POST (b) 메모가 실시간보다 새로움 → memo skipped, 허브 메모 쓰기 0회, 저장소 메모 그대로", async () => {
  const memoReset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: memoReset, checkedAt: inMs(60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive(inMs(2 * DAY), 10);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "skipped");
    assert.equal(j.stored, `70@${memoReset}`);
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.ok(capWrites(calls).length > 0 && dispatchCalls(calls).length > 0);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (c) 실시간 resetsAt이 지남 + 유효 메모 → memo skipped, 메모 쓰기 0회", async () => {
  const reset = inMs(3 * DAY);
  const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive(inMs(-3600_000), 10);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "skipped");
    assert.equal(j.stored, `70@${reset}`);
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST (d) 허브 메모 쓰기 실패 → 200·memo failed, 허브 cap 저장·dispatches는 함", async () => {
  const resetsAt = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive(resetsAt, 63);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapBody;
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${resetsAt}`);
    assert.ok(dispatchCalls(calls).length > 0);
  }, { live: { pct: 63, resetsAt } }, { failMemoWrites: 5 });
});

test("2.104.6 POST (e) GET이 쓴 뒤 메모 읽기 실패 → memo already, 이 POST 동안 허브 메모 쓰기 0회, cap 저장·dispatches 있음", async () => {
  const resetsAt = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
    const A = await fillLive(resetsAt, 63);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "GET이 씀");
    const n = hubMemoWrites(calls).length;
    assert.ok(n > 0);
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapBody).memo, "already");
    assert.equal(hubMemoWrites(calls).length, n, "허브 메모 PATCH·POST 늘지 않음");
    assert.ok(capWrites(calls).length > 0 && dispatchCalls(calls).length > 0);
  }, { live: { pct: 63, resetsAt } });
});

test("2.104.6 POST: 쓰기 직전 재조회에서 엔진이 쓴 더 새 메모 발견 → memo skipped, 메모 쓰기 0회, 기존 문자열 그대로, cap 저장·dispatches 진행", async () => {
  const resetsAt = inMs(2 * DAY);
  const { gate, resolve } = deferred();
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive(resetsAt, 63);
    const pp = post({ action: "claude-cap", value: 70 });
    const hubReads = () => calls.filter((c) => c.method === "GET" && c.path === `/repos/${HUB_REPO}/labels/${encLabel(WEEKLY_MEMO_LABEL)}`).length;
    await until(() => hubReads() >= 2, "쓰기 직전 재조회(허브 메모 두 번째 읽기)에 닿음");
    const C = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(60_000) });
    labels[HUB_REPO] = { ...labels[HUB_REPO], [WEEKLY_MEMO_LABEL]: C }; // 최초 조회 뒤 엔진이 더 새 메모를 기록
    resolve();
    const r = await pp;
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapBody).memo, "skipped");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${resetsAt}`);
    assert.ok(dispatchCalls(calls).length > 0);
  }, { live: { pct: 63, resetsAt } }, { holdHubMemoRead: { nth: 2, gate } });
});

test("2.104.6 POST: 쓰기 직전 재조회 실패 → memo failed, 메모 쓰기 0회, cap 저장·dispatches 진행", async () => {
  const resetsAt = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive(resetsAt, 63);
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapBody).memo, "failed");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${resetsAt}`);
    assert.ok(dispatchCalls(calls).length > 0);
  }, { live: { pct: 63, resetsAt } }, { failMemoReads: true });
});

test("2.104.6 POST (f) 진행 중인 더 새 쓰기 B가 끝날 때까지(성공·실패 모두) 낡은 값 A의 POST는 cap 저장·dispatches를 하지 않음", async () => {
  for (const fail of [false, true]) {
    const resetsAt = inMs(2 * DAY);
    const hold = deferred();
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
      const A = await fillLive(resetsAt, 63);
      await pause(3);
      const B: WeekReading = { pct: 64, resetsAt, checkedAt: new Date().toISOString() };
      assert.ok(Date.parse(B.checkedAt) > Date.parse(A.checkedAt));
      const bp = syncWeekMemo(B, syncWrite);
      await until(() => memoPatches(calls).length === 1, "B의 허브 메모 쓰기가 시작돼 멈춤");
      const pp = post({ action: "claude-cap", value: 70 });
      let done = false;
      void pp.then(() => { done = true; });
      await until(() => repoMemoReads(calls) >= 1, "POST가 본문 파싱·메모 조회를 끝냄");
      await settle();
      assert.equal(capWrites(calls).length, 0, "지연 중 허브 cap 쓰기 0회");
      assert.equal(dispatchCalls(calls).length, 0, "지연 중 dispatches 0회");
      assert.equal(done, false);
      hold.resolve();
      assert.equal(await bp, fail ? "failed" : "written");
      const r = await pp;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapBody).memo, "skipped");
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], `70@${resetsAt}`);
      assert.ok(dispatchCalls(calls).length > 0);
      assert.ok(calls.indexOf(capWrites(calls)[0]) > calls.indexOf(hubMemoWrites(calls)[0]));
      if (!fail) assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B));
    }, { live: { pct: 63, resetsAt } }, { holdMemoWrites: [{ gate: hold.gate, fail }] });
  }
});

test("2.104.6 POST (g) 실시간 값이 없는 유효한 POST도 진행 중인 메모 쓰기가 끝날 때까지 기다림(성공·실패, 토큰 없음·조회 실패)", async () => {
  const modes: [string, Record<string, string | undefined>, LiveOpt][] = [["토큰 없음", ENV, {}], ["조회 실패", ENV_LIVE, { fail: true }]];
  for (const [mode, env, liveOpt] of modes) for (const fail of [false, true]) {
    const reset = inMs(3 * DAY);
    const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
    const hold = deferred();
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, env, async ({ post, calls, labels }) => {
      const B: WeekReading = { pct: 40, resetsAt: reset, checkedAt: new Date().toISOString() };
      const bp = syncWeekMemo(B, syncWrite);
      await until(() => memoPatches(calls).length === 1, `${mode}: B 쓰기가 시작돼 멈춤`);
      const pp = post({ action: "claude-cap", value: 70 });
      let done = false;
      void pp.then(() => { done = true; });
      await until(() => repoMemoReads(calls) >= 1, `${mode}: POST가 조회를 끝냄`);
      await settle();
      assert.equal(capWrites(calls).length, 0, `${mode}: 지연 중 cap 쓰기 0회`);
      assert.equal(dispatchCalls(calls).length, 0, `${mode}: 지연 중 dispatches 0회`);
      assert.equal(done, false);
      hold.resolve();
      await bp;
      const r = await pp;
      assert.equal(r.status, 200);
      const j = (await r.json()) as CapBody;
      assert.equal(j.memo, "skipped");
      assert.equal(j.stored, `70@${reset}`);
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      assert.ok(dispatchCalls(calls).length > 0);
    }, liveOpt, { holdMemoWrites: [{ gate: hold.gate, fail }] });
  }
});

test("2.104.6 POST: A 진행 중에 GET B가 등록되면 A가 끝나도 B가 성공·실패하기 전까지 cap 저장·dispatches 0회", async () => {
  for (const fail of [false, true]) {
    const resetsAt = inMs(2 * DAY);
    const g1 = deferred(), g2 = deferred();
    await withRoute({}, ENV_LIVE, async ({ post, get, calls, labels, liveOpt }) => {
      await fillLive(resetsAt, 63);
      const pp = post({ action: "claude-cap", value: 70 }); // POST A: 메모 쓰기 A가 멈춤
      await until(() => memoPatches(calls).length === 1, "A 쓰기가 시작돼 멈춤");
      resetLiveCacheForTest();
      liveOpt.live = { pct: 64, resetsAt };
      await pause(3);
      const B = await fillLive(resetsAt, 64);
      const gp = get("?fresh=1"); // GET B 등록(A가 진행 중이라 한 칸에 대기)
      await settle();
      g1.resolve(); // A 끝
      await until(() => memoPatches(calls).length === 2, "B 쓰기가 시작돼 멈춤");
      await settle();
      assert.equal(capWrites(calls).length, 0, "B가 끝나기 전 cap 저장 0회");
      assert.equal(dispatchCalls(calls).length, 0, "B가 끝나기 전 엔진 깨우기 0회");
      g2.resolve();
      await gp;
      const r = await pp;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapBody).memo, "written");
      assert.ok(capWrites(calls).length > 0 && dispatchCalls(calls).length > 0);
      if (fail) assert.notEqual(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B), "B 쓰기 실패 → 메모는 A 값");
      else assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(B));
    }, { live: { pct: 63, resetsAt } }, { holdMemoWrites: [{ gate: g1.gate }, { gate: g2.gate, fail }] });
  }
});

test("2.104.6 POST: 이미 기다리는 중에 더 새 쓰기가 들어와도 그 쓰기까지 끝나야 cap 저장·dispatches", async () => {
  for (const fail of [false, true]) {
    const reset = inMs(3 * DAY);
    const memo = weekMemo({ pct: 63, resetsAt: reset, checkedAt: inMs(-60_000) });
    const g1 = deferred(), g2 = deferred(), g3 = deferred();
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ post, calls }) => {
      const B1: WeekReading = { pct: 40, resetsAt: reset, checkedAt: new Date().toISOString() };
      const b1 = syncWeekMemo(B1, syncWrite);
      await until(() => memoPatches(calls).length === 1, "B1 쓰기가 시작돼 멈춤");
      const pp = post({ action: "claude-cap", value: 70 });
      await until(() => repoMemoReads(calls) >= 1, "POST가 조회를 끝내고 기다리는 중");
      await settle();
      await pause(3);
      const b2 = syncWeekMemo({ ...B1, pct: 41, checkedAt: new Date().toISOString() }, syncWrite); // 기다리는 중에 새 쓰기 등록
      g1.resolve();
      await b1;
      await until(() => memoPatches(calls).length === 2, "B2 쓰기가 시작돼 멈춤");
      await settle();
      assert.equal(capWrites(calls).length, 0, "B2가 끝나기 전 cap 저장 0회");
      assert.equal(dispatchCalls(calls).length, 0, "B2가 끝나기 전 엔진 깨우기 0회");
      await pause(3);
      const b3 = syncWeekMemo({ ...B1, pct: 42, checkedAt: new Date().toISOString() }, syncWrite); // B2를 기다리는 중에 또 새 쓰기
      g2.resolve();
      await b2;
      await until(() => memoPatches(calls).length === 3, "B3 쓰기가 시작돼 멈춤");
      await settle();
      assert.equal(capWrites(calls).length, 0, "B3가 끝나기 전 cap 저장 0회");
      assert.equal(dispatchCalls(calls).length, 0, "B3가 끝나기 전 엔진 깨우기 0회");
      g3.resolve();
      await b3;
      const r = await pp;
      assert.equal(r.status, 200);
      assert.ok(capWrites(calls).length > 0 && dispatchCalls(calls).length > 0);
    }, {}, { holdMemoWrites: [{ gate: g1.gate }, { gate: g2.gate, fail }, { gate: g3.gate, fail }] });
  }
});
