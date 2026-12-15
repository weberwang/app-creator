import { extname } from 'node:path';
import { WorkflowError } from './io.mjs';
import { readReferenced } from './stage5-review-records.mjs';

// 限制单项大小，为宿主的 Base64 编码和消息封装预留空间。
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

/** 扩展名与容器签名必须相符，实际解码交给宿主播放器，不允许清单指定 MIME 或远程地址。 */
function mediaType(path, bytes) {
  const extension = extname(path).toLowerCase();
  const header = bytes.subarray(0, 64).toString('latin1');
  if (extension === '.wav' && bytes.length >= 44 && header.startsWith('RIFF') && header.startsWith('WAVE', 8)) {
    return 'audio/wav';
  }
  if (extension === '.mp3' && bytes.length > 10 && (header.startsWith('ID3')
    || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2))) return 'audio/mpeg';
  if (extension === '.mp4' && bytes.length >= 16 && header.startsWith('ftyp', 4)
    && /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(header.slice(8, 12))) return 'video/mp4';
  if (extension === '.webm' && bytes.length >= 16 && bytes.readUInt32BE() === 0x1a45dfa3
    && header.includes('webm')) return 'video/webm';
  throw new WorkflowError('V2 音视频须为有效的 WAV、MP3、MP4 或 WebM 文件');
}

/** 送审、读取与提交均核验原始摘要，卡片只能按条目标识读取本轮绑定的文件。 */
export function readV4Media(repo, ref, read = readReferenced) {
  const { bytes, path } = read(repo, ref, 'V2 音视频预览（最大 8 MiB）', MAX_MEDIA_BYTES);
  return { bytes, mimeType: mediaType(path, bytes) };
}
