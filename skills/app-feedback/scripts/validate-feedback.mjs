/** 校验调参预设，按需连同事件及时间轴检查。只读本地文件。 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const channels = ['hitStop', 'shake', 'scale', 'particles', 'audio', 'haptic'];
// 离线面板的可编辑范围，不用于限制项目已有的运行参数。
const ranges = {
  hitStopMs: [0, 500], shakePx: [0, 100], shakeHz: [0, 120], decayMs: [0, 3000],
  scale: [0.5, 2], particles: [0, 500], speed: [0, 2000], lifeMs: [0, 5000],
  volume: [0, 1], pitch: [0.25, 4], haptic: [0, 1], combo: [1, 5],
};

/** 拒绝缺字段和拼错的键，避免预设看似生效却被引擎忽略。 */
function fields(value, keys, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(path + ' 应为对象');
  for (const key of keys) if (!Object.hasOwn(value, key)) throw Error(path + ' 缺少 ' + key);
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw Error(path + ' 未知字段 ' + key);
}

/** 数字类型、边界和整数约束一并验证，拒绝字符串隐式转换。 */
function number(value, path, min = 0, max = Number.MAX_SAFE_INTEGER, integer = false) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw Error(path + ' 应为 ' + min + ' 至 ' + max + (integer ? ' 的整数' : ' 的数值'));
  }
}

/** 事件名和交接说明必须实际填写。 */
function label(value, path) {
  if (typeof value !== 'string' || !value.trim()) throw Error(path + ' 不能为空');
}

/** 检查单份工作台输出，或附带两份交接资料进行关联检查。 */
export function validateFeedback(profile, event, timeline) {
  fields(profile, ['name', 'event', 'level', 'params', 'enabled'], 'profile');
  label(profile.name, 'name');
  label(profile.event, 'event');
  if (profile.name.length > 80 || profile.event.length > 80) throw Error('name 与 event 最多 80 个字符');
  number(profile.level, 'level', 0, 5, true);
  fields(profile.params, [...Object.keys(ranges), 'easing'], 'params');
  fields(profile.enabled, channels, 'enabled');
  for (const [key, [min, max]] of Object.entries(ranges)) {
    number(profile.params[key], key, min, max, key === 'particles');
  }
  if (!['linear', 'easeOut', 'easeInOut'].includes(profile.params.easing)) throw Error('easing 无效');
  for (const key of channels) if (typeof profile.enabled[key] !== 'boolean') throw Error('enabled.' + key + ' 应为布尔值');
  if (event !== undefined || timeline !== undefined) validateHandoff(profile, event, timeline);
  return { ok: true, event: profile.event, handoff: event !== undefined };
}

/** 检查单事件的展示轨道。并发上限描述事件实例数，与并行通道数无关。 */
function validateHandoff(profile, event, timeline) {
  fields(event, ['event','owner','trigger','anchor','clock','overlap','maxConcurrent','cancelOn','fallback'], 'event');
  fields(timeline, ['event','endMs','tracks'], 'timeline');
  if (event.event !== profile.event || timeline.event !== profile.event) throw Error('事件标识不一致');
  for (const key of ['owner','trigger','anchor','fallback']) label(event[key], key);
  if (event.clock !== 'presentation') throw Error('时间轴仅支持表现时钟');
  if (!['merge','replace','ignore','parallel'].includes(event.overlap)) throw Error('overlap 无效');
  number(event.maxConcurrent, 'maxConcurrent', 1, Number.MAX_SAFE_INTEGER, true);
  if (!Array.isArray(event.cancelOn) || !event.cancelOn.length) throw Error('缺少 cancelOn');
  for (const reason of event.cancelOn) label(reason, 'cancelOn');
  number(timeline.endMs, 'endMs');
  if (!Array.isArray(timeline.tracks)) throw Error('tracks 应为数组');
  const seen = new Set();
  const lengths = { hitStop: 'hitStopMs', shake: 'decayMs', particles: 'lifeMs' };
  for (const track of timeline.tracks) {
    fields(track, ['channel','startMs','durationMs'], 'track');
    const { channel, startMs, durationMs } = track;
    if (!channels.includes(channel) || !profile.enabled[channel] || seen.has(channel)) throw Error('未启用、未知或重复的轨道 ' + channel);
    seen.add(channel);
    number(startMs, 'startMs');
    number(durationMs, 'durationMs');
    if (startMs + durationMs > timeline.endMs) throw Error(channel + ' 超出结束时间');
    if (lengths[channel] && durationMs !== profile.params[lengths[channel]]) throw Error(channel + ' 时长与预设不一致');
  }
  for (const key of channels) if (profile.enabled[key] && !seen.has(key)) throw Error('缺少轨道 ' + key);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const files = process.argv.slice(2);
    if (![1, 3].includes(files.length)) throw Error('用法：node validate-feedback.mjs profile.json [event.json timeline.json]');
    const data = files.map((file) => JSON.parse(readFileSync(file, 'utf8')));
    console.log(JSON.stringify(validateFeedback(...data)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
