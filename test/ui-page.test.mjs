import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPage } from "../src/ui/page.mjs";

test("시험장 화면: banner·badge·progressBar로 그린 HTML(글자는 이스케이프)", () => {
  const html = renderPage({ title: "<b>", sub: "할 일", todo: 120, pct: 50 });
  assert.match(html, /\[&lt;b&gt;\] 할 일/);
  assert.match(html, /할 일 \(99\+\)/);
  assert.match(html, /data-testid="view"/);
  assert.doesNotMatch(html, /data-testid="updated"/);
});

test("시험장 화면: updatedAt이 있으면 마지막 갱신 줄(이스케이프 포함)", () => {
  const html = renderPage({ updatedAt: "2026-12-19 10:00" });
  assert.match(html, /data-testid="updated"/);
  assert.match(html, /마지막 갱신 2026-12-19 10:00/);
  assert.match(html, /\.updated \{[^}]*font-size: 12px[^}]*opacity: \.7/);
  const esc = renderPage({ updatedAt: "<b>" });
  assert.match(esc, /마지막 갱신 &lt;b&gt;/);
  assert.doesNotMatch(esc, /마지막 갱신 <b>/);
});

test("시험장 화면: 안내 줄은 어떤 값이 와도 main 맨 아래에 한 번, 회색 작은 글씨", () => {
  for (const opts of [undefined, {}, { todo: 0, pct: 0 }, { title: "</main>", updatedAt: "2026-12-19 10:00" }]) {
    const html = renderPage(opts);
    assert.match(html, /<p class="foot" data-testid="foot">숫자는 하루 한 번 바뀝니다<\/p>\s*<\/main>/);
    assert.equal(html.split('data-testid="foot"').length, 2);
    assert.match(html, /\.foot \{[^}]*font-size: 12px[^}]*color: #5f6570/);
  }
});

test("시험장 화면: updatedAt 빈 값·공백뿐이면 마지막 갱신 줄 없음", () => {
  for (const v of ["", "   ", null, undefined]) {
    assert.doesNotMatch(renderPage({ updatedAt: v }), /data-testid="updated"/);
  }
});
