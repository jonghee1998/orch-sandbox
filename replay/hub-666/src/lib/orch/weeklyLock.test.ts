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

/** 2.104.6 허브 메모 실패 흉내(테스트가 중간에 바꿀 수 있게 참조로 넘김): 허브 메모 라벨 PATCH·POST 처음 N번 500, 메모 라벨 GET 500. */
type MemoOpt = {
  failMemoWrites?: number;
  failMemoReads?: boolean;
  /** 수정 1회차: 이 라벨 GET을 처음 times번(없으면 매번) 응답 없이 멈춤(AbortSignal이 오면 중단). */
  hangReads?: { repo: string; name: string; times?: number }[];
  /** 수정 1회차: 라벨 읽기·메모 쓰기 제한 시간(ms) 주입. */
  timeoutMs?: number;
  /** 2.104.6 Step 2: 허브 메모 라벨 쓰기(PATCH·생성 POST)의 description이 match면 until이 풀릴 때까지 응답을 미룸. fail이면 풀린 뒤 500. */
  holdMemoWrites?: { match: (description: string) => boolean; until: Promise<void>; fail?: boolean }[];
  /** 수정 1회차: 이 저장소 메모 라벨의 n번째 GET은 values[n](null이면 404)을 줌. 끝을 넘으면 마지막 값 반복. */
  memoReadScript?: { repo: string; values: (string | null)[] };
};

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, memoOpt: MemoOpt = {}) {
  const calls: Call[] = [];
  const hung = new Map<object, number>();
  const hangRead = (repo: string, name: string) => {
    const h = memoOpt.hangReads?.find((x) => x.repo === repo && x.name === name);
    if (!h) return false;
    const n = hung.get(h) ?? 0;
    if (h.times !== undefined && n >= h.times) return false;
    hung.set(h, n + 1);
    return true;
  };
  let scriptReads = 0;
  let memoWriteFails = 0;
  const failMemoWrite = () => { if (memoWriteFails < (memoOpt.failMemoWrites ?? 0)) { memoWriteFails++; return true; } return false; };
  const holdWrite = async (body: unknown) => {
    const d = String(JSON.parse(String(body)).description ?? "");
    const h = memoOpt.holdMemoWrites?.find((x) => x.match(d));
    if (!h) return false;
    await h.until;
    return !!h.fail;
  };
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
      if (method === "GET" && hangRead(repo, name)) return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && memoOpt.failMemoReads) return json(500, { message: "boom" });
      if (name === WEEKLY_MEMO_LABEL && method === "GET" && memoOpt.memoReadScript?.repo === repo) {
        const vals = memoOpt.memoReadScript.values;
        const v = vals[Math.min(scriptReads++, vals.length - 1)];
        return v == null ? json(404, { message: "Not Found" }) : json(200, { name, description: v });
      }
      if (name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && method === "PATCH" && await holdWrite(init!.body)) return json(500, { message: "boom" });
      if (name === WEEKLY_MEMO_LABEL && repo === HUB_REPO && method === "PATCH" && failMemoWrite()) return json(500, { message: "boom" });
      if (method === "GET") return labels[repo]?.[name] == null ? json(404, { message: "Not Found" }) : json(200, { name, description: labels[repo][name] });
      if (method === "PATCH") {
        if (labels[repo]?.[name] == null) return json(404, { message: "Not Found" });
        labels[repo][name] = JSON.parse(String(init!.body)).description;
        return json(200, {});
      }
    }
    if (rest === "/labels" && method === "POST" && repo === HUB_REPO && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL && await holdWrite(init!.body)) return json(500, { message: "boom" });
    if (rest === "/labels" && method === "POST" && repo === HUB_REPO && JSON.parse(String(init!.body)).name === WEEKLY_MEMO_LABEL && failMemoWrite()) return json(500, { message: "boom" });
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
  setWeekMemoTimeoutForTest(opts.timeoutMs ?? null);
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

// ---------------------------------------------------------------- 2.104.6 GET: 실시간 사용량 허브 메모 다시 쓰기
// 실시간 값은 claudeLive 를 먼저 불러 60초 캐시를 채운다(nowMs 를 주면 그 시각이 checkedAt). 이어지는 GET 들은 같은 값을 쓴다.

const memoLabelPath = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`;
/** 허브 메모 라벨 쓰기(PATCH 메모 라벨, POST /labels) — 허브 라벨 경로만. */
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === memoLabelPath) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`)));
async function fillLive(nowMs?: number): Promise<WeekReading> {
  const lv = await claudeLive(process.env, nowMs !== undefined, nowMs ?? Date.now());
  assert.ok(lv?.ok && lv.sevenDay?.resetsAt, "실시간 값을 캐시에 채움");
  return { pct: lv.sevenDay.pct, resetsAt: lv.sevenDay.resetsAt, checkedAt: lv.checkedAt };
}

test("2.104.6 첫 허브 메모 쓰기 500 → 다음 GET에서 다시 써서 메모 = 실시간 값, 그 뒤 GET은 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 기본 50% — 화면 값은 쓰기 실패와 상관없음");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기는 500");
    assert.equal(hubMemoWrites(calls).length, 1);
    await get();
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], weekMemo(live), "같은 캐시 값으로 다시 써서 성공");
    const n = hubMemoWrites(calls).length;
    await get();
    assert.equal(hubMemoWrites(calls).length, n, "성공 뒤에는 쓰지 않음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 캐시 채운 동시 GET 두 번 → 허브 메모 PATCH 1회·POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    await Promise.all([get(), get()]);
    assert.equal(calls.filter((c) => c.method === "PATCH" && c.path === memoLabelPath).length, 1);
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 이 프로세스가 A를 쓴 뒤 엔진이 쓴 더 새 C는 GET 뒤에도 그대로", async () => {
  const resetsAt = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await fillLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A), "이 프로세스가 A를 씀");
    const C = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(2 * 60_000) }); // 엔진이 더 새 값으로
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    const n = hubMemoWrites(calls).length;
    await get();
    const fresh = await get("?fresh=1");
    assert.equal(fresh.weeklyLock.reading?.pct, 80, "화면은 더 새 C");
    assert.equal(hubMemoWrites(calls).length, n, "허브 메모 쓰기 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt } });
});

test("2.104.6 A 쓰기 뒤 엔진 C(같은 값·더 새), A보다 새롭고 C보다 오래된 B → PATCH·POST 0회", async () => {
  const resetsAt = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const A = await fillLive(Date.now() - 30_000);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(A));
    const C = weekMemo({ pct: 60, resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    liveOpt.live = { pct: 60, resetsAt };
    const B = await fillLive(Date.now() - 10_000);
    assert.ok(Date.parse(A.checkedAt) < Date.parse(B.checkedAt) && Date.parse(B.checkedAt) < Date.parse(parseWeekMemo(C)!.checkedAt));
    const n = hubMemoWrites(calls).length;
    const hubReads = () => calls.filter((c) => c.method === "GET" && c.path === memoLabelPath).length;
    const r0 = hubReads();
    await get("?fresh=1");
    await get();
    assert.equal(hubReads() - r0, 1, "화면용 읽기 1회뿐 — newer 로 분류돼 쓰기 직전 재조회조차 하지 않음");
    assert.equal(hubMemoWrites(calls).length, n, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C, "C 문자열 그대로");
  }, liveOpt);
});

test("2.104.6 낡은 캐시: 상황판이 못 본 더 새 엔진 메모도 쓰기 직전 다시 읽어 보존", async () => {
  const resetsAt = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    await fillLive(Date.now() - 30_000);
    await get(); // 저장소 캐시(60초)는 메모 없음 상태로 남는다
    const C = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    liveOpt.live = { pct: 62, resetsAt };
    await fillLive(Date.now() - 10_000);
    const n = hubMemoWrites(calls).length;
    const reads = calls.filter((c) => c.method === "GET" && c.path === memoLabelPath).length;
    await get();
    assert.ok(calls.filter((c) => c.method === "GET" && c.path === memoLabelPath).length > reads, "쓰기 직전 허브를 다시 읽음");
    assert.equal(hubMemoWrites(calls).length, n, "더 새 C를 덮지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, liveOpt);
});

test("2.104.6 첫 허브 읽기 500 → 쓰지 않고 엔진 메모 보존", async () => {
  const resetsAt = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await fillLive();
    const v = await get();
    assert.equal(v.weeklyLock.reading?.pct, 60, "메모를 못 읽어 화면은 실시간 값");
    await get();
    assert.equal(hubMemoWrites(calls).length, 0, "확인 불능이면 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    opts.failMemoReads = false;
    await get("?fresh=1");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt } }, { failMemoReads: true });
});

test("2.104.6 쓰기 토큰 없으면 GET 200, GitHub 쓰기 0회", async () => {
  await withRoute({}, { ...ENV_LIVE, ORCH_GITHUB_TOKEN: undefined, GITHUB_READ_TOKEN: "ghp_read_only" }, async ({ get, calls, labels }) => {
    await fillLive();
    const v = await get();
    assert.equal(v.weeklyLock.reading?.pct, 63);
    await get();
    assert.equal(githubWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO], undefined);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

// ---------------------------------------------------------------- 수정 1회차(Codex 지적 2·3)

/** GET이 ms 안에 끝나지 않으면 실패(고치기 전 코드가 테스트를 멈춰 세우지 않게). */
async function within<T>(p: Promise<T>, ms = 3_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`GET이 ${ms}ms 안에 끝나지 않음`)), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

test("2.104.6 낡은 캐시: 실시간과 같은 확인 시각의 다른 엔진 메모(80%·40%)는 쓰기 직전 다시 읽어 보존", async () => {
  const resetsAt = inMs(2 * DAY);
  for (const pct of [80, 40]) {
    const liveOpt: LiveOpt = { live: { pct: 60, resetsAt }, fail: true };
    await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
      await get(); // 실시간 실패 → 쓰기 없음. 저장소 캐시(60초)는 '메모 없음'으로 남는다
      assert.equal(hubMemoWrites(calls).length, 0);
      liveOpt.fail = false;
      const live = await fillLive(Date.now()); // 실패 결과도 캐시되므로 강제로 다시 읽음
      const E = weekMemo({ pct, resetsAt: live.resetsAt, checkedAt: live.checkedAt }); // 엔진이 같은 확인 시각에 다른 값을 씀
      labels[HUB_REPO] = { [WEEKLY_MEMO_LABEL]: E };
      const reads = calls.filter((c) => c.method === "GET" && c.path === memoLabelPath).length;
      const v = await get();
      assert.equal(v.weeklyLock.reading?.pct, 60, "캐시가 낡아 화면은 실시간 값");
      assert.ok(calls.filter((c) => c.method === "GET" && c.path === memoLabelPath).length > reads, "쓰기 직전 다시 읽음");
      await get();
      assert.equal(hubMemoWrites(calls).length, 0, `${pct}%: PATCH·POST 0회`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], E, "엔진 메모 그대로");
    }, liveOpt);
  }
});

test("2.104.6 화면용 허브 메모 읽기가 응답 없으면 제한 시간 뒤 GET 200, 더 새 허브 메모 보존", async () => {
  const resetsAt = inMs(2 * DAY);
  const C = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(2 * 60_000) });
  // (가) 허브 메모 GET이 매번 응답 없음: 화면용 읽기·쓰기 직전 재조회 모두 시간 초과 → GET 200, 쓰기 0회
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await fillLive();
    const v = await within(get());
    assert.equal(v.weeklyLock.reading?.pct, 60, "메모를 못 읽어 화면은 실시간 값");
    await within(get());
    assert.equal(hubMemoWrites(calls).length, 0, "확인 불능이면 쓰지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, { live: { pct: 60, resetsAt } }, { timeoutMs: 40, hangReads: [{ repo: HUB_REPO, name: WEEKLY_MEMO_LABEL }] });
  // (나) 화면용 첫 읽기만 응답 없음: 쓰기 직전 재조회가 더 새 C를 읽어 보존
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, calls, labels }) => {
    await fillLive();
    const v = await within(get());
    assert.equal(v.weeklyLock.reading?.pct, 60);
    assert.equal(calls.filter((c) => c.method === "GET" && c.path === memoLabelPath).length, 2, "화면용 읽기(시간 초과) + 쓰기 직전 재조회");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    const fresh = await within(get("?fresh=1"));
    assert.equal(fresh.weeklyLock.reading?.pct, 80, "다시 읽히면 화면도 더 새 C");
    assert.equal(hubMemoWrites(calls).length, 0);
  }, { live: { pct: 60, resetsAt } }, { timeoutMs: 40, hangReads: [{ repo: HUB_REPO, name: WEEKLY_MEMO_LABEL, times: 1 }] });
});

test("2.104.6 잠금 % 라벨·다른 저장소 메모 읽기가 응답 없어도 GET 200", async () => {
  const resetsAt = inMs(2 * DAY);
  const memo = weekMemo({ pct: 30, resetsAt, checkedAt: new Date().toISOString() });
  await withRoute({ [HUB_REPO]: { [WEEKLY_CAP_LABEL]: `70@${resetsAt}` }, [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV, async ({ get }) => {
    const v = await within(get());
    assert.equal(v.weeklyLock.cap, 50, "잠금 % 라벨을 못 읽으면 기본 50");
    assert.equal(v.weeklyLock.reading, null, "저장소 메모를 못 읽음");
    const again = await within(get("?fresh=1"));
    assert.equal(again.weeklyLock.cap, 70, "다시 읽히면 저장 값");
    assert.equal(again.weeklyLock.reading?.pct, 30);
  }, {}, { timeoutMs: 40, hangReads: [{ repo: HUB_REPO, name: WEEKLY_CAP_LABEL, times: 1 }, { repo: REPO, name: WEEKLY_MEMO_LABEL, times: 1 }] });
});

// ---------------------------------------------------------------- 2.104.6 Step 2: POST claude-cap — 엔진을 깨우기 전에 실시간 메모부터
const tick = () => new Promise<void>((r) => setImmediate(r));
async function settle(n = 40) { for (let i = 0; i < n; i++) await tick(); }
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); return { promise, resolve }; };
const capPath = `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_CAP_LABEL)}`;
/** 허브 orch:claude-cap 라벨 쓰기(PATCH 또는 생성 POST). */
const capWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === capPath) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body ?? "{}").name === WEEKLY_CAP_LABEL)));
const dispatchPosts = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches"));
/** 허브 *메모* 라벨 쓰기만(생성 POST는 라벨 이름이 메모일 때만). */
const memoOnlyWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === memoLabelPath) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && JSON.parse(c.body ?? "{}").name === WEEKLY_MEMO_LABEL)));
const memoWriteFn = (x: WeekReading, ctx: { beforeWrite: () => boolean; isOwn: (m: WeekReading) => boolean }) => writeWeekMemo(x, process.env, undefined, { beforeWrite: ctx.beforeWrite, isOwn: ctx.isOwn });
type CapRes = { ok: boolean; cap: number; stored: string; woke: unknown; memo: string };
/** POST 를 시작하고, 저장소 메모 읽기(본문 파싱·조회의 끝)가 지난 뒤 이벤트 루프를 더 돌려 동기화 지점에 닿게 한다. */
async function startCapPost(post: (b: unknown) => Promise<Response>, calls: Call[]) {
  const n = calls.length;
  const state = { done: false };
  const res = post({ action: "claude-cap", value: 70 }).then((r) => { state.done = true; return r; });
  for (let i = 0; i < 400 && !calls.slice(n).some((c) => c.method === "GET" && c.path === `/repos/${REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`); i++) await tick();
  await settle();
  return { res, state };
}
const nextMin = (r: WeekReading, pct = r.pct): WeekReading => ({ ...r, pct, checkedAt: new Date(Date.parse(r.checkedAt) + 60_000).toISOString() });
const hubMemoPatchCount = (calls: Call[]) => calls.filter((c) => c.method === "PATCH" && c.path === memoLabelPath).length;
async function untilCall(pred: () => boolean) { for (let i = 0; i < 400 && !pred(); i++) await tick(); assert.ok(pred(), "기대한 호출이 생김"); }

test("2.104.6 POST (a) 메모 없음·실시간만 유효 → 허브 메모가 dispatches·cap 저장보다 먼저, memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    const j = (await r.json()) as CapRes;
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const gh = calls.filter((c) => c.host === "api.github.com");
    const memoIdx = gh.findIndex((c) => memoOnlyWrites([c]).length === 1);
    const dispatchIdx = gh.findIndex((c) => dispatchPosts([c]).length === 1);
    const capIdx = gh.findIndex((c) => capWrites([c]).length === 1);
    assert.ok(memoIdx >= 0 && dispatchIdx >= 0 && capIdx >= 0);
    assert.ok(memoIdx < dispatchIdx, "메모 쓰기가 첫 dispatches보다 먼저");
    assert.ok(memoIdx < capIdx, "메모 쓰기가 cap 저장보다 먼저");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (b) 메모가 실시간보다 새로움 → memo skipped, 메모 쓰기 0회", async () => {
  const memo = memoOf(3 * DAY, 60_000);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, "skipped");
    assert.equal(memoOnlyWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.ok(capWrites(calls).length >= 1);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (c) 실시간 resetsAt 지남 + 유효 메모 → memo skipped, 메모 쓰기 0회", async () => {
  const memo = memoOf(3 * DAY);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, "skipped");
    assert.equal(memoOnlyWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST (d) 허브 메모 쓰기 실패 → 200, memo failed, cap 저장·dispatches 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, "failed");
    assert.ok(memoOnlyWrites(calls).length >= 1);
    assert.match(labels[HUB_REPO][WEEKLY_CAP_LABEL], /^70@/);
    assert.ok(dispatchPosts(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 POST (e) GET이 쓴 뒤 메모 읽기 실패 → memo already, 허브 메모 쓰기 늘지 않음", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    const live = await fillLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), "GET이 씀");
    const n = memoOnlyWrites(calls).length;
    const dn = dispatchPosts(calls).length;
    opts.failMemoReads = true;
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, "already");
    assert.equal(memoOnlyWrites(calls).length, n, "이 POST 동안 허브 메모 PATCH·POST 0회");
    assert.ok(capWrites(calls).length >= 1);
    assert.ok(dispatchPosts(calls).length > dn);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (f) 진행 중인 더 새 쓰기가 끝나기 전엔 cap 저장·dispatches 0회(성공·실패 모두)", async () => {
  for (const fail of [false, true]) {
    const gate = deferred();
    let bMemo = "";
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
      const A = await fillLive();
      const B = nextMin(A, 64);
      bMemo = weekMemo(B);
      const bp = syncWeekMemo(B, memoWriteFn);
      await untilCall(() => hubMemoPatchCount(calls) >= 1);
      const { res, state } = await startCapPost(post, calls);
      assert.equal(capWrites(calls).length, 0, "지연 중 cap 쓰기 0회");
      assert.equal(dispatchPosts(calls).length, 0, "지연 중 dispatches 0회");
      assert.equal(state.done, false);
      gate.resolve();
      const r = await res;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapRes).memo, "skipped");
      assert.equal(await bp, fail ? "failed" : "written");
      assert.ok(capWrites(calls).length >= 1);
      assert.ok(dispatchPosts(calls).length >= 1);
      assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL] === bMemo, !fail);
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { holdMemoWrites: [{ match: (d) => d === bMemo, until: gate.promise, fail }] });
  }
});

test("2.104.6 POST A 시작 → B 등록 → A 끝 → B 지연: B가 끝나기 전엔 cap·dispatches 0회", async () => {
  for (const failB of [false, true]) {
    const gateA = deferred(), gateB = deferred();
    let aMemo = "", bMemo = "";
    await withRoute({}, ENV_LIVE, async ({ post, calls }) => {
      const A = await fillLive();
      const B = nextMin(A, 64);
      aMemo = weekMemo(A);
      bMemo = weekMemo(B);
      const { res, state } = await startCapPost(post, calls);
      await untilCall(() => hubMemoPatchCount(calls) >= 1); // A의 쓰기가 지연 중
      const bp = syncWeekMemo(B, memoWriteFn); // GET이 더 새 B를 등록
      gateA.resolve(); // A 끝
      await untilCall(() => hubMemoPatchCount(calls) >= 2); // B가 지연 중
      await settle();
      assert.equal(state.done, false, "B가 끝나기 전엔 POST가 끝나지 않음");
      assert.equal(capWrites(calls).length, 0);
      assert.equal(dispatchPosts(calls).length, 0);
      gateB.resolve();
      const r = await res;
      assert.equal(r.status, 200);
      assert.equal(await bp, failB ? "failed" : "written");
      assert.ok(capWrites(calls).length >= 1);
      assert.ok(dispatchPosts(calls).length >= 1);
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { holdMemoWrites: [{ match: (d) => d === aMemo, until: gateA.promise }, { match: (d) => d === bMemo, until: gateB.promise, fail: failB }] });
  }
});

test("2.104.6 POST (g) 실시간 값이 없는 POST도 진행 중인 메모 쓰기가 끝날 때까지 기다림", async () => {
  const cases: [Record<string, string | undefined>, LiveOpt][] = [[ENV, {}], [ENV_LIVE, { fail: true }]];
  for (const [env, liveOpt] of cases) for (const fail of [false, true]) {
    const gate = deferred();
    let bMemo = "";
    const stored = memoOf(3 * DAY, -60_000);
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: stored } }, env, async ({ post, calls, labels }) => {
      const B: WeekReading = { pct: 66, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) };
      bMemo = weekMemo(B);
      const bp = syncWeekMemo(B, memoWriteFn);
      await untilCall(() => hubMemoPatchCount(calls) >= 1);
      const { res, state } = await startCapPost(post, calls);
      assert.equal(capWrites(calls).length, 0);
      assert.equal(dispatchPosts(calls).length, 0);
      assert.equal(state.done, false);
      gate.resolve();
      const r = await res;
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as CapRes).memo, "skipped");
      await bp;
      assert.ok(capWrites(calls).length >= 1);
      assert.ok(dispatchPosts(calls).length >= 1);
      assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], stored, "저장소 메모는 그대로");
    }, liveOpt, { holdMemoWrites: [{ match: (d) => d === bMemo, until: gate.promise, fail }] });
  }
});

/** 최초 허브 조회는 first, 그 뒤(쓰기 직전 재조회)는 second를 돌려주는 POST. */
async function rereadCase(first: string | null, second: string, expectMemo: "skipped" | "written") {
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: second } }, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, expectMemo);
    const hubReads = calls.filter((c) => c.method === "GET" && c.path === memoLabelPath).length;
    assert.ok(hubReads >= 2, "최초 조회 뒤 쓰기 직전에 허브 메모를 다시 읽음");
    if (expectMemo === "skipped") {
      assert.equal(memoOnlyWrites(calls).length, 0, "메모 쓰기 0회");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], second, "기존 문자열 그대로");
    } else {
      assert.equal(memoOnlyWrites(calls).length, 1);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    }
    assert.ok(capWrites(calls).length >= 1);
    assert.ok(dispatchPosts(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { memoReadScript: { repo: HUB_REPO, values: [first, second] } });
}

test("2.104.6 POST 최초 조회 메모 없음 → 재조회에서 더 새 엔진 메모 발견: skipped, 쓰기 0회, 문자열 보존", async () => {
  await rereadCase(null, memoOf(2 * DAY, 2 * 60_000, 80), "skipped");
});

test("2.104.6 POST 최초 조회는 낡은 메모 → 재조회에서 더 새 엔진 메모 발견: skipped, 쓰기 0회, 문자열 보존", async () => {
  await rereadCase(memoOf(2 * DAY, -10 * 60_000, 30), memoOf(2 * DAY, 2 * 60_000, 80), "skipped");
});

test("2.104.6 POST 최초 조회 메모 없음 → 재조회도 낡은 메모면 그대로 씀(written)", async () => {
  await rereadCase(null, memoOf(2 * DAY, -10 * 60_000, 30), "written");
});

test("2.104.6 POST 쓰기 직전 허브 재조회 실패 → memo failed, 메모 쓰기 0회, cap·dispatch 진행", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, "failed");
    assert.equal(memoOnlyWrites(calls).length, 0, "메모 쓰기 0회");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
    assert.ok(capWrites(calls).length >= 1);
    assert.ok(dispatchPosts(calls).length >= 1);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoReads: true });
});

test("2.104.6 POST 입력 400·인증 401·쓰기 토큰 없음 503·기록 없음 week_unknown 503은 실시간 값이 있어도 메모·cap·dispatches 쓰기 0회", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls }) => {
    await fillLive();
    assert.equal((await post({ action: "claude-cap", value: 55 })).status, 400);
    assert.equal((await post({ action: "claude-cap", value: 70 }, {})).status, 401);
    assert.equal(githubWrites(calls).length, 0, "400·401은 메모도 안 씀");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  await withRoute({}, { ...ENV_LIVE, ORCH_GITHUB_TOKEN: undefined, GITHUB_READ_TOKEN: "ghp_read_only" }, async ({ post, calls }) => {
    await fillLive();
    assert.equal((await post({ action: "claude-cap", value: 70 })).status, 503);
    assert.equal(githubWrites(calls).length, 0, "쓰기 토큰 없음 503은 메모도 안 씀");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
  await withRoute({}, ENV_LIVE, async ({ post, calls }) => {
    await fillLive();
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 503);
    assert.equal(((await r.json()) as { error: string }).error, "week_unknown");
    assert.equal(githubWrites(calls).length, 0, "week_unknown 503은 메모도 안 씀");
  }, { live: { pct: 63, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST 경계: 메모와 실시간 확인 시각이 같고 값이 다르면 메모를 덮지 않음(memo skipped, 쓰기 0회)", async () => {
  const t = Date.now() - 30_000;
  const memo = weekMemo({ pct: 40, resetsAt: inMs(3 * DAY), checkedAt: new Date(t).toISOString() });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive(t);
    assert.equal(live.checkedAt, new Date(t).toISOString());
    const r = await post({ action: "claude-cap", value: 70 });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as CapRes).memo, "skipped");
    assert.equal(memoOnlyWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});
