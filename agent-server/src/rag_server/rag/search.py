"""混合检索和重排。返回资料原文和引用，不生成回答。"""

from pymilvus import AnnSearchRequest, Function, FunctionType, MilvusClient
from pymilvus.exceptions import MilvusException

from rag_server.core.logging import get_logger

log = get_logger(__name__)

# ---------------------------------------------------------------------------
# 过滤表达式
# ---------------------------------------------------------------------------


def milvus_quote(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def kb_filter(kb_ids: list[str]) -> str:
    """一次检索可以覆盖多个知识库。只有一个时仍用等号，方便看过滤条件。"""
    if len(kb_ids) == 1:
        return f"kb_id == {milvus_quote(kb_ids[0])}"
    inner = ", ".join(milvus_quote(item) for item in kb_ids)
    return f"kb_id in [{inner}]"


def doc_filter(kb_id: str, doc_id: str) -> str:
    return f"kb_id == {milvus_quote(kb_id)} and doc_id == {milvus_quote(doc_id)}"


def delete_count_of(result: object) -> int:
    if isinstance(result, dict):
        raw = result.get("delete_count", result.get("delete_cnt", 0))
    else:
        raw = getattr(result, "delete_count", getattr(result, "delete_cnt", 0))
    return int(raw or 0)


# ---------------------------------------------------------------------------
# 召回和重排
# gte-rerank-v2 的相关度写在命中的 distance 里，越大越相关，不是几何距离。
# ---------------------------------------------------------------------------

# 重排后最多留下的条数。多个知识库放在一起比，留 5 条减少漏掉相关片段。
RERANK_LIMIT = 5


# 低于这个相关度的分块不交给模型，也不返回给前端。看真实问答后再调这一个数。
MIN_RERANK_SCORE = 0.3


def dense_request(query_embedding, kb_ids: list[str], limit=10):
    return AnnSearchRequest(
        data=[query_embedding],
        anns_field="dense",
        param={"metric_type": "COSINE"},
        filter=kb_filter(kb_ids),
        limit=limit,
    )


def sparse_request(query_embedding, kb_ids: list[str], limit=10):
    return AnnSearchRequest(
        data=[query_embedding],
        anns_field="sparse",
        param={"metric_type": "BM25"},
        filter=kb_filter(kb_ids),
        limit=limit,
    )


def rrf_ranker():
    return Function(
        name="rrf",
        input_field_names=[],
        function_type=FunctionType.RERANK,
        params={
            "reranker": "rrf",
            "k": 10,
        },
    )


def dashscope_reranker(query: str):
    """把稠密和稀疏两路结果交给千问重排。"""
    return Function(
        name="dashscope",
        input_field_names=["content"],
        function_type=FunctionType.RERANK,
        params={
            "reranker": "model",
            "provider": "ali",
            "model_name": "gte-rerank-v2",
            "queries": [query],
            "max_client_batch_size": 128,
        },
    )


def hit_score(hit: object) -> float | None:
    """读出重排相关度。优先 distance，没有再读 score。读不到返回 None。"""
    if isinstance(hit, dict):
        raw = hit.get("distance")
        if raw is None:
            raw = hit.get("score")
    else:
        raw = getattr(hit, "distance", None)
        if raw is None:
            raw = getattr(hit, "score", None)
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        return None
    return float(raw)


def keep_relevant(hits: list, min_score: float = MIN_RERANK_SCORE) -> list:
    """丢掉相关度低于阈值的命中。读不到分的保留，避免返回结构变化时清空引用。"""
    kept: list = []
    for hit in hits:
        score = hit_score(hit)
        if score is not None and score < min_score:
            continue
        kept.append(hit)
    return kept


def citation_fields(hit: object) -> dict[str, float]:
    """有分才带上 score，保留 4 位小数。"""
    score = hit_score(hit)
    if score is None:
        return {}
    return {"score": round(score, 4)}


def hybrid_search(
    client: MilvusClient,
    collection_name: str,
    query: str,
    kb_ids: list[str],
) -> list:
    """稠密加稀疏召回，再重排。丢掉低相关块，最多留 5 条。

    千问重排要在 Milvus 进程里配置 MILVUS_DASHSCOPE_API_KEY。
    没配时改用 RRF，避免一次问答直接失败。RRF 的分不是 0 到 1 的相关度，不再按 0.3 过滤。
    没有知识库 id 时不请求 Milvus。
    """
    if not kb_ids:
        return []
    try:
        hits = _run_hybrid(client, collection_name, query, kb_ids, dashscope_reranker(query))
        return keep_relevant(hits)
    except MilvusException as exc:
        if not rerank_credentials_missing(exc):
            raise
        log.warning("Milvus 未配置千问重排密钥，本次改用 RRF")
        return _run_hybrid(client, collection_name, query, kb_ids, rrf_ranker())


def rerank_credentials_missing(exc: MilvusException) -> bool:
    text = str(exc)
    return "MILVUS_DASHSCOPE_API_KEY" in text or "missing credentials" in text


def _run_hybrid(client: MilvusClient, collection_name: str, query: str, kb_ids: list[str], ranker: Function) -> list:
    rerank_res = client.hybrid_search(
        collection_name=collection_name,
        reqs=[dense_request(query, kb_ids, 10), sparse_request(query, kb_ids, 10)],
        ranker=ranker,
        limit=RERANK_LIMIT,
        output_fields=["content", "kb_id", "doc_id"],
    )
    hits = rerank_res[0] if rerank_res else []
    if not isinstance(hits, list):
        return []
    return hits


def search_knowledge(
    client: MilvusClient,
    collection_name: str,
    query: str,
    kb_id: str,
) -> tuple[str, list[dict[str, str | int | float]]]:
    """给旧的单次问答用：检索一次并从 1 开始编号。"""
    return format_sources(hybrid_search(client, collection_name, query, [kb_id]))


# ---------------------------------------------------------------------------
# 把命中块整理成模型能引用的资料
# ---------------------------------------------------------------------------


def format_sources(
    hits: object,
    start: int = 1,
) -> tuple[str, list[dict[str, str | int | float]]]:
    """start 是这一批资料的起始编号。同一轮第二次检索会接着上次的编号往下排。"""
    if not isinstance(hits, list):
        return "", []
    blocks: list[str] = []
    citations: list[dict[str, str | int | float]] = []
    for hit in hits:
        entity = hit_entity(hit)
        content = str(entity.get("content") or "").strip()
        if not content:
            continue
        number = start + len(citations)
        citations.append(
            {
                "documentId": str(entity.get("doc_id") or ""),
                "chunkIndex": number - 1,
                "content": content,
                **citation_fields(hit),
            }
        )
        blocks.append(f"[{number}]\n{content}")
    return "\n\n".join(blocks), citations


def hit_entity(hit: object) -> dict[str, object]:
    entity = hit.get("entity") if isinstance(hit, dict) else getattr(hit, "entity", None)
    if isinstance(entity, dict):
        return entity
    return {}
