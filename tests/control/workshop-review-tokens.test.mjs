import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { linkSync, mkdtempSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  findExistingReviewToken, issueProjectReviewToken, pruneWorkshopReviewTokens, readWorkshopReviewToken,
} from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tokens.mjs';

/** 创建独立令牌目录及跨进程复用的同轮次绑定。 */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'review-token-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tokenFile = (token) => ({ root, path: `tokens/${token}.json` });
  return { root, tokenFile, binding: { root: 'project', workItemPath: 'work.json', generation: 'generation-one' } };
}

test('跨进程重开同轮次复用令牌，其他项目与轮次隔离', async (t) => {
  const { root, tokenFile, binding } = fixture(t);
  const first = await issueProjectReviewToken(binding, tokenFile);
  const moduleUrl = new URL('../../skills/app-workflow-control/scripts/runtime/workshop-review-tokens.mjs', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {issueProjectReviewToken} from ${JSON.stringify(moduleUrl)};
const root=process.argv[1], binding=JSON.parse(process.argv[2]);
process.stdout.write(await issueProjectReviewToken(binding,token=>({root,path:'tokens/'+token+'.json'})));`,
    root, JSON.stringify(binding)], { encoding: 'utf8', windowsHide: true });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, first);
  assert.deepEqual(readWorkshopReviewToken(root, `tokens/${first}.json`, '令牌'), binding);
  assert.notEqual(await issueProjectReviewToken({ ...binding, generation: 'generation-two' }, tokenFile), first);
  assert.notEqual(await issueProjectReviewToken({ ...binding, root: 'other-project' }, tokenFile), first);
  assert.equal(readdirSync(join(root, 'tokens')).length, 3);
});

test('过期令牌不可复活，超过读取预算时签发新令牌', async (t) => {
  const { root, tokenFile, binding } = fixture(t);
  const expired = await issueProjectReviewToken(binding, tokenFile);
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
  utimesSync(join(root, 'tokens', `${expired}.json`), old, old);
  const current = await issueProjectReviewToken(binding, tokenFile);
  assert.notEqual(current, expired);
  mkdirSync(join(root, 'tokens'), { recursive: true });
  for (let index = 0; index < 128; index += 1) {
    const name = index.toString(36).padStart(32, 'a') + '.json';
    writeFileSync(join(root, 'tokens', name), '{}');
  }
  assert.notEqual(await issueProjectReviewToken(binding, tokenFile), current);
});

test('同一次枚举回收过期令牌，剩余恰好 128 个时仍可复用且每个候选只读一次', async (t) => {
  const { root, tokenFile, binding } = fixture(t);
  const directory = join(root, 'tokens');
  mkdirSync(directory);
  for (let index = 0; index < 127; index += 1) {
    writeFileSync(join(directory, String(index).padStart(32, '0') + '.json'), '{}');
  }
  const current = 'z'.repeat(32);
  const old = join(directory, 'a'.repeat(32) + '.json');
  writeFileSync(join(directory, current + '.json'), JSON.stringify(binding));
  writeFileSync(old, JSON.stringify(binding));
  utimesSync(old, 0, 0);
  const list = fs.readdirSync, read = fs.readFileSync;
  const reads = [];
  let scans = 0;
  /** 只统计夹具目录，避免其他模块的文件访问干扰结果。 */
  fs.readdirSync = function countScans(path, ...args) {
    if (path === directory) scans += 1;
    return list(path, ...args);
  };
  /** 记录读取路径，不依赖文件系统的枚举顺序或机器速度。 */
  fs.readFileSync = function countReads(path, ...args) {
    if (typeof path === 'string' && path.startsWith(directory)) reads.push(path);
    return read(path, ...args);
  };
  syncBuiltinESMExports();
  try { assert.equal(await issueProjectReviewToken(binding, tokenFile), current); }
  finally {
    fs.readdirSync = list;
    fs.readFileSync = read;
    syncBuiltinESMExports();
  }
  assert.equal(scans, 1);
  assert.ok(reads.includes(join(directory, current + '.json')));
  assert.equal(new Set(reads).size, reads.length);
  assert.ok(!reads.includes(old));
  assert.equal(fs.existsSync(old), false);
});

test('专用目录清理跳过有效令牌、草稿、硬链接和目录链接，并复核过期文件身份', t => {
  const { root } = fixture(t);
  const directory = join(root, 'tokens');
  mkdirSync(directory);
  const active = join(directory, 'a'.repeat(32) + '.json');
  const linked = join(directory, 'b'.repeat(32) + '.json');
  const junction = join(directory, 'c'.repeat(32) + '.json');
  const replaced = join(directory, 'd'.repeat(32) + '.json');
  const draft = join(directory, 'draft.json');
  const replacement = join(root, 'replacement.json');
  writeFileSync(active, '{}');
  for (const path of [draft, linked, replaced, replacement]) {
    writeFileSync(path, '{}');
    utimesSync(path, 0, 0);
  }
  linkSync(linked, join(root, 'other.json'));
  symlinkSync(fixture(t).root, junction, 'junction');
  const stat = fs.lstatSync;
  let replacedOnce = false, activeChecks = 0;
  /** 模拟其他进程在预筛与删除之间用同样过期的不同文件替换原令牌。 */
  fs.lstatSync = function replaceAfterInspection(path, ...args) {
    const result = stat(path, ...args);
    if (path === active) activeChecks += 1;
    if (path === replaced && !replacedOnce) {
      renameSync(replacement, replaced);
      replacedOnce = true;
    }
    return result;
  };
  syncBuiltinESMExports();
  try { pruneWorkshopReviewTokens(root, 'tokens/token.json'); }
  finally { fs.lstatSync = stat; syncBuiltinESMExports(); }
  assert.equal(activeChecks, 1);
  assert.equal(replacedOnce, true);
  for (const path of [active, linked, draft, replaced]) assert.ok(stat(path).isFile());
  assert.ok(stat(junction).isSymbolicLink());
  assert.throws(() => pruneWorkshopReviewTokens(root, 'tokens/' + 'c'.repeat(32) + '.json/token.json'), /越出项目|父级不是目录/);
});

test('查找同轮草稿按评分选择且不授权旧令牌，重新签发拒绝复用硬链接', async t => {
  const { root, tokenFile, binding } = fixture(t);
  const directory = join(root, 'tokens');
  const prior = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = directory;
  t.after(() => {
    if (prior === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = prior;
  });
  const first = await issueProjectReviewToken(binding, tokenFile);
  const second = 'b'.repeat(32);
  writeFileSync(join(directory, second + '.json'), JSON.stringify(binding));
  assert.equal(findExistingReviewToken('stage5', binding, token => token === second ? 2 : 1), second);
  assert.equal(findExistingReviewToken('stage5', { ...binding, generation: 'other' }), null);
  utimesSync(join(directory, second + '.json'), 0, 0);
  assert.throws(() => readWorkshopReviewToken(directory, second + '.json', '令牌'), /过期/);
  linkSync(join(directory, first + '.json'), join(root, 'alias.json'));
  const fresh = await issueProjectReviewToken(binding, tokenFile);
  assert.notEqual(fresh, first);
  assert.notEqual(fresh, second);
});
