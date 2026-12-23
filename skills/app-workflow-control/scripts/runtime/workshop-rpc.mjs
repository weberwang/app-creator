import { createInterface } from 'node:readline';
import { parentPort, workerData } from 'node:worker_threads';

// 直接启动的 MCP 与插件外层都使用 stdio，仅插件内部的服务线程走专用消息端口。
const port = workerData === 'workshop-service' ? parentPort : null;

/** 线程间传递结构化消息，只有最外层向宿主写入单行 JSON。 */
export function send(message) {
  if (port) port.postMessage(message);
  else process.stdout.write(JSON.stringify(message) + '\n');
}

/** 宿主取消请求不代表业务代码已停止。仅向守护层回报执行结束，不给宿主补发响应。 */
export function finishCancellation(id) {
  port?.postMessage({ id, cancelled: true });
}

/** 交给业务层的始终是同一份 JSON-RPC 协议，非法输入不终止后续请求。 */
export function receive(dispatch, close) {
  if (port) {
    port.on('message', message => {
      // 宿主结束输入时释放监听，但保留已开始的文件读写和回执。
      if (message === null) {
        port.unref();
        close();
      } else void dispatch(message);
    });
    return;
  }
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on('close', close);
  input.on('line', line => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON 解析失败' } });
      return;
    }
    void dispatch(message);
  });
}
