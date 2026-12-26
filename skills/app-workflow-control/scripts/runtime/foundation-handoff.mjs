import { GAME_STACKS } from './constants.mjs';
import { workflowMode } from './task-policy.mjs';

/** 独立轻量修复没有后续模块交付，不能因为工作项类型相同就扩大范围。 */
export function isStandardFoundation(work) {
  return work?.workItemType === 'FOUNDATION' && work.stageId === 'foundation-engineering' && workflowMode(work) === 'standard';
}

/** 阶段 5 需要独立的业务目标和设计路线，由当前执行者按已确认范围选择，控制器不猜测或代建空模块。 */
function startModule(work) {
  const inherited = Boolean(work.gameProjectRef || work.productProjectRef);
  const scope = (work.gameProjectRef || work.productProjectRef) && work.stack !== 'nodejs'
    ? '正式可见对象先核对 --production-scope 对应的生产总范围、--production-batch 当前批次及其依赖，按同一批次恢复或创建，存在依赖时同时提供 --production-dependencies。'
    : '';
  const target = GAME_STACKS.includes(work.stack)
    ? '游戏用 SCENE，按 GDD 和试玩结论设计首版完整局内循环，沿用已选 --design-route。按阶段 3「内容扩展规划」绑定首批 contentIds 和验收用例，只细化当前批次。'
      + (inherited ? '按本模块实际变化按需补充玩法与运营专项。'
        : '在 V0 主动判断是否需要更多内容。立项或试玩只有少量关卡、解锁点不代表不足。按 playDepth 说明判断依据，按 liveOps 判断首版运营与留存。')
    : work.stack === 'nodejs'
      ? '服务端按首条业务路径建立非视觉 MODULE。'
      : '按首条核心业务路径选择 PAGE、DISPLAY_LAYER 或非视觉 MODULE。';
  return '在已授权的项目范围内，本轮自动进入阶段 5（scene-production），无需再问是否继续。'
    + (inherited ? '继承阶段 2.5 的系统图和设计 ID，结合阶段 3 分工恢复对应模块。V0 只深化当前模块，不重复确认系统设计。'
      : '先读取 explore-requirements --scope project 的 V0 记录。首次交接按 skills/app-workflow-control/references/requirement-exploration.md 用简短流程图展示推荐开发顺序，用勾选清单列出建议和理由。已有结论直接沿用，有未决建议时等待用户修改确认，只带入明确采纳项。')
    + scope
    + '先核对同项目、同技术栈、同一方案下的工作项，已有对应模块就从实际进度续作，已完成的范围不重复创建。'
    + '缺少对应工作项时用 init 沿用 --project-id 和 --stack，按真实模块确定 --id、--objective 和 --type。'
    + target + '阶段 5 必做 V0。新模块用 explore-requirements --scope module 展示本模块操作流程和差异，有新增取舍时等待确认。没有待确认的建议时继续，完成生产分析再送审 V1。V1–V3 使用 Codex 持续模式。按当前阶段的 next 开展工作，推进至首个适用审阅或实际阻断。用户明确限定只做基础工程时到此结束。';
}

/** 只在成功的控制器响应中交接，PASSED 仍需通过关闭时的证据复核。 */
export function foundationNext(work) {
  if (!isStandardFoundation(work)) return;
  if (work.globalState === 'COMPLETE') return startModule(work);
  if (['PASSED', 'INTEGRATING'].includes(work.globalState)) {
    return '本轮继续对基础工程执行 transition --to COMPLETE，按成功结果的 next 继续。';
  }
}

/** 末次审阅可能是加载稿、全局基线、实体或工程卡。只有工程证据和适用审阅均通过，才交接模块。 */
export function foundationContinuation(work) {
  if (!isStandardFoundation(work)) return '';
  const verify = work.globalState === 'COMPLETE'
    ? '先用 check 复核当前基础工程，通过后继续。'
    : '完成阶段 4 实施和工程验证，已送审的各批次均须有效确认。按当前状态依次推进到 PASSED、COMPLETE，阻断时先解决缺项。仅在 COMPLETE 成功后继续。';
  return verify + startModule(work)
    + '下一次送审用 refresh_app_workshop，外层 workItemPath 指向待审工作项，previousReview 保留原基础工程的 workItemPath、requestId 和 claimId。';
}
