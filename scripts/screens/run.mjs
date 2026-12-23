// 시험장 화면 검사(엔진 2.141.0): src/ui/page.mjs를 띄워 크롬 390, 사파리(WebKit) 390·360으로 열고
// 가로 넘침·페이지 오류를 확인한 뒤 SCREENS_DIR(기본 .screens)에 home-390.png, home-webkit-390.png, home-webkit-360.png를 찍는다.
import http from "node:http";
import { mkdirSync } from "node:fs";
import { renderPage } from "../../src/ui/page.mjs";

const OUT = process.env.SCREENS_DIR || ".screens";
mkdirSync(OUT, { recursive: true });
const { chromium, webkit } = await import("@playwright/test");

const server = http.createServer((req, res) => {
  if (req.url !== "/") { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(renderPage({ updatedAt: "2026-12-19 10:00" }));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const problems = [];
const runs = [{ type: chromium, tag: "", widths: [390] }, { type: webkit, tag: "-webkit", widths: [390, 360] }];
try {
  for (const { type, tag, widths } of runs) {
    const browser = await type.launch();
    try {
      for (const w of widths) {
        const ctx = await browser.newContext({ viewport: { width: w, height: 844 } });
        const page = await ctx.newPage();
        const errs = [];
        page.on("pageerror", (e) => errs.push(e.message));
        await page.goto(`${BASE}/`, { waitUntil: "load" });
        await page.getByTestId("banner").waitFor({ state: "visible" });
        const size = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
        if (size.sw > size.cw) problems.push(`home${tag}-${w}: 가로 넘침 ${size.sw}>${size.cw}`);
        const h = await page.getByTestId("view").evaluate((el) => el.getBoundingClientRect().height);
        if (h < 36) problems.push(`home${tag}-${w}: 선택 칸 높이 ${Math.round(h)}px (36px 이상이어야 함, 사파리 기본 모양 확인)`);
        if (errs.length) problems.push(`home${tag}-${w}: 페이지 오류 ${errs[0]}`);
        await page.screenshot({ path: `${OUT}/home${tag}-${w}.png`, fullPage: true });
        console.log(`✓ home${tag}-${w}`);
        await ctx.close();
      }
    } finally { await browser.close(); }
  }
} catch (e) { problems.push(String(e.message).split("\n")[0]); }
server.close();
if (problems.length) { console.error(`❌ 화면 검사 ${problems.length}건\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log("✅ 시험장 화면: 크롬 390, 사파리 390·360");
