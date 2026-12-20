# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools==4.69.1", "pillow==13.0.0"]
# ///
"""用临时字体验证实际制作入口，不依赖主机安装的中英文字库或网络。"""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skills/app-asset-workflow/scripts"))
import font_pipeline as pipeline


def sample_font(file):
    """最小轮廓字体包含一枚永不使用的字形，便于验证实际裁剪。"""
    builder = FontBuilder(1000, isTTF=True)
    cmap = {ord(char): "u" + str(ord(char)) for char in "0123456789AB 中英多余"}
    names = [".notdef", *cmap.values()]
    builder.setupGlyphOrder(names)
    builder.setupCharacterMap(cmap)
    glyphs = {}
    for name in names:
        pen = TTGlyphPen(None)
        if name != "u32":
            # 中英文标题必须有不同轮廓，否则两张完全相同的 PNG 会触发包内去重。
            peak = 700 if name == "u20013" else 500
            pen.moveTo((0, 0))
            pen.lineTo((200, peak))
            pen.lineTo((400, 0))
            pen.closePath()
        glyphs[name] = pen.glyph()
    builder.setupGlyf(glyphs)
    builder.setupHorizontalMetrics({name: (500, 0) for name in names})
    builder.setupHorizontalHeader(ascent=800, descent=-200)
    builder.setupNameTable({"familyName": "TestOriginal", "styleName": "Regular", "copyright": "Test Owner"})
    builder.setupOS2()
    builder.setupPost()
    builder.save(file)


class FontProductionTest(unittest.TestCase):
    """覆盖集合、按语言拆包、预算、授权和失败时不污染成品的边界。"""

    def setUp(self):
        """每项测试独占制作目录，源字体、许可和译文在包外。"""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "out"
        self.config = self.root / "plan.json"
        sample_font(self.root / "source.ttf")
        (self.root / "license.txt").write_text("Test Owner", encoding="utf-8")
        self.write("zh.json", {"title": "中 {n}", "unused": "多余"})
        self.write("en.arb", {"title": "{n} A", "@title": {"description": "metadata"}})
        self.plan = {
            "profile": "app", "languageSelection": {"languages": ["zh-CN", "en"], "defaultLanguage": "zh-CN", "allowLanguageSwitch": True},
            "localeFiles": {"zh-CN": "zh.json", "en": "en.arb"},
            "sources": {"local": {"file": "source.ttf", "licenses": ["license.txt"], "url": "test"}},
            "roles": [{"id": "body", "mode": "subset", "font": "local", "tokens": {"{n}": "012"}}],
            "uses": {"menu": {"messages": ["/title"], "roles": "body"}}
        }

    def write(self, name, value):
        """原样保存不同语言的真实 UTF-8 文本。"""
        (self.root / name).write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

    def execute(self, command="build"):
        """用正式参数解析和临时提交路径执行，检查阶段不重写输出。"""
        self.write("plan.json", self.plan)
        with patch.object(sys, "argv", ["font_pipeline.py", command, str(self.config), "--out", str(self.out)]):
            pipeline.main()
        return pipeline.load(self.out / "font-report.json")

    def test_shared_locales(self):
        """合并已选语言，排除键名、元数据、无关译文，保留空格和许可。"""
        report = self.execute()
        with TTFont(self.out / "initial/fonts/body/font.ttf") as font:
            self.assertEqual(set(font.getBestCmap()), set(map(ord, "中 A012")))
            self.assertNotEqual(font["name"].getBestFamilyName(), "TestOriginal")
            self.assertEqual(font["name"].getDebugName(0), "Test Owner")
        self.assertEqual(len(report["packs"]["initial"]["files"]), 2)
        self.assertEqual(self.execute("check"), report)
        self.write("en.arb", {"title": "B {n}"})
        with self.assertRaisesRegex(ValueError, "变化"):
            self.execute("check")

    def test_language_split(self):
        """中文首包与英文分包按同名键独立提取字形。"""
        self.plan["uses"]["menu"]["roles"] = {"zh-CN": "body", "en": "latin"}
        self.plan["roles"].append(dict(self.plan["roles"][0], id="latin", pack="english"))
        report = self.execute()
        self.assertEqual(set(report["packs"]), {"initial", "english"})
        self.assertEqual(report["languageSelection"], self.plan["languageSelection"])
        with TTFont(self.out / "initial/fonts/body/font.ttf") as font:
            self.assertNotIn(ord("A"), font.getBestCmap())
        with TTFont(self.out / "english/fonts/latin/font.ttf") as font:
            self.assertNotIn(ord("中"), font.getBestCmap())

    def test_language_errors(self):
        """漏译、缺字、插值变化和绑定遗漏均不能以系统回退蒙混过关。"""
        for data, reason in [({}, "缺少翻译"), ({"title": "A {x}"}, "占位符"),
                             ({"title": "Z {n}"}, "U\\+005A"), ({"title": ""}, "非空")]:
            with self.subTest(data=data), self.assertRaisesRegex(ValueError, reason):
                self.write("en.arb", data)
                self.execute()
            self.assertFalse(self.out.exists())
        self.plan["uses"]["menu"]["roles"] = {"zh-CN": "body"}
        with self.assertRaisesRegex(ValueError, "每种语言"):
            self.execute()
        self.plan["languageSelection"]["defaultLanguage"] = "fr"
        with self.assertRaisesRegex(ValueError, "默认语言"):
            self.execute()

    def test_budget(self):
        """设备必须显式给出容量，超限不得产生部分资源。"""
        self.plan["profile"] = "device"
        with self.assertRaisesRegex(ValueError, "首包"):
            self.execute()
        self.plan["budgets"] = {"initial": {"bytes": 1}}
        with self.assertRaisesRegex(ValueError, "超出预算"):
            self.execute()
        self.assertFalse(self.out.exists())

    def test_open_input(self):
        """未知用户输入保留回退，系统字体不打包源文件。"""
        self.plan["uses"]["menu"]["unbounded"] = True
        with self.assertRaisesRegex(ValueError, "回退"):
            self.execute()
        self.plan["roles"][0]["fallback"] = "system"
        report = self.execute()
        self.assertEqual(report["roles"]["body"]["fallback"], "system")

    def test_shaping(self):
        """保留复杂消息和连写的处理边界，不能误报图集覆盖。"""
        self.write("en.arb", {"title": "{n, plural, one {A} other {B}}"})
        with self.assertRaisesRegex(ValueError, "展开复杂消息"):
            self.execute()
        self.plan["roles"][0].update(mode="bitmap", sizePx=24)
        for text in ("سلام", "A\u0301", "A\u200dB"):
            self.write("en.arb", {"title": text + " {n}"})
            with self.subTest(text=text), self.assertRaisesRegex(ValueError, "原生整形"):
                self.execute()

    def test_input_tokens(self):
        """外部剧情和物品表的插值也应按实际输出值收集。"""
        self.plan["roles"][0]["texts"] = ["{count}"]
        with self.assertRaisesRegex(ValueError, "占位符"):
            self.execute()
        self.plan["roles"][0]["tokens"]["{count}"] = "89"
        self.execute()
        with TTFont(self.out / "initial/fonts/body/font.ttf") as font:
            self.assertEqual(set(font.getBestCmap()), set(map(ord, "中 A01289")))

    def test_system(self):
        """纯系统方案可将预算设为零。"""
        self.plan["roles"] = [{"id": "body", "mode": "system"}]
        self.plan["sources"] = {}
        self.plan["budgets"] = {"initial": {"bytes": 0}}
        self.assertEqual(self.execute()["packs"]["initial"]["files"], [])

    def test_texture_budget_and_bitmap(self):
        """只核对描述文件、尺寸与内存换算，不进行视觉验收。"""
        self.plan["roles"][0].update(mode="bitmap", sizePx=24, strokePx=2)
        self.plan["budgets"] = {"initial": {"textureBytes": 1}}
        with self.assertRaisesRegex(ValueError, "textureBytes"):
            self.execute()
        self.plan["budgets"] = {}
        r = self.execute()
        info = r["roles"]["body"]
        self.assertEqual(r["packs"]["initial"]["textureBytes"], info["width"] * info["height"] * 4)
        descriptor = (self.out / "initial/fonts/body/font.fnt").read_text(encoding="utf-8")
        self.assertIn('page id=0 file="font.png"', descriptor)
        self.assertIn("chars count=6", descriptor)
        self.assertIn("char id=32 ", descriptor)
        self.assertTrue((self.out / "initial/fonts/body/font.png").is_file())

    def test_image(self):
        """按语言独立生成单行标题，不允许将多种语言拼在同一张图上。"""
        self.plan["roles"][0] = {"id": "body", "font": "local", "mode": "image", "sizePx": 36}
        self.write("zh.json", {"title": "中中"})
        self.write("en.arb", {"title": "AB"})
        with self.assertRaisesRegex(ValueError, "单行文案"):
            self.execute()
        self.plan["roles"].append(dict(self.plan["roles"][0], id="alt"))
        self.plan["uses"]["menu"]["roles"] = {"zh-CN": "body", "en": "alt"}
        report = self.execute()
        self.assertEqual(report["roles"]["body"]["characters"], 1)
        self.assertTrue((self.out / "initial/fonts/alt/title.png").is_file())

    def test_full_and_unused(self):
        """同一源可以做不同子集，重复角色及未使用角色须拒绝。"""
        self.plan["roles"].append(dict(self.plan["roles"][0], id="copy"))
        with self.assertRaisesRegex(ValueError, "未使用"):
            self.execute()
        self.plan["uses"]["other"] = {"roles": "copy", "messages": ["/title"]}
        with self.assertRaisesRegex(ValueError, "子集相同"):
            self.execute()
        self.plan["roles"][1]["mode"] = "full"
        with self.assertRaisesRegex(ValueError, "说明依据"):
            self.execute()
        self.plan["roles"][1]["reason"] = "允许录入任意已支持的字符"
        report = self.execute()
        self.assertEqual(sum(f["type"] == "license" for f in report["packs"]["initial"]["files"]), 1)
        self.assertEqual(pipeline.digest(self.out / "initial/fonts/copy/font.ttf"), pipeline.digest(self.root / "source.ttf"))

    def test_inputs_and_scope(self):
        """路径不能逃出素材目录，不把 JSON 键和其他字段塞入字库。"""
        self.write("chapter.json", {"lines": [{"text": "英", "id": "多余"}]})
        self.plan["roles"][0]["inputs"] = [{"file": "../chapter.json", "select": "/lines/*/text"}]
        with self.assertRaisesRegex(ValueError, "相对路径"):
            self.execute()
        self.plan["roles"][0]["inputs"][0]["file"] = "chapter.json"
        self.execute()
        with TTFont(self.out / "initial/fonts/body/font.ttf") as font:
            self.assertIn(ord("英"), font.getBestCmap())
            self.assertNotIn(ord("多"), font.getBestCmap())
        with self.assertRaisesRegex(ValueError, "已存在"):
            self.execute()
        (self.out / "initial/old.ttf").write_bytes(b"old")
        with self.assertRaisesRegex(ValueError, "额外文件"):
            self.execute("check")


if __name__ == "__main__":
    unittest.main()
