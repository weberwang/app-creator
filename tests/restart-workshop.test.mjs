import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// 所有子进程只使用本用例的临时用户目录。
const script = fileURLToPath(new URL('../packages/codex-plugin/restart-workshop.mjs', import.meta.url));
const table = '[plugins."app-creator-workshop@app-creator"]';

/** 通过命令行执行真实脚本，返回退出状态、输出和最终配置。 */
function run(t, source, { args = [], observe = false, interrupt = false } = {}) {
  const prefix = join(resolve(tmpdir()), 'restart-workshop-');
  const home = mkdtempSync(prefix);
  t.after(() => {
    assert.ok(home.startsWith(prefix));
    rmSync(home, { recursive: true, force: true });
  });
  const config = join(home, 'config.toml');
  if (source !== undefined) writeFileSync(config, source);
  const options = [];
  if (observe) {
    // 在真实等待开始时同步观察磁盘并模拟另一个写者，避免轮询错过短暂的关闭状态。
    const observer = `
      import { appendFileSync, copyFileSync } from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import timers from 'node:timers/promises';
      const delay = timers.setTimeout;
      /** 仅在测试进程中记录等待时长与关闭后的配置，并可模拟中断。 */
      timers.setTimeout = (ms, ...args) => {
        copyFileSync('config.toml', 'disabled-' + ms);
        appendFileSync('config.toml', '\\n# 并发编辑');
        if (${interrupt}) process.emit('SIGTERM');
        return delay(ms, ...args);
      };
      syncBuiltinESMExports();
    `;
    options.push('--import', `data:text/javascript,${encodeURIComponent(observer)}`);
  }
  const result = spawnSync(process.execPath, [...options, script, ...args], {
    cwd: home,
    env: { ...process.env, CODEX_HOME: home, HOME: home, USERPROFILE: home },
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.ifError(result.error);
  const files = readdirSync(home);
  assert.deepEqual(files.filter(name => name !== 'disabled-1000'), source === undefined ? [] : ['config.toml']);
  return {
    ...result,
    final: source === undefined ? undefined : readFileSync(config, 'utf8'),
    disabled: files.includes('disabled-1000') ? readFileSync(join(home, 'disabled-1000'), 'utf8') : undefined,
  };
}

test('只切换工坊开关，保留原字节、其他插件与等待期间的编辑', (t) => {
  const source = [
    '\uFEFF# 用户配置',
    '[plugins."other@local"]',
    'enabled = true',
    `${table} # 工坊`,
    ' token = "private-value"',
    '\tenabled  =\ttrue   # 仅此项',
    '[plugins."app-creator-workshop@other"]',
    'enabled = true',
  ].join('\r\n');
  const result = run(t, source, { observe: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.disabled, source.replace('\ttrue', '\tfalse'));
  assert.equal(result.final, source + '\n# 并发编辑');
  assert.match(result.stdout, /用户配置已先关闭再启用/);
  assert.doesNotMatch(result.stdout + result.stderr, /private-value|已重连/);
});

test('原来已关闭的工坊直接启用，无需等待', (t) => {
  const source = `${table}\nenabled = false # 初始关闭`;
  const result = run(t, source, { observe: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.disabled, undefined);
  assert.equal(result.final, source.replace('false', 'true'));
  assert.match(result.stdout, /用户配置已启用/);
});

test('等待期间收到退出信号仍按最新配置恢复启用', (t) => {
  const source = `${table}\nenabled = true`;
  const result = run(t, source, { observe: true, interrupt: true });
  assert.equal(result.status, 1);
  assert.equal(result.disabled, source.replace('true', 'false'));
  assert.equal(result.final, source + '\n# 并发编辑');
  assert.match(result.stderr, /手动启用/);
});

test('拒绝额外参数、缺失或无效配置，错误输出不暴露原文', (t) => {
  const valid = `${table}\nenabled = true`;
  for (const [source, args] of [
    [valid, ['--other']],
    [undefined],
    ['[plugins."other@local"]\nenabled = true'],
    [`${table}\nname = "private-value"`],
    [`${table}\nenabled = "true"`],
    [`${valid}\ntoken = private-value`],
    [`${valid}\nenabled = false`],
    [`text = """\n${valid}\n"""\nplugins."app-creator-workshop@app-creator".enabled = true`],
  ]) {
    const result = run(t, source, { args });
    assert.equal(result.status, 1);
    assert.equal(result.final, source);
    assert.match(result.stderr, /手动启用/);
    assert.doesNotMatch(result.stdout + result.stderr, /private-value|enabled =/);
  }
});
