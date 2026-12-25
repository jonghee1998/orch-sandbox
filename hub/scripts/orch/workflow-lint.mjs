// 워크플로 셸 삽입 점검(엔진 2.30.0).
// `run:` 셸 안에 `${{ ... }}`를 바로 쓰면 그 값(브랜치 이름, Issue 제목, 입력값, 앞 단계 출력)이 셸 코드로 해석된다.
// 값은 `env:`로 넘기고 셸에서는 "$NAME"으로 읽는다. 아래 SAFE는 사람이 바꿀 수 없는 실행 정보라 허용한다.
// yaml 라이브러리 없이 줄 단위로 읽는다: `run:` 한 줄 값, 또는 `run: |`/`>` 뒤 더 깊게 들여 쓴 줄.

export const SAFE_EXPR = /^(runner\.[a-z_]+|matrix\.[\w.-]+|secrets\.[A-Z0-9_]+|vars\.[A-Z0-9_]+|github\.(token|run_id|run_number|run_attempt|repository|repository_owner|repository_id|sha|workspace|server_url|api_url|job|workflow|action_path))$/;

/** 워크플로 글자 → [{line, expr}] (허용되지 않는 run: 안의 ${{ }}). line은 1부터. steps 아래의 run만 셸로 본다. */
export function runInterpolations(text) {
  const out = [];
  const lines = String(text ?? "").split("\n");
  const scan = (s, i) => {
    for (const m of s.matchAll(/\$\{\{\s*([\s\S]*?)\s*\}\}/g)) if (!SAFE_EXPR.test(m[1])) out.push({ line: i + 1, expr: m[1] });
  };
  let blockIndent = -1;   // run: | 블록의 키 들여쓰기(-1이면 블록 밖)
  const stack = [];       // 부모 키 [{indent, key}] — 'outputs:' 아래 run 같은 다른 키를 셸로 보지 않으려고
  lines.forEach((raw, i) => {
    const indent = raw.match(/^ */)[0].length;
    if (blockIndent >= 0) {
      if (!raw.trim() || indent > blockIndent) { scan(raw, i); return; }
      blockIndent = -1;
    }
    if (!raw.trim() || /^\s*#/.test(raw)) return;
    const k = /^(\s*)(-\s+)?([\w.-]+):(?:\s|$)(.*)$/.exec(raw);
    if (!k) return;
    const keyAt = k[1].length + (k[2]?.length ?? 0);
    while (stack.length && stack.at(-1).indent >= keyAt) stack.pop();
    const parent = stack.at(-1)?.key;
    stack.push({ indent: keyAt, key: k[3] });
    if (k[3] !== "run" || parent !== "steps") return;
    const v = k[4].replace(/\s+#.*$/, "").trim();
    if (/^[|>][-+]?\d*$/.test(v)) blockIndent = keyAt;
    else scan(k[4], i);
  });
  return out;
}

// 숨김 폴더 아티팩트 점검(엔진 2.104.1).
// actions/upload-artifact@v4는 4.4.0부터 이름이 '.'으로 시작하는 파일·폴더를 기본으로 빼고 올린다.
// 계기: CI 화면 테스트가 스크린샷 26장을 .screens/에 찍고도 "No files were found"로 하나도 안 남겼다.
// 올리는 경로에 '.'으로 시작하는 칸이 있으면 같은 with: 안에 include-hidden-files: true가 있어야 한다.
/** 워크플로 글자 → [{line, path}] (숨김 경로를 올리는데 include-hidden-files: true가 없는 업로드). line은 업로드 줄(1부터). */
export function hiddenArtifactUploads(text) {
  const lines = String(text ?? "").split("\n");
  const out = [];
  const hidden = (p) => p.replace(/\$\{\{[\s\S]*?\}\}/g, "x").split("/").some((seg) => /^\.[^./]/.test(seg.trim()));
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(-\s+)?uses:\s*actions\/upload-artifact@/.exec(lines[i]);
    if (!m) continue;
    const keyIndent = m[1].length + (m[2]?.length ?? 0);   // 이 스텝의 키(uses·with·if) 들여쓰기
    const paths = [];
    let includeHidden = false;
    let inPathBlock = -1;
    for (let j = i + 1; j < lines.length; j++) {
      const raw = lines[j];
      if (!raw.trim()) continue;
      const ind = raw.match(/^ */)[0].length;
      if (ind < keyIndent || (ind === keyIndent && raw.trim().startsWith("-"))) break;   // 다음 스텝·잡
      if (inPathBlock >= 0) {
        if (ind > inPathBlock) { paths.push(raw.trim()); continue; }
        inPathBlock = -1;
      }
      const k = /^\s*([\w-]+):\s*(.*)$/.exec(raw);
      if (!k) continue;
      const v = k[2].replace(/\s+#.*$/, "").trim();
      if (k[1] === "path") { if (/^[|>][-+]?$/.test(v)) inPathBlock = ind; else paths.push(v); }
      if (k[1] === "include-hidden-files" && /^['"]?true['"]?$/.test(v)) includeHidden = true;
    }
    const bad = paths.filter(hidden);
    if (bad.length && !includeHidden) out.push({ line: i + 1, path: bad[0] });
  }
  return out;
}

/**
 * 2.141.0: `if: >-` / `if: |` 블록 문자열 안의 `#` 줄. YAML 블록 안의 #는 주석이 아니라 글자로 남고, GitHub 식 문법에는 # 주석이 없어
 * 워크플로 파일 전체가 무효가 된다(모든 이벤트에서 안 돎). 블록은 `if:` 줄보다 더 들여 쓴 다음 줄들. → [{ line, text }]
 */
export function blockIfHashes(text) {
  const lines = String(text ?? "").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(-\s+)?if:\s*[>|][-+]?\s*$/.exec(lines[i]);
    if (!m) continue;
    const base = m[1].length + (m[2] ? m[2].length : 0);
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() === "") continue;
      if (l.length - l.trimStart().length <= base) break;
      if (l.includes("#")) out.push({ line: j + 1, text: l.trim() });
    }
  }
  return out;
}

// Claude 단계의 권한 모드 점검(엔진 2.247.0).
// 모드를 정하지 않으면 --allowedTools에 없는 명령(python3·curl·gh)이 돌 때가 있었다. dontAsk는 목록에 없는 것을 묻지 않고 거절한다.
/** 계획·검수·PM·회고·아이디어 단계의 claude_args에 그대로 들어가는 글. 저장소 변수 ORCH_CMD_LOCK이 off일 때만 빈 글(전처럼), 비었거나 다른 값이면 막는다. */
// `== 'off' && '' || …`로 뒤집으면 안 된다: GitHub 식에서 ''는 거짓이라 off여도 늘 막힌다.
export const CMD_LOCK_ARG = "${{ vars.ORCH_CMD_LOCK != 'off' && '--permission-mode dontAsk' || '' }}";

const indentOf = (l) => l.length - l.trimStart().length;
const isNote = (l) => /^\s*#/.test(l);

/**
 * 워크플로(또는 합성 액션) 글자 → 모드가 want와 다른 Claude 단계. want: 그 파일의 단계가 claude_args에 꼭 한 번 가져야 하는 글.
 * claude-code-action 단계와 셸에서 바로 부르는 `claude -p`를 본다. 읽을 수 없는 모양(한 줄 {…}, claude_args 없음)도 문제로 낸다.
 * @returns {{steps: number, problems: {line: number, why: string}[]}} steps: 찾은 Claude 단계 수(0이면 검사가 못 읽는 것일 수 있음)
 */
export function claudeModeProblems(text, want = CMD_LOCK_ARG) {
  const lines = String(text ?? "").split(/\r?\n/);
  const problems = [];
  let steps = 0;
  lines.forEach((raw, i) => {
    if (isNote(raw)) return;
    const add = (why) => problems.push({ line: i + 1, why });
    // 줄 끝 `\`로 이은 명령은 한 줄로 본다
    let cmd = raw;
    for (let j = i; /\\\s*$/.test(cmd) && j + 1 < lines.length; j++) cmd = cmd.replace(/\\\s*$/, " ") + lines[j + 1];
    if (/(?:^|[\s;&|("'`/])claude(?:-code(?:@[^\s"']+)?)?["']?\s(?:.*\s)?(?:-p|--print)(?=[\s"']|$)/.test(cmd) && /claude/.test(raw)) {
      steps++;
      const modes = [...cmd.matchAll(/--permission-mode[= ]+(\S+)/g)].map((m) => m[1]);
      if (modes.length !== 1 || modes[0] !== "dontAsk" || /dangerously/i.test(cmd)) add("claude -p에 --permission-mode dontAsk가 없음");
      return;
    }
    if (!/uses:\s*["']?anthropics\/claude-code/i.test(raw)) return;
    steps++;
    // 이 단계의 첫 줄(`- `)과 끝을 찾는다
    const key = raw.indexOf("uses:");
    let from = i, dash = -1;
    for (; from >= 0; from--) {
      const m = /^(\s*)-(\s+)\S/.exec(lines[from]);
      if (m && !isNote(lines[from]) && m[1].length + 1 + m[2].length === key) { dash = m[1].length; break; }
    }
    if (dash < 0) return add("단계 모양을 읽지 못함");
    let to = i + 1;
    while (to < lines.length && (!lines[to].trim() || isNote(lines[to]) || indentOf(lines[to]) > dash)) to++;
    const args = [], rest = [];
    let found = 0;
    for (let j = from; j < to; j++) {
      const m = /^(\s*)claude_args:\s*(.*)$/.exec(lines[j]);
      if (!m) { if (!isNote(lines[j])) rest.push(lines[j].replace(/\s#.*$/, "")); continue; }
      found++;
      if (!/^[|>][-+]?\d*\s*(?:#.*)?$/.test(m[2])) { args.push(m[2]); continue; }
      while (j + 1 < to && (!lines[j + 1].trim() || indentOf(lines[j + 1]) > m[1].length)) args.push(lines[++j].trim());
    }
    if (found !== 1) return add(found ? "claude_args가 둘 이상" : "claude_args가 없어 권한 모드도 없음");
    const parts = args.join("\n").split(want);
    if (parts.length !== 2) add(parts.length < 2 ? `권한 모드가 없거나 다름(있어야 할 글: ${want})` : "권한 모드가 두 번 이상");
    else if (/^\S/.test(parts[1])) add("권한 모드 뒤에 글자가 붙어 다른 모드가 됨");
    const other = parts.join("\n");
    if (/permission|dangerously/i.test(other) || /permission|acceptEdits|dangerously/i.test(rest.join("\n"))) add("정해진 것 말고 다른 권한 설정이 있음");
    if (/(?:^|\s)#/m.test(other)) add("claude_args 안의 # 뒤는 버려져 모드가 빠질 수 있음");
  });
  return { steps, problems };
}
