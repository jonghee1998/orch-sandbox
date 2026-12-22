// 재현(replay) 폴더의 테스트를 원래 저장소처럼 돌린다: 폴더마다 그 폴더를 작업 폴더(cwd)로 삼아
// `node --experimental-strip-types --test tests/*.test.mjs`(원래 저장소의 npm test와 같은 방식)를 실행한다.
// 시험장에는 npm 패키지(react·next·pg 등)가 없어서, 그런 패키지가 있어야 도는 테스트는 폴더의 SANDBOX_SKIP.txt에 적어 뺀다.
// 새로 만든 테스트 파일은 자동으로 포함된다.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// 인자로 폴더 이름을 주면 그 폴더만 돈다(예: node replay/run-tests.mjs hub-686 hub-666).
const only = new Set(process.argv.slice(2));
let failed = 0;
const walk = (d, re, deep, out = []) => {
  if (!fs.existsSync(d)) return out;
  for (const n of fs.readdirSync(d).sort()) {
    const p = path.join(d, n);
    if (fs.statSync(p).isDirectory()) { if (deep) walk(p, re, deep, out); } else if (re.test(n)) out.push(p);
  }
  return out;
};
for (const name of fs.readdirSync(here).sort()) {
  const dir = path.join(here, name);
  if (!fs.statSync(dir).isDirectory() || name.startsWith("_")) continue;
  if (only.size && !only.has(name)) continue;
  const skipFile = path.join(dir, "SANDBOX_SKIP.txt");
  const skip = new Set(fs.existsSync(skipFile)
    ? fs.readFileSync(skipFile, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
    : []);
  // RUN.json이 있으면 그 폴더의 실행 방식(테스트 폴더·이름 규칙·node 옵션)을 따른다. 허브처럼 TypeScript 테스트를
  // tsc 없이 돌릴 때 쓴다: { "dirs": ["src/lib/orch"], "match": "\\.test\\.(ts|mjs)$", "args": [...] }.
  const runFile = path.join(dir, "RUN.json");
  const run = fs.existsSync(runFile) ? JSON.parse(fs.readFileSync(runFile, "utf8")) : { dirs: ["tests"], match: "\\.test\\.mjs$", args: ["--experimental-strip-types"], deep: false };
  const re = new RegExp(run.match);
  const files = run.dirs.flatMap((d) => walk(path.join(dir, d), re, run.deep !== false)).map((f) => path.relative(dir, f).replace(/\\/g, "/"))
    .filter((f) => !skip.has(f) && !skip.has(path.basename(f)));
  if (!files.length) continue;
  console.log(`\n[replay] ${name}: ${files.length}개 테스트 (제외 ${skip.size}개)`);
  const r = spawnSync(process.execPath, [...run.args, "--test", ...files], { cwd: dir, stdio: "inherit", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "DATABASE_URL")) });
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
