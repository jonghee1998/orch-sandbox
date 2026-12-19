import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPage } from "../src/ui/page.mjs";

test("시험장 화면: banner·badge·progressBar로 그린 HTML(글자는 이스케이프)", () => {
  const html = renderPage({ title: "<b>", sub: "할 일", todo: 120, pct: 50 });
  assert.match(html, /\[&lt;b&gt;\] 할 일/);
  assert.match(html, /할 일 \(99\+\)/);
  assert.match(html, /data-testid="view"/);
});
