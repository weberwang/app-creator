/** 验证按需减面技能随各三维技术栈安装，并能在目标项目独立运行。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import YAML from 'yaml';
import { installSkills, SOURCE_ROOT } from '../packages/installer/install-project-skills.mjs';
import { createTreeGlb, decodeGlb } from './fixtures/meshoptimize/tree.mjs';

for (const stack of ['unity', 'cocos', 'threejs', 'roblox']) {
  test(`${stack} 安装按需减面技能并独立生成 LOD`, (t) => {
    const project = mkdtempSync(join(tmpdir(), `meshoptimize-install-${stack}-`));
    // 仅清理本测试独占的临时项目。
    t.after(() => rmSync(project, { recursive: true, force: true }));
    installSkills({ projectRoot: project, stacks: [stack] });

    const skills = join(project, '.agents', 'skills');
    const profile = JSON.parse(readFileSync(join(skills, `app-stack-${stack}`, 'profile.json'), 'utf8'));
    const catalog = JSON.parse(readFileSync(join(SOURCE_ROOT, 'packages', 'installer', 'catalog.json'), 'utf8'));
    assert.deepEqual(profile.capabilitySkills, catalog.stacks[stack].capabilitySkills);
    assert.ok(profile.capabilitySkills.includes('app-meshoptimize'));
    assert.ok(!profile.nativeAdapters.some((adapter) => adapter.capability === 'app-meshoptimize'));

    const skill = join(skills, 'app-meshoptimize');
    const policy = YAML.parse(readFileSync(join(skill, 'agents', 'openai.yaml'), 'utf8')).policy;
    assert.equal(policy.allow_implicit_invocation, false);
    assert.ok(readFileSync(join(skill, 'SKILL.md'), 'utf8').includes('app-meshoptimize'));

    const input = join(project, 'tree.glb');
    const output = join(project, 'lods');
    const original = createTreeGlb();
    writeFileSync(input, original);
    const run = spawnSync(process.execPath, [
      join(skill, 'scripts', 'cli.mjs'), input, '--keep', '100%,50%', '--out', output,
    ], { cwd: project, encoding: 'utf8', windowsHide: true });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.deepEqual(readFileSync(join(output, 'tree_LOD0.glb')), original);
    const reduced = decodeGlb(readFileSync(join(output, 'tree_LOD1.glb')));
    const report = JSON.parse(readFileSync(join(output, 'report.json'), 'utf8'));
    const triangles = reduced.document.meshes.flatMap((mesh) => mesh.primitives)
      .reduce((total, primitive) => total + reduced.accessor(primitive.indices).length / 3, 0);
    assert.equal(triangles, report.levels[1].actualTriangles);
    assert.ok(triangles < report.sourceTriangles);
  });
}
