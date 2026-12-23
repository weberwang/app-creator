/** 设计入口、按需选读和分阶段交接的可执行回归；语义另用粗略输入盲测。 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { response } from '../skills/app-workflow-control/scripts/runtime/responses.mjs';
import { extractMarkdownSection } from '../skills/app-skill-runtime/native-contracts.mjs';

const root = fileURLToPath(new URL('../skills/', import.meta.url));
const folder = join(root, 'app-domain-toolkit/references/module-design');

/** 沿文档链接检查真实路径、章节和可发现性，避免知识库只有源文件没有入口。 */
function visit(file, seen) {
  if (seen.has(file)) return;
  seen.add(file);
  for (const [, path, section] of readFileSync(file, 'utf8').matchAll(/\]\(([^)#]+\.md)(?:#([^)]+))?\)/g)) {
    const target = resolve(dirname(file), path);
    assert.ok(extractMarkdownSection(readFileSync(target, 'utf8'), section).trim(), path);
    if (target.startsWith(folder)) visit(target, seen);
  }
}

test('从 V1 入口可达全部专项、真实锚点和 15 种游戏类型', () => {
  const seen = new Set();
  visit(join(folder, 'overview.md'), seen);
  for (const file of readdirSync(folder, { recursive: true })) {
    if (file.endsWith('.md')) assert.ok(seen.has(join(folder, file)), file);
  }
  const types = readFileSync(join(folder, 'game-types/index.md'), 'utf8');
  for (const id of ['action-combat', 'survival', 'shooter', 'roguelike', 'tower-defense', 'rpg', 'card', 'match3',
    'merge', 'puzzle', 'simulation', 'idle', 'platformer', 'racing', 'multiplayer']) assert.ok(types.includes('#' + id + ')'), id);
});

/** 使用真实命令响应核对各宿主的工作提示，机制取舍由执行者依原始目标判断。 */
function moduleSteps(workItemType, stack, designRoute, overrides = {}) {
  const work = {
    workItemType, stack, stageId: 'scene-production', globalState: 'PROPOSAL', workflowMode: 'standard',
    // 非视觉标准模块使用独立阶段字段，不需要伪造视觉对象。
    ...(workItemType === 'MODULE' ? { moduleStage: 'V1' } : { visual: { stage: 'V1', designRoute } }), ...overrides,
  };
  return response({ status: 'PASS', work }).next;
}

/** 单独检查模块设计指引，避免把其他领域的通用说明误认为当前宿主的要求。 */
function guidance(...args) {
  return moduleSteps(...args).filter((line) => line.includes('/module-design/')).join(' ');
}

test('正式 V1 送审前只在本次指引中自问一次，已确认或离开方案阶段不重复发起', () => {
  // 检查完整指引，防止持续模式提示和模块反查分别重复发问。
  const question = '是否完整？能否更好？';
  for (const args of [
    ['SCENE', 'unity', 'world-3d'], ['DISPLAY_LAYER', 'cocos', 'game-ui'],
    ['PAGE', 'flutter', 'figma-app'], ['MODULE', 'nodejs'],
    ['PAGE', 'expo', 'figma-app', { globalState: 'REVIEW' }],
  ]) {
    const steps = moduleSteps(...args).join(' ');
    assert.equal(steps.split(question).length - 1, 1, args.join(' '));
    assert.match(steps, /design-completeness\.md/);
  }
  for (const patch of [
    { workflowMode: 'light' }, { stageId: 'global-baseline' },
    { modulePlanDecisionRef: { path: 'reviews/approved.json', sha256: 'a'.repeat(64) } },
    ...['BLOCKED', 'RETURN', 'COMPLETE'].map(globalState => ({ globalState })),
    ...['V2', 'V3', 'V4'].map(stage => ({ visual: { stage, designRoute: 'world-2d' } })),
  ]) {
    assert.ok(!moduleSteps('SCENE', 'phaser', 'world-2d', patch).join(' ').includes(question), JSON.stringify(patch));
  }
});

test('送审前自检区分必要修正和可选建议，保留原案的停止条件可查', () => {
  const guide = readFileSync(join(folder, 'design-completeness.md'), 'utf8');
  const section = extractMarkdownSection(guide, '送审前自检');
  for (const rule of [
    /内部/, /不增[加设].*审阅|不新增.*审阅/, /情境|场景|反例/, /最小修正|最小改动/, /验收/,
    /可选/, /最多一条/, /收益/, /代价|成本/, /保留原案|沿用原案/,
  ]) {
    assert.match(section, rule);
  }
});

test('正式模块按宿主推导，审阅只反查，轻量任务和阻断状态不发起新设计', () => {
  assert.match(guidance('SCENE', 'unity', 'world-3d'), /overview.md.*镜头.*HUD.*design-completeness/);
  assert.match(guidance('SCENE', 'phaser', 'game-ui'), /界面交互/);
  assert.match(guidance('DISPLAY_LAYER', 'cocos', 'game-ui'), /宿主.*输入拦截/);
  const page = guidance('PAGE', 'flutter', 'figma-app');
  assert.match(page, /应用任务/);
  assert.doesNotMatch(page, /战斗|HUD|冷却/);
  const service = guidance('MODULE', 'nodejs');
  assert.match(service, /调用方.*重试/);
  assert.doesNotMatch(service, /HUD|逐项核对 function/);
  const review = guidance('PAGE', 'expo', 'figma-app', { globalState: 'REVIEW' });
  assert.match(review, /design-completeness/);
  assert.doesNotMatch(review, /overview.md/);
  for (const patch of [{ workflowMode: 'light' }, { stageId: 'global-baseline' }, { globalState: 'BLOCKED' },
    { globalState: 'RETURN' }, { globalState: 'COMPLETE' }]) assert.equal(guidance('SCENE', 'unity', 'world-2d', patch), '');
});

test('V2 至 V4 只交接当前层的制作约束，不重新发起 V1', () => {
  // 新稿整批确认一次，原样复用才沿用有效决定，后续按组生产不重复送审。
  const expected = {
    V2: ['新设计稿和必要差异图由用户整批确认', '仅显示内容完全不变时可原样复用确认稿', '确认后推理父级', '按组整理', '局部变体', '无需逐组确认'],
    V3: ['逐态验证', '修复后复验'],
    V4: ['实际体验', '局部修改'],
  };
  for (const [stage, phrases] of Object.entries(expected)) {
    const next = guidance('SCENE', 'unity', 'world-2d', { visual: { stage, designRoute: 'world-2d' } });
    for (const phrase of ['#handoff', ...phrases]) assert.ok(next.includes(phrase), `${stage} 缺少交接要求：${phrase}`);
    assert.doesNotMatch(next, /overview.md/);
  }
});
