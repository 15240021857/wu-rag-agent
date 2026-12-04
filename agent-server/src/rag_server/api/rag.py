import os

from dotenv import load_dotenv
from fastapi import APIRouter, File, Form, Query, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pymilvus.exceptions import MilvusException

from rag_server.agent.kb_agent import AgentAsk, scope_ids
from rag_server.db.milvus.milvus_init import MilvusUnavailableError
from rag_server.services.rag import ChatModelUnavailableError, rag_service
from rag_server.utils.utils import doc_split

load_dotenv()

router = APIRouter()


# 离线向量化入库：接收file来解析，切块，向量化，入库
# 离线入库最小链路：用户上传文档 -> nestjs 存 OSS 对象键 > fastapi /ingestDocFile 接收签名 URL > MinerU 按 URL 拉取，分块，向量化入库 > nestjs 改 document 状态 done
# 在线问答：Nest 鉴权后把近期消息交给 /agent。Agent 调用混合检索工具，再流式回答。旧 /retrieve 仍是一次检索后直接生成。
# 重新切分已解析的文本：Nest 把保存的 Markdown 传过来，不再走 MinerU。
@router.post("/ingestDocFile")
async def add_doc_file(
    name: str = Form(default="document.md"),
    kb_id: str = Form(...),
    doc_id: str = Form(...),
    file_url: str = Form(default=""),
    chunk_method: str = Form(default=""),
    chunk_separator: str = Form(default=""),
    chunk_size: int = Form(default=1024),
    file: UploadFile | None = File(default=None),
):
    if file is None and not file_url:
        raise HTTPException(status_code=400, detail="file or file_url is required")
    try:
        return await rag_service.add_chunk(
            file,
            name,
            kb_id,
            doc_id,
            file_url,
            chunk_method,
            chunk_separator,
            chunk_size,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (MilvusUnavailableError, MilvusException) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/ingestText")
async def ingest_text(
    content: str = Form(...),
    name: str = Form(default="document.md"),
    kb_id: str = Form(...),
    doc_id: str = Form(...),
    chunk_method: str = Form(default="HEADING"),
    chunk_separator: str = Form(default=""),
    chunk_size: int = Form(default=1024),
):
    """用已经解析好的 Markdown 重新切块并写入向量。"""
    try:
        return rag_service.add_text(
            content,
            name,
            kb_id,
            doc_id,
            chunk_method,
            chunk_separator,
            chunk_size,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (MilvusUnavailableError, MilvusException) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/previewChunks")
async def preview_chunks(
    content: str = Form(...),
    name: str = Form(default="document.md"),
    chunk_method: str = Form(default="HEADING"),
    chunk_separator: str = Form(default=""),
    chunk_size: int = Form(default=1024),
):
    """只切块，不入库。上传前预览和调整分段预览都走这里。"""
    try:
        texts = doc_split(content, name, "", chunk_method, chunk_separator, chunk_size)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "chunks": [
            {"index": index, "content": text, "charCount": len(text)}
            for index, text in enumerate(texts, start=1)
        ]
    }

# 根据file或者md_content来获取切块chunks
@router.post("/getDocChunks")
async def get_doc_chunks(
    file: UploadFile = File(default=None),
    content: str = Form(default=None),
):
    contents: str = ""
    content_name: str = ""
    if file:
        # file_type = file.content_type or "text/markdown"
        content_name = file.filename
        data = await file.read()
        contents = data.decode('utf-8-sig')
    elif content:
        contents = content
    else:
        raise HTTPException(status_code=400, detail="No file or content provided")
    split_docs = doc_split(contents, content_name or "document.md", chunk_method="HEADING")
    return {
        "split_docs": split_docs,
    }

# 根据content来进行切分
@router.post("/addDocContent")
async def add_doc_content(
    content: str = Form(...),
    name: str = Form(default="document.md"),
    knowledge_base_id: str = Form(...),
    doc_id: str = Form(default=""),
):
    print(f"content: -----------------------{content}")
    print(f"name: -----------------------{name}")
    docs_chunks = doc_split(content, name, chunk_method="HEADING")
    return {
        "docs_chunks": docs_chunks,
        "knowledge_base_id": knowledge_base_id,
        "doc_id": doc_id,
    }

# 知识库问答 Agent。Nest 已经做过知识库权限校验，这里只按传入的 kb_id 检索。
@router.post("/agent")
async def ask_agent(body: AgentAsk):
    try:
        events = rag_service.agent_stream(
            scope_ids(body.kb_id, body.kb_ids),
            body.system_prompt,
            body.messages,
            body.tools,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (MilvusUnavailableError, ChatModelUnavailableError, MilvusException) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return StreamingResponse(
        events,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# 在线检索。保留给对照，聊天页走 /agent。
@router.post("/retrieve")
async def retrieve(
    query: str = Form(...),
    kb_id: str = Form(...),
    system_prompt: str = Form(default=""),
    doc_id: str = Form(default=""),
):
    try:
        events = rag_service.retrieve_stream(query, kb_id, system_prompt, doc_id)
    except (MilvusUnavailableError, ChatModelUnavailableError, MilvusException) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return StreamingResponse(
        events,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )

# 删除一篇文档在 Milvus 里的向量。Nest 删文档前调用。
@router.delete("/deleteDocVectors")
async def delete_doc_vectors(
    kb_id: str = Query(...),
    doc_id: str = Query(...),
):
    try:
        return rag_service.delete_doc_vectors(kb_id, doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (MilvusUnavailableError, MilvusException) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

# 删除 milvus collection
@router.delete("/dropMilvusCollection")
async def drop_milvus_collection(collection_name: str = Query(...)):
    try:
        return rag_service.drop_milvus_collection(collection_name)
    except (MilvusUnavailableError, MilvusException) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


