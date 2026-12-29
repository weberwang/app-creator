import assert from 'node:assert/strict';
import { projectReviewKey } from '../../skills/app-workflow-control/scripts/runtime/project-review-storage.mjs';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { readWorkshopStageStamp, watchWorkshopStages } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { createWorkshopRefresh } from '../../skills/app-workflow-control/scripts/runtime/workshop-refresh.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { atomicWriteJson } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { recordWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';

/** 使用真实临时目录检查文件通知，不依赖工坊服务或本机项目。 */
async function project(t) {
  const path = await mkdtemp(join(tmpdir(), 'workshop-events-'));
  t.after(() => rm(path, { force: true, recursive: true }));
  return { project: { path } };
}

test('订阅覆盖尚未创建的工作项目录、原子替换和整个目录重建', { timeout: 8000 }, async (t) => {
  const data = await project(t);
  const directory = join(data.project.path, '.workflow-control', 'work-items');
  const work = join(directory, 'one.json');
  let stamp = readWorkshopStageStamp(data);
  let notify;
  const close = watchWorkshopStages(data, () => notify?.());

  /** 侧栏独立订阅文件变动，收到事件后以实际磁盘状态为准。 */
  async function change(mutate) {
    const waiting = new Promise((resolve) => { notify = resolve; });
    await mutate();
    await waiting;
    const next = readWorkshopStageStamp(data);
    assert.notEqual(next, stamp);
    stamp = next;
  }

  try {
    await change(async () => {
      await mkdir(directory, { recursive: true });
      await writeFile(work, '1');
    });
    await change(async () => {
      await writeFile(work + '.tmp', '2');
      await rename(work + '.tmp', work);
    });
    await change(async () => {
      await rename(directory, directory + '-old');
      await mkdir(directory);
      await writeFile(work, 'after');
    });
    await change(() => rm(work));
  } finally {
    close();
  }
});

test('自定义路径监听忽略无关文件和临时文件，关闭后不再触发', { timeout: 5000 }, async (t) => {
  const data = await project(t);
  const directory = join(data.project.path, 'custom');
  await mkdir(directory);
  const file = join(directory, 'selected.json');
  const selected = { ...data, selection: 'selected', current: { path: 'custom/selected.json' } };
  let notify, count = 0;
  const changed = new Promise((resolve) => { notify = resolve; });
  const close = watchWorkshopStages(selected, () => { count++; notify(); });
  try {
    await writeFile(join(directory, 'unrelated.json'), '{}');
    await writeFile(file + '.tmp', '{}');
    await delay(120);
    assert.equal(count, 0);
    await rename(file + '.tmp', file);
    await changed;
  } finally {
    close();
  }
  await rm(file);
  await delay(120);
  assert.equal(count, 1);
});

test('原卡可查询阶段审阅槽、轮换目录或实体历史索引的变化，重复展示不触发更新', async (t) => {
  const data = await project(t);
  const repo = data.project.path;
  const workItemPath = '.workflow-control/work-items/scene.json';
  const work = { schemaVersion: '1.0', workItemType: 'SCENE', workItemId: 'scene', projectId: 'project',
    globalState: 'PROPOSAL', stageId: 'scene-production', objective: '场景审阅', visual: { stage: 'V3', stageModel: 'module-four-phase-v1' },
    evidenceRoot: 'proof/scene-V2-r1', reviewStageRoots: { V2: 'proof/scene' } };
  await atomicWriteJson(repo, workItemPath, work);
  const registry = createWorkshopRefresh();
  const { signal } = new AbortController();
  const dashboard = readAppWorkshop(repo);
  const watch = { ...data, stageStamp: dashboard.stageStamp };
  registry.publish({ key: 'project', watch }, {}, () => 'editor');
  let revision = 0;

  /** 变更后查询一次，返回的通知必须匹配只读总览和独立版本读取。 */
  async function changed(action) {
    await action();
    const result = await registry.read({ editorId: 'editor', revision }, signal);
    assert.deepEqual(result, { revision: ++revision, changed: true, stageStamp: readAppWorkshop(repo).stageStamp });
    assert.equal(result.stageStamp, readWorkshopStageStamp(data));
  }
  const name = 'a'.repeat(64);
  const slot = `stage5-card-reviews/${name}.json`;
  const current = `${work.evidenceRoot}/${slot}`;
  await changed(() => atomicWriteJson(repo, current, { generation: 'first' }));
  await changed(() => atomicWriteJson(repo, current, { generation: 'second' }));
  await changed(() => atomicWriteJson(repo, `proof/scene/${slot}`, { generation: 'previous' }));
  await changed(() => rm(join(repo, work.evidenceRoot, 'stage5-card-reviews'), { recursive: true }));
  await changed(() => atomicWriteJson(repo, current, { generation: 'between-reads' }));
  const input = { workItemPath, kind: 'entity-review', version: '1', snapshot: { title: '实体审阅' }, viewOnly: true };
  await changed(() => recordWorkshopHistory(repo, input));
  await recordWorkshopHistory(repo, input);
  await atomicWriteJson(repo, `${work.evidenceRoot}/stage5-card-reviews/${name}-11111111-1111-4111-8111-111111111111.json`, {});
  await writeFile(join(repo, current + '.tmp'), 'partial');
  assert.equal(readAppWorkshop(repo).stageStamp, watch.stageStamp);
  assert.deepEqual(await registry.read({ editorId: 'editor', revision }, signal), { revision, changed: false });
});

test('项目活动表、基础工程保留的风格轮次和实体记录只更新所属工作项的订阅', { timeout: 8000 }, async (t) => {
  const data = await project(t);
  const repo = data.project.path;
  const path = 'custom/selected.json';
  const selected = { ...data, current: { path }, selection: 'selected' };
  const work = { schemaVersion: '1.0', workItemType: 'PROJECT', workItemId: 'setup', projectId: 'project',
    globalState: 'PROPOSAL', stageId: 'global-baseline', objective: '方案审阅', evidenceRoot: 'proof/setup' };
  await atomicWriteJson(repo, path, work);
  const key = projectReviewKey(repo, path);
  let stamp = readWorkshopStageStamp(selected);
  let notify;
  const close = watchWorkshopStages(selected, () => notify?.());
  t.after(close);

  /** 侧栏长驻监听不依赖重新挂载，工作项变化后要主动替换对应的监听目录。 */
  async function change(file, value = {}) {
    const signal = new Promise((resolve) => { notify = resolve; });
    await atomicWriteJson(repo, file, value);
    await signal;
    const next = readWorkshopStageStamp(selected);
    assert.notEqual(next, stamp);
    stamp = next;
  }
  await change(`proof/setup/stage1-concept-reviews/active-reviews-${key}.json`);
  await change(`proof/setup/stage2-reviews/active-reviews-${key}.json`);
  await change(`proof/setup/stage3-reviews/active-technical-plan-${key}.json`);
  await change(path, { ...work, workItemType: 'FOUNDATION', stageId: 'foundation-engineering',
    evidenceRoot: 'proof/foundation', foundationStyleReviewRoot: 'proof/styles' });
  await change(`proof/styles/stage4-style-reviews/active-global-style-${key}.json`);
  await change('proof/foundation/global-data-review.json');
  await atomicWriteJson(repo, `proof/setup/stage3-reviews/active-technical-plan-${key}.json`, { obsolete: true });
  await atomicWriteJson(repo, `proof/styles/stage4-style-reviews/active-global-style-${'d'.repeat(64)}.json`, {});
  assert.equal(readWorkshopStageStamp(selected), stamp);
});

test('查询不注册定时器或取消监听，同卡并发只读取当时的状态，重开后旧卡失效', async (t) => {
  const data = await project(t);
  const registry = createWorkshopRefresh();
  const turn = { key: 'project', watch: { ...data, stageStamp: readWorkshopStageStamp(data) } };
  assert.equal(registry.current(turn), undefined);
  registry.publish(turn, {}, () => 'original');
  assert.deepEqual(registry.current(turn), { editorId: 'original', revision: 0 });
  const controller = new AbortController();
  const interval = t.mock.method(globalThis, 'setInterval');
  const timer = t.mock.method(globalThis, 'setTimeout');
  const listener = t.mock.method(controller.signal, 'addEventListener');
  /** 两次即时查询之后才送审，已发出的查询不能被后续变化改写。 */
  const read = (revision) => registry.read({ editorId: 'original', revision }, controller.signal);
  const pending = [read(0), read(0)];
  registry.publish(turn, { silent: true }, null, { focusReviewId: 'next' });
  assert.deepEqual(await Promise.all(pending), [{ revision: 0, changed: false }, { revision: 0, changed: false }]);
  assert.deepEqual(registry.current(turn), { editorId: 'original', revision: 1 });
  assert.deepEqual(await read(0), { revision: 1, changed: true, focusReviewId: 'next' });
  assert.deepEqual(await read(1), { revision: 1, changed: false });
  assert.equal(interval.mock.callCount(), 0);
  assert.equal(timer.mock.callCount(), 0);
  assert.equal(listener.mock.callCount(), 0);
  registry.publish(turn, { reopen: true }, () => 'new');
  assert.deepEqual(registry.current(turn), { editorId: 'new', revision: 0 });
  assert.deepEqual(await read(1), { revision: 1, changed: false, retired: true });
  controller.abort();
  await assert.rejects(read(1), { name: 'AbortError' });
});

test('同次查询优先交付送审焦点、交接回执和聊天决定，文件变化只补报一次', async (t) => {
  const data = await project(t);
  const registry = createWorkshopRefresh();
  const turn = { key: 'project', watch: { ...data, stageStamp: readWorkshopStageStamp(data) } };
  registry.publish(turn, {}, () => 'editor');
  const { signal } = new AbortController();
  /** 多个查询读取同一未消费版本时应得到相同通知。 */
  const read = (revision) => registry.read({ editorId: 'editor', revision }, signal);
  const update = { focusReviewId: 'review', continuationReceipt: { requestId: 'handoff' } };
  registry.publish(turn, { silent: true }, null, update);
  await atomicWriteJson(data.project.path, '.workflow-control/work-items/one.json', {});
  assert.deepEqual(await read(0), { revision: 1, changed: true, ...update });
  const notice = { revision: 2, changed: true, stageStamp: readWorkshopStageStamp(data) };
  assert.deepEqual(await Promise.all([read(1), read(1)]), [notice, notice]);
  assert.deepEqual(await read(2), { revision: 2, changed: false });
  const reviewChange = { workItemPath: 'one.json', reviewVersion: 'v1' };
  registry.notify(data, reviewChange);
  assert.deepEqual(await read(2), { revision: 3, changed: true, reviewChange });
  assert.deepEqual(await read(3), { revision: 3, changed: false });
});
