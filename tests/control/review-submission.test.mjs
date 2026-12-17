import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pruneSupersededReviews } from '../../skills/app-workflow-control/scripts/runtime/project-review-cleanup.mjs';
import { markReviewPhase, scheduleReviewCleanup, waitForReviewCleanup,
  withReviewSubmission } from '../../skills/app-workflow-control/scripts/runtime/review-submission.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';

/** 用独立临时工作项和两个真实摘要构造已确认的审阅槽，整个用例不接触用户项目。 */
function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'review-submit-'));
  t.after(async () => {
    await waitForReviewCleanup();
    rmSync(repo, { recursive: true, force: true });
  });
  const workItemPath = '.workflow-control/work-items/one.json';
  const evidenceRoot = '.workflow-control/evidence/one';
  const directory = evidenceRoot + '/stage2-reviews';
  const location = { path: directory + '/active-reviews.json', key: 'monetization' };
  const identity = { workItemId: 'one', projectId: 'sample', stack: 'cocos', stage: 2, kind: location.key };

  /** 每次写入返回实际字节的摘要，不能用对象的内存引用替代磁盘身份。 */
  function save(path, value) {
    const bytes = JSON.stringify(value);
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  /** 旧记录和当前记录有独立的用户确认引用。 */
  function decision() {
    return save(directory + '/decision-' + randomUUID() + '.json', { ...identity, schemaVersion: '1.0',
      decision: 'APPROVED', decisionSource: 'panel', userMessageRef: 'codex-panel:' + randomUUID() });
  }
  save(workItemPath, { workItemId: identity.workItemId, evidenceRoot });
  const old = decision();
  const currentRef = decision();
  save(location.path, { [location.key]: { decisionRef: currentRef } });
  const job = { ...identity, repo, workItemPath, currentRef, location, family: 'project' };
  return { repo, old, currentRef, job, directory, save, location, workItemPath };
}

/** 只在当前用例截获标准错误，确认日志能按单次提交关联，且不会记录表单和本机文件位置。 */
function diagnostics(t) {
  const logs = [];
  t.mock.method(console, 'error', (text) => { logs.push(JSON.parse(text)); });
  return logs;
}

test('先交付决定与续作，后台清理独立计时，忽略根目录缓存且不泄露内容', async (t) => {
  const { repo, old, job, currentRef, save } = fixture(t);
  const logs = diagnostics(t);
  const cache = save('tEmP/generated.bin', {});
  // 稀疏文件触及单文件上限；若仍然扫描根缓存，清理会安全退出而非删除旧记录。
  truncateSync(join(repo, cache.path), 65 * 1024 * 1024);
  save('library/hash.json', old);
  const receipt = { decisionRef: currentRef, token: 'private-token', feedback: '私有意见' };
  const result = await withReviewSubmission('submit_stage2_review', async () => {
    markReviewPhase('validateMs');
    markReviewPhase('saveMs');
    markReviewPhase('historyMs');
    scheduleReviewCleanup(job);
    await waitForReviewCleanup();
    assert.equal(logs.length, 0);
    assert.ok(existsSync(join(repo, old.path)));
    markReviewPhase('continuationMs');
    return receipt;
  });
  assert.equal(result, receipt);
  assert.equal(logs.length, 1);
  // 返回给调用方的对象可变，排队中的任务必须持有原始身份。
  result.decisionRef.path = 'invalid';
  await waitForReviewCleanup();
  assert.equal(existsSync(join(repo, old.path)), false);
  const [submit, cleanup] = logs;
  assert.equal(submit.event, 'workshop-review-submit');
  assert.equal(cleanup.event, 'workshop-review-cleanup');
  assert.equal(cleanup.traceId, submit.traceId);
  for (const field of ['validateMs', 'saveMs', 'historyMs', 'continuationMs', 'totalMs']) assert.ok(submit[field] >= 0);
  assert.equal(cleanup.status, 'done');
  assert.equal(cleanup.removed, 1);
  assert.ok(cleanup.scanMs >= 0 && cleanup.checkMs >= 0 && cleanup.bytes < 65536);
  assert.doesNotMatch(JSON.stringify(logs), /private-token|私有意见|review-submit-|decision-/);
});

test('换稿和扫描超预算都保留旧决定，后续任务仍可正常清理', async (t) => {
  const { repo, old, job, currentRef, save, location } = fixture(t);
  const logs = diagnostics(t);
  scheduleReviewCleanup(job);
  save(location.path, { [location.key]: { decisionRef: old } });
  await waitForReviewCleanup();
  assert.equal(logs[0].status, 'stale');
  assert.ok(existsSync(join(repo, old.path)));
  save(location.path, { [location.key]: { decisionRef: currentRef } });
  const large = save('docs/temp/asset.bin', {});
  truncateSync(join(repo, large.path), 65 * 1024 * 1024);
  scheduleReviewCleanup(job);
  await waitForReviewCleanup();
  assert.equal(logs[1].status, 'skipped');
  assert.ok(existsSync(join(repo, old.path)));
  save(large.path, {});
  scheduleReviewCleanup(job);
  await waitForReviewCleanup();
  assert.equal(logs[2].status, 'done');
  assert.equal(existsSync(join(repo, old.path)), false);
});

test('活动表其他章节和工作项字段在锁内参与引用检查，前台写入时后台让行', async (t) => {
  const { job, repo, workItemPath, old, currentRef, location, save } = fixture(t);
  const logs = diagnostics(t);
  const work = { workItemId: job.workItemId, evidenceRoot: '.workflow-control/evidence/one' };
  const active = { [location.key]: { decisionRef: currentRef } };
  // 后台不得等前台持锁者释放后再按旧快照执行，也不能自行碰前台的锁。
  await withWorkLock(repo, workItemPath, async () => {
    scheduleReviewCleanup(job);
    await waitForReviewCleanup();
    assert.ok(existsSync(join(repo, workItemPath + '.lock')));
    assert.ok(existsSync(join(repo, old.path)));
  });
  assert.notEqual(logs[0].status, 'done');
  save(location.path, { ...active, another: { basis: old } });
  scheduleReviewCleanup(job);
  await waitForReviewCleanup();
  assert.ok(existsSync(join(repo, old.path)));
  save(location.path, active);
  save(workItemPath, { ...work, planningRef: old });
  scheduleReviewCleanup(job);
  await waitForReviewCleanup();
  assert.ok(existsSync(join(repo, old.path)));
  save(workItemPath, work);
  scheduleReviewCleanup(job);
  await waitForReviewCleanup();
  assert.equal(existsSync(join(repo, old.path)), false);
});

test('后台清理不为已被移除的项目创建锁目录', async (t) => {
  const { repo } = fixture(t);
  const missing = 'removed/work-items/task.json';
  await assert.rejects(withWorkLock(repo, missing, () => assert.fail('不应进入临界区'), { background: true }),
    { code: 'LOCK_FAILED' });
  assert.equal(existsSync(join(repo, 'removed')), false);
});

for (const path of ['docs/current.json', '.workflow-control/work-items/later.json']) {
  test('无锁扫描结束后新增引用会阻止删除，覆盖 ' + path, async (t) => {
    const { repo, old, job, directory, save, workItemPath } = fixture(t);
    save('docs/current.json', {});
    const lock = join(repo, workItemPath + '.lock');
    let lockedAtScan;
    let changed = false;
    const checks = [];
    const result = await pruneSupersededReviews({ ...job, directoryPaths: [directory],
      /** 候选筛选和项目扫描不持有前台工作项锁。 */
      matchRecord() { lockedAtScan = existsSync(lock); return true; },
      /** 在锁内复核时确定性地插入引用，不依赖进程调度或真实延时。 */
      isCurrent() {
        checks.push(existsSync(lock));
        if (existsSync(lock)) {
          save(path, old);
          changed = true;
        }
        return true;
      },
    });
    assert.equal(lockedAtScan, false);
    assert.deepEqual(checks, [true]);
    assert.equal(changed, true);
    assert.equal(result.status, 'changed');
    assert.equal(result.removed, 0);
    assert.ok(existsSync(join(repo, old.path)));
    assert.equal(existsSync(lock), false);
  });
}

test('并发提交互不混用计时，失败请求不输出报错正文', async (t) => {
  const logs = diagnostics(t);
  const results = await Promise.allSettled([
    withReviewSubmission('submit_stage5_review', async () => {
      markReviewPhase('saveMs');
      await Promise.resolve();
      markReviewPhase('historyMs');
      return {};
    }),
    withReviewSubmission('submit_stage2_review', async () => {
      markReviewPhase('validateMs');
      throw new Error('私有意见');
    }),
  ]);
  assert.deepEqual(results.map(({ status }) => status), ['fulfilled', 'rejected']);
  const success = logs.find((row) => row.status === 'ok');
  const failure = logs.find((row) => row.status === 'error');
  assert.notEqual(success.traceId, failure.traceId);
  assert.ok(success.historyMs >= 0 && success.saveMs >= 0 && !('validateMs' in success));
  assert.ok(failure.validateMs >= 0 && !('saveMs' in failure));
  assert.doesNotMatch(JSON.stringify(logs), /私有意见/);
});
