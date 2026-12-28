/** 解析清单路径、项目根目录、工作项类型和文件检查开关。 */
export function parseArgs(argv, ManifestValidationError) {
  const args = { checkFiles: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--check-files") args.checkFiles = true;
    else if (token === "--project-root") args.projectRoot = argv[++index];
    else if (token === "--stage") args.stage = String(argv[++index] ?? "").toUpperCase();
    else if (token === "--work-item-type") args.workItemType = String(argv[++index] ?? "").toUpperCase();
    else if (!args.manifest && !token.startsWith("-")) args.manifest = token;
    else throw new ManifestValidationError(`不支持的参数：${token}`);
  }
  if (!args.manifest) throw new ManifestValidationError("缺少 visual-assets.json 路径");
  return args;
}
