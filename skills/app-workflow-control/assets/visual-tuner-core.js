/** 预览和保存共用纯 RGBA 运算，不依赖浏览器、文件系统或图像编码器。 */
(() => {
  'use strict';

  /** 各参数的中文名称、最小值、最大值和初始值。 */
  const fields = {
    hue: ['色相', -180, 180, 0],
    saturation: ['饱和度', -100, 100, 0],
    brightness: ['明度', -100, 100, 0],
    contrast: ['对比度', -100, 100, 0],
    temperature: ['冷暖', -100, 100, 0],
    highlights: ['高光', -100, 100, 0],
    shadows: ['阴影', -100, 100, 0],
    sharpness: ['锐化', 0, 100, 0],
    softness: ['柔化', 0, 100, 0],
    glow: ['轻微泛光', 0, 100, 0],
    grain: ['颗粒', 0, 100, 0],
    intensity: ['整体强度', 0, 100, 100],
    outline: ['描边宽度', 0, 24, 0],
  };
  const defaults = { outlineColor: '#ffffff' };
  for (const [key, field] of Object.entries(fields)) defaults[key] = field[3];
  const maxBytes = 128 * 1024;

  /** 限定为协议中的字段，拒绝夹带不可回放的操作或额外数据。 */
  function checkKeys(value, allowed, partial = false) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || (!partial && Object.keys(value).length !== allowed.length)
      || Object.keys(value).some(key => !allowed.includes(key))) {
      throw new Error('精调参数字段不完整或含未知字段。');
    }
  }

  /** 禁止越界数值和浮点坐标，确保落盘与重放使用同一组参数。 */
  function integer(value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) throw new Error('精调参数超出范围。');
  }

  /** 颜色只接受可直接转换为三个字节的 RGB 形式。 */
  function checkColor(value) {
    if (typeof value !== 'string' || !/^#[a-f\d]{6}$/i.test(value)) throw new Error('精调颜色应为六位十六进制色值。');
  }

  /** 选点和蒙版笔划采用相同的归一化坐标。 */
  function checkPoint(point) {
    if (!Array.isArray(point) || point.length !== 2) throw new Error('选区坐标格式有误。');
    integer(point[0], 0, 10000);
    integer(point[1], 0, 10000);
  }

  /** AI 建议允许只指定部分参数，完整调整稿需要提供全部字段。 */
  function validateParams(params, partial = true) {
    checkKeys(params, Object.keys(defaults), partial);
    for (const [key, value] of Object.entries(params)) {
      if (key === 'outlineColor') checkColor(value);
      else integer(value, fields[key][1], fields[key][2]);
    }
    return params;
  }

  /** 在分配像素内存之前验证完整配方，限制手绘数据和最坏情况下的扫描行数。 */
  function validate(recipe) {
    checkKeys(recipe, ['version', 'params', 'selection']);
    if (recipe.version !== 1) throw new Error('无法识别精调参数版本。');
    validateParams(recipe.params, false);
    const s = recipe.selection;
    const keys = ['mode', 'color', 'tolerance', 'strokes'];
    if (s?.mode === 'connected') keys.push('seed');
    if (s?.mode === 'color' && Object.hasOwn(s, 'replacement')) {
      keys.push('replacement');
      checkColor(s.replacement);
    }
    checkKeys(s, keys);
    if (!['all', 'color', 'brush', 'connected', 'subject', 'background'].includes(s.mode) || !Array.isArray(s.strokes)) {
      throw new Error('无法识别精调选区。');
    }
    if (s.mode === 'connected') checkPoint(s.seed);
    checkColor(s.color);
    integer(s.tolerance, 0, 100);
    let count = 0;
    let travel = 0;
    for (const stroke of s.strokes) {
      checkKeys(stroke, ['size', 'erase', 'points']);
      integer(stroke.size, 1, 100);
      if (typeof stroke.erase !== 'boolean' || !Array.isArray(stroke.points) || !stroke.points.length) {
        throw new Error('蒙版笔划格式有误。');
      }
      count += stroke.points.length;
      if (count > 6000) throw new Error('蒙版超过 6000 个点，请简化笔划。');
      let last;
      for (const point of stroke.points) {
        checkPoint(point);
        if (last) travel += Math.max(Math.abs(point[0] - last[0]), Math.abs(point[1] - last[1]));
        last = point;
      }
    }
    // 验证通过的字符串只含 ASCII，序列化后的长度就是 UTF-8 字节数。
    if (travel > 256 * 10000 || JSON.stringify(recipe).length > maxBytes) throw new Error('蒙版过于复杂，请简化笔划。');
    return recipe;
  }

  /** 仅补齐缺省值，不静默截断导入的参数。 */
  function normalize(recipe = {}) {
    checkKeys(recipe, ['version', 'params', 'selection'], true);
    return validate({
      version: 1, ...recipe,
      params: { ...defaults, ...recipe.params },
      selection: { mode: 'all', color: '#4186f5', tolerance: 20, strokes: [], ...recipe.selection },
    });
  }

  /** 修改意见中列出实际生效的参数，文字本身不承担回放职责。 */
  function describe({ params, selection }) {
    const changes = [];
    if (selection.replacement) changes.push('替换为 ' + selection.replacement);
    for (const [key, [label]] of Object.entries(fields)) {
      const value = params[key];
      if (!value || key === 'intensity') continue;
      if (key === 'outline') changes.push('描边 ' + value + ' px ' + params.outlineColor);
      else changes.push(label + (value > 0 ? ' +' : ' ') + value + (key === 'hue' ? '°' : ''));
    }
    if (!changes.length || !params.intensity) return '保留原图效果';
    let scope = {
      all: '整图', brush: '手绘蒙版', connected: '连通选区', color: '选色 ' + selection.color,
      subject: '主体', background: '背景',
    }[selection.mode];
    if (!['all', 'brush'].includes(selection.mode)) scope += ' · 容差 ' + selection.tolerance;
    if (selection.mode !== 'all' && selection.strokes.length) scope += ' · 手绘 ' + selection.strokes.length + ' 笔';
    return scope + ' · 强度 ' + params.intensity + '% · ' + changes.join('、');
  }

  /** 约束单边和总像素，以限制高分辨率导出时所需的临时内存。 */
  function validateSize(width, height) {
    if (![width, height].every(v => Number.isInteger(v) && v > 0 && v <= 16384) || width * height > 16777216) {
      throw new Error('精调支持单边不超过 16384 px、总像素不超过 16777216 的图片。');
    }
  }

  /** 按 RGB 顺序解析已经校验过的颜色。 */
  function rgb(color) {
    const value = parseInt(color.slice(1), 16);
    return [value >> 16, (value >> 8) & 255, value & 255];
  }

  /** 按扫描行填充线段和两端的圆帽，长斜线无需遍历整张外接矩形。 */
  function paint(mask, w, h, { size, erase, points }) {
    const radius = Math.max(.75, Math.min(w, h) * size / 2000);
    const value = erase ? 0 : 255;
    let x0, y0;
    for (const [u, v] of points) {
      const x1 = u * (w - 1) / 10000;
      const y1 = v * (h - 1) / 10000;
      x0 ??= x1;
      y0 ??= y1;
      const dx = x1 - x0, dy = y1 - y0, length = Math.hypot(dx, dy);
      const top = Math.max(0, Math.ceil(Math.min(y0, y1) - radius));
      const bottom = Math.min(h - 1, Math.floor(Math.max(y0, y1) + radius));
      for (let y = top; y <= bottom; y++) {
        let left = Infinity, right = -Infinity;
        const a = radius ** 2 - (y - y0) ** 2;
        const b = radius ** 2 - (y - y1) ** 2;
        if (a >= 0) {
          left = x0 - Math.sqrt(a);
          right = x0 + Math.sqrt(a);
        }
        if (b >= 0) {
          left = Math.min(left, x1 - Math.sqrt(b));
          right = Math.max(right, x1 + Math.sqrt(b));
        }
        // 圆帽之间的两条公切线决定斜向笔划在本行的边界。
        if (dy) {
          for (let side = -1; side <= 1; side += 2) {
            const t = (y - y0 - side * radius * dx / length) / dy;
            if (t < 0 || t > 1) continue;
            const x = x0 + t * dx - side * radius * dy / length;
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
        }
        if (left <= right) mask.fill(value, y * w + Math.max(0, Math.ceil(left)), y * w + Math.min(w, Math.floor(right) + 1));
      }
      x0 = x1;
      y0 = y1;
    }
  }

  /** 边界颜色一致且内部存在差异才提供快捷选区，避免误把复杂场景当成纯底图。 */
  function backgroundKind(source, w, h) {
    const transparent = source[3] <= 12;
    if ((!transparent && source[3] < 243) || w < 3 || h < 3) return '';
    let distinct = false;
    for (let i = 0; i < w * h; i++) {
      const k = i * 4;
      const border = i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1;
      if (!border && distinct) continue;
      const similar = transparent ? source[k + 3] <= 12
        : source[k + 3] >= 243 && Math.abs(source[k] - source[0]) <= 12
          && Math.abs(source[k + 1] - source[1]) <= 12 && Math.abs(source[k + 2] - source[2]) <= 12;
      if (border && !similar) return '';
      if (!similar) distinct = true;
    }
    return distinct ? (transparent ? 'transparent' : 'solid') : '';
  }

  /** 点击坐标取最近的原图像素，边缘坐标不超出画布。 */
  function seedIndex([x, y], w, h) {
    return Math.round(y * (h - 1) / 10000) * w + Math.round(x * (w - 1) / 10000);
  }

  /** 四邻域泛洪区分同色但不相连的区域，透明像素忽略不可见的 RGB。 */
  function connectedMask(source, w, h, selection, mask) {
    const automatic = selection.mode !== 'connected';
    if (automatic && !backgroundKind(source, w, h)) throw new Error('图片边缘不统一，请改用点选或手绘。');
    const seed = automatic ? 0 : seedIndex(selection.seed, w, h);
    const offset = seed * 4, alpha = source[offset + 3];
    const threshold = Math.max(automatic ? 12 : 0, selection.tolerance * 2.55);
    const queue = new Int32Array(w * h);
    let head = 0, tail = 0;

    /** 入队时立即标记，每个像素最多入队一次，避免递归耗尽调用栈。 */
    function visit(pixel) {
      if (mask[pixel]) return;
      const k = pixel * 4;
      if (Math.abs(source[k + 3] - alpha) > threshold) return;
      if (alpha > 12 && (Math.abs(source[k] - source[offset]) > threshold
        || Math.abs(source[k + 1] - source[offset + 1]) > threshold
        || Math.abs(source[k + 2] - source[offset + 2]) > threshold)) return;
      mask[pixel] = 255;
      queue[tail++] = pixel;
    }

    visit(seed);
    while (head < tail) {
      const i = queue[head++];
      if (i % w) visit(i - 1);
      if (i % w < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < mask.length - w) visit(i + w);
    }
    if (selection.mode === 'subject') {
      for (let i = 0; i < mask.length; i++) mask[i] = 255 - mask[i];
    }
  }

  /** 始终从原像素选色，容差边缘平滑衰减。整图模式无需分配蒙版。 */
  function selectionMask(source, w, h, selection) {
    if (selection.mode === 'all') return null;
    const mask = new Uint8ClampedArray(w * h);
    if (selection.mode === 'color') {
      const [r, g, b] = rgb(selection.color);
      const radius = selection.tolerance * 2.55 * Math.sqrt(3);
      for (let i = 0; i < mask.length; i++) {
        const offset = i * 4;
        if (!source[offset + 3]) continue;
        const distance = Math.sqrt((source[offset] - r) ** 2 + (source[offset + 1] - g) ** 2 + (source[offset + 2] - b) ** 2);
        mask[i] = radius ? 255 * (1 - distance / radius) * 3 : distance === 0 ? 255 : 0;
      }
    } else if (selection.mode !== 'brush') connectedMask(source, w, h, selection, mask);
    for (const stroke of selection.strokes) paint(mask, w, h, stroke);
    return mask;
  }

  /** 滑动最大值队列做两遍膨胀，复杂度与描边宽度无关。 */
  function dilate(input, output, lines, length, step, radius) {
    const queue = new Int32Array(length);
    for (let line = 0; line < lines; line++) {
      const start = step === 1 ? line * length : line;
      let head = 0, tail = 0, end = 0;
      for (let pos = 0; pos < length; pos++) {
        while (end < length && end <= pos + radius) {
          const value = input[start + end * step];
          while (tail > head && input[start + queue[tail - 1] * step] <= value) tail--;
          queue[tail++] = end++;
        }
        if (queue[head] < pos - radius) head++;
        output[start + pos * step] = input[start + queue[head] * step];
      }
    }
  }

  /** 仅在原图透明余量内增加描边，不扩大图集单格，也不覆盖选区内原有前景。 */
  function outline(source, output, w, h, mask, { params, selection }, scale) {
    const radius = Math.max(1, Math.round(params.outline * scale));
    const alpha = new Uint8ClampedArray(w * h);
    const temp = new Uint8ClampedArray(alpha.length);
    const color = rgb(params.outlineColor);
    // 点选透明背景时限制描边落点，点选前景时沿选中的前景边缘向外扩张。
    const outside = (selection.mode === 'background' && source[3] <= 12)
      || (selection.mode === 'connected' && source[seedIndex(selection.seed, w, h) * 4 + 3] <= 12);
    for (let i = 0; i < alpha.length; i++) alpha[i] = source[i * 4 + 3] * (mask && !outside ? mask[i] / 255 : 1);
    dilate(alpha, temp, h, w, 1, radius);
    dilate(temp, alpha, w, h, w, radius);
    for (let i = 0; i < alpha.length; i++) {
      const offset = i * 4, original = source[offset + 3];
      const add = (alpha[i] - original) * params.intensity / 100 * (outside ? mask[i] / 255 : 1);
      if (add <= 0) continue;
      for (let c = 0; c < 3; c++) output[offset + c] = (output[offset + c] * original + color[c] * add) / (original + add);
      output[offset + 3] = original + add;
    }
  }

  /** 增减一行预乘透明度的颜色和，防止透明像素内的残留 RGB 渗入边缘。 */
  function accumulate(source, columns, row, sign) {
    let offset = row * columns.length;
    for (let x = 0; x < columns.length; x += 4, offset += 4) {
      const alpha = sign * source[offset + 3];
      columns[x] += alpha * source[offset];
      columns[x + 1] += alpha * source[offset + 1];
      columns[x + 2] += alpha * source[offset + 2];
      columns[x + 3] += alpha;
    }
  }

  /** 柔化、锐化与泛光采用独立取样半径。逐行滑动窗口仅需额外一行内存。 */
  function detail(source, output, w, h, params, scale, glow = false) {
    const radius = Math.max(1, Math.round((glow ? 9 : 1 + params.softness * .06) * scale));
    const factor = (params.softness - 1.5 * params.sharpness) / 100;
    const columns = new Float64Array(w * 4);
    for (let y = 0; y < Math.min(radius, h); y++) accumulate(source, columns, y, 1);
    for (let y = 0; y < h; y++) {
      if (y > radius) accumulate(source, columns, y - radius - 1, -1);
      if (y + radius < h) accumulate(source, columns, y + radius, 1);
      let r = 0, g = 0, b = 0, a = 0;
      for (let x = -radius; x < w; x++) {
        const add = (x + radius) * 4, remove = (x - radius - 1) * 4;
        if (add < columns.length) {
          r += columns[add];
          g += columns[add + 1];
          b += columns[add + 2];
          a += columns[add + 3];
        }
        if (remove >= 0) {
          r -= columns[remove];
          g -= columns[remove + 1];
          b -= columns[remove + 2];
          a -= columns[remove + 3];
        }
        if (x < 0 || !a) continue;
        const i = (y * w + x) * 4;
        if (!source[i + 3]) continue;
        if (glow) {
          // 邻域亮度按平方加权，以滤色方式轻提亮部周边，透明轮廓不扩张。
          const light = ((.299 * r + .587 * g + .114 * b) / (a * 255)) ** 2 * params.glow * .0035;
          for (let c = 0; c < 3; c++) output[i + c] += (255 - output[i + c]) * light;
          continue;
        }
        output[i] += factor * (r / a - source[i]);
        output[i + 1] += factor * (g / a - source[i + 1]);
        output[i + 2] += factor * (b / a - source[i + 2]);
      }
    }
  }

  /** 粒度只依赖像素序号，重新预览和服务端回放不会闪烁或随时间漂移。 */
  function grainAt(index) {
    let n = Math.imul(index + 1, 0x9e3779b1);
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    return ((n ^ (n >>> 16)) >>> 0) / 0x100000000 - .5;
  }

  /** 只读原图，按强度和选区混合调整结果。scale 仅用于缩略预览的像素半径。 */
  function render(source, w, h, recipe, scale = 1) {
    validateSize(w, h);
    validate(recipe);
    if (!ArrayBuffer.isView(source) || source.BYTES_PER_ELEMENT !== 1 || source.length !== w * h * 4
      || !(scale > 0 && scale <= 1)) throw new Error('精调需要有效的 RGBA 像素和预览比例。');
    const output = new Uint8ClampedArray(source);
    const p = recipe.params;
    if (!p.intensity) return output;
    const mask = selectionMask(source, w, h, recipe.selection);
    if (p.softness || p.sharpness) detail(source, output, w, h, p, scale);
    if (p.glow) detail(source, output, w, h, p, scale, true);
    // 以取样色与目标色的差值平移通道，保留容差范围内相邻颜色的明暗变化。
    const { color, replacement } = recipe.selection;
    const from = rgb(color);
    const shift = replacement ? rgb(replacement).map((value, c) => value - from[c]) : [0, 0, 0];
    const angle = p.hue * Math.PI / 180, saturation = 1 + p.saturation / 100;
    const cos = Math.cos(angle) * saturation, sin = Math.sin(angle) * saturation;
    const contrast = 1 + p.contrast / 100, warmth = p.temperature * .64;
    for (let i = 0; i < source.length; i += 4) {
      if (!source[i + 3]) continue;
      const strength = p.intensity / 100 * (mask ? mask[i / 4] / 255 : 1);
      const r = output[i] + shift[0], g = output[i + 1] + shift[1], b = output[i + 2] + shift[2];
      const y = .299 * r + .587 * g + .114 * b;
      // 保持亮度轴不变，只旋转色度分量，灰阶不会因转动色相而染色。
      const cr = (r - y) / 1.402, cb = (b - y) / 1.772;
      const dr = 1.402 * (cos * cr - sin * cb), db = 1.772 * (sin * cr + cos * cb);
      const noise = p.grain ? grainAt(i / 4) * p.grain * .5 : 0;
      const tone = (y - 127.5) * contrast + 127.5 + p.brightness * 1.27 + noise
        + p.shadows * (1 - y / 255) ** 2 + p.highlights * (y / 255) ** 2;
      output[i] = source[i] + strength * (tone + dr * contrast + warmth - source[i]);
      output[i + 1] = source[i + 1] + strength * (tone - (.299 * dr + .114 * db) / .587 * contrast - source[i + 1]);
      output[i + 2] = source[i + 2] + strength * (tone + db * contrast - warmth - source[i + 2]);
    }
    if (p.outline) outline(source, output, w, h, mask, recipe, scale);
    return output;
  }

  globalThis.WorkshopVisualTunerCore = {
    fields, maxBytes, validate, validateSize, validateParams, normalize, describe, render, selectionMask, backgroundKind, seedIndex,
  };
})();
