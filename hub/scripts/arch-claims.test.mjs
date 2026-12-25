import "./orch/test-env.mjs";   // 2.186.0: node --test로 이 파일만 돌려도 바깥 ORCH_* 값(엔진 러너가 넣음)을 지우고 시작 — npm test의 --import와 같음
// 2.78.0: 허브 구조 탭 그림·표에 적힌 숫자와 이름이 실제 코드와 맞는지 확인한다.
// 다른 프로젝트는 doc-sync '구조 지도'(2.33.0)가 architecture.json을 지키지만, 허브는 구조 그림을 화면 코드에 직접
// 넣어(archDiagrams.ts·ArchitectureScreen.tsx) 아무도 지키지 않았다. 엔진 숫자(감사·수정 횟수, 하루 계획 수, 스텝 수,
// 배포 주기)나 환경변수가 바뀌면 이 테스트가 깨져 그림도 같이 고치게 한다(재발 방지).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_MAX_RETRIES, MAX_STEPS, ESCALATE_AFTER, MODEL_HEAVY, MODEL_LIGHT, MODEL_FABLE, readSwitches } from "./orch/core.mjs";
import { POLICY } from "./orch/models.mjs";
import { MAX_ROUNDS } from "./orch/plan-review.mjs";
import { DEFAULT_DAILY_CAP } from "./orch/plan-next.mjs";
import { SCREEN_OK } from "./orch/screen-gate.mjs";
import { decideUnblock } from "./orch/pm-unblock.mjs";
import { TICK_MIN, RETRO_EVERY, LIMIT_MARGIN_SEC, tickActions, limitWakes } from "./keeper.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const DIAGRAMS = "src/components/workspace/archDiagrams.ts";
const SCREEN = "src/components/workspace/ArchitectureScreen.tsx";
const diagrams = read(DIAGRAMS);
const screen = read(SCREEN);
const svg = (name) => diagrams.split(`export const ${name} = `)[1]?.split("\nexport const ")[0] ?? "";
const nums = (text, re) => [...text.matchAll(re)].map((m) => Number(m[1]));

export function deployEvery() {
  const m = /EVERY:\s*\$\{\{\s*vars\.ORCH_DEPLOY_EVERY\s*\|\|\s*'(\d+)'\s*\}\}/.exec(read(".github/workflows/deploy.yml"));
  return m ? Number(m[1]) : null;
}

/** DEPLOY_SVG에 글자(고정폭)로 적힌 환경변수 이름. 'ORCH_SONNET · OPUS · CODEX'는 ORCH_SONNET·ORCH_OPUS·ORCH_CODEX. */
export function diagramEnvNames(deploySvg) {
  const out = [];
  for (const m of deploySvg.matchAll(/monospace[^>]*>([^<]+)</g)) {
    const parts = m[1].split(/\s*·\s*/);
    const prefix = /^([A-Z]+_)/.exec(parts[0])?.[1] ?? "";
    parts.forEach((p, i) => out.push(i > 0 && !p.includes("_") ? prefix + p : p));
  }
  return out;
}

test("구조 그림: 계획 감사 최대 횟수 = plan-review MAX_ROUNDS", () => {
  const audit = nums(svg("LAYER2_SVG"), />최대<\/text><text[^>]*>(\d+)회</g);
  assert.deepEqual(audit, [MAX_ROUNDS], "2층 그림 '계획 감사' 옆 '최대 N회'");
  assert.match(screen, new RegExp(`"감사 · 시작"[^\\n]*최대 ${MAX_ROUNDS}회`));
});

test("구조 그림: 자동 수정 최대 횟수 = DEFAULT_MAX_RETRIES", () => {
  assert.deepEqual(nums(svg("LAYER3_SVG"), /자동 수정<\/text><text[^>]*>최대 (\d+)회</g), [DEFAULT_MAX_RETRIES]);
  assert.deepEqual(nums(svg("LAYER3_SVG"), />(\d+)회 초과</g), [DEFAULT_MAX_RETRIES]);
  const screenFix = nums(screen, /최대 (\d+)회 자동 수정/g);
  assert.ok(screenFix.length >= 2, "표 두 곳(스텝 실행·재시도)");
  for (const n of screenFix) assert.equal(n, DEFAULT_MAX_RETRIES);
});

test("구조 그림: 하루 자동 계획 수·스텝 수 = 엔진 상수", () => {
  assert.deepEqual(nums(svg("LAYER2_SVG"), /하루 자동 계획 최대 (\d+)개/g), [DEFAULT_DAILY_CAP]);
  assert.deepEqual(nums(svg("LAYER3_SVG"), /최대 (\d+)개 반복/g), [MAX_STEPS]);
});

test("구조 그림: 배포 주기 = deploy.yml 기본값", () => {
  const every = deployEvery();
  assert.ok(every, "deploy.yml에서 ORCH_DEPLOY_EVERY 기본값을 읽음");
  const all = [...nums(diagrams, /(\d+)건마다/g), ...nums(screen, /(\d+)건마다/g)];
  assert.ok(all.length >= 4);
  for (const n of all) assert.equal(n, every);
});

/** 설명 글·픽스처가 아니라 실제로 값을 읽거나 넘기는 자리: process.env.X·env.X·vars.X·secrets.X·$X·${X}·YAML 키 `X:`·env["X"]. */
export function readsEnv(text, name) {
  const n = name.replace(/[^A-Z0-9_]/g, "");
  return new RegExp(`(?:\\benv\\.|\\bvars\\.|\\bsecrets\\.|\\$\\{?|env\\[\\s*["'])${n}\\b|^\\s*${n}:`, "m").test(text);
}
// 근거에서 빼는 파일: 그림·화면 설명 글(같은 이름을 글로 적어 둠), 패치노트, 화면 픽스처, 테스트.
const NOT_EVIDENCE = new Set([DIAGRAMS, SCREEN, "src/lib/patchnotes.ts", "scripts/screens/fixtures.mjs"]);

test("구조 그림: 배포·비밀값 그림의 환경변수는 모두 실제 코드·워크플로가 읽는다", () => {
  const names = diagramEnvNames(svg("DEPLOY_SVG"));
  assert.ok(names.length >= 14, names.join(","));
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!["node_modules", ".next", ".test-build"].includes(e.name)) walk(p); }
      else if (/\.(ts|tsx|mjs|yml)$/.test(e.name) && !NOT_EVIDENCE.has(p) && !/\.test\./.test(e.name)) files.push(read(p));
    }
  };
  for (const d of ["src", "scripts", ".github/workflows"]) walk(d);
  const used = files.join("\n");
  const missing = names.filter((n) => !readsEnv(used, n));
  assert.deepEqual(missing, [], "그림에만 남은 이름 — 그림에서 빼거나 코드에 다시 연결");
});

test("readsEnv: 설정 참조만 사용으로 본다(설명 글 속 이름은 아님)", () => {
  assert.equal(readsEnv("const t = process.env.BOT_PAT;", "BOT_PAT"), true);
  assert.equal(readsEnv("token: ${{ secrets.BOT_PAT }}", "BOT_PAT"), true);
  assert.equal(readsEnv("if: vars.ORCH_PAUSED == 'on'", "ORCH_PAUSED"), true);
  assert.equal(readsEnv('echo "$ORCH_AUTO"', "ORCH_AUTO"), true);
  assert.equal(readsEnv("        ORCH_AUTO: x", "ORCH_AUTO"), true);
  assert.equal(readsEnv('const x = env["CODEX_AUTH_KEY"]', "CODEX_AUTH_KEY"), true);
  assert.equal(readsEnv('["BOT_PAT", "PR·라벨 작업을 하는 토큰"]', "BOT_PAT"), false);
  assert.equal(readsEnv("설정 화면의 ORCH_AUTO 스위치", "ORCH_AUTO"), false);
  assert.equal(readsEnv("process.env.BOT_PAT_OLD", "BOT_PAT"), false);
});

test("diagramEnvNames: 묶음 이름을 펼친다", () => {
  const s = '<text font-family="ui-monospace">ORCH_SONNET · OPUS · CODEX</text><text font-family="ui-monospace">BOT_PAT</text>';
  assert.deepEqual(diagramEnvNames(s), ["ORCH_SONNET", "ORCH_OPUS", "ORCH_CODEX", "BOT_PAT"]);
});

// 2.89.0: 구조 탭의 'AI 역할' 표가 12-05(2.10.0) 뒤로 그대로라 모델 정책과 어긋났다(사용자 12-12 "구조 탭 지금 고쳐").
// 역할·모델·주기·필수 검사가 코드에서 바뀌면 여기서 깨져 표도 같이 고치게 한다(재발 방지).
/** models.mjs POLICY 역할 → 구조 탭 표에 적는 말. 역할을 더하면 여기에도 한 줄(아래 테스트가 빠짐을 잡음). */
export const ROLE_LABEL = {
  "plan-write": "다음 계획 작성",
  "plan-audit": "계획 감사",
  "step-review": "검수",
  "plan-revise": "계획 고치기",
  "idea-review": "아이디어 의견",
  "pm-unblock": "멈춤 진단",
  "pm-merge": "PM PR 검수",
  "retro": "주간 회고",
};
const roleRow = (who) => new RegExp(`\\{ who: "${who}", does: "([^"]*)"`).exec(screen)?.[1] ?? "";

test("구조 탭 AI 역할: models.mjs 역할마다 정책 모델(Sonnet·Opus) 줄에 적혀 있고 다른 모델 줄엔 없다", () => {
  assert.deepEqual(Object.keys(ROLE_LABEL).sort(), Object.keys(POLICY).sort(), "새 역할은 ROLE_LABEL에 표 문구를 더함");
  const rows = { [MODEL_LIGHT]: roleRow("Claude Sonnet"), [MODEL_HEAVY]: roleRow("Claude Opus") };
  assert.ok(rows[MODEL_LIGHT] && rows[MODEL_HEAVY], "Sonnet·Opus 줄이 있음");
  for (const [role, p] of Object.entries(POLICY)) {
    assert.ok(rows[p.model]?.includes(ROLE_LABEL[role]), `${role}(${p.model}) → '${ROLE_LABEL[role]}'가 ${p.model} 줄에`);
    for (const [m, row] of Object.entries(rows)) if (m !== p.model) assert.ok(!row.includes(ROLE_LABEL[role]), `${role}이 ${m} 줄에도 있음`);
  }
  assert.match(rows[MODEL_LIGHT], /일반 구현 \(기본/, "자동 구현 기본은 Sonnet(core.pickModel)");
  assert.match(rows[MODEL_HEAVY], /위험 작업 구현/);
});

test("구조 탭: Opus 승격 횟수 = ESCALATE_AFTER, Fable 줄은 MODEL_FABLE이 있을 때만", () => {
  const n = nums(screen, /(\d+)회 실패(?:하면| 시) (?:Opus|승격)/g);
  assert.ok(n.length >= 3, "역할·흐름·재시도 세 곳");
  for (const x of n) assert.equal(x, ESCALATE_AFTER);
  assert.equal(Boolean(roleRow("Claude Fable")), Boolean(MODEL_FABLE));
  assert.match(screen, /\["스위치", "Sonnet · Opus · Fable · Codex/);
});

test("구조 탭: 필수 검사 = docs/projects.json requiredChecks", () => {
  const reg = JSON.parse(read("docs/projects.json"));
  const line = /\["필수 검사", "([^"]*)"\]/.exec(screen)?.[1] ?? "";
  const shown = Object.fromEntries(line.split(" / ").map((x) => x.split(": ")).map(([r, c]) => [r, c.split(" · ")]));
  const want = Object.fromEntries(reg.projects.filter((p) => p.repo !== reg.engine?.canaryRepo).map((p) => [p.repo.split("/")[1], p.requiredChecks]));
  assert.deepEqual(shown, want);
});

test("구조 탭: 주기 = 워크플로 cron, 화면 폭 = screens 시험 폭", () => {
  const cron = (f) => /cron:\s*"([^"]+)"/.exec(read(`.github/workflows/${f}`))?.[1];
  assert.equal(cron("orchestrator.yml"), "7,27,47 * * * *");
  assert.match(screen, /"매시 7·27·47분"/);
  assert.equal(cron("health.yml"), "29 23 * * *");
  assert.match(screen, /"매일 08:29"/);
  assert.equal(cron("codex-keepalive.yml"), "17 3 * * 1,4");
  assert.match(screen, /"월·목 12:17"/);
  const widths = /const WIDTHS = \[([^\]]+)\]/.exec(read("scripts/screens/run.mjs"))?.[1].split(",").map((x) => x.trim()).join(" · ");
  assert.ok(screen.includes(`폰 폭 ${widths}px`), widths);
});

test("구조 탭에 옛 순찰 문구가 없음 — 화면 테스트(scripts/screens/run.mjs)와 같은 기준을 npm test에서 먼저 봄 (2.89.2)", () => {
  const src = fs.readFileSync(path.join(root, "src/components/workspace/ArchitectureScreen.tsx"), "utf8");
  const screens = fs.readFileSync(path.join(root, "scripts/screens/run.mjs"), "utf8");
  for (const old of ["20분마다", "예약 작업"]) {
    assert.ok(screens.includes(`getByText("${old}"`), `화면 테스트가 '${old}'를 더는 보지 않으면 이 목록도 고칠 것`);
    assert.ok(!src.includes(old), `구조 탭에 옛 문구 '${old}'`);
  }
});

// 2.243.1: 없어진 동작이 화면 글에 남아 있었다(2026-12-24 확인) — 작업 시간대(2.104.0에 없앰), 대기 워크플로(2.21.0부터 아무도 안 부름),
// 건강검진 주기(지킴이가 3시간마다), 사진 확인(2.141.0)이 빠짐. 아래 시험이 엔진 코드와 대조해 옛 말이 돌아오거나 엔진이 바뀌면 실패한다.
/** CONTROLS·ROUTINES 같은 [이름, 설명] 줄의 설명. 없으면 "". */
const pairRow = (name, text = screen) => new RegExp(`\\["${name}", "([^"]*)"\\]`).exec(text)?.[1] ?? "";
const texts = `${screen}\n${diagrams}`;

/** 스위치 키 → 구조 탭 스위치 줄에 적는 말. 스위치를 더하거나 빼면 여기와 화면 줄을 같이 고친다(아래 시험이 빠짐을 잡음). */
export const SWITCH_LABEL = {
  sonnet: "Sonnet",
  opus: "Opus",
  fable: "Fable",
  codex: "Codex",
  codexDev: "Codex 개발 대체",
  auto: "자동 모드",
  paused: "일시정지",
};
/** 스위치 줄의 첫 문장(이름 목록) → 이름들. 'ON/OFF'는 이름이 아니다. */
export const switchNames = (row) => row.split(". ")[0].split(/ · |, /).map((x) => x.replace(/ ON\/OFF$/, "").trim()).filter(Boolean);
/** model.ts의 SWITCH_VARS { 키: "변수" }. 못 찾으면 {}(아래 시험이 실패). */
const switchVars = () => {
  const block = /export const SWITCH_VARS = \{([^}]*)\}/.exec(read("src/lib/orch/model.ts"))?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/^\s*(\w+): "(\w+)"/gm)].map((m) => [m[1], m[2]]));
};

test("구조 탭 스위치 줄: 엔진 readSwitches·상황판 SWITCH_VARS와 이름이 같고 '시간대'가 없다", () => {
  const engine = Object.keys(readSwitches({})).filter((k) => k !== "lock").sort();   // lock은 스위치가 아니라 주간 사용량 잠금 이유
  assert.deepEqual(Object.keys(SWITCH_LABEL).sort(), engine, "새 스위치는 SWITCH_LABEL과 화면 스위치 줄에 더함");
  const vars = switchVars();
  assert.deepEqual(Object.keys(vars).sort(), engine, "상황판 SWITCH_VARS");
  assert.deepEqual(switchNames(pairRow("스위치")).sort(), Object.values(SWITCH_LABEL).sort(), "화면 스위치 줄의 이름 = SWITCH_LABEL");
  assert.deepEqual(pairRow("Variables").split(". ")[0].split(" · ").sort(), Object.values(vars).sort(), "저장소 설정 Variables 줄");
  assert.ok(!texts.includes("시간대"), "작업 시간대는 엔진 2.104.0에서 없앰");
});

test("switchNames: 표에 없는 이름·빠진 이름이 드러난다", () => {
  assert.deepEqual(switchNames("Sonnet · Codex 개발 대체 · 자동 모드 ON/OFF, 일시정지, 시간대. 끄면 새로, 맡기는 · 일만"), ["Sonnet", "Codex 개발 대체", "자동 모드", "일시정지", "시간대"]);
  assert.deepEqual(switchNames(""), []);
});

/** wait.yml을 부르는 코드(주석 줄 빼고)가 있는 파일. engine-wait.yml은 wait.yml 자신의 본문이라 다른 이름으로 본다. */
export function waitCallers(files) {
  const call = /(?<![\w-])wait\.yml(?=\/dispatches|["'`])|workflow run ["']?wait(?:\.yml)?(?![\w-])|uses:\s*\S*\/wait\.yml/;
  return files.filter(({ text }) => text.split("\n").some((l) => !/^\s*(?:\/\/|#|\*|\/\*)/.test(l) && call.test(l.replace(/\s(?:\/\/|#) .*$/, "")))).map((f) => f.path);
}
const codeFiles = (dirs) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|yml)$/.test(e.name) && !/\.test\./.test(e.name) && !NOT_EVIDENCE.has(p)) out.push({ path: p, text: read(p) });
    }
  };
  for (const d of dirs) walk(d);
  return out;
};

test("구조 탭 한도 해제: 아무도 안 부르는 wait 워크플로를 쓴다고 적지 않고, 지킴이가 깨운다고 적는다", () => {
  const files = codeFiles(["src", "scripts", ".github/workflows"]);
  assert.ok(files.some((f) => f.path === ".github/workflows/engine-wait.yml") && files.some((f) => f.path === "scripts/orch/main.mjs"), "살펴본 파일에 엔진이 있음");
  const callers = waitCallers(files);
  if (!callers.length) assert.doesNotMatch(texts, /(?<!orch:)\bwait(?:가|는|이|를|로|\.yml| 워크플로)/, "wait 워크플로는 2.21.0부터 부르는 곳이 없음");
  // 지금 깨우는 것은 허브 지킴이: 메모의 풀리는 시각이 되면 그 저장소가 깨울 목록에 든다
  const until = "2026-12-24T00:00:00.000Z", at = Date.parse(until) + LIMIT_MARGIN_SEC * 1000;
  assert.deepEqual(limitWakes({ "o/r": until }, new Map(), at).due.map((d) => d.repo), ["o/r"]);
  assert.match(pairRow("한도 해제 시각"), /지킴이\(scripts\/keeper\.mjs\)가 한도가 풀리는 시각에 순찰을 깨움/);
});

test("waitCallers: 부르는 줄만 센다(주석·engine-wait·다른 이름은 아님)", () => {
  const hit = (text) => waitCallers([{ path: "x", text }]).length === 1;
  assert.ok(hit('await ro().post("/actions/workflows/wait.yml/dispatches", {})'));
  assert.ok(hit('acts.push({ kind: "workflow", file: "wait.yml" })'));
  assert.ok(hit("        run: gh workflow run wait.yml --ref main"));
  assert.ok(hit("    uses: ./.github/workflows/wait.yml"));
  assert.ok(!hit("// 잠자는 wait.yml은 2.21.0에 뺐다. \"wait.yml\""));
  assert.ok(!hit("# 예전 엔진이 'wait.yml'을 부를 수 있음"));
  assert.ok(!hit("    uses: ./.github/workflows/engine-wait.yml"));
  assert.ok(!hit("gh workflow run wait-list.yml"));
});

test("구조 탭 건강검진: 주기 = 지킴이 TICK_MIN × RETRO_EVERY, 그 차례에 health.yml을 부른다", () => {
  const min = TICK_MIN * RETRO_EVERY;
  assert.equal(min % 60, 0, "시간으로 나누어떨어지지 않으면 화면에 적는 말부터 다시 정함");
  const health = (n) => tickActions(n, ["o/r"]).some((a) => a.kind === "workflow" && a.file === "health.yml");
  assert.ok(health(RETRO_EVERY), "지킴이가 그 차례에 health.yml을 부름");
  for (let n = 1; n < RETRO_EVERY; n++) assert.ok(!health(n), `그 사이(${n})에는 부르지 않음 — 주기가 더 짧아지면 화면도 고침`);
  const row = pairRow("매일 08:29");
  assert.deepEqual(nums(row, /(\d+)시간마다/g), [min / 60], "건강검진 줄의 'N시간마다'");
  assert.match(row, /지킴이가 \d+시간마다 부르고 매일 08:29 cron은 받침/);
});

const COUNT_WORDS = ["영", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열", "열한", "열두", "열세", "열네", "열다섯"];
/** `const 이름: … = [` 부터 `];` 까지의 줄 수(["이름", "설명"] 한 줄에 하나). 배열을 못 찾으면 0. */
const pairCount = (name) => ((new RegExp(`const ${name}: [^\\n]*= \\[\\n([\\s\\S]*?)\\n\\];`).exec(screen)?.[1] ?? "").match(/^ {2}\["/gm) ?? []).length;

test("구조 탭 통제 장치: 제목의 개수 = CONTROLS 줄 수", () => {
  const n = pairCount("CONTROLS");
  assert.ok(n > 0, "CONTROLS를 읽음");
  assert.equal(/사고를 막는 (\S+) 가지 안전장치/.exec(screen)?.[1], COUNT_WORDS[n], `CONTROLS ${n}줄`);
});

test("구조 탭 화면 확인: 사진을 보고 orch:screen-ok를 붙여야 반영된다는 말이 모든 자리에 있다", () => {
  const row = pairRow("화면 확인");
  assert.ok(row.includes(`${SCREEN_OK}를 붙여야 반영`), "통제 장치 '화면 확인' 줄(엔진 라벨 이름 그대로)");
  assert.match(row, /전과 똑같으면 생략/);   // 2.217.0
  const kpi = /\["1곳", "([^"]*)"\]/.exec(screen)?.[1] ?? "";
  assert.match(kpi, /화면이 바뀐 계획은 사진 확인$/);
  const merge = /name: "반영 · 배포"[^\n]*control: "([^"]*)"/.exec(screen)?.[1] ?? "";
  for (const [where, t] of [["반영 · 배포", merge], ["자동 모드", pairRow("자동 모드")]]) assert.match(t, /자동 반영[^.]*\(화면이 바뀐 계획은 사진 확인 뒤\)/, where);
  assert.match(svg("LAYER3_SVG"), />자동 모드 ON<\/text><text[^>]*>위험 상관없이 자동<\/text><text[^>]*>화면 변경은 사진 확인</);
});

test("구조 탭 보조 도구: ECC 개수·이름 = ecc.lock.json (뺀 보조 에이전트가 다시 적히지 않게)", () => {
  const lock = JSON.parse(read("ecc/ecc.lock.json"));
  assert.ok(screen.includes(`ecc/ecc.lock.json (${lock.version}, ${lock.files.length}개)`), `${lock.version}, ${lock.files.length}개`);
  const installed = lock.files.map((f) => f.dest).join("\n");
  for (const [word, file] of [["planner", "planner"], ["architect", "architect"], ["react-reviewer", "react-reviewer"], ["typescript-reviewer", "typescript-reviewer"]]) {
    if (!installed.includes(`/${file}.md`)) assert.doesNotMatch(screen, new RegExp(`(?<![\\w-])${word}(?![\\w-])`), `${word}는 설치돼 있지 않음`);
  }
  for (const name of ["verification-loop", "tdd-workflow", "build-error-resolver", "react-build-resolver"]) assert.equal(screen.includes(name), installed.includes(name), name);
});

test("구조 탭 배포·멈춤 진단: 화면 변경은 바로 배포, Codex가 꺼져도 Opus가 진단", () => {
  assert.match(read(".github/workflows/deploy.yml"), /\|\| \[ "\$screen" = "true" \]; then echo "go=true"/, "deploy.yml이 화면 변경을 바로 배포");
  const merge = /name: "반영 · 배포"[^\n]*control: "([^"]*)"/.exec(screen)?.[1] ?? "";
  for (const t of [merge, pairRow("10건마다")]) assert.match(t, /화면 파일이 바뀌면 바로/);
  for (const name of ["LAYER3_SVG", "DEPLOY_SVG"]) assert.match(svg(name), /건마다\(화면은 바로\) Deploy Hook/);
  const off = decideUnblock({ issue: { number: 1, body: "" }, comments: [], owner: "o", auto: true, codex: false, opus: false });
  const opus = decideUnblock({ issue: { number: 1, body: "" }, comments: [], owner: "o", auto: true, codex: false, opus: true });
  assert.match(off.reason, /모두 꺼짐/);
  assert.doesNotMatch(opus.reason, /꺼짐/, "Codex가 꺼져도 Opus 자리로 진행(여기선 중단 상태가 아니라 그 뒤에서 멈춤)");
  for (const name of ["멈추면 바로", "멈춤 해제"]) {
    assert.match(pairRow(name), /Codex(?:, |\()못 쓰면 Opus\)/, name);
    assert.doesNotMatch(pairRow(name), /Codex 켜짐/, name);
  }
});
