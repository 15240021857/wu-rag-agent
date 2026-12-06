import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AgentStatus,
  KnowledgeVisibility,
  MessageReaction,
  MessageRole,
  Prisma,
} from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { rethrowPrisma } from '../../../common/utils/prisma-error.js';
import type { AppConfig } from '../../../config/configuration.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { KnowledgeAccessService } from '../knowledge/knowledge-access.service.js';
import { knowledgeAccessWhere } from '../knowledge-access.js';
import { publishedAgentVisible } from '../agent/agent-access.js';
import {
  ChatOptionsView,
  ChatPayloadDto,
  CitationView,
  ConversationDetailView,
  ConversationSummaryView,
  MessageFeedbackDto,
} from './dto/chat.dto.js';
import { readSse, type IncomingCitation, type SsePiece } from './retrieve.js';
import { publishedToolNames } from './clock-question.js';

/** 智能体绑了知识库，但当前用户一个都看不见时的回答。不调用检索。 */
const EMPTY_KB_ANSWER = '在资料中没有找到相关内容';

const summaryInclude = {
  agent: { select: { name: true } },
  knowledge: { select: { name: true } },
} as const satisfies Prisma.ConversationInclude;

const detailInclude = {
  agent: { select: { name: true, tools: true, publishedTools: true } },
  knowledge: { select: { name: true } },
  messages: { orderBy: { sort: 'asc' as const } },
} as const satisfies Prisma.ConversationInclude;

interface Turn {
  conversationId?: string;
  agentId: string | null;
  /** 对话表上记下的第一个知识库。 */
  knowledgeId: string | null;
  /** 这一轮真正检索的全部知识库。 */
  knowledgeIds: string[];
  systemPrompt: string;
  /** 已发布的工具。调试时用草稿里的工具。 */
  tools: string[];
  /** 编排页调试，不进入员工历史。 */
  debug: boolean;
}

type SummaryRow = Prisma.ConversationGetPayload<{
  include: typeof summaryInclude;
}>;
type DetailRow = Prisma.ConversationGetPayload<{
  include: typeof detailInclude;
}>;

interface StoredMessage {
  role: MessageRole;
  content: string;
  citations?: Prisma.InputJsonValue;
  trace?: Prisma.InputJsonValue;
  /** 只写在本轮新回答上。更早的回答从库里原样带回。 */
  elapsedMs?: number;
  totalTokens?: number;
  firstTokenMs?: number;
}

interface PriorMessage {
  role: MessageRole;
  content: string;
  citations: Prisma.JsonValue | null;
  trace: Prisma.JsonValue | null;
  createdAt: Date;
  elapsedMs: number | null;
  totalTokens: number | null;
  firstTokenMs: number | null;
  reaction: MessageReaction | null;
  feedback: string | null;
}

/** 模型这一轮回报的用量。没有的字段不落库。 */
interface TurnUsage {
  elapsedMs?: number;
  totalTokens?: number;
  firstTokenMs?: number;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: KnowledgeAccessService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  /** 问答页可选的已发布智能体，以及本企业默认项。 */
  async options(user: AuthUser): Promise<ChatOptionsView> {
    const [company, agents] = await Promise.all([
      this.prisma.company.findUnique({
        where: { id: user.companyId },
        select: { defaultAgentId: true },
      }),
      this.prisma.agent.findMany({
        where: {
          companyId: user.companyId,
          status: AgentStatus.PUBLISHED,
          OR: [
            { publishedVisibility: KnowledgeVisibility.PUBLIC },
            { ownerId: user.id },
            { publishedDeptIds: { has: user.deptId } },
            { publishedUserIds: { has: user.id } },
          ],
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const visible = new Set(agents.map((item) => item.id));
    const defaultAgentId = company?.defaultAgentId ?? '';
    return {
      defaultAgentId: visible.has(defaultAgentId) ? defaultAgentId : '',
      agents,
    };
  }

  /** agentId 有值时只返回该智能体的历史；不传则是当前用户的全部对话。 */
  async list(
    user: AuthUser,
    agentId?: string,
    debug = false,
  ): Promise<ConversationSummaryView[]> {
    const rows = await this.prisma.conversation.findMany({
      where: {
        userId: user.id,
        debug,
        ...(agentId ? { agentId } : {}),
      },
      include: summaryInclude,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    return this.withSearchedNames(rows);
  }

  async findOne(user: AuthUser, id: string): Promise<ConversationDetailView> {
    const row = await this.prisma.conversation.findFirst({
      where: { id, userId: user.id },
      include: detailInclude,
    });
    if (!row) throw new NotFoundException('对话不存在');
    const [named] = await this.withSearchedNames([row]);
    return {
      ...toDetail(row),
      knowledgeName: named?.knowledgeName ?? '',
    };
  }

  async remove(user: AuthUser, id: string): Promise<null> {
    const removed = await this.prisma.conversation.deleteMany({
      where: { id, userId: user.id },
    });
    if (!removed.count) throw new NotFoundException('对话不存在');
    return null;
  }

  /** 给自己的一条助手回答点赞或点踩。reaction 为空时取消。 */
  async feedback(user: AuthUser, id: string, dto: MessageFeedbackDto) {
    const message = await this.prisma.chatMessage.findFirst({
      where: { id, conversation: { userId: user.id } },
      select: { id: true, role: true },
    });
    if (!message) throw new NotFoundException('消息不存在');
    if (message.role !== MessageRole.assistant) {
      throw new BadRequestException('只能评价助手回答');
    }
    const reaction =
      dto.reaction === MessageReaction.UP || dto.reaction === MessageReaction.DOWN
        ? dto.reaction
        : null;
    const saved = await this.prisma.chatMessage.update({
      where: { id: message.id },
      data: {
        reaction,
        feedback: dto.feedback?.trim() || null,
      },
      select: { id: true, reaction: true, feedback: true },
    });
    return {
      id: saved.id,
      reaction: saved.reaction,
      feedback: saved.feedback ?? '',
    };
  }

  async ask(user: AuthUser, dto: ChatPayloadDto, res: Response): Promise<void> {
    const history = dto.messages.map((message) => ({
      role: message.role,
      content: message.content,
    }));
    const latest = history[history.length - 1];
    if (!latest || latest.role !== MessageRole.user || !latest.content.trim()) {
      throw new BadRequestException('请输入问题');
    }
    const turn = await this.resolveTurn(user, dto);
    if (!turn.knowledgeIds.length && !turn.tools.includes('clock')) {
      this.startSse(res);
      this.writeSse(res, JSON.stringify({ text: EMPTY_KB_ANSWER }));
      await this.finish(res, user, turn, history, EMPTY_KB_ANSWER, [], [], [], {}, '');
      this.endSse(res);
      return;
    }

    const upstream = await this.openAgent(
      turn.knowledgeIds,
      turn.systemPrompt,
      history.slice(-6),
      turn.tools,
    );
    this.startSse(res);

    const reader = upstream.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let answer = '';
    let citations: CitationView[] = [];
    let queries: string[] = [];
    let tools: string[] = [];
    let usage: TurnUsage = {};
    let thinking = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        pending += decoder.decode(value ?? new Uint8Array(), { stream: !done });
        const parsed = readSse(pending);
        pending = parsed.rest;
        const forwarded = await this.forwardPieces(
          res,
          user,
          turn,
          history,
          parsed.pieces,
          answer,
          citations,
          queries,
          tools,
          usage,
          thinking,
        );
        answer = forwarded.answer;
        citations = forwarded.citations;
        queries = forwarded.queries;
        tools = forwarded.tools;
        usage = forwarded.usage;
        thinking = forwarded.thinking;
        if (forwarded.finished) return;
        if (done) break;
      }
      this.writeSse(res, JSON.stringify({ error: '检索未完成' }));
    } catch (error) {
      this.logger.error(error);
      this.writeSse(res, JSON.stringify({ error: '检索服务不可用' }));
    } finally {
      reader.releaseLock();
      this.endSse(res);
    }
  }

  /**
   * 新对话用请求里的智能体。已有对话只用创建时记下的智能体，请求里的 agentId 忽略。
   * 旧对话没有智能体时，继续用当时保存的知识库和提示词。
   */
  private async resolveTurn(user: AuthUser, dto: ChatPayloadDto): Promise<Turn> {
    if (dto.debug) return this.debugTurn(user, dto);
    if (dto.conversationId) {
      const existing = await this.prisma.conversation.findFirst({
        where: { id: dto.conversationId, userId: user.id },
        select: {
          id: true,
          agentId: true,
          knowledgeId: true,
          systemPrompt: true,
          debug: true,
        },
      });
      if (!existing) throw new NotFoundException('对话不存在');
      if (existing.debug) throw new BadRequestException('调试对话请在编排页继续');
      if (!existing.agentId) {
        if (!existing.knowledgeId) throw new BadRequestException('请选择知识库');
        await this.access.requireReadable(
          existing.knowledgeId,
          user,
          '请选择知识库',
          '不能使用该知识库',
        );
        return {
          conversationId: existing.id,
          agentId: null,
          knowledgeId: existing.knowledgeId,
          knowledgeIds: [existing.knowledgeId],
          systemPrompt: existing.systemPrompt,
          tools: ['search_kb'],
          debug: false,
        };
      }
      const live = await this.liveAgent(user, existing.agentId);
      return { conversationId: existing.id, ...live };
    }
    if (!dto.agentId) throw new BadRequestException('请选择智能体');
    return this.liveAgent(user, dto.agentId);
  }

  /** 调试使用已保存的草稿，不要求已发布。记录单独保存，不进员工历史。 */
  private async debugTurn(user: AuthUser, dto: ChatPayloadDto): Promise<Turn> {
    let agentId = dto.agentId;
    let conversationId = dto.conversationId;
    if (conversationId) {
      const existing = await this.prisma.conversation.findFirst({
        where: { id: conversationId, userId: user.id, debug: true },
        select: { id: true, agentId: true },
      });
      if (!existing?.agentId) throw new NotFoundException('调试对话不存在');
      agentId = existing.agentId;
      conversationId = existing.id;
    }
    if (!agentId) throw new BadRequestException('请先保存智能体');
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, companyId: user.companyId },
    });
    if (!agent) throw new NotFoundException('智能体不存在');
    const knowledgeIds = await this.readableKnowledgeIds(user, agent.kbIds);
    return {
      conversationId,
      agentId: agent.id,
      knowledgeId: knowledgeIds[0] ?? null,
      knowledgeIds,
      systemPrompt: agent.prompt,
      tools: publishedToolNames(agent.tools),
      debug: true,
    };
  }

  /** 读取已发布配置。知识库是用户能看见的全部，看不见则本轮不检索。 */
  private async liveAgent(
    user: AuthUser,
    agentId: string,
  ): Promise<Omit<Turn, 'conversationId'>> {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, companyId: user.companyId },
    });
    if (!agent) throw new NotFoundException('智能体不存在');
    if (agent.status !== AgentStatus.PUBLISHED) {
      throw new BadRequestException('该智能体已停用');
    }
    if (!publishedAgentVisible(agent, user)) {
      throw new ForbiddenException('不能使用该智能体');
    }
    const knowledgeIds = await this.readableKnowledgeIds(
      user,
      agent.publishedKbIds,
    );
    return {
      agentId: agent.id,
      knowledgeId: knowledgeIds[0] ?? null,
      knowledgeIds,
      systemPrompt: agent.publishedPrompt ?? '',
      tools: publishedToolNames(agent.publishedTools),
      debug: false,
    };
  }

  /** 按智能体里的顺序，留下当前用户能看的每一个知识库。 */
  private async readableKnowledgeIds(user: AuthUser, kbIds: string[]) {
    if (!kbIds.length) return [];
    const rows = await this.prisma.knowledge.findMany({
      where: { AND: [{ id: { in: kbIds } }, knowledgeAccessWhere(user)] },
      select: { id: true },
    });
    const allowed = new Set(rows.map((item) => item.id));
    return kbIds.filter((id) => allowed.has(id));
  }

  // 把近几轮对话交给知识库 Agent。完整记录仍写在 chat_messages，这里最多带 6 条。
  private async openAgent(
    kbIds: string[],
    systemPrompt: string,
    messages: StoredMessage[],
    tools: string[],
  ): Promise<ReadableStream<Uint8Array>> {
    const base = this.config
      .get('ragBaseUrl', { infer: true })
      .replace(/\/$/, '');
    let response: globalThis.Response;
    try {
      response = await fetch(`${base}/internal/rag/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kb_ids: kbIds,
          system_prompt: systemPrompt,
          tools,
          messages: messages.map((item) => ({
            role: item.role,
            content: item.content,
          })),
        }),
      });
    } catch (error) {
      this.logger.error(error);
      throw new BadGatewayException('检索服务不可用');
    }
    if (!response.ok || !response.body) {
      throw new BadGatewayException('检索服务不可用');
    }
    return response.body;
  }

  private startSse(res: Response) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
  }

  private async forwardPieces(
    res: Response,
    user: AuthUser,
    turn: Turn,
    history: StoredMessage[],
    pieces: SsePiece[],
    answer: string,
    citations: CitationView[],
    queries: string[],
    tools: string[],
    usage: TurnUsage,
    thinking: string,
  ) {
    let next = answer;
    let named = citations;
    let asked = queries;
    let used = tools;
    let spent = usage;
    let thought = thinking;
    for (const piece of pieces) {
      if (piece.kind === 'thinking') {
        thought += piece.text;
        this.writeSse(res, JSON.stringify({ thinking: piece.text }));
        continue;
      }
      if (piece.kind === 'usage') {
        spent = {
          ...spent,
          ...(piece.elapsedMs === undefined ? {} : { elapsedMs: piece.elapsedMs }),
          ...(piece.totalTokens === undefined ? {} : { totalTokens: piece.totalTokens }),
          ...(piece.firstTokenMs === undefined ? {} : { firstTokenMs: piece.firstTokenMs }),
        };
        this.writeSse(res, JSON.stringify({ usage: spent }));
        continue;
      }
      if (piece.kind === 'text') {
        next += piece.text;
        this.writeSse(res, JSON.stringify({ text: piece.text }));
        continue;
      }
      if (piece.kind === 'citations') {
        named = turn.knowledgeIds.length
          ? await this.nameCitations(turn.knowledgeIds, piece.citations)
          : [];
        if (named.length) {
          this.writeSse(res, JSON.stringify({ citations: named }));
        }
        continue;
      }
      if (piece.kind === 'step') {
        if (piece.status === 'start' && piece.query && !asked.includes(piece.query)) {
          asked = [...asked, piece.query];
        }
        if (
          piece.status === 'start' &&
          piece.name === 'clock' &&
          !used.includes('clock')
        ) {
          used = [...used, 'clock'];
        }
        this.writeSse(
          res,
          JSON.stringify({
            step: {
              name: piece.name,
              status: piece.status,
              ...(piece.query ? { query: piece.query } : {}),
              ...(piece.result ? { result: piece.result } : {}),
              ...(piece.kbIds?.length ? { kbIds: piece.kbIds } : {}),
            },
          }),
        );
        continue;
      }
      if (piece.kind === 'error') {
        this.writeSse(res, JSON.stringify({ error: piece.message }));
        return {
          answer: next,
          citations: named,
          queries: asked,
          tools: used,
          usage: spent,
          thinking: thought,
          finished: true,
        };
      }
      await this.finish(res, user, turn, history, next, named, asked, used, spent, thought);
      return {
        answer: next,
        citations: named,
        queries: asked,
        tools: used,
        usage: spent,
        thinking: thought,
        finished: true,
      };
    }
    return {
      answer: next,
      citations: named,
      queries: asked,
      tools: used,
      usage: spent,
      thinking: thought,
      finished: false,
    };
  }

  private async nameCitations(
    knowledgeIds: string[],
    items: IncomingCitation[],
  ): Promise<CitationView[]> {
    const ids = [
      ...new Set(items.map((item) => item.documentId).filter((id) => id.length > 0)),
    ];
    const docs = ids.length
      ? await this.prisma.document.findMany({
          where: { knowledgeId: { in: knowledgeIds }, id: { in: ids } },
          select: { id: true, fileName: true },
        })
      : [];
    const names = new Map(docs.map((doc) => [doc.id, doc.fileName]));
    return items.map((item) => ({
      documentId: item.documentId,
      documentName: names.get(item.documentId) ?? '未命名文档',
      chunkIndex: item.chunkIndex,
      content: item.content,
      ...(item.score === undefined ? {} : { score: item.score }),
    }));
  }

  private async finish(
    res: Response,
    user: AuthUser,
    turn: Turn,
    history: StoredMessage[],
    answer: string,
    citations: CitationView[],
    queries: string[],
    tools: string[],
    usage: TurnUsage,
    thinking: string,
  ) {
    const trace = messageTrace(queries, tools, thinking);
    try {
      const id = await this.persist(user.id, turn, [
        ...history,
        {
          role: MessageRole.assistant,
          content: answer,
          ...(citations.length ? { citations: toCitationJson(citations) } : {}),
          ...(trace ? { trace } : {}),
          ...(usage.elapsedMs === undefined ? {} : { elapsedMs: usage.elapsedMs }),
          ...(usage.totalTokens === undefined ? {} : { totalTokens: usage.totalTokens }),
          ...(usage.firstTokenMs === undefined ? {} : { firstTokenMs: usage.firstTokenMs }),
        },
      ]);
      this.writeSse(res, JSON.stringify({ conversationId: id }));
      this.writeSse(res, '[DONE]');
    } catch (error) {
      this.logger.error(error);
      this.writeSse(res, JSON.stringify({ error: '保存对话失败' }));
    }
  }

  private async persist(
    userId: string,
    turn: Turn,
    history: StoredMessage[],
  ): Promise<string> {
    const previous = turn.conversationId
      ? await this.prisma.chatMessage.findMany({
          where: { conversationId: turn.conversationId },
          orderBy: { sort: 'asc' },
          select: {
            role: true,
            content: true,
            citations: true,
            trace: true,
            createdAt: true,
            elapsedMs: true,
            totalTokens: true,
            firstTokenMs: true,
            reaction: true,
            feedback: true,
          },
        })
      : [];
    const rows = toMessageRows(history, previous);
    try {
      if (turn.conversationId) {
        const saved = await this.prisma.conversation.update({
          where: { id: turn.conversationId },
          data: {
            knowledgeId: turn.knowledgeId,
            knowledgeIds: turn.knowledgeIds,
            systemPrompt: turn.systemPrompt,
            messages: {
              deleteMany: {},
              create: rows,
            },
          },
          select: { id: true },
        });
        return saved.id;
      }
      const saved = await this.prisma.conversation.create({
        data: {
          userId,
          agentId: turn.agentId,
          knowledgeId: turn.knowledgeId,
          knowledgeIds: turn.knowledgeIds,
          title: conversationTitle(history),
          systemPrompt: turn.systemPrompt,
          debug: turn.debug,
          messages: { create: rows },
        },
        select: { id: true },
      });
      return saved.id;
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  private async withSearchedNames<T extends SummaryRow>(rows: T[]) {
    const ids = [...new Set(rows.flatMap((row) => searchedIds(row)))];
    const found = ids.length
      ? ((await this.prisma.knowledge.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        })) ?? [])
      : [];
    const names = new Map(found.map((item) => [item.id, item.name]));
    return rows.map((row) => {
      const summary = toSummary(row);
      const label = searchedIds(row)
        .map((id) => names.get(id))
        .filter((name): name is string => Boolean(name))
        .join('、');
      return label ? { ...summary, knowledgeName: label } : summary;
    });
  }

  private writeSse(res: Response, data: string) {
    if (res.writableEnded) return;
    res.write(`data: ${data}\n\n`);
  }

  private endSse(res: Response) {
    if (res.writableEnded) return;
    res.end();
  }
}

function conversationTitle(history: StoredMessage[]) {
  const firstUser =
    history.find((item) => item.role === MessageRole.user)?.content.trim() ||
    '新对话';
  return firstUser.slice(0, 24);
}

function toMessageRows(
  history: StoredMessage[],
  previous: PriorMessage[],
): Prisma.ChatMessageCreateWithoutConversationInput[] {
  return history.map((message, sort) => {
    const citations = carriedCitations(previous[sort], message);
    const trace = carriedTrace(previous[sort], message);
    const kept = carriedStats(previous[sort], message);
    return {
      role: message.role,
      content: message.content,
      sort,
      ...(citations ? { citations } : {}),
      ...(trace ? { trace } : {}),
      ...kept,
    };
  });
}

function carriedCitations(
  prior: PriorMessage | undefined,
  message: StoredMessage,
): Prisma.InputJsonValue | undefined {
  if (message.citations !== undefined) return message.citations;
  if (!prior || prior.role !== message.role || prior.content !== message.content) {
    return undefined;
  }
  if (!Array.isArray(prior.citations) || !prior.citations.length) return undefined;
  return prior.citations;
}

/** 新回答带上本轮问句。更早的回答按原文对上，把已经存过的问句留住。 */
function carriedTrace(
  prior: PriorMessage | undefined,
  message: StoredMessage,
): Prisma.InputJsonValue | undefined {
  if (message.trace !== undefined) return message.trace;
  if (!prior || prior.role !== message.role || prior.content !== message.content) {
    return undefined;
  }
  const trace = readTrace(prior.trace);
  if (!trace) return undefined;
  return traceBody(trace.queries, trace.tools, trace.thinking);
}

function messageTrace(queries: string[], tools: string[], thinking: string) {
  const text = thinking.trim();
  if (!queries.length && !tools.length && !text) return undefined;
  return traceBody(queries, tools, text);
}

function traceBody(queries: string[], tools: string[] | undefined, thinking: string | undefined) {
  return {
    queries,
    ...(tools?.length ? { tools } : {}),
    ...(thinking ? { thinking } : {}),
  };
}

function toCitationJson(citations: CitationView[]): Prisma.InputJsonValue {
  return citations.map((item) => ({
    documentId: item.documentId,
    documentName: item.documentName,
    chunkIndex: item.chunkIndex,
    content: item.content,
    ...(item.score === undefined ? {} : { score: item.score }),
  }));
}

function searchedIds(row: { knowledgeId: string | null; knowledgeIds?: string[] }) {
  if (row.knowledgeIds?.length) return row.knowledgeIds;
  return row.knowledgeId ? [row.knowledgeId] : [];
}

function toSummaryFields(row: SummaryRow) {
  return {
    id: row.id,
    title: row.title,
    agentId: row.agentId ?? '',
    agentName: row.agent?.name ?? '',
    knowledgeId: row.knowledgeId ?? '',
    knowledgeName: row.knowledge?.name ?? '',
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toSummary(row: SummaryRow): ConversationSummaryView {
  return toSummaryFields(row);
}

function toDetail(row: DetailRow): ConversationDetailView {
  const summary = toSummaryFields(row);
  return {
    ...summary,
    systemPrompt: row.systemPrompt,
    tools: configuredTools(row),
    knowledgeIds: row.knowledgeIds ?? [],
    messages: row.messages.map((message) => {
      const citations = readCitations(message.citations);
      const trace = readTrace(message.trace);
      return {
        id: message.id,
        role: message.role,
        content: message.content,
        ...(citations ? { citations } : {}),
        ...(trace ? { trace } : {}),
        ...(message.createdAt instanceof Date
          ? { createdAt: message.createdAt.toISOString() }
          : {}),
        ...(typeof message.elapsedMs === 'number' ? { elapsedMs: message.elapsedMs } : {}),
        ...(typeof message.totalTokens === 'number'
          ? { totalTokens: message.totalTokens }
          : {}),
        ...(typeof message.firstTokenMs === 'number'
          ? { firstTokenMs: message.firstTokenMs }
          : {}),
        ...(message.reaction ? { reaction: message.reaction } : {}),
        ...(message.feedback ? { feedback: message.feedback } : {}),
      };
    }),
  };
}

/** 对话上挂着的工具。调试看草稿，正式问答看已发布。没有智能体时按检索处理。 */
function configuredTools(row: DetailRow): string[] {
  if (!row.agent) return publishedToolNames(undefined);
  const names = row.debug ? row.agent.tools : row.agent.publishedTools;
  return publishedToolNames(names);
}

/** 重写整段历史时，把已经存过的时间和评价留在原文对得上的那一条上。 */
function carriedStats(prior: PriorMessage | undefined, message: StoredMessage) {
  const same =
    prior !== undefined &&
    prior.role === message.role &&
    prior.content === message.content;
  const elapsedMs = message.elapsedMs ?? (same ? prior?.elapsedMs ?? undefined : undefined);
  const totalTokens = message.totalTokens ?? (same ? prior?.totalTokens ?? undefined : undefined);
  const firstTokenMs =
    message.firstTokenMs ?? (same ? prior?.firstTokenMs ?? undefined : undefined);
  return {
    ...(same && prior?.createdAt instanceof Date ? { createdAt: prior.createdAt } : {}),
    ...(typeof elapsedMs === 'number' ? { elapsedMs } : {}),
    ...(typeof totalTokens === 'number' ? { totalTokens } : {}),
    ...(typeof firstTokenMs === 'number' ? { firstTokenMs } : {}),
    ...(same && prior?.reaction ? { reaction: prior.reaction } : {}),
    ...(same && prior?.feedback ? { feedback: prior.feedback } : {}),
  };
}

function readCitations(
  value: Prisma.JsonValue | null,
): CitationView[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const citations: CitationView[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (
      typeof item.documentId !== 'string' ||
      typeof item.documentName !== 'string' ||
      typeof item.chunkIndex !== 'number' ||
      typeof item.content !== 'string'
    ) {
      continue;
    }
    const score =
      typeof item.score === 'number' && Number.isFinite(item.score)
        ? item.score
        : undefined;
    citations.push({
      documentId: item.documentId,
      documentName: item.documentName,
      chunkIndex: item.chunkIndex,
      content: item.content,
      ...(score === undefined ? {} : { score }),
    });
  }
  return citations.length ? citations : undefined;
}

function readTrace(
  value: Prisma.JsonValue | null,
): { queries: string[]; tools?: string[]; thinking?: string } | undefined {
  if (!isRecord(value)) return undefined;
  const queries = Array.isArray(value.queries)
    ? value.queries.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0,
      )
    : [];
  const tools = Array.isArray(value.tools)
    ? value.tools.filter(
        (item): item is string => item === 'search_kb' || item === 'clock',
      )
    : [];
  const thinking = typeof value.thinking === 'string' ? value.thinking.trim() : '';
  if (!queries.length && !tools.length && !thinking) return undefined;
  return {
    queries,
    ...(tools.length ? { tools } : {}),
    ...(thinking ? { thinking } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
