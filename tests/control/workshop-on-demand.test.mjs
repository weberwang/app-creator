import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { STAGES } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { frozenReview, put, putJson } from './controller-fixture.mjs';
import { mount } from './workshop-refresh-view-harness.mjs';

/** 记录真实读取量。耗时用作观察值，不要求慢机器在固定时限内完成。 */
function observe(t, title, read) {
  const original = fs.readFileSync, paths = [];
  let bytes = 0;
  /** 文件内容只计字节数，不保留二进制数据。 */
  fs.readFileSync = function track(path, ...args) {
    const data = original.call(this, path, ...args);
    paths.push(path);
    bytes += Buffer.byteLength(data);
    return data;
  };
  syncBuiltinESMExports();
  const start = performance.now();
  try { return { data: read(), paths }; }
  finally {
    fs.readFileSync = original;
    syncBuiltinESMExports();
    t.diagnostic([title, paths.length + ' 次', bytes + ' 字节', (performance.now() - start).toFixed(1) + ' ms'].join(' · '));
  }
}

/** 集成和验收各有两项，使用相同标题验证必须以工作项身份隔离。 */
async function fixture(t) {
  const repo = await mkdtemp(join(tmpdir(), 'workshop-directory-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const rows = [];
  for (const n of [6, 7, 8]) for (const suffix of ['a', 'b']) {
    const id = n + suffix;
    const document = await put(repo, 'reports/' + id + '.md', '测试正文 ' + id);
    const path = '.workflow-control/work-items/' + id + '.json';
    const work = { schemaVersion: '1.0', workItemType: n === 8 ? 'RELEASE' : 'INTEGRATION',
      projectId: 'test', workItemId: id, stageId: STAGES[n - 1], objective: '工作项', globalState: 'INTAKE',
      stack: 'flutter', evidenceRoot: 'audit/' + id, planningRef: await frozenReview(repo, document) };
    await putJson(repo, path, work);
    rows.push({ path, document, work });
  }
  return { repo, rows };
}

test('阶段 1–4 近期为空时不预读，显式分页、聚焦与附件均限定在同项目同技术栈', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'workshop-early-stages-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const shared = await frozenReview(repo, await put(repo, 'reports/shared.md', '共用材料'));
  /** 两项引用同一路径，验证附件身份仍与本页工作项绑定。 */
  async function create(type, suffix, time, projectId = 'test', stack = 'phaser') {
    const id = type + '-' + suffix;
    const path = '.workflow-control/work-items/' + id + '.json';
    const work = { schemaVersion: '1.0', workItemType: type, workItemId: id, projectId, stack,
      stageId: type === 'PROJECT' ? STAGES[2] : STAGES[3], objective: '同名工作项',
      globalState: suffix === 'old' ? 'INTAKE' : 'COMPLETE', evidenceRoot: 'audit/' + id };
    if (type === 'PROJECT') {
      work.gameStageRefs = {};
      for (const stage of [1, 2, 3]) {
        const field = ['conceptRef', 'productRef', 'architectureRef'][stage - 1];
        work.gameStageRefs[stage] = await frozenReview(repo, await putJson(repo, 'reports/' + id + stage + '.json',
          { stage, workItemId: id, [field]: shared }));
      }
    } else work.planningRef = shared;
    await putJson(repo, path, work);
    await utimes(join(repo, path), time, time);
    return { path, id, title: work.objective };
  }
  for (const type of ['PROJECT', 'FOUNDATION']) {
    const older = await create(type, 'old', 100);
    const latest = await create(type, 'recent', 200);
    const foreign = await create(type, 'foreign', 300, 'other');
    const otherStack = await create(type, 'stack', 400, 'test', 'threejs');
    // 预热目录后观察读盘，避免将发现工作项所需的目录索引误算为正文读取。
    readAppWorkshop(repo, { workItemPath: older.path });
    for (const stageId of type === 'PROJECT' ? STAGES.slice(0, 3) : [STAGES[3]]) {
      const args = { stageId, workItemPath: older.path, view: 'summary' };
      const empty = observe(t, stageId + ' 近期空目录', () => readAppWorkshopStage(repo, args));
      assert.equal(empty.data.workPage.recentCount, 0);
      assert.equal(empty.data.workPage.total, 2);
      assert.deepEqual(empty.data.workPage.items, []);
      assert.equal(empty.paths.length, 0);
      const { data, paths } = observe(t, stageId, () => readAppWorkshopStage(repo, { ...args, limit: 1 }));
      assert.deepEqual(data.workPage, { offset: 0, limit: 1, total: 2, items: [latest] });
      assert.equal(data.imageScope, undefined);
      assert.ok(!paths.some(path => String(path).endsWith('.md') || [older, foreign, otherStack].some(row => String(path).includes(row.id))));
      const second = readAppWorkshopStage(repo, { ...args, offset: 1 });
      assert.deepEqual(second.workPage, { offset: 1, limit: 1, total: 2, items: [older] });
      if (type === 'FOUNDATION') assert.equal(second.imageScope.workItemPath, older.path);
      assert.deepEqual(readAppWorkshopStage(repo, { ...args, focusPath: older.path }).workPage, second.workPage);
      for (const row of [foreign, otherStack]) {
        assert.throws(() => readAppWorkshopStage(repo, { ...args, focusPath: row.path }), /不属于/);
      }
      const attachment = { ...args, view: 'attachment', attachmentId: second.outputs[0].attachmentId };
      assert.notEqual(data.outputs[0].attachmentId, attachment.attachmentId);
      // 未指定页码时只允许访问首页，不能借共用路径读取第二页的附件。
      assert.throws(() => readAppWorkshopStage(repo, attachment), /附件/);
      for (const target of [{ offset: 1 }, { focusPath: older.path }]) {
        assert.equal(readAppWorkshopStage(repo, { ...attachment, ...target }).output.path, shared.path);
      }
    }
  }
});

test('阶段 6–8 目录、单项和附件独立读取，拒绝跨项请求并沿用原路径读取附件', async t => {
  const { repo, rows } = await fixture(t);
  const workItemPath = rows[0].path;
  const cold = observe(t, '首次打开', () => readAppWorkshop(repo, { workItemPath }));
  assert.equal(cold.data.workItems.length, rows.length);
  assert.ok(!cold.paths.some(path => String(path).endsWith('.md')));
  const warm = observe(t, '复用目录', () => readAppWorkshop(repo, { workItemPath }));
  assert.equal(warm.data.stageStamp, cold.data.stageStamp);
  assert.equal(warm.paths.length, 0);
  const changed = rows.at(-1);
  await putJson(repo, changed.path, { ...changed.work, objective: '修订后的发布工作项' });
  const next = observe(t, '单项修改', () => readAppWorkshop(repo, { workItemPath }));
  assert.deepEqual(next.paths, [join(repo, changed.path)]);
  assert.notEqual(next.data.stageStamp, warm.data.stageStamp);
  assert.equal(next.data.current.changeStamp, warm.data.current.changeStamp);
  for (const stageId of STAGES.slice(5)) {
    const args = { stageId, workItemPath, view: 'summary' };
    const { data, paths } = observe(t, stageId, () => readAppWorkshopStage(repo, args));
    assert.equal(paths.length, 0);
    assert.equal(data.stagePage.total, 2);
    assert.equal(data.stagePage.recentCount, 2);
    assert.equal(data.stagePage.items.length, 2);
    assert.equal(readAppWorkshopStage(repo, { ...args, limit: 1 }).stagePage.items.length, 1);
    assert.equal(data.outputs.length, 0);
    const ownerPath = data.stagePage.items[0].path;
    const other = readAppWorkshopStage(repo, { ...args, offset: 1 }).stagePage.items[0].path;
    assert.notEqual(other, ownerPath);
    const detail = { ...args, view: 'detail', ownerPath };
    assert.throws(() => readAppWorkshopStage(repo, { ...detail, ownerPath: rows.find(x => x.work.stageId !== stageId).path }), /不属于/);
    if (stageId === 'release') {
      const [first, second] = data.stagePage.platforms;
      for (const { id, modes } of [first, second]) {
        assert.ok(modes.length);
        for (const mode of modes) {
          const result = readAppWorkshopStage(repo, { ...args, view: 'detail', platformId: id, selectedMode: mode.id });
          assert.deepEqual(result.platformRelease.platforms.map(x => x.id), [id]);
          assert.deepEqual(Object.keys(result.platformRelease.platforms[0].values.modes), [mode.id]);
        }
      }
      continue;
    }
    const result = observe(t, stageId + ' 单项', () => readAppWorkshopStage(repo, detail));
    assert.ok(!result.paths.includes(join(repo, other)));
    assert.ok(!result.paths.some(path => String(path).endsWith('.md')));
    const [{ attachmentId, html }] = result.data.outputs;
    assert.equal(html, undefined);
    assert.match(attachmentId, /^[A-Za-z0-9_-]+$/);
    const attachment = { ...detail, view: 'attachment', attachmentId };
    const row = rows.find(x => x.path === ownerPath);
    const opened = observe(t, stageId + ' 附件', () => readAppWorkshopStage(repo, attachment));
    assert.match(opened.data.output.html, new RegExp(row.work.workItemId));
    assert.deepEqual(opened.paths.filter(path => String(path).endsWith('.md')), [join(repo, row.document)]);
    assert.throws(() => readAppWorkshopStage(repo, { ...attachment, ownerPath: other }), /附件/);
    await put(repo, row.document, '新版本');
    assert.match(readAppWorkshopStage(repo, attachment).output.html, /新版本/);
  }
});

/** 使用正式进度栏事件，不绕过异步请求和界面版本检查。 */
function panel(read, initial = {}) {
  const stages = STAGES.map((id, index) => ({ id, number: index + 1, label: id }));
  const item = { path: 'a.json', id: 'a', projectId: 'test', stageId: STAGES[5], changeStamp: 'a' };
  const ui = mount({ stages, current: item, workItems: [item], stageStamp: 'first', ...initial }, {}, {
    read_app_workshop_stage: read,
  });
  /** 按阶段编号触发用户点击。 */
  function click(number) { ui.get('workshop-stages').children[number - 1].children[0].emit('click'); }
  return { ...ui, click };
}

/** 从真实渲染内容定位操作，不依赖卡片嵌套层级。 */
function find(root, label) {
  if (root.textContent === label) return root;
  for (const child of root.children) {
    const match = find(child, label);
    if (match) return match;
  }
}

test('产品阶段自动补齐近期工作项，再展开历史时保留每份附件原属路径和标题', async () => {
  const calls = [];
  const ui = panel(args => {
    calls.push(args);
    const { stageId, offset = 0, view, attachmentId } = args;
    if (view === 'attachment') return { stageId, attachmentId, output: { kind: 'markdown', html: '内容', title: '原稿' } };
    return { stageId, workPage: { total: 3, recentCount: 2, limit: 1, offset,
      items: [{ path: offset + '.json', title: '方案' + offset }] },
      outputs: [{ kind: 'markdown', title: '正文', attachmentId: String(offset) }], reviews: [] };
  });
  const list = ui.get('workshop-preview-content');
  const outputs = ui.get('workshop-outputs');
  ui.click(2);
  await ui.settle();
  assert.deepEqual(calls.map(row => row.offset ?? 0), [0, 1]);
  assert.equal(outputs.children.length, 2);
  find(list, '加载剩余全部').emit('click');
  await ui.settle();
  assert.deepEqual(calls.map(row => row.offset ?? 0), [0, 1, 2]);
  for (const [index, card] of outputs.children.entries()) {
    assert.ok(find(card, '方案' + index + ' · 正文'));
    find(card, '查看正文').emit('click');
    await ui.settle();
    assert.equal(calls.at(-1).focusPath, index + '.json');
  }
});

test('工作项移出最近三天后重读目录，历史仅一项时仍可主动查看', async () => {
  const calls = [];
  const ui = panel(args => {
    calls.push(args);
    const visible = calls.length === 1 || args.limit === 1;
    const items = visible ? [{ path: 'a.json', title: '旧稿' }] : [];
    return { stageId: args.stageId, workPage: { total: 1, limit: items.length, offset: 0, items,
      recentCount: items.length, recentUntil: Date.now() - 1 },
      outputs: visible ? [{ kind: 'markdown', title: '正文', attachmentId: '1' }] : [], reviews: [] };
  });
  const list = ui.get('workshop-preview-content');
  ui.click(2);
  await ui.settle();
  ui.click(2);
  await ui.settle();
  assert.equal(calls.length, 2);
  // 空目录仍展示状态文案，以正文入口是否存在判断旧稿是否已移出。
  assert.equal(find(ui.get('workshop-outputs'), '查看正文'), undefined);
  find(list, '加载剩余全部').emit('click');
  await ui.settle();
  assert.equal(calls.at(-1).limit, 1);
  assert.ok(find(ui.get('workshop-outputs'), '查看正文'));
});

test('产品阶段展开失败可重试，重复点击不重发，合并后的正文只读取原工作项', async () => {
  const calls = [];
  let fail = true;
  const ui = panel(args => {
    calls.push(args);
    const { stageId, offset = 0, view, attachmentId } = args;
    if (view === 'attachment') return { stageId, attachmentId, output: { kind: 'markdown', html: '内容', title: '原稿' } };
    if (offset && fail) { fail = false; throw new Error('暂时不可用'); }
    return { stageId, workPage: { total: 2, limit: 1, offset, items: [{ path: offset + '.json', title: '方案' + offset }] },
      outputs: [{ kind: 'markdown', title: '正文', attachmentId: String(offset) }], reviews: [] };
  });
  const list = ui.get('workshop-preview-content');
  const outputs = ui.get('workshop-outputs');
  ui.click(2);
  await ui.settle();
  assert.equal(calls.length, 1);
  const more = find(list, '加载剩余全部');
  more.emit('click');
  more.emit('click');
  await ui.settle();
  assert.equal(calls.length, 2);
  assert.ok(find(list, '暂时不可用'));
  assert.equal(outputs.children.length, 1);
  find(list, '加载剩余全部').emit('click');
  await ui.settle();
  assert.equal(find(list, '加载剩余全部'), undefined);
  assert.equal(outputs.children.length, 2);
  find(outputs.children[1], '查看正文').emit('click');
  await ui.settle();
  assert.equal(calls.at(-1).focusPath, '1.json');
  assert.equal(calls.at(-1).attachmentId, '1');
});

test('首屏不请求详情，重复点击合并读取，迟到的响应不能覆盖新阶段', async () => {
  const calls = [];
  const ui = panel(args => new Promise(resolve => calls.push({ args, resolve })));
  await ui.settle();
  assert.equal(calls.length, 0);
  ui.click(2); ui.click(2); ui.click(4); ui.click(3);
  assert.deepEqual(calls.map(row => row.args.stageId), [STAGES[1], STAGES[3], STAGES[2]]);
  for (const { args, resolve } of calls.reverse()) {
    resolve({ stageId: args.stageId, outputs: [{ title: args.stageId, kind: 'markdown', html: '正文' }] });
    await ui.settle();
  }
  assert.ok(find(ui.get('workshop-outputs'), STAGES[2]));
  ui.click(4);
  await ui.settle();
  assert.equal(calls.length, 3);
  assert.ok(find(ui.get('workshop-outputs'), STAGES[3]));
});

test('后续阶段从目录点击单项，证据失败后可重试，返回目录不加载其他项', async () => {
  for (const n of [6, 7, 8]) {
    const calls = [];
    let retry = false;
    const ui = panel(({ stageId, view, ownerPath, platformId, selectedMode, attachmentId }) => {
      calls.push({ view, ownerPath, platformId, selectedMode, attachmentId });
      if (view === 'summary') return { stageId, stagePage: { total: n === 8 ? 0 : 1, offset: 0, limit: 10,
        items: n === 8 ? [] : [{ path: 'a.json', title: '本批次' }], ...(n === 8 && { platforms: [{ id: 'android', label: '安卓', modes: [{ id: 'debug', label: '调试版' }] }] }) } };
      if (view === 'attachment') {
        if (!retry) { retry = true; throw new Error('暂时无法读取'); }
        return { stageId, attachmentId, output: { title: '验证正文', kind: 'markdown', html: '内容' } };
      }
      if (platformId) return { stageId, platformRelease: { platforms: [{ id: platformId, requests: [] }] } };
      return { stageId, reviews: [], outputs: [{ title: '验收报告', kind: 'markdown', attachmentId: 'report' }] };
    });
    const list = ui.get('workshop-preview-content');
    ui.click(n);
    await ui.settle();
    assert.equal(calls.length, 1);
    find(list, n === 8 ? '调试版' : '查看详情').emit('click');
    await ui.settle();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].view, 'detail');
    if (n === 8) assert.equal(calls[1].selectedMode, 'debug');
    assert.equal(n === 8 ? calls[1].platformId : calls[1].ownerPath, n === 8 ? 'android' : 'a.json');
    if (n !== 8) {
      const outputs = ui.get('workshop-outputs');
      find(outputs, '查看正文').emit('click');
      await ui.settle();
      find(outputs, '重试').emit('click');
      await ui.settle();
      assert.ok(find(outputs, '验证正文'));
      assert.equal(calls.at(-1).attachmentId, 'report');
    }
    find(list, '返回列表').emit('click');
    await ui.settle();
    assert.ok(find(list, n === 8 ? '调试版' : '查看详情'));
    assert.equal(calls.filter(call => call.view === 'detail').length, 1);
  }
});

test('阶段 7 仅展开清单，选择验收记录、日志或录像后才读取对应文件', async t => {
  const { repo, rows } = await fixture(t);
  const { path, work } = rows[2];
  const proof = await frozenReview(repo, await putJson(repo, 'results/pass.json', {
    workItemId: work.workItemId, caseId: 'checkout', status: 'PASS',
  }));
  const log = await frozenReview(repo, await put(repo, 'results/test.log', '测试完成'));
  const media = await frozenReview(repo, await put(repo, 'results/run.mp4', Buffer.from('000000106674797069736f6d00000000', 'hex')));
  const integrationEvidenceRef = await frozenReview(repo, await putJson(repo, 'results/manifest.json', {
    workItemId: work.workItemId, cases: [{ caseId: 'checkout', objectIds: ['store', 'cart'], evidenceRef: proof }], items: [log, media],
  }));
  await putJson(repo, path, { ...work, integrationEvidenceRef });
  const args = { stageId: work.stageId, workItemPath: path, ownerPath: path, view: 'detail' };
  const { data, paths } = observe(t, '证据目录', () => readAppWorkshopStage(repo, args));
  assert.match(data.summaries[0].items[0], /checkout.*store.*cart/);
  for (const ref of [proof, log, media]) assert.ok(!paths.includes(join(repo, ref.path)));
  for (const [index, ref] of [proof, log, media].entries()) {
    const { attachmentId } = data.outputs[index + 2];
    const opened = observe(t, ref.path, () => readAppWorkshopStage(repo, { ...args, view: 'attachment', attachmentId }));
    assert.equal(opened.data.output.path, ref.path);
    if (ref === media) assert.match(opened.data.output.dataUrl, /^data:video\/mp4;base64,/);
    for (const peer of [proof, log, media]) assert.equal(opened.paths.includes(join(repo, peer.path)), ref === peer);
  }
});

test('其他批次换版后复用当前详情，当前批次换版时只重读当前项', async () => {
  const calls = [];
  const current = { id: 'first', path: 'a.json', projectId: 'p', stageId: STAGES[5], changeStamp: '1' };
  const sibling = { ...current, id: 'second', path: 'b.json' };
  const ui = panel(({ stageId, ownerPath }) => {
    calls.push(ownerPath);
    return ownerPath ? { stageId, reviews: [], outputs: [] }
      : { stageId, stagePage: { total: 1, items: [{ title: '当前批次', path: current.path }], limit: 10, offset: 0 } };
  }, { current, workItems: [current, sibling] });
  ui.click(6);
  await ui.settle();
  find(ui.get('workshop-preview-content'), '查看详情').emit('click');
  await ui.settle();
  ui.latest.workItems = [current, { ...sibling, changeStamp: '2' }];
  ui.latest.stageStamp = 'second';
  ui.reads[0].resolve({ revision: 1, stageStamp: 'second' });
  await ui.settle();
  assert.deepEqual(calls, [undefined, current.path]);
  ui.latest.workItems = [{ ...current, changeStamp: '3' }, sibling];
  ui.latest.stageStamp = 'third';
  ui.window.emit('focus');
  ui.reads[1].resolve({ revision: 2, stageStamp: 'third' });
  await ui.settle();
  assert.deepEqual(calls, [undefined, current.path, current.path]);
});
