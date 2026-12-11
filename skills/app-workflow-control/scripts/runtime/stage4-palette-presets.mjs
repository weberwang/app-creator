import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { VERSION } from './constants.mjs';
import { WorkflowError } from './io.mjs';

const catalogFile = new URL('../../assets/stage4-palette-presets.json', import.meta.url);
const roles = ['background', 'surface', 'text', 'primary', 'onPrimary', 'accent'];
const hexColor = /^#[\da-f]{6}$/i;
const paletteId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const paletteGroups = new Set(['light', 'dark', 'vivid']);

/** 将 sRGB 转为线性亮度，供正文与按钮标签的对比度检查使用。 */
function luminance(color) {
  const channels = color.slice(1).match(/.{2}/g).map((byte) => {
    const channel = Number.parseInt(byte, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

/** 给出色值亮度比，使用同一规则校验本地预设与 AI 候选。 */
function contrast(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** 统一色值大小写及角色顺序，避免把同一套配色当成新候选。 */
function normalizePalette(value) {
  if (typeof value?.id !== 'string' || !paletteId.test(value.id) || value.id.length > 64
    || typeof value.label !== 'string' || !value.label.trim() || value.label.length > 40
    || typeof value.description !== 'string' || !value.description.trim() || value.description.length > 240
    || !value.colors || Object.keys(value.colors).length !== roles.length
    || roles.some((role) => typeof value.colors[role] !== 'string' || !hexColor.test(value.colors[role]))) {
    throw new WorkflowError('配色须有合法 ID、名称、适用说明和六个 #RRGGBB 色值');
  }
  const colors = Object.fromEntries(roles.map((role) => [role, value.colors[role].toUpperCase()]));
  const { text, background, surface, primary, onPrimary } = colors;
  if ([contrast(text, background), contrast(text, surface), contrast(onPrimary, primary)].some((ratio) => ratio < 4.5)) {
    throw new WorkflowError(`配色「${value.label}」须满足正文与页面底色、正文与卡片底色、按钮文字与主色的 4.5:1 对比度`);
  }
  return { id: value.id, label: value.label.trim(), description: value.description.trim(), colors };
}

/** 校验配色目录和生成配色，并绑定推荐方案实际采用的风格。 */
export function prepareStage4Palettes(kind, styles, proposal) {
  const bytes = readFileSync(catalogFile);
  const data = JSON.parse(bytes);
  if (data.schemaVersion !== VERSION || !Array.isArray(data[kind]) || !data[kind].length) {
    throw new WorkflowError('阶段 4 配色预设目录无效');
  }
  const presets = data[kind].map((entry) => {
    if (!paletteGroups.has(entry.groupId)) throw new WorkflowError('配色预设须绑定有效分组');
    return { ...normalizePalette(entry), groupId: entry.groupId, ...(entry.source && { source: entry.source }) };
  });
  const { recommendedPaletteId, paletteReason, generatedPalettes = [], previewChoice } = proposal;
  if (typeof paletteReason !== 'string' || !paletteReason.trim() || paletteReason.length > 4000) {
    throw new WorkflowError('须提供推荐配色的项目理由，最多 4000 字');
  }
  if (!Array.isArray(generatedPalettes)) throw new WorkflowError('AI 配色候选须为数组');
  const generated = generatedPalettes.map((entry) => {
    const palette = normalizePalette(entry);
    if (!palette.id.startsWith('ai-') || !styles.some(({ id }) => id === entry.styleId)
      || (entry.styleId === 'custom' && (typeof proposal.customDirection !== 'string' || !proposal.customDirection.trim()))) {
      throw new WorkflowError('AI 配色须使用 ai- 开头的 ID，并绑定有效风格；自定义方向须先写入方案');
    }
    return { ...palette, styleId: entry.styleId };
  });
  const palettes = [...presets, ...generated];
  // 游戏可直接推荐已生成的配色，且该配色须属于当前画面风格。
  const recommended = palettes.find(({ id }) => id === recommendedPaletteId);
  if (!recommended || (recommended.styleId && (kind !== 'game' || recommended.styleId !== proposal.recommendedId))) {
    throw new WorkflowError('推荐配色必须选自当前类型的预设或绑定当前游戏风格的生成配色');
  }
  const ids = new Set(palettes.map(({ id }) => id));
  const combinations = new Set(palettes.map(({ colors }) => Object.values(colors).join(',')));
  if (ids.size !== palettes.length || combinations.size !== palettes.length) throw new WorkflowError('配色 ID 或色值组合重复');
  if (previewChoice !== undefined && (!styles.some(({ id }) => id === previewChoice?.styleId)
    || !palettes.some(({ id, styleId }) => id === previewChoice?.paletteId && (!styleId || styleId === previewChoice?.styleId))
    || (previewChoice.styleId === 'custom' && !proposal.customDirection?.trim()))) {
    throw new WorkflowError('预览选项须绑定有效风格与其适用配色，自定义方向须先写入方案');
  }
  return { palettes, recommendedPaletteId, paletteReason, previewChoice, paletteCatalogSha256: createHash('sha256').update(bytes).digest('hex') };
}
