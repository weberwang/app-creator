import assert from 'node:assert/strict';
import test from 'node:test';
import { selectedIdeaText } from '../../skills/app-workflow-control/scripts/runtime/product-idea-document.mjs';
import { advanceExpansion, expansionState, expansionStep } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-record.mjs';

/** 纯状态机用例每次克隆记录，模拟刷新以及不同窗口提交。 */
function session(game = true) {
  const source = { identity: 'a'.repeat(64), product: { path: 'requirements.md', sha256: 'c'.repeat(64) }, game };
  let record;
  /** 失败操作不污染下一次读取。 */
  function run(action, fields = {}) {
    const state = expansionState(source, record);
    if (!action) return structuredClone(state);
    const next = advanceExpansion(source, record, { version: state.version, action, ...fields });
    const result = expansionState(source, next);
    record = structuredClone(next);
    return result;
  }
  return run;
}

/** 新联想均不预选，只有原始请求明确点名的才标为用户创意。 */
function idea(id, title, extra = {}) {
  return { id, title, description: '加入' + title, groupId: 'objects', source: 'ai', ...extra };
}

const group = { id: 'objects', title: '机关障碍' };
const answer = { userMessageRef: '用户点击确认并继续' };

/** 组合三种真实输入，测试提示词上下文与数据去向，不把固定文案当成生成质量证明。 */
function puzzle() {
  const run = session();
  run('request', { request: { mode: 'input', text: '锁链锁住、倒计时，也许加个方向锁' } });
  run('generate', { groups: [group], ideas: [
    idea('chain', '锁链', { source: 'user' }), idea('time', '倒计时', { source: 'user' }),
    idea('direction', '方向锁', { source: 'user', selected: false }), idea('ice', '冰冻'),
    idea('timed-lock', '限时解锁', { requires: ['chain', 'time'] }),
  ] });
  return run;
}

test('关键词、考虑项和 AI 联想分开，只有勾选内容加入正式需求', () => {
  const run = puzzle();
  assert.deepEqual(run().ideas.map(row => row.selected), [true, true, false, false, false]);
  run('draft', { draft: { edits: [{ id: 'time', selected: false }, { id: 'ice', selected: true, description: '相邻消除可解冻' }] } });
  const result = run('confirm', answer);
  assert.deepEqual(result.scope.ideas.map(row => row.id), ['chain', 'ice']);
  assert.match(selectedIdeaText(result.scope.ideas), /机关障碍[\s\S]*锁链[\s\S]*相邻消除可解冻/);
  assert.doesNotMatch(selectedIdeaText(result.scope.ideas), /倒计时|限时解锁|方向锁/);
  assert.throws(() => run('skip', answer), /已确认/);
});

test('自然语言请求和自动联想保留原选择、改写和删除，新增同名组与候选合并', () => {
  const run = puzzle();
  run('draft', { draft: { edits: [{ id: 'ice', deleted: true }, { id: 'chain', description: '保留指定钥匙规则', selected: false }] } });
  const pending = run('request', { request: { mode: 'input', text: '我想加入需要提前规划操作顺序的障碍。' } });
  assert.match(expansionStep(pending), /同类.*配套.*组合/);
  const board = run('generate', { groups: [group, { ...group, id: 'other' }], ideas: [
    idea('chain', '锁链', { source: 'user' }), idea('ice', '冰冻'),
    idea('duplicate', ' 锁链！', { groupId: 'other' }), idea('frozen', '冰 冻'),
    idea('switch', '方向开关', { groupId: 'other', requires: ['duplicate'] }),
  ] });
  assert.deepEqual(board.groups, [group]);
  assert.equal(board.ideas.length, 5);
  assert.equal(board.ideas[0].description, '保留指定钥匙规则');
  assert.equal(board.ideas[0].selected, false);
  assert.deepEqual(board.ideas.at(-1).requires, ['chain']);
  assert.equal(board.ideas.at(-1).groupId, 'objects');
  assert.equal(board.requests.length, 2);
  assert.equal(board.deleted[0].title, '冰冻');
});

test('分组输入保留原文，只在本组追加创意并默认勾选明确提出的内容', () => {
  const run = puzzle();
  const request = { mode: 'group', targetId: group.id, text: '加入磁力锁，\n也许加个密码锁' };
  assert.deepEqual(run('request', { request }).request, request);
  const other = { id: 'tools', title: '辅助道具' };
  assert.throws(() => run('generate', { groups: [other], ideas: [
    idea('key', '万能钥匙', { groupId: other.id, source: 'user' }),
  ] }), /超出/);
  assert.throws(() => run('generate', { groups: [], ideas: [idea('gate', '闸门', { selected: true })] }), /代替用户/);
  const result = run('generate', { groups: [], ideas: [
    idea('magnet', '磁力锁', { source: 'user' }), idea('code', '密码锁', { source: 'user', selected: false }),
    idea('gate', '闸门'),
  ] });
  assert.deepEqual(result.requests.at(-1), request);
  assert.deepEqual(result.groups, [group]);
  assert.deepEqual(result.ideas.slice(-3).map(row => [row.source, row.selected]), [
    ['user', true], ['user', false], ['ai', false],
  ]);
});

test('分组可不带文字自由联想，拒绝空白、超长、无效目标和冒充用户输入', () => {
  const run = puzzle();
  const request = { mode: 'group', targetId: group.id };
  for (const text of ['', ' \n\t', '字'.repeat(4001)]) {
    assert.throws(() => run('request', { request: { ...request, text } }), /格式有误|空白/);
  }
  assert.throws(() => run('request', { request: { ...request, text: '转盘', targetId: 'lost' } }), /目标/);
  assert.throws(() => run('request', { request: { mode: 'input' } }), /空白/);
  for (const mode of ['free', 'more', 'idea']) {
    assert.throws(() => run('request', { request: { mode, text: '转盘', ...(mode === 'idea' && { targetId: 'chain' }) } }), /不接受/);
  }
  run('request', { request });
  assert.throws(() => run('generate', { groups: [], ideas: [idea('wheel', '转盘', { source: 'user' })] }), /用户输入/);
  assert.equal(run('generate', { groups: [], ideas: [idea('wheel', '转盘')] }).ideas.at(-1).selected, false);
});

test('经营游戏只拓展指定分组或父项，删除父项保留独立子项，不把层次当依赖', () => {
  const run = session();
  run('request', { request: { mode: 'input', text: '厕所、雇员、按星级解锁区域、沙滩' } });
  const user = { source: 'user' };
  run('generate', { groups: [{ ...group, title: '经营设施' }, { id: 'staff', title: '员工' }], ideas: [
    idea('restroom', '厕所', user), idea('employee', '雇员', { ...user, groupId: 'staff' }),
    idea('beach', '沙滩', user), idea('stars', '星级解锁', user),
  ] });
  run('request', { request: { mode: 'group', targetId: 'staff' } });
  assert.throws(() => run('generate', { groups: [], ideas: [idea('spa', '水疗区')] }), /超出/);
  run('generate', { groups: [], ideas: [idea('cleaner', '清洁工', { groupId: 'staff' })] });
  run('request', { request: { mode: 'idea', targetId: 'beach' } });
  assert.throws(() => run('generate', { groups: [], ideas: [idea('bar', '沙滩酒吧')] }), /超出/);
  run('generate', { groups: [], ideas: [idea('bar', '沙滩酒吧', { parentId: 'beach' })] });
  const review = run('draft', { draft: { edits: [{ id: 'beach', deleted: true }, { id: 'bar', selected: true }] } });
  assert.equal(review.ideas.at(-1).parentId, undefined);
  assert.equal(review.ideas.at(-1).selected, true);
  assert.equal(review.ideas.find(row => row.id === 'cleaner').selected, false);
});

test('自由发挥不预选，取消重发后拒绝旧结果，待处理时不允许确认', () => {
  const run = session(false);
  const request = { mode: 'free' };
  const old = run('request', { request });
  assert.throws(() => run('confirm', answer), /取消/);
  assert.throws(() => run('request', { request }), /取消/);
  run('request', { request: null });
  const current = run('request', { request });
  assert.notEqual(old.version, current.version);
  const data = { groups: [{ ...group, title: '排版工具' }], ideas: [idea('style', '批量套用样式')] };
  assert.throws(() => run('generate', { ...data, version: old.version }), /刷新/);
  assert.throws(() => run('generate', { ...data, ideas: [idea('manual', '代选', { source: 'user' })] }), /用户输入/);
  assert.throws(() => run('generate', { ...data, ideas: [idea('chosen', '已选', { selected: true })] }), /代替用户/);
  assert.equal(run('generate', data).ideas[0].selected, false);
  assert.throws(() => run('generate', data), /请求/);
  assert.deepEqual(run('confirm', answer).scope, { ideas: [] });
});

test('必要依赖与核心冲突必须明示，禁止静默加选或在编辑时删除前置', () => {
  const run = puzzle();
  run('draft', { draft: { edits: [{ id: 'timed-lock', selected: true }, { id: 'chain', selected: false }] } });
  assert.throws(() => run('confirm', answer), /限时解锁 需要 锁链/);
  assert.equal(run().ideas[0].selected, false);
  assert.throws(() => run('draft', { draft: { edits: [{ id: 'chain', deleted: true }] } }), /限时解锁/);
  run('request', { request: { mode: 'more' } });
  run('generate', { groups: [], ideas: [idea('cloud', '云同步', { conflict: '违反明确的离线承诺' })] });
  run('draft', { draft: { edits: [{ id: 'chain', selected: true }, { id: 'cloud', selected: true }] } });
  assert.throws(() => run('confirm', answer), /阶段 2.*离线/);
  run('draft', { draft: { edits: [{ id: 'cloud', selected: false }] } });
  assert.deepEqual(run('confirm', answer).scope.ideas.at(-1).requires, ['chain', 'time']);
});

test('直接添加仅限已有分组，跳过后正式范围不含新增项和候选', () => {
  const run = session(false);
  const addition = { title: '自定义标签', groupId: 'tags' };
  assert.throws(() => run('draft', { draft: { edits: [], additions: [addition] } }), /分组已不存在/);
  run('request', { request: { mode: 'free' } });
  const initial = run('generate', { groups: [{ id: 'tags', title: '标签管理' }],
    ideas: [idea('color', '标签颜色', { groupId: 'tags' })] });
  assert.throws(() => run('draft', { draft: { edits: [], additions: [{ title: addition.title }] } }), /groupId/);
  assert.throws(() => run('draft', { draft: { edits: [], additions: [{ ...addition, groupId: 'lost' }] } }), /分组已不存在/);
  const board = run('draft', { draft: { edits: [], additions: [addition] } });
  const added = board.ideas.at(-1);
  assert.deepEqual(board.groups, initial.groups);
  assert.equal(added.groupId, addition.groupId);
  assert.equal(added.source, 'user');
  assert.equal(added.selected, true);
  assert.throws(() => run('draft', { draft: { edits: [{ id: added.id, title: '一'.repeat(61) }] } }));
  assert.throws(() => run('skip', { userMessageRef: ' ' }), /真实用户/);
  const skipped = run('skip', answer);
  assert.equal(skipped.skipped, true);
  assert.deepEqual(skipped.ideas, []);
  assert.equal(selectedIdeaText(skipped.scope.ideas), '');
  assert.deepEqual(session()('skip', answer).scope, skipped.scope);
});

test('严格拒绝旧操作、空请求、未知编号、悬空及循环引用，失败可重试', () => {
  const run = session();
  assert.throws(() => run('explore', { space: {} }), /未知/);
  assert.throws(() => run('request', { request: { mode: 'input', text: ' ' } }));
  assert.throws(() => run('request', { request: { mode: 'idea', targetId: 'unknown' } }));
  const original = run('request', { request: { mode: 'free' } });
  for (const extra of [{ requires: ['lost'] }, { parentId: 'lost' }, { parentId: 'a' },
    { requires: ['a'] }, { cost: '无' }, { moduleIds: ['orders'] }]) {
    assert.throws(() => run('generate', { groups: [group], ideas: [idea('a', '设施', extra)] }));
    assert.equal(run().version, original.version);
  }
  assert.throws(() => run('generate', { groups: [group], ideas: [
    idea('a', '设施', { requires: ['b'] }), idea('b', '扩建', { requires: ['a'] })] }), /循环/);
  assert.equal(run('generate', { groups: [group], ideas: [idea('a', '设施')] }).status, 'review');
});
