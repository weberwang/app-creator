import assert from 'node:assert/strict';
import test from 'node:test';
import { STAGE2_MONETIZATION_OPTIONS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { languagePanel } from '../../skills/app-workflow-control/scripts/runtime/stage2-languages.mjs';
import { chatReviewForm } from '../../skills/app-workflow-control/scripts/runtime/workshop-chat-form.mjs';

/** 模拟服务端已定位的当前待审快照，测试只替换与各类门禁相关的字段。 */
function review(kind, snapshot = {}, proposal = {}) {
  return chatReviewForm({ decision: 'PENDING', token: 'private-token', title: '航线规划', ...snapshot },
    { title: '本轮方案', kind, intent: 'approve', ...proposal });
}

test('模块增量的聊天确认列出差异，用户材料不能伪造表单换行', () => {
  const { form } = review('module-plan', { moduleChangeSummary: { groups: [
    { title: '待确认', items: [{ object: '失败弹窗', before: '重试', after: '重试\n或跳关' }] },
  ] } });
  assert.match(form.message, /待确认「失败弹窗」重试 → 重试 或跳关/);
});

test('普通审阅只接受本轮表单明确勾选，不向宿主下发令牌、原始 HTML 或决定参数', () => {
  const { form, submission } = review('concept', { conceptText: '支持地图寻路', reviewBodyHtml: '<p>html</p>' },
    { stageId: 'commercial-initiation' });
  assert.equal(form.mode, 'form');
  assert.match(form.message, /商业立项.*本轮方案.*航线规划/);
  assert.match(form.message, /支持地图寻路/);
  assert.doesNotMatch(JSON.stringify(form), /private-token|<p>|APPROVED/);
  assert.equal(form.requestedSchema.properties.confirm.default, false);
  assert.deepEqual(form.requestedSchema.required, ['confirm']);
  assert.deepEqual(submission({ confirm: true }), { decision: 'APPROVED' });
  for (const bad of [null, [], {}, { confirm: false }, { confirm: 'true' }, { confirm: 1 }, Object.create({ confirm: true }),
    { confirm: true, decision: 'APPROVED' }, { confirm: true, token: 'replacement' }, { confirm: true, feedback: '改稿' },
    { confirm: true, selectedId: 'extra' }, { confirm: true, exportRef: {} }, { confirm: true, changes: [] }]) {
    assert.throws(() => submission(bad), /表单|勾选/);
  }
  assert.throws(() => review('concept', {}, { intent: 'cancel' }), /确认或退回/);
  assert.throws(() => review('concept', {}, { feedback: '删除步骤' }), /同时批准/);
});

test('有选择题时聊天确认须回原卡，退回只携带文字意见', () => {
  const choiceGroups = [{ id: 'q1', title: '路线', multiple: false,
    options: [{ id: 'o1', label: '直达', recommended: true }, { id: 'o2', label: '沿海' }] }];
  for (const kind of ['concept', 'prd-positioning', 'technical-plan']) {
    const approval = review(kind, { choiceGroups });
    assert.match(approval.cardRequired, /原卡.*选择/);
    assert.equal(approval.form, undefined);
    assert.equal(approval.submission, undefined);
    const { submission } = review(kind, { choiceGroups }, { intent: 'revise' });
    const answer = { confirm: true, feedback: '补充中转方案' };
    assert.deepEqual(submission(answer), { decision: 'REJECTED', feedback: answer.feedback });
    assert.throws(() => submission({ ...answer, choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] }), /字段/);
  }
});

test('返工只采用宿主实际提交的反馈，模型预填空缺、伪造决定和删除凭据均不能提交', () => {
  const { form, submission } = review('critical-decisions', {}, { intent: 'revise', feedback: '初稿建议' });
  assert.match(form.message, /退回修改/);
  assert.equal(form.requestedSchema.properties.feedback.default, '初稿建议');
  assert.deepEqual(submission({ confirm: true, feedback: '  保留地图  ' }), { decision: 'REJECTED', feedback: '保留地图' });
  for (const feedback of [undefined, null, [], '', '  ', '字'.repeat(4001), '删除「名称」[global-entity:name]']) {
    assert.throws(() => submission({ confirm: true, feedback }), /修改意见|删除操作/);
  }
  assert.throws(() => submission({ confirm: true }), /修改意见/);
  assert.throws(() => submission({ confirm: true, decision: 'APPROVED', feedback: '批准' }), /字段/);
});

test('游戏聊天确认必须显式选定屏幕方向，非游戏不能夹带方向', () => {
  const options = STAGE2_MONETIZATION_OPTIONS;
  const { form, submission } = review('monetization', { options, ...languagePanel(undefined, 'phaser') });
  assert.equal(form.requestedSchema.properties.orientation.default, undefined);
  assert.match(form.requestedSchema.properties.orientation.description, /1080×1920.*1920×1080/);
  const answer = { confirm: true, selectedId: 'none', languages: 'en', defaultLanguage: 'en', allowLanguageSwitch: false };
  assert.throws(() => submission(answer), /屏幕朝向/);
  assert.throws(() => submission({ ...answer, orientation: 'both' }), /屏幕朝向/);
  assert.equal(submission({ ...answer, orientation: 'portrait' }).selectionDetails.orientation, 'portrait');
  assert.throws(() => review('monetization', { options, ...languagePanel() }, { selectionDetails: { orientation: 'portrait' } }), /屏幕朝向/);
});

test('代理提交必须明确给出各项选择，不代填语言或方向，也不能用文字意见触发删除', () => {
  const panel = { options: STAGE2_MONETIZATION_OPTIONS, ...languagePanel(undefined, 'phaser') };
  const selectionDetails = { languages: ['en'], defaultLanguage: 'en', allowLanguageSwitch: false, orientation: 'portrait' };
  const input = { delegated: true, selectedId: 'none', selectionDetails };
  assert.deepEqual(review('monetization', panel, input).delegatedSubmission,
    { decision: 'APPROVED', selectedId: 'none', selectionDetails });
  for (const key of Object.keys(selectionDetails)) {
    const partial = { ...selectionDetails };
    delete partial[key];
    assert.throws(() => review('monetization', panel, { ...input, selectionDetails: partial }), /缺失|无效/);
  }
  assert.throws(() => review('concept', {}, { delegated: true, intent: 'revise', feedback: '删除「名称」[global-entity:name]' }), /删除操作/);
});

test('盈利模式与多语言取自有效答复，保留项目扩展语言并禁止跨候选、重复和默认语言缺失', () => {
  const options = STAGE2_MONETIZATION_OPTIONS;
  const panel = languagePanel({ languages: ['zh-CN', 'fr'], defaultLanguage: 'fr' });
  const { form, submission } = review('monetization', { options, ...panel },
    { selectedId: 'iap', selectionDetails: { languages: ['en'], defaultLanguage: 'en' } });
  assert.equal(form.requestedSchema.properties.selectedId.default, 'iap');
  assert.match(form.requestedSchema.properties.selectedId.description, /内购/);
  assert.equal(form.requestedSchema.properties.languages.default, 'en');
  assert.equal(form.requestedSchema.properties.allowLanguageSwitch.default, false);
  const answer = { confirm: true, selectedId: 'ads', languages: 'zh-CN， fr', defaultLanguage: 'fr', allowLanguageSwitch: false };
  assert.deepEqual(submission(answer), { decision: 'APPROVED', selectedId: 'ads', selectionDetails: panel.languageDefaults });
  for (const bad of [{ selectedId: 'other' }, { languages: 'fr,fr' }, { languages: 'en' }, { languages: 'fr,it' },
    { defaultLanguage: '' }, { languages: ['fr'] }, { languages: undefined }]) {
    assert.throws(() => submission({ ...answer, ...bad }));
  }
  assert.throws(() => submission({ confirm: true }), /盈利模式/);
  const server = review('monetization', { options });
  assert.deepEqual(server.submission({ confirm: true, selectedId: 'none' }), { decision: 'APPROVED', selectedId: 'none' });
  assert.throws(() => server.submission(answer), /字段/);
});

test('聊天表单说明设备语言回退，用户可以明确关闭预选的手动切换，单语言不能开启', () => {
  const options = STAGE2_MONETIZATION_OPTIONS;
  const panel = languagePanel({ languages: ['en', 'ja'], defaultLanguage: 'en', allowLanguageSwitch: true });
  const { form, submission } = review('monetization', { options, ...panel });
  const { required, properties } = form.requestedSchema;
  assert.match(properties.defaultLanguage.description, /设备语言.*英语/);
  assert.match(properties.allowLanguageSwitch.description, /设置/);
  assert.equal(properties.allowLanguageSwitch.default, true);
  assert.ok(required.includes('allowLanguageSwitch'));
  const answer = { confirm: true, selectedId: 'none', languages: 'en,ja', defaultLanguage: 'ja' };
  assert.throws(() => submission(answer), /手动切换/);
  assert.throws(() => submission({ ...answer, allowLanguageSwitch: 'false' }), /手动切换/);
  assert.throws(() => submission({ ...answer, languages: 'ja', allowLanguageSwitch: true }));
  assert.deepEqual(submission({ ...answer, allowLanguageSwitch: false }).selectionDetails,
    { languages: ['en', 'ja'], defaultLanguage: 'ja', allowLanguageSwitch: false });
  const single = { languages: ['en'], defaultLanguage: 'en' };
  const reduced = review('monetization', { options, ...panel }, { selectionDetails: single });
  assert.equal(reduced.form.requestedSchema.properties.allowLanguageSwitch.default, false);
  assert.throws(() => review('monetization', { options, ...panel },
    { selectionDetails: { ...single, allowLanguageSwitch: true } }), /手动切换/);
});

test('技术方案明确展示已保存路线、备注及实际动作，同步请求沿用原版本且不接受改选', () => {
  const selectionDetails = { technicalRoutes: [{ targetId: 'cache', optionId: 'disk', note: '允许离线' },
    { targetId: 'sync', optionId: 'custom', customText: '仅手动同步' }] };
  const saved = { reviewKind: 'technical-plan', routeDraftVersion: 3, selectionDetails, routeSyncRequired: ['sync'],
    technicalRoutes: [{ id: 'cache', title: '缓存', options: [{ id: 'disk', title: '本地', description: '磁盘缓存' }] },
      { id: 'sync', title: '同步', options: [] }] };
  const { form, submission } = review('technical-plan', saved);
  for (const word of ['确认以下路线并授权自动同步相关章节', '第 3 版', '磁盘缓存', '允许离线', '仅手动同步']) assert.ok(form.message.includes(word));
  assert.match(form.requestedSchema.properties.confirm.title, /授权自动同步相关章节.*校验一致后直接继续/u);
  assert.deepEqual(submission({ confirm: true }), { decision: 'APPROVED', selectionDetails, routeDraftVersion: 3 });
  assert.throws(() => submission({ confirm: true, selectionDetails }), /字段/);
  assert.throws(() => submission({ confirm: true, routeDraftVersion: 4 }), /字段/);
  assert.throws(() => review('technical-plan', saved, { selectionDetails }), /选择/);
  const revise = review('technical-plan', saved, { intent: 'revise' });
  assert.deepEqual(revise.submission({ confirm: true, feedback: '补充时序' }),
    { decision: 'REJECTED', selectionDetails, routeDraftVersion: 3, feedback: '补充时序' });
  assert.match(review('technical-plan', { ...saved, routeSyncRequired: [] }).form.message, /写入正文/);
  assert.throws(() => review('technical-plan', { ...saved, routeDraftVersion: undefined }), /保存/);
});

test('视觉方向表单只确认一份推荐，不接收换稿或自定义改写', () => {
  const style = { presets: [{ id: 'paper', label: '纸面' }], recommendedId: 'paper',
    presentations: [{ id: 'feed', label: '信息流' }], recommendedPresentationId: 'feed', presentationReason: '按时间浏览' };
  const { form, submission } = review('global-style', style);
  assert.deepEqual(Object.keys(form.requestedSchema.properties), ['confirm']);
  assert.match(form.message, /纸面.*信息流.*按时间浏览/su);
  assert.deepEqual(submission({ confirm: true }), { decision: 'APPROVED', selectedId: 'paper' });
  assert.throws(() => review('global-style', style, { selectedId: 'paper:feed:warm' }), /只能确认/);
  assert.throws(() => submission({ confirm: true, paletteId: 'warm' }), /字段/);
  assert.ok(review('global-style', { ...style, referenceResearch: { missing: ['理由'] } }).cardRequired);
  for (const base of [style, {}]) {
    const custom = { ...base, presets: [], recommendedId: 'custom', customDirectionDraft: '岩画' };
    const result = review('global-style', custom);
    assert.match(result.form.message, /岩画/);
    assert.throws(() => review('global-style', custom, { selectionDetails: { customDirection: '剪纸' } }), /只能确认/);
    assert.throws(() => result.submission({ confirm: true, customDirection: '剪纸' }), /字段/);
    assert.deepEqual(result.submission({ confirm: true }), { decision: 'APPROVED', selectedId: 'custom', selectionDetails: { customDirection: '岩画' } });
    assert.deepEqual(review('global-style', custom, { intent: 'revise' }).submission({ confirm: true, feedback: '换成剪纸' }),
      { decision: 'REJECTED', feedback: '换成剪纸' });
  }
});

test('批次单选保留暂缓或取消的真实 ID，普通整卡按各阶段限定范围确认', () => {
  const items = [{ id: 'approve', title: '本批制作' }, { id: 'defer', title: '暂缓' }, { id: 'cancel', title: '取消' }];
  const { submission, form } = review('content-plan', { items, mode: 'select-one' }, { selectedId: 'approve' });
  assert.match(form.requestedSchema.properties.selectedId.description, /暂缓/);
  assert.throws(() => submission({ confirm: true }), /选择/);
  assert.throws(() => submission({ confirm: true, selectedId: 'skip' }), /选择/);
  assert.deepEqual(submission({ confirm: true, selectedId: 'defer' }), { decision: 'APPROVED', selectedId: 'defer' });
  for (const kind of ['prd-release-scope', 'gdd-positioning', 'technical-plan', 'foundation-review', 'native-handoff',
    'cross-module-review', 'version-scope', 'release-candidate']) {
    assert.deepEqual(review(kind).submission({ confirm: true }), { decision: 'APPROVED' });
  }
  assert.match(review('version-scope').form.message, /结束内容扩展/);
  assert.match(review('release-candidate').form.message, /不授权导出、上传或发布/);
  const module = review('module-plan', { items: [{ id: 'module-design-diagram', title: '方案图', hasImage: true }] });
  assert.match(module.form.message, /独立实体决定/);
});

test('实物和体验门禁只能回原卡批准，仍可文字返工，独立实体及删除草稿不得走普通决定', () => {
  for (const [kind, snapshot] of [
    ['core-loop'], ['prd-release-scope', { prototypeRef: {} }], ['global-style-sketches'], ['global-visual-baseline'],
    ['display-plan'], ['formal-design'], ['layout'], ['asset-review'], ['frame-animation'], ['runtime-acceptance'],
    ['final-acceptance'], ['integration-review', { comparison: {} }], ['foundation-review', { items: [{ hasModel: true }] }],
    ['cross-module-review', { items: [{ hasMedia: true }] }], ['release-candidate', { items: [{ hasImage: true }] }],
  ]) {
    assert.ok(review(kind, snapshot).cardRequired, kind);
    const revise = review(kind, snapshot, { intent: 'revise' });
    assert.deepEqual(revise.submission({ confirm: true, feedback: '请调整' }), { decision: 'REJECTED', feedback: '请调整' });
  }
  for (const intent of ['approve', 'revise']) {
    for (const kind of ['foundation-data', 'entity-review', 'unknown']) assert.ok(review(kind, {}, { intent }).cardRequired);
    assert.ok(review('concept', { decision: 'APPROVED' }, { intent }).cardRequired);
    assert.ok(review('technical-plan', { tabReview: { edits: [{ operation: 'delete' }] } }, { intent }).cardRequired);
  }
});
