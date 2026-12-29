import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import { readFrozenVisualBaseline } from '../../skills/app-workflow-control/scripts/runtime/visual-baseline-identity.mjs';

/** 写入合成材料并返回其实际文件身份。 */
async function save(repo, path, value) {
  const bytes = typeof value === 'string' ? value : JSON.stringify(value);
  await writeFile(resolve(repo, path), bytes);
  return { path };
}

test('基线按路径读取当前候选，确认仍须绑定所选候选', async (t) => {
  const repo = await mkdtemp(resolve(tmpdir(), 'baseline-identity-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const candidate = await save(repo, 'candidate.txt', '原始候选');
  const review = { targetRef: candidate.path, userMessageRef: 'test://original' };
  const reviewRef = await save(repo, 'review.json', review);
  const baseline = { selectedCandidateId: 'a', candidates: [{ candidateId: 'a', path: candidate.path }], selectionReviewRef: reviewRef };
  const baselineRef = await save(repo, 'baseline.json', baseline);
  assert.equal(readFrozenVisualBaseline(repo, baselineRef).selectedCandidateId, 'a');
  await save(repo, candidate.path, '修改后的候选');
  assert.deepEqual(readFrozenVisualBaseline(repo, baselineRef), baseline);
  await save(repo, reviewRef.path, { ...review, targetRef: 'other.txt' });
  assert.throws(() => readFrozenVisualBaseline(repo, baselineRef), /必须绑定已选择的候选/);
});
