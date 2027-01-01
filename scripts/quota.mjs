import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const HOUR = 60 * 60 * 1000;
const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);

/** 자료 API를 몇 번 더 물어도 되는지 정하고 기록을 파일에 남긴다. 기록을 읽지 못하면 묻지 않는다. */
export function createQuota({ file, now, perHour, perRun, bytesPerMonth }) {
  let state = { asks: [], month: monthOf(now()), bytes: 0 };
  let broken = false;
  let ranThisRun = 0;

  if (existsSync(file)) {
    try {
      const s = JSON.parse(readFileSync(file, "utf8"));
      const ok = s && Array.isArray(s.asks) && s.asks.every(Number.isFinite)
        && typeof s.month === "string" && Number.isFinite(s.bytes) && s.bytes >= 0;
      if (ok) state = { asks: s.asks, month: s.month, bytes: s.bytes };
      else broken = true;
    } catch {
      broken = true;
    }
  }

  const save = () => {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, file);
  };

  const roll = (t) => {
    const m = monthOf(t);
    if (state.month !== m) state = { ...state, month: m, bytes: 0 };
  };

  return {
    take() {
      if (broken) return false;
      const t = now();
      roll(t);
      const recent = state.asks.filter((a) => t - a <= HOUR);
      if (recent.length >= perHour || ranThisRun >= perRun || state.bytes >= bytesPerMonth) return false;
      const before = state;
      state = { ...state, asks: [...recent, t] };
      try {
        save();
      } catch {
        state = before;
        return false;
      }
      ranThisRun += 1;
      return true;
    },
    add(bytes) {
      if (broken) return;
      roll(now());
      state = { ...state, bytes: state.bytes + bytes };
      save();
    },
  };
}
