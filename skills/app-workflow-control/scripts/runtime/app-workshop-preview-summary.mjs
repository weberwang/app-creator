/** 摘要只投影可供人工复核的字段，限制长文本和清单，避免把运行记录重新铺满预览。 */
const MAX_TEXT = 240;
const MAX_ITEMS = 6;

/** 对已登记的短文本做截断，界面按纯文本呈现。 */
function brief(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim().replace(/\s+/gu, ' ');
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT).trimEnd()}…` : text;
}

/** 从同类项目中挑选少量有名称的条目，保留提交时的顺序。 */
function labels(values, label) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map((value) => brief(label(value))).filter(Boolean))].slice(0, MAX_ITEMS);
}

/** 从模块方案显示目的和业务实体，避开实施命令与字段字典。 */
function moduleSummary(manifest) {
  const entities = manifest.dataLayer?.records;
  return {
    text: brief(manifest.purpose ?? manifest.summary ?? manifest.title),
    items: labels(entities, (entity) => entity?.name).map((name) => `数据实体 · ${name}`),
  };
}

/** 仅提取画布内的草图矩形，区域说明和审阅草稿留在独立送审卡。 */
function sketchPreview(sketch) {
  const title = brief(sketch?.name);
  const state = brief(sketch?.state);
  if ((!title && !state) || !Array.isArray(sketch?.regions)) return null;
  const regions = [];
  for (const region of sketch.regions.slice(0, 80)) {
    const { x, y, width, height, label } = region ?? {};
    if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0
      || width <= 0 || height <= 0 || x + width > 100 || y + height > 100) continue;
    regions.push({ label: brief(label), x, y, width, height });
  }
  if (!regions.length) return null;
  const { width, height } = sketch.viewport ?? {};
  const viewport = [width, height].every((size) => Number.isSafeInteger(size) && size >= 1 && size <= 8192)
    ? { width, height } : undefined;
  return { title: title || state, state, ...(viewport && { viewport }), regions };
}

/** 草图在总览中按实际区域绘制，缺少几何时仍可从状态名称辨认。 */
function designSummary(manifest) {
  const source = Array.isArray(manifest.sketches) ? manifest.sketches.slice(0, 20) : [];
  const sketches = source.map(sketchPreview).filter(Boolean);
  const shown = new Set(sketches.map(({ state }) => state));
  // 概览只列同一布局下的变化，完整差异和反馈由草图审阅卡承载。
  const differences = source.flatMap((sketch) => Array.isArray(sketch?.variants)
    ? sketch.variants.map((item) => [brief(item?.state), brief(item?.difference)].filter(Boolean).join(' · ')) : []);
  return {
    text: brief(manifest.designSummary ?? manifest.summary),
    items: [...labels(source, (sketch) => sketch?.state || sketch?.name).filter((name) => !shown.has(name)),
      ...labels(differences, (item) => item)],
    ...(sketches.length && { sketches }),
  };
}

/** 摘要只列拆解或布局的可读名称，完整坐标及变换仍由专用审阅卡处理。 */
function layoutSummary(manifest) {
  const elements = manifest.v3?.elements ?? manifest.elements;
  const nodes = manifest.v3?.nodes ?? manifest.layout?.nodes ?? manifest.nodes;
  const items = [...labels(elements, (element) => element?.title || element?.name),
    ...labels(nodes, (node) => node?.title || node?.name)];
  return { text: brief(manifest.summary), items };
}

/** 只翻译已明确登记的验收状态，未知状态不能推断成通过。 */
const checkStatuses = new Map([['PASS', '通过'], ['FAIL', '未通过'], ['PENDING', '待确认'], ['NOT_REQUIRED', '无需确认']]);

/** 资源摘要给出接入检查状态和数量，截图仍沿已登记引用读取。 */
function assetSummary(manifest) {
  const technical = checkStatuses.get(manifest.technicalStatus);
  const human = checkStatuses.get(manifest.humanStatus);
  const assets = Array.isArray(manifest.assets) ? manifest.assets : null;
  const models = labels(assets?.filter((asset) => asset?.assetType === 'model'), (asset) => asset.title || asset.assetId);
  const items = [
    ...(assets ? [`已登记 ${assets.length} 项素材`] : []),
    ...(technical ? [`技术检查 · ${technical}`] : []),
    ...(human ? [`人工审阅 · ${human}`] : []),
    ...models.map((model) => `模型 · ${model}`),
  ];
  return { text: brief(manifest.summary), items };
}

/** 从运行记录汇总实际证据或检查结果，完整日志与清单保留在原始记录。 */
function runtimeSummary(manifest) {
  const reported = Array.isArray(manifest.items) ? manifest.items : [];
  const passed = reported.filter((item) => item?.status === 'PASS').length;
  const failed = reported.filter((item) => item?.status === 'FAIL').length;
  const items = [
    ...(Array.isArray(manifest.evidence) ? [`已冻结 ${manifest.evidence.length} 项运行证据`] : []),
    ...(reported.length ? [`${reported.length} 项证据 · ${passed} 项通过 · ${failed} 项未通过`] : []),
  ];
  return { text: brief(manifest.summary), items };
}

/** 各阶段仅使用对应业务字段生成预览，空记录只保留文件路径。 */
const projectors = { V1: moduleSummary, V2: designSummary, V3: layoutSummary, V4: assetSummary, V5: runtimeSummary };

/** 投影一个经阶段读取校验的清单，避免暴露原始内容。 */
export function summarizeWorkshopManifest(visualStage, title, manifest) {
  const { text, items, sketches } = projectors[visualStage](manifest);
  if (!text && !items.length && !sketches?.length) return null;
  return { title, text, ...(items.length && { items: items.slice(0, MAX_ITEMS) }), ...(sketches && { sketches }) };
}
