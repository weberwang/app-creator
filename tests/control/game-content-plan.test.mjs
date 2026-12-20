import assert from 'node:assert/strict';
import test from 'node:test';
import { gameContentInventory, gameContentPlan, checkGameContentScope } from '../../skills/app-workflow-control/scripts/runtime/game-content-plan.mjs';
import { productReviewSource, GDD_FINAL_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/product-spec-review.mjs';
import { gddText, miningPlan } from './stage2-gdd-fixture.mjs';

/** 从整份产品文档读取实际可见章节，防止示例或其他章节中的表误作承诺。 */
const inventory = text => productReviewSource(GDD_FINAL_REVIEW, text, {}).inventory;
/** 增加类别时仅确定扩展方式，首批无须包含该类。 */
const equipment = '| 装备 | 待定 | 完成首个矿区后开放 |';
const later = '| 采矿模块 | 装备 | - | 配置 | - |';

test('末组核对内容与进程中的规模，只将明确承诺计为交付下限', () => {
  const gdd = gddText();
  for (const [scale, minimum] of [['至少2', 2], ['10', 10], ['预计10', 0], ['约 8', 0], ['3–5', 0], ['预计3至5', 0], ['待定', 0]]) {
    assert.deepEqual(inventory(gdd.replace('至少2', scale)).get('矿区'), { scale, minimum, unlock: '首个默认开放，采矿后解锁第二个' });
  }
  for (const value of ['0', '-1', '至少3-4', '5~3', '一个', '9007199254740992']) {
    assert.throws(() => inventory(gdd.replace('至少2', value)), /正整数/);
  }
  assert.throws(() => inventory(gdd.replace('| 内容类别', '~~~\n| 内容类别').replace('## 体验表达', '~~~\n## 体验表达')), /表头/);
  const table = gdd.slice(gdd.indexOf('| 内容类别'), gdd.indexOf('## 体验表达')).trim();
  assert.throws(() => gameContentInventory(table + '\n| 矿区 | 1 | 默认 |'), /唯一/);
  assert.throws(() => gameContentInventory(table.replace(/首个默认开放.*\|/u, '|')), /留空/);
  assert.throws(() => gameContentInventory(table + '\n\n' + table), /表头/);
});

test('阶段 3 只定义首批和扩展能力，多类别包含待定方向时也能通过', () => {
  const gdd = gddText().replace('至少2', '至少10').replace('## 体验表达', equipment + '\n\n## 体验表达').replace(/\n\n\| 装备/u, '\n| 装备');
  const catalog = inventory(gdd);
  const text = miningPlan + '\n' + later;
  const plan = gameContentPlan(text, catalog);
  assert.deepEqual([...plan.first.keys()], ['mine1']);
  assert.equal(plan.routes.get('装备').get('采矿模块'), '配置');
  assert.equal(plan.inventory.get('矿区').minimum, 10);
  assert.throws(() => gameContentPlan(miningPlan, catalog), /遗漏「装备」/);
  assert.throws(() => gameContentPlan(text.replace('mine1', 'mine1,mine1'), catalog), /重复分配/);
  assert.throws(() => gameContentPlan(text.replace('采矿模块负责', '装备模块负责'), catalog), /负责模块/);
  assert.throws(() => gameContentPlan(text.replace('## 内容扩展规划', '## 其他\n## 内容扩展规划'), catalog), /紧接/);
  assert.throws(() => gameContentPlan(text.replace('矿区 | mine1', '其他 | mine1'), catalog), /未列入 GDD/);
  assert.throws(() => gameContentPlan(text.replace('mine1', '-'), catalog), /编号无效/);
  assert.throws(() => gameContentPlan(text.replace('mine1 | 配置 | collect', '- | 配置 | -'), catalog), /首批可体验内容/);
  assert.throws(() => gameContentPlan(text.replace('## 内容扩展规划', '~~~\n## 内容扩展规划') + '\n~~~', catalog), /内容扩展规划/);
});

/** 合成业务步骤和多批次关联，生产范围文件及真实决定另由整合测试验证。 */
function definition(batches, extra = []) {
  return {
    batches: new Map(batches.map(batch => [batch.batchId, batch])),
    steps: new Map([['dig', { caseId: 'collect' }]]),
    contentOrigins: new Map(extra.map(id => [id, { path: 'scope.json' }])),
  };
}

/** 初稿只排首个矿区，未定稿的后续批次在验收后按需增补。 */
const first = { batchId: 'first', stepIds: ['dig'], transitionIds: [], contentIds: ['mine1'] };
const entry = { module: '采矿模块', category: '矿区', contentIds: ['mine2'], caseId: 'collect', unlock: '首次采矿后', description: '新矿脉' };
const second = { ...first, batchId: 'second', dependsOn: ['first'], contentIds: ['mine2'], contentPlan: [entry] };

test('固定数量禁止超量，普通数字仍允许在验收后补充', () => {
  const plan = gameContentPlan(miningPlan, inventory(gddText().replace('至少2', '固定1')));
  assert.equal(checkGameContentScope(definition([first]), plan, true).targets[0].expandable, false);
  const extended = definition([first, second], ['second']);
  assert.throws(() => checkGameContentScope(extended, plan, true), /超过固定规模/);
  const more = gameContentPlan(miningPlan, inventory(gddText().replace('至少2', '1')));
  assert.equal(checkGameContentScope(extended, more, true).targets[0].expandable, true);
});

test('最低规模只在收尾时核对，禁止在初版塞入未来内容或用追加批次覆盖旧编号', () => {
  const plan = gameContentPlan(miningPlan, inventory(gddText()));
  const base = definition([first]);
  assert.equal(checkGameContentScope(base, plan, false).targets[0].count, 1);
  assert.throws(() => checkGameContentScope(base, plan, true), /矿区 1\/2/);
  assert.equal(checkGameContentScope(base, gameContentPlan(miningPlan, inventory(gddText().replace('至少2', '预计10'))), true).targets[0].count, 1);
  assert.throws(() => checkGameContentScope(definition([{ ...first, contentIds: ['mine1', 'mine2'] }]), plan), /未列入阶段 3/);
  assert.throws(() => checkGameContentScope(definition([first, second]), plan), /上版冻结范围/);
  /** 不改变上游首批，逐一替换一项增量内容。 */
  const verify = (changes, overrides = {}) => checkGameContentScope(definition([first, { ...second, ...changes }], ['second']), { ...plan, ...overrides }, true);
  assert.equal(verify({}).targets[0].count, 2);
  assert.throws(() => verify({ contentPlan: [{ ...entry, contentIds: ['mine1'] }] }), /重复分配/);
  assert.throws(() => verify({ contentPlan: [{ ...entry, category: '道具' }] }), /超出阶段 3/);
  assert.throws(() => verify({ contentPlan: [{ ...entry, unlock: '-' }] }), /解锁条件/);
  assert.throws(() => verify({ contentPlan: [{ ...entry, caseId: 'wrong' }] }), /验收用例/);
  assert.throws(() => verify({ contentIds: ['other'] }), /contentIds/);
  assert.throws(() => verify({ dependsOn: [] }), /须依赖首批/);
  assert.throws(() => verify({}, gameContentPlan(miningPlan.replace('配置', '仅限首批'), inventory(gddText()))), /超出阶段 3/);
  assert.throws(() => verify({}, gameContentPlan(miningPlan.replace('mine1', 'mine1,more'), inventory(gddText()))), /遗漏阶段 3.*more/);
});

test('关卡跨场景复用同一个编号，验收按实际关卡与用例核对，版本规模只计一次', () => {
  const plan = gameContentPlan(miningPlan.replaceAll('矿区', '关卡'), inventory(gddText().replaceAll('矿区', '关卡')));
  const level = { ...first, levelContent: { levelIds: ['mine1'], caseId: 'collect' } };
  const hud = { ...level, batchId: 'hud' };
  /** 同一关卡的两份宿主证据不得混作两关。 */
  const check = changes => checkGameContentScope(definition([level, { ...hud, ...changes }]), plan, false);
  assert.equal(check({}).targets[0].count, 1);
  assert.throws(() => check({ levelContent: { levelIds: ['mine2'], caseId: 'collect' } }), /关卡编号/);
  assert.throws(() => check({ levelContent: { levelIds: ['mine1'], caseId: 'other' } }), /关卡验收用例/);
  assert.throws(() => check({ stepIds: [] }), /验收用例/);
});
