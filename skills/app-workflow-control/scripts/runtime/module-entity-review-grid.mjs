/** 固定各列的显示宽度，确保等宽字体下所有实体具有一致的网格。 */
const COLUMNS = [
  { key: 'name', title: '属性名', width: 14 },
  { key: 'type', title: '类型', width: 10 },
  { key: 'meaning', title: '说明', width: 32 },
];
const GRAPHEMES = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const MARKS_ONLY = /^[\p{Mark}\u200c\u200d\ufe0e\ufe0f]+$/u;

/** 估算终端等宽字体中的字素宽度，将东亚宽字符和常见表情按两格计算。 */
function displayWidth(grapheme) {
  if (MARKS_ONLY.test(grapheme)) return 0;
  if (EMOJI.test(grapheme)) return 2;
  const point = grapheme.codePointAt(0);
  // 使用常见宽字符区间，兼顾中日韩文字、全角形式和扩展汉字。
  if (point >= 0x1100 && (
    point <= 0x115f || point === 0x2329 || point === 0x232a
    || (point >= 0x2e80 && point <= 0xa4cf && point !== 0x303f)
    || (point >= 0xac00 && point <= 0xd7a3)
    || (point >= 0xf900 && point <= 0xfaff)
    || (point >= 0xfe10 && point <= 0xfe19)
    || (point >= 0xfe30 && point <= 0xfe6f)
    || (point >= 0xff00 && point <= 0xff60)
    || (point >= 0xffe0 && point <= 0xffe6)
    || (point >= 0x20000 && point <= 0x3fffd)
  )) return 2;
  return 1;
}

/** 按字素边界折行，保留换行和组合字符，避免在表情序列中间截断。 */
function wrapCell(value, width) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n').replaceAll('\t', '    ');
  const lines = [];
  let line = '';
  let occupied = 0;
  for (const { segment } of GRAPHEMES.segment(text)) {
    if (segment === '\n') {
      lines.push(line + ' '.repeat(width - occupied));
      line = '';
      occupied = 0;
      continue;
    }
    const size = displayWidth(segment);
    if (occupied + size > width) {
      lines.push(line + ' '.repeat(width - occupied));
      line = '';
      occupied = 0;
    }
    line += segment;
    occupied += size;
  }
  lines.push(line + ' '.repeat(width - occupied));
  return lines;
}

/** 按固定列宽构造网格的顶部、中间或底部横线。 */
function border(left, intersection, right) {
  return left + COLUMNS.map(({ width }) => '─'.repeat(width + 2)).join(intersection) + right;
}

/** 将同一记录的折行对齐到三列并补齐较短单元格。 */
function renderRow(values) {
  const cells = COLUMNS.map(({ width }, index) => wrapCell(values[index], width));
  const height = Math.max(...cells.map((cell) => cell.length));
  return Array.from({ length: height }, (_, row) =>
    '│' + cells.map((cell, column) => ` ${cell[row] ?? ' '.repeat(COLUMNS[column].width)} `).join('│') + '│');
}

/** 将数据实体的属性列表转为固定宽度、带完整边框的纯文本表格。 */
export function formatEntityGrid(entity) {
  const fields = Array.isArray(entity?.fields) ? entity.fields : [];
  const lines = [border('┌', '┬', '┐'), ...renderRow(COLUMNS.map(({ title }) => title)), border('├', '┼', '┤')];
  const rows = fields.length ? fields : [{ name: '无属性', type: '', meaning: '' }];
  rows.forEach((field, index) => {
    if (index) lines.push(border('├', '┼', '┤'));
    lines.push(...renderRow([field?.name ?? field?.id ?? '', field?.type ?? '', field?.meaning ?? '']));
  });
  lines.push(border('└', '┴', '┘'));
  return lines.join('\n');
}
