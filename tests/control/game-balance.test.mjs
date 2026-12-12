import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateBalance, evaluateBalanceConfig } from '../../skills/app-game-balance/scripts/balance-model.mjs';
import { inferBalanceDefaults } from '../../skills/app-game-balance/scripts/balance-gdd-defaults.mjs';
import { inferNaturalBalance } from '../../skills/app-game-balance/scripts/balance-natural-authoring.mjs';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { callScopedWorkshopEditor, workshopEditorScope } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';

/** 与游戏正常入口使用的样例目录以及插件服务入口。 */
const arena = new URL('../../skills/app-game-balance/examples/arena/', import.meta.url);
const expedition = new URL('../../skills/app-game-balance/examples/expedition/', import.meta.url);
const game = fileURLToPath(new URL('game.mjs', arena));
const entry = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));
const uri = 'ui://app-workshop/v2/game-balance.html';

/** 读取可编辑的初版游戏数值模型。 */
async function readModel(example = arena) {
  return JSON.parse(await readFile(new URL('balance.json', example), 'utf8'));
}

/** 根据标识访问样例指标，避免依赖声明顺序。 */
function metric(model, id) {
  return model.metrics.find((item) => item.id === id);
}

/** 游戏独立执行规则，逐点对照场景公式输出的各项数值。 */
function compareScenario(gameRows, plannedRows) {
  assert.equal(gameRows.length, plannedRows.length);
  plannedRows.forEach(({ id, values }, index) => {
    const row = gameRows[index];
    assert.equal(row.id, id);
    for (const [key, calculated] of Object.entries(values)) {
      assert.ok(Object.hasOwn(row, key), `游戏回放缺少指标 ${key}`);
      const expected = typeof row[key] === 'boolean' ? Number(row[key]) : row[key];
      if (typeof calculated === 'number' && typeof expected === 'number') {
        assert.ok(Math.abs(calculated - expected) <= 0.000001, `节点 ${id} 的 ${key}：${calculated} != ${expected}`);
      } else assert.equal(calculated, expected);
    }
  });
}

/** 通过游戏真正的命令行入口消费两类配置并完整回放。 */
function replay(scenario, path) {
  const args = [game, '--scenario', scenario, ...(path ? ['--config', path] : [])];
  return JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8', timeout: 5000 }));
}

/** 在隔离项目中复制制作源，导出与冲突测试不写入源码目录。 */
async function project(t, example = arena) {
  const root = await mkdtemp(join(tmpdir(), 'game-balance-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all(['balance.json', 'GDD.md'].map((file) => copyFile(new URL(file, example), join(root, file))));
  return root;
}

/** 顺序驱动独立的 stdio MCP 会话，后续操作必须使用实际开卡令牌。 */
async function withMcp(root, run) {
  const child = spawn(process.execPath, [entry], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = once(child, 'exit');
  const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let nextId = 0;
  /** 逐条匹配真实 MCP 响应。 */
  async function request(method, params = {}) {
    const id = ++nextId;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const line = await reader.next();
    assert.equal(line.done, false, 'MCP 提前退出');
    const packet = JSON.parse(line.value);
    assert.equal(packet.id, id);
    assert.equal(packet.error, undefined, line.value);
    return packet.result;
  }
  try {
    await request('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
    await run(request);
  } finally {
    child.stdin.end();
    const [code] = await exited;
    assert.equal(code, 0);
  }
}

test('游戏基线由正式配置加载，结算后首次符合第 5 关购买条件', async () => {
  const baseline = evaluateBalance(await readModel());
  assert.deepEqual(baseline.config, JSON.parse(await readFile(new URL('baseline.game.json', arena), 'utf8')));
  const buy = replay('buy');
  const skip = replay('skip');
  compareScenario(buy.rows, baseline.scenarios.find(({ id }) => id === 'buy').rows);
  compareScenario(skip.rows, baseline.scenarios.find(({ id }) => id === 'skip').rows);
  assert.equal(buy.rows[3].upgraded, false);
  assert.equal(buy.rows[3].balanceAfter, 160);
  assert.deepEqual(buy.rows[4], { id: 'stage-05', stage: 5, balanceBefore: 160, spent: 150,
    reward: 40, balanceAfter: 50, dps: 45, killSeconds: 6, upgraded: true });
  assert.equal(buy.rows[5].spent, 0);
  assert.equal(skip.rows[4].killSeconds, 9);
});

test('实际 MCP 卡片可以调变量和单点、导出候选并由游戏读取', { timeout: 15000 }, async (t) => {
  const root = await project(t);
  await withMcp(root, async (request) => {
    /** 向宿主所用的真实 MCP 方法发送工具调用。 */
    const call = async (name, args) => {
      if (name !== 'show_game_balance') return request('tools/call', { name, arguments: args });
      const shown = await request('tools/call', { name: 'show_app_workshop', arguments: { review: 'game_balance', ...args } });
      const { editorSession, focusReviewId } = shown.structuredContent;
      const opened = await request('tools/call', { name: 'open_workshop_inline_review',
        arguments: { editorId: editorSession, reviewId: focusReviewId, workItemPath: '@project' } });
      return { ...shown, structuredContent: opened.structuredContent.snapshot };
    };
    const definitions = (await request('tools/list')).tools;
    assert.deepEqual(definitions.find(({ name }) => name === 'export_game_balance')._meta.ui.visibility, ['app']);
    assert.deepEqual(definitions.find(({ name }) => name === 'save_game_balance_model')._meta.ui.visibility, ['app']);
    assert.equal((await request('resources/list')).resources.some((asset) => asset.uri === uri), true);
    const resource = (await request('resources/read', { uri })).contents[0];
    assert.match(resource.text, /id="charts"/);
    assert.match(resource.text, /callTool\('preview_game_balance'/);
    assert.doesNotMatch(resource.text, /GAME_BALANCE_SCRIPT/);
    assert.doesNotMatch(resource.text, /GAME_BALANCE_MODEL_EDITOR/);
    const openArgs = { projectPath: root, modelPath: 'balance.json' };
    const open = await call('show_game_balance', openArgs);
    assert.equal(open._meta.ui.resourceUri, 'ui://app-workshop/v2/project-workshop.html');
    const { token, model, exportRevision, baseline, gdd } = open.structuredContent;
    assert.equal(baseline.points.length, 12);
    assert.equal(gdd.section, model.gdd.section);
    assert.match(gdd.sha256, /^[0-9a-f]{64}$/u);
    model.parameters.rewardStep = 6;
    metric(model, 'hp').strategy.overrides = { 'stage-05': 225 };
    const preview = await call('preview_game_balance', { token, model });
    const previewPoints = preview.structuredContent.candidate.points;
    assert.equal(previewPoints[4].metrics.hp.base, 270);
    assert.equal(previewPoints[4].metrics.hp.override, 225);
    assert.equal(previewPoints[5].metrics.reward.value, 46);

    const exported = await call('export_game_balance', { token, model, exportRevision });
    const { exportPath, candidate } = exported.structuredContent;
    assert.deepEqual(candidate, preview.structuredContent.candidate);
    const buy = replay('buy', join(root, exportPath));
    const skip = replay('skip', join(root, exportPath));
    compareScenario(buy.rows, candidate.scenarios.find(({ id }) => id === 'buy').rows);
    compareScenario(skip.rows, candidate.scenarios.find(({ id }) => id === 'skip').rows);
    assert.equal(buy.rows[4].killSeconds, 5);
    assert.equal(skip.rows[4].killSeconds, 7.5);
    assert.equal(buy.rows[11].balanceAfter, 498);
    assert.equal(skip.rows[11].balanceAfter, 648);
    const reopened = (await call('show_game_balance', openArgs)).structuredContent;
    assert.deepEqual(reopened.candidate, candidate);
    assert.equal(reopened.model.parameters.rewardStep, 6);
    assert.equal(reopened.baseline.points[4].metrics.hp.value, 270);
    delete metric(model, 'hp').strategy.overrides['stage-05'];
    const restored = (await call('preview_game_balance', { token, model })).structuredContent.candidate;
    assert.equal(restored.points[4].metrics.hp.value, 270);
    assert.equal(restored.points[4].metrics.hp.override, null);
  });
});

test('拒绝无关操作、过期候选修订、源文件变更和已有无关目标文件', async (t) => {
  const root = await project(t);
  const args = { projectPath: root, modelPath: 'balance.json' };
  const opened = callAppWorkshopTool('show_game_balance', args);
  const second = callAppWorkshopTool('show_game_balance', args);
  const scope = workshopEditorScope(uri, opened);
  const session = { scope, snapshot: opened };
  await assert.rejects(callScopedWorkshopEditor(callAppWorkshopTool, 'preview_game_balance', second, session), /超出/);
  await assert.rejects(callScopedWorkshopEditor(callAppWorkshopTool, 'save_workshop_review_tab', opened, session), /超出/);
  const altered = structuredClone(opened.model);
  altered.axis.label = '其他横轴';
  const changed = await callAppWorkshopTool('preview_game_balance', { token: opened.token, model: altered, includeBaseline: true });
  assert.equal(changed.baselineMode, 'structure');
  assert.equal(changed.baseline.config.axis.label, '其他横轴');
  await callScopedWorkshopEditor(async (name, input) => ({ structuredContent: await callAppWorkshopTool(name, input) }),
    'export_game_balance', { token: opened.token, model: opened.model, exportRevision: opened.exportRevision }, session);
  assert.match(session.snapshot.exportRevision, /^[a-f0-9]{64}$/u);
  assert.equal(session.snapshot.staleExport, false);
  await assert.rejects(callAppWorkshopTool('export_game_balance', {
    token: second.token, model: second.model, exportRevision: second.exportRevision,
  }), /候选文件已修改/);
  const latest = callAppWorkshopTool('show_game_balance', args);
  await writeFile(join(root, 'balance.json'), JSON.stringify(latest.model));
  await assert.rejects(callAppWorkshopTool('export_game_balance', {
    token: latest.token, model: latest.model, exportRevision: latest.exportRevision,
  }), /制作源已修改/);
  const unaffected = '{ "custom": true }';
  await writeFile(join(root, latest.exportPath), unaffected);
  assert.throws(() => callAppWorkshopTool('show_game_balance', args), /已有其他文件/);
  assert.equal(await readFile(join(root, latest.exportPath), 'utf8'), unaffected);
});

test('从项目 GDD 选章节创建模型，经 MCP 保存、重开并由游戏读回', { timeout: 15000 }, async (t) => {
  const root = await project(t);
  await mkdir(join(root, 'design'));
  await writeFile(join(root, 'design', 'GDD.md'),
    '# 游戏设计\n\n## 基础成长\n\n配置信息。\n\n## 试玩调参\n\n将关卡奖励和升级规则绑定到试玩。\n');
  await withMcp(root, async (request) => {
    /** 通过真实工坊 MCP 路由访问创建、应用、保存和导出。 */
    const call = async (name, args) => {
      if (name !== 'show_game_balance') return request('tools/call', { name, arguments: args });
      const shown = await request('tools/call', { name: 'show_app_workshop', arguments: { review: 'game_balance', ...args } });
      const { editorSession, focusReviewId } = shown.structuredContent;
      const opened = await request('tools/call', { name: 'open_workshop_inline_review',
        arguments: { editorId: editorSession, reviewId: focusReviewId, workItemPath: '@project' } });
      return { ...shown, structuredContent: opened.structuredContent.snapshot };
    };
    const openArgs = { projectPath: root, modelPath: 'models/trial.json', gddPath: 'design/GDD.md' };
    const opened = (await call('show_game_balance', openArgs)).structuredContent;
    const second = (await call('show_game_balance', openArgs)).structuredContent;
    assert.equal(opened.modelRevision, 'missing');
    assert.equal(opened.model.gdd.path, '../design/GDD.md');
    assert.match(opened.gddOptions.find(({ section }) => section === '试玩调参').text, /将关卡奖励/u);
    await assert.rejects(readFile(join(root, openArgs.modelPath)), { code: 'ENOENT' });

    const model = await readModel();
    model.gdd = { ...opened.model.gdd, section: '试玩调参' };
    model.axis.label = '试玩进度';
    model.axis.points.push({ id: 'stage-13', label: '第 13 关', value: 13, inputs: { boss: 0 } });
    model.scenarios.push({ ...structuredClone(model.scenarios[1]), id: 'budget', label: '预算优先' });
    metric(model, 'hp').strategy.overrides = { 'stage-05': 225 };
    const args = { token: opened.token, model };
    const blocked = await call('export_game_balance', { ...args, exportRevision: opened.exportRevision });
    assert.match(blocked.content[0].text, /先保存制作源/u);
    const applied = (await call('preview_game_balance', { ...args, includeBaseline: true })).structuredContent;
    assert.equal(applied.gdd.section, '试玩调参');
    assert.equal(applied.baseline.points[4].metrics.hp.value, 270);
    assert.equal(applied.candidate.points[4].metrics.hp.value, 225);
    assert.equal(applied.candidate.scenarios.length, 3);

    const saved = (await call('save_game_balance_model', { ...args, modelRevision: opened.modelRevision })).structuredContent;
    assert.match(saved.modelRevision, /^[0-9a-f]{64}$/u);
    assert.equal(saved.baselineMode, 'saved');
    assert.deepEqual(JSON.parse(await readFile(join(root, openArgs.modelPath), 'utf8')), model);
    const conflicting = await call('save_game_balance_model', { token: second.token, model, modelRevision: second.modelRevision });
    assert.match(conflicting.content[0].text, /制作源已修改/u);
    const exported = (await call('export_game_balance', { ...args, exportRevision: saved.exportRevision })).structuredContent;
    const game = replay('buy', join(root, exported.exportPath));
    assert.equal(game.rows.length, 13);
    assert.equal(game.rows[4].killSeconds, 5);
    compareScenario(game.rows, exported.candidate.scenarios[0].rows);
    const reopened = (await call('show_game_balance', { projectPath: root, modelPath: openArgs.modelPath })).structuredContent;
    assert.equal(reopened.modelRevision, saved.modelRevision);
    assert.deepEqual(reopened.model, model);
  });
});

test('已有模型可以导出结构草稿，重新打开时按新结构对齐基线', async (t) => {
  const root = await project(t, expedition);
  const args = { projectPath: root, modelPath: 'balance.json' };
  const opened = callAppWorkshopTool('show_game_balance', args);
  const model = structuredClone(opened.model);
  model.gdd.section = '远征成长示例';
  model.axis.label = '远征里程碑';
  metric(model, 'experience').strategy.expression = '30 + index';
  await callAppWorkshopTool('export_game_balance', { token: opened.token, model, exportRevision: opened.exportRevision });
  const reopened = callAppWorkshopTool('show_game_balance', args);
  assert.equal(reopened.baselineMode, 'structure');
  assert.equal(reopened.baseline.config.axis.label, '远征里程碑');
  assert.equal(reopened.gdd.section, '远征成长示例');
  assert.equal(reopened.candidate.points[0].metrics.experience.value, 31);
  assert.equal(JSON.parse(await readFile(join(root, 'balance.json'), 'utf8')).axis.label, '远征日');
});

test('新建草稿以实际 GDD 为默认来源，获取其他章节建议时不重写现有模型', { timeout: 15000 }, async (t) => {
  const root = await project(t);
  const newPath = 'gdd-defaults.json';
  await withMcp(root, async (request) => {
    /** 通过真实 MCP 打开 GDD 草稿并请求其他章节的建议。 */
    const call = async (name, args) => {
      if (name !== 'show_game_balance') return request('tools/call', { name, arguments: args });
      const shown = await request('tools/call', { name: 'show_app_workshop', arguments: { review: 'game_balance', ...args } });
      const { editorSession, focusReviewId } = shown.structuredContent;
      const opened = await request('tools/call', { name: 'open_workshop_inline_review',
        arguments: { editorId: editorSession, reviewId: focusReviewId, workItemPath: '@project' } });
      return { ...shown, structuredContent: opened.structuredContent.snapshot };
    };
    const { tools } = await request('tools/list');
    const suggest = tools.find(({ name }) => name === 'suggest_game_balance_model');
    assert.deepEqual(suggest._meta.ui.visibility, ['app']);
    assert.equal(suggest.annotations.readOnlyHint, true);
    const opened = (await call('show_game_balance', {
      projectPath: root, modelPath: newPath, gddPath: 'GDD.md',
    })).structuredContent;
    assert.equal(opened.modelRevision, 'missing');
    assert.equal(opened.model.axis.points.length, 12);
    assert.equal(opened.model.axis.points[4].inputs.boss, 1);
    assert.equal(opened.model.axis.points[9].inputs.boss, 1);
    assert.equal(opened.model.parameters.baseDps, 30);
    assert.equal(opened.model.parameters.upgradeCost, 150);
    assert.equal(opened.model.parameters.upgradeDps, 15);
    assert.ok(opened.model.metrics.some(({ id }) => id === 'killSeconds'));
    assert.deepEqual(opened.model.scenarios.map(({ label }) => label), ['有钱即买', '不购买']);
    assert.ok(opened.inferredDefaults.some(({ status, source }) => status === 'explicit' && source.includes('12')));
    assert.ok(opened.inferredDefaults.some(({ status }) => status === 'placeholder'));
    await assert.rejects(readFile(join(root, newPath)), { code: 'ENOENT' });

    const saved = (await call('show_game_balance', { projectPath: root, modelPath: 'balance.json' })).structuredContent;
    const before = await readFile(join(root, 'balance.json'), 'utf8');
    assert.deepEqual(saved.inferredDefaults, []);
    const response = await call(suggest.name, { token: saved.token, section: opened.model.gdd.section });
    assert.equal(response.structuredContent.model.axis.points.length, 12);
    assert.equal(response.structuredContent.gdd.section, opened.model.gdd.section);
    const denied = await call(suggest.name, { token: saved.token, section: '无此章节' });
    assert.equal(denied.isError, true);
    assert.equal(await readFile(join(root, 'balance.json'), 'utf8'), before);
  });
});

test('GDD 只说明成长方向时，用常见曲线提供能复算的起步配置', async () => {
  const text = await readFile(new URL('GDD.md', arena), 'utf8');
  const { model, defaults } = inferNaturalBalance({ path: 'GDD.md', section: '战斗与经济数值', text });
  const { points } = evaluateBalance(model);
  for (const id of ['reward', 'hp']) {
    assert.ok(points[0].metrics[id].value > 0);
    assert.ok(points.at(-1).metrics[id].value > points[0].metrics[id].value);
  }
  assert.equal(model.parameters.baseDps, 30);
  assert.ok(defaults.some(({ status }) => status === 'inferred'));
});

test('自然语言生成封顶曲线与命名变量，经预览保存后游戏能读回候选', { timeout: 15000 }, async (t) => {
  const root = await project(t);
  await withMcp(root, async (request) => {
    /** 用同一个工坊协议验证预览、保存和游戏候选。 */
    const call = async (name, args) => {
      if (name !== 'show_game_balance') return request('tools/call', { name, arguments: args });
      const shown = await request('tools/call', { name: 'show_app_workshop', arguments: { review: 'game_balance', ...args } });
      const { editorSession, focusReviewId } = shown.structuredContent;
      const opened = await request('tools/call', { name: 'open_workshop_inline_review',
        arguments: { editorId: editorSession, reviewId: focusReviewId, workItemPath: '@project' } });
      return { ...shown, structuredContent: opened.structuredContent.snapshot };
    };
    const opened = (await call('show_game_balance', { projectPath: root, modelPath: 'balance.json' })).structuredContent;
    const description = '通关奖励从 40 金币开始，每关增加 3 金币，最多 60 金币。初始体力为 30 点。变量「补给上限」为 80。新增「休闲玩家」情景。';
    const base = structuredClone(opened.model);
    metric(base, 'hp').strategy.overrides = { 'stage-05': 225 };
    const input = { token: opened.token, section: opened.model.gdd.section, description, model: base };
    const source = await readFile(join(root, 'balance.json'), 'utf8');
    const response = await call('suggest_game_balance_model', input);
    assert.equal(response.isError, undefined, JSON.stringify(response.content));
    const { model } = response.structuredContent;
    assert.equal(model.authoring.description, description);
    const refillId = Object.keys(model.authoring.parameterLabels).find((key) => model.authoring.parameterLabels[key] === '补给上限');
    assert.equal(model.parameters[refillId], 80);
    assert.ok(model.scenarios.some(({ label }) => label === '休闲玩家'));
    const draft = evaluateBalance(model);
    assert.equal(draft.points[0].metrics.reward.value, 40);
    assert.equal(draft.points[4].metrics.reward.value, 52);
    assert.equal(draft.points.at(-1).metrics.reward.value, 60);
    assert.equal(draft.points[4].metrics.hp.value, 225);
    assert.equal(await readFile(join(root, 'balance.json'), 'utf8'), source);
    const saved = await call('save_game_balance_model', { token: opened.token, model, modelRevision: opened.modelRevision });
    assert.equal(saved.isError, undefined, JSON.stringify(saved.content));
    const exported = await call('export_game_balance', { token: opened.token, model, exportRevision: saved.structuredContent.exportRevision });
    const { exportPath, candidate } = exported.structuredContent;
    const result = replay('buy', join(root, exportPath));
    assert.equal(result.rows[4].reward, 52);
    assert.equal(result.rows.at(-1).reward, 60);
    compareScenario(result.rows, candidate.scenarios.find(({ id }) => id === 'buy').rows);
    assert.equal(JSON.parse(await readFile(join(root, 'balance.json'), 'utf8')).authoring.description, description);
  });
});

test('中文命名变量可在曲线说明中引用，未给数值的字段使用明确占位', async () => {
  const text = await readFile(new URL('GDD.md', arena), 'utf8');
  const description = '通关奖励从「奖励起点」开始，每关增加奖励加值，最多 50 金币。变量「奖励起点」为 40。变量「奖励加值」为 3。新增「完成耗时」字段。';
  const { model, defaults } = inferNaturalBalance({ path: 'GDD.md', section: '战斗与经济数值', text, description });
  const reward = metric(model, 'reward');
  const variable = (label) => Object.keys(model.authoring.parameterLabels).find((key) => model.authoring.parameterLabels[key] === label);
  assert.ok(reward.strategy.expression.includes(variable('奖励起点')));
  assert.ok(reward.strategy.expression.includes(variable('奖励加值')));
  assert.deepEqual(evaluateBalance(model).points.slice(0, 5).map((point) => point.metrics.reward.value), [40, 43, 46, 49, 50]);
  assert.ok(defaults.some(({ field, status }) => field === '完成耗时' && status === 'placeholder'));
  const unspecified = inferNaturalBalance({ path: 'GDD.md', section: '战斗与经济数值', text,
    description: '通关奖励从「未定义」开始，每关增加1金币。' });
  assert.ok(unspecified.defaults.some(({ field, status }) => field === '补充描述' && status === 'placeholder'));
});

test('远征 GDD 生成远征日轴、三种情景和累积指标，缺失数值明确待确认', async () => {
  const text = await readFile(new URL('GDD.md', expedition), 'utf8');
  const { model, defaults } = inferBalanceDefaults({ path: 'GDD.md', section: '远征体力与经验', text });
  assert.equal(model.axis.id, 'day');
  assert.equal(model.axis.points.length, 5);
  assert.deepEqual(model.scenarios.map(({ label }) => label), ['基础体力', '额外补给', '体力受限']);
  assert.ok(model.metrics.some(({ id }) => id === 'energyCost'));
  assert.match(metric(model, 'totalExperience').expression, /prev_totalExperience/u);
  assert.ok(defaults.some(({ status }) => status === 'placeholder'));
  assert.equal(evaluateBalance(model).scenarios.length, 3);
});

test('只描述体验的 GDD 仍可生成有效草稿，未声明数值不会被标为原文值', () => {
  const { model, defaults } = inferBalanceDefaults({
    path: 'GDD.md', section: '探索节奏', text: '在幽静的森林探索，音乐跟随天气变化。请先打磨触感。',
  });
  assert.equal(evaluateBalance(model).points.length, model.axis.points.length);
  assert.equal(defaults.some(({ status }) => status === 'explicit'), false);
  assert.ok(defaults.some(({ status }) => status === 'placeholder'));
});

test('没有战斗主题模板时仍能识别通用波次与命名情景', () => {
  const { model, defaults } = inferBalanceDefaults({
    path: 'GDD.md', section: '运输节奏', text: '一共八波运输，分别比较「均匀补给」与「集中补给」两种情景。',
  });
  assert.equal(model.axis.id, 'wave');
  assert.equal(model.axis.points.length, 8);
  assert.deepEqual(model.scenarios.map(({ label }) => label), ['均匀补给', '集中补给']);
  assert.ok(defaults.some(({ status, source }) => status === 'explicit' && source.includes('八波')));
});

test('提取远征中明示的常量，保留小数和对应文句', () => {
  const { model, defaults } = inferBalanceDefaults({ path: 'GDD.md', section: '远征节奏',
    text: '连续三天远征。每天消耗十二点体力，获得 20.5 点经验。经验跨天累计。用「基础」与「增益」两种情景比较剩余体力。「基础」每日体力额度为30。「增益」每日体力额度为45。' });
  const result = evaluateBalance(model);
  assert.equal(result.points[0].metrics.energyCost.value, 12);
  assert.equal(result.points[0].metrics.experience.value, 20.5);
  assert.deepEqual(result.scenarios.map(({ rows }) => rows[0].values.energyRemaining), [18, 33]);
  assert.ok(defaults.some(({ field, status, source }) => field === '获得经验' && status === 'explicit' && source.includes('20.5')));
});

test('分段、插值、取整与覆盖结果明确，错误公式不会吞掉关卡上下文', async () => {
  const model = await readModel();
  metric(model, 'reward').strategy = {
    kind: 'segments', overrides: { 'stage-03': 8.5 }, segments: [
      { from: 1, to: 4, strategy: { kind: 'points', interpolation: 'linear', points: [{ stage: 1, value: 10 }, { stage: 3, value: 19 }] } },
      { from: 5, to: 12, strategy: { kind: 'constant', value: 40 } },
    ],
  };
  const { points } = evaluateBalance(model);
  assert.deepEqual(points.slice(0, 6).map(({ metrics }) => metrics.reward.value), [10, 15, 9, 19, 40, 40]);
  assert.equal(points[2].metrics.reward.base, 19);
  metric(model, 'reward').strategy.segments[1].from = 4;
  assert.throws(() => evaluateBalance(model), /不能重叠/);
  metric(model, 'reward').strategy.segments[1].from = 5;
  metric(model, 'hp').strategy.expression = 'process.exit(0)';
  assert.throws(() => evaluateBalance(model), /(?=.*stage-01)(?=.*血量)/u);
  metric(model, 'hp').strategy.expression = '100 / (index - 1)';
  assert.throws(() => evaluateBalance(model), /(?=.*stage-01)(?=.*无效数值)/u);
});

test('另一套 GDD 驱动不同横轴、指标和三个反馈情景，并可独立导出', async (t) => {
  const root = await project(t, expedition);
  const args = { projectPath: root, modelPath: 'balance.json' };
  const opened = callAppWorkshopTool('show_game_balance', args);
  assert.equal(opened.model.axis.id, 'day');
  assert.equal(opened.baseline.scenarios.length, 3);
  assert.equal(opened.baseline.points[0].metrics.experience.value, 20);
  assert.equal(opened.baseline.scenarios[0].rows[0].values.energyRemaining, 18);
  assert.equal(opened.baseline.scenarios[0].rows[0].values.totalExperience, 20);
  const model = structuredClone(opened.model);
  metric(model, 'experience').strategy.overrides = { [model.axis.points[0].id]: 25 };
  const exported = await callAppWorkshopTool('export_game_balance', {
    token: opened.token, model, exportRevision: opened.exportRevision,
  });
  const artifact = JSON.parse(await readFile(join(root, exported.exportPath), 'utf8'));
  assert.deepEqual(artifact.source.gdd, opened.gdd);
  assert.equal(artifact.config.axis.id, 'day');
  assert.equal(artifact.config.axis.points[0].values.experience, 25);
  assert.equal(Object.hasOwn(artifact.config.axis.points[0].values, 'hp'), false);
  assert.equal(exported.candidate.scenarios[0].rows[0].values.totalExperience, 25);
  assert.deepEqual(evaluateBalanceConfig(artifact.config), exported.candidate.scenarios);
});

test('绑定项目内实际 GDD 章节，相关设计变更会挡住旧快照导出', async (t) => {
  const root = await project(t, expedition);
  const args = { projectPath: root, modelPath: 'balance.json' };
  const opened = callAppWorkshopTool('show_game_balance', args);
  const gddFile = join(root, opened.gdd.path);
  const original = await readFile(gddFile, 'utf8');
  const header = `## ${opened.gdd.section}`;
  assert.ok(original.includes(header));
  await writeFile(gddFile, original.replace(header, `${header}\n\n调整一次行动的体力成本。`));
  await assert.rejects(callAppWorkshopTool('export_game_balance', {
    token: opened.token, model: opened.model, exportRevision: opened.exportRevision,
  }), /GDD 章节已修改/);
  await writeFile(gddFile, `\`\`\`md\n${header}\n示意内容\n\`\`\`\n`);
  assert.throws(() => callAppWorkshopTool('show_game_balance', args), /GDD 须包含唯一/);
});
