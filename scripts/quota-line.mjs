import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const HOUR = 3600000;

/** 한도 기록 글 → 한 줄. 읽을 수 없으면 null. */
export function quotaLine(text, now) {
  let s;
  try { s = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(s?.asks) || typeof s.month !== "string" || !Number.isFinite(s.bytes)) return null;
  const sameMonth = s.month === new Date(now + 9 * HOUR).toISOString().slice(0, 7);
  return `최근 60분 ${s.asks.filter((a) => now - a <= HOUR).length}번 · 이번 달 ${sameMonth ? s.bytes : 0}바이트`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = process.argv[2];
  if (!existsSync(file)) console.log("기록 없음");
  else {
    const line = quotaLine(readFileSync(file, "utf8"), Date.now());
    console.log(line ?? "기록을 읽을 수 없음");
    if (line === null) process.exitCode = 1;
  }
}
