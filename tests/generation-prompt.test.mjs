import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkGenerationSize, visibleTextBlock, prepareGenerationPrompt, validateGenerationPromptProjection, needsAdCopyCheck } from '../skills/app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { assessDesignSize, mapDesignRect } from '../skills/app-domain-toolkit/scripts/visual/design-size.mjs';
import { GLOBAL_VISUAL_CONSISTENCY_PROMPT, validateGlobalVisualGenerationRecord } from '../skills/app-domain-toolkit/scripts/visual/global-visual-consistency-contract.mjs';
import { readAppVisualSource } from '../skills/app-workflow-control/scripts/runtime/app-visual-source.mjs';
import { syntheticDesignPng } from './control/visual-image-fixture.mjs';
import { installSkills, STACKS } from '../packages/installer/install-project-skills.mjs';

/** 纯文字与输出格式测试使用无交互的海报，独立检验清单规则。 */
function poster() {
  return {
    artifact: { kind: '任务海报', purpose: '帮助用户辨认当前任务' }, mode: 'explore',
    sections: [
      { id: 'context', origin: 'fact', text: '使用者需要快速识别待处理内容。', basis: 'private-product-path.json' },
      { id: 'hierarchy', origin: 'decision', text: '突出当前任务，次要信息通过字阶和分组区分。', basis: '任务优先级' },
    ],
    requiredVisibleText: ['准备材料'],
    references: [{ id: 'logo-ref', role: '身份', purpose: '保留品牌图标身份', ref: 'private/ref.png' }],
    preserve: ['品牌图标身份'], allowedChanges: ['海报布局'], avoid: ['虚构数据'],
    output: { format: 'PNG', transparentBackground: false },
  };
}

/** 将静态内容也登记到当前状态，确保其可见文字不能被奖励按钮借用。 */
function bindText(input, section, indexes) {
  const visibleText = indexes.map(index => input.requiredVisibleText[index]);
  const accessibleName = visibleText.join('，');
  Object.assign(section, { visibleTextIndexes: indexes, accessibleName });
  input.controlSpecs.push({ id: section.id, stateId: input.stateId, interactive: false, accessibleName,
    semantic: { action: 'display', object: section.id }, presentation: { icons: [], visibleText, stateFeedback: 'none' } });
}

/** 构建当前任务页面，供准备、投影和真实来源读取复用。 */
function sample(labels = ['准备材料']) {
  const input = poster();
  input.artifact.kind = 'App 页面效果图';
  input.allowedChanges = ['页面布局'];
  input.stateId = 'tasks';
  input.controlSpecs = [];
  input.requiredVisibleText = labels;
  bindText(input, input.sections[1], labels.map((_, index) => index));
  return input;
}

/** 写入合成引用并记录摘要，不代表实际生成或人工确认。 */
function writeRef(repo, path, content) {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(JSON.stringify(content));
  writeFileSync(join(repo, path), data);
  return { path, sha256: createHash('sha256').update(data).digest('hex') };
}

test('画面只接受正式方案文案，开发记录和各语言的正常业务用语不受影响', () => {
  const value = poster();
  value.sections[0].basis = 'mock/api.json';
  value.requiredVisibleText = ['模拟经营', '查看操作演示', 'Mockingbird', 'Todo listo', '还没有订单'];
  const { issues, prompt } = prepareGenerationPrompt(value);
  assert.deepEqual(issues, []);
  assert.match(prompt, /正式方案文案/);
  assert.ok(!prompt.includes(value.sections[0].basis));
  for (const text of ['奖励（ＭＯＣＫ）', 'MockData', 'MOCK-UP', 'demo', 'Placeholder', 'Lorem ipsum', '示例数据', '标题占位文案',
    '奖励（模拟）', '【演示】订单', '余额 [占位]', '模拟接口返回成功', 'TODO: 补充标题']) {
    value.requiredVisibleText = ['领取奖励', text];
    const prepared = prepareGenerationPrompt(value);
    assert.ok(prepared.issues.some(issue => /requiredVisibleText\[1\].*正式方案文案/.test(issue)), text);
    assert.ok(validateGenerationPromptProjection(value, prepared.prompt).some(issue => issue.includes('正式方案文案')));
  }
});

test('投影保留实际内容与参考作用，内部来源不进入画面，不伪称已发送', () => {
  const result = prepareGenerationPrompt(sample());
  assert.deepEqual(result.issues, []);
  for (const fragment of ['待处理内容', '字阶和分组', '准确文字：["准备材料"]', '参考图1（身份）：保留品牌图标身份', '输出格式：PNG']) assert.ok(result.prompt.includes(fragment));
  for (const hidden of ['private-product-path', 'private/ref.png', 'logo-ref']) assert.equal(result.prompt.includes(hidden), false);
  assert.deepEqual(Object.keys(result).sort(), ['issues', 'prompt']);
  assert.deepEqual(validateGenerationPromptProjection(sample(), result.prompt), []);
  assert.ok(validateGenerationPromptProjection(sample(), result.prompt.replace('准备材料', '其他内容')).some((issue) => issue.includes('准备材料')));
  assert.ok(validateGenerationPromptProjection(sample(), result.prompt.replace('保留品牌图标身份', '沿用参考')).some((issue) => issue.includes('参考作用')));
});

/** 设计稿需要布局引导，单独素材和局部改图不应收到重排指令。 */
test('界面探索先去重复图注再收紧底板，保持准确文案清单', () => {
  const value = sample(['购买', '120']);
  const { prompt, issues } = prepareGenerationPrompt(value);
  assert.deepEqual(issues, []);
  assert.match(prompt, /图标已表意.*同义标题.*底板.*内边距.*面板随内容收拢/u);
  assert.match(prompt, /同组纵排按钮.*最宽图文.*同宽同高.*图文整体居中.*组内净距.*四分之一/u);
  assert.ok(prompt.endsWith(visibleTextBlock(['购买', '120'])));
  assert.deepEqual(validateGenerationPromptProjection(value, prompt), []);
  for (const kind of ['独立图标', '场景背景', '弹窗背景', '按钮底板', '单独的激励广告图标']) {
    const asset = poster();
    asset.artifact.kind = kind;
    const prepared = prepareGenerationPrompt(asset);
    assert.deepEqual(prepared.issues, []);
    // 首行会原样列出「按钮底板」等素材名，只检查其后的绘制指令。
    assert.doesNotMatch(prepared.prompt.slice(prepared.prompt.indexOf('\n')), /按钮底板|同组纵排按钮/u);
    assert.deepEqual(validateGenerationPromptProjection(asset, prepared.prompt), []);
  }
});

/** 广告按钮只承载奖励动作，正文、读屏和其他控件不共用它的可见文案。 */
function rewardInput(label) {
  const input = poster();
  input.artifact = { kind: '结算弹窗', purpose: '展示本次奖励' };
  input.allowedChanges = ['奖励布局'];
  input.stateId = 'done';
  const accessibleName = '观看激励广告，领取奖励';
  input.controlSpecs = [{ id: 'reward', stateId: input.stateId, condition: 'ad', accessibleName,
    semantic: { action: 'claim', object: 'reward' },
    presentation: { icons: ['观看广告'], visibleText: [label], stateFeedback: 'press' } }];
  input.sections = [{ id: 'reward', origin: 'decision', text: '结算按钮内激励广告图标紧邻奖励。', accessibleName,
    iconMeaning: '观看广告', visibleTextIndexes: [0], basis: '读屏时说看广告领取奖励' }];
  input.requiredVisibleText = [label];
  return input;
}

/** 复现机甲弹窗的装饰光混入常态按钮，并覆盖实际发送时删规则、另加正向要求。 */
test('交互控件区分常态高光、主体反光和有触发条件的短时反馈', () => {
  const input = rewardInput('领取');
  const section = input.sections[0];
  const base = section.text;
  for (const request of ['金黄色切角立体按钮，深橙厚底边和明亮高光。', '整圈亮边', '关闭按钮带常驻外发光', '禁止白色亮斑，但加上强高光']) {
    section.text = base + request;
    assert.match(prepareGenerationPrompt(input).issues.join(), /控件 reward 含常态强光/u, request);
  }
  input.artifact.purpose = '机甲金属装甲保留明亮高光，主按钮低反射。';
  section.text = base + '按钮可用局部亮边。按下瞬间短暂出现明亮高光。金属按钮面向主光的倒角有小块明亮高光。';
  input.avoid.push('按钮整圈亮边');
  for (const mode of ['explore', 'edit']) {
    input.mode = mode;
    input.references[0].role = 'source-target';
    input.allowedChanges = ['去掉按钮白色亮斑、常驻外发光和明亮高光。'];
    const { issues, prompt } = prepareGenerationPrompt(input);
    assert.deepEqual(issues, []);
    assert.deepEqual(validateGenerationPromptProjection(input, prompt), []);
    assert.match(prompt, /控件常态保持低反射/u);
    assert.match(validateGenerationPromptProjection(input, prompt.replace('控件常态保持低反射', '')).join(), /遗漏控件常态高光/u);
    assert.match(validateGenerationPromptProjection(input, '按钮常驻外发光。\n' + prompt).join(), /常态强光/u);
    assert.match(validateGenerationPromptProjection(input, '按钮整圈亮边。\n' + prompt).join(), /常态强光/u);
  }
  input.mode = 'reproduce';
  assert.doesNotMatch(prepareGenerationPrompt(input).prompt, /控件常态保持低反射/u);
  assert.doesNotMatch(prepareGenerationPrompt(poster()).prompt, /控件常态保持低反射/u);
});

/** 用途写了画幅时要求结构化声明，避免后验检查没有对照值。 */
test('界面画幅必须与 output 对应，比分和参考图不作为目标', () => {
  const input = rewardInput('领取');
  input.artifact.purpose = '单张9:16满版游戏画面。';
  assert.match(prepareGenerationPrompt(input).issues.join(), /output.aspectRatio/);
  input.output = { aspectRatio: '3:4' };
  assert.match(prepareGenerationPrompt(input).issues.join(), /9:16/);
  input.output = { width: 936, height: 1664 };
  input.references[0].purpose = '参考图为3:4竖屏构图。';
  input.sections[0].text += '角色在比分 3:4 时出现。';
  const { issues, prompt } = prepareGenerationPrompt(input);
  assert.deepEqual(issues, []);
  assert.deepEqual(validateGenerationPromptProjection(input, prompt), []);
  assert.match(validateGenerationPromptProjection(input, '输出比例为3:4。\n' + prompt).join(), /3:4/);
  input.sections[0].text += '目标视口：3:4。';
  assert.match(prepareGenerationPrompt(input).issues.join(), /3:4/);
});

/** 单张图没有正式点位，也须在准备与交稿时核对每个控件的状态和归属。 */
test('页面、独立按钮和通用单图中的控件均须绑定当前状态', () => {
  for (const [kind, mode] of [['App 页面', 'explore'], ['独立按钮', 'edit'], ['结算弹窗', 'reproduce']]) {
    const input = poster();
    input.artifact.kind = kind;
    input.mode = mode;
    input.references[0].role = 'source-target';
    const { prompt, issues } = prepareGenerationPrompt(input);
    assert.match(issues.join(), /controlSpecs/, kind);
    assert.match(validateGenerationPromptProjection(input, prompt).join(), /controlSpecs/, kind);
  }
  for (const section of [{ text: '底部放一个领取按钮。' }, { iconMeaning: '背包', visibleTextIndexes: [] }]) {
    const input = poster();
    input.artifact.kind = '单张效果图';
    Object.assign(input.sections[1], section);
    assert.match(prepareGenerationPrompt(input).issues.join(), /controlSpecs/);
  }
  const input = rewardInput('领取');
  delete input.stateId;
  assert.match(prepareGenerationPrompt(input).issues.join(), /stateId/);
  input.stateId = 'done';
  input.controlSpecs[0].stateId = 'failed';
  assert.match(prepareGenerationPrompt(input).issues.join(), /不属于当前状态/);
  input.controlSpecs = [];
  assert.match(prepareGenerationPrompt(input).issues.join(), /controlSpecs/);
  // 无字按钮仍是控件，不能因可见清单为空而跳过校验。
  input.artifact.kind = '奖励背景图';
  input.requiredVisibleText = [];
  input.sections = [{ id: 'back', origin: 'decision', text: '左上角绘制返回按钮。' }];
  assert.match(prepareGenerationPrompt(input).issues.join(), /controlSpecs/);
  input.sections[0].text = '仅保留全屏渐变色。';
  const pure = prepareGenerationPrompt(input);
  assert.deepEqual(pure.issues, []);
  assert.deepEqual(validateGenerationPromptProjection(input, pure.prompt), []);
  assert.match(validateGenerationPromptProjection(input, '左上角绘制返回按钮。\n' + pure.prompt).join(), /controlSpecs/);
  const page = sample();
  const actual = '右下角另加激励广告图标。\n' + prepareGenerationPrompt(page).prompt;
  assert.match(validateGenerationPromptProjection(page, actual).join(), /condition 为 ad/);
});

/** 声明和实际制图一致时，也要拒绝把广告条件写进按钮或画成普通播放键。 */
test('领取按钮只显示激励广告图标与动作，完整观看条件留在读屏名中', () => {
  const input = rewardInput('领取');
  const [section] = input.sections;
  const [spec] = input.controlSpecs;
  const { prompt, issues } = prepareGenerationPrompt(input);
  assert.deepEqual(issues, []);
  assert.deepEqual(validateGenerationPromptProjection(input, prompt), []);
  assert.match(prompt, /激励广告图标/);
  assert.ok(prompt.endsWith(visibleTextBlock(['领取'])));
  assert.ok(!prompt.includes(section.accessibleName));
  input.requiredVisibleText[0] = spec.presentation.visibleText[0] = '看视频领取';
  assert.match(prepareGenerationPrompt(input).issues.join(), /重复图标含义/);
  input.requiredVisibleText[0] = spec.presentation.visibleText[0] = '领取';
  section.text = '结算按钮内普通播放键紧邻奖励。';
  spec.presentation.icons = [section.iconMeaning = '普通播放键'];
  const bad = prepareGenerationPrompt(input);
  for (const result of [bad.issues, validateGenerationPromptProjection(input, bad.prompt)]) {
    assert.match(result.join(), /普通播放键不能表示广告条件/);
  }
});

/** 模拟从已冻结的奖励点位收到的单控件规格。真实可见值和读屏值分别由制图方登记。 */
function multiplierInput(value = 2) {
  const input = rewardInput('x' + value);
  input.controlSpecs = [{ id: 'reward', stateId: 'done', placementId: 'done.multiple', condition: 'ad',
    semantic: { action: 'claim', object: 'coin' }, presentation: { icons: ['观看广告'], visibleText: ['x{value}'], stateFeedback: 'press' },
    baseVisible: true, benefit: { type: '金币', operation: 'multiply', value },
    accessibleName: '观看激励广告，领取{multiplier}金币' }];
  Object.assign(input.sections[0], { placementId: 'done.multiple', benefitType: '金币',
    accessibleName: '观看激励广告，领取' + (value === 2 ? '双倍' : value + '倍') + '金币' });
  return input;
}

/** 读屏全文和业务身份不进入实际画面指令，其他控件可以拥有同名或相反的数值。 */
test('制图与交稿按同一控件核对已知基数的倍率、观看条件、清单和读屏', () => {
  for (const value of [2, 3]) {
    const input = multiplierInput(value);
    const { prompt, issues } = prepareGenerationPrompt(input);
    assert.deepEqual(issues, []);
    assert.deepEqual(validateGenerationPromptProjection(input, prompt), []);
    assert.ok(prompt.endsWith(visibleTextBlock(['x' + value])));
    assert.doesNotMatch(prompt, /done.multiple|领取双倍金币|领取3倍金币|读屏时说|观看激励广告/);
  }
  for (const bad of ['双倍领取', 'x3', '+200', '观看激励广告，领取双倍金币']) {
    const input = multiplierInput();
    input.requiredVisibleText[0] = bad;
    const { prompt, issues } = prepareGenerationPrompt(input);
    for (const result of [issues, validateGenerationPromptProjection(input, prompt)]) {
      assert.match(result.join(' '), /done.multiple.*reward.*实际.*期望.*x2/u);
    }
  }
  const wrong = multiplierInput(3);
  wrong.sections[0].accessibleName = '观看激励广告，领取双倍金币';
  assert.match(prepareGenerationPrompt(wrong).issues.join(), /reward.*accessibleName.*双倍.*期望.*3倍/);
  wrong.sections[0].iconMeaning = '播放';
  wrong.sections[0].benefitType = '皮肤';
  assert.match(prepareGenerationPrompt(wrong).issues.join(), /reward.*奖励类型冲突.*皮肤.*金币/);
  assert.match(prepareGenerationPrompt(wrong).issues.join(), /reward.*iconMeaning.*播放.*观看广告/);
});

test('不能借用帮助正文、另一个控件的数值或禁画说明伪造制图指令', () => {
  const input = multiplierInput();
  input.requiredVisibleText.push('双倍领取', 'x3');
  input.sections.push({ id: 'help', origin: 'fact', text: '帮助标题显示「双倍领取」。', visibleTextIndexes: [1] },
    { id: 'other', origin: 'fact', text: '另一项显示「x3」。', visibleTextIndexes: [2] });
  for (const section of input.sections.slice(1)) bindText(input, section, section.visibleTextIndexes);
  const section = input.sections[0];
  section.text = '激励广告图标配 x2，不要显示「双倍领取」。';
  const made = prepareGenerationPrompt(input);
  assert.deepEqual(made.issues, []);
  assert.deepEqual(validateGenerationPromptProjection(input, made.prompt), []);
  assert.match(validateGenerationPromptProjection(input, '按钮另加「双倍领取」。\n' + made.prompt).join(), /未归属控件/);
  assert.match(validateGenerationPromptProjection(input, '按钮另加金色 x3。\n' + made.prompt).join(), /未归属控件.*x3/);
  const swapped = made.prompt.replace('["x2","双倍领取","x3"]', '["x3","双倍领取","x2"]');
  assert.match(validateGenerationPromptProjection(input, swapped).join(), /实际提示词.*done.multiple.*reward.*实际.*x3.*期望.*x2/);
  for (const text of ['激励广告图标旁显示「双倍领取」。', '激励广告图标紧邻 x3。', '不要显示广告图标，画播放键。',
    '激励广告图标配金色 x3 文字。', '激励广告图标，观看激励广告，领取双倍金币。']) {
    section.text = text;
    assert.match(prepareGenerationPrompt(input).issues.join(), /reward.*sections.text.*期望.*x2/);
  }
  section.text = '激励广告图标配 x2。';
  section.visibleTextIndexes = [2];
  assert.match(prepareGenerationPrompt(input).issues.join(), /reward.*实际.*x3.*期望.*x2/);
  delete input.controlSpecs;
  assert.match(prepareGenerationPrompt(input).issues.join(), /controlSpecs/);
  const twenty = multiplierInput(20);
  twenty.sections[0].text = '激励广告图标配 x2。';
  assert.match(prepareGenerationPrompt(twenty).issues.join(), /未分配的文字 x2.*期望.*x20/);
  twenty.sections[0].text = '激励广告图标为 64x32，配 x20，不要绘制 x2。';
  assert.deepEqual(prepareGenerationPrompt(twenty).issues, []);
});

test('有据例外只作用于已登记的控件和原文，不能更改业务数值或借给同名按钮', () => {
  const input = multiplierInput();
  const spec = input.controlSpecs[0];
  spec.presentation.visibleText = ['双倍领取'];
  input.requiredVisibleText = [...spec.presentation.visibleText];
  spec.exception = { reason: 'user', basis: '用户在本轮第 4 条消息要求保留该原文', text: '双倍领取' };
  assert.deepEqual(prepareGenerationPrompt(input).issues, []);
  input.requiredVisibleText.push('双倍领取');
  input.sections.push({ ...input.sections[0], id: 'other', visibleTextIndexes: [1] });
  input.controlSpecs.push({ ...spec, id: 'other', presentation: { ...spec.presentation, visibleText: ['x{value}'] }, exception: undefined });
  assert.match(prepareGenerationPrompt(input).issues.join(), /other.*双倍领取.*期望.*x2/);
  input.requiredVisibleText[0] = spec.presentation.visibleText[0] = spec.exception.text = '三倍领取';
  assert.match(prepareGenerationPrompt(input).issues.join(), /reward.*三倍领取.*期望 x2/);
  input.controlSpecs[0] = null;
  assert.match(prepareGenerationPrompt(input).issues.join(), /controlSpecs 控件.*缺失/);
});

/** 保留真实绘制指令中的颜色、图形细节与字数，防止只匹配紧邻按钮的短标签。 */
const skipButtonInstruction = '第二个钴蓝按钮配白色带播放三角的小电影场记板图标和「看视频跳关」五个字。';

/** 观看条件与跳关动作的组合需要核对，普通视频回放和独立说明不触发。 */
test('直接提示词区分激励按钮、回放和说明', () => {
  assert.equal(needsAdCopyCheck(skipButtonInstruction), true);
  assert.equal(needsAdCopyCheck('失败弹窗包含重玩，看视频跳关，选关三个按钮'), true);
  assert.equal(needsAdCopyCheck('蓝色按钮「看 完 视 频 跳 过 本 关」。'), true);
  assert.equal(needsAdCopyCheck('Button with a clapperboard: Watch a video to skip'), true);
  assert.equal(needsAdCopyCheck('普通播放键按钮用于观看视频回放。'), false);
  assert.equal(needsAdCopyCheck('跳关按钮配场记板图标，不要显示「看视频跳关」。'), false);
  assert.equal(needsAdCopyCheck('独立说明文字「看视频跳关将消耗流量」。'), false);
});

/** 控件声明和制图段同时写错时，不能因两边一致就放行。 */
test('跳关按钮分别核对交互条件与独立读屏名', () => {
  const input = rewardInput('跳关');
  input.stateId = 'failed';
  const spec = { id: 'reward', stateId: input.stateId, condition: 'ad', accessibleName: '跳关',
    semantic: { action: 'skip', object: 'level' },
    presentation: { icons: ['观看广告'], visibleText: ['跳关'], stateFeedback: 'press' } };
  input.controlSpecs = [spec];
  const [section] = input.sections;
  section.accessibleName = spec.accessibleName;
  assert.match(prepareGenerationPrompt(input).issues.join(), /accessibleName.*广告条件/);
  section.accessibleName = spec.accessibleName = '观看激励广告，跳过本关';
  assert.deepEqual(prepareGenerationPrompt(input).issues, []);
  spec.condition = 'ordinary';
  spec.presentation.icons = [section.iconMeaning = '普通播放键'];
  section.text = '按钮旁绘制普通播放键。';
  input.requiredVisibleText = spec.presentation.visibleText = ['看视频跳关'];
  assert.match(prepareGenerationPrompt(input).issues.join(), /按钮文字混入观看条件/);
});

/** 清单中的文字与图形分开登记，不能只扫描自然语言里的相邻词。 */
test('未声明广告条件的按钮也核对观看前缀和逐项例外', () => {
  for (const iconMeaning of ['电影场记板', '普通播放键']) {
    const input = rewardInput('看视频跳关');
    Object.assign(input.sections[0], { text: '第二个按钮内图标与文字并排。', iconMeaning });
    delete input.controlSpecs;
    assert.match(prepareGenerationPrompt(input).issues.join(), /观看条件须用激励广告图标/, iconMeaning);
  }
  const input = rewardInput('跳关');
  input.sections[0].text = '跳关按钮内激励广告图标紧邻动作。';
  input.requiredVisibleText.push('看视频跳关将消耗流量');
  input.sections.push({ id: 'notice', origin: 'fact', text: '独立的流量提示。', visibleTextIndexes: [1] });
  bindText(input, input.sections[1], [1]);
  const spec = input.controlSpecs[0];
  spec.semantic = { action: 'skip', object: 'level' };
  input.sections[0].accessibleName = spec.accessibleName = '观看激励广告，跳过本关';
  assert.deepEqual(prepareGenerationPrompt(input).issues, []);
  input.requiredVisibleText[0] = spec.presentation.visibleText[0] = '看视频跳关';
  for (const [reason, basis] of [['user', '用户第 3 条指定跳关按钮原文'], ['platform', '测试平台第 2 条要求跳关按钮显示原文']]) {
    spec.exception = { text: '看视频跳关', reason, basis };
    input.sections[0].iconCopyExceptions = [{ index: 0, ...spec.exception }];
    const { prompt, issues } = prepareGenerationPrompt(input);
    assert.deepEqual(issues, []);
    assert.deepEqual(validateGenerationPromptProjection(input, prompt), []);
  }
});

/** 保持清单和投影必需片段完整，单独检验其他位置追加的错误绘制要求。 */
test('背景、允许变化和实际发送的补充指令均不能另加观看前缀', () => {
  const background = sample();
  background.sections[0].text = skipButtonInstruction;
  assert.ok(prepareGenerationPrompt(background).issues.length > 0);
  const change = sample();
  change.allowedChanges.push(skipButtonInstruction);
  assert.ok(prepareGenerationPrompt(change).issues.length > 0);
  const input = sample();
  const { prompt, issues } = prepareGenerationPrompt(input);
  assert.deepEqual(issues, []);
  assert.deepEqual(validateGenerationPromptProjection(input, prompt), []);
  assert.ok(validateGenerationPromptProjection(input, skipButtonInstruction + '\n' + prompt).length > 0);
});

/** 负面示例不能触发误报，也不能让其他实际绘字要求跳过检查。 */
test('直接提示词区别禁画说明和实际观看文案', () => {
  const negative = '激励广告图标紧邻 x3，不要显示「看广告」。';
  assert.equal(needsAdCopyCheck(negative), false);
  assert.equal(needsAdCopyCheck(negative + '按钮上另加「观看广告」。'), true);
  assert.equal(needsAdCopyCheck('禁止添加“广告图标”，显示「看广告」。'), false);
  assert.equal(needsAdCopyCheck('广告标识旁写上「看视频换款」。'), true);
  assert.equal(needsAdCopyCheck('广告图标旁另加“广告”。'), true);
  assert.equal(needsAdCopyCheck('激励广告图标配换款，禁止显示「看视频换款」。'), false);
});

/** 单张图的规格与绘制说明必须使用同一份文字例外。 */
test('单张图的广告标识不接受自行补写的观看条件', () => {
  const input = rewardInput('看视频换款');
  const section = input.sections[0];
  const spec = input.controlSpecs[0];
  spec.semantic = { action: 'switch', object: 'style' };
  spec.accessibleName = section.accessibleName = '观看激励广告，换款';
  spec.presentation.icons = [section.iconMeaning = '广告标识'];
  section.text = '换款按钮内广告标识紧邻动作。';
  section.iconCopyExceptions = [{ index: 0, text: '看视频换款', reason: 'clarity', basis: '与免费款区分', adjustment: '体验期限移入预告' }];
  assert.match(prepareGenerationPrompt(input).issues.join(), /重复图标含义.*clarity/);
  spec.exception = { text: '看视频换款', reason: 'platform', basis: '测试渠道第 2 条指定本入口原文' };
  section.iconCopyExceptions = [{ index: 0, ...spec.exception }];
  assert.deepEqual(prepareGenerationPrompt(input).issues, []);
  delete section.iconCopyExceptions;
  section.visibleTextIndexes = [];
  assert.match(prepareGenerationPrompt(input).issues.join(), /标明归属/);
});

/** 即使清单和实际请求逐字一致，也不能放行事先写入的重复文案。 */
test('广告图标拦截同义观看文案，保留动作、倍率和独立正文', () => {
  for (const label of ['看广告', '观看广告获得三倍奖励', '看 广 告 +500', '看视频复活', '看完视频换款', '觀看影片換款', 'Watch Ad', 'Watch a video to revive', 'AD']) {
    const input = rewardInput(label);
    const { prompt, issues } = prepareGenerationPrompt(input);
    assert.match(issues.join(), /重复图标含义/u);
    assert.match(validateGenerationPromptProjection(input, prompt).join(), /重复图标含义/u);
  }
  for (const label of ['+500', 'x3', '复活', '广告不可用']) {
    const input = rewardInput(label);
    input.requiredVisibleText.push('观看广告将使用流量');
    input.sections.push({ id: 'notice', origin: 'fact', text: '独立的流量说明。', visibleTextIndexes: [1] });
    bindText(input, input.sections[1], [1]);
    const { prompt, issues } = prepareGenerationPrompt(input);
    assert.deepEqual(issues, []);
    assert.doesNotMatch(prompt, /读屏时说/u);
    assert.deepEqual(validateGenerationPromptProjection(input, prompt), []);
  }
  const missing = rewardInput('看广告');
  missing.sections[0].visibleTextIndexes = [];
  assert.match(prepareGenerationPrompt(missing).issues.join(), /标明归属/u);
  delete missing.sections[0].visibleTextIndexes;
  delete missing.sections[0].iconMeaning;
  assert.match(prepareGenerationPrompt(missing).issues.join(), /标明归属/u);
  missing.sections[0].text = '普通播放键与回放入口并列。';
  assert.match(prepareGenerationPrompt(missing).issues.join(), /标明归属/u);
  missing.controlSpecs = [];
  bindText(missing, missing.sections[0], [0]);
  assert.deepEqual(prepareGenerationPrompt(missing).issues, []);
});

/** 同义标签按控件和出现次数核实，例外不能跨位置、改文案或泄露依据。 */
test('图标文字例外仅适用于有依据的当前清单项', () => {
  const input = rewardInput('设置');
  const control = input.sections[0];
  Object.assign(control, { text: '工具栏齿轮图标。', iconMeaning: '设置', accessibleName: '打开设置' });
  const spec = input.controlSpecs[0];
  Object.assign(spec, { condition: 'ordinary', semantic: { action: 'open', object: 'settings' }, accessibleName: control.accessibleName });
  spec.presentation.icons = [control.iconMeaning];
  assert.match(prepareGenerationPrompt(input).issues.join(), /重复图标含义/u);
  const entry = { index: 0, text: '设置', reason: 'user', basis: '用户第 3 条要求工具栏齿轮下显示原文' };
  for (const bad of [{ reason: 'guess' }, { reason: 'clarity' }, { basis: '更保险' }, { text: '旧标题' }, { index: 1 }]) {
    control.iconCopyExceptions = [{ ...entry, ...bad }];
    assert.match(prepareGenerationPrompt(input).issues.join(), /文字例外/u);
  }
  for (const valid of [entry, { ...entry, reason: 'platform', basis: '测试平台第 2 条规定工具栏必须显示标签' },
    { ...entry, reason: 'clarity', basis: '用户仍将入口误认为设备诊断', adjustment: '已更换图形并与设备操作分组' }]) {
    control.iconCopyExceptions = [valid];
    spec.exception = { text: valid.text, reason: valid.reason, basis: valid.basis, adjustment: valid.adjustment };
    const { prompt, issues } = prepareGenerationPrompt(input);
    assert.deepEqual(issues, []);
    assert.ok(!prompt.includes(valid.basis));
  }
  input.requiredVisibleText.push('设置');
  input.sections.push({ ...control, id: 'settings-copy', visibleTextIndexes: [1], iconCopyExceptions: [] });
  input.controlSpecs.push({ ...spec, id: 'settings-copy', exception: undefined });
  assert.match(prepareGenerationPrompt(input).issues.join(), /重复图标含义/u);
  input.sections.pop();
  input.controlSpecs.pop();
  control.visibleTextIndexes.push(1);
  spec.presentation.visibleText.push('设置');
  assert.match(prepareGenerationPrompt(input).issues.join(), /重复表达 设置/u);
  control.visibleTextIndexes = [0, 0, 7];
  assert.match(prepareGenerationPrompt(input).issues.join(), /有效文案下标/u);
});

test('自然语序覆盖明确内容和输出即可，宽高写反或漏文字仍失败', () => {
  const value = {
    artifact: { kind: '图标', purpose: '背包医疗包' }, mode: 'explore',
    sections: [{ id: 'shape', origin: 'decision', text: '厚纸剪影，中央十字清晰。' }],
    requiredVisibleText: ['USE'], output: { format: 'PNG', transparentBackground: true, width: 640, height: 480, aspectRatio: '4:3' },
  };
  const natural = '为背包医疗包制作图标。厚纸剪影，中央十字清晰。PNG格式，透明背景，尺寸640×480。\n' + visibleTextBlock(value.requiredVisibleText);
  assert.deepEqual(validateGenerationPromptProjection(value, natural), []);
  assert.deepEqual(validateGenerationPromptProjection(value, natural.replace('640×480', '宽640像素、高480像素').replace('透明背景', 'transparent background')), []);
  assert.deepEqual(validateGenerationPromptProjection(value, natural.replace('640×480', 'width: 640, height: 480')), []);
  assert.deepEqual(validateGenerationPromptProjection(value, natural.replace('640×480', '640 pixels wide, 480 pixels high')), []);
  assert.ok(validateGenerationPromptProjection(value, natural.replace('640×480', '480×640')).some((issue) => issue.includes('width')));
  assert.ok(validateGenerationPromptProjection(value, natural.replace('640×480', 'width: 480, height: 640')).some((issue) => issue.includes('width')));
  assert.ok(validateGenerationPromptProjection(value, natural.replace('USE', 'OK')).some((issue) => issue.includes('USE')));
  assert.ok(validateGenerationPromptProjection(value, natural.replace('透明背景', '不透明背景')).some((issue) => issue.includes('透明背景')));
  assert.ok(validateGenerationPromptProjection(value, natural.replace('透明背景', 'non-transparent background')).some((issue) => issue.includes('透明背景')));
});

test('参考附件交换顺序时编号与用途同步，内部身份和路径不泄露', () => {
  const value = sample();
  value.mode = 'edit';
  value.references = [
    { id: 'internal-original-id', role: 'source-target', purpose: '保留原图人物身份', ref: 'private/original.png' },
    { id: 'internal-style-id', role: 'style', purpose: '借鉴纸艺材质', ref: 'private/style.png' },
  ];
  const first = prepareGenerationPrompt(value);
  assert.deepEqual(first.issues, []);
  assert.doesNotMatch(first.prompt, /按钮底板/u);
  assert.ok(first.prompt.includes('参考图1（source-target）：保留原图人物身份'));
  assert.ok(first.prompt.includes('参考图2（style）：借鉴纸艺材质'));
  value.references.reverse();
  const reversed = prepareGenerationPrompt(value);
  assert.deepEqual(reversed.issues, []);
  assert.ok(reversed.prompt.includes('参考图1（style）：借鉴纸艺材质'));
  assert.ok(reversed.prompt.includes('参考图2（source-target）：保留原图人物身份'));
  assert.deepEqual(validateGenerationPromptProjection(value, reversed.prompt), []);
  for (const prompt of [first.prompt, reversed.prompt]) for (const hidden of ['internal-original-id', 'internal-style-id', 'private/original.png', 'private/style.png']) assert.equal(prompt.includes(hidden), false);
});

test('拒绝占位、重复身份、互斥边界以及不可能的输出', () => {
  const value = sample();
  value.sections.push({ ...value.sections[0] }, { id: 'bad', origin: 'fact', text: '待填写' });
  value.references.push({ ...value.references[0] });
  value.avoid.push('品牌图标身份');
  value.output = { format: 'JPEG', transparentBackground: true, width: 0, height: -2 };
  const issues = prepareGenerationPrompt(value).issues.join('\n');
  for (const fragment of ['sections 存在重复 id', 'references 存在重复 id', 'sections[3]', '相反边界', 'JPEG', 'width', 'height']) assert.ok(issues.includes(fragment), fragment);
  value.output = { format: 'image/jpeg', transparentBackground: true, width: 100, height: 100, aspectRatio: '4:3' };
  const outputIssues = prepareGenerationPrompt(value).issues.join('\n');
  assert.match(outputIssues, /JPEG/);
  assert.match(outputIssues, /尺寸与比例相互矛盾/);
  value.output = { format: { trim: 1 }, transparentBackground: true };
  assert.ok(prepareGenerationPrompt(value).issues.some((issue) => issue.includes('output.format')));
});

/** 空清单是明确的无字决定，不能用遗漏字段代替。 */
test('生图准备要求清单并拒绝与无字要求冲突的绘字指令', () => {
  const value = poster();
  delete value.requiredVisibleText;
  assert.match(prepareGenerationPrompt(value).issues.join(), /requiredVisibleText/);
  value.requiredVisibleText = [];
  const { prompt, issues } = prepareGenerationPrompt(value);
  assert.deepEqual(issues, []);
  assert.match(prompt, /优先用图形.*\n画面无文字/);
  assert.deepEqual(validateGenerationPromptProjection(value, prompt), []);
  assert.ok(validateGenerationPromptProjection(value, prompt + '画面加文字「领取奖励」').length);
  value.sections[0].text = '画面加文字「领取奖励」';
  assert.match(prepareGenerationPrompt(value).issues.join(), /清单外文字/);
  value.sections[0].text = '不要显示「领取奖励」，禁止添加文字“广告”。';
  assert.deepEqual(prepareGenerationPrompt(value).issues, []);
});

/** 即使其他位置包含所需子串，也必须逐项匹配清单。 */
test('准确文字拒绝子串、数字扩展、额外项、删减重复项和空格变化', () => {
  const value = poster();
  value.requiredVisibleText = ['领取', '5', ' A ', '领取'];
  const { prompt } = prepareGenerationPrompt(value);
  assert.deepEqual(validateGenerationPromptProjection(value, prompt), []);
  for (const changed of [
    prompt.replace('领取', '领取奖励'), prompt.replace('"5"', '"50"'),
    prompt.replace(' A ', 'A'), prompt.replace(',"领取"]', ']'),
    prompt.replace(',"领取"]', ',"领取","额外"]'), '另加「其他」\n' + prompt,
    prompt.replace('优先用图形', '禁止用图形'),
  ]) assert.ok(validateGenerationPromptProjection(value, changed).length, changed);
});

test('准确文字与避免项逐字冲突时拒绝，近似文案不作语义推断', () => {
  const value = poster();
  value.requiredVisibleText = ['Retry'];
  value.avoid = ['Retry'];
  assert.ok(prepareGenerationPrompt(value).issues.some((issue) => issue.includes('准确文字与避免项冲突：Retry')));
  value.avoid = ['Retry later'];
  assert.deepEqual(prepareGenerationPrompt(value).issues, []);
});

test('编辑和还原有真实来源及保持边界，编辑还需要允许变化', () => {
  const value = sample(); value.mode = 'edit'; value.preserve = []; value.allowedChanges = [];
  let issues = prepareGenerationPrompt(value).issues.join('\n');
  for (const fragment of ['source-target', '保持边界', '允许变化']) assert.ok(issues.includes(fragment));
  value.references.push({ id: 'original', role: 'source-target', purpose: '编辑该原图', ref: '原图附件' });
  value.preserve = ['角色身份']; value.allowedChanges = ['衣服材质'];
  assert.deepEqual(prepareGenerationPrompt(value).issues, []);
  value.mode = 'reproduce'; value.allowedChanges = [];
  issues = prepareGenerationPrompt(value).issues.join('\n');
  assert.equal(issues, '');
});

/** 复用准备阶段的实际输出，确保交稿时另行核对读数。 */
test('CLI 只读准备任务并检查交稿文字', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'prompt-cli-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const path = join(repo, 'task.json');
  const initial = JSON.stringify({ generationInputs: sample(), prompt: '' });
  writeFileSync(path, initial);
  const result = spawnSync(process.execPath, ['skills/app-domain-toolkit/scripts/visual/generation-prompt.mjs', '--task', path], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(JSON.parse(result.stdout).prompt, /准备材料/);
  assert.equal(readFileSync(path, 'utf8'), initial);
  const imageRef = writeRef(repo, 'image.png', syntheticDesignPng('label', 12, 12));
  imageRef.path = join(repo, imageRef.path);
  const record = { generationInputs: sample(), prompt: JSON.parse(result.stdout).prompt, imageRef };
  for (const [observedVisibleText, accepted] of [
    [['准备材料'], true], [['准备材料', '额外文字'], false], [['准备材料了'], false], [[], false], [undefined, false],
  ]) {
    writeFileSync(path, JSON.stringify({ ...record, observedVisibleText }));
    const checked = spawnSync(process.execPath, ['skills/app-domain-toolkit/scripts/visual/generation-prompt.mjs', '--check-result', path], { encoding: 'utf8', windowsHide: true });
    assert.ifError(checked.error);
    assert.equal(checked.status === 0, accepted,
      JSON.stringify({ observedVisibleText, stdout: checked.stdout, stderr: checked.stderr }));
  }
  const conflict = sample();
  conflict.output = { format: 'JPEG', transparentBackground: true };
  const conflictTask = JSON.stringify({ generationInputs: conflict, prompt: '' });
  writeFileSync(path, conflictTask);
  const rejected = spawnSync(process.execPath, ['skills/app-domain-toolkit/scripts/visual/generation-prompt.mjs', '--task', path], { encoding: 'utf8', windowsHide: true });
  assert.notEqual(rejected.status, 0);
  assert.equal(JSON.parse(rejected.stdout).prompt, '');
  assert.ok(JSON.parse(rejected.stdout).issues.some((issue) => issue.includes('JPEG')));
  assert.equal(readFileSync(path, 'utf8'), conflictTask);
});

/** 正负偏差使用同一个目标分母，阈值附近不能靠四舍五入放行。 */
test('设计稿宽高比的双向边界、方向、精确像素及低清晰度各自判断', () => {
  const viewport = { width: 1000, height: 1600 };
  for (const sign of [-1, 1]) {
    for (const [delta, status] of [[0, 'pass'], [5, 'pass'], [6, 'warn'], [20, 'warn']]) {
      const result = assessDesignSize(viewport, { width: 1000 + sign * delta, height: 1600 });
      assert.equal(result.status, status);
      assert.equal(result.aspectError, delta / 1000);
    }
    assert.throws(() => assessDesignSize(viewport, { width: 1000 + sign * 21, height: 1600 }), /超过 2%/);
  }
  const large = { width: 5_000_000_000_000_000, height: 8_000_000_000_000_000 };
  assert.equal(assessDesignSize(large, { ...large, width: 5_025_000_000_000_000 }).status, 'pass');
  assert.throws(() => assessDesignSize(large, { ...large, width: 5_100_000_000_000_001 }), /超过 2%/);
  assert.throws(() => assessDesignSize({ width: 999, height: 1000 }, { width: 1000, height: 999 }), /方向/);
  assert.throws(() => assessDesignSize({ width: 999, height: 1000 }, { width: 1000, height: 1000 }), /方向/);
  for (const width of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1000', NaN, Infinity]) {
    assert.throws(() => assessDesignSize({ ...viewport, width }, viewport), /目标视口.*正整数/);
    assert.throws(() => assessDesignSize(viewport, { ...viewport, width }), /原稿.*正整数/);
  }
  assert.equal(assessDesignSize(viewport, viewport, { exact: true }).scale, 1);
  assert.throws(() => assessDesignSize(viewport, { width: 500, height: 800 }, { exact: true }), /逐像素/);
  assert.equal(assessDesignSize({ width: 1500, height: 2400 }, viewport).lowResolution, false);
  assert.equal(assessDesignSize({ width: 1501, height: 2401 }, viewport).lowResolution, true);
});

/** 原图边缘的矩形也要保留留边与小数位置，不能截断或拉伸。 */
test('原稿矩形沿两轴等比映射到居中视口并校验原图边界', () => {
  const viewport = { width: 500, height: 800 };
  const sourceSize = { width: 990, height: 1600 };
  const mapping = assessDesignSize(viewport, sourceSize);
  assert.deepEqual(mapping, { viewport, sourceSize, aspectError: 0.01, status: 'warn', lowResolution: false,
    fit: 'contain', scale: 0.5, offsetX: 2.5, offsetY: 0 });
  const rect = { x: 979.5, y: 1540, width: 10.5, height: 60 };
  assert.deepEqual(mapDesignRect(mapping, rect), { x: 492.25, y: 770, width: 5.25, height: 30 });
  const wide = assessDesignSize({ width: 800, height: 500 }, { width: 1600, height: 990 });
  assert.deepEqual(mapDesignRect(wide, { x: 0, y: 0, ...wide.sourceSize }), { x: 0, y: 2.5, width: 800, height: 495 });
  for (const change of [{ x: -1 }, { y: NaN }, { width: 0 }, { height: -1 }, { width: 11 }, { height: 61 }]) {
    assert.throws(() => mapDesignRect(mapping, { ...rect, ...change }), /原稿矩形/);
  }
  assert.throws(() => mapDesignRect({ ...mapping, scale: 1 }, rect), /映射/);
});

/** 提示词里的视口是目标声明，只有成稿文件可在等比容差范围内变化。 */
test('设计稿提示词保留视口与等比边界，拒绝遗漏或矛盾的声明', () => {
  const input = sample();
  input.output = { sizePolicy: 'design', width: 900, height: 1600, aspectRatio: '9:16' };
  const { prompt, issues } = prepareGenerationPrompt(input);
  assert.deepEqual(issues, []);
  assert.match(prompt, /目标视口：900×1600.*等比.*禁止拉伸或裁切.*0.5%.*2%/);
  assert.doesNotMatch(prompt, /输出宽度|输出高度|输出比例/);
  assert.deepEqual(validateGenerationPromptProjection(input, prompt), []);
  assert.match(validateGenerationPromptProjection(input, prompt.replace('900×1600', '450×800')).join(), /目标视口/);
  assert.match(validateGenerationPromptProjection(input, prompt.replace('禁止拉伸或裁切', '')).join(), /等比/);
  assert.match(validateGenerationPromptProjection(input, prompt.replace('9:16', '3:4')).join(), /画幅/);
  const still = { ...poster(), output: input.output };
  assert.match(validateGenerationPromptProjection(still, prepareGenerationPrompt(still).prompt.replace('9:16', '3:4')).join(), /画幅/);
  input.output.aspectRatio = '3:4';
  assert.match(prepareGenerationPrompt(input).issues.join(), /相互矛盾/);
  delete input.output.width;
  assert.match(prepareGenerationPrompt(input).issues.join(), /目标视口/);
  input.output.sizePolicy = 'fit';
  assert.match(prepareGenerationPrompt(input).issues.join(), /sizePolicy/);
});

/** 工坊视口与独立任务使用同一校验入口，强制精确的角色不能被任务自行放宽。 */
test('工坊视口约束声明，独立输出默认严格，精确策略优先于设计稿容差', () => {
  const viewport = { width: 900, height: 1600 };
  const actual = { width: 455, height: 800 };
  const issues = [];
  assert.equal(checkGenerationSize({}, actual, issues, { viewport }).status, 'warn');
  assert.equal(checkGenerationSize({ output: { aspectRatio: '9:16' } }, actual, issues, { viewport }).status, 'warn');
  assert.deepEqual(issues, []);
  for (const [output, options, error] of [
    [viewport, {}, /成稿实际尺寸 455×800，期望 900×1600/],
    [{ width: 455, height: 800 }, { viewport }, /声明与目标视口/],
    [{ aspectRatio: '91:160' }, { viewport }, /目标视口.*输出比例/],
    [{ sizePolicy: 'exact' }, { viewport }, /逐像素/],
    [{ ...viewport, sizePolicy: 'design' }, { viewport, exact: true }, /逐像素/],
    [{ ...viewport, sizePolicy: 'design' }, { exact: true }, /逐像素/],
  ]) {
    const errors = [];
    assert.equal(checkGenerationSize({ output }, actual, errors, options), undefined);
    assert.match(errors.join(), error);
  }
});

/** CLI 从真实文件读取像素数，不能用任务中自报的宽高或另一张图的摘要代替。 */
test('独立单图交付核对文件身份、尺寸、等价比例和待人工检查项', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'prompt-size-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const cli = join(process.cwd(), 'skills/app-domain-toolkit/scripts/visual/generation-prompt.mjs');
  const input = rewardInput('领取');
  const good = writeRef(repo, 'good.png', syntheticDesignPng('good', 18, 32));
  const wrong = writeRef(repo, 'wrong.png', syntheticDesignPng('wrong', 1086, 1448));
  /** 任务引用从项目根解析，记录和图片可以分开存放。 */
  function check(imageRef, output = { aspectRatio: '9:16' }) {
    input.output = output;
    const { prompt } = prepareGenerationPrompt(input);
    writeRef(repo, 'task.json', { generationInputs: input, prompt, observedVisibleText: ['领取'], imageRef });
    return spawnSync(process.execPath, [cli, '--check-result', 'task.json'], { cwd: repo, encoding: 'utf8', windowsHide: true });
  }
  const pass = check(good);
  assert.equal(pass.status, 0, pass.stderr);
  const { width, height, manualReview } = JSON.parse(pass.stdout);
  assert.deepEqual([width, height], [18, 32]);
  assert.match(manualReview.join(), /高光/);
  assert.match(check(undefined).stderr, /imageRef.path/);
  assert.match(check({ ...good, path: wrong.path }).stderr, /sha256/);
  assert.match(check({ ...wrong, width: 18, height: 32 }).stderr, /1086×1448.*输出比例 9:16/);
  assert.match(check(good, { width: 9, height: 16 }).stderr, /18×32.*9×16/);
  assert.match(check(good, { height: 16 }).stderr, /18×32.*不限×16/);
  const design = { sizePolicy: 'design', width: 900, height: 1600, aspectRatio: '9:16' };
  const near = writeRef(repo, 'near.png', syntheticDesignPng('near', 91, 160));
  const result = check({ ...near, width: 900, height: 1600 }, design);
  assert.equal(result.status, 0, result.stderr);
  const review = JSON.parse(result.stdout);
  assert.deepEqual(review.designMapping, assessDesignSize(design, { width: 91, height: 160 }));
  assert.match(review.manualReview.join(), /偏差.*清晰度/);
  assert.match(check(wrong, design).stderr, /1086×1448.*超过 2%/);
  assert.match(check(good, { ...design, sizePolicy: 'exact' }).stderr, /18×32.*900×1600/);
  assert.notEqual(check(writeRef(repo, 'bad.png', Buffer.from('broken'))).status, 0);
});

test('各栈安装计划包含制作输入依赖，Node.js 最小安装可独立加载控制器及准备提示词', (t) => {
  const temporaryRoot = realpathSync(tmpdir());
  const repo = mkdtempSync(join(temporaryRoot, 'installed-prompt-'));
  t.after(() => {
    const actual = realpathSync(repo);
    assert.equal(dirname(actual), temporaryRoot);
    assert.ok(basename(actual).startsWith('installed-prompt-'));
    rmSync(actual, { recursive: true, force: true });
  });
  for (const stack of STACKS) {
    const plan = installSkills({ projectRoot: repo, stacks: [stack], dryRun: true });
    assert.ok(plan.entries.some((entry) => entry.name === 'app-domain-toolkit'), `${stack} 缺少共享制作资源`);
  }
  installSkills({ projectRoot: repo, stacks: ['nodejs'] });
  const skills = join(repo, '.agents', 'skills');
  const task = join(repo, 'task.json');
  writeFileSync(task, JSON.stringify({ generationInputs: sample() }));
  // 独立进程只从安装副本和临时项目读取，防止源仓库掩盖相对引用缺失。
  const cli = join(skills, 'app-domain-toolkit', 'scripts', 'visual', 'generation-prompt.mjs');
  const prepared = spawnSync(process.execPath, [cli, '--task', task], { cwd: repo, encoding: 'utf8', windowsHide: true });
  assert.equal(prepared.status, 0, prepared.stderr);
  assert.deepEqual(JSON.parse(prepared.stdout), prepareGenerationPrompt(sample()));
  const controller = join(skills, 'app-workflow-control', 'scripts', 'workflow-control.mjs');
  const script = "import { pathToFileURL } from 'node:url'; const controller = await import(pathToFileURL(process.argv[2]).href); if (typeof controller.main !== 'function') process.exit(1);";
  const loaded = spawnSync(process.execPath, ['--input-type=module', '-e', script, 'installed-import', controller], { cwd: repo, encoding: 'utf8', windowsHide: true });
  assert.equal(loaded.status, 0, loaded.stderr);
});

test('App 实际来源核对制作片段，界面缺失制作输入时拒绝', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'prompt-app-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const input = sample();
  const imageRef = writeRef(repo, 'image.png', syntheticDesignPng('local', 2, 2));
  const briefRef = writeRef(repo, 'brief.json', { purpose: '仅测试来源合同' });
  const source = { schemaVersion: '1.0', projectId: 'project', stack: 'flutter', candidateId: 'first', version: 'v1', origin: 'generated', imageRef, briefRef,
    generationMethod: 'imagegen', generator: 'test-generator', generatorVersion: 'test-version', prompt: prepareGenerationPrompt(input).prompt, generationInputs: input, observedVisibleText: ['准备材料'] };
  const file = (base, ref) => {
    const bytes = readFileSync(join(base, ref.path));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), ref.sha256);
    return ref.path;
  };
  const read = (value) => readAppVisualSource(repo, writeRef(repo, 'source.json', value), { projectId: 'project', stack: 'flutter' }, { file, validateBrief() {} });
  assert.doesNotThrow(() => read(source));
  // 同一图片二次读取会走解码缓存，仍须按当前声明重新比对。
  const changed = { ...input, output: { ...input.output, aspectRatio: '9:16' } };
  assert.throws(() => read({ ...source, generationInputs: changed, prompt: prepareGenerationPrompt(changed).prompt }), /输出比例 9:16/);
  assert.throws(() => read({ ...source, observedVisibleText: ['准备材料', '任务信息'] }), /observedVisibleText/);
  source.prompt = '为帮助用户辨认当前任务生成App 页面效果图。使用者需要快速识别待处理内容。突出当前任务，次要信息通过字阶和分组区分。保留品牌图标身份，允许探索页面布局，避免虚构数据。PNG格式，不透明背景。\n' + visibleTextBlock(input.requiredVisibleText);
  assert.doesNotThrow(() => read(source));
  source.prompt = source.prompt.replace('突出当前任务', '展示内容');
  assert.throws(() => read(source), /遗漏制作内容/);
  const twoReferences = structuredClone(input);
  twoReferences.mode = 'edit';
  twoReferences.references = [
    { id: 'original', role: 'source-target', purpose: '忠实保留布局', ref: 'original.png' },
    { id: 'style', role: 'style', purpose: '采用纸张材质', ref: 'style.png' },
  ];
  source.generationInputs = twoReferences;
  const correct = prepareGenerationPrompt(twoReferences).prompt;
  source.prompt = correct;
  assert.doesNotThrow(() => read(source));
  source.prompt = correct.replace('参考图1（source-target）：忠实保留布局', '参考图1（source-target）：采用纸张材质')
    .replace('参考图2（style）：采用纸张材质', '参考图2（style）：忠实保留布局');
  assert.throws(() => read(source), /用途对调/);
  source.prompt = source.prompt.replace('参考图1（source-target）：', '参考图1用于')
    .replace('参考图2（style）：', '参考图2用于');
  assert.throws(() => read(source), /用途对调/);
  // 无编号的自然表述不强制补充标签，实际附件关系仍需真实调用记录确认。
  source.prompt = correct.replace(/参考图\d+（[^）]+）：/g, '');
  assert.doesNotThrow(() => read(source));
  // 编号存在但附近只有笼统图名时，不能凭位置猜测已经对调。
  source.prompt = correct.replace('参考图1（source-target）：忠实保留布局', '忠实保留布局。参考图1：原图')
    .replace('参考图2（style）：采用纸张材质', '采用纸张材质。参考图2：风格图');
  assert.doesNotThrow(() => read(source));
  delete source.generationInputs;
  assert.throws(() => read(source), /generationInputs/);
  source.prompt = prepareGenerationPrompt(poster()).prompt;
  assert.doesNotThrow(() => read(source));
  source.prompt = '激励广告图标旁写上「看广告」';
  assert.throws(() => read(source), /核对文字归属/u);
});

test('游戏生成记录同时校验实际投影与现有不可变全局约束', () => {
  const input = poster();
  input.artifact = { kind: '游戏场景', purpose: '表现当前交互位置' };
  input.references = [{ id: 'style', role: 'style', purpose: '沿用锚点材质', ref: 'anchor.png' }];
  const baseline = { id: 'baseline', version: 'v1', document: 'docs/visual-baseline.md', status: 'global-static-baseline-frozen', anchor_evidence: ['anchor.png'] };
  const record = { origin: 'generated', visual_baseline_id: baseline.id, visual_baseline_version: baseline.version, baseline_document: baseline.document,
    style_reference_inputs: ['anchor.png'], global_visual_consistency_prompt: GLOBAL_VISUAL_CONSISTENCY_PROMPT, style_drift_policy: 'forbid',
    full_prompt: `${prepareGenerationPrompt(input).prompt}\n${GLOBAL_VISUAL_CONSISTENCY_PROMPT}`, prompt_sent: true, consistency_status: 'passed', consistency_evidence: 'evidence.png', generationInputs: input, observedVisibleText: ['准备材料'] };
  assert.deepEqual(validateGlobalVisualGenerationRecord(record, { baseline }), []);
  assert.match(validateGlobalVisualGenerationRecord({ ...record, observedVisibleText: [] }, { baseline }).join(), /observedVisibleText/);
  record.full_prompt = record.full_prompt.replace('准确文字：["准备材料"]', '准确文字：["其他"]');
  assert.ok(validateGlobalVisualGenerationRecord(record, { baseline }).some((issue) => issue.includes('准备材料')));
  delete record.generationInputs;
  assert.deepEqual(validateGlobalVisualGenerationRecord(record, { baseline }), []);
  record.full_prompt = '广告图标旁显示「看广告」' + GLOBAL_VISUAL_CONSISTENCY_PROMPT;
  assert.match(validateGlobalVisualGenerationRecord(record, { baseline }).join(), /核对文字归属/u);
});

test('游戏真实消费者分别核对原图与风格组的身份和组内顺序', () => {
  const input = sample();
  input.mode = 'edit';
  input.references = [
    { id: 'original', role: 'source-target', purpose: '保留原图角色', ref: 'target.png' },
    { id: 'detail', role: 'source-detail', purpose: '参考局部细节', ref: 'detail.png' },
    { id: 'style-a', role: 'style', purpose: '使用材质语言', ref: 'style-a.png' },
    { id: 'style-b', role: 'style', purpose: '保留图形语言', ref: 'style-b.png' },
  ];
  const baseline = { id: 'baseline', version: 'v1', document: 'docs/visual-baseline.md', status: 'global-static-baseline-frozen', anchor_evidence: ['style-a.png', 'style-b.png'] };
  const record = { origin: 'generated', visual_baseline_id: baseline.id, visual_baseline_version: baseline.version, baseline_document: baseline.document,
    reference_inputs: [{ original_file: 'target.png' }, 'detail.png'], actual_reference_inputs: ['target.png', 'detail.png'],
    style_reference_inputs: ['style-a.png', 'style-b.png'], actual_style_reference_inputs: ['style-a.png', 'style-b.png'],
    global_visual_consistency_prompt: GLOBAL_VISUAL_CONSISTENCY_PROMPT, style_drift_policy: 'forbid',
    full_prompt: `${prepareGenerationPrompt(input).prompt}\n${GLOBAL_VISUAL_CONSISTENCY_PROMPT}`, prompt_sent: true, consistency_status: 'passed', consistency_evidence: 'evidence.png', generationInputs: input, observedVisibleText: ['准备材料'] };
  const check = (value) => validateGlobalVisualGenerationRecord(value, { baseline });
  assert.deepEqual(check(record), []);
  const swapped = structuredClone(record);
  swapped.full_prompt = record.full_prompt.replace('参考图1（source-target）：保留原图角色', '参考图1（source-target）：使用材质语言')
    .replace('参考图3（style）：使用材质语言', '参考图3（style）：保留原图角色');
  assert.ok(check(swapped).some((issue) => issue.includes('用途对调')));
  for (const [index, wrong] of [[0, 'other-target.png'], [2, 'other-style.png']]) {
    const changed = structuredClone(record); changed.generationInputs.references[index].ref = wrong;
    assert.ok(check(changed).some((issue) => issue.includes('参考')));
  }
  for (const pair of [[0, 1], [2, 3]]) {
    const changed = structuredClone(record); const refs = changed.generationInputs.references;
    [refs[pair[0]], refs[pair[1]]] = [refs[pair[1]], refs[pair[0]]];
    // 重写合成提示词使失败只来自真实附件组内顺序，而非文本覆盖。
    changed.full_prompt = `${prepareGenerationPrompt(changed.generationInputs).prompt}\n${GLOBAL_VISUAL_CONSISTENCY_PROMPT}`;
    assert.ok(check(changed).some((issue) => issue.includes('组内顺序')));
  }
  const inconsistent = structuredClone(record); inconsistent.actual_reference_inputs.reverse();
  assert.ok(check(inconsistent).some((issue) => issue.includes('actual_reference_inputs')));
  const shared = structuredClone(record);
  shared.reference_inputs = ['style-a.png']; shared.actual_reference_inputs = ['style-a.png'];
  shared.style_reference_inputs = ['style-a.png']; shared.actual_style_reference_inputs = ['style-a.png'];
  shared.generationInputs.references = [{ id: 'shared', role: 'source-target', purpose: '保持参考图身份', ref: 'style-a.png' }];
  shared.full_prompt = `${prepareGenerationPrompt(shared.generationInputs).prompt}\n${GLOBAL_VISUAL_CONSISTENCY_PROMPT}`;
  const sharedBaseline = { ...baseline, anchor_evidence: ['style-a.png'] };
  assert.deepEqual(validateGlobalVisualGenerationRecord(shared, { baseline: sharedBaseline }), []);
  const withoutMetadata = structuredClone(record); delete withoutMetadata.generationInputs;
  assert.match(check(withoutMetadata).join(), /generationInputs/);
});
