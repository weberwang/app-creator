import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { takeWorkshopQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import { inputWithRatings, normalizeQuality, qualitySchema, supplementQuality, workshopQualityInput } from '../../skills/app-workflow-control/scripts/runtime/workshop-scoring.mjs';

/** 构造独立候选，便于测试中只改变某个维度、版本或评分对象。 */
function item(id = '主页', scores = [2, 2, 2, 1, 1]) {
  return { id, label: id, rubric: 'ui', criteria: scores.map((score) => ({ score, reason: '核对本轮交互说明' })) };
}

/** 模拟同一场景的工坊送审数据，视觉评价全部留给卡内用户。 */
function environment() {
  const criteria = Array.from({ length: 6 }, () => ({ method: 'human', score: null, reason: '待用户核对本轮场景' }));
  criteria.push({ method: 'measured', score: null, reason: '缺少本轮各档位的帧耗时记录' });
  return { id: 'harbor', label: '港口', rubric: 'world3dEnvironment', criteria };
}

test('刷新同稿只补实测缺口，人工分和原权重保持不变', () => {
  const draft = item('home', [1, null, 1, 1, 1]);
  draft.criteria[0] = { score: 1, method: 'human', reason: '过小', evidence: '用户反馈' };
  draft.criteria[1].weight = 3;
  const current = normalizeQuality({ items: [draft], target: 8 });
  const next = item('home', [2, 2, 2, 2, 2]);
  assert.equal(supplementQuality(current, { items: [next] }), undefined);
  next.criteria[1] = { score: 2, method: 'measured', reason: '满足尺寸下限', evidence: '本轮尺寸记录' };
  const filled = normalizeQuality(supplementQuality(current, { items: [next] }));
  assert.equal(filled.target, 8);
  assert.equal(filled.items[0].criteria[0].score, 1);
  assert.equal(filled.items[0].criteria[1].weight, 3);
  assert.equal(filled.items[0].criteria[1].score, 2);
  assert.equal(filled.items[0].criteria[2].score, 1);
});

test('同稿审阅复评独立于送审，允许既有视角量表，拒绝错误键和 V0 评分', () => {
  const quality = { reassessKey: randomUUID(), items: [{ ...item(), rubric: 'gameCamera' }] };
  const args = { projectPath: 'project', workItemPath: 'work.json' };
  assert.deepEqual(takeWorkshopQuality({ ...args, quality }), { args, input: quality, sources: undefined, reviewReassessment: true });
  for (const patch of [{ review: 'stage2_review' }, { workItemPath: '@project' }, { workItemPath: '' }, { conceptText: '另送审' }]) {
    assert.throws(() => takeWorkshopQuality({ ...args, ...patch, quality }), /同稿审阅复评/);
  }
  assert.throws(() => takeWorkshopQuality({ ...args, quality, qualitySources: ['source'] }), /gameCamera/);
  assert.throws(() => takeWorkshopQuality({ ...args, quality: { ...quality, items: [{ ...item(), rubric: 'productionAnalysis' }] } }), /V0/);
  // 这里只校验标识格式，真实评分键与工作项的归属由锁内读取校验。
  for (const reassessKey of ['', '../other', 'key with space', 'key.json', null]) {
    assert.throws(() => takeWorkshopQuality({ ...args, quality: { ...quality, reassessKey } }), /reassessKey/);
  }
});

test('完整复评只更新有依据的分项，按原权重复算，缺项或更换对象均拒绝', () => {
  const draft = item('home', [1, 1, null, 1, 1]);
  draft.criteria[0].weight = 2;
  Object.assign(draft.criteria[1], { method: 'measured', evidence: '首测尺寸记录' });
  draft.criteria[2].method = 'human';
  const current = normalizeQuality({ items: [draft, item('other')], target: 9 });
  const next = item('home', [2, 2, null, null, 2]);
  Object.assign(next.criteria[1], { method: 'measured', evidence: '复测尺寸记录' });
  next.criteria[2].method = 'human';
  const input = { reassessKey: randomUUID(), items: [item('other'), next] };
  const written = workshopQualityInput(current, input);
  assert.equal('reassessKey' in written, false);
  const updated = normalizeQuality(written);
  assert.equal(updated.target, 9);
  assert.equal(updated.score, null);
  assert.deepEqual(updated.items.map(entry => entry.id), ['home', 'other']);
  assert.deepEqual(updated.items[0].criteria.map(c => c.score), [2, 2, null, 1, 2]);
  assert.equal(updated.items[0].criteria[0].weight, 2);
  assert.equal(updated.items[0].criteria[1].evidence, '复测尺寸记录');
  assert.deepEqual(updated.items[0].criteria[2], current.items[0].criteria[2]);
  for (const change of [
    items => items.shift(),
    items => { items[1].id = 'replacement'; },
    items => { items[1].label = '别的页面'; },
    items => { items[1].rubric = 'art'; },
    items => { items[1].criteria[0].weight = 1; },
    items => { delete items[1].criteria[1].evidence; },
    items => { items[1].criteria[1].method = 'ai'; },
    items => { items[1].criteria[2].method = 'ai'; },
    items => { Object.assign(items[1].criteria[2], { score: 2, evidence: '代填' }); },
  ]) {
    const invalid = structuredClone(input);
    change(invalid.items);
    assert.throws(() => workshopQualityInput(current, invalid), WorkflowError);
  }
});

test('工坊声明与技能共用 19 张五维量表和一张七维环境量表，各维度均提供 0、1、2 分描述', () => {
  const rubrics = JSON.parse(readFileSync(new URL('../../skills/app-score-to-target/references/rubrics.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(rubrics).sort(), [
    'concept', 'product', 'gameplay', 'gameCamera', 'productionAnalysis', 'architecture', 'data', 'ui', 'art', 'model', 'animation',
    'vfx', 'audio', 'level', 'world3dEnvironment', 'engineering', 'fidelity', 'integration', 'overall', 'platform',
  ].sort());
  assert.doesNotMatch(JSON.stringify(qualitySchema), /"\$ref"/);
  assert.deepEqual(qualitySchema.properties.items.items.properties.rubric.enum, Object.keys(rubrics));
  for (const [rubric, { version, label, criteria, anchors }] of Object.entries(rubrics)) {
    assert.ok(version && label.trim());
    const dimensions = rubric === 'world3dEnvironment' ? 7 : 5;
    assert.equal(criteria.length, dimensions);
    assert.equal(new Set(criteria).size, dimensions);
    assert.equal(anchors.length, dimensions);
    for (const row of anchors) assert.ok(row.length === 3 && row.every((text) => text.trim()));
    const [normalized] = normalizeQuality({ items: [dimensions === 7 ? environment() : { ...item(), rubric }] }).items;
    assert.equal(normalized.rubricVersion, version);
    assert.deepEqual(normalized.criteria.map((criterion) => criterion.label), criteria);
  }
});

test('V0 生产分析按五维独立评分，缺依据留空，修订后按同一量表复评', () => {
  const analysis = {
    id: 'productionAnalysis', label: 'V0 生产分析', rubric: 'productionAnalysis',
    criteria: [
      { score: 2, reason: '导入与预览均说明了触发条件和结果' },
      { score: 1, reason: '列出复用的解析器，未说明新增列对预览的影响' },
      { score: null, reason: '缺少导入样本原件' },
      { score: 2, reason: '先确定列定义再并行制作解析器和预览' },
      { score: 0, reason: '将批准预览方案视为导入测试通过' },
    ],
  };
  const input = { items: [analysis] };
  const pending = normalizeQuality(input);
  const { criteria } = pending.items[0];
  assert.deepEqual(criteria.map(c => c.label), ['操作与范围覆盖', '共用能力与差异', '内容来源与样本边界', '依赖与生产顺序', '审阅与验证划分']);
  assert.ok(criteria.every(c => c.method === 'ai' && c.weight === 1));
  assert.equal(pending.items[0].score, null);
  assert.equal(pending.score, null);

  analysis.criteria[2] = { score: 1, reason: '可追溯到示例表，未明确最大行数边界' };
  const baseline = normalizeQuality(input, pending);
  assert.equal(baseline.score, 6);
  analysis.criteria[4] = { score: 2, reason: '预览样式由用户确认，导入结果按样本逐列比对并记录差异' };
  const revision = normalizeQuality(input, baseline);
  assert.equal(revision.previousScore, 6);
  assert.equal(revision.score, 8);
});

test('场景环境保留六项人工分，补齐实测后按固定权重计算十分制，换稿可比较但不能继承旧分', () => {
  const scene = environment();
  const { input } = takeWorkshopQuality({ review: 'stage5_review', quality: { items: [scene], target: 8 } });
  const pending = normalizeQuality(input);
  const { criteria } = pending.items[0];
  assert.deepEqual(criteria.map(c => c.label), ['光照与主体辨识', '阴影与接地', '天空与背景', '材质与环境反射',
    '空间层次与氛围', '曝光色彩与后处理', '性能与画质适配']);
  assert.deepEqual(criteria.map(c => c.weight), [20, 15, 15, 15, 10, 10, 15]);
  const ratings = [1, 2, 2, 2, 1.5, 2].map((score, index) => ({ index, score, reason: '本轮人工反馈' }));
  const rated = normalizeQuality(inputWithRatings(pending, { id: scene.id, ratings }));
  assert.equal(rated.score, null);
  assert.equal(rated.met, 0);
  assert.throws(() => inputWithRatings(rated, { id: scene.id, ratings: [{ ...ratings[0], index: 6 }] }), WorkflowError);
  const next = environment();
  next.criteria[6] = { score: 1, method: 'measured', reason: '高画质超预算', evidence: '港口帧耗时记录第 3 行' };
  const filled = normalizeQuality(supplementQuality(rated, { items: [next] }));
  assert.equal(filled.score, 8);
  assert.equal(filled.met, 1);
  assert.deepEqual(filled.items[0].criteria.slice(0, 6), rated.items[0].criteria.slice(0, 6));
  const revision = normalizeQuality({ items: [next] }, filled);
  assert.equal(revision.score, null);
  assert.equal('previousScore' in revision, false);
  const improved = normalizeQuality(inputWithRatings(revision, { id: scene.id, ratings: ratings.map(r => ({ ...r, score: 2 })) }), filled);
  assert.equal(improved.previousScore, 8);
  assert.equal(improved.score, 9.25);
});

test('场景环境拒绝项数错误、擅改权重、代填人工分或缺证据的实测分', () => {
  for (const count of [5, 6, 8]) {
    const scene = environment();
    scene.criteria = [...scene.criteria, scene.criteria[6]].slice(0, count);
    assert.throws(() => normalizeQuality({ items: [scene] }), WorkflowError);
  }
  assert.throws(() => normalizeQuality({ items: [item('home', [1, 1, 1, 1, 1, 1, 1])] }), WorkflowError);
  for (const [index, patch] of [
    [0, { method: 'ai' }], [5, { method: 'measured' }], [6, { method: 'human' }], [6, { method: 'ai' }],
    [0, { weight: 1 }], [6, { weight: 99 }], [6, { score: 0 }], [2, { score: 2, evidence: '声称已人工确认' }],
  ]) {
    const scene = environment();
    Object.assign(scene.criteria[index], patch);
    assert.throws(() => takeWorkshopQuality({ review: 'stage5_review', quality: { items: [scene] } }), WorkflowError);
  }
});

test('保留评分依据和建议，完成对象按原始分逐项比较，平均分不能抵消低分', () => {
  const high = item('page:account', [2, 2, 2, 2, 2]);
  const low = item('page-profile', [2, 2, 1.9999, 1, 1]);
  high.suggestions = ['保留键盘导航'];
  high.criteria[0] = { score: 2, method: 'measured', reason: '全部通过', evidence: '测试记录第 8 行' };
  high.criteria[1] = { score: 2, method: 'human', reason: '用户确认', evidence: '本轮反馈中确认入口清晰' };
  const result = normalizeQuality({ items: [high, low], target: 8 });
  assert.equal(result.total, 2);
  assert.equal(result.scored, 2);
  assert.equal(result.met, 1);
  assert.equal(result.target, 8);
  assert.ok(result.minimum < 8 && result.minimum > 7.999);
  assert.equal(result.score, (10 + result.minimum) / 2);
  assert.equal(result.items[0].status, 'scored');
  assert.equal(result.items[0].criteria[0].evidence, high.criteria[0].evidence);
  assert.equal(result.items[0].criteria[1].method, 'human');
  assert.deepEqual(result.items[0].suggestions, high.suggestions);
  assert.equal(result.items[1].criteria[0].method, 'ai');
  assert.equal(result.items[1].criteria[0].weight, 1);
  assert.equal('label' in low.criteria[0], false);
  assert.equal('previousScore' in result, false);
});

test('待人工判断的维度不推断分数，保留分母、已评分项和零分目标', () => {
  const pending = item();
  pending.criteria[2] = { method: 'human', score: null, reason: '待用户核对视觉反馈' };
  const zero = item('dialog', [0, 0, 0, 0, 0]);
  const previous = normalizeQuality({ items: [item(), zero] });
  const result = normalizeQuality({ items: [pending, zero], target: 0 }, previous);
  assert.equal(result.total, 2);
  assert.equal(result.scored, 1);
  assert.equal(result.met, 1);
  assert.equal(result.items[0].status, 'pending');
  assert.equal(result.items[0].score, null);
  assert.equal(result.items[0].criteria[2].score, null);
  assert.equal(result.items[1].previousScore, 0);
  assert.equal(result.score, null);
  assert.equal(result.minimum, null);
  assert.equal('previousScore' in result.items[0], false);
  assert.equal('previousScore' in result, false);
  const next = normalizeQuality({ items: [item(), zero] }, result);
  assert.equal('previousScore' in next, false);
  assert.equal('previousScore' in next.items[0], false);
  assert.equal('met' in next, false);
  assert.equal('target' in next, false);
});

test('加权分以所有正权重之和归一化，极端但有限的权重仍得到有限分', () => {
  const weighted = item('v1', [0, 2, 2, 2, 2]);
  weighted.criteria[0].weight = 2.5;
  assert.equal(normalizeQuality({ items: [weighted] }).score, 40 / 6.5);
  for (const weight of [Number.MAX_VALUE, Number.MIN_VALUE]) {
    for (const criterion of weighted.criteria) criterion.weight = weight;
    assert.equal(normalizeQuality({ items: [weighted] }).score, 8);
  }
});

test('按稳定 ID 比较相邻候选，替换、增删、版本、维度或权重变化时不报不可比的历史分', () => {
  const before = normalizeQuality({ items: [item('a'), item('b', [1, 1, 1, 1, 1])] });
  // 即使已存总分被改写，比较仍须从原始维度计算。
  before.score = 10;
  before.items[0].score = 10;
  const current = { items: [item('b'), item('a')] };
  const result = normalizeQuality(current, before);
  assert.deepEqual(result.items.map(({ previousScore }) => previousScore), [5, 8]);
  assert.equal(result.previousScore, 6.5);
  assert.equal('previousScore' in normalizeQuality({ items: [item('a')] }, before), false);
  const more = normalizeQuality({ items: [...current.items, item('c')] }, before);
  assert.equal('previousScore' in more, false);
  assert.equal('previousScore' in more.items[2], false);
  for (const change of [
    (entry) => { entry.id = 'c'; },
    (entry) => { entry.rubric = 'data'; },
    (entry) => { entry.rubricVersion += 1; },
    (entry) => { entry.criteria.reverse(); },
    (entry) => { entry.criteria[0].weight = 3; },
    (entry) => { entry.criteria.pop(); },
  ]) {
    const previous = structuredClone(before);
    change(previous.items[0]);
    const next = normalizeQuality(current, previous);
    assert.equal(next.items[0].previousScore, 5);
    assert.equal('previousScore' in next.items[1], false);
    assert.equal('previousScore' in next, false);
  }
});

test('缺项、重复对象、无效目标、未声明字段和超限输入均以工作流错误拒绝', () => {
  for (const input of [
    null, {}, { items: [] }, { items: [item(), item()] }, { items: [item('../a')] },
    { items: [item('a'.repeat(97))] }, { items: [item('a', [1, 1, 1, 1])] },
    { items: [item('a', [1, 1, 1, 1, 1, 1])] }, { items: [{ ...item(), label: ' ' }] },
    { items: [{ ...item(), rubric: 'constructor' }] }, { items: [{ ...item(), suggestions: [''] }] },
    { items: [{ ...item(), score: 10 }] }, { items: [item()], score: 10 },
    { items: Array.from({ length: 65 }, (_, i) => item(String(i))) },
    ...[-1, 11, NaN, Infinity, null, '8'].map((target) => ({ items: [item()], target })),
  ]) assert.throws(() => normalizeQuality(input), WorkflowError);
  const items = Array.from({ length: 20 }, (_, i) => item(String(i)));
  for (const entry of items) for (const criterion of entry.criteria) criterion.reason = '测'.repeat(500);
  assert.throws(() => normalizeQuality({ items }), /128 KiB/);
});

test('拒绝无依据的人工和实测分、空理由、伪造维度、非法数值及内嵌证据', () => {
  for (const patch of [
    { method: 'human' }, { method: 'measured' }, { method: 'human', evidence: ' ' },
    { method: 'manual' }, { reason: '' }, { reason: ' ' }, { reason: '多'.repeat(501) },
    { evidence: 'data:image/jpeg;base64,AA==' }, { evidence: '\0' }, { label: '自定义' },
    ...[-1, 2.1, NaN, Infinity, '2', undefined].map((score) => ({ score })),
    ...[-1, 0, NaN, Infinity, '1', null].map((weight) => ({ weight })),
  ]) {
    const entry = item();
    Object.assign(entry.criteria[0], patch);
    assert.throws(() => normalizeQuality({ items: [entry] }), WorkflowError);
  }
});
