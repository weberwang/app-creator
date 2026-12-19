"""在调用方提供的空目录中生产单份字体或字形纹理。"""

import hashlib
import math
import re
import shutil
from dataclasses import dataclass
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont, TTLibError
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import Image, ImageDraw, ImageFont


# 单页 RGBA8 缓冲区至多 64 MiB，分配前先核算尺寸。
_MAX_EDGE = 4096
# 字形四周保留透明像素，避免线性采样混入相邻字形。
_PAD = 2


def _check_font(font: TTFont, suffix: str, text: str) -> str:
    """只接受单一轮廓字体，按实际 Unicode 映射检查每个输入字符。"""
    outlines = {"glyf", "CFF ", "CFF2"}.intersection(font.keys())
    expected = {"glyf"} if suffix == ".ttf" else {"CFF ", "CFF2"}
    if len(outlines) != 1 or not outlines <= expected or "name" not in font or "cmap" not in font:
        raise ValueError("字体缺少有效的轮廓、名表或字符映射，或格式与后缀不符")
    if {"SVG ", "sbix", "CBDT", "EBDT", "COLR"}.intersection(font.keys()):
        raise ValueError("不支持含 SVG、嵌入位图或彩色字形的字体")
    family = font["name"].getBestFamilyName()
    if not family:
        raise ValueError("字体缺少可读取的家族名")
    cmap = font.getBestCmap() or {}
    missing = [char for char in dict.fromkeys(text) if cmap.get(ord(char), ".notdef") == ".notdef"]
    if missing:
        sample = "、".join(f"{char!r} (U+{ord(char):04X})" for char in missing[:12])
        raise ValueError(f"字体缺少 {len(missing)} 个字符：{sample}")
    return family


def _rename(font: TTFont, family: str) -> None:
    """替换所有平台和语言中的字体身份，保留版权、许可、样式及字重信息。"""
    names = font["name"]
    # 包括唯一标识、完整名称、PostScript、排印家族、兼容全名、CID、WWS 和变体前缀。
    replacements = dict.fromkeys((1, 3, 4, 6, 16, 18, 20, 21, 25), family)
    if "fvar" in font:
        # 可变字体的命名实例有独立 PostScript 名称，不能沿用原家族的前缀。
        for instance in font["fvar"].instances:
            name_id = instance.postscriptNameID
            if 256 <= name_id < 0xFFFF:
                replacements[name_id] = f"{family}-Instance{name_id}"
    for record in names.names:
        if record.nameID in replacements:
            record.string = replacements[record.nameID]
    for name_id in (1, 3, 4, 6):
        names.setName(family, name_id, 3, 1, 0x0409)

    # CFF1 还在独立索引和 CID 字典中存储名称，CFF2 没有这些名称字段。
    if "CFF " in font:
        cff = font["CFF "].cff
        if len(cff) != 1:
            raise ValueError("不支持包含多套字体的 CFF")
        cff.fontNames[0] = family
        top = cff[0]
        top.FullName = top.FamilyName = family
        for key in ("FontName", "BaseFontName"):
            if hasattr(top, key):
                setattr(top, key, family)
        for index, dictionary in enumerate(getattr(top, "FDArray", ())):
            dictionary.FontName = f"{family}-FD{index}"


def _subset(font: TTFont, source: Path, target: Path, asset_id: str, text: str, weight: int | None) -> str:
    """按字符和布局依赖裁剪，以源文件、资产标识和字符集生成稳定的家族名。"""
    chars = sorted(set(text))
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256")
    if weight is not None:
        # 仅在项目明确选定单个字重时冻结所有轴，光学尺寸等其余轴采用原字体默认值。
        axes = {axis.axisTag: axis for axis in font["fvar"].axes} if "fvar" in font else {}
        if "wght" not in axes or not axes["wght"].minValue <= weight <= axes["wght"].maxValue:
            raise ValueError("指定字重超出可变字体的 wght 范围，固定字体请直接使用对应字重的源文件")
        coords = {key: weight if key == "wght" else axis.defaultValue for key, axis in axes.items()}
        instantiateVariableFont(font, coords, inplace=True)
        digest.update(f"wght={weight}\0".encode())
    digest.update((asset_id + "\0" + "".join(chars)).encode("utf-8"))
    family = "Workshop" + digest.hexdigest()[:12]

    # 默认裁剪会移除非英文名称、许可记录和部分布局功能。
    options = subset.Options()
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.name_legacy = True
    options.layout_features = ["*"]
    options.layout_scripts = ["*"]
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=map(ord, chars))
    subsetter.subset(font)
    _rename(font, family)
    font.save(target)
    return family


def _paint(spec: dict) -> dict:
    """检查描边与填色参数，避免 Pillow 接受其他命名颜色或隐式转换。"""
    stroke = spec.get("strokePx", 0)
    if type(stroke) is not int or not 0 <= stroke <= 64:
        raise ValueError("strokePx 必须是 0 到 64 的整数")
    fill = spec.get("fill", "#FFFFFF")
    outline = spec.get("stroke", "#000000")
    for color in (fill, outline):
        if not isinstance(color, str) or not re.fullmatch(r"#[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?", color):
            raise ValueError("fill 和 stroke 仅支持 #RRGGBB 或 #RRGGBBAA")
    return {"fill": fill, "stroke_width": stroke, "stroke_fill": outline}


@dataclass
class _Glyph:
    """含透明外扩的字形矩形。偏移以左侧基线为原点，坐标以图集左上角为原点。"""

    text: str
    left: int
    top: int
    width: int
    height: int
    advance: int
    x: int = 0
    y: int = 0


def _measure(font: ImageFont.FreeTypeFont, text: str, stroke: int) -> _Glyph:
    """沿用绘制时的基线锚点，纳入负边距、下伸部及描边。"""
    advance = round(font.getlength(text))
    if text.isspace():
        # 空格只推进笔位，描边不应使其占用图集矩形。
        return _Glyph(text, 0, 0, 0, 0, advance)
    left, top, right, bottom = font.getbbox(text, anchor="ls", stroke_width=stroke)
    width = right - left + 2 * _PAD
    height = bottom - top + 2 * _PAD
    if not (0 < width <= _MAX_EDGE and 0 < height <= _MAX_EDGE):
        raise ValueError(f"字形或标题超出 {_MAX_EDGE} 像素单边限制，请降低字号或缩短文本")
    return _Glyph(text, left - _PAD, top - _PAD, width, height, advance)


def _pack(glyphs: list[_Glyph]) -> tuple[int, int]:
    """按高度降序逐行装箱，优先接近方形的图集，超高再尝试整页宽度。"""
    ordered = sorted(glyphs, key=lambda glyph: -glyph.height)
    area = sum(glyph.width * glyph.height for glyph in ordered)
    limit = max(math.ceil(math.sqrt(area)), max(glyph.width for glyph in ordered))
    for width in (min(limit, _MAX_EDGE), _MAX_EDGE):
        if area > width * _MAX_EDGE:
            continue
        x = y = row_height = 0
        used = 1
        for glyph in ordered:
            if x + glyph.width > width:
                x = 0
                y += row_height
                row_height = 0
            glyph.x, glyph.y = x, y
            x += glyph.width
            used = max(used, x)
            row_height = max(row_height, glyph.height)
        if y + row_height <= _MAX_EDGE:
            return used, max(1, y + row_height)
    raise ValueError(f"字形无法放入单页 {_MAX_EDGE}×{_MAX_EDGE} 图集，请减少字符或降低字号")


def _write_fnt(path: Path, family: str, font: ImageFont.FreeTypeFont, glyphs: list[_Glyph],
               size: tuple[int, int], stroke: int, style: int) -> None:
    """写入通用文本 BMFont，保留基线与字形独立步进，透明外扩不改变字距。"""
    ascent, descent = font.getmetrics()
    base = max(ascent + stroke + _PAD, max(-g.top for g in glyphs))
    below = max(descent + stroke + _PAD, max(g.top + g.height for g in glyphs))
    lines = [
        f'info face="{family}" size={font.size} bold={style & 1} italic={(style >> 1) & 1} '
        f'charset="" unicode=1 stretchH=100 smooth=1 aa=1 '
        f'padding={_PAD},{_PAD},{_PAD},{_PAD} spacing=0,0 outline={stroke}',
        f"common lineHeight={base + below} base={base} scaleW={size[0]} scaleH={size[1]} "
        f"pages=1 packed=0 alphaChnl={2 if stroke else 0} redChnl=0 greenChnl=0 blueChnl=0",
        'page id=0 file="font.png"',
        f"chars count={len(glyphs)}",
    ]
    for g in glyphs:
        lines.append(
            f"char id={ord(g.text)} x={g.x} y={g.y} width={g.width} height={g.height} "
            f"xoffset={g.left} yoffset={base + g.top} xadvance={g.advance} page=0 chnl=15"
        )
    lines.append("kernings count=0")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def _raster(source: Path, directory: Path, spec: dict, text: str, family: str, style: int) -> dict:
    """按字符绘制单页图集，或将完整标题一次排版并输出透明 PNG。"""
    size = spec.get("sizePx")
    if type(size) is not int or not 1 <= size <= 512:
        raise ValueError("sizePx 必须是 1 到 512 的整数")
    paint = _paint(spec)
    stroke = paint["stroke_width"]
    font = ImageFont.truetype(source, size)
    if spec["mode"] == "bitmap":
        family = spec["id"]
        glyphs = [_measure(font, char, stroke) for char in sorted(set(text))]
        width, height = _pack(glyphs)
        _write_fnt(directory / "font.fnt", family, font, glyphs, (width, height), stroke, style)
        output = directory / "font.png"
    else:
        if not text.strip() or text.splitlines() != [text]:
            raise ValueError("标题必须是非空单行文本")
        glyph = _measure(font, text, stroke)
        glyphs = [glyph]
        width, height = glyph.width, glyph.height
        output = directory / "title.png"

    image = Image.new("RGBA", (width, height))
    draw = ImageDraw.Draw(image)
    for g in glyphs:
        if g.width:
            draw.text((g.x - g.left, g.y - g.top), g.text, font=font, anchor="ls", **paint)
    image.save(output)
    return {"family": family, "width": width, "height": height, "textureBytes": width * height * 4}


def produce(source: Path, directory: Path, spec: dict, text: str) -> dict:
    """核对源字体覆盖，再生产指定类型的资产并返回可序列化的资源信息。"""
    suffix = source.suffix.lower()
    with source.open("rb") as stream:
        signature = stream.read(4)
    # 在解析前拒绝字体集合和重命名的压缩容器，避免选择错误的字面。
    if (suffix, signature) not in {(".ttf", b"\x00\x01\x00\x00"), (".otf", b"OTTO")}:
        raise ValueError("只支持独立 TTF 或 OTF 字体，文件头必须与扩展名相符")
    mode = spec["mode"]
    if not text and mode != "full":
        raise ValueError("待生产的字符集不能为空")
    try:
        with TTFont(source, recalcTimestamp=False) as font:
            family = _check_font(font, suffix, text)
            if mode in ("bitmap", "image"):
                return _raster(source, directory, spec, text, family, font["head"].macStyle)
            target = directory / ("font" + suffix)
            if mode == "subset":
                family = _subset(font, source, target, spec["id"], text, spec.get("weight"))
            elif mode == "full":
                shutil.copyfile(source, target)
            else:
                raise ValueError(f"不支持的字体生产模式：{mode}")
        # 从磁盘重新解析，防止序列化时的字符或名称丢失被内存中的对象掩盖。
        with TTFont(target) as saved:
            if _check_font(saved, suffix, text) != family:
                raise ValueError("输出字体家族名与预期不符")
    except TTLibError as error:
        raise ValueError(f"字体解析或写入失败：{error}") from error
    return {"family": family, "textureBytes": 0}
