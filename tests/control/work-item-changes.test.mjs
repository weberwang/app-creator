/** 验证工作项版本恢复不会覆盖其他写者留下的新版本。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { link, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyChanges, beginChanges, previewChanges, recoverChanges, sealChanges } from '../../skills/app-workflow-control/scripts/runtime/work-item-changes.mjs';
import { createFixture, putJson, readWork } from './controller-fixture.mjs';

/** 创建可写业务目录与一个真实控制器工作项。 */
async function fixture(t) {
  const { repo, workPath } = await createFixture();
  t.after(async () => {
    const actual = await realpath(repo);
    assert.equal(dirname(actual), await realpath(tmpdir()));
    assert.ok(basename(actual).startsWith('app-workflow-'));
    await rm(actual, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  work.allowedPaths = ['lib/**'];
  await putJson(repo, workPath, work);
  await mkdir(join(repo, 'lib'), { recursive: true });
  return { repo, workItemPath: workPath };
}

test('预览后续编辑冲突，允许只撤回未冲突文件并精确重做', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.repo, 'lib/a.txt'), '原始甲\n');
  await writeFile(join(f.repo, 'lib/b.txt'), '原始乙\n');
  const { id } = await beginChanges(f.repo, { ...f, paths: ['lib/a.txt', 'lib/b.txt', 'lib/new.txt'] });
  await writeFile(join(f.repo, 'lib/a.txt'), '本次甲\n');
  await writeFile(join(f.repo, 'lib/b.txt'), '本次乙\n');
  await writeFile(join(f.repo, 'lib/new.txt'), '新文件\n');
  await sealChanges(f.repo, { ...f, id });
  await writeFile(join(f.repo, 'lib/a.txt'), '其他代理改动\n');
  const preview = previewChanges(f.repo, { ...f, id, direction: 'undo' });
  assert.deepEqual(preview.files.map((file) => file.state), ['conflict', 'ready', 'ready']);
  assert.equal(preview.files[0].current.preview, '其他代理改动\n');
  await assert.rejects(applyChanges(f.repo, { ...f, id, direction: 'undo', paths: ['lib/a.txt', 'lib/b.txt'] }), /后续修改/);
  assert.equal(await readFile(join(f.repo, 'lib/b.txt'), 'utf8'), '本次乙\n');
  assert.deepEqual((await applyChanges(f.repo, { ...f, id, direction: 'undo', paths: ['lib/b.txt', 'lib/new.txt'] })).changed, ['lib/b.txt', 'lib/new.txt']);
  assert.equal(await readFile(join(f.repo, 'lib/b.txt'), 'utf8'), '原始乙\n');
  await assert.rejects(readFile(join(f.repo, 'lib/new.txt')), { code: 'ENOENT' });
  assert.deepEqual((await applyChanges(f.repo, { ...f, id, direction: 'reapply', paths: ['lib/b.txt', 'lib/new.txt'] })).changed, ['lib/b.txt', 'lib/new.txt']);
  assert.equal(await readFile(join(f.repo, 'lib/new.txt'), 'utf8'), '新文件\n');
  assert.equal(await readFile(join(f.repo, 'lib/a.txt'), 'utf8'), '其他代理改动\n');
});

test('中断后从暂存恢复，第三版出现时保持冲突', async (t) => {
  const f = await fixture(t);
  const target = join(f.repo, 'lib/a.txt');
  await writeFile(target, '原始');
  const { id } = await beginChanges(f.repo, { ...f, paths: ['lib/a.txt'] });
  await writeFile(target, '本次');
  await sealChanges(f.repo, { ...f, id });
  const path = join(f.repo, '.workflow-control', 'work-item-changes', `${id}.json`);
  const record = JSON.parse(await readFile(path, 'utf8'));
  record.pending = { path: 'lib/a.txt', stash: `lib/a.txt.workshop-change-${id}`, direction: 'undo',
    from: structuredClone(record.files[0].after), to: structuredClone(record.files[0].before) };
  await writeFile(path, JSON.stringify(record));
  await rename(target, join(f.repo, record.pending.stash));
  record.pending.from.base64 = Buffer.from('伪造').toString('base64');
  await writeFile(path, JSON.stringify(record));
  await assert.rejects(recoverChanges(f.repo, { ...f, id }), /中断记录与冻结版本不匹配/);
  record.pending.from = record.files[0].after;
  await writeFile(path, JSON.stringify(record));
  await writeFile(target, '后续版本');
  await assert.rejects(recoverChanges(f.repo, { ...f, id }), /其他版本/);
  assert.equal(await readFile(target, 'utf8'), '后续版本');
  await rm(target);
  assert.equal((await recoverChanges(f.repo, { ...f, id })).recovered, true);
  assert.equal(await readFile(target, 'utf8'), '本次');
  assert.equal(previewChanges(f.repo, { ...f, id, direction: 'undo' }).files[0].state, 'ready');
});

test('命令行入口从真实工作项冻结、预览并按文件恢复', async (t) => {
  const f = await fixture(t);
  const target = join(f.repo, 'lib/cli.txt');
  await writeFile(target, '之前');
  const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/work-item-changes.mjs', import.meta.url));
  /** 以与真实项目相同的参数执行命令，并读取可复验输出。 */
  function run(command, ...args) {
    const result = spawnSync(process.execPath, [cli, command, '--repo', f.repo, '--work-item', f.workItemPath, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  const { id } = run('begin', '--path', 'lib/cli.txt');
  await writeFile(target, '之后');
  run('seal', '--id', id);
  assert.equal(run('preview', '--id', id, '--direction', 'undo').files[0].state, 'ready');
  run('apply', '--id', id, '--direction', 'undo', '--path', 'lib/cli.txt');
  assert.equal(await readFile(target, 'utf8'), '之前');
});

test('协作取消在文件边界生效并释放锁，已处理文件仍可核对', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.repo, 'lib/a.txt'), '原始甲');
  await writeFile(join(f.repo, 'lib/b.txt'), '原始乙');
  const { id } = await beginChanges(f.repo, { ...f, paths: ['lib/a.txt', 'lib/b.txt'] });
  await writeFile(join(f.repo, 'lib/a.txt'), '本次甲');
  await writeFile(join(f.repo, 'lib/b.txt'), '本次乙');
  await sealChanges(f.repo, { ...f, id });
  const controller = new AbortController();
  const operation = applyChanges(f.repo, { ...f, id, direction: 'undo', paths: ['lib/a.txt', 'lib/b.txt'] }, controller.signal);
  setImmediate(() => controller.abort());
  await assert.rejects(operation, { code: 'CANCELLED' });
  assert.equal(await readFile(join(f.repo, 'lib/a.txt'), 'utf8'), '原始甲');
  assert.equal(await readFile(join(f.repo, 'lib/b.txt'), 'utf8'), '本次乙');
  const preview = previewChanges(f.repo, { ...f, id, direction: 'undo' });
  assert.equal(preview.pending, null);
  assert.deepEqual(preview.files.map((file) => file.state), ['already', 'ready']);
  await applyChanges(f.repo, { ...f, id, direction: 'undo', paths: ['lib/b.txt'] });
  assert.equal(await readFile(join(f.repo, 'lib/b.txt'), 'utf8'), '原始乙');
});

test('保护控制目录、硬链接、范围外路径与损坏记录', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.repo, 'lib/a.txt'), '内容');
  await link(join(f.repo, 'lib/a.txt'), join(f.repo, 'lib/hard.txt'));
  await assert.rejects(beginChanges(f.repo, { ...f, paths: ['lib/a.txt'] }), /普通文件/);
  await rm(join(f.repo, 'lib/hard.txt'));
  await assert.rejects(beginChanges(f.repo, { ...f, paths: ['lib/../secret'] }), /不能包含/);
  await assert.rejects(beginChanges(f.repo, { ...f, paths: ['lib/.git/config'] }), /控制目录|forbiddenPaths/);
  await assert.rejects(beginChanges(f.repo, { ...f, paths: ['outside.txt'] }), /allowedPaths/);
  await assert.rejects(beginChanges(f.repo, { ...f, paths: ['lib/a.txt', 'lib/a.txt'] }), /重复/);
  const { id } = await beginChanges(f.repo, { ...f, paths: ['lib/a.txt'] });
  await sealChanges(f.repo, { ...f, id });
  const path = join(f.repo, '.workflow-control', 'work-item-changes', `${id}.json`);
  const record = JSON.parse(await readFile(path, 'utf8'));
  record.files[0].before.base64 = '无效的编码!';
  await writeFile(path, JSON.stringify(record));
  assert.throws(() => previewChanges(f.repo, { ...f, id, direction: 'undo' }), /记录内容/);
});

test('二进制文件预览标注类型并精确恢复字节', async (t) => {
  const f = await fixture(t);
  const target = join(f.repo, 'lib/sample.bin');
  await writeFile(target, Buffer.from([0, 1, 2]));
  const { id } = await beginChanges(f.repo, { ...f, paths: ['lib/sample.bin'] });
  await writeFile(target, Buffer.from([0, 7, 9]));
  await sealChanges(f.repo, { ...f, id });
  assert.equal(previewChanges(f.repo, { ...f, id, direction: 'undo' }).files[0].to.type, 'binary');
  await applyChanges(f.repo, { ...f, id, direction: 'undo', paths: ['lib/sample.bin'] });
  assert.deepEqual(await readFile(target), Buffer.from([0, 1, 2]));
});

test('无 Git 时按本轮内容基线和归属隔离混杂文件，仍允许只撤回独立交付', async t => {
  const f = await fixture(t);
  const work = await readWork(f.repo, f.workItemPath);
  const paths = ['lib/owned.txt', 'lib/unknown.txt', 'lib/mixed.txt', 'lib/stale.txt'];
  for (const path of paths) await writeFile(join(f.repo, path), '基线');
  const row = ['dev', 'ino', 6, 0, 0, createHash('sha256').update('基线').digest('hex'), 1];
  const verified = createHash('sha256').update('本轮编辑').digest('hex') + ':1';
  await putJson(f.repo, work.evidenceRoot + '/execution-state.json', {
    workItemId: work.workItemId, stack: work.stack, gitStart: null,
    engineeringInventory: Object.fromEntries(paths.map(path => [path, row])),
    verifiedChanges: Object.fromEntries(paths.map(path => [path, verified])),
    executionPlan: { units: [{ unitId: 'unit' }] },
    units: [{ unitId: 'unit', delivery: { files: paths, unattributedFiles: [paths[1]] } }],
  });
  await writeFile(join(f.repo, paths[2]), '并行编辑');
  const { id } = await beginChanges(f.repo, { ...f, paths });
  for (const path of paths) await writeFile(join(f.repo, path), '本轮编辑');
  await writeFile(join(f.repo, paths[3]), '验证后混入的编辑');
  await sealChanges(f.repo, { ...f, id });
  const input = { ...f, id, direction: 'undo' };
  assert.deepEqual(previewChanges(f.repo, input).files.map(file => file.state), ['ready', 'conflict', 'conflict', 'conflict']);
  await assert.rejects(applyChanges(f.repo, { ...input, paths }), /归属不明/);
  assert.deepEqual((await applyChanges(f.repo, { ...input, paths: [paths[0]] })).changed, [paths[0]]);
  assert.equal(await readFile(join(f.repo, paths[0]), 'utf8'), '基线');
  for (const path of paths.slice(1, 3)) assert.equal(await readFile(join(f.repo, path), 'utf8'), '本轮编辑');
  assert.equal(await readFile(join(f.repo, paths[3]), 'utf8'), '验证后混入的编辑');
});

test('Git 恢复隔离冻结前的脏文件和冻结后已暂存的路径', async t => {
  const f = await fixture(t);
  const paths = ['lib/tracked.txt', 'lib/edited.txt', 'lib/new.txt', 'lib/staged.txt'];
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  /** 使用独立项目和空钩子目录，不依赖调用方的暂存区或签名配置。 */
  function git(...args) {
    return execFileSync('git', ['-c', 'core.hooksPath=.git/empty-hooks', '-c', 'core.autocrlf=false', ...args],
      { cwd: f.repo, env, encoding: 'utf8', stdio: 'pipe' }).trimEnd();
  }
  git('init', '-q');
  for (const path of paths) await writeFile(join(f.repo, path), '基线');
  git('add', '--', paths[0], paths[1], paths[3]);
  git('-c', 'user.name=Workflow', '-c', 'user.email=workflow@example.invalid', 'commit', '--no-gpg-sign', '-qm', '基线');
  await writeFile(join(f.repo, paths[1]), '用户编辑');
  const { id } = await beginChanges(f.repo, { ...f, paths });
  for (const path of paths) await writeFile(join(f.repo, path), '本轮编辑');
  await sealChanges(f.repo, { ...f, id });
  git('add', '--', paths[3]);
  const staged = git('diff', '--cached');
  const input = { ...f, id, direction: 'undo' };
  assert.deepEqual(previewChanges(f.repo, input).files.map(file => file.state), ['ready', 'conflict', 'conflict', 'conflict']);
  await assert.rejects(applyChanges(f.repo, { ...input, paths }), /归属不明/);
  await applyChanges(f.repo, { ...input, paths: [paths[0]] });
  assert.equal(git('diff', '--cached'), staged);
  assert.equal(await readFile(join(f.repo, paths[0]), 'utf8'), '基线');
  for (const path of paths.slice(1)) assert.equal(await readFile(join(f.repo, path), 'utf8'), '本轮编辑');
});
