import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { auditSkills } from './helpers/skill-audit.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'tests/helpers/skill-audit.mjs');

/** 在测试独占目录中创建文件。 */
function writeFixture(rootPath, path, contents) {
  const file = join(rootPath, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

/** 创建可安全清理的临时测试仓库。 */
function fixture(t) {
  const base = resolve(tmpdir());
  const rootPath = mkdtempSync(join(base, 'skill-audit-test-'));
  t.after(() => {
    assert.equal(dirname(rootPath), base);
    assert.ok(rootPath.startsWith(join(base, 'skill-audit-test-')));
    rmSync(rootPath, { recursive: true, force: true });
  });
  return rootPath;
}

test('真实仓库的技能元数据和相对引用均可解析', () => {
  const result = auditSkills(root);
  assert.ok(result.skillCount >= 42);
  assert.ok(result.linkCount > 0 && result.anchorCount > 0);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, [], '入口超过预算时应把专项细节移入按需参考');
});

test('检查元数据、章节和路径并排除代码示例', (t) => {
  const project = fixture(t);
  writeFixture(project, 'skills/good/SKILL.md', `---\nname: good\ndescription: 可用技能\n---\n# 入口\n\n[正确](../shared.md#有效章节)\n[缺失文件](../missing.md)\n[缺失章节](../shared.md#不存在)\n\n\`\`\`md\n[示例](missing.md)\n\`\`\`\n`);
  writeFixture(project, 'skills/shared.md', '# 有效章节\n内容\n');
  writeFixture(project, 'skills/bad/SKILL.md', '---\nname: wrong\ndescription: 错误示例\n---\n# 测试\n');
  const result = auditSkills(project);
  assert.equal(result.skillCount, 2);
  assert.equal(result.linkCount, 3);
  assert.equal(result.anchorCount, 2);
  assert.equal(result.errors.length, 3);
  assert.ok(result.errors.some(({ message }) => message.includes('name 与技能目录名不一致')));
  assert.ok(result.errors.some(({ message }) => message.includes('目标不存在')));
  assert.ok(result.errors.some(({ message }) => message.includes('章节锚点不存在')));
  assert.ok(result.errors.filter(({ line }) => line).every(({ line }) => line >= 7));
});

test('下沉到专项说明的失效引用仍能定位', (t) => {
  const project = fixture(t);
  writeFixture(project, 'skills/task/SKILL.md', '---\nname: task\ndescription: 测试\n---\n[专项](references/task-details.md)\n');
  writeFixture(project, 'skills/task/references/task-details.md', '[错误路径](missing.md)\n');
  const result = auditSkills(project);
  assert.deepEqual(result.errors.map(({ file }) => file), ['skills/task/references/task-details.md']);
});

test('插件内兄弟技能引用按打包布局解析，超长入口只产生警告', (t) => {
  const project = fixture(t);
  writeFixture(project, 'skills/workflow/SKILL.md', '---\nname: workflow\ndescription: 流程\n---\n# 流程\n');
  writeFixture(project, 'skills/workflow/references/roles.md', '# 角色\n内容\n');
  writeFixture(project, 'packages/codex-plugin/skills/app-workshop-setup/SKILL.md',
    `---\nname: app-workshop-setup\ndescription: 设置\n---\n# 设置\n[角色](../workflow/references/roles.md#角色)\n${'长'.repeat(3000)}\n`);
  const result = auditSkills(project);
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.anchorCount, 1);
});

test('JSON 命令可用于自动化并以退出码区分错误和警告', (t) => {
  const project = fixture(t);
  writeFixture(project, 'skills/long/SKILL.md', `---\nname: long\ndescription: 长入口\n---\n${'文'.repeat(3000)}\n`);
  // 两次执行共用同一目录，验证新增错误能改变退出码。
  const run = () => spawnSync(process.execPath, [cli, '--root', project, '--json'], { encoding: 'utf8', windowsHide: true });
  const warning = run();
  assert.equal(warning.status, 0, warning.stderr);
  assert.equal(JSON.parse(warning.stdout).warnings.length, 1);
  writeFixture(project, 'skills/invalid/SKILL.md', '---\nname: invalid\n---\n# 缺少描述\n');
  const error = run();
  assert.equal(error.status, 1, error.stderr);
  assert.equal(JSON.parse(error.stdout).errors.length, 1);
});
