import { gameArchitectureTemplate } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { completeUnit, initializeWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { bindEvidence, bindImplementation, frozenReview, prepareGlobalVisualFixture, putFoundationDataFixture,
  putJson, readWork, submitPassingUnits } from './controller-fixture.mjs';
import { confirmFixtureArt } from './foundation-art-fixture.mjs';

/** 从已确认的项目方案完成基础工程，Phaser 的启动入口和显示宿主均须纳入实施及回读。 */
export async function prepareRegisteredFoundation(repo, stack) {
  const game = stack === 'phaser';
  const initialized = await initializeWork({ repo, args: { id: 'foundation', stack, type: 'FOUNDATION', objective: '建立公共宿主' } });
  const workPath = initialized.metadata.workItemPath;
  const foundation = loadWork(repo, workPath);
  await putFoundationDataFixture(repo, foundation);
  const ref = await prepareGlobalVisualFixture(repo, { ...foundation, visual: {} });
  foundation.foundationVisualRef = await frozenReview(repo, await putJson(repo, 'docs/visual.json', {
    schemaVersion: '1.0', projectId: foundation.projectId, stack, foundationWorkItemPath: workPath,
    baselineDecisionRef: await confirmFixtureArt(repo, workPath, foundation, [ref]),
    baselines: [{ route: game ? 'image' : 'figma-app', ref }],
  }));
  Object.assign(foundation.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(repo, workPath, foundation);
  const binding = { repo, workItem: workPath, args: {} };
  for (const to of ['BASELINE', 'PROPOSAL', 'REVIEW']) await transitionWork({ ...binding, to });
  const template = game && gameArchitectureTemplate(repo, stack).template;
  const unitPaths = game ? template.project.entryPoints : ['lib/foundation.dart'];
  const { packPath, units } = await bindImplementation({ repo, workPath, work: loadWork(repo, workPath), stage: 'foundation', unitPaths: game ? [...unitPaths, 'src/game/ui.ts'] : unitPaths });
  const pack = await readWork(repo, packPath);
  pack.systemCoverage.modules[0].designRefs.push(foundation.foundationVisualRef);
  await putJson(repo, packPath, pack);
  await transitionWork({ ...binding, to: 'IMPLEMENTING' });
  await submitPassingUnits({ repo, workPath, work: loadWork(repo, workPath), packPath, units });
  for (const unit of units) await completeUnit({ repo, workItem: workPath, resultPath: unit.resultPath });
  await bindEvidence({ repo, workPath, work: loadWork(repo, workPath), packPath, stage: 'foundation' });
  if (game) {
    const manifest = await readWork(repo, loadWork(repo, workPath).evidenceRef.path);
    await putJson(repo, manifest.items.find(row => row.category === 'architecture-structure').path, {
      schemaVersion: '1.0', workItemId: foundation.workItemId, stack, templateVersion: template.templateVersion,
      entryPoints: unitPaths, nativeSourceRef: await frozenReview(repo, 'src/game/ui.ts'),
      layers: template.display.layers.filter(row => !row.optional).map(({ id, mount }) => ({
        id, mount, nativePath: id === 'content' ? 'Play/ContentRoot' : mount, ...(id === 'popups' && { childCount: 0 }),
      })),
    });
  }
  for (const to of ['VALIDATING', 'PASSED', 'COMPLETE']) await transitionWork({ ...binding, to });
}
