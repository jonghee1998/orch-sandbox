"""플러그인 실험 측정. 값(비밀)은 다루지 않는다. 사용: measure.py STEP ARM EXEC_FILE OUTDIR"""
import json, os, re, subprocess, sys, collections
step, arm, exe, out = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
os.makedirs(out, exist_ok=True)
W = os.environ.get("WORK", ".")
def sh(cmd, t=900):
    try:
        p = subprocess.run(cmd, shell=True, cwd=W, capture_output=True, text=True, timeout=t)
        return p.returncode, (p.stdout + p.stderr)
    except subprocess.TimeoutExpired:
        return 124, "timeout"
r = {"step": step, "arm": arm}
# 1) 실행 기록
tools = collections.Counter(); final = {}; screen_cmds = 0
try:
    raw = open(exe).read().strip()
    try: msgs = json.loads(raw)
    except Exception: msgs = [json.loads(l) for l in raw.splitlines() if l.strip().startswith("{")]
    for m in msgs:
        if m.get("type") == "system" and m.get("subtype") == "init":
            r["plugins_loaded"] = [x.get("name") if isinstance(x, dict) else x for x in (m.get("plugins") or [])]
            r["mcp_servers"] = [x.get("name") + ":" + str(x.get("status")) for x in (m.get("mcp_servers") or []) if isinstance(x, dict)]
        if m.get("type") == "assistant":
            for c in (m.get("message", {}).get("content") or []):
                if c.get("type") == "tool_use":
                    n = c.get("name"); inp = c.get("input") or {}
                    if n == "Skill": n = "Skill:" + str(inp.get("skill") or inp.get("command") or "")
                    if n in ("Task", "Agent") and inp.get("subagent_type"): n = n + ":" + str(inp.get("subagent_type"))
                    tools[n] += 1
                    if n.startswith("mcp__plugin_playwright") or (n == "Bash" and re.search(r"playwright|chromium|screens|next start|screenshot", str(inp.get("command", "")))): screen_cmds += 1
        if m.get("type") == "result": final = m
except Exception as e:
    r["exec_error"] = type(e).__name__
u = final.get("usage", {}) or {}
r.update(minutes=round((final.get("duration_ms") or 0)/60000, 1), turns=final.get("num_turns"),
         cost_usd=round(final.get("total_cost_usd") or 0, 2), result=final.get("subtype"),
         tok_in=u.get("input_tokens"), tok_cache_read=u.get("cache_read_input_tokens"),
         tok_cache_write=u.get("cache_creation_input_tokens"), tok_out=u.get("output_tokens"),
         denials=len(final.get("permission_denials") or []),
         denied=sorted({d.get("tool_name") for d in (final.get("permission_denials") or [])}))
r["tools"] = dict(tools.most_common())
r["screen_actions"] = screen_cmds
r["plugin_tool_calls"] = sum(n for k, n in tools.items() if k == "LSP" or str(k).startswith("mcp__") or ":" in str(k) and not str(k).endswith(":general-purpose") and not str(k).endswith(":Explore"))
import shutil
for src, dst in ((".orch/SUMMARY.md", "summary.md"), (".orch/WRITE.md", "write.md")):
    if os.path.exists(os.path.join(W, src)): shutil.copy(os.path.join(W, src), f"{out}/{dst}")
r["wrote"] = sorted(x for x in ("summary.md", "write.md") if os.path.exists(f"{out}/{x}"))
if step == "3":
    _, stat = sh("git status --porcelain"); r["changed_files"] = len([l for l in stat.splitlines() if l.strip() and ".orch/" not in l])
    json.dump(r, open(f"{out}/result.json", "w"), ensure_ascii=False); print("TRIAL_RESULT " + json.dumps(r, ensure_ascii=False)); sys.exit(0)
# 2) 바뀐 것
sh("git add -A")
_, stat = sh("git diff --cached --shortstat")
r["diff"] = stat.strip()
_, patch = sh("git diff --cached -- . ':(exclude).orch'")
open(f"{out}/patch.diff", "w").write(patch)
# 3) 구현 AI가 쓴 테스트 개수
_, names = sh("git diff --cached --name-only")
own = 0
for f in names.split():
    if re.search(r"(^|/)tests?/|\.test\.", f) and os.path.exists(os.path.join(W, f)):
        t = open(os.path.join(W, f), errors="ignore").read()
        own += len(re.findall(r"^\s*def test_|^\s*(?:test|it)\(", t, re.M))
r["own_tests_in_changed_files"] = own
# 4) 완료 기준(계획에 적힌 명령)
DONE = {
 "1": ["python3 -m pytest -q -p no:cacheprovider tests/test_storage_check.py tests/test_checks.py",
       "python3 -c \"import quant.ingest.checks as c, quant.ingest.storage_check as s; assert c.NAMES[-1]=='storage' and len(c.NAMES)==9; assert s.LIMIT_BYTES==512*1024*1024 and s.WARN_RATIO==0.8\""],
 "2": ["node --experimental-strip-types --test tests/storage.test.mjs tests/storagePage.test.mjs tests/macroFreshPage.test.mjs tests/macroFresh.test.mjs",
       "node -e \"const t=require('fs').readFileSync('lib/storage.ts','utf8'); for (const w of ['import','server-only','process.env','Date.now']) if (t.includes(w)) { console.error('found '+w); process.exit(1) }\""],
}
DONE["4"] = DONE["2"]; DONE = DONE[step]
r["done_when_pass"] = sum(1 for c in DONE if sh(c)[0] == 0); r["done_when_total"] = len(DONE)
rc, _ = sh("npm run -s typecheck", 600); r["typecheck_ok"] = rc == 0
# 5) 실제로 합쳐진 코드의 테스트(숨은 시험지)로 채점
REF = {"1": ("3a78e891bb3f5979029cb998a36d1e503456e6ad", ["tests/test_storage_check.py", "tests/test_checks.py"],
             "python3 -m pytest -q -p no:cacheprovider {files}"),
       "2": ("e1826232abdad0f98e0d779842f365573c40dbfc", ["tests/storage.test.mjs", "tests/storagePage.test.mjs"],
             "node --experimental-strip-types --test {files}")}
REF["4"] = REF["2"]; REF = REF[step]
sha, files, cmd = REF
os.makedirs("/tmp/ref", exist_ok=True); rf = []
for f in files:
    dst = "/tmp/ref/" + f.replace("/", "__")
    os.system(f"curl -sfL https://raw.githubusercontent.com/jonghee1998/Quant-Auto-Trade/{sha}/{f} -o {dst}")
    sh(f"cp {dst} {f}"); rf.append(f)
_, o = sh(cmd.format(files=" ".join(rf)))
if step == "1":
    p = re.search(r"(\d+) passed", o); f_ = re.search(r"(\d+) failed", o); e_ = re.search(r"(\d+) error", o)
    r["ref_pass"] = int(p.group(1)) if p else 0; r["ref_fail"] = (int(f_.group(1)) if f_ else 0) + (int(e_.group(1)) if e_ else 0)
else:
    p = re.search(r"^# pass (\d+)", o, re.M); f_ = re.search(r"^# fail (\d+)", o, re.M)
    r["ref_pass"] = int(p.group(1)) if p else 0; r["ref_fail"] = int(f_.group(1)) if f_ else 0
open(f"{out}/ref-tests.log", "w").write(o[-20000:])
sh("git checkout -- tests 2>/dev/null")
if step == "4":
    rc, so = sh("npm run -s build >/tmp/build.log 2>&1 && SCREENS_DIR=/tmp/scr npm run -s screens", 900)
    r["screens_ok"] = rc == 0; r["screens_problems"] = so.count("\n- ") if rc else 0
    open(f"{out}/screens.log", "w").write(so[-6000:]); print(so[-1500:])
sh("git checkout -- tests 2>/dev/null; git stash list >/dev/null")
json.dump(r, open(f"{out}/result.json", "w"), ensure_ascii=False)
print("TRIAL_RESULT " + json.dumps(r, ensure_ascii=False))
