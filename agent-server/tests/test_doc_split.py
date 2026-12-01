import asyncio

from rag_server.api.rag import preview_chunks
from rag_server.utils.utils import doc_split, restore_headers_and_footers


def body_of(chunk: str) -> str:
    """前缀和正文之间有一个空行。这里取出正文，用来核对长度。"""
    return chunk.split("\n\n", 1)[1]


def test_txt_splits_on_blank_lines_and_respects_size() -> None:
    text = "第一段内容。\n\n" + ("第二段" * 40)
    chunks = doc_split(text, "手册.txt", "txt", "CHAR", "\\n\\n", 100)
    assert chunks[0] == "文件：手册.txt\n\n第一段内容。"
    assert all("一级标题" not in item for item in chunks)
    assert all(len(body_of(item)) <= 100 for item in chunks)
    assert len(chunks) > 1


def test_markdown_keeps_heading_sections() -> None:
    text = "# 总则\n\n说明。\n\n## 差旅\n\n先审批。\n\n## 报销\n\n十日内提交。"
    chunks = doc_split(text, "制度.md", "md", "HEADING", "", 1024)
    assert len(chunks) == 3
    assert chunks[0].startswith("文件：制度.md\n一级标题：总则\n\n# 总则")
    assert chunks[1].startswith("文件：制度.md\n一级标题：总则\n二级标题：差旅\n\n## 差旅")
    assert chunks[2].startswith("文件：制度.md\n一级标题：总则\n二级标题：报销\n\n## 报销")
    assert "三级标题" not in chunks[1]


def test_heading_splits_a_section_that_exceeds_the_limit() -> None:
    text = "# 标题\n\n" + ("句子。" * 40)
    chunks = doc_split(text, "长文.md", "md", "HEADING", "", 100)
    assert len(chunks) > 1
    assert all(item.startswith("文件：长文.md\n一级标题：标题\n") for item in chunks)
    assert all(len(body_of(item)) <= 100 for item in chunks)


def test_blank_file_name_and_missing_heading_levels_are_omitted() -> None:
    chunks = doc_split("# 甲\n\n正文。", "  ", "md", "HEADING", "", 1024)
    assert chunks[0].startswith("一级标题：甲\n\n# 甲")
    assert "文件：" not in chunks[0]
    assert "二级标题" not in chunks[0]


def test_rejects_chunk_size_outside_the_range() -> None:
    try:
        doc_split("你好", "a.md", "md", "HEADING", "", 10)
    except ValueError as exc:
        assert "100" in str(exc)
    else:
        raise AssertionError("expected ValueError")


def test_preview_returns_the_same_chunks_as_doc_split() -> None:
    text = "# 总则\n\n说明。\n\n## 差旅\n\n先审批。"
    direct = doc_split(text, "制度.md", "md", "HEADING", "", 1024)
    preview = asyncio.run(
        preview_chunks(
            content=text,
            name="制度.md",
            chunk_method="HEADING",
            chunk_separator="",
            chunk_size=1024,
        )
    )
    assert [item["content"] for item in preview["chunks"]] == direct
    assert preview["chunks"][0]["charCount"] == len(direct[0])


def test_unique_header_and_footer_land_in_the_end_chunks() -> None:
    content_list = [
        {"type": "header", "text": "封面", "page_idx": 0},
        {"type": "header", "text": "3", "page_idx": 0},
        {"type": "header", "text": "第 2 页", "page_idx": 1},
        {"type": "header", "text": "重复刊头", "page_idx": 0},
        {"type": "header", "text": "重复刊头", "page_idx": 1},
        {"type": "page_number", "text": "不要我", "page_idx": 0},
        {"type": "footer", "text": "落款", "page_idx": 0},
        {"type": "footer", "text": "page 4", "page_idx": 1},
        {"type": "footer", "text": "每页页脚", "page_idx": 0},
        {"type": "footer", "text": "每页页脚", "page_idx": 1},
    ]
    markdown = restore_headers_and_footers(
        "# 甲\n\n甲的正文。\n\n## 乙\n\n乙的正文。",
        content_list,
    )
    assert markdown.startswith("封面\n\n# 甲")
    assert markdown.endswith("落款")
    assert "重复刊头" not in markdown
    assert "每页页脚" not in markdown
    assert "不要我" not in markdown
    assert "第 2 页" not in markdown
    assert "page 4" not in markdown
    chunks = doc_split(markdown, "说明.pdf", "pdf", "HEADING", "", 1024)
    assert "封面" in chunks[0]
    assert "封面" not in "\n".join(chunks[1:])
    assert "落款" in chunks[-1]
    assert "落款" not in "\n".join(chunks[:-1])
