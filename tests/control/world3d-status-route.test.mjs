/** 核对安装后的场景阶段入口与状态查询，测试目录只包含合成工作项。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { installSkills } from '../../packages/installer/install-project-skills.mjs';

/** 在隔离项目安装两种技术栈，复现共享技能目录下的栈判断。 */
async function createProject(t) {
  const repo = mkdtempSync(join(tmpdir(), 'scene-status-route-'));
  t.after(() => {
    assert.equal(dirname(resolve(repo)), resolve(tmpdir()));
    assert.ok(basename(repo).startsWith('scene-status-route-'));
    rmSync(repo, { recursive: true, force: true });
  });
  installSkills({ projectRoot: repo, stacks: ['unity', 'phaser'] });
  const runtime = join(repo, '.agents/skills/app-workflow-control/scripts/runtime');
  const workflow = await import(pathToFileURL(join(runtime, 'workflow.mjs')).href);
  const routes = await import(pathToFileURL(join(runtime, 'status-routes.mjs')).href);
  return { repo, ...workflow, ...routes };
}

test('场景工作项的阶段入口随状态查询返回，且查询不更改文件与门禁', async (t) => {
  const { repo, initializeWork, inspect } = await createProject(t);
  const initialized = await initializeWork({ repo, args: {
    id: 'walk', stack: 'unity', type: 'SCENE', objective: '验证阶段入口', 'design-route': 'world-3d',
  } });
  const workItem = initialized.metadata.workItemPath;
  const path = join(repo, workItem);
  const work = JSON.parse(readFileSync(path, 'utf8'));
  for (const stage of ['V1', 'V2', 'V3', 'V4']) {
    work.visual.stage = stage;
    if (['V3', 'V4'].includes(stage)) work.visual.candidateId = 'synthetic-candidate';
    writeFileSync(path, JSON.stringify(work, null, 2));
    const before = readFileSync(path);
    const status = inspect({ repo, workItem });
    const check = inspect({ repo, workItem, check: true });
    const expected = { path: '.agents/skills/app-3d-scene-workflow/SKILL.md', stage, anchor: `stage-${stage.toLowerCase()}` };
    assert.deepEqual(status.metadata.sceneWorkflow, expected);
    assert.deepEqual(check.metadata.sceneWorkflow, expected);
    const guide = readFileSync(join(repo, expected.path), 'utf8');
    assert.ok(guide.includes(`<a id="${expected.anchor}"></a>`), '安装后的阶段入口必须能定位到实际章节');
    if (stage === 'V1') {
      // 初始化夹具尚未填写生产分析，进度停在 V0；上面的场景指南仍应指向实际 V1。
      assert.equal(status.metadata.progress, '进度 5/V0·分析中');
      const cli = join(repo, '.agents/skills/app-workflow-control/scripts/workflow-control.mjs');
      const output = execFileSync(process.execPath, [cli, 'status', '--repo', repo, '--work-item', workItem, '--progress'], { encoding: 'utf8' });
      assert.equal(output, `${status.metadata.progress}\n`);
    } else assert.ok(status.metadata.progress.includes(`/${stage}`));
    assert.ok(before.equals(readFileSync(path)), '状态查询不应修改工作项');
  }
});

test('未安装、非三维、非场景及无对应栈能力时不返回入口', async (t) => {
  const { repo, initializeWork, inspect, inspectStatusRoutes } = await createProject(t);
  const base = await initializeWork({ repo, args: {
    id: 'base', stack: 'unity', type: 'SCENE', objective: '验证入口范围', 'design-route': 'world-3d',
  } });
  const work = JSON.parse(readFileSync(join(repo, base.metadata.workItemPath), 'utf8'));
  for (const change of [
    { stageId: 'foundation-engineering' }, { workItemType: 'PAGE' }, { stack: 'phaser' },
    { visual: { ...work.visual, designRoute: 'world-2d' } },
    { visual: { ...work.visual, stage: 'V6' } },
    { globalState: 'BLOCKED' }, { globalState: 'RETURN' }, { globalState: 'COMPLETE' },
  ]) {
    assert.equal(inspectStatusRoutes(repo, { ...work, ...change }).sceneWorkflow, undefined, JSON.stringify(change));
  }
  const phaser = await initializeWork({ repo, args: {
    id: 'phaser-scene', stack: 'phaser', type: 'SCENE', objective: '验证多栈隔离', 'design-route': 'world-3d',
  } });
  assert.equal(inspect({ repo, workItem: phaser.metadata.workItemPath }).metadata.sceneWorkflow, undefined);
  const installedSkill = join(repo, '.agents/skills/app-3d-scene-workflow/SKILL.md');
  const before = inspect({ repo, workItem: base.metadata.workItemPath });
  assert.ok(before.metadata.sceneWorkflow);
  // 只删除测试项目专属的技能入口，检查缺失时仍能读取状态。
  rmSync(installedSkill);
  const after = inspect({ repo, workItem: base.metadata.workItemPath });
  assert.equal(after.metadata.sceneWorkflow, undefined);
  assert.equal(after.status, before.status);
  assert.deepEqual(after.blocking, before.blocking);
  assert.deepEqual(after.next, before.next);
  assert.equal(after.metadata.progress, before.metadata.progress);
});
