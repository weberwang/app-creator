import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { wechatReviewBasis, approvedWechatOperations } from '../../skills/app-workflow-control/scripts/runtime/wechat-operations-review.mjs';
import { projectReviewChoices } from '../../skills/app-workflow-control/scripts/runtime/project-review-choices.mjs';
import { panel, sample, open } from './project-review-view-harness.mjs';
import {
  WECHAT_GENRES, WECHAT_OPERATIONS, recommendWechatOperations, wechatOperationsPlan,
} from '../../skills/app-workflow-control/scripts/runtime/wechat-operations.mjs';

/** 固定交接顺序，避免目录新增或删减后由测试自动接受。 */
const operationIds = ['share', 'challenge', 'ranking', 'favorite', 'club', 'daily', 'subscribe', 'analytics', 'materials'];

test('末组只向受支持的微信小游戏出题，暂不接入与具体选项双向互斥', async () => {
  const channels = new Map([['首版 微信小游戏', {}]]);
  const text = '微信运营类型：竞速\n~~~\n微信运营类型：塔防\n~~~';
  assert.equal(wechatReviewBasis(channels, text, 'roblox'), undefined);
  assert.equal(wechatReviewBasis(new Map([['微信 H5', {}]]), text, 'unity'), undefined);
  assert.throws(() => wechatReviewBasis(channels, text + '\n微信运营类型：卡牌', 'unity'), /唯一/);
  const basis = { wechatOperations: wechatReviewBasis(channels, text, 'unity') };
  assert.equal(basis.wechatOperations.genre, 'racing');
  const kind = 'gdd-release-scope';
  const { groups } = projectReviewChoices(text, { kind, basis });
  const instance = await panel('ui://app-workshop/v5/stage2-review.html');
  await open(instance, sample({ reviewKind: kind, reviewText: text, reviewRef: { path: 'gdd.md' }, choiceGroups: groups }));
  const field = instance.getNode('choice-groups').firstChild;
  const share = field.children[1].firstChild;
  const none = field.children.at(-1).firstChild;
  assert.equal(share.checked, false);
  share.checked = true;
  share.dispatch('change');
  none.checked = true;
  none.dispatch('change');
  assert.equal(share.checked, false);
  share.checked = true;
  share.dispatch('change');
  assert.equal(none.checked, false);
  none.checked = true;
  none.dispatch('change');
  instance.getNode('approve').dispatch('click');
  const choiceAnswers = structuredClone(instance.current().params.arguments.choiceAnswers);
  const card = { kind, stack: 'unity', basis, decision: 'APPROVED', choiceAnswers,
    userText: '确认版本范围、成长与验收\n微信小游戏运营能力：暂不接入微信运营能力' };
  assert.deepEqual(approvedWechatOperations(channels, text, card).selected, []);
  assert.throws(() => approvedWechatOperations(channels, '微信运营类型：派对', card), /已变化/);
});

test('玩法沿用既有类型，推荐按玩法区分且不会自动采纳', () => {
  assert.deepEqual(WECHAT_GENRES.map(item => item.id), [
    'puzzle', 'simulation', 'roguelike', 'idle', 'tower-defense', 'open-world',
    'card', 'racing', 'rpg', 'rhythm', 'party', 'arcade', 'other',
  ]);
  for (const { id, label } of WECHAT_GENRES) {
    assert.match(label, /\p{Script=Han}/u);
    const recommended = recommendWechatOperations(id);
    assert.ok(recommended.length > 0 && recommended.length < operationIds.length);
    assert.deepEqual(recommended, operationIds.filter(key => recommended.includes(key)));
    assert.deepEqual(wechatOperationsPlan({ genre: id, selected: [] }),
      { genre: id, selected: [], steps: [], events: [], drafts: [] });
  }
  assert.ok(recommendWechatOperations('racing').includes('challenge'));
  assert.ok(!recommendWechatOperations('idle').includes('challenge'));
  assert.ok(recommendWechatOperations('idle').includes('subscribe'));
  assert.ok(!recommendWechatOperations('puzzle').includes('subscribe'));
});

test('九项能力按用途分组，保留中文前置条件、风险检查和失败退路', () => {
  assert.deepEqual(WECHAT_OPERATIONS.map(item => item.id), operationIds);
  assert.ok(new Set(WECHAT_OPERATIONS.map(item => item.group)).size > 1);
  for (const item of WECHAT_OPERATIONS) {
    for (const key of ['label', 'group', 'reason', 'flow', 'requires', 'check', 'fallback']) {
      assert.match(item[key], /\p{Script=Han}/u, item.id + '.' + key);
    }
    for (const list of [item.apis, item.events]) {
      assert.ok(Array.isArray(list));
      for (const name of list) assert.match(name, /^[a-z][a-zA-Z0-9_]*$/u);
    }
  }
  const catalog = Object.fromEntries(WECHAT_OPERATIONS.map(item => [item.id, item]));
  assert.match(catalog.share.check, /禁止分享发奖/u);
  assert.match(catalog.challenge.requires, /后台/u);
  assert.match(catalog.ranking.flow, /仅在开放数据域/u);
  assert.match(catalog.daily.requires, /服务端.*幂等/u);
  assert.match(catalog.subscribe.requires, /服务端.*幂等/u);
  assert.match(catalog.materials.check, /不自动发布/u);
});

test('能力只引用微信 SDK 顶级接口，好友数据在开放数据域获取', () => {
  const sdk = new URL('../../skills/app-release/assets/channel-sdks/', import.meta.url);
  const surface = JSON.parse(readFileSync(new URL('typescript/wechat/surface.json', sdk), 'utf8'));
  const included = new Set(surface.included.map(item => item.name));
  const source = readFileSync(new URL('typescript/wechat/platform.generated.ts', sdk), 'utf8');
  // 只收集平台类的方法实现，禁止把擂台或按钮对象的实例方法当成顶级接口。
  const platform = source.match(/export class WechatPlatformApi \{([\s\S]*?)^\}/mu)[1];
  const methods = new Set([...platform.matchAll(/^  (\w+)\(\.\.\.args:/gmu)].map(match => match[1]));
  const unity = readFileSync(new URL('unity/Generated/WechatMinigameSdk.g.cs', sdk), 'utf8');
  for (const { id, apis } of WECHAT_OPERATIONS) {
    if (['daily', 'materials'].includes(id)) assert.deepEqual(apis, []);
    else assert.ok(apis.length > 0, id);
    for (const api of apis) {
      assert.ok(included.has(api) && methods.has(api), api);
      // Unity 主域通过开放数据域传递绘制请求，不能直接读取好友列表。
      if (api === 'getFriendCloudStorage') assert.equal(id, 'ranking');
      else assert.ok(unity.includes('global::WeChatWASM.WX.' + api[0].toUpperCase() + api.slice(1) + '('), api);
    }
  }
  assert.deepEqual(WECHAT_OPERATIONS.find(item => item.id === 'challenge').apis, ['getRankManager']);
  assert.ok(WECHAT_OPERATIONS.find(item => item.id === 'ranking').apis.includes('getOpenDataContext'));
});

test('遍历全部勾选组合，只交接所选步骤，埋点去重和文案生成独立受控', () => {
  for (let mask = 0; mask < 2 ** operationIds.length; mask++) {
    const ids = operationIds.filter((_, index) => mask & (1 << index));
    const selected = Object.freeze([...ids].reverse());
    const plan = wechatOperationsPlan({ genre: 'puzzle', selected });
    const steps = WECHAT_OPERATIONS.filter(item => ids.includes(item.id));
    assert.deepEqual(plan.selected, ids);
    assert.deepEqual(plan.steps, steps);
    const expected = ids.includes('analytics') ? steps.flatMap(item => item.events) : [];
    assert.deepEqual(new Set(plan.events), new Set(expected));
    assert.equal(plan.events.length, new Set(expected).size);
    if (!ids.includes('materials')) {
      assert.deepEqual(plan.drafts, []);
      continue;
    }
    const copy = plan.drafts.join('\n');
    assert.match(copy, /公告草稿/u);
    assert.match(copy, /玩法攻略/u);
    for (const draft of plan.drafts) assert.match(draft, /【[^】]+】/u);
    for (const [id, title] of Object.entries({
      share: '分享文案', challenge: '擂台邀请', ranking: '好友榜攻略', favorite: '添加指引',
      club: '游戏圈话题', daily: '每日挑战公告', subscribe: '订阅说明',
    })) assert.equal(copy.includes(title), ids.includes(id), title);
  }
});

test('未知玩法、额外字段、缺失或重复选择和错误类型统一抛出工作流错误', () => {
  for (const genre of [null, undefined, 1, ['racing'], 'unknown', '__proto__', 'constructor']) {
    assert.throws(() => recommendWechatOperations(genre), WorkflowError);
    assert.throws(() => wechatOperationsPlan({ genre, selected: [] }), WorkflowError);
  }
  for (const input of [null, undefined, [], 'puzzle', { genre: 'puzzle', selected: [], steps: [] }]) {
    assert.throws(() => wechatOperationsPlan(input), WorkflowError);
  }
  for (const selected of [null, undefined, 'share', {}, [null], [1], [['share']], Array(1),
    ['share', 'share'], ['share', 'unknown'], ['__proto__'], [{ id: 'daily' }]]) {
    assert.throws(() => wechatOperationsPlan({ genre: 'puzzle', selected }), WorkflowError);
  }
});
