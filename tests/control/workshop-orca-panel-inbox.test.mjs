import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createOrcaPanelInbox } from '../../skills/app-workflow-control/scripts/runtime/workshop-orca-panel-inbox.mjs';

const sessionId = '3540ecf3-47c3-4876-b825-81bf5d6b3595';
const url = `http://127.0.0.1:42098/${'b'.repeat(64)}/`;

/** 通过同一私有目录模拟相互独立的 MCP 与 worker，全部写入临时测试目录。 */
async function setup(t) {
  const parent = await mkdtemp(join(tmpdir(), 'orca-panel-review-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const one = join(parent, 'one');
  const two = join(parent, 'two');
  await mkdir(one);
  await mkdir(two);
  const directory = join(parent, 'inbox');
  const card = { id: 'a'.repeat(64), title: '送审', uri: 'ui://app-workshop/v3-review.html',
    workspaceIds: ['workspace-1'], sessionId, url, projectPath: one };
  return { directory, one, two, card };
}

test('Orca 审阅票据支持并发登记、项目隔离及过期', async (t) => {
  const { directory, one, two, card } = await setup(t);
  let time = 1_000_000;
  const publisher = createOrcaPanelInbox({ directory, now: () => time });
  const worker = createOrcaPanelInbox({ directory, now: () => time });
  assert.deepEqual(await worker.list(one), []);
  const other = { ...card, id: 'c'.repeat(64), projectPath: two };
  await Promise.all([publisher.publish(card), publisher.publish(other)]);
  assert.deepEqual((await worker.list(one)).map(({ id }) => id), [card.id]);
  assert.equal(await worker.get(two, card.id), null);
  assert.equal(await worker.get(one, '../../other'), null);
  assert.deepEqual((await worker.get(one, card.id)).workspaceIds, card.workspaceIds);
  time += 2 * 60 * 60 * 1000;
  assert.deepEqual(await worker.list(one), []);
  assert.equal(await worker.get(two, other.id), null);
});

test('Orca 侧栏传输限制回环地址、操作范围和重定向', async (t) => {
  const { directory, card } = await setup(t);
  const calls = [];
  const inbox = createOrcaPanelInbox({ directory, async fetch(target, options) {
    calls.push({ target, options });
    return new Response(JSON.stringify({ snapshot: { title: '送审' } }), { headers: { 'Content-Type': 'application/json' } });
  } });
  for (const invalid of ['http://localhost:42098', 'http://127.0.0.1:42098@other', 'https://127.0.0.1:42098']) {
    await assert.rejects(inbox.publish({ ...card, url: invalid }), /无效/u);
  }
  await assert.rejects(inbox.publish({ ...card, workspaceIds: [] }), /无效/u);
  const record = await inbox.publish(card);
  await assert.rejects(inbox.request({ ...record, url: 'http://127.0.0.1:42098/unverified/' }, 'snapshot', {}), /无效/u);
  await assert.rejects(inbox.request(record, 'unknown', {}), /无效/u);
  assert.equal(calls.length, 0);
  assert.deepEqual(await inbox.request(record, 'snapshot', {}), { snapshot: { title: '送审' } });
  assert.equal(calls[0].target, `${url}rpc`);
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers.Origin, new URL(url).origin);
});
