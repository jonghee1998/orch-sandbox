// 접근성·성능 점검(4단계 공개 전 마무리). 순수 함수는 tests/a11y-checks.test.mjs에서,
// 브라우저 쪽 수집 함수(collectA11y·focusState)는 run.mjs가 page.evaluate로 돌려요.
// 기준: WCAG 2.2 AA(대비 4.5:1, 큰 글자 3:1), 제목은 h1 하나에서 시작해 한 단계씩만 내려가요.

/** 성능 예산. 바꾸면 docs/QUALITY.md 표도 같이 고쳐요. */
export const BUDGET = {
  // 레슨 HTML(서버가 보내는 문서 한 장, 압축 전). 레슨 데이터 네 수준이 모두 실려 있어 크지만 이 선을 넘지 않아요.
  // 2026-12 측정: 가장 큰 레슨 157KB(gzip 31KB).
  lessonHtmlKb: 250,
  // 같은 문서를 gzip으로 보냈을 때(배포 서버는 압축해서 보내요)
  lessonGzipKb: 50,
  // 첫 화면을 열 때(networkidle까지) 브라우저가 보내는 요청 수. 2026-12 측정: 21~24개(목차 미리 받기 끈 뒤).
  firstLoadRequests: 28,
};

/**
 * 캡처 목록(PAGES) 밖에서 접근성만 더 보는 페이지(캡처하지 않아요).
 * 404는 없는 주소로 열어요.
 */
export const A11Y_EXTRA_PAGES = ['/terms', '/privacy', '/recover', '/learn/1-1?level=beginner0&ai=none', '/no-such-page'];

/** 포커스 표시를 확인할 때 Tab을 누르는 횟수(머리·본문 앞쪽 컨트롤을 지나기에 충분한 수) */
export const FOCUS_TABS = 14;

/** 'rgb(1, 2, 3)'·'rgba(1, 2, 3, 0.5)'·'rgb(1 2 3 / 50%)' → {r,g,b,a}. 못 읽으면 null. */
export function parseColor(s) {
  const m = String(s ?? '').match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (!m) return null;
  let a = 1;
  if (m[4] !== undefined) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return { r: +m[1], g: +m[2], b: +m[3], a };
}

/** 반투명 색 top을 불투명 색 bottom 위에 얹은 결과 */
export function blend(top, bottom) {
  const a = top.a;
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: 1,
  };
}

function channel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance({ r, g, b }) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 대비(1~21). 소수 둘째 자리까지. */
export function contrastRatio(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** 큰 글자(24px 이상, 또는 굵게 18.66px 이상)는 3:1, 나머지는 4.5:1 */
export function requiredContrast(fontPx, weight) {
  const bold = Number(weight) >= 700;
  return fontPx >= 24 || (bold && fontPx >= 18.66) ? 3 : 4.5;
}

/**
 * 제목 수준 목록([1,2,2,3] 같은)의 문제를 글로 돌려줘요. 없으면 빈 배열.
 * - h1이 정확히 하나
 * - 첫 제목이 h1
 * - 내려갈 때 한 단계씩(h2 다음 h4 금지). 올라가는 건 몇 단계든 괜찮아요.
 */
export function headingProblems(levels) {
  const out = [];
  const h1 = levels.filter((l) => l === 1).length;
  if (h1 !== 1) out.push(`h1이 ${h1}개예요(1개여야 해요)`);
  if (levels.length > 0 && levels[0] !== 1) out.push(`첫 제목이 h${levels[0]}이에요(h1이어야 해요)`);
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] > levels[i - 1] + 1) out.push(`h${levels[i - 1]} 다음에 h${levels[i]}로 건너뛰어요`);
  }
  return out;
}

/** 수집한 대비 표본에서 기준 미달만 골라요(같은 색 조합·글자는 한 번만). */
export function contrastFailures(samples) {
  const seen = new Set();
  const out = [];
  for (const s of samples ?? []) {
    const fg = parseColor(s.color);
    const bg = parseColor(s.background);
    if (!fg || !bg) continue;
    const solidFg = fg.a < 1 ? blend(fg, bg) : fg;
    const ratio = contrastRatio(solidFg, bg);
    const need = requiredContrast(s.fontPx, s.weight);
    if (ratio >= need) continue;
    const key = `${s.where}|${s.color}|${s.background}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...s, ratio, need });
  }
  return out;
}

/** 포커스 표시가 보이는지: 바깥선(굵기 > 0, none 아님) 또는 그림자 중 하나가 있어야 해요. */
export function focusVisible(state) {
  if (!state) return false;
  const outline = state.outlineStyle && state.outlineStyle !== 'none' && parseFloat(state.outlineWidth) > 0;
  const shadow = state.boxShadow && state.boxShadow !== 'none';
  return !!(outline || shadow);
}

/** 바이트 → KB(소수 첫째 자리) */
export function kb(bytes) {
  return Math.round((bytes / 1024) * 10) / 10;
}

/**
 * 브라우저 안에서 돌아요(page.evaluate). 바깥 변수를 쓰지 않아요.
 * 보이는 요소만 봐요(display:none·visibility:hidden 제외, 화면 낭독기 전용 sr-only는 포함).
 */
export function collectA11y() {
  const visible = (el) => (el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : el.getClientRects().length > 0);
  const short = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const where = (el) => {
    const tag = el.tagName.toLowerCase();
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '';
    return tag + cls;
  };
  const ariaHidden = (el) => !!el.closest('[aria-hidden="true"]');
  const labelledby = (el) =>
    (el.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .map((id) => (id ? document.getElementById(id)?.textContent ?? '' : ''))
      .join(' ');
  const nameOf = (el) => {
    const parts = [el.getAttribute('aria-label'), labelledby(el), el.getAttribute('title')];
    if (el.tagName === 'INPUT') {
      if (el.id) parts.push(...[...document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`)].map((l) => l.textContent));
      if (el.closest('label')) parts.push(el.closest('label').textContent);
      parts.push(el.value && ['submit', 'button', 'reset'].includes(el.type) ? el.value : '');
    } else {
      // 내용 글자(aria-hidden 아이콘 제외) + 안쪽 그림의 alt
      const walk = (n) => {
        if (n.nodeType === 3) return n.textContent;
        if (n.nodeType !== 1 || n.getAttribute('aria-hidden') === 'true') return '';
        if (n.tagName === 'IMG') return n.getAttribute('alt') || '';
        return [...n.childNodes].map(walk).join('');
      };
      parts.push(walk(el));
    }
    return short(parts.filter(Boolean).join(' '));
  };

  const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')]
    .filter((el) => visible(el) && !ariaHidden(el))
    .map((el) => ({ level: Number(el.getAttribute('aria-level') || el.tagName.slice(1)), text: short(el.textContent) }));

  const images = [];
  for (const img of document.querySelectorAll('img')) {
    if (ariaHidden(img)) continue;
    if (!img.hasAttribute('alt')) images.push(`img ${short(img.getAttribute('src'))}: alt 없음`);
  }
  for (const svg of document.querySelectorAll('svg')) {
    if (ariaHidden(svg) || svg.closest('svg') !== svg) continue;
    const named = svg.getAttribute('role') === 'img' && (svg.getAttribute('aria-label') || svg.getAttribute('aria-labelledby') || svg.querySelector('title'));
    if (!named) images.push(`${where(svg)}: aria-hidden도 이름(role=img + aria-label)도 없음`);
  }

  const unnamed = [];
  const controls = document.querySelectorAll('a[href], button, [role="button"], input:not([type="hidden"]), select, textarea, summary');
  for (const el of controls) {
    if (!visible(el) && !(el.tagName === 'INPUT' && el.closest('label'))) continue;
    if (ariaHidden(el)) continue;
    if (!nameOf(el)) unnamed.push(where(el));
  }

  // 대비: 보이는 글자 노드마다 글자색과 실제 바탕(위로 올라가며 불투명해질 때까지 겹침)을 재요.
  const parse = (s) => {
    const m = String(s).match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
    if (!m) return null;
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  };
  const over = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const bgOf = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) break;
      }
    }
    let out = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) out = layers[i].a >= 1 ? layers[i] : over(layers[i], out);
    return `rgb(${Math.round(out.r)}, ${Math.round(out.g)}, ${Math.round(out.b)})`;
  };
  const samples = [];
  const done = new Set();
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = tw.nextNode(); t; t = tw.nextNode()) {
    const el = t.parentElement;
    if (!el || done.has(el) || !t.textContent.trim()) continue;
    done.add(el);
    // aria-hidden 글자(보기 A·B·C, 도식 머리)도 눈에는 보이니 대비 검사에 넣어요.
    if (!visible(el)) continue;
    // sr-only처럼 1px로 잘린 글자, 누를 수 없는(disabled) 컨트롤은 대비 기준 밖이에요.
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    if (el.closest('button:disabled, [aria-disabled="true"]:not(.qz-c)')) continue;
    if (el.closest('[hidden], noscript, script, style')) continue;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.opacity) === 0) continue;
    samples.push({
      where: where(el),
      text: short(t.textContent),
      color: cs.color,
      background: bgOf(el),
      fontPx: parseFloat(cs.fontSize),
      weight: cs.fontWeight,
    });
  }

  return {
    lang: document.documentElement.getAttribute('lang') || '',
    title: document.title,
    headings,
    images,
    unnamed,
    samples,
  };
}

/**
 * 브라우저 안에서 돌아요. 지금 포커스된 요소(또는 포커스 링을 대신 그리는 감싼 칸)의 바깥선·그림자.
 * 화면 밖으로 감춘 입력(1px, opacity 0)은 감싼 label(.choice·.seg span)이 링을 그려요.
 */
export function focusState() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const pick = (n) => {
    const cs = getComputedStyle(n);
    return { outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, boxShadow: cs.boxShadow };
  };
  const tag = el.tagName.toLowerCase();
  const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '';
  const label = (el.textContent || el.getAttribute('aria-label') || el.getAttribute('value') || '').replace(/\s+/g, ' ').trim().slice(0, 30);
  const r = el.getBoundingClientRect();
  const hidden = r.width <= 1 || r.height <= 1 || parseFloat(getComputedStyle(el).opacity) === 0;
  // 감춘 입력의 바깥선은 눈에 안 보여요. 그때는 감싼 칸의 링만 봐요(감싼 칸이 없으면 후보 0개 → 안 보임).
  const candidates = [];
  if (!hidden) candidates.push(pick(el));
  else {
    const wrap = el.closest('label');
    if (wrap) {
      candidates.push(pick(wrap));
      for (const s of wrap.querySelectorAll('span')) candidates.push(pick(s));
    }
  }
  return { where: `${tag}${cls}`, label, candidates };
}
