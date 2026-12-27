import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { requireText } from './validation.mjs';

/** 可从设计源独立取得的排版属性；长度统一为设计单位，基线从文字框顶向下量。 */
const STYLE = ['fontFamily', 'fontSize', 'fontWeight', 'color', 'align', 'lineHeight', 'letterSpacing',
  'baseline', 'stroke', 'shadow', 'maxLines'];

/** 颜色大小写不影响画笔结果，但不能放过透明度或描边颜色变化。 */
function sameStyle(key, a, b) {
  if (key === 'color') return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  if (key === 'stroke' || key === 'shadow') {
    return a && b && sameStyle('color', a.color, b.color)
      && Object.keys(a).every(k => k === 'color' || sameStyle(k, a[k], b[k]));
  }
  return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : isDeepStrictEqual(a, b);
}

/** 只锁定原图可确认的属性，候选字体的推断值不能写回原稿。 */
export function validateTextPlan(item, region) {
  const { text, id } = item;
  const { cases = [], fallbackFamilies = [], maxLines } = text;
  if (!Array.isArray(cases) || new Set(cases.map(row => row?.id)).size !== cases.length
      || !Array.isArray(fallbackFamilies) || new Set(fallbackFamilies).size !== fallbackFamilies.length
      || fallbackFamilies.some(name => typeof name !== 'string' || !name.trim() || !/^[\p{L}\p{N} ._-]{1,128}$/u.test(name))) {
    throw new WorkflowError(id + ' 文字用例或回退字族无效、重复');
  }
  for (const row of cases) {
    requireText(row?.id, id + ' 文字用例编号');
    requireText(row.value, id + ' 文字用例实际文案');
    if (row.value.length > 4096) throw new WorkflowError(id + ' 文字用例过长');
    if (row.language !== undefined) requireText(row.language, id + ' 文字用例语言');
    if (row.maxLines !== undefined && (!Number.isInteger(row.maxLines) || row.maxLines < 1)) {
      throw new WorkflowError(id + ' 用例最大行数无效');
    }
  }
  if ((maxLines !== undefined && (!Number.isInteger(maxLines) || maxLines < 1))
      || (text.baseline !== undefined && (!Number.isFinite(text.baseline) || text.baseline < 0 || text.baseline > item.bounds.height))) {
    throw new WorkflowError(id + ' 最大行数或首行基线无效');
  }
  const planned = { align: 'center', ...text };
  for (const [key, value] of Object.entries(region.typography ?? {})) {
    if (!STYLE.includes(key) || !sameStyle(key, value, planned[key])) {
      throw new WorkflowError(id + ' 与独立原稿文字样式不符 ' + key);
    }
  }
}

/** 实测文字资源须指向本次冻结文件。语言字图按用例另行绑定，不能复用代表态的错误图。 */
function checkFiles(text, actual, variant, reject) {
  for (const key of ['fontRef', 'atlasRef', 'descriptorRef', 'imageRef']) {
    const expected = key === 'imageRef' && variant ? variant.imageRef : text[key];
    if (expected && !isDeepStrictEqual(expected, actual?.[key])) reject(key, '没有使用对应的正式文字资源');
  }
}

/** 运行时核对每个声明用例。不同语言允许换行和字宽变化，但要验证实际内容、使用字体和容器边界。 */
export function runtimeTextChecks(text, sample, add, compareValue) {
  const planned = { align: 'center', ...text };
  const variants = new Map((text.variants ?? []).map(row => [row.caseId, row]));
  /** 失败项沿用偏差报告结构，只回传问题字段，不把用户输入全文放到卡片。 */
  function reject(metric, reason) {
    add({ metric, expected: null, actual: null, delta: null, status: 'block', reason });
  }
  /** 每个观察都独立核验，禁止以代表态的字体名称代替另一语言的实际回退。 */
  function observe(expected, actual, key) {
    const prefix = key ? '用例 ' + key + ' · ' : '';
    /** 将错误定位到具体语言或数值边界。 */
    const fail = (metric, reason) => reject(prefix + metric, reason);
    if (!actual) return fail('文字采样', '缺少运行文字用例');
    if (expected.value !== actual.value || (expected.language && expected.language !== actual.language)) {
      fail('文案', '实际文字或语言与目标不符');
    }
    checkFiles(text, actual, variants.get(key), fail);
    // 独立文字图没有运行字体实例，核对实际字图、文案和裁切即可，不能要求虚构字体采样。
    if (actual.clipped !== false) fail('裁切', '须实测文字未被意外裁切');
    if (text.renderMode === 'image') return;
    if (actual.missingGlyphs !== 0) fail('字形', '须实测缺字数为零');
    const max = expected.maxLines ?? text.maxLines;
    if (!Number.isInteger(actual.lineCount) || actual.lineCount < 1 || actual.lineCount > max) fail('行数', '缺少有效实测行数或超过上限');
    const family = actual.fontFamily;
    if (text.renderMode !== 'bitmap' && (!family || (family !== text.fontFamily && !text.fallbackFamilies?.includes(family)))) {
      fail('字体回退', '实际字体缺失或未在允许的回退字族中');
    }
    if (!Number.isFinite(actual.fontSize)) fail('字号', '缺少实际字号');
    else add(compareValue(prefix + '字号', text.fontSize, actual.fontSize, 0.5));
    for (const field of STYLE) {
      if (['fontFamily', 'fontSize', 'maxLines'].includes(field) || planned[field] === undefined) continue;
      if (text.renderMode === 'bitmap' && ['stroke', 'shadow', 'color', 'fontWeight'].includes(field)) continue;
      if (field === 'baseline' && Number.isFinite(actual.baseline)) {
        add(compareValue(prefix + '基线', planned.baseline, actual.baseline, 2));
      } else if (!sameStyle(field, planned[field], actual[field])) fail(field, '运行文字样式缺失或与冻结值不一致');
    }
  }
  observe(text, sample);
  const cases = text.cases ?? [], rows = sample?.cases ?? [];
  if (!Array.isArray(rows) || rows.length !== cases.length || new Set(rows.map(row => row?.id)).size !== rows.length) {
    reject('文字用例', '运行采样应逐一覆盖声明的文字用例，不能重复或漏报');
    return;
  }
  const byId = new Map(rows.map(row => [row?.id, row]));
  for (const expected of cases) observe(expected, byId.get(expected.id), expected.id);
}
