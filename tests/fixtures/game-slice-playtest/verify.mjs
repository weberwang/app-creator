/** 用相同真实浏览器输入验证 Phaser 关卡的基线和更换资源后的候选。 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const project = fileURLToPath(new URL('./', import.meta.url));
const defaultRunner = fileURLToPath(new URL('../../../skills/app-quality-review/scripts/web-playtest.mjs', import.meta.url));

/** 仅服务样板所需的几个固定文件，测试结束释放本次创建的端口。 */
async function serveFixture() {
  const routes = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/baseline/', ['index.html', 'text/html; charset=utf-8']],
    ['/refined/', ['index.html', 'text/html; charset=utf-8']],
    ['/game.js', ['game.js', 'text/javascript; charset=utf-8']],
    ['/phaser.js', ['node_modules/phaser/dist/phaser.min.js', 'text/javascript; charset=utf-8']],
    ['/baseline.json', ['baseline.json', 'application/json']],
    ['/refined.json', ['refined.json', 'application/json']],
  ]);
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    if (path === '/favicon.ico') {
      response.writeHead(204).end();
      return;
    }
    try {
      const entry = routes.get(path);
      if (request.method !== 'GET' || !entry) {
        response.writeHead(404).end();
        return;
      }
      const body = await readFile(join(project, entry[0]));
      response.writeHead(200, {
        'Content-Type': entry[1], 'Content-Length': body.length, 'Cache-Control': 'no-store',
      }).end(body);
    } catch {
      response.writeHead(500).end('样板文件读取失败');
    }
  });
  await new Promise((resolveReady, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveReady);
  });
  return { url: `http://127.0.0.1:${server.address().port}/`, server };
}

/** 在独立进程中运行插件正常命令入口，读取未经人工改写的输出。 */
function play(runner, trace) {
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, [runner, '--project', project, '--trace', trace], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    const output = [];
    const errors = [];
    child.stdout.on('data', chunk => output.push(chunk));
    child.stderr.on('data', chunk => errors.push(chunk));
    child.once('error', reject);
    child.once('close', code => {
      const stdout = Buffer.concat(output).toString('utf8');
      if (code !== 0) {
        reject(new Error(`试玩退出码 ${code}\n${stdout}\n${Buffer.concat(errors).toString('utf8')}`));
      } else {
        try {
          resolveResult(JSON.parse(stdout));
        } catch (error) {
          reject(new Error(`试玩输出不是 JSON：${error.message}\n${stdout}`));
        }
      }
    });
  });
}

/** 复用明确给定的预览。只有调用方显式选择本地样板服务时才启动新实例。 */
async function main() {
  const { values } = parseArgs({ options: {
    runner: { type: 'string' }, url: { type: 'string' }, serve: { type: 'boolean' },
    channel: { type: 'string' }, 'cdp-url': { type: 'string' },
  } });
  assert.notEqual(Boolean(values.url), Boolean(values.serve), '传入现有样板的 --url，或确认没有可复用实例后使用 --serve');
  const runner = values.runner ? resolve(values.runner) : defaultRunner;
  const common = JSON.parse(await readFile(join(project, 'trace.json'), 'utf8'));
  const temporary = await mkdtemp(join(tmpdir(), 'workshop-phaser-trace-'));
  const tracePath = join(temporary, 'trace.json');
  let preview;
  try {
    if (values.serve) preview = await serveFixture();
    for (const version of ['baseline', 'refined']) {
      const url = new URL(`${version}/`, values.url ?? preview.url);
      const trace = {
        candidate: `phaser-slice-${version}`, owner: 'sample-verification', url: url.href,
        ...(values.channel && { channel: values.channel }),
        ...(values['cdp-url'] && { cdpUrl: values['cdp-url'] }),
        steps: [{ type: 'assert', path: ['assetVersion'], equals: version }, ...common],
      };
      await writeFile(tracePath, JSON.stringify(trace), 'utf8');
      const report = await play(runner, tracePath);
      assert.equal(report.status, 'PASS');
      assert.equal(report.steps.length, trace.steps.length);
      console.log(JSON.stringify({ version, report }));
    }
  } finally {
    if (preview) await new Promise(resolveClose => preview.server.close(resolveClose));
    await unlink(tracePath).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(temporary);
  }
}

await main();
