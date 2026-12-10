/** 启动显式请求的本机样板或复用已有预览，运行真实浏览器双端轨迹。 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
const fixture = fileURLToPath(new URL('./', import.meta.url));
const runner = fileURLToPath(new URL('../../../skills/app-quality-review/scripts/web-playtest-together.mjs', import.meta.url));
/** 以串行事件循环为样板提供权威道具状态，重复拾取不改变结算次数。 */
async function serve(project) {
  let winner = null;
  let claims = 0;
  const contenders = new Set();
  const listeners = new Set();
  /** 以服务端不同玩家的实际请求数证明两端都完成了竞争输入。 */
  const payload = () => `data: ${JSON.stringify({ winner, claims, attempts: contenders.size })}\n\n`;
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      listeners.add(response);
      response.write(payload());
      request.on('close', () => listeners.delete(response));
      return;
    }
    if (path === '/claim' && request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      let player;
      try { player = JSON.parse(body).player; } catch { response.writeHead(400).end(); return; }
      if (typeof player !== 'string' || !player) { response.writeHead(400).end(); return; }
      contenders.add(player);
      if (!winner) { winner = player; claims++; }
      for (const listener of listeners) listener.write(payload());
      response.writeHead(200).end();
      return;
    }
    if (path === '/favicon.ico') { response.writeHead(204).end(); return; }
    const routes = { '/': ['index.html', 'text/html'], '/game.js': ['game.js', 'text/javascript'] };
    const entry = routes[path];
    try {
      const bytes = await readFile(path === '/phaser.js' ? join(project, 'node_modules/phaser/dist/phaser.min.js') : join(fixture, entry[0]));
      response.writeHead(200, { 'Content-Type': path === '/phaser.js' ? 'text/javascript' : entry[1], 'Content-Length': bytes.length, 'Cache-Control': 'no-store' }).end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
/** 使用工坊命令行入口运行完整轨迹。 */
async function play(project, trace) {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, [runner, '--project', project, '--trace', trace], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', error = '';
    child.stdout.on('data', data => { out += data; });
    child.stderr.on('data', data => { error += data; });
    child.once('error', reject);
    child.once('close', code => { if (code !== 0) reject(new Error(`${error}\n${out}`)); else done(JSON.parse(out)); });
  });
}
/** 执行竞争、双端收敛和同一玩家重连的断言。 */
async function main() {
  const { values } = parseArgs({ options: { project: { type: 'string' }, url: { type: 'string' }, serve: { type: 'boolean' }, channel: { type: 'string' }, 'cdp-url': { type: 'string' } } });
  assert.ok(values.project, '需要提供已安装样板依赖的项目路径');
  assert.notEqual(Boolean(values.url), Boolean(values.serve), '指定现有 --url 或确认无可复用实例后使用 --serve');
  const project = resolve(values.project);
  const temporary = await mkdtemp(join(tmpdir(), 'workshop-multiplayer-'));
  let preview;
  try {
    if (values.serve) preview = await serve(project);
    const rounds = [
      { type: 'act', players: [{ type: 'click', selector: '#claim' }, { type: 'click', selector: '#claim' }] },
      ...[0, 1].flatMap(player => [
        { type: 'assert', player, path: ['attempts'], equals: 2 },
        { type: 'assert', player, path: ['claims'], equals: 1 },
        { type: 'assert', player, path: ['taken'], equals: true },
      ]),
      { type: 'assertSame', path: ['winner'] },
      { type: 'reconnect', player: 0 },
      { type: 'assert', player: 0, path: ['connected'], equals: true },
      { type: 'assert', player: 0, path: ['claims'], equals: 1 },
    ];
    const trace = { owner: '样板试玩', candidate: 'multiplayer-fixture', url: values.url ?? preview.url, ...(values.channel && { channel: values.channel }), ...(values['cdp-url'] && { cdpUrl: values['cdp-url'] }), rounds };
    const tracePath = join(temporary, 'trace.json');
    await writeFile(tracePath, JSON.stringify(trace));
    const report = await play(project, tracePath);
    assert.equal(report.status, 'PASS');
    assert.notEqual(report.players[0].initialSnapshot.player, report.players[1].initialSnapshot.player);
    const reconnect = report.rounds.find(round => round.type === 'reconnect');
    assert.ok(reconnect.previous.winner);
    assert.equal(reconnect.snapshot.player, reconnect.previous.player);
    assert.equal(reconnect.snapshot.winner, reconnect.previous.winner);
    assert.equal(reconnect.snapshot.isWinner, reconnect.previous.isWinner);
    console.log(JSON.stringify(report));
  } finally {
    if (preview) await new Promise(done => preview.server.close(done));
    await unlink(join(temporary, 'trace.json')).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(temporary);
  }
}
await main();
