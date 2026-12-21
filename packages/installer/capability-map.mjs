/** 安装时始终包含的公共技能。 */
export const CORE_SKILLS = Object.freeze([
  'app-creator-workflow', 'app-workflow-control', 'grilling', 'app-experience-review',
  'app-diagnosing-bugs', 'app-asset-workflow', 'app-image-optimization',
  // 评分工具随各栈分发，仅由用户点名调用。
  'app-score-to-target',
]);
