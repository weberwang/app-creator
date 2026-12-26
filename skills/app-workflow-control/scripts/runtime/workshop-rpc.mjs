import { createInterface } from 'node:readline';

/** 每条 JSON-RPC 消息独占一行，供宿主从标准输出读取。 */
export function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

/** 按行解析宿主请求，非法输入不终止后续请求。 */
export function receive(dispatch, close) {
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
