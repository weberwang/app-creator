/** 审阅对话只重复用户看得见的决定，文件身份留给控制器核对。 */
export function workshopReviewText(snapshot) {
  const title = snapshot.title || snapshot.scopeName || '当前卡片';
  if (snapshot.deliveryResults?.length) {
    const rows = [snapshot, ...snapshot.deliveryResults];
    const summary = ['《' + title + '》同批审阅已提交。', ...rows.map(row =>
      (row.batchId ?? row.workItemPath) + (row.decision === 'APPROVED' ? ' 已确认' : ' 需修改，' + row.feedback)),
    '逐项核对当前决定。只返修受影响的内容，复验共享机制的消费者，保留其余有效确认。'].join('\n');
    // 多个成员各有独立的意见上限，长意见保存在各自决定中，交接只发摘要。
    return summary.length <= 8000 ? summary : '同批审阅已提交，共 ' + rows.length + ' 项，退修 '
      + rows.filter(row => row.decision === 'REJECTED').length + ' 项。请逐项读取审阅决定与完整意见。';
  }
  if (snapshot.decision === 'ROUTES_SELECTED') return `《${title}》的技术路线已选择。请按所选路线同步相关章节，校验一致后直接继续。仅在新增选项、出现待决问题或改动超出范围时回原卡询问。`;
  if (snapshot.decision === 'REJECTED') {
    const feedback = typeof snapshot.feedback === 'string' ? snapshot.feedback.trim() : '';
    return [`审阅《${title}》需要修改。`, feedback && `用户意见「${feedback}」`, '请完成修改并重新送审。'].filter(Boolean).join('\n');
  }
  return `审阅《${title}》已确认。请继续准备下一审阅。`;
}
