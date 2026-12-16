/** 仅模拟无附件时的卡片交接边界，让各阶段测试直接断言发往宿主的原始请求。 */
export function createCardClient() {
  return {
    /** 视图本身已保存快照，测试不挂载实际的附件控件。 */
    open() {},
    /** 将交接请求原样转给用例中已有的宿主消息队列。 */
    request(send, method, params) { return send(method, params); },
    /** 无附件时允许发起额外的参考资料请求。 */
    hasAttachments() { return false; },
    /** 保留用例提供的反馈，不插入额外内容。 */
    attachmentFeedback() { return ''; },
  };
}
