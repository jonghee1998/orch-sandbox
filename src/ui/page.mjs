// 시험장 화면(엔진 2.141.0 화면 시안 먼저 시험용): banner.mjs 함수로 만든 작은 페이지.
// scripts/screens/run.mjs가 이 HTML을 띄워 크롬 390, 사파리(WebKit) 390·360으로 찍는다.
import { banner, badge, progressBar } from "./banner.mjs";

export function renderPage({ title = "시험장", sub = "오늘 할 일", todo = 3, pct = 40, updatedAt = "" } = {}) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const updated = updatedAt == null ? "" : String(updatedAt);
  const updatedLine = updated.trim() === "" ? "" : `\n  <p class="updated" data-testid="updated">마지막 갱신 ${esc(updated)}</p>`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { margin: 0; font-family: -apple-system, system-ui, sans-serif; background: #f6f7f9; color: #1d1f23; }
  header { padding: 16px; background: #1d1f23; color: #fff; }
  h1 { margin: 0; font-size: 20px; }
  .updated { margin: 4px 0 0; font-size: 12px; color: #fff; opacity: .7; }
  main { padding: 16px; display: grid; gap: 12px; }
  .card { background: #fff; border-radius: 12px; padding: 14px; box-shadow: 0 1px 2px rgba(0,0,0,.08); }
  .week-title { margin: 0 0 8px; font-size: 16px; }
  .week-line { margin: 4px 0 0; font-size: 14px; }
  .bar { font-family: ui-monospace, monospace; letter-spacing: 1px; }
  select { height: 40px; padding: 0 10px; border-radius: 8px; border: 1px solid #c9ccd1; -webkit-appearance: none; appearance: none; background: #fff; font-size: 16px; }
</style></head><body>
<header><h1 data-testid="banner">${esc(banner(title, sub))}</h1>${updatedLine}
</header>
<main>
  <section class="card" data-testid="todo">${esc(badge("할 일", todo))}</section>
  <section class="card" data-testid="week">
    <h2 class="week-title">이번 주 요약</h2>
    <p class="week-line">끝낸 일 12개</p>
    <p class="week-line">남은 일 3개</p>
    <p class="week-line">가장 오래 걸린 일: 화면 검사 6분</p>
  </section>
  <section class="card"><div class="bar" data-testid="progress">${esc(progressBar(pct))}</div></section>
  <section class="card"><label>보기 <select data-testid="view"><option>오늘</option><option>이번 주</option></select></label></section>
  <section class="card" data-testid="notice">
    <h2 class="week-title">알림</h2>
    <p class="week-line">새 계획 1개</p>
    <p class="week-line">확인할 사진 1장</p>
  </section>
</main></body></html>`;
}
