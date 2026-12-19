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
/** 2.104.6 허브 메모 쓰기·읽기 실패 흉내(테스트가 중간에 바꿀 수 있게 객체를 참조로 넘김).
 *  failMemoWrites=N: 허브 WEEKLY_MEMO_LABEL 라벨 PATCH·POST 를 처음 N번 500. failMemoReads: 어느 저장소든 WEEKLY_MEMO_LABEL GET 500. */
type MemoOpt = { failMemoWrites?: number; failMemoReads?: boolean; hangHubMemoReads?: number; aborted?: number; holdMemoWrites?: Held };
/** holdMemoWrites: 허브 메모 라벨 쓰기(PATCH·POST)가 부른 때 이 값을 잡고, release(ok) 전까지 응답을 미룬다(ok=false 면 500). */
type Held = { promise: Promise<boolean>; release: (ok: boolean) => void };
function held(): Held {
  let release!: (ok: boolean) => void;
  const promise = new Promise<boolean>((r) => { release = r; });
  return { promise, release };
}

function fakeGitHub(labels: Record<string, Record<string, string>>, liveOpt: LiveOpt = {}, memoOpt: MemoOpt = {}) {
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
    const failHubMemoWrite = (name: unknown) => {
      if (repo !== HUB_REPO || name !== WEEKLY_MEMO_LABEL || !((memoOpt.failMemoWrites ?? 0) > 0)) return false;
      memoOpt.failMemoWrites = (memoOpt.failMemoWrites ?? 0) - 1;
      return true;
    };
    // 부른 순간의 hold 를 잡는다(테스트가 나중에 새 hold 로 바꿔도 이미 시작한 쓰기는 앞 hold 를 따른다).
    const holdOk = async (name: unknown) => (repo === HUB_REPO && name === WEEKLY_MEMO_LABEL && memoOpt.holdMemoWrites ? memoOpt.holdMemoWrites.promise : true);
    if (rest === "/labels" && method === "POST") {
      const name = JSON.parse(String(init!.body)).name;
      if (!(await holdOk(name))) return json(500, {});
      if (failHubMemoWrite(name)) return json(500, {});
    }
    const lm = /^\/labels\/(.+)$/.exec(rest);
    if (lm) {
      const name = decodeURIComponent(lm[1]);
      if (method === "GET" && memoOpt.failMemoReads && name === WEEKLY_MEMO_LABEL) return json(500, {});
      // hangHubMemoReads=N: 허브 메모 GET 처음 N번은 응답 없음(signal 이 중단하면 그때 실패)
      if (method === "GET" && repo === HUB_REPO && name === WEEKLY_MEMO_LABEL && (memoOpt.hangHubMemoReads ?? 0) > 0) {
        memoOpt.hangHubMemoReads = (memoOpt.hangHubMemoReads ?? 0) - 1;
        const signal = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => { memoOpt.aborted = (memoOpt.aborted ?? 0) + 1; reject(signal.reason); }, { once: true }));
      }
      if (method === "PATCH" && !(await holdOk(name))) return json(500, {});
      if (method === "PATCH" && failHubMemoWrite(name)) return json(500, {});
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

// ---------------------------------------------------------------- 2.104.6 GET: 실시간 사용량 메모 쓰기 재시도
// 허브 메모 라벨 경로의 쓰기(PATCH /labels/orch:claude-week · POST /labels)만 센다.
const hubMemoWrites = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && (c.method === "PATCH" || c.method === "POST") && c.path.startsWith(`/repos/${HUB_REPO}/labels`) && !c.path.includes(encodeURIComponent(WEEKLY_CAP_LABEL)) && !(c.body ?? "").includes(WEEKLY_CAP_LABEL));
/** 허브 메모 라벨 GET(목록 읽기 + 쓰기 직전 다시 읽기) 수 */
const hubMemoGets = (calls: Call[]) => calls.filter((c) => c.host === "api.github.com" && c.method === "GET" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`).length;
/** 시계가 iso 보다 뒤로 갈 때까지 기다린다(다음 실시간 조회의 checkedAt 이 엄격히 더 새롭게). */
async function waitPast(iso: string): Promise<void> {
  const t = Date.parse(iso);
  for (let i = 0; i < 1000 && Date.now() <= t; i++) await new Promise((r) => setTimeout(r, 2));
}
/** 실시간 캐시를 미리 채우고 그 값(이어지는 GET 이 쓰는 같은 checkedAt)을 돌려준다. */
async function fillLive(): Promise<WeekReading> {
  const lv = (await claudeLive(process.env)) as { ok: boolean; checkedAt?: string; sevenDay?: { pct: number; resetsAt: string | null } | null } | null;
  assert.ok(lv?.ok && lv.sevenDay?.resetsAt && lv.checkedAt, "실시간 캐시 채움");
  return { pct: lv.sevenDay.pct, resetsAt: lv.sevenDay.resetsAt, checkedAt: lv.checkedAt };
}

test("2.104.6 첫 허브 메모 쓰기 500 → 다음 GET에서 실시간 값으로 다시 쓰고, 그 뒤 GET은 쓰기 0", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    const first = await get();
    assert.equal(first.weeklyLock.locked, true, "63% ≥ 50%");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined, "첫 쓰기 실패 → 허브 메모 없음");
    await get(); // 같은 60초 캐시 값
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), "다음 GET 에서 다시 씀");
    const n = hubMemoWrites(calls).length;
    const reads = hubMemoGets(calls);
    const third = await get();
    assert.equal(hubMemoWrites(calls).length, n, "성공 뒤 GET 은 허브 메모 PATCH·POST 0");
    assert.equal(hubMemoGets(calls), reads, "성공한 값은 다시 읽지도 않음(reused)");
    assert.equal(third.weeklyLock.locked, true);
    await get("?fresh=1"); // 허브 메모 = 실시간 값(같은 시각·같은 값) → same, 마지막 쓰기 성공이라 생략
    assert.equal(hubMemoWrites(calls).length, n);
    assert.equal(hubMemoGets(calls), reads + 1, "목록 읽기 1번뿐, 쓰기 직전 다시 읽기 없음");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 1 });
});

test("2.104.6 캐시 채운 동시 GET 두 번 → 허브 메모 PATCH 1회·POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    await Promise.all([get(), get()]);
    assert.equal(hubMemoGets(calls), 2 + 1, "GET 두 번의 목록 읽기 2번 + 한 쓰기의 다시 읽기 1번(두 번째 GET 은 합류)");
    const w = hubMemoWrites(calls);
    assert.equal(w.filter((c) => c.method === "PATCH" && c.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`).length, 1);
    assert.equal(w.filter((c) => c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels`).length, 1);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 A를 쓴 뒤 엔진이 바꾼 더 새 허브 메모 C는 GET 뒤에도 그대로", async () => {
  const resetsAt = inMs(2 * DAY);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), "이 프로세스가 A 를 씀");
    const c = weekMemo({ pct: 80, resetsAt, checkedAt: new Date(Date.parse(live.checkedAt) + 2 * 60_000).toISOString() });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = c; // 엔진이 더 새 값을 씀
    const n = hubMemoWrites(calls).length;
    await get();
    await get("?fresh=1");
    assert.equal(hubMemoWrites(calls).length, n, "허브 메모 PATCH·POST 늘지 않음");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c, "C 그대로");
  }, { live: { pct: 60, resetsAt } });
});

test("2.104.6 허브 메모 읽기 500 → 더 새 허브 메모를 덮지 않음", async () => {
  const resetsAt = inMs(2 * DAY);
  const c = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: c } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
    await fillLive();
    for (let i = 0; i < 4; i++) {
      const v = await get();
      assert.equal(v.weeklyLock.reading?.pct, 63, "화면은 실시간 값");
    }
    assert.equal(hubMemoWrites(calls).length, 0, "확인 불능이면 쓰지 않음");
    const memoGets = calls.filter((x) => x.method === "GET" && x.path === `/repos/${HUB_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`).length;
    assert.equal(memoGets, 1 + 3, "목록 읽기 1번 + 쓰기 직전 다시 읽기 3번(상한)");
    opts.failMemoReads = false;
    await get("?fresh=1"); // 다시 읽히면 더 새 C → newer
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, { live: { pct: 63, resetsAt } }, { failMemoReads: true });
});

test("2.104.6 첫 허브 메모 읽기 시간 초과 → GET 은 끝나고, 더 새 허브 메모는 PATCH·POST 없이 그대로", async () => {
  const resetsAt = inMs(2 * DAY);
  const c = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(2 * 60_000) });
  setWeekMemoTimeoutForTest(50);
  try {
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: c } }, ENV_LIVE, async ({ get, calls, labels, opts }) => {
      await fillLive();
      const t0 = Date.now();
      const v = await get(); // 목록 읽기의 허브 메모 GET 이 응답 없음 → 제한 시간 뒤 조회 실패로 처리
      assert.ok(Date.now() - t0 < 5000, "GET 이 멈추지 않음");
      assert.equal(opts.aborted, 1, "첫 읽기를 signal 로 중단");
      assert.equal(v.weeklyLock.reading?.pct, 63, "화면은 실시간 값");
      assert.equal(hubMemoGets(calls), 2, "목록 읽기 1번(시간 초과) + 쓰기 직전 다시 읽기 1번");
      assert.equal(hubMemoWrites(calls).length, 0, "다시 읽어 더 새 C 를 보고 PATCH·POST 0");
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c, "C 그대로");
    }, { live: { pct: 63, resetsAt } }, { hangHubMemoReads: 1 });
  } finally {
    setWeekMemoTimeoutForTest();
  }
});

test("2.104.6 낡은 캐시: 캐시엔 옛 메모, 허브엔 엔진의 더 새 C → 다시 읽어 보존", async () => {
  const resetsAt = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt } };
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: weekMemo({ pct: 63, resetsAt, checkedAt: inMs(-10 * 60_000) }) } }, ENV_LIVE, async ({ get, calls, labels }) => {
    const a = await fillLive();
    await get(); // 캐시: 옛 메모 63%. 실시간 61% 가 더 새로움 → A 를 씀
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    const c = weekMemo({ pct: 80, resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = c; // 엔진이 더 새 값을 씀(캐시는 아직 옛 메모)
    resetLiveCacheForTest();
    liveOpt.live = { pct: 62, resetsAt };
    const b = await fillLive();
    assert.ok(Date.parse(b.checkedAt) < Date.parse(parseWeekMemo(c)!.checkedAt));
    const n = hubMemoWrites(calls).length;
    await get();
    assert.equal(hubMemoWrites(calls).length, n, "쓰기 직전 다시 읽어 C 를 보존");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c);
  }, liveOpt);
});

test("2.104.6 A 뒤 엔진 C(더 새), 그 사이 시각의 같은 값 B → 쓰기 0, C 그대로", async () => {
  const resetsAt = inMs(2 * DAY);
  const liveOpt: LiveOpt = { live: { pct: 61, resetsAt } };
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const a = await fillLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a), "A 를 씀");
    const c = weekMemo({ pct: 60, resetsAt, checkedAt: inMs(2 * 60_000) });
    labels[HUB_REPO][WEEKLY_MEMO_LABEL] = c; // 엔진: 60%, 더 새 시각
    resetLiveCacheForTest();
    liveOpt.live = { pct: 60, resetsAt }; // B: C 와 같은 값, A 보다 엄격히 새롭고 C 보다 오래됨
    await waitPast(a.checkedAt); // 확인 시각을 A 보다 확실히 뒤로(같은 ms 면 '같은 시각'이 되어 다른 경우를 시험하게 됨)
    const b = await fillLive();
    const [ta, tb, tc] = [a.checkedAt, b.checkedAt, parseWeekMemo(c)!.checkedAt].map(Date.parse);
    assert.ok(ta < tb && tb < tc, `A < B < C: ${ta} ${tb} ${tc}`);
    const n = hubMemoWrites(calls).length;
    await get(); // 캐시엔 C 가 없음 → 쓰기 직전 다시 읽어 보존
    const reads = hubMemoGets(calls);
    await get("?fresh=1"); // C 를 읽음 → newer(값이 같아도)
    assert.equal(hubMemoGets(calls), reads + 1, "newer 로 먼저 분류 → 목록 읽기만, 쓰기 직전 다시 읽기 없음");
    assert.equal(hubMemoWrites(calls).length, n, "PATCH·POST 0회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], c, "C 문자열 그대로");
  }, liveOpt);
});

// ---------------------------------------------------------------- 2.104.6 POST claude-cap: 엔진을 깨우기 전에 메모부터
const enc = encodeURIComponent;
const isMemoWrite = (c: Call) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === `/repos/${HUB_REPO}/labels/${enc(WEEKLY_MEMO_LABEL)}`) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && (c.body ?? "").includes(WEEKLY_MEMO_LABEL)));
const isCapWrite = (c: Call) => c.host === "api.github.com" && ((c.method === "PATCH" && c.path === `/repos/${HUB_REPO}/labels/${enc(WEEKLY_CAP_LABEL)}`) || (c.method === "POST" && c.path === `/repos/${HUB_REPO}/labels` && (c.body ?? "").includes(WEEKLY_CAP_LABEL)));
const isDispatch = (c: Call) => c.method === "POST" && c.path.endsWith("/actions/workflows/orchestrator.yml/dispatches");
type CapBody = { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };
const readCap = async (r: Response) => ({ status: r.status, j: (await r.json()) as CapBody });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await sleep(2);
  assert.ok(cond(), "조건이 시간 안에 참이 되지 않음");
}
/** 이벤트 루프를 충분히 돌린다(대기 코드가 없으면 그사이 cap 쓰기가 생김). */
const settleLoop = async () => { for (let i = 0; i < 5; i++) await sleep(5); await Promise.resolve(); };
const memoWriter = (x: WeekReading, ctx: { proceed: () => boolean }) => writeWeekMemo(x, process.env, undefined, { proceed: ctx.proceed });
const at = (r: WeekReading, ms: number): WeekReading => ({ ...r, checkedAt: new Date(Date.parse(r.checkedAt) + ms).toISOString() });

test("2.104.6 POST (a) 실시간만 유효 → 허브 메모를 dispatch·cap 저장보다 먼저 씀", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive();
    const { status, j } = await readCap(await post({ action: "claude-cap", value: 70 }));
    assert.equal(status, 200);
    assert.equal(j.memo, "written");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const m = calls.findIndex(isMemoWrite), c = calls.findIndex(isCapWrite), d = calls.findIndex(isDispatch);
    assert.ok(m >= 0 && c >= 0 && d >= 0, `${m} ${c} ${d}`);
    assert.ok(m < d && m < c, `메모 쓰기(${m}) < cap 저장(${c}) · dispatch(${d})`);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (b) 메모가 더 새로움 → memo skipped·메모 쓰기 0", async () => {
  const memo = weekMemo({ pct: 63, resetsAt: inMs(3 * DAY), checkedAt: inMs(60_000) });
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const { status, j } = await readCap(await post({ action: "claude-cap", value: 70 }));
    assert.equal(status, 200);
    assert.equal(j.memo, "skipped");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
    assert.ok(labels[HUB_REPO][WEEKLY_CAP_LABEL]);
  }, { live: { pct: 10, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST (c) 실시간 resetsAt 지남 → memo skipped·메모 쓰기 0", async () => {
  const memo = memoOf(3 * DAY);
  await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls }) => {
    await fillLive();
    const { status, j } = await readCap(await post({ action: "claude-cap", value: 70 }));
    assert.equal(status, 200);
    assert.equal(j.memo, "skipped");
    assert.equal(hubMemoWrites(calls).length, 0);
  }, { live: { pct: 10, resetsAt: inMs(-3600_000) } });
});

test("2.104.6 POST (d) 허브 메모 쓰기 실패 → 200·memo failed·cap 저장·dispatch", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const { status, j } = await readCap(await post({ action: "claude-cap", value: 70 }));
    assert.equal(status, 200);
    assert.equal(j.memo, "failed");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some(isDispatch));
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 5 });
});

test("2.104.6 POST (e) GET이 쓴 뒤 메모 읽기 실패 → memo already·메모 쓰기 0", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    const live = await fillLive();
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live), "GET 이 씀");
    const n = hubMemoWrites(calls).length;
    opts.failMemoReads = true;
    const { status, j } = await readCap(await post({ action: "claude-cap", value: 70 }));
    assert.equal(status, 200);
    assert.equal(j.memo, "already");
    assert.equal(hubMemoWrites(calls).length, n, "이 POST 동안 허브 메모 PATCH·POST 0");
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some(isDispatch));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

{
  const capWaitsForNewerWrite = async (ok: boolean) => {
    const hold = held();
    await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
      const a = await fillLive();
      const b = at(a, 60_000);
      const bWrite = syncWeekMemo(b, memoWriter);
      await until(() => hubMemoWrites(calls).length > 0); // B 의 바깥 쓰기가 나가 지연 중
      const p = post({ action: "claude-cap", value: 70 });
      await settleLoop();
      assert.equal(calls.filter(isCapWrite).length, 0, "해제 전 cap 쓰기 0");
      assert.equal(calls.filter(isDispatch).length, 0, "해제 전 dispatch 0");
      hold.release(ok);
      const { status, j } = await readCap(await p);
      await bWrite;
      assert.equal(status, 200);
      assert.equal(j.memo, "skipped", "낡은 A 는 쓰지 않음");
      assert.ok(calls.filter(isCapWrite).length > 0);
      assert.ok(calls.some(isDispatch));
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
      if (ok) assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(b));
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { holdMemoWrites: hold });
  };

  const capWaitsWithoutLive = async (ok: boolean) => {
    const hold = held();
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(3 * DAY) } }, ENV, async ({ post, calls, labels }) => {
      const b: WeekReading = { pct: 40, resetsAt: inMs(3 * DAY), checkedAt: inMs(0) };
      const bWrite = syncWeekMemo(b, memoWriter);
      await until(() => hubMemoWrites(calls).length > 0);
      const p = post({ action: "claude-cap", value: 70 });
      await settleLoop();
      assert.equal(calls.filter(isCapWrite).length, 0);
      assert.equal(calls.filter(isDispatch).length, 0);
      hold.release(ok);
      const { status, j } = await readCap(await p);
      await bWrite;
      assert.equal(status, 200);
      assert.equal(j.memo, "skipped");
      assert.ok(calls.filter(isCapWrite).length > 0);
      assert.ok(calls.some(isDispatch));
      assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    }, {}, { holdMemoWrites: hold });
  };

  test("2.104.6 POST (f) 진행 중인 더 새 메모 쓰기가 끝날 때까지 cap 저장·dispatch를 미룸 (B 쓰기 성공)", () => capWaitsForNewerWrite(true));
  test("2.104.6 POST (f) 진행 중인 더 새 메모 쓰기가 끝날 때까지 cap 저장·dispatch를 미룸 (B 쓰기 500 실패)", () => capWaitsForNewerWrite(false));
  test("2.104.6 POST (g) 실시간 값이 없는 유효한 POST도 진행 중인 메모 쓰기를 기다림 (쓰기 성공)", () => capWaitsWithoutLive(true));
  test("2.104.6 POST (g) 실시간 값이 없는 유효한 POST도 진행 중인 메모 쓰기를 기다림 (쓰기 500 실패)", () => capWaitsWithoutLive(false));
}

test("2.104.6 POST A 시작 → GET B 등록 → A 끝 → B 지연: B 끝나기 전 cap 저장·dispatch 0", async () => {
  for (const okB of [true, false]) {
    const holdA = held();
    const old = weekMemo({ pct: 50, resetsAt: inMs(2 * DAY), checkedAt: inMs(-20 * 60_000) });
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } }, ENV_LIVE, async ({ post, calls, opts }) => {
      const l = await fillLive();
      const a = at(l, 60_000), b = at(l, 120_000);
      const aWrite = syncWeekMemo(a, memoWriter); // 진행 중인 쓰기(PATCH 지연)
      await until(() => hubMemoWrites(calls).length > 0);
      const p = post({ action: "claude-cap", value: 70 }); // 이 POST 의 기다림은 A 만 보고 시작
      await settleLoop();
      const holdB = held();
      const bWrite = syncWeekMemo(b, memoWriter); // GET 이 등록한 더 새 B(A 뒤 대기)
      opts.holdMemoWrites = holdB; // A 가 끝난 뒤 시작하는 B 의 쓰기는 지연
      holdA.release(true);
      await aWrite;
      await until(() => hubMemoWrites(calls).length >= 2); // B 의 바깥 쓰기가 나가 지연 중
      await settleLoop();
      assert.equal(calls.filter(isCapWrite).length, 0, "B 끝나기 전 cap 저장 0");
      assert.equal(calls.filter(isDispatch).length, 0, "B 끝나기 전 엔진 깨우기 0");
      holdB.release(okB);
      const { status } = await readCap(await p);
      await bWrite;
      assert.equal(status, 200);
      assert.ok(calls.filter(isCapWrite).length > 0 && calls.some(isDispatch));
    }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { holdMemoWrites: holdA });
  }
});

test("2.104.6 POST 쓰기 직전 재조회에서 더 새 엔진 메모 발견 → memo skipped·쓰기 0", async () => {
  const newer = weekMemo({ pct: 80, resetsAt: inMs(2 * DAY), checkedAt: inMs(2 * 60_000) });
  await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: newer } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive(); // POST 의 최초 조회(REPO 만 읽음)에는 허브의 더 새 메모가 안 보임
    const { status, j } = await readCap(await post({ action: "claude-cap", value: 70 }));
    assert.equal(status, 200);
    assert.equal(j.memo, "skipped");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], newer, "기존 문자열 그대로");
    assert.ok(labels[HUB_REPO][WEEKLY_CAP_LABEL]);
    assert.ok(calls.some(isDispatch));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST 같은 값 동시 두 번 → 메모 쓰기는 한 번(합류), 둘 다 200·cap 저장", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive();
    const [x, y] = await Promise.all([post({ action: "claude-cap", value: 70 }), post({ action: "claude-cap", value: 80 })]);
    const [a, b] = [await readCap(x), await readCap(y)];
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.deepEqual([a.j.memo, b.j.memo], ["written", "written"]);
    assert.equal(calls.filter((c) => c.method === "PATCH" && isMemoWrite(c)).length, 1, "같은 값 PATCH 1회");
    assert.equal(calls.filter((c) => c.method === "POST" && isMemoWrite(c)).length, 1, "라벨 만들기 POST 1회");
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    assert.ok(calls.filter(isDispatch).length >= 2);
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } });
});

test("2.104.6 POST 값→없음: 앞 POST가 메모를 쓴 뒤 실시간 조회가 실패하면 memo skipped·메모 쓰기 늘지 않음", async () => {
  const liveOpt: LiveOpt = { live: { pct: 63, resetsAt: inMs(2 * DAY) } };
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const first = await readCap(await post({ action: "claude-cap", value: 70 }));
    assert.equal(first.j.memo, "written");
    const n = hubMemoWrites(calls).length;
    resetLiveCacheForTest();
    liveOpt.fail = true;
    const second = await readCap(await post({ action: "claude-cap", value: 80 }));
    assert.equal(second.status, 200, "허브 메모에 유효한 기록이 남아 있음");
    assert.equal(second.j.memo, "skipped");
    assert.equal(hubMemoWrites(calls).length, n);
    assert.ok(labels[HUB_REPO][WEEKLY_MEMO_LABEL]);
  }, liveOpt);
});

test("2.104.6 POST 같은 값 쓰기가 계속 실패 → 첫 시도 포함 3번까지만 쓰고 그 뒤는 쓰기 없이 failed", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    for (let i = 0; i < 5; i++) {
      const { status, j } = await readCap(await post({ action: "claude-cap", value: 70 }));
      assert.equal(status, 200);
      assert.equal(j.memo, "failed");
      assert.equal(hubMemoWrites(calls).length, Math.min(i + 1, 3), `POST ${i + 1}번째 뒤 누적 쓰기`);
    }
    assert.ok(labels[HUB_REPO][WEEKLY_CAP_LABEL], "그래도 cap 은 저장");
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoWrites: 100 });
});

test("2.104.6 문서: ORCH_MANUAL 의 화면 weeklyLock.test 개수 = 이 파일의 최상위 test( 개수", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(path.resolve("src/lib/orch/weeklyLock.test.ts"), "utf8");
  const n = (src.match(/^test\(/gm) ?? []).length;
  const doc = readFileSync(path.resolve("docs/ORCH_MANUAL.md"), "utf8");
  const m = /화면 `weeklyLock\.test` (\d+)개/.exec(doc);
  assert.ok(m, "문서에 개수가 있음");
  assert.equal(Number(m[1]), n);
});

test("2.104.6 patchnotes: 재발 방지 줄이 POST claude-cap 테스트를 적고 새 버전을 만들지 않음", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(path.resolve("src/lib/patchnotes.ts"), "utf8");
  assert.equal((src.match(/version: "2\.104\.6"/g) ?? []).length, 1);
  const line = src.split("\n").find((l) => l.includes('version: "2.104.6"')) ?? "";
  const guards = line.match(/"재발 방지:[^"]*"/g) ?? [];
  assert.ok(guards.length >= 1);
  const text = guards.join(" ");
  assert.match(text, /POST claude-cap/);
  assert.match(text, /기다/);
  assert.match(text, /재조회/);
  assert.match(text, /3번/);
});

test("2.104.6 POST 쓰기 직전 재조회 실패 → memo failed·메모 쓰기 0·cap 저장", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await fillLive();
    const { status, j } = await readCap(await post({ action: "claude-cap", value: 70 }));
    assert.equal(status, 200);
    assert.equal(j.memo, "failed");
    assert.equal(hubMemoWrites(calls).length, 0);
    assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
    assert.ok(calls.some(isDispatch));
  }, { live: { pct: 63, resetsAt: inMs(2 * DAY) } }, { failMemoReads: true });
});
