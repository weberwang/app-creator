import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { readWorkshopStageStamp, watchWorkshopStages } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { createWorkshopRefresh } from '../../skills/app-workflow-control/scripts/runtime/workshop-refresh.mjs';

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
  const registry = createWorkshopRefresh();
  const controller = new AbortController();
  const watch = { ...data, stageStamp: readWorkshopStageStamp(data) };
  registry.publish({ key: 'project', watch }, {}, () => 'original');

  /** 同一次保存只发出一个新版本，收到后以实际磁盘状态为准。 */
  async function change(revision, mutate) {
    const waiting = registry.read({ editorId: 'original', revision }, controller.signal);
    await mutate();
    assert.deepEqual(await waiting, { revision: revision + 1, stageStamp: readWorkshopStageStamp(data) });
  }

  try {
    await change(0, async () => {
      await mkdir(directory, { recursive: true });
      await writeFile(work, '1');
    });
    await change(1, async () => {
      await writeFile(work + '.tmp', '2');
      await rename(work + '.tmp', work);
    });
    await change(2, async () => {
      await rename(directory, directory + '-old');
      await mkdir(directory);
      await writeFile(work, 'after');
    });
    await change(3, () => rm(work));
  } finally {
    controller.abort();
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

test('空闲订阅不设置周期检查或超时续查，取消请求释放等待', async (t) => {
  const data = await project(t);
  const registry = createWorkshopRefresh();
  const watch = { ...data, stageStamp: readWorkshopStageStamp(data) };
  registry.publish({ key: 'project', watch }, {}, () => 'original');
  const controller = new AbortController();
  const interval = t.mock.method(globalThis, 'setInterval');
  const timeout = t.mock.method(globalThis, 'setTimeout');
  const waiting = registry.read({ editorId: 'original', revision: 0 }, controller.signal);
  controller.abort();
  assert.equal(interval.mock.callCount(), 0);
  assert.equal(timeout.mock.callCount(), 0);
  assert.deepEqual(await waiting, { revision: 0 });
});
