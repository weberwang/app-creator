import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inspectUniTask, requireUnitySdkAsyncPackage, unitySdkAsyncPackage } from '../../skills/app-skill-runtime/unity-sdk-async.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { assertReadyToPass } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { initializeWork, inspect } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { put, putJson, readWork } from './controller-fixture.mjs';

const { id, source } = unitySdkAsyncPackage;

/** 每个测试只操作独立的临时工程，不接触用户的 Unity 目录。 */
async function project(t) {
  const repo = await mkdtemp(join(tmpdir(), 'workshop-unitask-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  return repo;
}

test('Unity 初始化、查询与工坊均提醒缺包，补装后重新读取且不改工作项', async (t) => {
  const repo = await project(t);
  await putJson(repo, 'Packages/manifest.json', { dependencies: {} });
  const init = await initializeWork({ repo, args: { id: 'base', stack: 'unity', type: 'FOUNDATION', objective: '建立基础工程' } });
  const workItem = init.metadata.workItemPath;
  const work = await readWork(repo, workItem);
  const before = await readFile(join(repo, workItem));
  for (const result of [init, inspect({ repo, workItem }), inspect({ repo, workItem, check: true })]) {
    assert.equal(result.metadata.uniTask.status, 'MISSING');
    assert.match(result.next.join('\n'), /必备依赖 UniTask.*Unity Package Manager.*com\.cysharp\.unitask/);
  }
  assert.match(readAppWorkshop(repo).warnings.join('\n'), /必备依赖 UniTask/);
  assert.throws(() => assertReadyToPass(repo, work), /必备依赖 UniTask/);
  await putJson(repo, 'Packages/manifest.json', { dependencies: { [id]: source } });
  assert.equal(inspect({ repo, workItem }).metadata.uniTask.status, 'DECLARED');
  assert.throws(() => assertReadyToPass(repo, work), /已声明/);
  await putJson(repo, 'Packages/packages-lock.json', { dependencies: { [id]: { version: '2.5.10', depth: 1 } } });
  assert.equal(inspectUniTask(repo).status, 'DECLARED');
  await putJson(repo, 'Packages/packages-lock.json', { dependencies: { [id]: { version: source, depth: 0 } } });
  const after = inspect({ repo, workItem });
  assert.equal(after.metadata.uniTask.status, 'RESOLVED');
  assert.doesNotMatch([...after.next, ...readAppWorkshop(repo).warnings].join('\n'), /UniTask/);
  assert.deepEqual(await readFile(join(repo, workItem)), before);
});

test('清单缺失或损坏时提示核实，不能把旧锁记录当成已安装', async (t) => {
  const repo = await project(t);
  await put(repo, 'ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 6000.0.1f1');
  assert.equal(inspectUniTask(repo).status, 'UNVERIFIED');
  assert.throws(() => requireUnitySdkAsyncPackage(repo, false), /manifest.json/);
  await put(repo, 'Packages/manifest.json', '{');
  assert.match(inspectUniTask(repo).warning, /无法读取/);
  await putJson(repo, 'Packages/manifest.json', { dependencies: {} });
  await putJson(repo, 'Packages/packages-lock.json', { dependencies: { [id]: { depth: 0, version: '2.5.11' } } });
  assert.equal(inspectUniTask(repo).status, 'MISSING');
  await putJson(repo, 'Packages/packages-lock.json', { dependencies: { [id]: { depth: 1, version: '2.5.11' } } });
  assert.equal(inspectUniTask(repo).status, 'RESOLVED');
  await putJson(repo, 'Packages/com.cysharp.unitask/package.json', { name: id, version: '2.5.10' });
  assert.deepEqual(inspectUniTask(repo), { status: 'EMBEDDED', version: '2.5.10' });
});

test('本地插件需同时保留程序集定义和源码，缺少版本时提示核实', async (t) => {
  const repo = await project(t);
  await putJson(repo, 'Packages/manifest.json', { dependencies: {} });
  await putJson(repo, 'Assets/Plugins/UniTask/Runtime/UniTask.asmdef', { name: 'UniTask' });
  assert.equal(inspectUniTask(repo).status, 'MISSING');
  await put(repo, 'Assets/Plugins/UniTask/Runtime/UniTask.cs');
  assert.match(inspectUniTask(repo).warning, /核实版本/);
  await putJson(repo, 'Assets/Plugins/UniTask/package.json', { name: id, version: '2.5.11' });
  assert.deepEqual(inspectUniTask(repo), { status: 'LOCAL', version: '2.5.11' });
});

test('非 Unity 工作项不出现 UniTask 提醒', async (t) => {
  const repo = await project(t);
  const result = await initializeWork({ repo, args: { id: 'base', stack: 'cocos', type: 'FOUNDATION', objective: '建立基础工程' } });
  assert.equal(result.metadata.uniTask, undefined);
  assert.doesNotMatch([...result.next, ...readAppWorkshop(repo).warnings].join('\n'), /UniTask/);
});
