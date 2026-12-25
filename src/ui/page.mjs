// 시험장 화면(엔진 2.141.0 화면 시안 먼저 시험용): banner.mjs 함수로 만든 작은 페이지.
// scripts/screens/run.mjs가 이 HTML을 띄워 크롬 390, 사파리(WebKit) 390·360으로 찍는다.
import { readFileSync } from "node:fs";
import { banner, badge, progressBar } from "./banner.mjs";

const CSS = readFileSync(new URL("./style.css", import.meta.url), "utf8");

export function renderPage({ title = "시험장", sub = "오늘 할 일", todo = 3, pct = 40, updatedAt = "" } = {}) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const updated = updatedAt == null ? "" : String(updatedAt);
  const updatedLine = updated.trim() === "" ? "" : `\n  <p class="updated" data-testid="updated">마지막 갱신 ${esc(updated)}</p>`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
${CSS}</style></head><body>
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
</main></body></html>`;
}
