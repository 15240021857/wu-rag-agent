"""知识库问答 Agent。

模型自己决定要不要检索。检索函数由外部传入，方便以后换成别的资料来源。
写操作的人工确认以后挂在对应工具上，不放进检索。
"""

import json
import re
import threading
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Literal

from langchain.agents import AgentState, create_agent
from langchain.tools import ToolRuntime, tool
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langgraph.types import Command
from pydantic import BaseModel, Field
from pymilvus.exceptions import MilvusException

from rag_server.core.logging import get_logger
from rag_server.db.milvus.milvus_init import MilvusUnavailableError
from rag_server.rag.search import citation_fields, hit_entity
from rag_server.rag.text import message_chunk_text

log = get_logger(__name__)


# ---------------------------------------------------------------------------
# 一轮问答的上限和提示词
# 次数、历史条数、系统规则都集中在这里，改行为时先看这一段。
# ---------------------------------------------------------------------------

# 一轮里最多真正查库的次数。第 3 次只回一句上限说明，不再查 Milvus。
MAX_SEARCHES = 2
# 传给模型的近期对话条数。页面上的完整记录仍由 Nest 保存。
MAX_HISTORY = 6

DEFAULT_SYSTEM_PROMPT = """
- 你是企业知识库助手。根据资料回答，资料没有的兜底回答在资料中没找到相关内容
- 回答里用资料编号标注依据
- 回答要言简意赅，兼具准确、温暖、力量
- 如果提问有不明确的地方，要先引导用户补充信息，禁止乱回答，禁止编造信息
- 在查具体某人或某物的文件内容时只返回他的归属文件内容。"""
# 拼在自定义提示词后面，约束模型何时检索、问句怎么写、编号怎么标。
AGENT_RULE = (
    "已挂上的工具由你选择。有专门工具能直接回答时调用那个工具，不要改去检索。"
    "search_kb 只在答案写在文档里时调用。"
    "query 必须是不依赖对话上下文也能检索的完整问句。"
    "问候和闲聊直接回答，不要检索。"
    "同一轮最多检索 2 次。达到上限后根据已有资料回答，资料没有就说明资料中没有相关内容。"
    "引用编号必须使用工具返回的资料编号，格式如 [1]，不要编造编号。"
)
# 事实问题没检索时不再强制补一句「请先调用 search_kb」。用不用工具由模型按说明决定。
SEARCH_LIMIT_TEXT = "已达检索上限，请根据已有资料回答；若资料不足，直接说明资料中没有相关内容。"
# 勾选了当前时间才拼进系统提示。制度里的生效时间、截止时间仍走检索。
CLOCK_RULE = "用户问当前日期或钟点时调用 clock，不要调用 search_kb。clock 只回答现在的时间。"
EMPTY_MATERIAL = "（没有检索到资料）"
# 北京时间。不依赖系统时区，也不要求 Milvus 或模型自己报时。
BEIJING = timezone(timedelta(hours=8))

# 很短的问候、道谢。这类句子直接回答，不查库。
_SMALL_TALK = re.compile(
    r"^(?:你好|您好|嗨|hi|hello|在吗|谢谢|感谢|早上好|晚上好|晚安)(?:啊|呀|!|！|。|\.|\s)*$",
    re.IGNORECASE,
)

# 命中列表。字段由 rag.search 决定，这里原样交给 format_sources。
Hits = list
# 查库函数：(问句, 知识库 id 列表) -> 命中列表。由 services 注入，Agent 不直接连 Milvus。
SearchHits = Callable[[str, list[str]], Hits]


# ---------------------------------------------------------------------------
# 接口入参
# Nest 鉴权后把知识库 id、自定义提示词和近期对话传进来。
# ---------------------------------------------------------------------------


class AgentMessage(BaseModel):
    """一条对话。role 只允许 user 或 assistant，content 是这句话的原文。"""

    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class AgentAsk(BaseModel):
    """一次提问。kb_ids 是这次允许检索的知识库，messages 最后一条必须是用户问题。

    tools 是编排里已发布的工具名。没传时只挂检索，和旧调用保持一致。
    只传 kb_id 时当成只有一个库。
    """

    kb_id: str = ""
    kb_ids: list[str] = Field(default_factory=list)
    system_prompt: str = ""
    messages: list[AgentMessage]
    tools: list[Literal["search_kb", "clock"]] = Field(default_factory=lambda: ["search_kb"])


# ---------------------------------------------------------------------------
# 一次提问的依赖和会变的检索状态
# 知识库和查库函数中途不变。次数和引用放在账本里，不写进图状态。
# 模型可以在同一步同时调用多次 search_kb，图状态每个键一步只能写一次。
# ---------------------------------------------------------------------------

# 一条引用。documentId 是文档 id，chunkIndex 是本轮编号减 1，content 是资料正文。
# score 是 gte-rerank-v2 的相关度，越大越相关；旧引用可以没有这个字段。
Citation = dict[str, str | int | float]


class SearchLedger:
    """本轮已经查库的次数，以及去重后的引用。编号按列表顺序从 1 开始。

    同一步里的多次 search_kb 共用这一份，用锁串行。后一次能看到前一次的编号和次数。
    """

    def __init__(self) -> None:
        self.count = 0
        self.citations: list[Citation] = []
        # 查库、编号、进度通知都在这把锁里，避免并行调用写乱编号。
        self._lock = threading.Lock()

    def run(
        self,
        query: str,
        search: SearchHits,
        kb_ids: list[str],
        on_start: Callable[[str], None] | None = None,
        on_done: Callable[["SearchResult"], None] | None = None,
    ) -> "SearchResult":
        """查一次库。空问句和已达上限不会改次数。

        入参 query、search、kb_ids：交给 run_search。on_start 在真正查库前调用。
        on_done 在锁内调用，用来按顺序把进度推给前端。
        返回：这一次的资料文本、次数和引用。
        """
        with self._lock:
            result = run_search(query, search, kb_ids, self.count, self.citations, on_start)
            if result.ran:
                self.count = result.count
                self.citations = result.citations
            if on_done is not None:
                on_done(result)
            return result


@dataclass
class AskContext:
    """一次提问带进来的依赖。模型看不到。

    kb_ids 是这次允许检索的知识库。search 是外部传入的查库函数。
    ledger 是本轮的检索次数和引用，同一次提问里的工具调用共用这一份。
    """

    kb_ids: list[str]
    search: SearchHits
    ledger: SearchLedger = field(default_factory=SearchLedger)


@dataclass(frozen=True)
class SearchResult:
    """一次 search_kb 的结果。ran 为 False 时没有查库，count 和 citations 保持原样。"""

    text: str
    count: int
    citations: list[Citation]
    ran: bool
    query: str


def _citation_key(document_id: str, content: str) -> tuple[str, str]:
    """同一文档、同一段正文视为同一块。正文先去掉首尾空白。"""
    return document_id, content.strip()


def merge_hits(hits: object, citations: list[Citation]) -> tuple[str, list[Citation]]:
    """把这次命中并进已有引用。相同块沿用原编号，新块接在后面。

    入参 hits：查库返回的命中列表。citations：这一轮已经交给模型的引用。
    返回：给模型的资料文本，以及合并后的完整引用。原列表不会被修改。
    """
    merged = list(citations)
    numbers: dict[tuple[str, str], int] = {}
    for index, item in enumerate(merged):
        key = _citation_key(str(item.get("documentId") or ""), str(item.get("content") or ""))
        numbers[key] = index + 1
    blocks: list[str] = []
    used: set[int] = set()
    if not isinstance(hits, list):
        return "", merged
    for hit in hits:
        entity = hit_entity(hit)
        content = str(entity.get("content") or "").strip()
        if not content:
            continue
        document_id = str(entity.get("doc_id") or "")
        key = _citation_key(document_id, content)
        number = numbers.get(key)
        if number is None:
            number = len(merged) + 1
            # 同一段再次命中时走上面的原编号，这里只在第一次写入分数。
            merged.append(
                {
                    "documentId": document_id,
                    "chunkIndex": number - 1,
                    "content": content,
                    **citation_fields(hit),
                }
            )
            numbers[key] = number
        if number in used:
            continue
        used.add(number)
        blocks.append(f"[{number}]\n{content}")
    return "\n\n".join(blocks), merged


def run_search(
    query: str,
    search: SearchHits,
    kb_ids: list[str],
    count: int,
    citations: list[Citation],
    on_start: Callable[[str], None] | None = None,
) -> SearchResult:
    """执行一次检索。空问句和已达上限不查库。

    入参 query：模型改写后的问句。search、kb_ids 来自这次 context。
    count、citations 是这一轮已经查过的次数和引用。on_start 在真正查库前调用，用来通知前端。
    返回：资料文本、新的次数和引用。没查到时文本是空资料说明，次数仍加 1。
    """
    text = query.strip()
    if not text:
        return SearchResult(
            "query 不能为空。请传入可单独检索的完整问句。",
            count,
            list(citations),
            False,
            "",
        )
    if count >= MAX_SEARCHES:
        return SearchResult(SEARCH_LIMIT_TEXT, count, list(citations), False, "")
    if on_start is not None:
        on_start(text)
    context, merged = merge_hits(search(text, kb_ids), citations)
    return SearchResult(context or EMPTY_MATERIAL, count + 1, merged, True, text)


@tool
def search_kb(query: str, runtime: ToolRuntime[AskContext, AgentState]) -> Command:
    """答案在企业文档里才调用。当前时间、问候不要调用。query 是不依赖上文也能检索的完整问句。"""
    ctx = runtime.context

    def on_start(text: str) -> None:
        runtime.stream_writer(
            {
                "step": {
                    "name": "retrieve",
                    "status": "start",
                    "query": text,
                    "kbIds": list(ctx.kb_ids),
                }
            }
        )

    def on_done(result: SearchResult) -> None:
        # 进度只走自定义流。次数和引用留在账本里，不写进图状态。
        if not result.ran:
            return
        if result.citations:
            runtime.stream_writer(
                {"citations": result.citations, "search_count": result.count}
            )
        runtime.stream_writer(
            {
                "step": {
                    "name": "retrieve",
                    "status": "end",
                    "result": result.text,
                },
                "search_count": result.count,
            }
        )

    result = ctx.ledger.run(query, ctx.search, ctx.kb_ids, on_start, on_done)
    # 只把资料文本交回模型。同一步多次调用时，图状态的 search_count 只能收一个值。
    return Command(
        update={
            "messages": [
                ToolMessage(content=result.text, tool_call_id=runtime.tool_call_id or "")
            ]
        }
    )


@tool
def clock(runtime: ToolRuntime[AskContext, AgentState]) -> str:
    """用户要现在的日期或钟点才调用。制度里的生效时间、截止时间不要调用。"""
    text = current_time_text()
    runtime.stream_writer({"clock_used": True, "step": {"name": "clock", "status": "start"}})
    runtime.stream_writer({"step": {"name": "clock", "status": "end", "result": text}})
    return text


def current_time_text(now: datetime | None = None) -> str:
    """格式化北京时间。不传 now 时取当前时刻，测试可以传入固定时间。"""
    moment = now.astimezone(BEIJING) if now else datetime.now(BEIJING)
    week = "一二三四五六日"[moment.weekday()]
    return moment.strftime(f"%Y-%m-%d %H:%M:%S 星期{week}（北京时间）")


def normalize_tools(tools: list[str] | None) -> list[str]:
    """只保留已实现的工具。空列表或没传时仍只检索，避免旧请求失去查库能力。"""
    if not tools:
        return ["search_kb"]
    chosen = [name for name in ("search_kb", "clock") if name in tools]
    return chosen or ["search_kb"]


# ---------------------------------------------------------------------------
# 把 Nest 传来的消息整理成模型输入
# ---------------------------------------------------------------------------


def is_small_talk(text: str) -> bool:
    """判断是不是一句很短的问候或道谢。是则本轮可以不检索。"""
    compact = text.strip()
    return len(compact) <= 12 and bool(_SMALL_TALK.match(compact))


def recent_messages(messages: list[AgentMessage]) -> list[AgentMessage]:
    """丢掉空白消息，只留最近 MAX_HISTORY 条。入参是 Nest 传来的完整列表。"""
    usable = [item for item in messages if item.content.strip()]
    return usable[-MAX_HISTORY:]


def to_langchain_messages(messages: list[AgentMessage]) -> list[HumanMessage | AIMessage]:
    """把 user / assistant 转成 LangChain 的 HumanMessage / AIMessage。"""
    converted: list[HumanMessage | AIMessage] = []
    for item in recent_messages(messages):
        content = item.content.strip()
        if item.role == "assistant":
            converted.append(AIMessage(content))
        else:
            converted.append(HumanMessage(content))
    return converted


def build_system_prompt(system_prompt: str, tools: list[str] | None = None) -> str:
    """自定义提示词为空时用默认人设，末尾一律拼上检索和引用规则。

    入参 tools：本轮已启用的工具。包含 clock 时才告诉模型可以查当前时间。
    """
    custom = system_prompt.strip() or DEFAULT_SYSTEM_PROMPT
    rules = AGENT_RULE
    if tools and "clock" in tools:
        rules = f"{rules}\n{CLOCK_RULE}"
    return f"{custom}\n{rules}"


# ---------------------------------------------------------------------------
# 流式运行
# 检索步骤、引用和回答都打成 SSE，前端按事件类型分别展示。
# ---------------------------------------------------------------------------


class _RunBox:
    """记下这一轮的检索进度，以及检索前暂存的回答文本。"""

    def __init__(self) -> None:
        # 还没查库时先攒模型吐出的字，避免事实问题没检索就把草稿流给前端。
        self.pending: list[str] = []
        # True 表示暂存文本已经发给前端，后面的字可以直接往外推。
        self.released = False
        # 从自定义事件里记下的次数和引用。用来决定回答能不能发给前端。
        self.search_count = 0
        self.citations: list[Citation] = []
        # 本轮已经调用 clock。有了真实时间后，不再逼模型去检索。
        self.clock_used = False
        # 已经补过一次「请调用 clock」，避免来回推。
        self.clock_nudged = False
        # 这一轮开始的时刻，用来算整轮耗时和首段正文延迟。
        self.started_at = 0.0
        self.first_text_at = 0.0
        # 模型最后一次回报的总 Token。没有就不发给前端。
        self.total_tokens: int | None = None
        # 模型自己的思考，和最终回答分开。没有就不发。
        self.thinking = ""


def _enabled_tools(names: list[str]) -> list:
    """按编排勾选挂上工具。只勾当前时间时不挂检索。"""
    mounted = []
    if "search_kb" in names:
        mounted.append(search_kb)
    if "clock" in names:
        mounted.append(clock)
    return mounted or [search_kb]


def scope_ids(kb_id: str, kb_ids: list[str]) -> list[str]:
    """请求里的知识库列表。只传了旧的单个 id 时，收成一项。"""
    chosen = [item.strip() for item in kb_ids if item.strip()]
    if chosen:
        return chosen
    single = kb_id.strip()
    return [single] if single else []


# ---------------------------------------------------------------------------
# LangSmith 追踪
# 环境变量 LANGSMITH_TRACING=true 时，LangChain 会把这一轮自动送出去。
# 这里只给每轮起名并带上知识库和工具，方便在页面上筛选。追踪关闭时不会往外发。
# ---------------------------------------------------------------------------


def trace_config(kb_ids: list[str], tools: list[str]) -> dict:
    """这一轮交给 LangSmith 的名字、标签和元数据。

    入参 kb_ids：这次允许检索的知识库。tools：本轮已启用的工具名。
    返回：传给 astream 的 config。run_name 固定为 kb_agent。
    """
    return {
        "run_name": "kb_agent",
        "tags": ["kb-agent", *tools],
        "metadata": {
            "kb_ids": list(kb_ids),
            "tools": list(tools),
        },
    }


def stream_kb_agent(
    model,
    search: SearchHits,
    kb_ids: list[str],
    system_prompt: str,
    messages: list[AgentMessage],
    tools: list[str] | None = None,
) -> AsyncIterator[str]:
    """跑知识库 Agent，并把步骤、引用和回答整理成 SSE。

    入参 model：对话模型。search：查库函数。kb_ids、system_prompt、messages 来自 AgentAsk。
    tools：这一轮已启用的工具，全部挂上，由模型选择。
    返回：异步生成器，每一项是一行 `data: ...` 的 SSE 文本。最后一条消息不是用户问题时抛 ValueError。
    """
    history = to_langchain_messages(messages)
    if not history or not isinstance(history[-1], HumanMessage):
        raise ValueError("请输入问题")
    enabled = normalize_tools(tools)
    ctx = AskContext(kb_ids=kb_ids, search=search)
    agent = create_agent(
        model,
        tools=_enabled_tools(enabled),
        system_prompt=build_system_prompt(system_prompt, enabled),
        context_schema=AskContext,
    )
    return _stream_turns(agent, ctx, history, trace_config(kb_ids, enabled))


async def _stream_turns(agent, ctx: AskContext, history: list, config: dict) -> AsyncIterator[str]:
    """跑一轮。模型选了哪个工具就执行哪个，不再按问句强制检索或看时间。

    入参 agent：已挂上本轮工具的 LangChain Agent。ctx：这次请求的查库依赖。
    history：整理后的对话。config：LangSmith 的名字、标签和元数据，追踪关闭时不往外发。
    返回：SSE 文本。Milvus 不可用或其它异常时改为一条 error 事件，不再向外抛。
    """
    box = _RunBox()
    box.started_at = time.perf_counter()
    try:
        async for event in _iter_run(agent, ctx, history, box, config):
            yield event
        if not box.released:
            for text in box.pending:
                yield _sse({"text": text})
        yield _sse(_usage_payload(box))
        yield "data: [DONE]\n\n"
    except (MilvusUnavailableError, MilvusException):
        log.exception("knowledge agent search failed")
        yield _sse({"error": "检索服务不可用"})
    except Exception:
        log.exception("knowledge agent failed")
        yield _sse({"error": "回答生成失败"})


async def _iter_run(
    agent, ctx: AskContext, history: list, box: _RunBox, config: dict
) -> AsyncIterator[str]:
    """消费一轮 astream，转成前端能用的 step、citations、text 事件。

    入参 history：这一轮交给模型的消息。config：传给 astream，让这一轮带上知识库和工具。
    返回：SSE 文本。检索开始前的回答先放进 box.pending，真正查库后再补发出去。
    stream_writer 只出现在 custom 流里，不会进 astream_events。
    """
    box.pending = []
    box.released = False
    # 次数和引用在 ctx.ledger。写进这里会在同一步多次检索时触发 InvalidUpdateError。
    state = {"messages": history}
    async for mode, data in agent.astream(
        state, context=ctx, config=config, stream_mode=["messages", "custom"]
    ):
        if mode == "custom":
            for event in _custom_events(data, box):
                yield event
            continue
        if mode != "messages":
            continue
        if isinstance(data, tuple) and data:
            _remember_usage(data[0], box)
            thought = _reasoning_delta(data)
            if thought:
                box.thinking += thought
                yield _sse({"thinking": thought})
        text = _message_text(data)
        if text and not box.first_text_at:
            box.first_text_at = time.perf_counter()
        if not text:
            continue
        # 还没检索、也还没查到当前时间时先攒着。闲聊或工具完成后再发出。
        if box.search_count == 0 and not box.clock_used:
            box.pending.append(text)
            continue
        if not box.released:
            for earlier in box.pending:
                yield _sse({"text": earlier})
            box.pending.clear()
            box.released = True
        yield _sse({"text": text})


# ---------------------------------------------------------------------------
# 从模型流里取出正文，把工具推来的进度打成 SSE
# ---------------------------------------------------------------------------


def _custom_events(data: object, box: _RunBox) -> list[str]:
    """把 stream_writer 的一条进度译成 SSE。search_count 只留给循环自己，不发给前端。

    入参 data：custom 流里的对象，检索进度是字典。box：用来记下次数和引用。
    返回：要发给前端的 SSE 文本，可能为空。
    """
    if not isinstance(data, dict):
        return []
    if "search_count" in data:
        box.search_count = int(data["search_count"])
    if data.get("clock_used"):
        box.clock_used = True
    events: list[str] = []
    citations = data.get("citations")
    if citations:
        box.citations = list(citations)
        events.append(_sse({"citations": box.citations}))
    step = data.get("step")
    if isinstance(step, dict):
        events.append(_sse({"step": step}))
    return events


def _message_text(data: object) -> str:
    """从 messages 流里取出模型正文。工具调用片段和工具节点的输出不是回答。"""
    if not isinstance(data, tuple) or len(data) != 2:
        return ""
    chunk, meta = data
    if not isinstance(meta, dict) or meta.get("langgraph_node") != "model":
        return ""
    tool_calls = getattr(chunk, "tool_call_chunks", None)
    if tool_calls:
        return ""
    return message_chunk_text(getattr(chunk, "content", ""))


def _reasoning_delta(data: object) -> str:
    """取出模型这一跳的思考。只认模型节点，避免把工具输出当成思考。"""
    if not isinstance(data, tuple) or len(data) != 2:
        return ""
    chunk, meta = data
    if not isinstance(meta, dict) or meta.get("langgraph_node") != "model":
        return ""
    direct = getattr(chunk, "reasoning_content", None)
    if isinstance(direct, str) and direct:
        return direct
    extra = getattr(chunk, "additional_kwargs", None)
    if not isinstance(extra, dict):
        return ""
    raw = extra.get("reasoning_content")
    return raw if isinstance(raw, str) else ""


def _remember_usage(chunk: object, box: _RunBox) -> None:
    """记下模型这一跳回报的总 Token。后面的跳会覆盖前面的。没有就不记。"""
    meta = getattr(chunk, "usage_metadata", None)
    if not isinstance(meta, dict):
        return
    total = meta.get("total_tokens")
    if isinstance(total, int) and total >= 0:
        box.total_tokens = total


def _usage_payload(box: _RunBox) -> dict:
    """整轮耗时，以及测到的首段正文延迟和 Token。单步结果不在这里。"""
    usage: dict = {}
    if box.started_at:
        usage["elapsedMs"] = max(0, int((time.perf_counter() - box.started_at) * 1000))
    if box.started_at and box.first_text_at:
        usage["firstTokenMs"] = max(0, int((box.first_text_at - box.started_at) * 1000))
    if box.total_tokens is not None:
        usage["totalTokens"] = box.total_tokens
    return {"usage": usage}


def _sse(payload: dict) -> str:
    """把一个 JSON 对象打成一条 SSE。中文不转义，前端按 data 行解析。"""
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
