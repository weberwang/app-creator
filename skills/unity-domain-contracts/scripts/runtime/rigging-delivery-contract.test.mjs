import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  inspectRiggingDelivery,
  validateRiggingDeliveryEvidenceShape,
  validateRiggingDeliveryShape,
  validateRiggingDeliveryWorkItem,
} from './rigging-delivery-contract.mjs';

/** 构造最小正式角色合同，用于覆盖领域校验而不依赖旧全局控制器。 */
function validDelivery() {
  return {
    owners: { technicalArt: 'ta-1', rigging: 'rig-1', visualAssets: 'art-1', gameplay: 'game-1', qa: 'qa-1' },
    characters: [{
      characterId: 'hero',
      prefabPath: 'Assets/Characters/Hero.prefab',
      prefabGuid: '0123456789abcdef0123456789abcdef',
      sourceRevision: 'hero-v3',
      updatedAt: '2026-10-26T00:00:00Z',
      requiredRuntimeCases: ['runtime-instantiation', 'animation-playback'],
    }],
  };
}

test('骨骼交付合同校验正式角色、唯一负责人和运行回归范围', () => {
  const delivery = validDelivery();
  assert.deepEqual(validateRiggingDeliveryShape(delivery), []);
  assert.deepEqual(validateRiggingDeliveryWorkItem({ domain: '2d-rigging', riggingDelivery: delivery }, 'unity-asset-change'), []);
  assert.match(validateRiggingDeliveryWorkItem({ domain: '2d-rigging' }, 'unity-asset-change').join('\n'), /必须声明 riggingDelivery/);

  const invalid = validDelivery();
  invalid.owners.qa = invalid.owners.rigging;
  invalid.characters[0].prefabPath = 'Assets/__UwtRiggingTests_fixture/Hero.prefab';
  invalid.characters[0].requiredRuntimeCases = ['runtime-instantiation'];
  const errors = validateRiggingDeliveryShape(invalid).join('\n');
  assert.match(errors, /必须独立于生产负责人/);
  assert.match(errors, /不能使用骨骼检查夹具/);
  assert.match(errors, /缺少 animation-playback/);
});

test('交接证据缺失时由领域合同阻断并派发独立 QA 复验', () => {
  const work = { globalState: 'VALIDATING', riggingDelivery: validDelivery() };
  const result = inspectRiggingDelivery({ work, evidence: { verdict: 'PASS' }, repo: process.cwd() });
  assert.equal(result.handoffAllowed, false);
  assert.equal(result.blockers[0].code, 'RIGGING_DELIVERY_EVIDENCE_MISSING');
  assert.equal(result.repairs[0].role, 'qa');
  assert.equal(result.repairs[0].assignee, 'qa-1');
  assert.equal(JSON.stringify(result).includes(process.cwd()), false);
});

test('证据报告拒绝未声明字段和不完整的角色绑定', () => {
  const errors = validateRiggingDeliveryEvidenceShape({
    characters: [{ characterId: 'hero', prefabPath: 'Assets/Characters/Hero.prefab', extraEvidence: true }],
  }).join('\n');
  assert.match(errors, /未声明字段 extraEvidence/);
  assert.match(errors, /prefabGuid/);
  assert.match(errors, /regression/);
});

test('角色通过报告必须绑定 Animancer 播放器和每个登记片段，旧控制器检查不能替代', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'rigging-animancer-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const delivery = validDelivery();
  const work = { workItemId: 'work', projectId: 'project', globalState: 'VALIDATING', riggingDelivery: delivery };
  const { characterId, prefabPath, prefabGuid, sourceRevision, requiredRuntimeCases, updatedAt } = delivery.characters[0];
  const sources = [
    { type: 'rigging-prefab', path: prefabPath, subjectId: prefabGuid },
    { type: 'rigging-dependency', path: 'Assets/Characters/Idle.anim', subjectId: 'a'.repeat(32) },
    { type: 'rigging-dependency', path: 'Assets/Characters/Action.anim', subjectId: 'b'.repeat(32) },
  ];
  mkdirSync(join(repo, 'Assets/Characters'), { recursive: true });
  for (const source of sources) {
    writeFileSync(join(repo, source.path), source.type);
    writeFileSync(join(repo, source.path + '.meta'), 'guid: ' + source.subjectId);
  }
  // Windows 文件系统可能保留亚毫秒精度，确保夹具的报告时间不早于任何源资产。
  const time = new Date(Math.max(Date.now(), Date.parse(updatedAt)) + 1000).toISOString();
  const cases = requiredRuntimeCases.map((id) => ({ id, testName: 'Hero.' + id, status: 'PASS' }));
  const record = {
    characterId, prefabPath, prefabGuid, sourceRevision, reviewedBy: delivery.owners.qa, reviewedAt: time,
    assetReportPath: 'asset.json', regression: {
      scope: 'project-character', executedIn: 'EditorPlayMode', status: 'PASS', completedAt: time, cases,
      editorVersion: '6000.0.1f1', animationPackageVersion: '10.0.0', rawReportPath: 'runtime.json',
    },
  };
  const evidence = { unityEvidence: { playMode: 'PASS' }, riggingDelivery: { characters: [record] } };
  writeFileSync(join(repo, record.regression.rawReportPath), JSON.stringify({
    success: true, data: { command: 'test_status', result: { status: 'completed',
      summary: { total: cases.length, passed: cases.length, failed: 0, skipped: 0, inconclusive: 0 },
      results: cases.map(({ testName }) => ({ FullName: testName, Status: 'Passed' })) } },
  }));

  /** 固定来源及独立回归证据，只改变工程报告中可检查的播放事实。 */
  function inspect(ids) {
    const environment = 'Unity Editor 6000.0.1f1; com.unity.2d.animation 10.0.0';
    writeFileSync(join(repo, record.assetReportPath), JSON.stringify({
      schemaVersion: '1.0', taskId: work.workItemId, projectId: work.projectId, sourceRevision,
      generatedAtUtc: time, status: 'PASS', checks: ids.map((id) => ({ id, status: 'PASS', environment })),
      evidence: sources.map((source) => ({ ...source, subjectVersion: sourceRevision, sourceRevision })),
    }));
    return inspectRiggingDelivery({ repo, work, evidence });
  }

  const base = ['prefab-load', 'sprite-skin-presence', 'animator-presence', 'asset-source-evidence', 'engineering-only-scope'];
  const clips = ['clip-00-resource', 'clip-00-animancer-reference', 'clip-01-resource', 'clip-01-animancer-reference'];
  assert.equal(inspect([...base, 'animancer-playback', ...clips]).handoffAllowed, true);
  for (const playback of [
    ['animator-controller', ...clips],
    ['animancer-playback'],
    ['animancer-playback', ...clips.slice(0, -1)],
    ['animancer-playback', ...clips.slice(1)],
  ]) {
    assert.ok(inspect([...base, ...playback]).blockers.some(({ code }) => code === 'RIGGING_ASSET_REPORT_INVALID'));
  }
});
