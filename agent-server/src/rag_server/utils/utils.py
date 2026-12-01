import logging
import re

from langchain_text_splitters import MarkdownHeaderTextSplitter, RecursiveCharacterTextSplitter
from markdownify import markdownify as md

# 和 Nest 的校验保持同一范围。界面上的最大块大小也是这一个区间。
MIN_CHUNK_SIZE = 100
MAX_CHUNK_SIZE = 4000
DEFAULT_CHUNK_SIZE = 1024


def doc_split(
    content: str,
    file_name: str,
    file_suffix: str = "",
    chunk_method: str = "",
    chunk_separator: str = "",
    chunk_size: int = DEFAULT_CHUNK_SIZE,
) -> list[str]:
    """按调用方指定的方式切文本。

    CHAR：先按分隔符切，超长再按空行、换行、空格切开。
    HEADING：先按 Markdown 的 # / ## / ### 切，超长的那一段再按字符切开。
    没传方式时，txt 用字符，其余用标题。
    切完后给每一块加上文件名；按标题切时，再加这一块有值的一二三级标题。
    入库和预览都走这里，所以两边看到的分块一致。
    单片长度限制的是正文。文件名和标题加在后面，整块可能略长于设置的字数。
    """
    suffix = (file_suffix or _suffix(file_name)).lower()
    method = _method(chunk_method, suffix)
    size = _chunk_size(chunk_size)
    text = content.replace("\ufeff", "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        raise ValueError("没有可切分的文本")
    try:
        if method == "CHAR":
            pieces = [(item, {}) for item in _split_char(text, chunk_separator, size)]
        else:
            pieces = _split_heading(text, size)
    except ValueError:
        raise
    except Exception as exc:
        logging.exception("split failed | file=%s suffix=%s method=%s", file_name, suffix, method)
        raise ValueError("切分失败") from exc
    chunks = [
        _with_context(body, file_name, headings)
        for body, headings in pieces
        if body and body.strip()
    ]
    if not chunks:
        raise ValueError("没有可切分的文本")
    if len(chunks) > 2000:
        raise ValueError("分片超过 2000，请增大单片字符数后重试")
    logging.info("split file=%s method=%s chunks=%s", file_name, method, len(chunks))
    return chunks


def _method(chunk_method: str, file_suffix: str) -> str:
    method = chunk_method.strip().upper()
    # 旧数据里的 FIXED 是按长度硬切。现在并进字符切分，分隔符仍用空行。
    if method == "FIXED":
        return "CHAR"
    if method in {"CHAR", "HEADING"}:
        return method
    return "CHAR" if file_suffix == "txt" else "HEADING"


def _chunk_size(chunk_size: int) -> int:
    if chunk_size < MIN_CHUNK_SIZE or chunk_size > MAX_CHUNK_SIZE:
        raise ValueError("单片最大字符数需在 100 到 4000 之间")
    return chunk_size


def _split_char(content: str, separator: str, chunk_size: int) -> list[str]:
    primary = _decode_separator(separator) or "\n\n"
    separators: list[str] = []
    for item in (primary, "\n\n", "\n", " ", ""):
        if item not in separators:
            separators.append(item)
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=0,
        separators=separators,
    )
    return splitter.split_text(content)


def _split_heading(content: str, chunk_size: int) -> list[tuple[str, dict[str, str]]]:
    """按标题切开。返回正文，以及这一段当时的 h1、h2、h3。超长子块沿用同一组标题。"""
    splitter = MarkdownHeaderTextSplitter(
        headers_to_split_on=[("#", "h1"), ("##", "h2"), ("###", "h3")],
        # 不保留标题，只保留正文, 因为标题会在后面手动加上
        strip_headers=True,
    )
    docs = splitter.split_text(content)
    fallback = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=0,
        separators=["\n\n", "\n", " ", ""],
    )
    chunks: list[tuple[str, dict[str, str]]] = []
    for doc in docs or []:
        headings = _headings_of(getattr(doc, "metadata", None))
        piece = doc.page_content
        if len(piece) <= chunk_size:
            chunks.append((piece, headings))
            continue
        chunks.extend((part, headings) for part in fallback.split_text(piece))
    if chunks:
        return chunks
    return [(content, {})]


def _headings_of(metadata: object) -> dict[str, str]:
    """只留下非空的一二三级标题。按字符切分时没有这组信息。"""
    if not isinstance(metadata, dict):
        return {}
    headings: dict[str, str] = {}
    for key in ("h1", "h2", "h3"):
        value = metadata.get(key)
        if isinstance(value, str) and value.strip():
            headings[key] = value.strip()
    return headings


def _with_context(body: str, file_name: str, headings: dict[str, str]) -> str:
    """有内容才写对应的一行。文件名和标题都空时，原样返回正文。"""
    lines: list[str] = []
    name = file_name.strip()
    if name:
        lines.append(f"文件：{name}")
    for label, key in (("一级标题", "h1"), ("二级标题", "h2"), ("三级标题", "h3")):
        value = headings.get(key, "").strip()
        if value:
            lines.append(f"{label}：{value}")
    text = body.strip()
    if not lines:
        return text
    return "\n".join(lines) + "\n\n" + text


def _decode_separator(value: str) -> str:
    """把界面里的 \\n\\n 还原成真正的换行，和 Nest 保存的切分字符同一套写法。"""
    marker = "\u0000"
    return (
        value.replace("\\\\", marker)
        .replace("\\n", "\n")
        .replace("\\r", "\r")
        .replace("\\t", "\t")
        .replace(marker, "\\")
    )


def _suffix(file_name: str) -> str:
    if "." not in file_name:
        return ""
    return file_name.rsplit(".", 1)[-1].lower()

# ---------------------------------------------------------------------------
# MinerU 不把 header、footer 写进 Markdown。过滤后页眉补到文首，页脚补到文末。
# ---------------------------------------------------------------------------

# 整行都是页码时不补回正文。
_PAGE_NUMBER = re.compile(r"^(?:\d+|第\s*\d+\s*页|page\s*\d+)$", re.IGNORECASE)


def restore_headers_and_footers(markdown: str, content_list: object) -> str:
    """补回被丢掉的页眉和页脚。

    入参 markdown：MinerU 已转好的正文。content_list：同一份结果里的块列表。
    纯页码，以及出现在两个及以上页码上的同一句，整句丢掉。
    返回：页眉在最前、页脚在最后的正文。没有可补的内容时原样返回。
    """
    headers = _kept_edge_lines(content_list, "header")
    footers = _kept_edge_lines(content_list, "footer")
    parts: list[str] = []
    if headers:
        parts.append("\n".join(headers))
    body = (markdown or "").strip()
    if body:
        parts.append(body)
    if footers:
        parts.append("\n".join(footers))
    return "\n\n".join(parts)


def _kept_edge_lines(content_list: object, edge_type: str) -> list[str]:
    """按 content_list 的原顺序收集某一类边缘文字，并去掉页码和跨页重复句。"""
    if not isinstance(content_list, list):
        return []
    rows: list[tuple[str, object]] = []
    for item in content_list:
        if not isinstance(item, dict) or item.get("type") != edge_type:
            continue
        text = item.get("text")
        if not isinstance(text, str):
            continue
        text = text.strip()
        if not text or _PAGE_NUMBER.fullmatch(text):
            continue
        rows.append((text, item.get("page_idx")))
    pages_of: dict[str, set[object]] = {}
    for text, page in rows:
        pages_of.setdefault(text, set()).add(page)
    repeated = {text for text, pages in pages_of.items() if len(pages) >= 2}
    kept: list[str] = []
    seen: set[str] = set()
    for text, _page in rows:
        if text in repeated or text in seen:
            continue
        seen.add(text)
        kept.append(text)
    return kept


# 解决MinerU输出table html的问题，转为md语法
def clean_mineru_tables(raw_md: str) -> str:
    def convert(m):
        html = m.group(0)
        # 清理单元格内的 <p> 标签（MinerU 表格单元格常包 <p>）
        html = re.sub(r'</?p>', '', html)
        # 保留加粗为 Markdown 语法
        html = html.replace('<strong>', '**').replace('</strong>', '**')
        try:
            table_md = md(html, heading_style="ATX")
            table_md = table_md.replace('\\*\\*', '**')
            table_md = table_md.replace('\\*', '*')
            return f"\n{table_md}\n"
        except Exception:
            return html  # 转换失败保底

    return re.sub(r'<table.*?</table>', convert, raw_md, flags=re.S)


# md_result = self.minerU.extract(temp_path, table=True, language="ch")
# md_content = clean_mineru_tables(md_result.markdown)
# print(f"minerU md_content=============: {md_content}")
