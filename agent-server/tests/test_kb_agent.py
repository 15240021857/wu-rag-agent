import asyncio
import json
import threading
from datetime import datetime, timezone

from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage

from rag_server.agent.kb_agent import (
    SEARCH_LIMIT_TEXT,
    AgentMessage,
    SearchLedger,
    current_time_text,
    is_small_talk,
    recent_messages,
    run_search,
    stream_kb_agent,
    trace_config,
)
from rag_server.rag.search import format_sources, hybrid_search, kb_filter, keep_relevant
from pymilvus.exceptions import MilvusException


def test_trace_config_names_kb_and_tools() -> None:
    """知识库 id 和工具名进 metadata，工具名同时进 tags。"""
    config = trace_config(["kb-1", "kb-2"], ["search_kb", "clock"])

    assert config["run_name"] == "kb_agent"
    assert config["tags"] == ["kb-agent", "search_kb", "clock"]
    assert config["metadata"] == {
        "kb_ids": ["kb-1", "kb-2"],
        "tools": ["search_kb", "clock"],
    }


def test_format_sources_keeps_rerank_score() -> None:
    hits = [
        {
            "distance": 0.823456,
            "entity": {"content": "年假按工龄计算", "doc_id": "doc-1"},
        }
    ]
    _, citations = format_sources(hits)

    assert citations[0]["score"] == 0.8235


def test_hybrid_search_uses_rrf_when_milvus_has_no_dashscope_key() -> None:
    class Client:
        def __init__(self) -> None:
            self.rankers: list[str] = []

        def hybrid_search(self, **kwargs):
            ranker = kwargs["ranker"]
            self.rankers.append(ranker.name)
            if ranker.name == "dashscope":
                raise MilvusException(
                    message="missing credentials config or configure the MILVUS_DASHSCOPE_API_KEY environment variable"
                )
            return [[{"distance": 0.04, "entity": {"content": "制度原文", "doc_id": "d1"}}]]

    client = Client()
    hits = hybrid_search(client, "chunks", "现在是什么时间", ["kb1"])

    assert client.rankers == ["dashscope", "rrf"]
    assert hits[0]["entity"]["content"] == "制度原文"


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

    first = run_search("年假", search, ["kb1"], 0, [])
    second = run_search("年假怎么算", search, ["kb1"], first.count, first.citations)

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
        assert kb_id == ["kb1"]
        return [_hit(query, "doc-1")]

    first = run_search("年假", search, ["kb1"], 0, [])
    second = run_search("病假", search, ["kb1"], first.count, first.citations)
    third = run_search("再搜一次", search, ["kb1"], second.count, second.citations)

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

    first = run_search("年假", search, ["kb1"], 0, [])
    second = run_search("年假怎么算", search, ["kb1"], first.count, first.citations)

    assert first.text == "[1]\n年假按工龄计算"
    assert second.text.startswith("[1]")
    assert len(second.citations) == 1
    assert second.count == 2


def test_run_search_numbers_a_different_chunk() -> None:
    batches = iter([_hit("年假按工龄计算", "doc-1"), _hit("病假需要证明", "doc-1")])

    def search(query: str, kb_id: str):
        del query, kb_id
        return [next(batches)]

    first = run_search("年假", search, ["kb1"], 0, [])
    second = run_search("病假", search, ["kb1"], first.count, first.citations)

    assert "[2]" in second.text
    assert [item["documentId"] for item in second.citations] == ["doc-1", "doc-1"]


def test_run_search_keeps_the_same_text_from_another_document() -> None:
    batches = iter([_hit("年假按工龄计算", "doc-1"), _hit("年假按工龄计算", "doc-2")])

    def search(query: str, kb_id: str):
        del query, kb_id
        return [next(batches)]

    first = run_search("年假", search, ["kb1"], 0, [])
    second = run_search("年假", search, ["kb1"], first.count, first.citations)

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
                ["kb1"],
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


def test_ledger_caps_searches_that_start_together() -> None:
    ledger = SearchLedger()
    barrier = threading.Barrier(3)
    seen: list[str] = []

    def search(query: str, kb_ids: list[str]):
        del kb_ids
        seen.append(query)
        return [_hit(query, "doc-1")]

    def worker(query: str) -> None:
        barrier.wait()
        ledger.run(query, search, ["kb1"])

    threads = [threading.Thread(target=worker, args=(query,)) for query in ("甲", "乙", "丙")]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert len(seen) == 2
    assert ledger.count == 2
    assert [item["content"] for item in ledger.citations] == seen
    assert [item["chunkIndex"] for item in ledger.citations] == [0, 1]


def test_parallel_search_calls_in_one_step_do_not_crash() -> None:
    seen: list[str] = []

    def search(query: str, kb_ids: list[str]):
        del kb_ids
        seen.append(query)
        return [_hit(query, "doc-1")]

    model = _ToolModel(
        messages=iter(
            [
                AIMessage(
                    content="",
                    tool_calls=[
                        {
                            "name": "search_kb",
                            "args": {"query": "哪些人有agent项目经历"},
                            "id": "c1",
                            "type": "tool_call",
                        },
                        {
                            "name": "search_kb",
                            "args": {"query": "员工的agent项目经历"},
                            "id": "c2",
                            "type": "tool_call",
                        },
                        {
                            "name": "search_kb",
                            "args": {"query": "再查一次项目经历"},
                            "id": "c3",
                            "type": "tool_call",
                        },
                    ],
                ),
                AIMessage(content="根据资料，有两人有 agent 项目经历 [1][2]。"),
            ]
        )
    )

    lines = asyncio.run(
        _collect(model, search, "哪些人有agent项目经历", ["search_kb"])
    )
    payloads = _payloads(lines)
    citations = [item["citations"] for item in payloads if "citations" in item]

    assert len(seen) == 2
    assert not any("error" in item for item in payloads)
    assert len(citations[-1]) == 2
    assert [item["chunkIndex"] for item in citations[-1]] == [0, 1]
    assert any(item.get("text") == "根据资料，有两人有 agent 项目经历 [1][2]。" for item in payloads)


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


def test_kb_filter_includes_every_allowed_library() -> None:
    assert kb_filter(["kb1", "kb2"]) == 'kb_id in ["kb1", "kb2"]'


def test_current_time_text_uses_beijing_offset() -> None:
    moment = datetime(2026, 12, 4, 8, 12, tzinfo=timezone.utc)

    assert current_time_text(moment) == "2026-12-04 16:12:00 星期五（北京时间）"


def _payloads(lines: list[str]) -> list[dict]:
    found = []
    for line in lines:
        if line.startswith("data: ") and not line.startswith("data: [DONE]"):
            found.append(json.loads(line.removeprefix("data: ").strip()))
    return found


def test_clock_question_calls_clock_and_does_not_search() -> None:
    def search(query: str, kb_ids: list[str]):
        del query, kb_ids
        raise AssertionError("should not search")

    model = _ToolModel(
        messages=iter(
            [
                AIMessage(
                    content="",
                    tool_calls=[{"name": "clock", "args": {}, "id": "t1", "type": "tool_call"}],
                ),
                AIMessage(content="现在是北京时间。"),
            ]
        )
    )

    lines = asyncio.run(
        _collect(
            model,
            search,
            "现在是什么时间",
            ["search_kb", "clock"],
        )
    )
    payloads = _payloads(lines)

    assert any(item.get("text") == "现在是北京时间。" for item in payloads)
    assert any(item.get("step", {}).get("name") == "clock" for item in payloads)
    assert any(isinstance(item.get("usage", {}).get("elapsedMs"), int) for item in payloads)
    assert not any("error" in item for item in payloads)


def test_time_question_can_answer_without_a_forced_search() -> None:
    def search(query: str, kb_ids: list[str]):
        del query, kb_ids
        raise AssertionError("should not search")

    model = _ToolModel(messages=iter([AIMessage(content="我没有调用工具。")]))
    lines = asyncio.run(_collect(model, search, "现在是什么时间", ["search_kb", "clock"]))

    assert any(item.get("text") == "我没有调用工具。" for item in _payloads(lines))


def test_search_still_runs_when_the_model_asks_for_it() -> None:
    seen: list[str] = []

    def search(query: str, kb_ids: list[str]):
        del kb_ids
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
                            "args": {"query": "现在是什么时间"},
                            "id": "s1",
                            "type": "tool_call",
                        }
                    ],
                ),
                AIMessage(content="按资料回答。"),
            ]
        )
    )
    lines = asyncio.run(_collect(model, search, "现在是什么时间", ["search_kb", "clock"]))

    assert seen == ["现在是什么时间"]
    assert any(item.get("text") == "按资料回答。" for item in _payloads(lines))


async def _collect(model, search, question: str, tools: list[str]) -> list[str]:
    return [
        line
        async for line in stream_kb_agent(
            model,
            search,
            ["kb1"],
            "",
            [AgentMessage(role="user", content=question)],
            tools,
        )
    ]
