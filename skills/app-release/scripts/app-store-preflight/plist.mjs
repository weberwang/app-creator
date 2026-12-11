/** 解析 XML 和二进制属性列表，供本地配置检查读取。 */
const MAX_BYTES = 500_000;

/** 将 XML 标准转义转换为文本，拒绝自定义实体。 */
function decodeXml(value) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return value.replace(/&([^;]+);/gu, (_, name) => {
    if (Object.hasOwn(entities, name)) return entities[name];
    if (/^#(?:\d+|x[\da-f]+)$/iu.test(name)) {
      const number = name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      if (number >= 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff)) return String.fromCodePoint(number);
    }
    throw new Error('属性列表包含不支持的 XML 实体');
  });
}

/** 将 XML 字典和数组还原为普通值，不解析外部实体。 */
function parseXml(buffer) {
  let xml;
  if (buffer[0] === 0xff && buffer[1] === 0xfe) xml = buffer.subarray(2).toString('utf16le');
  else if (buffer[0] === 0xfe && buffer[1] === 0xff) xml = new TextDecoder('utf-16be').decode(buffer.subarray(2));
  else xml = buffer.toString('utf8').replace(/^\ufeff/u, '');
  // 文件通常带 Apple 标准外部 DTD，忽略声明且不读取任何外部资源。
  if (/<!ENTITY\b|<!DOCTYPE[^>]*\[/iu.test(xml)) throw new Error('属性列表包含不支持的实体声明');
  xml = xml.replace(/<\?[^]*?\?>|<!--[^]*?-->|<!DOCTYPE[^>]*>/giu, '');
  const tokens = xml.match(/<!\[CDATA\[[^]*?\]\]>|<[^>]*>|[^<]+/gu) ?? [];
  let index = 0;
  /** 跳过元素之间的空白，保留字符串中的空白。 */
  function skipSpace() {
    while (index < tokens.length && /^\s*$/u.test(tokens[index])) index += 1;
  }
  /** 消费指定闭合标签，确保字典内容没有被截断。 */
  function close(name) {
    skipSpace();
    if (tokens[index++] !== `</${name}>`) throw new Error('属性列表 XML 标签不匹配');
  }
  /** 按标签递归解析一个值。 */
  function value(depth = 0) {
    if (depth > 128) throw new Error('属性列表嵌套过深');
    skipSpace();
    const opening = tokens[index++];
    const match = opening?.match(/^<(dict|array|string|key|integer|real|date|data|true|false)\s*(\/?)>$/u);
    if (!match) throw new Error('属性列表包含无效元素');
    const [, type, empty] = match;
    if (type === 'true' || type === 'false') {
      if (!empty) close(type);
      return type === 'true';
    }
    if (empty) {
      if (type === 'dict') return {};
      if (type === 'array') return [];
      return '';
    }
    if (type === 'dict') {
      const result = {};
      while (true) {
        skipSpace();
        if (tokens[index] === '</dict>') break;
        if (!/^<key(?:\s|>)/u.test(tokens[index] ?? '')) throw new Error('属性列表字典缺少键');
        const key = value(depth + 1);
        Object.defineProperty(result, key, { value: value(depth + 1), enumerable: true, writable: true, configurable: true });
      }
      close(type);
      return result;
    }
    if (type === 'array') {
      const result = [];
      while (true) {
        skipSpace();
        if (tokens[index] === '</array>') break;
        result.push(value(depth + 1));
      }
      close(type);
      return result;
    }
    let content = '';
    while (index < tokens.length && tokens[index] !== `</${type}>`) {
      const token = tokens[index++];
      if (token.startsWith('<![CDATA[')) content += token.slice(9, -3);
      else if (token.startsWith('<')) throw new Error('属性列表文本包含无效标签');
      else content += decodeXml(token);
    }
    close(type);
    if (type === 'integer') {
      if (!/^[+-]?(?:0x[\da-f]+|\d+)$/iu.test(content.trim())) throw new Error('属性列表整数无效');
      return Number(content.trim());
    }
    if (type === 'real') {
      const number = Number(content.trim());
      if (!Number.isFinite(number)) throw new Error('属性列表浮点数无效');
      return number;
    }
    return content;
  }
  skipSpace();
  if (!/^<plist(?:\s[^>]*)?>$/u.test(tokens[index++] ?? '')) throw new Error('属性列表缺少根元素');
  const result = value();
  close('plist');
  skipSpace();
  if (index !== tokens.length) throw new Error('属性列表根元素后存在多余内容');
  return result;
}

/** 解码 Apple binary plist 对象表并检查偏移与引用边界。 */
function parseBinary(buffer) {
  if (buffer.length < 40 || buffer.subarray(0, 8).toString('ascii') !== 'bplist00') throw new Error('二进制属性列表头无效');
  const trailer = buffer.subarray(buffer.length - 32);
  const offsetSize = trailer[6];
  const referenceSize = trailer[7];
  /** 读取最多 8 字节的安全无符号整数。 */
  function uint(position, size, boundary = buffer.length) {
    if (size < 1 || size > 8 || position < 0 || position + size > boundary) throw new Error('属性列表对象越界');
    let result = 0n;
    for (let i = 0; i < size; i += 1) result = (result << 8n) | BigInt(buffer[position + i]);
    if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('属性列表整数超出安全范围');
    return Number(result);
  }
  const count = uint(buffer.length - 24, 8);
  const root = uint(buffer.length - 16, 8);
  const offsetTable = uint(buffer.length - 8, 8);
  if (!count || count > MAX_BYTES || root >= count || !offsetSize || offsetSize > 8 || !referenceSize || referenceSize > 8 ||
      offsetTable < 8 || offsetTable + count * offsetSize > buffer.length - 32) throw new Error('属性列表索引无效');
  const offsets = Array.from({ length: count }, (_, i) => uint(offsetTable + i * offsetSize, offsetSize, buffer.length - 32));
  const cache = new Map();
  const visiting = new Set();
  /** 获取内联长度或后续整数对象表示的长度。 */
  function lengthAt(position, nibble) {
    if (nibble < 15) return [nibble, position];
    if (position >= offsetTable || buffer[position] >> 4 !== 1) throw new Error('属性列表长度无效');
    const bytes = 2 ** (buffer[position] & 15);
    return [uint(position + 1, bytes, offsetTable), position + 1 + bytes];
  }
  /** 64 位及更宽的普通整数按有符号值读取，索引仍使用安全无符号整数。 */
  function integer(position, size, signed = true) {
    if (size > 16 || position + size > offsetTable) throw new Error('属性列表整数越界');
    let number = 0n;
    for (let index = 0; index < size; index += 1) number = (number << 8n) | BigInt(buffer[position + index]);
    if (signed && size >= 8) number = BigInt.asIntN(size * 8, number);
    return number >= BigInt(Number.MIN_SAFE_INTEGER) && number <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(number) : number;
  }
  /** 按对象编号解码，并拒绝循环引用和越界数组。 */
  function object(id, depth = 0) {
    if (id >= count || depth > 128) throw new Error('属性列表引用无效');
    if (cache.has(id)) return cache.get(id);
    if (visiting.has(id)) throw new Error('属性列表存在循环引用');
    visiting.add(id);
    let pos = offsets[id];
    if (pos < 8 || pos >= offsetTable) throw new Error('属性列表对象偏移无效');
    const marker = buffer[pos++];
    const type = marker >> 4;
    const info = marker & 15;
    let result;
    if (type === 0) {
      if (info === 0) result = null;
      else if (info === 8 || info === 9) result = info === 9;
      else throw new Error('属性列表简单对象无效');
    } else if (type === 1) {
      result = integer(pos, 2 ** info);
    } else if (type === 8) {
      result = integer(pos, info + 1, false);
    } else if (type === 2 || type === 3) {
      const size = type === 3 ? 8 : 2 ** info;
      if (![4, 8].includes(size) || pos + size > offsetTable) throw new Error('属性列表浮点数无效');
      result = size === 4 ? buffer.readFloatBE(pos) : buffer.readDoubleBE(pos);
    } else if ([4, 5, 6, 7].includes(type)) {
      const [length, start] = lengthAt(pos, info);
      const byteLength = type === 6 ? length * 2 : length;
      if (start + byteLength > offsetTable) throw new Error('属性列表字符串越界');
      const bytes = buffer.subarray(start, start + byteLength);
      result = type === 4 ? bytes : type === 6 ? new TextDecoder('utf-16be').decode(bytes) : bytes.toString(type === 5 ? 'ascii' : 'utf8');
    } else if (type === 10 || type === 13) {
      const [length, start] = lengthAt(pos, info);
      const slots = length * (type === 13 ? 2 : 1);
      if (start + slots * referenceSize > offsetTable) throw new Error('属性列表集合越界');
      const readRef = (i) => uint(start + i * referenceSize, referenceSize, offsetTable);
      if (type === 10) result = Array.from({ length }, (_, i) => object(readRef(i), depth + 1));
      else {
        result = {};
        for (let i = 0; i < length; i += 1) {
          const key = object(readRef(i), depth + 1);
          if (typeof key !== 'string') throw new Error('属性列表字典键无效');
          Object.defineProperty(result, key, { value: object(readRef(length + i), depth + 1), enumerable: true, writable: true, configurable: true });
        }
      }
    } else throw new Error('属性列表对象类型不受支持');
    visiting.delete(id);
    cache.set(id, result);
    return result;
  }
  return object(root);
}

/** 读取受大小限制的属性列表，顶层必须是普通字典。 */
export function parsePlist(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_BYTES) throw new Error('属性列表内容无效或过大');
  const result = buffer.subarray(0, 6).toString('ascii') === 'bplist' ? parseBinary(buffer) : parseXml(buffer);
  if (!result || typeof result !== 'object' || Array.isArray(result) || Buffer.isBuffer(result)) throw new Error('属性列表顶层须为字典');
  return result;
}
