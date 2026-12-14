import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rm, stat, utimes } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { createReviewReader } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { listWorkshopCardReviews } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';

/** 只统计真实文件读取次数，避免用受机器负载影响的耗时作断言。 */
async function measureReads(run) {
  const counts = new Map();
  const originals = { openSync: fs.openSync, readFileSync: fs.readFileSync };
  for (const [name, original] of Object.entries(originals)) {
    // 流式附件只计打开次数，JSON 只计 readFileSync，避免重复统计内部的 openSync。
    fs[name] = function track(path, ...args) {
      if ((name === 'openSync') === String(path).endsWith('.bin')) counts.set(path, (counts.get(path) ?? 0) + 1);
      return original.call(this, path, ...args);
    };
  }
  syncBuiltinESMExports();
  try { return { counts, rows: await run() }; }
  finally {
    Object.assign(fs, originals);
    syncBuiltinESMExports();
  }
}

test('审阅列表与历史各自只读一次共享附件、清单及决定，等长换稿后立即失效', async (t) => {
  const { repo, workPath } = await createFixture();
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const work = { ...await readWork(repo, workPath), globalState: 'VALIDATING' };
  await putJson(repo, workPath, work);
  const common = await frozenReview(repo, await put(repo, 'review/common.bin', '1234'));
  const files = [common.path];
  for (const reviewId of ['one', 'two']) {
    const manifestPath = await putJson(repo, 'review/' + reviewId + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: '4', kind: 'foundation-review',
      mode: 'all', reviewId, title: reviewId, items: [{ id: 'flow', title: '操作流程', artifacts: [common] }],
    });
    files.push(manifestPath);
    const card = await callStage5ReviewTool(repo, 'show_workflow_evidence_review', { workItemPath: workPath, manifestPath });
    if (reviewId === 'one') {
      const result = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
      files.push(result.decisionRef.path);
    }
  }
  /** 当前卡片与历史页面共享核验规则，但两个请求不共享任何文件快照。 */
  const cards = () => listWorkshopCardReviews(repo, workPath, work, work.stageId);
  /** 读取单阶段历史，同时检验归档记录的动态失效状态。 */
  const history = async () => (await readWorkshopHistory({ projectPath: repo, workItemPath: workPath, stageId: work.stageId })).records;
  for (const run of [cards, history]) {
    const { counts, rows } = await measureReads(run);
    assert.equal(rows.filter((row) => row.kind === 'foundation-review').length, 2);
    for (const path of files) assert.equal(counts.get(join(repo, path)), 1, path);
    const indexes = [...counts].filter(([path]) => String(path).includes('indexes'));
    assert.equal(indexes.length, 1);
    assert.equal(indexes[0][1], 1);
  }
  const read = createReviewReader();
  assert.equal(read(repo, common, '附件', 4).bytes.length, 4);
  assert.throws(() => read(repo, common, '附件', 3), /超出允许大小/);
  assert.throws(() => read(repo, { ...common, sha256: '0'.repeat(64) }, '附件', 4), /内容已变化/);
  const file = join(repo, common.path);
  const before = await stat(file);
  await put(repo, common.path, '4321');
  await utimes(file, before.atime, before.mtime);
  assert.equal(cards().some((row) => row.kind === 'foundation-review'), false);
  const changed = (await history()).filter((row) => row.kind === 'foundation-review');
  assert.deepEqual(changed.map((row) => row.status), ['STALE', 'STALE']);
});
