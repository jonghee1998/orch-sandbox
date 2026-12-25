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
import { resetWeekMemoSyncForTest, syncWeekMemo, type WeekMemoWrite } from "./weekMemoSync";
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
const HUB_LABELS = `/repos/${HUB_REPO}/labels`;
/** 허브 메모 라벨을 고치거나(PATCH) 만드는(POST) 호출 */
const isHubMemoWrite = (c: Call) => (c.method === "PATCH" && c.path === `${HUB_LABELS}/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`)
  || (c.method === "POST" && c.path === HUB_LABELS && JSON.parse(c.body!).name === WEEKLY_MEMO_LABEL);
/** 실시간 Claude(Anthropic) 가짜 응답: live 가 있으면 usage 가 그 값을 주고, fail 이면 usage 500 · messages 401. */
type LiveOpt = { live?: { pct: number; resetsAt: string }; fail?: boolean };

/**
 * 메모 라벨 조작(테스트가 중간에 바꿀 수 있게 참조로 넘긴다). failMemoWrites: 허브 메모 쓰기를 처음 N번 500 ·
 * failMemoReads: 어느 저장소든 메모 읽기 500 · holdMemoWrites: 풀릴 때까지 허브 메모 쓰기 응답을 미룸 ·
 * onHubMemoRead: n번째 허브 메모 읽기 직전에 불림(상태 코드를 돌려주면 그 오류로, 0 이면 연결 실패로 답함).
 */
type MemoOpt = { failMemoWrites?: number; failMemoReads?: boolean; holdMemoWrites?: Promise<void>; onHubMemoRead?: (n: number) => number | void };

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
    if (method === "GET" && lm && decodeURIComponent(lm[1]) === WEEKLY_MEMO_LABEL) {
      const status = repo === HUB_REPO ? opts.onHubMemoRead?.(++hubMemoReads) : undefined;
      if (status === 0) throw new TypeError("fetch failed");
      if (status || opts.failMemoReads) return json(status || 500, {});
    }
    if (isHubMemoWrite(calls[calls.length - 1])) {
      if (opts.holdMemoWrites) await opts.holdMemoWrites;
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

// 2.104.6 재발 방지: 상황판이 본 실시간 사용량이 허브 메모에 확실히 남고, 잠금 % 저장은 엔진을 깨우기 전에 메모부터 맞춘다.
const memoWrites = (calls: Call[]) => calls.filter(isHubMemoWrite).length;
const capWrites = (calls: Call[]) => githubWrites(calls).filter((c) => !isHubMemoWrite(c) && c.path.startsWith(HUB_LABELS)).length;
const dispatches = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path.endsWith("/orchestrator.yml/dispatches")).length;
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); return { promise, resolve }; };
/** 실시간 캐시를 채우고 그 값을 돌려준다. agoMs 만큼 전에 확인한 값으로. */
async function fillLive(agoMs = 0): Promise<WeekReading> {
  const l = await claudeLive(process.env, true, Date.now() - agoMs);
  assert.ok(l?.ok && l.sevenDay?.resetsAt);
  return { pct: l.sevenDay.pct, resetsAt: l.sevenDay.resetsAt, checkedAt: l.checkedAt };
}
const liveOf = (pct: number): { live: { pct: number; resetsAt: string } } => ({ live: { pct, resetsAt: inMs(2 * DAY) } });
const writeHub: WeekMemoWrite = (r, isLatest) => writeWeekMemo(r, process.env, undefined, { isLatest });
const CAP = { action: "claude-cap", value: 70 };
async function expectSaved(r: Response, memo: string, calls: Call[], labels: Record<string, Record<string, string>>) {
  assert.equal(r.status, 200);
  const j = (await r.json()) as { ok: boolean; cap: number; stored: string; woke: string[]; memo: string };
  assert.deepEqual([j.ok, j.cap, j.woke, j.memo], [true, 70, [REPO], memo]);
  assert.equal(labels[HUB_REPO][WEEKLY_CAP_LABEL], j.stored);
  assert.equal(dispatches(calls), 1);
}

test("2.104.6 GET: 첫 허브 메모 쓰기가 500 이면 다음 GET 이 다시 쓰고, 성공 뒤에는 더 쓰지 않는다", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    assert.equal((await get()).weeklyLock.locked, true, "쓰기 실패와 상관없이 화면은 실시간 값");
    assert.equal(labels[HUB_REPO]?.[WEEKLY_MEMO_LABEL], undefined);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const n = memoWrites(calls);
    await get();
    await get("?fresh=1");
    assert.equal(memoWrites(calls), n);
  }, liveOf(63), { failMemoWrites: 1 });
});

test("2.104.6 동시 GET 두 번: 허브 메모 PATCH 1회·생성 POST 1회", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const live = await fillLive();
    await Promise.all([get(), get()]);
    assert.deepEqual(calls.filter(isHubMemoWrite).map((c) => c.method), ["PATCH", "POST"]);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
  }, liveOf(63));
});

test("2.104.6 GET: 이 프로세스가 쓴 뒤 엔진이 남긴 더 새 허브 메모는 그대로(같은 캐시 값·새로 읽기·낡은 캐시의 새 실시간 값)", async () => {
  const liveOpt = liveOf(60);
  await withRoute({}, ENV_LIVE, async ({ get, calls, labels }) => {
    const a = await fillLive(1000);
    await get();
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
    const n = memoWrites(calls);
    const C = labels[HUB_REPO][WEEKLY_MEMO_LABEL] = memoOf(2 * DAY, 60_000, 80);
    await get();
    liveOpt.live = { ...liveOpt.live, pct: 61 };
    await fillLive(); // a 보다 새롭고 C 보다 오래됨. 60초 메모 캐시에는 C 가 없다
    await get();
    await get("?fresh=1");
    assert.equal(memoWrites(calls), n);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
  }, liveOpt);
});

test("2.104.6 첫 허브 읽기가 500·연결 실패(시간 초과)여도 다시 읽어 더 새 허브 메모를 덮지 않는다(GET·POST)", async () => {
  for (const status of [500, 0]) for (const how of ["GET", "POST"]) {
    const C = memoOf(2 * DAY, 60_000, 80);
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: C } }, ENV_LIVE, async ({ get, post, calls, labels }) => {
      if (how === "GET") await get(); else await expectSaved(await post(CAP), "skipped", calls, labels);
      assert.equal(memoWrites(calls), 0, `${how} ${status}`);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], C);
    }, liveOf(63), { onHubMemoRead: (n) => (n === 1 ? status : undefined) });
  }
});

test("2.104.6 POST (a) 실시간만 유효 → 메모 쓰기가 잠금 % 저장·엔진 깨우기보다 먼저, memo written", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive();
    await expectSaved(await post(CAP), "written", calls, labels);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
    const order = githubWrites(calls).map((c) => (isHubMemoWrite(c) ? "memo" : c.path.startsWith(HUB_LABELS) ? "cap" : "wake"));
    assert.deepEqual(order, ["memo", "memo", "cap", "cap", "wake"]);
  }, liveOf(63));
});

test("2.104.6 POST (b)(c) 메모가 더 새롭거나 실시간 초기화 시각이 지남 → memo skipped, 메모 쓰기 0", async () => {
  const rows: [string, LiveOpt][] = [[memoOf(3 * DAY, 60_000), liveOf(10)], [memoOf(3 * DAY), { live: { pct: 10, resetsAt: inMs(-3600_000) } }]];
  for (const [memo, live] of rows) await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memo } }, ENV_LIVE, async ({ post, calls, labels }) => {
    await expectSaved(await post(CAP), "skipped", calls, labels);
    assert.equal(memoWrites(calls), 0);
    assert.equal(labels[REPO][WEEKLY_MEMO_LABEL], memo);
  }, live);
});

test("2.104.6 POST (d) 메모 쓰기가 실패해도 잠금 % 저장·엔진 깨우기는 한다, memo failed", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    await expectSaved(await post(CAP), "failed", calls, labels);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], undefined);
  }, liveOf(63), { failMemoWrites: 1 });
});

test("2.104.6 POST (e) GET 이 쓴 뒤 메모 읽기가 실패하면 memo already, 그 POST 의 메모 쓰기 0", async () => {
  await withRoute({}, ENV_LIVE, async ({ get, post, calls, labels, opts }) => {
    await fillLive();
    await get();
    const n = memoWrites(calls);
    assert.ok(n > 0);
    opts.failMemoReads = true;
    await expectSaved(await post(CAP), "already", calls, labels);
    assert.equal(memoWrites(calls), n);
  }, liveOf(63));
});

test("2.104.6 POST: 첫 조회 뒤 엔진이 더 새 메모를 쓰면 skipped, 쓰기 직전 재조회가 실패하면 failed — 메모 그대로, 저장은 진행", async () => {
  for (const want of ["skipped", "failed"]) {
    const old = memoOf(2 * DAY, -3600_000, 40), C = memoOf(2 * DAY, 60_000, 80);
    const labels0 = { [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: old } };
    await withRoute(labels0, ENV_LIVE, async ({ post, calls, labels }) => {
      await expectSaved(await post(CAP), want, calls, labels);
      assert.equal(memoWrites(calls), 0);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], want === "skipped" ? C : old);
    }, liveOf(63), { onHubMemoRead: (n) => {
      if (n !== 2) return;
      if (want === "failed") return 500;
      labels0[HUB_REPO][WEEKLY_MEMO_LABEL] = C;
    } });
  }
});

/** POST 가 본문·조회(실시간, 잠금 %, 메모)를 모두 끝내고 메모를 기다리는 지점까지 간 뒤에도 저장·깨우기가 없음을 확인 */
async function expectWaiting(calls: Call[]) {
  for (let i = 0; i < 1000 && !calls.some((c) => c.method === "GET" && c.path === `${HUB_LABELS}/${encodeURIComponent(WEEKLY_CAP_LABEL)}`); i++) await new Promise((r) => setImmediate(r));
  await settle();
  assert.ok(calls.some((c) => c.method === "GET" && c.path === `/repos/${SANDBOX_REPO}/labels/${encodeURIComponent(WEEKLY_MEMO_LABEL)}`), "POST 가 조회까지 끝냄");
  assert.deepEqual([capWrites(calls), dispatches(calls)], [0, 0], "메모 쓰기가 끝나기 전에는 저장·깨우기 0회");
}

test("2.104.6 POST (f)(g) 진행 중인 더 새 메모 쓰기가 성공·실패로 끝난 뒤에만 저장·깨우기(낡은 실시간 값·토큰 없음·조회 실패)", async () => {
  const rows: [string, Record<string, string | undefined>, LiveOpt][] = [["낡은 실시간 값", ENV_LIVE, liveOf(63)], ["토큰 없음", ENV, {}], ["조회 실패", ENV_LIVE, { fail: true }]];
  for (const [name, env, live] of rows) for (const fail of [false, true]) {
    const hold = deferred();
    await withRoute({ [REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -3600_000) } }, env, async ({ post, calls, labels }) => {
      if (live.live) await fillLive(1000);
      const B: WeekReading = { pct: 66, resetsAt: inMs(2 * DAY), checkedAt: inMs(0) };
      const b = syncWeekMemo(B, writeHub);
      const p = post(CAP);
      await expectWaiting(calls);
      hold.resolve();
      await expectSaved(await p, "skipped", calls, labels);
      assert.equal(await b, fail ? "failed" : "written", name);
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], fail ? undefined : weekMemo(B));
    }, live, { holdMemoWrites: hold.promise, failMemoWrites: fail ? 1 : 0 });
  }
});

test("2.104.6 POST A 가 쓰는 중에 GET B 가 줄을 서면 B 의 쓰기까지 끝난 뒤에 저장·깨우기", async () => {
  for (const fail of [false, true]) {
    const holdA = deferred(), holdB = deferred();
    const liveOpt = liveOf(63);
    await withRoute({ [HUB_REPO]: { [WEEKLY_MEMO_LABEL]: memoOf(2 * DAY, -3600_000, 40) } }, ENV_LIVE, async ({ post, get, calls, labels, opts }) => {
      const a = await fillLive(1000);
      const p = post(CAP);
      await expectWaiting(calls);
      assert.equal(memoWrites(calls), 1, "A 쓰는 중");
      opts.holdMemoWrites = holdB.promise;
      liveOpt.live = { ...liveOpt.live, pct: 64 };
      const b = await fillLive();
      const g = get();
      await settle();
      holdA.resolve();
      await settle();
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(a));
      assert.equal(memoWrites(calls), 2, "B 쓰는 중");
      await expectWaiting(calls);
      if (fail) opts.failMemoWrites = 1;
      holdB.resolve();
      await expectSaved(await p, "written", calls, labels);
      await g;
      assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(fail ? a : b));
    }, liveOpt, { holdMemoWrites: holdA.promise });
  }
});

test("2.104.6 POST: 진행 중인 메모 쓰기에 응답이 없어도 제한 시간 뒤 다음 쓰기와 저장이 이어진다", async () => {
  await withRoute({}, ENV_LIVE, async ({ post, calls, labels }) => {
    const live = await fillLive();
    const hang = (() => new Promise(() => undefined)) as typeof fetch;
    const old = syncWeekMemo({ ...live, checkedAt: inMs(-60_000) }, (r) => writeWeekMemo(r, process.env, hang, { timeoutMs: 100 }));
    await settle();
    const p = post(CAP);
    await expectWaiting(calls);
    assert.equal(await old, "failed");
    await expectSaved(await p, "written", calls, labels);
    assert.equal(labels[HUB_REPO][WEEKLY_MEMO_LABEL], weekMemo(live));
  }, liveOf(63));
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
