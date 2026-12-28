import { randomUUID } from 'node:crypto';
import { bindingFor, reviewSlotWrite } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { frozenReview, putJson, readWork } from './controller-fixture.mjs';
import { stage4ArtFixture } from './stage4-art-fixture.mjs';

/** 隔离的基线消费测试不评测交互，构造仅含环境专项的已签卡片。实际 UI 选稿另走整套审阅工具。 */
export async function confirmFixtureArt(repo, workPath, work, records) {
  const root = 'fixtures/' + work.workItemId + '/art/';
  const original = await readWork(repo, workPath);
  const restore = [];
  const { workItemId } = work;
  /** 为每一条审阅记录登记当前槽位，避免使用未绑定的批准 JSON。 */
  async function call(name, args) {
    if (name === 'show_art_review') return { token: args.manifestPath };
    const manifest = await readWork(repo, args.token);
    const { stage, kind, reviewId } = manifest;
    const manifestRef = await frozenReview(repo, args.token);
    const slot = reviewSlotWrite(bindingFor(repo, workPath, work, manifestRef, manifest), { manifest });
    const record = { schemaVersion: '1.0', workItemId, stage, kind, reviewId, slotKey: slot.value.slotKey,
      generation: slot.value.generation, manifestRef, decision: 'APPROVED', selectedId: args.selectedId,
      userMessageRef: 'codex-panel:' + randomUUID() };
    const decisionRef = await frozenReview(repo, await putJson(repo, slot.path.slice(0, -5) + '-' + randomUUID() + '.json', record));
    await putJson(repo, slot.path, { ...slot.value, decisionRef });
    return { decisionRef };
  }
  /** 模拟送审工具补齐的通用字段。 */
  const save = (patch, path) => putJson(repo, path, { schemaVersion: '1.0', workItemId, mode: 'all', ...patch });
  try {
    await putJson(repo, workPath, { ...original, globalState: 'PROPOSAL' });
    const f = await stage4ArtFixture({ after: action => restore.push(action) }, work.stack, { repo, workPath, work, root, save, call });
    const art = await f.withoutUI();
    const items = [];
    for (const entry of records) {
      const record = entry.path ? await readWork(repo, entry.path) : entry;
      const item = await f.page('composite-' + items.length, '完整画面');
      if (record.directionRef) item.artifacts = [record.directionRef];
      else item.image = await frozenReview(repo, record.candidates.find(row => row.candidateId === record.selectedCandidateId).path);
      items.push(item);
    }
    const final = await f.submit(await f.show({ ...f.baseline, items, artDecisionRef: art.decisionRef }));
    return final.decisionRef;
  } finally {
    for (const action of restore) action();
    await putJson(repo, workPath, original);
  }
}
