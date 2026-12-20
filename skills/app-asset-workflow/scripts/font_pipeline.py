# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools==4.69.1", "pillow==13.0.0"]
# ///
"""按项目文案生成独立字体包。只向新目录发布全部检查通过的结果。"""

import argparse
import hashlib
import json
import re
import shutil
import sys
import tempfile
import unicodedata
from collections import Counter
from pathlib import Path

sys.dont_write_bytecode = True
from font_output import produce

# 仅计字体交付文件的解压字节。设备预算由实际 Flash 和资源分区决定。
PROFILES = {"mini-game": 300, "casual": 500, "game": 1024, "story": 2048,
            "app": 300, "reader": 1024, "device": None}
LIBRARY = Path(__file__).resolve().parents[1] / "templates" / "font-library.json"
TYPES = {".ttf": "font", ".otf": "font", ".fnt": "descriptor", ".png": "texture", ".txt": "license"}


def require(ok, message):
    """无效输入一律在交付前失败，不能依赖可关闭的断言。"""
    if not ok:
        raise ValueError(message)


def identifier(value):
    """标识也用作跨平台目录名，排除路径、设备名和大小写冲突。"""
    require(isinstance(value, str) and re.fullmatch(r"[a-z][a-z0-9_-]{0,62}", value)
            and not re.fullmatch(r"con|prn|aux|nul|com[0-9]|lpt[0-9]|licenses|constructor|prototype", value),
            f"无效的字体、角色或分包标识 {value!r}")
    return value


def file_in(root, name):
    """仅读取指定根下的普通文件，不跟随跳到其他目录的链接。"""
    require(isinstance(name, str) and name and not Path(name).anchor and ":" not in name
            and ".." not in Path(name).parts, f"输入须为相对路径 {name!r}")
    path = (root / name).resolve(strict=True)
    require(path.is_relative_to(root) and path.is_file(), f"输入文件越界或不可读 {name}")
    return path


def digest(path):
    """按实际字节绑定源文件、许可证和交付物。"""
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def unique_keys(items):
    """配置和翻译中重复的键会让一部分文案静默消失。"""
    values = {}
    for key, value in items:
        require(key not in values, f"JSON 键重复 {key}")
        values[key] = value
    return values


def load(path):
    """允许从带 BOM 的本地化文件收集文案。"""
    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_keys)


def validate_keys(obj, allowed, label):
    """拒绝拼错字段导致意外选用默认值。"""
    require(isinstance(obj, dict), f"{label} 须为对象")
    extra = obj.keys() - set(allowed.split())
    require(not extra, f"{label} 包含未知字段 {sorted(extra)}")


def strings(value, parts):
    """按 JSON 路径读取字符串值，通配符可展开数组和字典，永不采集键名。"""
    if parts:
        first, *rest = parts
        if first == "*":
            require(isinstance(value, (dict, list)) and value, "通配符必须命中非空对象或数组")
            for entry in value.values() if isinstance(value, dict) else value:
                yield from strings(entry, rest)
        elif isinstance(value, list) and first.isdecimal() and int(first) < len(value):
            yield from strings(value[int(first)], rest)
        else:
            require(isinstance(value, dict) and first in value, f"未找到文案字段 {first}")
            yield from strings(value[first], rest)
    elif isinstance(value, (dict, list)):
        yield from strings(value, ["*"])
    elif isinstance(value, str):
        yield value
    elif value is not None and not isinstance(value, (int, float, bool)):
        raise ValueError("不支持的文案类型")


def translations(plan, root, report):
    """沿用阶段 2 的语言和默认语言，翻译目录只用于查找已选消费键。"""
    selection, files = plan.get("languageSelection"), plan.get("localeFiles")
    if selection is None and files is None:
        return {}
    if isinstance(selection, str):
        path = file_in(root, selection)
        report["inputs"][selection] = digest(path)
        selection = load(path)
    validate_keys(selection, "languages defaultLanguage allowLanguageSwitch", "语言配置")
    languages = selection.get("languages")
    require(isinstance(languages, list) and languages and all(isinstance(lang, str) and lang.strip() for lang in languages)
            and len(set(lang.lower() for lang in languages)) == len(languages)
            and selection.get("defaultLanguage") in languages, "语言不能重复，默认语言必须属于支持语言")
    # 可切换与仅自动匹配都要覆盖完整语言清单，不能只构建回退语言的字形。
    switch = selection.get("allowLanguageSwitch", False)
    require(isinstance(switch, bool) and (not switch or len(languages) > 1), "语言切换须为布尔值且仅多语言可开启")
    require(isinstance(files, dict) and set(files) == set(languages), "翻译文件必须完整匹配项目语言")
    report["languageSelection"] = selection
    result = {}
    for lang, name in files.items():
        path = file_in(root, name)
        require(path.suffix.lower() in (".json", ".arb"), f"{lang} 翻译文件应为 JSON 或 ARB")
        report["inputs"][name] = digest(path)
        result[lang] = load(path)
    return result


def message(table, key, lang):
    """精确匹配一条译文，漏译时不得用默认语言掩盖。"""
    require(isinstance(key, str) and key.startswith("/"), "译文键须为 / 开头的路径")
    for part in key.split("/")[1:]:
        field = part.replace("~1", "/").replace("~0", "~")
        require(isinstance(table, dict) and field in table, f"{lang} 缺少翻译 {key}")
        table = table[field]
    require(isinstance(table, str) and table.strip(), f"{lang} 翻译必须是非空字符串 {key}")
    return table


def bindings(plan, root, report, roles):
    """把各语言的实际文案分配给共享或独立的字体，并绑定开放输入的回退。"""
    tables = translations(plan, root, report)
    texts = {role: [] for role in roles}
    uses = {role: set() for role in roles}
    report["bindings"] = plan["uses"]
    for consumer, item in plan["uses"].items():
        require(consumer.strip(), "消费者不能为空")
        if isinstance(item, str):
            item = {"roles": item}
        validate_keys(item, "roles messages unbounded", consumer)
        variants, keys = item.get("roles"), item.get("messages", [])
        require(isinstance(keys, list) and (not keys or tables), f"{consumer} 请先配置语言和翻译文件")
        require(type(item.get("unbounded", False)) is bool, "unbounded 必须为布尔值")
        if isinstance(variants, str):
            variants = {lang: variants for lang in tables or ["shared"]}
        else:
            require(tables and isinstance(variants, dict) and variants.keys() == tables.keys(),
                    f"{consumer} 必须为每种语言绑定字体角色")
        signatures = {}
        for lang, role in variants.items():
            require(isinstance(role, str) and role in roles, f"{consumer} 引用未知字体角色 {role}")
            spec = roles[role]
            if item.get("unbounded"):
                require(spec.get("mode") == "system" or spec.get("fallback") == "system",
                        f"{consumer} 动态输入须使用系统字体或配置系统回退")
            uses[role].add(consumer)
            for key in keys:
                text = message(tables[lang], key, lang)
                # 允许占位符换序。复杂 ICU plural/select 须先导出逐分支的可见文案。
                tokens = Counter(re.findall(r"\{[\w.]+\}", text))
                remainder = re.sub(r"\{[\w.]+\}", "", text)
                require("{" not in remainder and "}" not in remainder,
                        f"{lang} {key} 请展开复杂消息后再收集")
                require(tokens == signatures.setdefault(key, tokens), f"{lang} {key} 占位符不一致")
                if spec.get("mode") != "system":
                    require(tokens.keys() <= spec.get("tokens", {}).keys(), f"{role} 未提供占位符的实际字符范围")
                    texts[role].append(text)
    return uses, texts


def collect(spec, root, inputs, messages):
    """合并词条、配置字段与格式化示例。静态图片保留顺序、空格和重复字。"""
    texts = spec.get("texts", [])
    sources = spec.get("inputs", [])
    require(isinstance(texts, list) and all(isinstance(s, str) for s in texts)
            and isinstance(sources, list), "texts 应为字符串数组，inputs 应为文件选择器数组")
    values = list(texts) + messages
    for ref in sources:
        validate_keys(ref, "file select", "文案来源")
        path = file_in(root, ref.get("file"))
        inputs[ref["file"]] = digest(path)
        if path.suffix.lower() in (".json", ".arb"):
            select = ref.get("select", "")
            require(isinstance(select, str) and (not select or select.startswith("/")), "select 须为 / 开头的路径")
            parts = [s.replace("~1", "/").replace("~0", "~") for s in select.split("/")[1:]]
            selected = list(strings(load(path), parts))
            require(any(s.strip() for s in selected), f"没有匹配的文案 {ref}")
            values.extend(selected)
        else:
            require(path.suffix.lower() == ".txt" and "select" not in ref, f"文案只支持 JSON、ARB 或 TXT {path.name}")
            value = path.read_text(encoding="utf-8-sig")
            require(value.strip(), f"文案为空 {path.name}")
            values.append(value)
    # 插值必须显式登记可能出现的字符，不能把占位符本身当运行时值。
    tokens = spec.get("tokens", {})
    require(isinstance(tokens, dict), "tokens 须为占位符与样例字符串的映射")
    used = set()
    for token, replacement in tokens.items():
        require(token and isinstance(replacement, str) and replacement, "占位符及其样例不可为空")
        require(re.fullmatch(r"\{[\w.]+\}", token), f"无效占位符 {token}")
    # 一次性展开，样例本身含花括号时也不会被当作另一个模板再次代入。
    def expand(match):
        """对剧情表和手写样例沿用译文的占位符约束。"""
        token = match.group()
        require(token in tokens, f"未提供占位符 {token} 的实际字符范围")
        used.add(token)
        return tokens[token]

    values = [re.sub(r"\{[\w.]+\}|[{}]", expand, s) for s in values]
    require(used == tokens.keys(), f"未找到声明的占位符 {sorted(tokens.keys() - used)}")
    require(any(s.strip() for s in values), "没有收集到可见文案")
    if spec["mode"] == "image":
        require(len(values) == 1 and not tokens and not re.search(r"[\r\n\t]", values[0]), "文字图片只接受一条固定单行文案")
        return values[0]
    return "".join(sorted(set("".join(values)) - set("\r\n\t")))


def source_info(key, plan, root, library, catalog):
    """库内文件与许可按登记摘要验证。自备字体须提供来源及随包授权文件。"""
    custom = plan.get("sources", {})
    if key in custom:
        entry = custom[key]
        validate_keys(entry, "file licenses url", "自备字体")
        require(isinstance(entry.get("licenses"), list) and entry["licenses"], f"{key} 缺少许可证")
        require(isinstance(entry.get("url"), str) and entry["url"].strip(), f"{key} 缺少来源")
        src = file_in(root, entry.get("file"))
        licenses = [file_in(root, name) for name in entry["licenses"]]
    else:
        require(key in catalog, f"未登记字体 {key}")
        require(library is not None, "使用内置目录请通过 --library 指向解压后的 fonts 文件夹")
        entry = catalog[key]
        src = file_in(library, entry["file"])
        require(digest(src) == entry["sha256"], f"{key} 字体与登记版本不符")
        licenses = []
        for name, expected in entry["licenses"].items():
            path = file_in(library, name)
            require(digest(path) == expected, f"{name} 许可文件不符")
            licenses.append(path)
    require(src.suffix.lower() in (".ttf", ".otf"), f"{key} 只支持独立 TTF 或 OTF 文件")
    for path in licenses:
        require(path.suffix.lower() == ".txt" and path.read_text(encoding="utf-8-sig").strip(), "许可须为非空 UTF-8 TXT")
    return src, licenses, {"url": entry["url"], "file": entry["file"], "sha256": digest(src),
                           "bytes": src.stat().st_size, "licenses": [digest(p) for p in licenses]}


def make_pack(name, plan):
    """只为首包套用建议值，分包和纹理内存按项目声明分别核算。"""
    default = PROFILES[plan["profile"]] if name == "initial" else None
    budget = plan.get("budgets", {}).get(name, {})
    validate_keys(budget, "bytes textureBytes", name)
    limit = budget.get("bytes", default * 1024 if default else None)
    memory = budget.get("textureBytes")
    require(name != "initial" or limit is not None, "首包须提供字节预算，设备需显式设置 budgets.initial.bytes")
    for value in (limit, memory):
        require(value is None or (type(value) is int and value >= 0), f"{name} 预算须为非负整数字节")
    return {"budgetBytes": limit, "textureBudgetBytes": memory, "bytes": 0, "textureBytes": 0, "files": []}


def record(pack, root, file, role):
    """同一包中相同文件代表重复打包，提示复用同一角色。"""
    sha = digest(file)
    require(not any(f["sha256"] == sha for f in pack["files"]), f"{role} 产生重复资源，请复用同一角色")
    size = file.stat().st_size
    pack["files"].append({"path": file.relative_to(root).as_posix(), "type": TYPES[file.suffix.lower()],
                          "bytes": size, "sha256": sha, "role": role})
    pack["bytes"] += size


def compile_plan(config, library, stage):
    """从消费者反查所需角色。源文件只读，所有中间数据都写入独立暂存目录。"""
    root, plan = config.parent, load(config)
    validate_keys(plan, "profile roles uses budgets sources languageSelection localeFiles", "字体方案")
    require(plan.get("profile") in PROFILES, f"请选择预算类型 {list(PROFILES)}")
    uses, roles = plan.get("uses"), plan.get("roles")
    require(isinstance(roles, list) and roles and isinstance(uses, dict) and uses, "须声明 roles 及 uses 消费关系")
    require(isinstance(plan.get("sources", {}), dict) and isinstance(plan.get("budgets", {}), dict), "sources 和 budgets 应为对象")
    catalog = load(LIBRARY)
    require(not (catalog.keys() & plan.get("sources", {}).keys()), "自备源标识不能覆盖内置字体")
    report = {"schemaVersion": 1, "profile": plan["profile"], "planSha256": digest(config),
              "inputs": {}, "sources": {}, "roles": {}, "packs": {"initial": make_pack("initial", plan)}}
    (stage / "initial").mkdir()
    index = {}
    for spec in roles:
        validate_keys(spec, "id mode font pack texts inputs tokens sizePx strokePx fill stroke weight fallback reason", "字体角色")
        role = identifier(spec.get("id"))
        require(role not in index, f"重复角色 {role}")
        require(isinstance(spec.get("tokens", {}), dict), f"{role} 占位符必须是对象")
        index[role] = spec
    used, messages = bindings(plan, root, report, index)
    cache, subsets = {}, {}
    for role, spec in index.items():
        mode = spec.get("mode")
        consumers = sorted(used[role])
        require(consumers, f"未使用的字体角色 {role}")
        require(mode in ("subset", "bitmap", "image", "full", "system"), f"{role} 未知制作方式")
        name = identifier(spec.get("pack", "initial"))
        info = {"pack": name, "mode": mode, "consumers": consumers}
        report["roles"][role] = info
        if mode == "system":
            validate_keys(spec, "id mode", "系统字体")
            continue
        if "fallback" in spec:
            require(mode in ("subset", "full") and spec["fallback"] == "system", "动态回退仅适用于字体文件")
            info["fallback"] = "system"
        if mode == "full":
            require(isinstance(spec.get("reason"), str) and spec["reason"].strip(), "使用完整字体必须说明依据")
            info["reason"] = spec["reason"]
        if mode in ("subset", "full"):
            require(not spec.keys() & {"sizePx", "strokePx", "fill", "stroke"}, "字体文件不烘焙字号或描边")
        if "weight" in spec:
            require(mode == "subset" and type(spec["weight"]) is int, "仅子集可指定要冻结的可变字体字重")
            info["weight"] = spec["weight"]
        source = identifier(spec.get("font"))
        if source not in cache:
            cache[source] = source_info(source, plan, root, library, catalog)
        path, licenses, report["sources"][source] = cache[source]
        text = collect(spec, root, report["inputs"], messages[role])
        if mode in ("bitmap", "image"):
            # 逐字图集不能提供连写和双向排版。复杂文本交给具备整形能力的原生组件。
            require(not any(unicodedata.bidirectional(c) in ("R", "AL", "AN") or
                            unicodedata.category(c) in ("Mn", "Mc", "Cf") for c in text),
                    f"{role} 含双向、组合或连接字符，请走保留布局的字体与原生整形路线")
        if mode == "subset":
            # 即使子集因角色名不同而获得不同内部家族名，也不允许重复烘焙相同内容。
            identity = (name, report["sources"][source]["sha256"], spec.get("weight"), text)
            require(identity not in subsets, f"{role} 与 {subsets.get(identity)} 的子集相同，请复用")
            subsets[identity] = role
        if name not in report["packs"]:
            report["packs"][name] = make_pack(name, plan)
        pack = report["packs"][name]
        folder = stage / name / "fonts" / role
        folder.mkdir(parents=True)
        try:
            metrics = produce(path, folder, spec, text)
        except Exception as exc:
            raise ValueError(f"{role} 制作失败，{exc}") from exc
        info.update(metrics, font=source, characters=len(set(text)), textSha256=hashlib.sha256(text.encode()).hexdigest())
        if mode in ("image", "bitmap"):
            info["sizePx"] = spec["sizePx"]
        pack["textureBytes"] += metrics["textureBytes"]
        for file in sorted(folder.iterdir()):
            record(pack, stage / name, file, role)
        require(any(f["role"] == role for f in pack["files"]), f"{role} 没有产物")
        # 每个独立包均可单独交付，同一份字体授权在包内只保留一次。
        for license_path in licenses:
            sha = digest(license_path)
            dest = folder.parent / "licenses" / (sha + ".txt")
            if not dest.exists():
                dest.parent.mkdir(exist_ok=True)
                shutil.copyfile(license_path, dest)
                record(pack, stage / name, dest, role)
    require(not plan.get("sources", {}).keys() - cache.keys(), "自备字体中存在未使用的源")
    require(not plan.get("budgets", {}).keys() - report["packs"].keys(), "存在未使用的分包预算")
    for name, pack in report["packs"].items():
        for field, limit in (("bytes", "budgetBytes"), ("textureBytes", "textureBudgetBytes")):
            if pack[limit] is not None:
                require(pack[field] <= pack[limit], f"{name} {field} 超出预算，实测 {pack[field]}，上限 {pack[limit]}")
    return report


def main():
    """完整编译后再提交目录。复核时重算全部输入和产物，不接触已有资源。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "check"))
    parser.add_argument("plan", type=Path)
    parser.add_argument("--library", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    config = args.plan.resolve(strict=True)
    library = args.library.resolve(strict=True) if args.library else None
    out = args.out.absolute()
    require(not out.is_symlink() and not out.is_junction(), "目录不能是链接")
    if args.command == "build":
        require(not out.exists(), "输出目录已存在，请选择新目录以保留原有交付")
        out.parent.mkdir(parents=True, exist_ok=True)
    else:
        require(out.is_dir(), "待复核目录不存在")
    with tempfile.TemporaryDirectory(prefix=".font-", dir=out.parent) as temp:
        stage = Path(temp) / "stage"
        stage.mkdir()
        report = compile_plan(config, library, stage)
        (stage / "font-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                                                encoding="utf-8", newline="\n")
        if args.command == "build":
            stage.rename(out)
        else:
            # 检查制作目录中的残留物，不能只比对报告中仍然存在的路径。
            expected = {file.relative_to(stage) for file in stage.rglob("*") if file.is_file()}
            actual = set()
            for file in out.rglob("*"):
                require(not file.is_symlink() and not file.is_junction(), f"字体交付物不可使用链接 {file}")
                if file.is_file():
                    actual.add(file.relative_to(out))
            require(actual == expected, "字体制作目录存在额外文件或缺少交付物")
            require(load(out / "font-report.json") == report, "字体方案、文案、源文件或产物已经变化，请重新制作")
            for name, pack in report["packs"].items():
                for item in pack["files"]:
                    require(digest(file_in(out.resolve(), name + "/" + item["path"])) == item["sha256"],
                            f"字体文件与本轮制作不一致 {item['path']}")
    print(json.dumps({"ok": True, "report": str(out / "font-report.json"),
                      "packs": {k: {p: v for p, v in d.items() if p != "files"} for k, d in report["packs"].items()}},
                     ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
