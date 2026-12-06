#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

/** 标题来自审阅稿，只作为文本显示，避免被解释为 HTML。 */
function escapeTitle(title) {
  return title.trim().slice(0, 160).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** 在当前 Orca 对话的附件目录生成审阅入口，编辑和确认由本机工坊处理。 */
async function main([url, cardTitle = '', ...extra], directory) {
  if (!directory || !isAbsolute(directory)) throw new Error('当前对话没有 Orca 附件目录');
  // 只链接工坊回环服务的卡片凭证，附件不携带审阅数据或 Orca 会话身份。
  if (extra.length || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/[a-f0-9]{64}\/$/.test(url ?? '')) {
    throw new Error('需要由工坊返回的本机审阅地址');
  }
  if (!/^[A-Za-z0-9_-]{0,1024}$/.test(cardTitle)) throw new Error('工坊审阅标题编码无效');
  const address = new URL(url);
  const title = Buffer.from(cardTitle, 'base64url').toString('utf8');
  const file = `workshop-review-${randomUUID()}.html`;
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>工坊审阅</title>
<style>
body{margin:0;color:var(--foreground,#171717);font:14px/1.55 var(--font-sans,system-ui)}
section{padding:16px;background:var(--secondary,#f5f5f5);border-radius:var(--radius,8px)}
h1{margin:0 0 6px;font-size:1.1rem;overflow-wrap:anywhere}
p{margin:0 0 12px;color:var(--muted-foreground,#555)}
a{display:inline-block;padding:6px 12px;border-radius:var(--radius,8px);background:var(--primary,#242424);color:var(--primary-foreground,#fff);text-decoration:none;font-weight:600}
a:hover{background:var(--accent,#ddd);color:var(--accent-foreground,#171717)}
a:focus-visible{outline:2px solid var(--ring,#2563eb);outline-offset:2px}
</style>
</head>
<body>
<section aria-label="工坊审阅入口">
<h1>${escapeTitle(title) || '工坊审阅'}</h1>
<p>在工坊查看和确认。提交后会通知这段对话。</p>
<a href="${address.href}">打开工坊</a>
</section>
</body>
</html>`;
  await writeFile(join(directory, file), html, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  console.log(`::orca-visual{file="${file}" title="工坊审阅"}`);
}

main(process.argv.slice(2), process.env.ORCA_CHAT_SCRATCH_DIR).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
