import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { issueProjectReviewToken, readWorkshopReviewToken } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tokens.mjs';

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
