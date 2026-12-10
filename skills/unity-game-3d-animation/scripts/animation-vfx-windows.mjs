/** 从目标引擎读回的骨骼轨迹中计算可供动画师审阅的拖尾区间。 */
import { readFileSync } from 'node:fs';
import { isDirectEntry } from '../../app-skill-runtime/direct-entry.mjs';
import { parseFlags } from '../../app-domain-toolkit/scripts/verification/file-identities.mjs';
import { distance, requireNumber, requireText, requireVector } from './animation-readback.mjs';

/** 读取项目配置的正数阈值，并保留可直接解释的单位。 */
function positive(value, label) {
  requireNumber(value, label);
  if (value === 0) throw new Error(`${label} 必须大于零`);
  return value;
}

/** 读取候选 Clip 中同一个骨骼的完整时间序列。 */
function readJointSamples(samples, joint) {
  if (!Array.isArray(samples) || samples.length < 2) throw new Error('候选关节至少需要两个采样时刻');
  return samples.map((sample, index) => {
    const key = `candidate.samples[${index}]`;
    const time = requireNumber(sample?.time, `${key}.time`);
    if (!sample.joints || !Object.hasOwn(sample.joints, joint)) throw new Error(`${key} 缺少骨骼 ${joint}`);
    const position = requireVector(sample.joints[joint]?.position, 3, `${key}.${joint}.position`);
    return { time, position };
  });
}

/** 用相邻帧位移除以实际时间差，合并连续达阈值的区间。 */
export function suggestVfxWindows(input, options) {
  const joint = requireText(options.joint, 'joint');
  const minSpeed = positive(options.minSpeed, 'minSpeed');
  const minDuration = positive(options.minDuration, 'minDuration');
  const maxSampleGap = positive(options.maxSampleGap, 'maxSampleGap');
  const unit = requireText(input?.unit, 'unit');
  const space = requireText(input?.space, 'space');
  const source = requireText(input?.candidate?.source, 'candidate.source');
  const clip = requireText(input?.candidate?.clip, 'candidate.clip');
  const samples = readJointSamples(input.candidate.samples, joint);
  const coverage = { startSec: samples[0].time, endSec: samples.at(-1).time };
  const windows = [];
  let active;
  for (let index = 1; index < samples.length; index++) {
    const start = samples[index - 1];
    const end = samples[index];
    const elapsed = end.time - start.time;
    const timeError = Number.EPSILON * Math.max(1, end.time) * 4;
    if (elapsed <= 0 || elapsed - maxSampleGap > timeError) {
      throw new Error(`第 ${index} 段采样时间未递增或超过 maxSampleGap`);
    }
    const speed = distance(start.position, end.position) / elapsed;
    if (!Number.isFinite(speed)) throw new Error(`第 ${index} 段速度超出有限数值范围`);
    if (speed < minSpeed) {
      active = undefined;
      continue;
    }
    // 只保留实际覆盖的相邻快速段，不跨越慢速帧推测起止时间。
    if (!active) {
      active = { startSec: start.time, endSec: end.time, peakSpeed: speed };
      windows.push(active);
    } else {
      active.endSec = end.time;
      active.peakSpeed = Math.max(active.peakSpeed, speed);
    }
  }
  const suggestions = windows.flatMap(window => {
    const durationSec = window.endSec - window.startSec;
    if (minDuration - durationSec > Number.EPSILON * Math.max(1, window.endSec) * 4) return [];
    return [{ ...window, durationSec, touchesSampleStart: window.startSec === coverage.startSec,
      touchesSampleEnd: window.endSec === coverage.endSec }];
  });
  return { schemaVersion: 'animation-vfx-windows-v1', source, clip, joint, unit, space, coverage,
    minSpeed, minDuration, maxSampleGap, suggestions };
}

/** 读取相同的动画回读 JSON，便于直接用正式候选轨迹生成建议。 */
function main(tokens) {
  try {
    const flags = parseFlags(tokens, { single: ['samples', 'joint', 'min-speed', 'min-duration', 'max-sample-gap'] });
    if (!flags.samples) throw new Error('必须提供 --samples');
    const input = JSON.parse(readFileSync(flags.samples, 'utf8'));
    console.log(JSON.stringify(suggestVfxWindows(input, { joint: flags.joint, minSpeed: Number(flags['min-speed']),
      minDuration: Number(flags['min-duration']), maxSampleGap: Number(flags['max-sample-gap']) }), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ error: error.message }));
    process.exitCode = 1;
  }
}

if (isDirectEntry(import.meta.url)) main(process.argv.slice(2));
