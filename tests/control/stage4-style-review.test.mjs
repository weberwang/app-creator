import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { callStage4StyleReviewTool, checkStage4StyleDraft, SHOW_STAGE4_STYLE_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/work-initialization.mjs';
import { loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';

const CLI = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));

/** 建立独立基础工程和已登记的调研材料，测试期间无需联网、运行游戏或生成项目稿。 */
async function fixture(t, stack = 'phaser') {
  const root = await mkdtemp(join(tmpdir(), 'stage4-style-review-'));
  const repo = join(root, 'project');
  await mkdir(repo);
  const previous = process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
  process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = join(root, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
    else process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const { metadata: { workItemPath } } = await initializeWork({ repo,
    args: { id: 'foundation', stack, type: 'FOUNDATION', objective: '林间采集的全局视觉' } });
  const work = loadWork(repo, workItemPath);

  /** 按真实文件内容计算控制器可以回读的引用。 */
  async function put(path, value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), text);
    return { path, sha256: createHash('sha256').update(text).digest('hex') };
  }

  const source = { fileRef: await put('docs/research.md', '代表路径中的互动目标需和背景有明显色差。') };
  const visualResearchRef = await put('docs/research.json', {
    schemaVersion: '1.0', stack, projectId: work.projectId,
    productResearch: Object.fromEntries(['market', 'competitor', 'audience'].map((id) => [id, { finding: '操作目标应清楚', source }])),
    artReferences: [{ observation: '背景使用较低饱和度', applicability: '互动道具可用暖色突出', source }],
  });
  const proposalPath = 'docs/style.json';
  const proposal = { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack, visualResearchRef,
    recommendedId: 'pixel-art', reason: '使用清晰的像素剪影区分采集道具和林间背景。' };
  await put(proposalPath, proposal);
  return { repo, work, workItemPath, proposal, proposalPath, put,
    /** 用正常工具路径展示和只读查询。 */
    card: (name = SHOW_STAGE4_STYLE_REVIEW) => callStage4StyleReviewTool(repo, name, { workItemPath, proposalPath }),
    /** 模拟卡片中明确的用户操作。 */
    submit: (card, args) => callStage4StyleReviewTool(repo, 'submit_stage4_style_review', { token: card.token, ...args }),
    /** 检查当前风格选择是否足以放行阶段 4 出稿。 */
    gate: () => checkStage4StyleDraft({ repo, workItem: workItemPath, proposalPath }),
  };
}

test('阶段 4 展示完整带图预设，出稿按实际选择并绑定当前方案', async (t) => {
  const { repo, workItemPath, proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const pending = await card();
  assert.equal(pending.recommendedId, proposal.recommendedId);
  assert.equal(pending.reason, proposal.reason);
  assert.equal(pending.presets.length, 12);
  assert.equal(new Set(pending.presets.map(({ imageUrl }) => imageUrl)).size, 12);
  assert.ok(pending.presets.every(({ imageUrl, referenceUrl }) => imageUrl.endsWith('.jpg')
    && referenceUrl.startsWith('https://store.steampowered.com/app/')));
  assert.equal(pending.presets.at(-1).id, 'photoreal');
  assert.throws(gate, /未获确认/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'unknown' }), /有效的全局视觉风格/);

  const work = loadWork(repo, workItemPath);
  await put(workItemPath, { ...work, gateStatus: { ...work.gateStatus, F0: 'PASS' } });
  await transitionWork({ repo, workItem: workItemPath, to: 'BASELINE', args: {} });
  const approved = await submit(pending, { decision: 'APPROVED', selectedId: 'papercraft' });
  assert.equal(approved.selectedId, 'papercraft');
  assert.equal(approved.recommendedId, 'pixel-art');
  assert.deepEqual(gate().metadata.decisionRef, approved.decisionRef);
  assert.equal(gate().metadata.style.label, '剪纸拼贴');
  const command = spawnSync(process.execPath, [CLI, 'check-global-visual-draft', '--repo', repo,
    '--work-item', workItemPath, '--proposal', proposalPath], { encoding: 'utf8', windowsHide: true });
  assert.equal(command.status, 0, command.stderr);
  assert.equal(JSON.parse(command.stdout).metadata.style.id, 'papercraft');

  await put(proposalPath, { ...proposal, reason: '修订方案后补充 UI 在目标视口中的可读性要求。' });
  assert.throws(gate, /未获确认/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'papercraft' }), /审阅轮次已变化/);
  const updated = await card();
  await assert.rejects(submit(updated, { decision: 'REJECTED' }), /填写修改意见/);
  const rejected = await submit(updated, { decision: 'REJECTED', feedback: '保留高对比道具' });
  assert.equal(rejected.feedback, '保留高对比道具');
  assert.throws(gate, /未获确认/);
});

test('推荐必须来自预设并关联当前游戏工程的调研', async (t) => {
  const { proposal, proposalPath, put, card } = await fixture(t);
  await put(proposalPath, { ...proposal, recommendedId: 'custom-style' });
  await assert.rejects(card(), /必须选自预设/);
  await put(proposalPath, { ...proposal, visualResearchRef: { ...proposal.visualResearchRef, sha256: '0'.repeat(64) } });
  await assert.rejects(card(), /摘要|SHA-256|内容已变化/);
});

test('非游戏基础工程无法发起游戏全局风格审阅', async (t) => {
  const { card } = await fixture(t, 'flutter');
  await assert.rejects(card(), /不处于游戏基础工程/);
});
