#!/usr/bin/env node
import { constants } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readGlb, writeGlb } from './glb.mjs';
import { simplify } from './simplify.mjs';

const help = `用法：meshoptimize <模型.glb> --keep 100%,50%,20% --out <输出目录>

每档按原模型的三角形总数计算目标。输入需为自包含的静态三角网格 GLB。
输出 <模型名>_LOD0.glb 等文件及 report.json。已有同名文件时退出。
`;

/** 读取保留比例，使用百分号避免把 1 误解成 100%。 */
function parseRatios(value) {
  return value.split(',').map((part) => {
    const token = part.trim();
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(token)) {
      throw new Error(`保留比例需要使用百分数，例如 50%。收到「${part}」。`);
    }
    const percent = Number(token.slice(0, -1));
    if (!(percent > 0 && percent <= 100)) {
      throw new Error('保留比例必须大于 0% 且小于或等于 100%。');
    }
    return percent;
  });
}

/** 同卷优先用硬链接一次发布完整文件；不支持硬链接的卷仍可独占复制。 */
async function publishFile(source, destination) {
  try {
    await link(source, destination);
  } catch (error) {
    if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'].includes(error.code)) throw error;
    await copyFile(source, destination, constants.COPYFILE_EXCL);
  }
}

/** 先生成整批文件，再独占写入目标名称。失败时只撤销本次成功创建的文件。 */
async function exportLevels(source, outputDir, percentages) {
  const buffer = await readFile(source);
  const asset = readGlb(buffer);
  const originalIndices = asset.primitives.map((primitive) => primitive.indices);
  const sourceTriangles = originalIndices.reduce((total, indices) => total + indices.length / 3, 0);
  const stem = basename(source, extname(source));
  const levels = [];

  await mkdir(outputDir, { recursive: true });
  const stage = await mkdtemp(join(outputDir, '.meshoptimize-'));
  const published = [];
  try {
    for (const [index, keepPercent] of percentages.entries()) {
      const targetTriangles = Math.max(1, Math.round(sourceTriangles * keepPercent / 100));
      // 按共享网格的几何数据计数，同一网格的多个场景实例共用同一份简化结果。
      const result = keepPercent === 100
        ? { indices: originalIndices, reason: 'original', actualTriangles: sourceTriangles }
        : simplify(asset.primitives, targetTriangles);
      const file = `${stem}_LOD${index}.glb`;
      const primitives = asset.primitives.map(({ meshIndex, primitiveIndex, material, indices }, i) => ({
        meshIndex, primitiveIndex, material,
        sourceTriangles: indices.length / 3,
        actualTriangles: result.indices[i].length / 3,
      }));
      await writeFile(join(stage, file), keepPercent === 100 ? buffer : writeGlb(asset, result.indices));
      levels.push({ file, keepPercent, targetTriangles, actualTriangles: result.actualTriangles, reason: result.reason, primitives });
    }

    const report = { source: basename(source), sourceTriangles, levels };
    await writeFile(join(stage, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    // 排他创建消除“先检查、后覆盖”的竞争窗口，模型全部就位后才发布报告。
    for (const file of [...levels.map((level) => level.file), 'report.json']) {
      const destination = join(outputDir, file);
      await publishFile(join(stage, file), destination);
      published.push(destination);
    }
  } catch (error) {
    await Promise.all(published.map((file) => unlink(file)));
    throw error;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }

  for (const level of levels) {
    console.log(`${level.file}  目标 ${level.targetTriangles} 面，实际 ${level.actualTriangles} 面（${level.reason}）`);
  }
  console.log(join(outputDir, 'report.json'));
}

/** 命令行入口只负责参数和退出码，几何与格式处理可独立调用。 */
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { keep: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log(help);
    return;
  }
  if (positionals.length !== 1 || !values.keep || !values.out) throw new Error(help);
  await exportLevels(resolve(positionals[0]), resolve(values.out), parseRatios(values.keep));
}

main().catch((error) => {
  console.error(`减面失败：${error.code === 'EEXIST' ? '输出文件已存在。' : ''}${error.message}`);
  process.exitCode = 1;
});
