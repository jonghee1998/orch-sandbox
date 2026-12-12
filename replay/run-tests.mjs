// 재현(replay) 폴더의 테스트를 원래 저장소처럼 돌린다: 폴더마다 그 폴더를 작업 폴더(cwd)로 삼아
// `node --experimental-strip-types --test tests/*.test.mjs`(원래 저장소의 npm test와 같은 방식)를 실행한다.
// 시험장에는 npm 패키지(react·next·pg 등)가 없어서, 그런 패키지가 있어야 도는 테스트는 폴더의 SANDBOX_SKIP.txt에 적어 뺀다.
// 새로 만든 테스트 파일은 자동으로 포함된다.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
for (const name of fs.readdirSync(here).sort()) {
  const dir = path.join(here, name);
  if (!fs.statSync(dir).isDirectory()) continue;
  const testDir = path.join(dir, "tests");
  if (!fs.existsSync(testDir)) continue;
  const skipFile = path.join(dir, "SANDBOX_SKIP.txt");
  const skip = new Set(fs.existsSync(skipFile)
    ? fs.readFileSync(skipFile, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
    : []);
  const files = fs.readdirSync(testDir).filter((f) => f.endsWith(".test.mjs") && !skip.has(f)).sort().map((f) => `tests/${f}`);
  if (!files.length) continue;
  console.log(`\n[replay] ${name}: ${files.length}개 테스트 (제외 ${skip.size}개)`);
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--test", ...files], { cwd: dir, stdio: "inherit", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "DATABASE_URL")) });
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
