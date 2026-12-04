import assert from 'node:assert/strict';
import test from 'node:test';
import { formatEntityGrid } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review-grid.mjs';

test('中文属性以固定宽度显示且各行包含独立网格', () => {
  const grid = formatEntityGrid({ fields: [
    { name: '邮箱', type: '文本', meaning: '用于接收报名确认邮件。' },
    { name: 'id', type: 'number', meaning: '编号' },
  ] });
  const lines = grid.split('\n');
  assert.equal(lines[0], '┌────────────────┬────────────┬──────────────────────────────────┐');
  assert.equal(lines[1], '│ 属性名         │ 类型       │ 说明                             │');
  assert.equal(lines[3], '│ 邮箱           │ 文本       │ 用于接收报名确认邮件。           │');
  assert.equal(lines[5], '│ id             │ number     │ 编号                             │');
  assert.equal(lines[6], '└────────────────┴────────────┴──────────────────────────────────┘');
});

test('长文本在字素边界换行并保留组合字符和常见表情', () => {
  const text = '中文abc😀e\u0301👩‍💻🇨🇳' + '长'.repeat(24);
  const grid = formatEntityGrid({ fields: [{ name: '混合', type: '文本', meaning: text }] });
  const lines = grid.split('\n');
  const contents = lines.slice(3, -1).map((line) => line.split('│')[3].trimEnd().slice(1)).join('');
  assert.equal(contents, text);
  assert.ok(lines.length > 5);
  assert.ok(lines.every((line) => /^[┌├└│]/u.test(line) && /[┐┤┘│]$/u.test(line)));
});

test('空实体显示清晰提示并允许显式换行', () => {
  assert.match(formatEntityGrid({}), /无属性/);
  const grid = formatEntityGrid({ fields: [{ id: 'status', meaning: '第一行\n第二行' }] });
  assert.match(grid, /status/);
  assert.match(grid, /第一行/);
  assert.match(grid, /第二行/);
});
