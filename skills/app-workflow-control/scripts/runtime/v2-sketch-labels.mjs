/** 审阅按实际显示状态计数。共用一张草图仍需确认，多视图的同名状态只计一次。 */
export function needsSketchReview(plan) {
  if (!Array.isArray(plan?.sketches)) return false;
  const labels = new Set();
  for (const sketch of plan.sketches) {
    for (const row of [sketch, ...(Array.isArray(sketch?.variants) ? sketch.variants : [])]) {
      if (typeof row?.state === 'string' && row.state.trim()) labels.add(row.state.trim());
    }
  }
  return labels.size > 1;
}

/** 以说明和绘制位置识别同一个区域，重名但位置不同的区域各自审阅。 */
function markerKey(region) {
  return JSON.stringify([region.label.trim(), region.x, region.y, region.width, region.height]);
}

/** 跨状态重复区域共用编号与审阅入口，单独编号在每个状态内继续排列。 */
export function buildSketchLabels(sketches) {
  const candidates = new Map();
  for (const sketch of sketches) {
    const state = sketch.state.trim();
    const occurrences = new Map();
    for (const [index, region] of sketch.regions.entries()) {
      const geometry = markerKey(region);
      const occurrence = occurrences.get(geometry) ?? 0;
      occurrences.set(geometry, occurrence + 1);
      // 隐藏重合标记时仍占据原顺序，避免同位置的其他标记改变归组。
      if (region.showLabel === false) continue;
      const key = JSON.stringify([geometry, occurrence]);
      if (!candidates.has(key)) candidates.set(key, { label: region.label.trim(), states: new Set(), targets: [] });
      const candidate = candidates.get(key);
      candidate.states.add(state);
      candidate.targets.push({ sketchId: sketch.id, regionIndex: index });
    }
  }

  const ordered = [...candidates.values()];
  const shared = ordered.filter(({ states }) => states.size > 1);
  const stateNumbers = new Map();
  return [...shared, ...ordered.filter(({ states }) => states.size === 1)].map(({ label, states, targets }, index) => {
    const common = states.size > 1;
    const [state] = states;
    const number = common ? index + 1 : (stateNumbers.get(state) ?? shared.length) + 1;
    if (!common) stateNumbers.set(state, number);
    // 编号仅用于展示，保存操作绑定当前草图快照中的第一个区域位置。
    const [{ sketchId, regionIndex }] = targets;
    return { id: `sketch-label:${encodeURIComponent(sketchId)}:${regionIndex + 1}`, number, label, common,
      ...(common ? {} : { state }), targets };
  });
}
