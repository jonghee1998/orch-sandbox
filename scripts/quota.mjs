import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const HOUR = 3600000;
// 달은 한국 시각(UTC+9) 기준
const KST = 9 * HOUR;
const monthOf = (ms) => new Date(ms + KST).toISOString().slice(0, 7);

/** 자료 API 한도를 센다. 기록 파일이 깨졌으면 take()는 false이고 파일은 그대로 둔다. */
export function createQuota({ file, now, perHour, perRun, bytesPerMonth }) {
  let runCount = 0;
  const load = () => {
    if (!existsSync(file)) return { asks: [], month: monthOf(now()), bytes: 0 };
    try {
      const s = JSON.parse(readFileSync(file, "utf8"));
      if (!Array.isArray(s.asks) || !s.asks.every(Number.isFinite) || typeof s.month !== "string" || !Number.isFinite(s.bytes)) return null;
      return s;
    } catch {
      return null;
    }
  };
  const save = (s) => {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(s));
    renameSync(tmp, file);
  };
  const fresh = (s, t) => {
    if (s.month !== monthOf(t)) {
      s.month = monthOf(t);
      s.bytes = 0;
    }
    s.asks = s.asks.filter((a) => t - a <= HOUR);
    return s;
  };
  return {
    take() {
      const t = now();
      const loaded = load();
      if (!loaded) return false;
      const s = fresh(loaded, t);
      if (s.bytes >= bytesPerMonth || s.asks.length >= perHour || runCount >= perRun) return false;
      s.asks.push(t);
      save(s);
      runCount++;
      return true;
    },
    add(bytes) {
      const t = now();
      const loaded = load();
      if (!loaded) return;
      const s = fresh(loaded, t);
      s.bytes += bytes;
      save(s);
    },
  };
}
