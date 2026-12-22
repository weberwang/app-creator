import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';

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

/** 运行项目外层入口，手动交错初始化和工具结果，避免真实宿主的消息时序影响测试。 */
export async function projectPanel(mountView) {
  const template = await readFile(new URL('../../skills/app-workflow-control/assets/entity-review-panel.html', import.meta.url), 'utf8');
  const script = template.match(/<script>([\s\S]*?)<\/script>/u)[1].replace('/* PROJECT_WORKSHOP_VIEW */ false', 'true');
  const requests = [], mounts = [], receipts = [], notices = [];
  // 只记录协议发送，所有应答均由用例显式发回。
  const parent = { postMessage(message) { requests.push(message); } };
  const connection = { hidden: false };
  const timers = new Set();
  let receive;
  const window = {
    parent,
    /** 让用例显式触发无响应请求的超时，无须等待真实计时器。 */
    setTimeout(callback) { timers.add(callback); return callback; },
    /** 已收到应答的请求不再触发超时。 */
    clearTimeout(callback) { timers.delete(callback); },
    addEventListener(type, handler) { if (type === 'message') receive = handler; },
    workshopCardClient: {
      request(raw, ...args) { return raw(...args); },
      open(snapshot) { receipts.push(snapshot); },
    },
  };
  const document = { getElementById(id) { return id === 'connection-status' ? connection : { addEventListener() {} }; } };
  runInContext(script, createContext({ window, document, createWorkshopEntityReview() {},
    /** 测试可挂载真实工坊，也可只捕获通知。 */
    mountProjectWorkshop(args) {
      mounts.push(args.snapshot);
      return mountView?.(args) ?? { notice: value => notices.push(value) };
    } }));
  /** 只从受信父窗口投递标准协议消息。 */
  function deliver(data) { receive({ source: parent, data: { jsonrpc: '2.0', ...data } }); }
  return {
    connection, mounts, receipts, requests, notices, deliver,
    /** 仅触发已经挂起的请求，避免消费后续新建的检查。 */
    expire() {
      for (const callback of [...timers]) {
        timers.delete(callback);
        callback();
      }
    },
    /** 模拟宿主异步完成初始化。 */
    async ready() {
      deliver({ id: requests[0].id, result: {} });
      await new Promise((resolve) => setImmediate(resolve));
    },
    /** 复用回执和完整快照使用同一宿主通知。 */
    result(structuredContent, isError = false) {
      deliver({ method: 'ui/notifications/tool-result', params: { structuredContent, isError } });
    },
  };
}
