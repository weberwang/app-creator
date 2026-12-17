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

/** 构造实际送审章节，未选择广告时允许完全省略形式表。 */
function section(scope, ...formats) {
  return ['## 首版范围与产品决定', '', scopeHeader, scope, ...(formats.length ? ['', formatHeader, ...formats] : [])].join('\n');
}

/** 检查可供产品作者定位的问题，避免把解析异常当成预期拒绝。 */
function rejected(text, selectedId, message) {
  assert.throws(() => readMonetizationScope(text, selectedId), { name: 'WorkflowError', message });
}

test('实际产品模板可直接使用，停用形式不要求有投放点位', () => {
  const template = readFileSync(new URL('../../skills/app-domain-toolkit/references/monetization.md', import.meta.url), 'utf8');
  assert.match(template, /<a id="product-scope"><\/a>/u);
  const scope = readMonetizationScope(template, 'ads');
  assert.deepEqual(scope, new Map([['工具应用首版 · Web', {
    ads: true,
    formats: new Map([['rewarded', 'simulated'], ['interstitial', 'inapplicable'], ['banner', 'deferred']]),
  }]]));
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
  const valid = section(web, rewarded, interstitial, banner);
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
  const entry = readMonetizationScope(valid, 'ads').get('首版 · Web');
  assert.deepEqual([...entry.formats], [['rewarded', 'simulated'], ['interstitial', 'deferred'], ['banner', 'inapplicable'], ['原生信息流', 'live']]);
  for (const row of [rewarded, interstitial, banner.replace('Banner 横幅', 'Banner'), native]) {
    rejected(valid + '\n' + row, 'ads', /首版 · Web.*形式.*重复/u);
  }
  for (const reserved of ['purchase', 'paid-download']) {
    rejected(valid.replace('原生信息流', reserved), 'ads', /首版 · Web.*保留标识/u);
  }
});

test('无广告模式只要求实际承诺，仍禁止启用广告', () => {
  for (const [id, mode, promise] of [
    ['none', '本版暂无商业化', '练习和查询成绩免费'],
    ['iap', '内购', '基础功能免费，已购主题可恢复'],
    ['iap', '内购或订阅', '订阅期间可下载全文'],
    ['paid-download', '付费下载', '商店购买后可离线使用'],
    ['hybrid', '混合（不含广告）', '商店已购版含全部练习，订阅另提供一对一辅导'],
  ]) {
    const row = `| 首版 · Web | ${mode} | ${promise} |`;
    assert.deepEqual(readMonetizationScope(section(row), id).get('首版 · Web'), { ads: false, formats: new Map() });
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
  const scope = readMonetizationScope(section(both, rewarded, interstitial, banner), 'hybrid');
  assert.equal(scope.get('首版 · Web').ads, true);
  assert.equal(scope.get('首版 · App').ads, false);
  rejected(section(both, rewarded.replace('Web', 'App')), 'hybrid', /首版 · App.*不得启用/u);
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
