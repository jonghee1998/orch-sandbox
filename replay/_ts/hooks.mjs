// 재현용 TypeScript 이음(설치 없음): Node 22 --experimental-strip-types로 .ts를 바로 돌릴 때
// 확장자 없는 상대 경로("./weeklyLock"), "@/..." 별칭(src/ 아래), next/server를 찾아 준다.
// 원래 저장소는 tsc로 묶어 돌리지만 시험장엔 TypeScript가 없어서 이 이음으로 같은 테스트를 돈다.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = process.cwd();
const stub = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "next-server.mjs")).href;
const tryFile = (base) => {
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.js`, path.join(base, "index.ts")]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
};
export async function resolve(spec, ctx, next) {
  if (spec === "next/server") return { url: stub, shortCircuit: true };
  let base = null;
  if (spec.startsWith("@/")) base = path.join(root, "src", spec.slice(2));
  else if ((spec.startsWith("./") || spec.startsWith("../")) && ctx.parentURL?.startsWith("file:")) base = path.resolve(path.dirname(fileURLToPath(ctx.parentURL)), spec);
  if (base) {
    const f = tryFile(base);
    if (f) return { url: pathToFileURL(f).href, shortCircuit: true, format: f.endsWith(".ts") || f.endsWith(".tsx") ? "module-typescript" : undefined };
  }
  return next(spec, ctx);
}

// 원래 테스트는 CommonJS로 묶여 돌아 __dirname을 쓴다. ES 모듈엔 없어서, 쓰는 .ts 파일 앞에만 같은 값을 넣어 준다.
// tsc 묶음에선 JSON을 그냥 import하지만 ES 모듈은 type:"json" 표시가 있어야 해서 붙여 준다.
export async function load(url, ctx, next) {
  if (url.endsWith(".json")) ctx = { ...ctx, importAttributes: { ...ctx.importAttributes, type: "json" } };
  const r = await next(url, ctx);
  if (!/\.tsx?$/.test(url) || r.source == null) return r;
  const src = String(r.source);
  if (!/\b__dirname\b/.test(src) || /\b(const|let|var)\s+__dirname\b/.test(src)) return r;
  const dir = JSON.stringify(path.dirname(fileURLToPath(url)));
  return { ...r, source: `const __dirname = ${dir};\n${src}` };
}
