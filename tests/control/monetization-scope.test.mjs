import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readMonetizationScope } from '../../skills/app-workflow-control/scripts/runtime/monetization-scope.mjs';

/** 独立写明产品表头和典型选择，避免沿用解析器常量掩盖模板偏差。 */
const scopeHeader = '| 版本与渠道 | 本版模式 | 免费或已购承诺 |\n| --- | --- | --- |';
const formatHeader = '| 版本与渠道 | 形式 | 处理状态 | 选择依据与不打断的任务 | 复核条件或对应模块 |\n| --- | --- | --- | --- | --- |';
const web = '| 首版 · Web | 广告 | 基础导出免费 |';
const rewarded = '| 首版 · Web | 激励视频 | 本版模拟 | 额外批处理可选，保留基础导出 | 导出模块 |';
const interstitial = '| 首版 · Web | 插页 | 暂缓 | 连续分享时不能打断 | 增设独立结束页时复核 |';
const banner = '| 首版 · Web | Banner 横幅 | 不适用 | 横幅遮挡保存按钮 | |';
/** 同一渠道可有多个机会，负责模块只在采用时必填。 */
const opportunityHeader = '| 版本与渠道 | 机会编号 | 用户场景 | 额外价值 | 形式 | 处理决定 | 负责模块 | 取舍依据 | 复核条件 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |';
const extra = '| 首版 · Web | extra | 已保存原图 | 增加一次批处理 | 激励视频 | 采用 | result | 不影响已有结果 | |';
const deferred = '| 首版 · Web | pause | 分享后 | 维持免费服务 | 插页 | 暂缓 | | 避免打断连续操作 | 新增独立分享完成页 |';
const unsuitable = '| 首版 · Web | basic | 首次保存 | | 内购 | 不适用 | | 基础结果已承诺免费 | |';

/** 构造实际送审章节，未选择广告时允许完全省略形式表。 */
function section(scope, ...formats) {
  return ['## 首版范围与产品决定', '', scopeHeader, scope, ...(formats.length ? ['', formatHeader, ...formats] : [])].join('\n');
}

/** 显式追加产品机会表，保留单独缺表或表头错误的测试入口。 */
function assessed(text, ...rows) {
  return [text, '', opportunityHeader, ...rows].join('\n');
}

/** 检查可供产品作者定位的问题，避免把解析异常当成预期拒绝。 */
function rejected(text, selectedId, message) {
  assert.throws(() => readMonetizationScope(text, selectedId), { name: 'WorkflowError', message });
}

test('实际产品模板可直接使用，停用形式不要求有投放点位', () => {
  const template = readFileSync(new URL('../../skills/app-domain-toolkit/references/monetization.md', import.meta.url), 'utf8');
  assert.match(template, /<a id="product-scope"><\/a>/u);
  const scope = readMonetizationScope(template, 'ads');
  const entry = scope.get('工具应用首版 · Web');
  assert.equal(entry.ads, true);
  assert.equal(entry.mode, 'ads');
  assert.ok(entry.promise);
  assert.deepEqual([...entry.formats], [['rewarded', 'simulated'], ['interstitial', 'inapplicable'], ['banner', 'deferred']]);
  assert.deepEqual([...entry.opportunities.values()].map(({ format, decision }) => [format, decision]),
    [['rewarded', 'adopted'], ['interstitial', 'not-applicable'], ['banner', 'deferred']]);
});

test('选择广告只列激励时一次指出两项遗漏，不同渠道单独计算', () => {
  rejected(section(web, rewarded), 'ads', /首版范围与产品决定.*首版 · Web.*缺少插页、Banner 横幅评估/u);
  rejected(section(web), 'ads', /首版 · Web.*激励视频、插页、Banner 横幅.*复核条件或对应模块/u);
  const two = [web, web.replace('Web', 'App')].join('\n');
  rejected(section(two, rewarded, interstitial.replace('Web', 'App')), 'ads',
    /首版 · Web.*缺少插页、Banner 横幅.*首版 · App.*缺少激励视频、Banner 横幅/u);
  rejected(section(web, rewarded.replace('Web', 'App')), 'ads', /首版 · App.*未列入范围表.*首版 · Web/u);
});

test('形式状态、依据、模块和恢复条件分别校验，不适用可省略复核条件', () => {
  const valid = assessed(section(web, rewarded, interstitial, banner), extra);
  assert.equal(readMonetizationScope(valid, 'ads').get('首版 · Web').formats.get('banner'), 'inapplicable');
  for (const [original, value, error] of [
    ['本版模拟', '待接入', /激励视频.*待接入.*本版模拟.*本版真实接入.*暂缓.*不适用/u],
    ['本版模拟', '', /激励视频.*状态.*空/u],
    ['激励视频', '', /形式「空」.*广告形式/u],
    ['额外批处理可选，保留基础导出', '', /激励视频.*空.*选择依据/u],
    ['导出模块', '待填写', /激励视频.*待填写.*对应模块/u],
    ['连续分享时不能打断', '-', /插页.*选择依据/u],
    ['增设独立结束页时复核', '', /插页.*空.*复核条件/u],
    ['增设独立结束页时复核', 'TBD', /插页.*TBD.*恢复条件/u],
    ['横幅遮挡保存按钮', '不适用', /横幅.*不适用.*原因/u],
  ]) rejected(valid.replace(original, value), 'ads', error);
  rejected(valid.replace('本版模拟', '本版真实接入').replace('导出模块', ''), 'ads', /激励视频.*对应模块/u);
});

test('标准形式别名不重复计数，新增形式保留原名并排除购买标识', () => {
  const native = '| 首版 · Web | 原生信息流 | 本版真实接入 | 浏览时展示，不干扰编辑 | 浏览模块 |';
  const valid = section(web, rewarded, interstitial.replace('插页', '插页广告'), banner.replace('Banner 横幅', '横幅'), native);
  const feed = extra.replace('extra', 'feed').replace('激励视频', '原生信息流');
  rejected(assessed(valid, extra), 'ads', /原生信息流.*缺少采用/u);
  const entry = readMonetizationScope(assessed(valid, extra, feed), 'ads').get('首版 · Web');
  assert.equal(entry.opportunities.get('feed').format, '原生信息流');
  assert.deepEqual([...entry.formats], [['rewarded', 'simulated'], ['interstitial', 'deferred'], ['banner', 'inapplicable'], ['原生信息流', 'live']]);
  for (const row of [rewarded, interstitial, banner.replace('Banner 横幅', 'Banner'), native]) {
    rejected(valid + '\n' + row, 'ads', /首版 · Web.*形式.*重复/u);
  }
  for (const reserved of ['purchase', 'paid-download', '内购', '付费下载']) {
    rejected(valid.replace('原生信息流', reserved), 'ads', /首版 · Web.*保留标识/u);
  }
});

test('无广告模式可明确无合适机会，只有暂无商业化可省略机会表，均禁止启用广告', () => {
  for (const [id, mode, promise] of [
    ['none', '本版暂无商业化', '练习和查询成绩免费'],
    ['iap', '内购', '基础功能免费，已购主题可恢复'],
    ['iap', '内购或订阅', '订阅期间可下载全文'],
    ['paid-download', '付费下载', '商店购买后可离线使用'],
    ['hybrid', '混合（不含广告）', '商店已购版含全部练习，订阅另提供一对一辅导'],
  ]) {
    const row = `| 首版 · Web | ${mode} | ${promise} |`;
    const text = section(row);
    if (id !== 'none') rejected(text, id, /首版 · Web.*缺少盈利机会评估.*机会编号.*复核条件/u);
    const assessment = mode === '付费下载' ? unsuitable.replace('内购', mode) : unsuitable;
    const entry = readMonetizationScope(id === 'none' ? text : assessed(text, assessment), id).get('首版 · Web');
    assert.equal(entry.ads, false);
    assert.equal(entry.formats.size, 0);
    assert.equal(entry.opportunities.size, id === 'none' ? 0 : 1);
    rejected(section(row, rewarded), id, /首版 · Web.*激励视频.*本版模拟.*不得启用/u);
    rejected(section(row, rewarded.replace('本版模拟', '本版真实接入')), id, /本版真实接入.*不得启用/u);
    rejected(section(row.replace(promise, '')), id, /首版 · Web.*空.*免费或已购承诺/u);
  }
});

test('混合按渠道决定是否含广告，未明确豁免时仍须逐项评估', () => {
  const mixed = web.replace('广告', '混合');
  const paid = '| 首版 · App | 混合（不含广告） | 基础功能含在下载价内，订阅含额外批处理 |';
  const both = [mixed, paid].join('\n');
  rejected(section(both), 'hybrid', /首版 · Web.*缺少激励视频、插页、Banner 横幅/u);
  const text = section(both, rewarded, interstitial, banner);
  rejected(assessed(text, extra), 'hybrid', /首版 · App.*缺少盈利机会评估/u);
  const purchase = extra.replace('Web', 'App').replace('激励视频', '内购');
  const scope = readMonetizationScope(assessed(text, extra, purchase), 'hybrid');
  assert.equal(scope.get('首版 · Web').ads, true);
  assert.equal(scope.get('首版 · App').ads, false);
  assert.equal(scope.get('首版 · App').mode, 'hybrid');
  assert.equal(scope.get('首版 · App').promise, '基础功能含在下载价内，订阅含额外批处理');
  assert.equal(scope.get('首版 · App').opportunities.get('extra').format, 'purchase');
  rejected(assessed(text, extra, extra.replace('Web', 'App')), 'hybrid', /首版 · App.*激励视频.*未在本渠道启用/u);
  rejected(section(both, rewarded.replace('Web', 'App')), 'hybrid', /首版 · App.*不得启用/u);
});

test('机会按渠道与编号记录三种决定，同一形式可评估多个场景', () => {
  const text = section(web, rewarded, interstitial, banner);
  const valid = assessed(text, extra, deferred, unsuitable.replace('内购', '横幅'));
  const { opportunities } = readMonetizationScope(valid, 'ads').get('首版 · Web');
  assert.deepEqual(opportunities.get('extra'), {
    id: 'extra', scenario: '已保存原图', value: '增加一次批处理', format: 'rewarded',
    decision: 'adopted', owner: 'result', reason: '不影响已有结果', reviewWhen: '',
  });
  assert.equal(opportunities.get('pause').decision, 'deferred');
  assert.equal(opportunities.get('pause').reviewWhen, '新增独立分享完成页');
  assert.equal(opportunities.get('basic').decision, 'not-applicable');
  assert.equal(opportunities.get('basic').format, 'banner');
  const another = extra.replace('extra', 'export').replace('result', '导出页');
  assert.equal(readMonetizationScope(assessed(valid, another), 'ads').get('首版 · Web').opportunities.get('export').owner, '导出页');
  rejected(assessed(valid, extra), 'ads', /首版 · Web.*extra.*重复/u);
  rejected(assessed(text, extra.replace('Web', 'App')), 'ads', /首版 · App.*未列入范围表/u);
  rejected(valid.replace('机会编号', '点位编号'), 'ads', /缺少盈利机会评估.*机会编号/u);
  rejected(assessed(text, deferred), 'ads', /激励视频.*缺少采用/u);
  const disabled = text.replace('本版模拟', '不适用');
  assert.doesNotThrow(() => readMonetizationScope(assessed(disabled, unsuitable.replace('内购', '激励视频')), 'ads'));
});

test('采用须有归属、场景、价值和依据，暂缓另需复核条件，不适用仍须说明原因', () => {
  const text = section(web, rewarded, interstitial, banner);
  for (const [original, value, error] of [
    ['extra', '', /机会编号/u], ['已保存原图', '待定', /extra.*用户场景/u],
    ['增加一次批处理', '-', /extra.*额外价值/u], ['不影响已有结果', '', /extra.*取舍依据/u],
    ['采用', '通过', /extra.*处理决定.*采用.*暂缓.*不适用/u],
    ['result', 'TODO', /extra.*负责模块.*objectId.*workItemId/u], ['激励视频', '', /extra.*形式/u],
    ['激励视频', '插页', /extra.*插页.*未在本渠道启用/u],
    ['激励视频', '横幅', /extra.*横幅.*未在本渠道启用/u],
    ['激励视频', '新广告', /extra.*新广告.*未在本渠道启用/u],
  ]) rejected(assessed(text, extra.replace(original, value)), 'ads', error);
  rejected(assessed(text, extra, deferred.replace('新增独立分享完成页', '')), 'ads', /pause.*复核条件/u);
  rejected(assessed(text, extra, unsuitable.replace('基础结果已承诺免费', '')), 'ads', /basic.*取舍依据/u);
  rejected(assessed(text, extra, unsuitable.replace('基础结果已承诺免费', '无合适机会')), 'ads', /basic.*取舍依据/u);
  rejected(assessed(text, extra, deferred.replace('插页', '未知广告')), 'ads', /pause.*未知广告.*原名/u);
});

test('购买与付费下载按签署模式采用，暂无商业化不得采用任何形式', () => {
  const adText = section(web, rewarded, interstitial, banner);
  const none = section(web.replace('广告', '本版暂无商业化'));
  for (const [mode, id, format] of [['内购', 'iap', 'purchase'], ['付费下载', 'paid-download', 'paid-download']]) {
    const row = extra.replace('激励视频', mode);
    const text = section(web.replace('广告', mode));
    assert.equal(readMonetizationScope(assessed(text, row), id).get('首版 · Web').opportunities.get('extra').format, format);
    rejected(assessed(text, row.replace(mode, mode === '内购' ? '付费下载' : '内购')), id, /extra.*本版模式.*冲突/u);
    rejected(assessed(adText, row), 'ads', /extra.*广告.*冲突/u);
    rejected(assessed(none, row), 'none', /extra.*暂无商业化.*不得采用/u);
  }
  rejected(assessed(none, extra), 'none', /extra.*暂无商业化.*不得采用/u);
});

test('未知或未选模式不推断广告，已签署时核对卡片、渠道唯一性和承诺', () => {
  for (const id of [undefined, null, '', 'unknown', '广告']) {
    assert.equal(readMonetizationScope(section(web, rewarded), id), undefined);
  }
  rejected(section(web), 'none', /首版 · Web.*广告.*本版暂无商业化/u);
  rejected(section(web.replace('广告', '混合（不含广告）')), 'ads', /混合（不含广告）.*已签署.*广告/u);
  rejected(section([web, web].join('\n')), 'ads', /首版 · Web.*重复/u);
  rejected(section(web.replace('首版 · Web', '')), 'ads', /空.*版本与渠道/u);
  for (const value of ['待定', '—', 'TODO', '**待补充**', '<填写内容>']) {
    rejected(section(web.replace('基础导出免费', value)), 'ads', /首版 · Web.*免费或已购承诺/u);
  }
});

test('围栏、引用、列表与无关表格不构成产品决定', () => {
  const valid = section(web, rewarded, interstitial, banner);
  const examples = [
    '~~~md\n' + valid + '\n~~~',
    valid.split('\n').map(line => '> ' + line).join('\n'),
    '- 示例\n\n' + valid.split('\n').map(line => '  ' + line).join('\n'),
    '| 版本与渠道 | 说明 |\n| --- | --- |\n| 首版 · Web | 评估完成 |',
  ].join('\n\n');
  rejected(examples, 'ads', /首版范围与产品决定.*版本与渠道.*本版模式.*免费或已购承诺/u);
  rejected(section(web, rewarded) + '\n\n' + examples, 'ads', /缺少插页、Banner 横幅/u);
});
