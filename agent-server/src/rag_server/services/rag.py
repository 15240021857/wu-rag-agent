import asyncio
import json
import logging
import os
import tempfile
import urllib.request
from collections.abc import AsyncIterator

from langchain_core.messages import SystemMessage, HumanMessage
from langchain_openai import ChatOpenAI

from pymilvus import MilvusClient
from rag_server.agent.kb_agent import AgentMessage, stream_kb_agent
from rag_server.core.logging import get_logger
from rag_server.db.milvus.milvus_init import (
    COLLECTION_NAME,
    get_milvus_client,
    reset_milvus_client,
)
from rag_server.rag.search import (
    delete_count_of,
    doc_filter,
    hybrid_search,
    search_knowledge,
)
from rag_server.rag.text import message_chunk_text
from rag_server.utils.utils import clean_mineru_tables, doc_split, restore_headers_and_footers
from mineru import MinerU
from rag_server.settings import settings

log = get_logger(__name__)
class ChatModelUnavailableError(RuntimeError):
    """对话模型客户端无法创建，通常是缺少 API Key 或 Base URL。"""


DEFAULT_SYSTEM_PROMPT = "根据资料回答，资料没有的兜底回答在资料中没找到相关内容，回答里用资料编号标注依据"
# 引用编号规则提示词
CITE_RULE = "若回答依据了某条资料，在对应句末用该资料的编号标注，格式如 [1]。编号必须与资料编号一致，不要编造资料里没有的编号。"


def build_chat_model(model_name: str = "deepseek-flash") -> ChatOpenAI:
    if model_name != "deepseek-flash":
        raise ChatModelUnavailableError(f"unsupported chat model: {model_name}")
    api_key = os.getenv("DEEPSEEK_API_KEY")
    base_url = os.getenv("DEEPSEEK_BASE_URL")
    if not api_key or not base_url:
        raise ChatModelUnavailableError(
            "DEEPSEEK_API_KEY and DEEPSEEK_BASE_URL are required for chat"
        )
    return ChatOpenAI(
        model="deepseek-flash",
        max_retries=2,
        api_key=api_key,
        base_url=base_url,
    )


class RagService:
    def __init__(self, collection_name: str = COLLECTION_NAME) -> None:
        self.collection_name = collection_name
        self.client: MilvusClient | None = None
        self.chat_model: ChatOpenAI | None = None
        self.minerU: MinerU | None = None
    # 获取milvus向量库客户端
    def get_client(self) -> MilvusClient:
        if self.client is None:
            self.client = get_milvus_client()
        return self.client
    # 获取对话主模型
    def get_chat_model(self) -> ChatOpenAI:
        if self.chat_model is None:
            self.chat_model = build_chat_model()
        return self.chat_model
    # 获取minerU实例
    def get_minerU(self) -> MinerU:
        if self.minerU is None:
            api_key=settings.mineru_api_key
            self.minerU = MinerU(api_key)
        return self.minerU

    # 接收文件或 OSS 签名地址，切分，向量化，入库。
    # chunk_method：CHAR 按字符，HEADING 按 Markdown 标题。pdf 等会先转成 Markdown 再用这个方式切。
    async def add_chunk(
        self,
        file,
        name: str,
        kb_id: str,
        doc_id: str,
        file_url: str = "",
        chunk_method: str = "",
        chunk_separator: str = "",
        chunk_size: int = 1024,
    ):
        md_contents, file_suffix = await self._load_file_to_markdown(file, name, file_url)
        return self._insert_chunks(
            md_contents,
            name,
            file_suffix,
            kb_id,
            doc_id,
            chunk_method,
            chunk_separator,
            chunk_size,
        )

    # 已经有解析后的文本时用这个。调整分段不再把 pdf 交给 MinerU。
    def add_text(
        self,
        content: str,
        name: str,
        kb_id: str,
        doc_id: str,
        chunk_method: str = "",
        chunk_separator: str = "",
        chunk_size: int = 1024,
    ):
        return self._insert_chunks(
            content,
            name,
            suffix_of(name),
            kb_id,
            doc_id,
            chunk_method,
            chunk_separator,
            chunk_size,
        )

    def _insert_chunks(
        self,
        content: str,
        name: str,
        file_suffix: str,
        kb_id: str,
        doc_id: str,
        chunk_method: str,
        chunk_separator: str,
        chunk_size: int,
    ):
        texts = doc_split(content, name, file_suffix, chunk_method, chunk_separator, chunk_size)
        chunk_data = [
            {
                "content": text,
                "kb_id": kb_id,
                "doc_id": doc_id,
            }
            for text in texts
        ]
        log.info("insert chunks doc=%s count=%s", doc_id, len(chunk_data))
        client = self.get_client()
        res = client.insert(
            collection_name=self.collection_name,
            data=chunk_data,
        )
        # ids 是 protobuf RepeatedScalarContainer，FastAPI 无法直接序列化
        insert_result = {
            "insert_count": int(res["insert_count"]),
            "ids": [int(pk) for pk in res["ids"]],
            "cost": int(res["cost"]),
        }
        return {
            "code": 200,
            "message": "success",
            "name": name,
            "file_type": file_suffix,
            "content": content,
            "res": insert_result,
            "docs_chunks": chunk_data,
        }

    # 检索-流式。检索和建模型在返回生成器之前完成，失败由调用方转成 503。
    def retrieve_stream(
        self,
        query: str,
        kb_id: str,
        system_prompt: str = "",
        doc_id: str = "",
    ) -> AsyncIterator[str]:
        del doc_id
        print(f"{query} retrieve starting========================")
        messages, citations = self._getRetrieveMessages(query, kb_id, system_prompt)
        model = self.get_chat_model()
        return self._iter_answer_events(messages, model, citations)

    # 遍历流式请求结果，返回流式内容块
    async def _iter_answer_events(
        self,
        messages,
        model: ChatOpenAI,
        citations: list[dict[str, str | int | float]] | None = None,
    ) -> AsyncIterator[str]:
        if citations:
            payload = json.dumps({"citations": citations}, ensure_ascii=False)
            yield f"data: {payload}\n\n"
        try:
            async for chunk in model.astream(messages):
                text = message_chunk_text(chunk.content)
                if not text:
                    continue
                # end="" 不换行，flush=True 立刻刷到终端，否则要等缓冲区满才看得到
                print(text, end="", flush=True)
                # 把片段收成 JSON 字符串。ensure_ascii=False 让中文保持原样，而不是 \uXXXX55
                payload = json.dumps({"text": text}, ensure_ascii=False)
                # yield 把这一小段交给 HTTP 响应，函数先停在这里，下次循环再继续。
                # f"..." 是把变量嵌进字符串。SSE 规定一条事件以 data: 开头，并以一个空行（\n\n）结束，Apifox 靠这个空行切分事件
                yield f"data: {payload}\n\n"
            yield "data: [DONE]\n\n"
        except Exception as exc:
            payload = json.dumps({"error": str(exc)}, ensure_ascii=False)
            yield f"data: {payload}\n\n"
    # 检索
    async def retrieve_invoke(
        self,
        query: str,
        kb_id: str,
        system_prompt: str = "",
        doc_id: int | None = None,
    ):
        del doc_id
        print(f"{query} retrieve starting========================")
        messages, _citations = self._getRetrieveMessages(query, kb_id, system_prompt)
        answer = await self.get_chat_model().ainvoke(messages)
        return {
            "code": 200,
            "message": "success",
            "answer": answer,
        }

    # 知识库问答 Agent。模型通过 search_kb 调用同一份混合检索。
    # 历史消息由调用方传入，这里不使用 checkpointer。
    def agent_stream(
        self,
        kb_ids: list[str],
        system_prompt: str,
        messages: list[AgentMessage],
        tools: list[str] | None = None,
    ) -> AsyncIterator[str]:
        model = self.get_chat_model()
        client = self.get_client()
        collection = self.collection_name

        def search(query: str, knowledge_ids: list[str]):
            return hybrid_search(client, collection, query, knowledge_ids)

        return stream_kb_agent(
            model, search, kb_ids, system_prompt, messages, tools
        )

    # 按知识库 + 文档删除向量。文档还没入库时 delete_count 为 0，也算成功。
    def delete_doc_vectors(self, kb_id: str, doc_id: str) -> dict[str, int]:
        if not kb_id or not doc_id:
            raise ValueError("kb_id and doc_id are required")
        client = self.get_client()
        if not client.has_collection(self.collection_name):
            return {"delete_count": 0}
        result = client.delete(
            collection_name=self.collection_name,
            filter=doc_filter(kb_id, doc_id),
        )
        return {"delete_count": delete_count_of(result)}

    def drop_milvus_collection(self, collection_name: str):
        if not collection_name:
            return {
                "code": 400,
                "message": "collection_name is required",
            }
        client = self.get_client()
        existed = client.has_collection(collection_name)
        if existed:
            client.drop_collection(collection_name)
            if collection_name == COLLECTION_NAME:
                reset_milvus_client()
                self.client = None
        return {
            "collection_name": collection_name,
            "dropped": existed,
        }
    # 旧问答仍是一次检索后直接生成。检索函数和 Agent 共用。
    def _getRetrieveMessages(self, query: str, kb_id: str, system_prompt: str):
        context, citations = search_knowledge(
            self.get_client(),
            self.collection_name,
            query,
            kb_id,
        )
        prompt = system_prompt.strip() or DEFAULT_SYSTEM_PROMPT
        material = context or "（没有检索到资料）"
        messages = [
            SystemMessage(f"{prompt}\n{CITE_RULE}"),
            HumanMessage(f"用户问题：{query}\n\n资料：\n{material}"),
        ]
        return messages, citations
    # 加载文件，转成 md。txt、md 自己解码；pdf、docx、xlsx、csv、ppt 把本地路径或 HTTPS 地址交给 MinerU。
    async def _load_file_to_markdown(self, file, file_name: str, file_url: str = "") -> tuple[str, str]:
        file_suffix = suffix_of(file_name)
        if file_url:
            if file_suffix in ("txt", "md"):
                data = await asyncio.to_thread(download_https, file_url)
                return data.decode("utf-8-sig"), file_suffix
            if file_suffix in ("pdf", "docx", "xlsx", "csv", "ppt"):
                markdown = self.markdown_from_mineru(file_url, file_suffix)
                return markdown, file_suffix
            raise ValueError(f"unsupported file type: {file_suffix}")
        if file is None:
            raise ValueError("file or file_url is required")
        logging.info(f"file=========================================: {file}")
        data = await file.read()
        if file_suffix == "txt":
            return data.decode("utf-8-sig"), file_suffix
        if file_suffix == "md":
            return data.decode("utf-8-sig"), file_suffix
        if file_suffix in ("pdf", "docx", "xlsx", "csv", "ppt"):
            with tempfile.NamedTemporaryFile(delete=False, suffix=f".{file_suffix}") as temp:
                temp.write(data)
                temp_path = temp.name
            try:
                return self.markdown_from_mineru(temp_path, file_suffix), file_suffix
            finally:
                os.remove(temp_path)
        raise ValueError(f"unsupported file type: {file_suffix}")

    def markdown_from_mineru(self, source: str, file_suffix: str) -> str:
        try:
            # source 可以是本地临时文件，也可以是 OSS 签名 URL。扫描版 pdf 必须显式打开 ocr。
            if file_suffix == "pdf":
                md_result = self.get_minerU().extract(source, ocr=True)
            else:
                md_result = self.get_minerU().extract(source)
            markdown = clean_mineru_tables(md_result.markdown or "")
            # 页眉页脚写回全文。返回给 Nest 的 content 带上它们，重切时不必再调 MinerU。
            return restore_headers_and_footers(markdown, md_result.content_list)
        except Exception as exc:
            logging.error(f"minerU error=======: {exc}")
            return ""

rag_service = RagService()


def suffix_of(file_name: str) -> str:
    if "." not in file_name:
        return ""
    return file_name.rsplit(".", 1)[-1].lower()


def download_https(url: str) -> bytes:
    """txt、md 由 Python 自己下载。MinerU 只接收 https 签名地址，这里同样拒绝其它协议。"""
    if not url.startswith("https://"):
        raise ValueError("file_url must be https")
    request = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(request, timeout=60) as response:
        data = response.read(120 * 1024 * 1024 + 1)
    if len(data) > 120 * 1024 * 1024:
        raise ValueError("file too large")
    return data


