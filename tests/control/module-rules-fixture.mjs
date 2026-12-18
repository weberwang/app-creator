import { entityReviewScopeSha256, moduleReviewEntities } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review.mjs';

/** 为专测其他门禁的合成方案提供匹配当前实体定义的确认夹具。 */
export function withModuleEntityReview(plan) {
  const { workItemId, objectId } = plan;
  return {
    ...plan,
    entityReview: {
      schemaVersion: '1.0', workItemId, objectId, requests: [],
      finalizedAt: '2026-01-01T00:00:00.000Z', finalizationDecisionRef: 'codex-elicitation:synthetic-test',
      finalizationDataSha256: entityReviewScopeSha256(plan),
      confirmations: [...moduleReviewEntities(plan).values()].map(({ key, sha256 }) => ({
        key, sha256, decisionRef: `test-only://entity-review/${encodeURIComponent(key)}`,
      })),
    },
  };
}

/** 为测试方案补齐覆盖所有条目的流程和明确的组合规则。 */
export function withModuleRules(plan, { game = Boolean(plan.levelAssembly) } = {}) {
  const entries = plan.entries.map((entry) => ({ ...entry }));
  /** 依照方案顺序生成流程和功能影响的引用。 */
  const ids = (kind) => entries.filter((entry) => entry.kind === kind).map((entry) => entry.id);
  const stateIds = ids('state');
  const functionIds = ids('function');
  const entryStep = ids('step')[0];
  let transitionIndex = 0;
  for (const entry of entries) {
    if (entry.kind === 'function') {
      // 增加显示状态后重新合成规则时，保留初始游戏方案逐功能的反馈决定。
      const feedbackCases = entry.design?.feedbackCases ?? (game ? [{
        event: functionIds.length === 1 ? 'enter' : `enter.${entry.id}`, trigger: '玩家确认进入',
        targets: [`step:${entryStep}`], notice: 'none', mode: 'new', checks: [],
      }] : undefined);
      entry.trigger = feedbackCases ? '玩家确认进入' : '用户触发该机制';
      entry.resolution = '按方案产生可验证结果';
      entry.design = {
        basis: '合成流程用于验证模块交接', boundary: '重复进入仍停留在当前步骤',
        feedback: '进入对应步骤并显示本轮结果',
        ...(feedbackCases && { feedbackCases }),
        impacts: [{ kind: 'step', id: entryStep, effect: '展示当前流程内容' }],
      };
    }
    if (entry.kind === 'transition') {
      entry.fromStateId = stateIds[Math.min(transitionIndex, stateIds.length - 1)];
      entry.toStateId = stateIds[Math.min(transitionIndex + 1, stateIds.length - 1)];
      entry.trigger = '触发状态转换';
      transitionIndex += 1;
    }
  }
  // 仅有未被转换覆盖的状态作为额外入口，防止测试夹具制造不可达状态。
  const targets = new Set(entries.filter((entry) => entry.kind === 'transition').map((entry) => entry.toStateId));
  const initialStateIds = stateIds.filter((id, index) => index === 0 || !targets.has(id));
  const combinations = functionIds.length > 1 ? [{
    id: 'combined-functions', functionIds,
    trigger: '机制同时适用',
    resolution: '各机制按约定独立结算',
    verification: { kind: 'function', id: functionIds[0] },
  }] : [];
  return withModuleEntityReview({
    purpose: '验证本轮模块的正式行为和阶段交接。',
    ...plan, entries,
    // 这些夹具验证流程与视觉交接，业务数据合同由专门用例覆盖。
    dataLayer: plan.dataLayer ?? { records: [], noDataReason: '合成方案只演示视觉和流程交接，未引入业务数据。' },
    rules: {
      flows: [{
        id: 'fixture-flow', functionIds, stateIds, initialStateIds, stepIds: ids('step'),
        transitionIds: ids('transition'), progressIds: ids('progress'),
        combinationIds: combinations.map((item) => item.id),
        simultaneousGroups: functionIds.length > 2 ? [functionIds] : [],
      }],
      combinations,
      openQuestions: [],
    },
  });
}

/** 将模块方案条目与实际流程统一转换为设计清单的覆盖标识。 */
export function moduleDesignItems(plan) {
  return [
    ...plan.entries.map(({ kind, id }) => ({ kind, id })),
    ...plan.rules.flows.map(({ id }) => ({ kind: 'flow', id })),
  ];
}
