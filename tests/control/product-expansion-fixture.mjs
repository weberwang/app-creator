import assert from 'node:assert/strict';
import { productExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion.mjs';

/** 每次创建独立提案，游戏结算与应用任务完成后都可选做结果回顾。 */
export function expansionProposal(game = true) {
  return {
    flow: ['选取任务', '执行操作', '查看结果', '再次开始'],
    systems: [
      { id: 'task', title: '任务系统', existing: true, flow: ['选取任务', '执行操作', '提交结果'], links: [{ to: 'report', label: '传递结果' }] },
      { id: 'report', title: '回顾系统', existing: false, flow: ['读取记录', '比较变化', '选择下一步'], links: [{ to: 'task', label: '再次尝试' }] },
    ],
    dimensions: [
      { label: game ? '核心玩法' : '核心任务', finding: '现有操作已能完成任务并展示结果。' },
      { label: game ? '玩法组合' : '功能组合', finding: '回顾上次结果可帮助用户调整下一次操作。' },
      { label: '内容规模', finding: '结果页仅展示当次记录，无法对照前次表现。' },
      { label: game ? '成长体系' : '使用进阶', finding: '完成次数可从本地记录统计，无需新增等级。' },
      { label: '长期目标', finding: '跨次对照能让用户追踪自己的最佳表现。' },
      { label: game ? '经济系统' : '资源与成本', finding: '查阅记录不涉及奖励发放或额度消耗。' },
      { label: game ? '社交互动' : '协作互动', finding: '个人记录只需本机访问，暂无分享需求。' },
      { label: '运营与留存', finding: '重开时可展示上次进度，降低再次使用的门槛。' },
      { label: '盈利模式', finding: '回顾入口不改变已确认的付费与免费权益。' },
      { label: '差异化与创新', finding: '在同一页标出两次结果差异，省去手动比对。' },
    ],
    plans: [
      { id: 'lean', title: '精简版', summary: '仅展示本次结果', cost: '沿用现有页面', risk: '无法回看记录' },
      { id: 'standard', title: '标准版', summary: '按需对照上一次结果', cost: '缓存最近一条记录', risk: '首次使用没有对照记录' },
      { id: 'rich', title: '丰富版', summary: '保存历史列表并支持任选两次对照', cost: '新增历史选择界面', risk: '需要限制存储容量' },
    ],
    recommended: 'standard',
    reason: '只保留上一次结果就能支持连续两次对照，存储成本可控。',
    items: [{
      id: 'history', title: '结果回顾', design: '从结果页打开上次记录，标注本次变化。', reason: '帮助用户判断下一次如何调整。',
      systemId: 'report', moduleIds: ['result', 'orders'], core: false, dimension: '内容规模', assets: '沿用结果页样式，新增变化方向图标。',
      rules: '完成后才能比较，首次只展示本次', scale: '首版只覆盖结果页', parameters: '初步只保存最近一条记录',
      verification: '连续完成两次后能看见差异',
      plans: { lean: 'reject', standard: 'optional', rich: 'required' },
    }],
  };
}

/** 以真实的阶段 2.5 决定保留原测试范围，重审后仅在原确认失效时重新提交。 */
export async function confirmExpansion(repo, workItem) {
  let current = await productExpansion({ repo, workItem });
  if (current.status === 'confirmed') return current;
  if (current.status === 'missing') {
    current = await productExpansion({ repo, workItem, input: {
      action: 'propose', version: current.version, proposal: expansionProposal(current.game),
    } });
  }
  assert.equal(current.status, 'review');
  const choices = current.proposal.items.map(({ id }) => ({ id, scope: 'reject' }));
  const confirmed = await productExpansion({ repo, workItem, input: {
    action: 'confirm', version: current.version, plan: 'lean', choices, userMessageRef: '测试用户确认保持原范围',
  } });
  assert.equal(confirmed.status, 'confirmed');
  return confirmed;
}
