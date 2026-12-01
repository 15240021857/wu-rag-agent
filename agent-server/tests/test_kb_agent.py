import asyncio
import json

from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage

from rag_server.agent.kb_agent import (
    SEARCH_LIMIT_TEXT,
    AgentMessage,
    is_small_talk,
    recent_messages,
    run_search,
    stream_kb_agent,
)
from rag_server.rag.search import format_sources, keep_relevant


def test_format_sources_keeps_rerank_score() -> None:
    hits = [
        {
            "distance": 0.823456,
            "entity": {"content": "年假按工龄计算", "doc_id": "doc-1"},
        }
    ]
    _, citations = format_sources(hits)

    assert citations[0]["score"] == 0.8235


def test_keep_relevant_drops_weak_hits() -> None:
    hits = [
        {"distance": 0.82, "entity": {"content": "相关"}},
        {"distance": 0.29, "entity": {"content": "偏弱"}},
        {"distance": 0.3, "entity": {"content": "刚好"}},
        {"entity": {"content": "没分"}},
        {"distance": None, "score": 0.41, "entity": {"content": "备用字段"}},
    ]

    kept = keep_relevant(hits)

    assert [hit["entity"]["content"] for hit in kept] == ["相关", "刚好", "没分", "备用字段"]


def test_run_search_keeps_the_first_score() -> None:
    batches = iter(
        [
            {"distance": 0.9, "entity": {"content": "年假按工龄计算", "doc_id": "doc-1"}},
            {"distance": 0.4, "entity": {"content": "年假按工龄计算", "doc_id": "doc-1"}},
        ]
    )

    def search(query: str, kb_id: str):
        del query, kb_id
        return [next(batches)]

    first = run_search("年假", search, "kb1", 0, [])
    second = run_search("年假怎么算", search, "kb1", first.count, first.citations)

    assert first.citations[0]["score"] == 0.9
    assert second.citations == first.citations


def test_format_sources_continues_numbering() -> None:
    hits = [{"entity": {"content": "年假按工龄计算", "doc_id": "doc-1"}}]
    context, citations = format_sources(hits, start=2)

    assert context.startswith("[2]")
    assert citations == [
        {"documentId": "doc-1", "chunkIndex": 1, "content": "年假按工龄计算"}
    ]


def _hit(content: str, document_id: str) -> dict:
    return {"entity": {"content": content, "doc_id": document_id}}


def test_run_search_stops_after_two_lookups() -> None:
    seen: list[str] = []

    def search(query: str, kb_id: str):
        seen.append(query)
        assert kb_id == "kb1"
        return [_hit(query, "doc-1")]

    first = run_search("年假", search, "kb1", 0, [])
    second = run_search("病假", search, "kb1", first.count, first.citations)
    third = run_search("再搜一次", search, "kb1", second.count, second.citations)

    assert "[1]" in first.text
    assert "[2]" in second.text
    assert third.text == SEARCH_LIMIT_TEXT
    assert third.ran is False
    assert seen == ["年假", "病假"]
    assert len(second.citations) == 2


def test_run_search_reuses_number_for_the_same_chunk() -> None:
    def search(query: str, kb_id: str):
        del query, kb_id
        return [_hit("年假按工龄计算", "doc-1"), _hit("年假按工龄计算", "doc-1")]

    first = run_search("年假", search, "kb1", 0, [])
    second = run_search("年假怎么算", search, "kb1", first.count, first.citations)

    assert first.text == "[1]\n年假按工龄计算"
    assert second.text.startswith("[1]")
    assert len(second.citations) == 1
    assert second.count == 2


def test_run_search_numbers_a_different_chunk() -> None:
    batches = iter([_hit("年假按工龄计算", "doc-1"), _hit("病假需要证明", "doc-1")])

    def search(query: str, kb_id: str):
        del query, kb_id
        return [next(batches)]

    first = run_search("年假", search, "kb1", 0, [])
    second = run_search("病假", search, "kb1", first.count, first.citations)

    assert "[2]" in second.text
    assert [item["documentId"] for item in second.citations] == ["doc-1", "doc-1"]


def test_run_search_keeps_the_same_text_from_another_document() -> None:
    batches = iter([_hit("年假按工龄计算", "doc-1"), _hit("年假按工龄计算", "doc-2")])

    def search(query: str, kb_id: str):
        del query, kb_id
        return [next(batches)]

    first = run_search("年假", search, "kb1", 0, [])
    second = run_search("年假", search, "kb1", first.count, first.citations)

    assert "[2]" in second.text
    assert len(second.citations) == 2


class _ToolModel(GenericFakeChatModel):
    """测试用对话模型。能挂上工具，按给定消息逐条回答。"""

    disable_streaming: bool = True

    def bind_tools(self, tools, **kwargs):
        del tools, kwargs
        return self


def test_stream_keeps_one_citation_when_the_same_chunk_is_found_twice() -> None:
    seen: list[str] = []

    def search(query: str, kb_id: str):
        del kb_id
        seen.append(query)
        return [_hit("年假按工龄计算", "doc-1")]

    model = _ToolModel(
        messages=iter(
            [
                AIMessage(
                    content="",
                    tool_calls=[
                        {
                            "name": "search_kb",
                            "args": {"query": "年假怎么算"},
                            "id": "c1",
                            "type": "tool_call",
                        }
                    ],
                ),
                AIMessage(
                    content="",
                    tool_calls=[
                        {
                            "name": "search_kb",
                            "args": {"query": "年假天数"},
                            "id": "c2",
                            "type": "tool_call",
                        }
                    ],
                ),
                AIMessage(content="答案 [1]"),
            ]
        )
    )

    async def collect() -> list[str]:
        return [
            line
            async for line in stream_kb_agent(
                model,
                search,
                "kb1",
                "",
                [AgentMessage(role="user", content="年假怎么算")],
            )
        ]

    payloads = []
    for line in asyncio.run(collect()):
        if line.startswith("data: ") and not line.startswith("data: [DONE]"):
            payloads.append(json.loads(line.removeprefix("data: ").strip()))
    citations = [item["citations"] for item in payloads if "citations" in item]

    assert seen == ["年假怎么算", "年假天数"]
    assert len(citations) == 2
    assert citations[0] == citations[1]
    assert len(citations[0]) == 1
    assert any(item.get("text") == "答案 [1]" for item in payloads)


def test_small_talk_does_not_include_a_real_question() -> None:
    assert is_small_talk("你好")
    assert is_small_talk("Hello!")
    assert not is_small_talk("年假怎么算")


def test_recent_messages_keeps_the_latest_six() -> None:
    messages = [
        AgentMessage(role="user" if index % 2 == 0 else "assistant", content=str(index))
        for index in range(8)
    ]

    kept = recent_messages(messages)

    assert [item.content for item in kept] == ["2", "3", "4", "5", "6", "7"]
