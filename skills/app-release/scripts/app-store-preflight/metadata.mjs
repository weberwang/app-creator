import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { lineOf } from './source-text.mjs';

const fields = ['name', 'subtitle', 'keywords', 'description', 'privacy_url', 'support_url'];
const aliases = {
  name: ['name', 'title'], subtitle: ['subtitle'], keywords: ['keywords'], description: ['description'],
  privacy_url: ['privacy_url', 'privacyUrl', 'privacyPolicyUrl', 'privacy_policy_url'], support_url: ['support_url', 'supportUrl'],
};
const limits = { name: 30, subtitle: 30, keywords: 100 };

/** 路径各级均要求普通目录，避免读取项目外的符号链接和 junction。 */
function ordinary(path, directory = false) {
  try {
    const info = lstatSync(path);
    return !info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile());
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

/** 加载有大小上限的 UTF-8 文本，避免商店元数据异常占用内存。 */
function readText(path) {
  if (!ordinary(path) || lstatSync(path).size > 500_000) return '';
  return readFileSync(path, 'utf8');
}

/** 读取 JSON 的本地化字段与审阅账号是否存在，绝不输出账号内容。 */
function readJson(root, path, locales) {
  if (!ordinary(path)) return false;
  let data;
  try {
    data = JSON.parse(readText(path));
  } catch {
    // JSON 解析错误可能回显非法字段中的账号或凭据，仅报告文件位置。
    throw new Error(`无法读取商店元数据，请检查文件格式：${projectPath(root, path)}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const review = data.apple?.review || data.review_information || {};
  const demo = Boolean(review.demoUsername || review.demo_user);
  const known = Object.values(aliases).flat();
  const information = data.apple?.info;
  const groups = information && typeof information === 'object' && !Array.isArray(information)
    ? information : known.some((key) => Object.hasOwn(data, key)) ? { default: data }
      : Object.fromEntries(Object.entries(data).filter(([, value]) => value && typeof value === 'object'
        && !Array.isArray(value) && known.some((key) => Object.hasOwn(value, key))));
  for (const [locale, group] of Object.entries(groups)) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
    const entry = {};
    for (const [field, names] of Object.entries(aliases)) {
      const name = names.find((key) => Object.hasOwn(group, key) && group[key] != null);
      if (name) entry[field] = [Array.isArray(group[name]) ? group[name].join(',') : String(group[name]), path];
    }
    locales.push([locale, entry]);
  }
  return demo;
}

/** 读取 fastlane 目录中的字段，保留源文件位置用于定位。 */
function readDirectory(path, locale, locales) {
  const entry = {};
  for (const field of fields) {
    const file = join(path, `${field}.txt`);
    if (ordinary(file)) entry[field] = [readText(file).replace(/^[\r\n]+|[\r\n]+$/gu, ''), file];
  }
  if (Object.keys(entry).length) locales.push([locale, entry]);
}

/** 本地路径统一为项目相对 POSIX 路径。 */
function projectPath(root, path) {
  return relative(root, path).replaceAll('\\', '/');
}

/** 自动检查本地 fastlane 元数据和审阅账号，只报告字段位置及可公开的问题。 */
export function inspectMetadata(ctx, emit) {
  const fastlane = join(ctx.root, 'fastlane');
  const metadata = join(fastlane, 'metadata');
  ctx.has_demo_account = false;
  if (!ordinary(fastlane, true) || !ordinary(metadata, true)) return;
  const locales = [];
  readDirectory(metadata, 'default', locales);
  for (const name of readdirSync(metadata).sort()) {
    const path = join(metadata, name);
    if (ordinary(path, true) && name !== 'android') {
      if (name === 'review_information') {
        ctx.has_demo_account ||= Boolean(readText(join(path, 'demo_user.txt')).trim() && readText(join(path, 'demo_password.txt')).trim());
      } else readDirectory(path, name, locales);
    } else if (name.endsWith('.json') && ordinary(path)) {
      ctx.has_demo_account = readJson(ctx.root, path, locales) || ctx.has_demo_account;
    }
  }
  // 只有 Android 数据的 fastlane 目录不生成 iOS 元数据缺失提示。
  if (!locales.length) return;
  for (const [locale, entry] of locales) {
    const tag = locale === 'default' ? '' : ` [${locale}]`;
    for (const [field, limit] of Object.entries(limits)) {
      if (!entry[field]) continue;
      const [text, path] = entry[field];
      const count = [...text.trim()].length;
      if (count > limit) emit('IOS-META-001', projectPath(ctx.root, path), 1,
        `${field}${tag} is ${count} characters; the App Store limit is ${limit}.`, `App ${field} is too long`);
    }
    for (const field of ['name', 'subtitle', 'keywords', 'description']) {
      if (!entry[field]) continue;
      const [text, path] = entry[field];
      const match = /\bgoogle play\b|\bplay store\b|\bandroid\b/iu.exec(text);
      if (match) emit('IOS-META-001', projectPath(ctx.root, path), lineOf(text, match.index),
        `${field}${tag} mentions another platform ("${match[0]}").`, 'Metadata mentions a competing platform',
        'Remove references to other platforms and stores from App Store metadata.');
    }
    if (entry.description) {
      const [text, path] = entry.description;
      const placeholder = /\bexample\.(?:com|org|net)\b|\blorem ipsum\b|\bTODO\b/iu.exec(text);
      if (placeholder) emit('IOS-META-001', projectPath(ctx.root, path), lineOf(text, placeholder.index),
        `description${tag} contains placeholder content ("${placeholder[0]}").`, 'Placeholder content in the description');
      const rank = /#\s?1\b|\bno\.\s?1\b|\bnumber one\b/iu.exec(text);
      if (rank) emit('IOS-META-001', projectPath(ctx.root, path), lineOf(text, rank.index),
        `description${tag} makes a ranking claim ("${rank[0]}") that App Review asks you to substantiate.`,
        'Unverified ranking claim', 'Remove the claim or keep proof ready to cite in the review notes.');
    }
    for (const field of ['privacy_url', 'support_url']) {
      if (!entry[field]) continue;
      const [text, path] = entry[field];
      const value = text.trim();
      if (value && (!/^https?:\/\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?:[/?#]\S*)?$/u.test(value) || /example\.(?:com|org|net)|localhost/u.test(value))) {
        // URL 可能携带凭据或令牌，仅给出文件位置，避免泄露到报告。
        emit('IOS-META-001', projectPath(ctx.root, path), 1, `${field}${tag} is not a usable public URL.`,
          `Invalid ${field.replace('_', ' ')}`);
      }
    }
  }
  for (const field of ['privacy_url', 'support_url']) {
    if (!locales.some(([, entry]) => entry[field]?.[0].trim())) emit('IOS-META-001', projectPath(ctx.root, metadata), null,
      `No ${field} is set in any locale.`, `Missing ${field.replace('_', ' ')}`, `Add ${field}.txt with a public https:// URL.`);
  }
}
