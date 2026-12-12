// .tsx 컴포넌트를 node 테스트에서 불러오는 도우미(테스트 전용).
// node --experimental-strip-types는 .tsx(JSX)를 읽지 못해서, 설치된 typescript로 JSX만 JS로 바꿔 임시 폴더에 쓰고 불러와요.
// 상대 경로 import는 .ts면 원래 파일(node가 타입만 지움)로, .tsx면 같은 방법으로 바꾼 파일로 이어 줘요.
// 바깥 패키지 이름(react 등)은 저장소 node_modules에서 찾은 절대 경로로 바꿔요(임시 폴더에서는 못 찾으니까요).
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
let outDir = null;
const done = new Map();

function resolveLocal(fromFile, spec) {
  const base = resolve(dirname(fromFile), spec);
  for (const p of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  throw new Error(`${fromFile}: ${spec}를 찾지 못했어요`);
}

function rewrite(fromFile, spec) {
  if (spec.startsWith('.')) {
    const file = resolveLocal(fromFile, spec);
    return pathToFileURL(file.endsWith('.tsx') ? compile(file) : file).href;
  }
  return import.meta.resolve(spec);
}

function compile(file) {
  if (done.has(file)) return done.get(file);
  outDir ??= mkdtempSync(join(tmpdir(), 'tsx-test-'));
  const out = join(outDir, `${file.slice(ROOT.length).replace(/[\\/[\]]/g, '_')}.mjs`);
  done.set(file, out);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
    fileName: file,
  });
  const code = outputText.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"]+)\2/g, (_, pre, q, spec) => `${pre}${q}${rewrite(file, spec)}${q}`);
  writeFileSync(out, code);
  return out;
}

/** 저장소 기준 경로의 .tsx 모듈을 불러와요. 예: await importTsx('components/Diagram.tsx') */
export function importTsx(rel) {
  return import(pathToFileURL(compile(join(ROOT, rel))).href);
}
