/** 验证用户从真实命令行选择技术栈，防止默认全装或追加栈覆盖公共内容。 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { STACKS } from '../packages/installer/install-project-skills.mjs';
import { installerSource } from './helpers/installer-fixture.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INSTALLER = join(ROOT, 'packages/installer/install-project-skills.mjs');

/** 仅在独占临时项目中运行一次性 CLI，不启动开发服务或接触真实用户项目。 */
function invoke(t, args, project, installer = INSTALLER) {
  const target = project ?? mkdtempSync(join(tmpdir(), 'app-creator-cli-'));
  if (!project) t.after(() => rmSync(target, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [installer, target, ...args], {
    encoding: 'utf8', timeout: 30000, windowsHide: true,
  });
  assert.equal(result.error, undefined, result.error?.message);
  return { ...result, project: target };
}

/** 未选择时只报告错误，不能把缺省值解释为所有技术栈。 */
test('CLI 必须明确选择技术栈且无效选择不会写入项目', (t) => {
  for (const args of [[], ['--stack', ''], ['--stack', 'unknown']]) {
    const result = invoke(t, args);
    assert.equal(result.status, 1);
    assert.equal(existsSync(join(result.project, '.agents')), false);
  }
});

/** 每个单栈与组合选择均通过实际输出证明安装边界，预览不写目标目录。 */
test('CLI 支持全部单栈、多栈组合以及显式 all', (t) => {
  for (const choice of [...STACKS, 'unity,cocos', 'flutter,esp32', 'esp32,nodejs', 'expo,nodejs', 'all']) {
    const result = invoke(t, ['--stack', choice, '--dry-run']);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    const selected = choice === 'all' ? STACKS : choice.split(',');
    assert.deepEqual(report.skills.filter((name) => name.startsWith('app-stack-')).sort(), selected.map((name) => `app-stack-${name}`).sort());
    assert.equal(report.changed, false);
    assert.equal(existsSync(join(result.project, '.agents')), false);
  }
});

/** 重复安装和追加栈沿用内容判定，用户可以从 CLI 观察实际跳过与新增结果。 */
test('CLI 可先装 Flutter 再追加 Unity，同版本重复执行无变更', (t) => {
  const installer = join(installerSource(t, ['flutter', 'unity']), 'packages/installer/install-project-skills.mjs');
  const first = invoke(t, ['--stack', 'flutter'], undefined, installer);
  assert.equal(first.status, 0, first.stderr);
  const repeated = invoke(t, ['--stack', 'flutter'], first.project, installer);
  assert.equal(repeated.status, 0, repeated.stderr);
  const repeatedReport = JSON.parse(repeated.stdout);
  assert.equal(repeatedReport.changed, false);
  assert.deepEqual(repeatedReport.installed, []);
  assert.equal(repeatedReport.workflow.status, 'same-version');
  assert.equal(repeatedReport.workflow.upgradePrompt, null);
  assert.ok(repeatedReport.skipped.includes('grilling'));
  const appended = invoke(t, ['--stack', 'unity'], first.project, installer);
  assert.equal(appended.status, 0, appended.stderr);
  const appendedReport = JSON.parse(appended.stdout);
  assert.ok(appendedReport.installed.includes('app-stack-unity'));
  assert.ok(appendedReport.skipped.includes('grilling'));
  assert.equal(appendedReport.workflow.status, 'same-version');
  assert.equal(appendedReport.workflow.upgradePrompt, null);
  assert.ok(existsSync(join(first.project, '.agents/skills/app-stack-flutter/SKILL.md')));
  assert.ok(existsSync(join(first.project, '.agents/skills/app-stack-unity/SKILL.md')));
});

test('本地升级报告前后版本、真实记录路径及提示词，预演与安装均保留项目记录', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'app-creator-version-cli-'));
  t.after(() => {
    assert.equal(dirname(project), tmpdir());
    assert.ok(project.split(/[\\/]/).at(-1).startsWith('app-creator-version-cli-'));
    rmSync(project, { recursive: true, force: true });
  });
  const installed = join(project, '.agents', 'skills', 'app-creator-workflow');
  mkdirSync(installed, { recursive: true });
  writeFileSync(join(installed, 'SKILL.md'), '# 旧工作流');
  const oldVersionPath = join(installed, 'workflow-version.json');
  const records = join(project, '.workflow-control', 'work-items');
  mkdirSync(records, { recursive: true });
  mkdirSync(join(project, 'docs'));
  writeFileSync(join(project, 'docs', 'plan.json'), '{}');
  const workPath = join(records, 'module.json');
  const work = JSON.stringify({ workItemId: 'module', globalState: 'REVIEW', planningRef: { path: 'docs/plan.json' } });
  writeFileSync(workPath, work);
  const argumentsForUpgrade = ['--stack', 'phaser', '--replace'];
  const legacy = invoke(t, [...argumentsForUpgrade, '--dry-run'], project);
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.equal(JSON.parse(legacy.stdout).workflow.status, 'unversioned-upgrade');
  const oldManifest = JSON.stringify({ releases: [{ version: '1.0.0', recordChanges: [] }] });
  writeFileSync(oldVersionPath, oldManifest);
  const preview = invoke(t, [...argumentsForUpgrade, '--dry-run'], project);
  assert.equal(preview.status, 0, preview.stderr);
  const previewReport = JSON.parse(preview.stdout).workflow;
  assert.equal(previewReport.dryRun, true);
  assert.equal(previewReport.status, 'upgrade');
  assert.equal(previewReport.previousVersion, '1.0.0');
  assert.ok(previewReport.recordChanges.some(({ version, area }) => version === '1.1.0' && area.includes('V3 素材交接')));
  assert.equal(readFileSync(oldVersionPath, 'utf8'), oldManifest);
  const applied = invoke(t, argumentsForUpgrade, project);
  assert.equal(applied.status, 0, applied.stderr);
  const report = JSON.parse(applied.stdout).workflow;
  assert.equal(report.targetVersion, previewReport.targetVersion);
  assert.equal(report.dryRun, false);
  assert.match(report.upgradePrompt, /\.workflow-control\/work-items\/module\.json/);
  assert.match(report.upgradePrompt, /修改前追踪直接和间接引用.*同步修改所有受影响的现行文件.*逐项回查/);
  assert.ok(report.workItems[0].references.some(({ path }) => path === 'docs/plan.json'));
  assert.ok(report.changedSkills.some(({ path, action }) => path.endsWith('/app-creator-workflow') && action === 'replace'));
  assert.equal(readFileSync(workPath, 'utf8'), work);
  assert.equal(readFileSync(join(project, 'docs', 'plan.json'), 'utf8'), '{}');
  assert.equal(JSON.parse(readFileSync(oldVersionPath, 'utf8')).releases.at(-1).version, report.targetVersion);
  const newer = JSON.stringify({ releases: [{ version: '99.0.0', recordChanges: [] }] });
  writeFileSync(oldVersionPath, newer);
  const downgrade = invoke(t, [...argumentsForUpgrade, '--dry-run'], project);
  assert.equal(downgrade.status, 0, downgrade.stderr);
  assert.equal(JSON.parse(downgrade.stdout).workflow.status, 'downgrade');
  assert.equal(readFileSync(oldVersionPath, 'utf8'), newer);
});

/** 远程分支同样先校验选择，参数错误不能提前访问网络或创建项目安装目录。 */
test('远程 CLI 和独立启动器拒绝缺少或无效的技术栈', (t) => {
  for (const entry of [INSTALLER, join(ROOT, 'install.mjs')]) {
    const project = mkdtempSync(join(tmpdir(), 'app-creator-remote-cli-'));
    t.after(() => rmSync(project, { recursive: true, force: true }));
    for (const choice of [[], ['--stack', 'unknown']]) {
      const result = spawnSync(process.execPath, [entry, project, '--repo', 'example/app-creator-skills', ...choice], {
        encoding: 'utf8', timeout: 10000, windowsHide: true,
      });
      assert.equal(result.error, undefined, result.error?.message);
      assert.equal(result.status, 1);
      const report = JSON.parse(result.stderr);
      assert.match(report.error, /stack|技术栈/);
      assert.equal(existsSync(join(project, '.agents')), false);
    }
  }
});

/** 帮助命令无需仓库、技术栈或网络，允许先了解独立安装器用法。 */
test('独立远程启动器可离线显示帮助', () => {
  const result = spawnSync(process.execPath, [join(ROOT, 'install.mjs'), '--help'], {
    encoding: 'utf8', timeout: 10000, windowsHide: true,
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--stack/);
  assert.match(result.stdout, /--repo/);
});
