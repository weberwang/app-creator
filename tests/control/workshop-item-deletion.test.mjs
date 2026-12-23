import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { appWorkshopTools, callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';

const review = 'review_workshop_cleanup';
const preview = 'preview_workshop_item_deletion';
const apply = 'apply_workshop_item_deletion';

/** 每个项目独占预览目录，令牌与回执不触及开发机上的插件数据。 */
async function setup(t) {
  const { repo, workPath } = await createFixture({ id: 'old-module', stack: 'threejs', type: 'MODULE' });
  const previous = process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(repo, 'previews');
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
    else process.env.WORKSHOP_RESET_PREVIEWS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  const { projectId } = work;
  /** 统一同步异常和异步拒绝，所有工具仅访问当前临时工程。 */
  async function call(name, args, options) {
    return callAppWorkshopTool(name, { projectPath: repo, ...args }, new AbortController().signal, options);
  }
  /** 通过正式初始化生成可被目录扫描发现的同级记录。 */
  async function add(id, project = projectId, type = 'MODULE') {
    const { metadata } = await initializeWork({ repo, args: {
      id, stack: 'threejs', type, 'project-id': project, objective: '登记模块 ' + id,
      // 三维游戏通过场景登记功能依赖，显式选用世界制作路线。
      ...(type === 'SCENE' && { 'design-route': 'world-3d' }),
    } });
    return metadata.workItemPath;
  }
  /** 以实时扫描返回的版本发起预览，避免绑定内部摘要算法。 */
  async function inspect() {
    return call(review, { projectId, mode: 'inspect' });
  }
  /** 只传递卡片持有的身份字段，不能依赖模型建议作为删除授权。 */
  async function prepare({ workItemPath, version }) {
    return call(preview, { projectId, workItemPath, version });
  }
  /** 使用保留的工作项作为锚点，以便删除后再次读取概览。 */
  async function overview(workItemPath) {
    return call('read_app_workshop_stage', { stageId: 'scene-production', moduleOverview: true, workItemPath });
  }
  return { repo, workPath, work, projectId, call, add, inspect, prepare, overview };
}

test('模型只能提交清理建议，未列出的模块默认保留，建议不会自动删除', async (t) => {
  const { repo, workPath, work, projectId, add, overview } = await setup(t);
  const sibling = await add('active-module');
  for (const name of [preview, apply]) {
    assert.deepEqual(appWorkshopTools.find(tool => tool.name === name)?._meta?.ui?.visibility, ['app']);
  }
  assert.equal((await overview(sibling)).deletionReview.assessed, false);
  await withWorkshopMcp(repo, async (raw) => {
    /** 通过真实协议确认模型可用入口及结构化响应。 */
    async function request(args) {
      const result = await raw(review, { projectPath: repo, projectId, ...args });
      assert.ok(!result.isError, result.content[0].text);
      return result.structuredContent;
    }
    const scan = await request({ mode: 'inspect' });
    assert.equal(scan.projectId, projectId);
    assert.ok(scan.basis);
    assert.deepEqual(new Set(scan.items.map(item => item.workItemPath)), new Set([workPath, sibling]));
    const reason = '旧机制已由当前模块取代';
    await request({ mode: 'recommend', basis: scan.basis,
      recommendations: [{ workItemPath: workPath, recommendation: 'delete', reason }] });
    const { deletionReview } = await overview(sibling);
    assert.equal(deletionReview.assessed, true);
    const old = deletionReview.items.find(item => item.workItemPath === workPath);
    assert.equal(old.recommendation, 'delete');
    assert.equal(old.reason, reason);
    assert.equal(deletionReview.items.find(item => item.workItemPath === sibling).recommendation, 'keep');
    assert.deepEqual(await readWork(repo, workPath), work);
  });
});

test('未推荐也能手动预览，放弃预览或使用无效令牌不会修改工作项', async (t) => {
  const { repo, workPath, work, call, inspect, prepare } = await setup(t);
  const [item] = (await inspect()).items;
  assert.ok(item.eligible && item.version && item.title);
  const prompt = await prepare(item);
  assert.ok(prompt.token);
  assert.equal(prompt.title, item.title);
  assert.ok(prompt.warnings.length > 0);
  // 卡片取消时不发确认请求，再读一次扫描结果应仍为原版本。
  assert.equal((await inspect()).items[0].version, item.version);
  await assert.rejects(call(apply, { token: 'invalid-token' }));
  assert.deepEqual(await readWork(repo, workPath), work);
});

test('重复、额外字段、受保护模块和错误路径的建议均整批拒绝', async (t) => {
  const { repo, workPath, work, projectId, call, add, inspect, overview } = await setup(t);
  const sibling = await add('consumer', projectId, 'SCENE');
  const consumer = await readWork(repo, sibling);
  consumer.visual.functionDependencies = [{ workItemRef: { path: workPath } }];
  await putJson(repo, sibling, consumer);
  const { basis, items } = await inspect();
  assert.equal(items.find(row => row.workItemPath === workPath).eligible, false);
  assert.equal(items.find(row => row.workItemPath === sibling).eligible, true);
  const candidate = { workItemPath: sibling, recommendation: 'delete', reason: '取消这项功能' };
  const request = { projectId, mode: 'recommend', basis, recommendations: [candidate] };
  // 混合有效与无效条目，防止前半批已保存、后半批才报错。
  for (const invalid of [
    { recommendations: [candidate, { ...candidate, recommendation: 'keep' }] },
    { recommendations: [{ ...candidate, confirmed: true }] },
    { confirmed: true },
    { recommendations: [candidate, { ...candidate, workItemPath: workPath }] },
    { recommendations: [candidate, { ...candidate, workItemPath: '.workflow-control/work-items/missing.json' }] },
    { recommendations: [{ ...candidate, workItemPath: '.workflow-control/evidence/consumer.json' }] },
  ]) {
    await assert.rejects(call(review, { ...request, ...invalid }), JSON.stringify(invalid));
    assert.equal((await overview(sibling)).deletionReview.assessed, false);
  }
  assert.deepEqual(await readWork(repo, workPath), work);
  assert.deepEqual(await readWork(repo, sibling), consumer);
});

test('删除与阶段重置的真实预览令牌不能交叉确认', async (t) => {
  const { repo, workPath, work, call, inspect, prepare } = await setup(t);
  const stage = 'requirements-scope';
  const { metadata } = await initializeWork({ repo, args: {
    id: 'reset-project', 'project-id': 'reset-project', type: 'PROJECT', stack: 'flutter', stage, objective: '独立规划',
  } });
  const target = await readWork(repo, metadata.workItemPath);
  const reset = await call('preview_app_workshop_reset', {
    workItemPath: metadata.workItemPath, targetStage: stage, reason: '重新确认范围',
  });
  const deletion = await prepare((await inspect()).items[0]);
  assert.ok(reset.token && deletion.token && reset.token !== deletion.token);
  await assert.rejects(call(apply, { token: reset.token }));
  await assert.rejects(call('apply_app_workshop_reset', { token: deletion.token }));
  assert.deepEqual(await readWork(repo, workPath), work);
  assert.deepEqual(await readWork(repo, metadata.workItemPath), target);
});

test('确认只归档所选记录，扫描排除归档，拒绝同 ID 重建且重复确认幂等', async (t) => {
  const { repo, workPath, work, call, add, inspect, prepare, overview } = await setup(t);
  const sibling = await add('active-module');
  const before = await readWork(repo, sibling);
  const code = await put(repo, 'src/module.js', 'export const active = true;\n');
  const evidence = await put(repo, work.evidenceRoot + '/proof.md', '原始证据\n');
  const item = (await inspect()).items.find(row => row.workItemPath === workPath);
  const { token } = await prepare(item);
  const receipt = await call(apply, { token });
  assert.equal(receipt.deletedPath, workPath);
  assert.match(receipt.archivePath, /^\.workflow-control\/deleted-work-items\//u);
  assert.deepEqual(await readWork(repo, receipt.archivePath), work);
  // 归档原文仍可追溯，但任何显式路径都不能让工坊或控制器把它当作活动项。
  await assert.rejects(call('read_app_workshop', { workItemPath: receipt.archivePath }), /已归档/u);
  assert.throws(() => loadWork(repo, receipt.archivePath), /已归档/u);
  await assert.rejects(readWork(repo, workPath), { code: 'ENOENT' });
  assert.deepEqual(await readWork(repo, sibling), before);
  assert.equal(await readFile(join(repo, code), 'utf8'), 'export const active = true;\n');
  assert.equal(await readFile(join(repo, evidence), 'utf8'), '原始证据\n');
  assert.deepEqual((await inspect()).items.map(row => row.workItemPath), [sibling]);
  assert.deepEqual((await overview(sibling)).moduleOverview.map(row => row.workItemPath), [sibling]);
  const archive = join(repo, '.workflow-control', 'deleted-work-items');
  const entries = await readdir(archive, { recursive: true });
  // 证据和审阅索引按 ID 组织，初始化必须拒绝继承旧模块的记录。
  await assert.rejects(add(work.workItemId), { code: 'ALREADY_EXISTS', message: /删除存档/u });
  assert.deepEqual(await call(apply, { token }), receipt);
  await assert.rejects(readWork(repo, workPath), { code: 'ENOENT' });
  assert.deepEqual(await readWork(repo, receipt.archivePath), work);
  assert.deepEqual(await readdir(archive, { recursive: true }), entries);
});

test('真实工坊连接中确认删除最后一个模块后，重复确认仍返回原回执且列表为空', async (t) => {
  const { repo, workPath, projectId } = await setup(t);
  await withWorkshopMcp(repo, async (raw) => {
    /** 用同一连接验证工具调用、回执序列化和删除后的工坊状态。 */
    async function request(name, args = {}) {
      const result = await raw(name, { projectPath: repo, ...args });
      assert.ok(!result.isError, result.content[0].text);
      return result.structuredContent;
    }
    const { basis, items } = await request(review, { mode: 'inspect', projectId });
    assert.deepEqual(items.map(item => item.workItemPath), [workPath]);
    await request(review, { mode: 'recommend', projectId, basis,
      recommendations: [{ workItemPath: workPath, recommendation: 'delete', reason: '误建的空模块' }] });
    // 建议写入后版本会变化，卡片必须用新一轮概览里的版本发起预览。
    const { deletionReview } = await request('read_app_workshop_stage', {
      stageId: 'scene-production', moduleOverview: true, workItemPath: workPath,
    });
    const [item] = deletionReview.items;
    assert.equal(item.recommendation, 'delete');
    const { token } = await request(preview, { projectId, workItemPath: workPath, version: item.version });
    const receipt = await request(apply, { token });
    assert.equal(receipt.deletedPath, workPath);
    assert.equal(Object.hasOwn(receipt, 'nextWorkItemPath'), false);
    assert.deepEqual(await request(apply, { token }), receipt);
    assert.deepEqual((await request('read_app_workshop')).workItems, []);
  });
});

test('阶段 5 工作项变化后拒绝旧建议、旧版本预览和已签发的确认令牌', async (t) => {
  const { repo, workPath, work, projectId, call, inspect, prepare } = await setup(t);
  const { basis, items: [item] } = await inspect();
  const { token } = await prepare(item);
  const changed = { ...work, revision: work.revision + 1, objective: '改为继续开发' };
  await putJson(repo, workPath, changed);
  await assert.rejects(call(review, { projectId, mode: 'recommend', basis,
    recommendations: [{ workItemPath: workPath, recommendation: 'delete', reason: '过期的判断' }] }));
  await assert.rejects(prepare(item));
  await assert.rejects(call(apply, { token }));
  assert.deepEqual(await readWork(repo, workPath), changed);
});

test('等待工作项锁期间目标被修改，获取锁后须重新核验', async (t) => {
  const { repo, workPath, work, call, inspect, prepare } = await setup(t);
  const { token } = await prepare((await inspect()).items[0]);
  let confirmation;
  const changed = { ...work, revision: work.revision + 1 };
  await withWorkLock(repo, workPath, async () => {
    // 先让确认进入锁队列，持锁方随后写入新版，避免用固定延时猜测竞争顺序。
    const pending = call(apply, { token });
    confirmation = Promise.allSettled([pending]);
    await setImmediate();
    assert.equal(await Promise.race([confirmation, Promise.resolve('等待中')]), '等待中');
    assert.deepEqual(await readWork(repo, workPath), work);
    await putJson(repo, workPath, changed);
  });
  assert.equal((await confirmation)[0].status, 'rejected');
  assert.deepEqual(await readWork(repo, workPath), changed);
});

test('即使有其他项目的真实版本或伪造阶段字段，也不能越界预览删除', async (t) => {
  const { repo, projectId, call, add, inspect, prepare } = await setup(t);
  const foreign = await add('other-module', 'other-project');
  const foreignScan = await call(review, { projectId: 'other-project', mode: 'inspect' });
  const [item] = foreignScan.items;
  assert.equal(item.workItemPath, foreign);
  assert.ok(!(await inspect()).items.some(row => row.workItemPath === foreign));
  await assert.rejects(prepare(item));
  const foundation = await add('foundation', projectId, 'FOUNDATION');
  const forged = { ...await readWork(repo, foundation), stageId: 'scene-production' };
  await putJson(repo, foundation, forged);
  const row = (await inspect()).items.find(entry => entry.workItemPath === foundation);
  assert.ok(!row?.eligible);
  await assert.rejects(prepare({ workItemPath: foundation, version: row?.version ?? item.version }));
  assert.deepEqual(await readWork(repo, foundation), forged);
  assert.equal((await readWork(repo, foreign)).projectId, 'other-project');
});

test('确认前新增路径引用时拒绝删除，并在下一次扫描中说明阻塞原因', async (t) => {
  const { repo, workPath, work, projectId, call, add, inspect, prepare } = await setup(t);
  const sibling = await add('consumer', projectId, 'SCENE');
  const item = (await inspect()).items.find(row => row.workItemPath === workPath);
  const { token } = await prepare(item);
  const consumer = await readWork(repo, sibling);
  consumer.visual.functionDependencies = [{ workItemRef: { path: workPath } }];
  await putJson(repo, sibling, consumer);
  await assert.rejects(call(apply, { token }));
  const { items } = await inspect();
  assert.equal(items.find(row => row.workItemPath === sibling).eligible, true);
  const blocked = items.find(row => row.workItemPath === workPath);
  assert.deepEqual(blocked.referencedBy, [sibling]);
  assert.equal(blocked.eligible, false);
  assert.ok(blocked.blockedReason);
  await assert.rejects(prepare(blocked));
  assert.deepEqual(await readWork(repo, workPath), work);
  assert.deepEqual(await readWork(repo, sibling), consumer);
});

test('逐项确认推荐删除时保留其他建议，手动删除保留项后需重新分析', async (t) => {
  const { workPath, projectId, call, add, inspect, prepare, overview } = await setup(t);
  const second = await add('second-module');
  const third = await add('third-module');
  const keep = await add('current-module');
  const recommendations = [
    { workItemPath: workPath, recommendation: 'delete', reason: '旧入口已下线' },
    { workItemPath: second, recommendation: 'delete', reason: '新入口已替代' },
    { workItemPath: third, recommendation: 'delete', reason: '重复登记' },
    { workItemPath: keep, recommendation: 'keep', reason: '当前主入口' },
  ];
  await call(review, { projectId, mode: 'recommend', basis: (await inspect()).basis, recommendations });
  // 每次都读取最新版本确认单项，检查剩余建议及理由没有被整批清空。
  for (const [index, path] of [workPath, second, keep].entries()) {
    const item = (await inspect()).items.find(row => row.workItemPath === path);
    assert.equal(item.recommendation, path === keep ? 'keep' : 'delete');
    const { token } = await prepare(item);
    assert.equal((await call(apply, { token })).deletedPath, path);
    const { deletionReview } = await overview(third);
    if (path === keep) {
      assert.equal(deletionReview.assessed, false);
      assert.deepEqual(deletionReview.items.map(row => row.workItemPath), [third]);
      assert.equal(deletionReview.items[0].recommendation, undefined);
    } else {
      assert.equal(deletionReview.assessed, true);
      assert.equal(deletionReview.items.length, recommendations.length - index - 1);
      for (const expected of recommendations.slice(index + 1)) {
        const current = deletionReview.items.find(row => row.workItemPath === expected.workItemPath);
        assert.equal(current.recommendation, expected.recommendation);
        assert.equal(current.reason, expected.reason);
      }
    }
  }
});

test('未保存的审阅草稿阻止预览，也阻止确认预览后才开始编辑的工作项', async (t) => {
  const { repo, workPath, work, projectId, call, inspect, prepare } = await setup(t);
  const [item] = (await inspect()).items;
  /** 模拟宿主只对当前项目的指定工作项持有未保存草稿。 */
  function isEditing(project, path) {
    return project === realpathSync(repo) && path === workPath;
  }
  const input = { projectId, workItemPath: workPath, version: item.version };
  await assert.rejects(call(preview, input, { isEditing }), /草稿/u);
  const { token } = await prepare(item);
  await assert.rejects(call(apply, { token }, { isEditing }), /草稿/u);
  assert.deepEqual(await readWork(repo, workPath), work);
});
