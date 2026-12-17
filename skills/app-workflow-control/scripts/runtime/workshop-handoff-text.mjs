/** 审阅对话只重复用户看得见的决定，文件身份留给控制器核对。 */
export function workshopReviewText(snapshot) {
  const title = snapshot.title || snapshot.scopeName || '当前卡片';
  if (snapshot.decision === 'ROUTES_SELECTED') return `《${title}》的技术路线已选择。请按所选路线同步相关章节，校验一致后直接继续。仅在新增选项、出现待决问题或改动超出范围时回原卡询问。`;
  if (snapshot.decision === 'REJECTED') {
    const feedback = typeof snapshot.feedback === 'string' ? snapshot.feedback.trim() : '';
    return [`审阅《${title}》需要修改。`, feedback && `用户意见「${feedback}」`, '请完成修改并重新送审。'].filter(Boolean).join('\n');
  }
  return `审阅《${title}》已确认。请继续准备下一审阅。`;
}
