/** 只供隔离工程模拟本批跳过申请，不能单凭材料放行。 */
export const grayboxSkip = { mode: 'skip', scope: '本批既有机制的代表路径', reason: '复用既有操作与碰撞参数',
  basis: '测试场景已覆盖原操作', risks: '新布局未试玩，可能需要调整间距' };

/** 明确模拟用户勾选独立确认项，不替普通审阅题提供答案。 */
export const grayboxConsent = { choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] };
