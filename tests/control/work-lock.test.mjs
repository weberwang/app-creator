import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { recoverWorkLock, withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';

/** 每个用例独占目录，锁竞争和异常退出都不触碰真实项目。 */
function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'work-lock-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  return { repo, path: join(repo, 'item.json.lock') };
}

test('同一路径按顺序执行，可取消排队且不阻塞其他工作项', async (t) => {
  const { repo, path } = fixture(t);
  const events = [];
  t.mock.method(console, 'error', (line) => events.push(JSON.parse(line)));
  const order = [];
  const first = withWorkLock(repo, 'item.json', async () => {
    order.push(1);
    await delay(30);
    order.push(2);
  }, { name: 'save_stage3_route_draft' });
  const held = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(held.pid, process.pid);
  assert.equal(held.host, hostname());
  assert.equal(held.operation, 'save_stage3_route_draft');
  assert.throws(() => recoverWorkLock(repo, 'item.json', held.lockId), { code: 'BUSY' });
  const controller = new AbortController();
  const cancelled = withWorkLock(repo, 'item.json', assert.fail, { signal: controller.signal });
  const second = withWorkLock(repo, 'item.json', () => order.push(3), { name: 'ackWorkshopContinuationOpened' });
  const third = withWorkLock(repo, 'item.json', () => order.push(4));
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  await withWorkLock(repo, 'other.json', () => order.push('other'));
  await Promise.all([first, second, third]);
  assert.deepEqual(order, [1, 'other', 2, 3, 4]);
  assert.ok(events.some((event) => event.operation === 'ackWorkshopContinuationOpened'
    && event.ownerOperation === held.operation && event.ownerPid === process.pid && event.heldMs >= 0));
  assert.equal(existsSync(path), false);
});

test('外部锁释放后再取锁，业务 BUSY 和 ENOENT 均原样返回且只执行一次', async (t) => {
  const { repo, path } = fixture(t);
  writeFileSync(path, 'external');
  const release = delay(40).then(() => unlinkSync(path));
  let count = 0;
  for (const code of ['BUSY', 'ENOENT']) {
    const error = Object.assign(new Error('业务失败'), { code, syscall: 'realpath', path });
    await assert.rejects(withWorkLock(repo, 'item.json', () => { count++; throw error; }), (actual) => actual === error);
    assert.equal(existsSync(path), false);
  }
  await release;
  assert.equal(count, 2);
});

test('Windows 核验期间消失的锁允许重试，仍存在的越界锁不得放行', { skip: process.platform !== 'win32' }, async t => {
  const { repo, path } = fixture(t);
  const native = realpathSync.native;
  const outside = join(dirname(repo), '$Extend', '$Deleted', 'old-lock');
  let remove = false, calls = 0;
  // 固定在存在性检查与路径解析之间释放锁，避免靠两个进程的执行速度制造竞争。
  t.mock.method(realpathSync, 'native', function resolveDuringRelease(file, ...args) {
    if (file !== path) return native(file, ...args);
    if (remove) unlinkSync(path);
    return outside;
  });
  writeFileSync(path, 'external');
  await assert.rejects(withWorkLock(repo, 'item.json', assert.fail), /经符号链接越出项目/);
  assert.equal(readFileSync(path, 'utf8'), 'external');
  remove = true;
  await withWorkLock(repo, 'item.json', () => { calls++; });
  assert.equal(calls, 1);
  assert.equal(existsSync(path), false);
});

test('持续占用、取消、锁被替换均不能删除别人的锁', async (t) => {
  const { repo, path } = fixture(t);
  writeFileSync(path, 'external');
  const controller = new AbortController();
  const pending = withWorkLock(repo, 'item.json', assert.fail, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(withWorkLock(repo, 'item.json', assert.fail), { code: 'BUSY' });
  assert.throws(() => recoverWorkLock(repo, 'item.json', randomUUID()), { code: 'BUSY' });
  assert.equal(readFileSync(path, 'utf8'), 'external');
  unlinkSync(path);
  await withWorkLock(repo, 'item.json', () => {
    unlinkSync(path);
    writeFileSync(path, 'replacement');
  });
  assert.equal(readFileSync(path, 'utf8'), 'replacement');
});

test('异常退出后只有原编号和本机已退出的进程才能通过 CLI 恢复', (t) => {
  const { repo, path } = fixture(t);
  const url = new URL('../../skills/app-workflow-control/scripts/runtime/work-lock.mjs', import.meta.url);
  // 在真实子进程的临界区内退出，绕过 finally，确保不是以锁龄猜测持有者是否存活。
  const child = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { withWorkLock } from '${url.href}'; await withWorkLock(process.cwd(), 'item.json', () => process.exit(42));`],
  { cwd: repo, windowsHide: true });
  assert.equal(child.status, 42, child.stderr?.toString());
  const owner = JSON.parse(readFileSync(path, 'utf8'));
  assert.throws(() => recoverWorkLock(repo, 'item.json', randomUUID()), { code: 'BUSY' });
  writeFileSync(path, JSON.stringify({ ...owner, host: 'remote-' + hostname() }));
  assert.throws(() => recoverWorkLock(repo, 'item.json', owner.lockId), { code: 'BUSY' });
  writeFileSync(path, JSON.stringify(owner));
  writeFileSync(path + '.recover', 'other');
  assert.throws(() => recoverWorkLock(repo, 'item.json', owner.lockId), { code: 'BUSY' });
  unlinkSync(path + '.recover');
  const result = spawnSync(process.execPath, ['skills/app-workflow-control/scripts/workflow-control.mjs',
    'recover-lock', '--repo', repo, '--work-item', 'item.json', '--lock-id', owner.lockId], { windowsHide: true, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(JSON.parse(result.stdout).lockId, owner.lockId);
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(path + '.recover'), false);
});
