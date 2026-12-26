import assert from 'node:assert/strict';
import { productExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion.mjs';

/** 模拟用户明确要求的创意，保留实际控制器请求、生成、确认及上游来源校验。 */
export async function confirmIdeas(repo, workItem, ideas) {
  const base = { repo, workItem };
  const initial = await productExpansion(base);
  const request = await productExpansion({ ...base, input: { action: 'request', version: initial.version,
    request: { mode: 'input', text: ideas.map(row => row.title).join('、') } } });
  const review = await productExpansion({ ...base, input: { action: 'generate', version: request.version,
    groups: [{ id: 'ideas', title: '新增内容' }], ideas: ideas.map(row => ({ groupId: 'ideas', source: 'user', ...row })) } });
  const confirmed = await productExpansion({ ...base, input: { action: 'confirm', version: review.version,
    userMessageRef: '测试用户确认勾选内容' } });
  assert.equal(confirmed.status, 'confirmed');
  return confirmed;
}

/** 不涉及创意的上下游用例显式跳过，不引入虚构的产品设计。 */
export async function confirmExpansion(repo, workItem) {
  const current = await productExpansion({ repo, workItem });
  if (current.status === 'confirmed') return current;
  const confirmed = await productExpansion({ repo, workItem, input: {
    action: 'skip', version: current.version, userMessageRef: '测试用户跳过创意拓展',
  } });
  assert.deepEqual(confirmed.scope.ideas, []);
  return confirmed;
}
