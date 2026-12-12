import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROLES, ACTIONS, can } from '../src/roles.mjs';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

function parseTable() {
  const lines = readme.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === '## 역할·권한');
  assert.notEqual(start, -1, '역할·권한 섹션 없음');
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith('## ')) {
      end = i;
      break;
    }
  }
  return lines
    .slice(start + 1, end)
    .filter((l) => l.trim().startsWith('|'))
    .map((l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()));
}

test('README 역할·권한 표 머리행이 ROLES 와 같은 순서', () => {
  const rows = parseTable();
  const header = rows[0];
  assert.equal(header.length, ROLES.length + 1);
  assert.deepEqual(header.slice(1).map((c) => c.split(/\s+/)[0]), [...ROLES]);
});

test('README 역할·권한 표 행이 ACTIONS 순서와 같고 can() 과 일치', () => {
  const rows = parseTable();
  const data = rows.slice(2); // 머리행, 구분행 제외
  assert.equal(data.length, ACTIONS.length);
  data.forEach((row, i) => {
    const m = /^`([^`]+)`/.exec(row[0]);
    assert.ok(m, `행 ${i} 첫 칸에 백틱 id 없음`);
    assert.equal(m[1], ACTIONS[i]);
    assert.equal(row.length, ROLES.length + 1);
    ROLES.forEach((role, j) => {
      const cell = row[j + 1];
      assert.ok(cell === 'O' || cell === 'X', `${ACTIONS[i]}/${role}: '${cell}'`);
      assert.equal(cell === 'O', can(role, ACTIONS[i]) === true, `${ACTIONS[i]}/${role}`);
    });
  });
});
