<script setup lang="ts">
import { deleteConversation, fetchChatAgents, fetchConversation, fetchConversations, sendChat } from '@/api/rag'
import ChatAnswer from '@/components/rag/ChatAnswer.vue'
import { clauseBody, leadingHeadings } from '@/components/rag/renderAnswer'
import { buildTraceSpans, TRACE_LABEL, TRACE_LAYER, traceSchema, type TraceSpan } from '@/views/rag/chat/trace'
import type { ChatAgentOption, ChatMessage, Citation, ConversationSummary } from '@/types/rag'
import { formatDateTime } from '@/utils/format'
import { DeleteOutlined, FilePdfOutlined, FileTextOutlined } from '@ant-design/icons-vue'
import { message, Modal } from 'ant-design-vue'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const props = withDefaults(defineProps<{ variant?: 'page' | 'float' }>(), { variant: 'page' })

const route = useRoute()
const router = useRouter()

const agents = ref<ChatAgentOption[]>([])
const defaultAgentId = ref('')
const selectedAgentId = ref('')
const conversations = ref<ConversationSummary[]>([])
const messages = ref<ChatMessage[]>([])
const draft = ref('')
const activeId = ref('')
const asking = ref(false)
const historyLoading = ref(false)
const messageBox = ref<HTMLElement>()
const citeOpen = ref(false)
const activeCite = ref<Citation | null>(null)
const citeNo = ref(0)
const tab = ref<'chat' | 'trace'>('chat')
const traceId = ref('')
const detailTab = ref<'overview' | 'args' | 'result' | 'schema' | 'timing'>('overview')
const systemPrompt = ref('')
const knowledgeName = ref('')

/** 从智能体管理点「问答」会带上 agentId，此时选择器锁定，历史只显示这个智能体。 */
const routeAgentId = computed(() =>
  props.variant === 'page' && typeof route.query.agentId === 'string' ? route.query.agentId : '',
)
/** pick 只是悬浮窗带过来的初始智能体，发出第一条消息前仍可更换。 */
const routePick = computed(() =>
  props.variant === 'page' && typeof route.query.pick === 'string' ? route.query.pick : '',
)
const locked = computed(() => Boolean(activeId.value) || Boolean(routeAgentId.value))
const activeTitle = computed(() => conversations.value.find((item) => item.id === activeId.value)?.title || '新对话')
const agentReady = computed(() => agents.value.some((item) => item.id === selectedAgentId.value))
const citeHeadings = computed(() => leadingHeadings(activeCite.value?.content ?? ''))
const citeText = computed(() => clauseBody(activeCite.value?.content ?? ''))

const emptyText = computed(() => {
  if (!agents.value.length) return '还没有已发布的智能体，请联系管理员'
  if (routeAgentId.value && !agentReady.value) return '该智能体未发布或已停用'
  return '输入问题开始提问，回答会附带引用'
})

const traceSpans = computed(() =>
  buildTraceSpans({
    systemPrompt: systemPrompt.value,
    knowledgeName: knowledgeName.value,
    messages: messages.value,
  }),
)
const selectedSpan = computed(() => traceSpans.value.find((span) => span.id === traceId.value) ?? null)

if (props.variant === 'page') {
  watch(
    () => route.query.agentId,
    async () => {
      activeId.value = ''
      messages.value = []
      systemPrompt.value = ''
      knowledgeName.value = ''
      resetTrace()
      await loadConversations()
      applySelection()
    },
  )
}

watch(tab, (value) => {
  if (value === 'trace' && !traceId.value) {
    traceId.value = traceSpans.value.at(-1)?.id ?? ''
  }
})

async function loadOptions() {
  const options = await fetchChatAgents()
  agents.value = options.agents
  defaultAgentId.value = options.defaultAgentId
}

async function loadConversations() {
  historyLoading.value = true
  try {
    conversations.value = await fetchConversations(routeAgentId.value || undefined)
  } finally {
    historyLoading.value = false
  }
}

/** 自由进入时用企业默认智能体，还可以改。从管理页进入则固定成地址栏里的那个。 */
function applySelection() {
  if (routeAgentId.value) {
    selectedAgentId.value = routeAgentId.value
    return
  }
  if (!activeId.value && agents.value.some((item) => item.id === routePick.value)) {
    selectedAgentId.value = routePick.value
    return
  }
  if (!agents.value.some((item) => item.id === selectedAgentId.value)) {
    selectedAgentId.value = defaultAgentId.value
  }
}

/** 悬浮窗跳到完整问答页：已有对话带上 id 并锁定，还没发送则只带上当前选择。 */
function openTarget() {
  if (activeId.value) return { conversationId: activeId.value }
  if (selectedAgentId.value) return { pick: selectedAgentId.value }
  return {}
}

defineExpose({ openTarget })

async function openConversation(id: string) {
  const detail = await fetchConversation(id)
  activeId.value = detail.id
  selectedAgentId.value = detail.agentId
  systemPrompt.value = detail.systemPrompt
  knowledgeName.value = detail.knowledgeName
  messages.value = detail.messages.map(toViewMessage)
  resetTrace()
  await scrollBottom()
}

function createBlank() {
  activeId.value = ''
  messages.value = []
  draft.value = ''
  systemPrompt.value = ''
  knowledgeName.value = ''
  resetTrace()
  applySelection()
}

function resetTrace() {
  tab.value = 'chat'
  traceId.value = ''
  detailTab.value = 'overview'
}

function toViewMessage(message: ChatMessage): ChatMessage {
  return {
    role: message.role,
    content: message.content,
    citations: message.citations,
    queries: message.trace?.queries,
    trace: message.trace,
  }
}

function openTrace(index: number) {
  tab.value = 'trace'
  const target = traceSpans.value.find((span) => span.id === `${index - 1}-assistant`)
  traceId.value = target?.id ?? traceSpans.value.at(-1)?.id ?? ''
  detailTab.value = 'overview'
}

function pickTrace(span: TraceSpan) {
  traceId.value = span.id
  detailTab.value = 'overview'
}

function closeTrace() {
  traceId.value = ''
}

function showAll() {
  void router.replace({ path: '/agent/chat' })
}

function onPressEnter(event: KeyboardEvent) {
  if (event.shiftKey || event.isComposing) return
  event.preventDefault()
  void send()
}

async function send() {
  const content = draft.value.trim()
  if (!content || asking.value) return
  const legacy = Boolean(activeId.value) && !selectedAgentId.value
  if (!legacy && !agentReady.value) {
    message.warning(agents.value.length ? '请选择已发布的智能体' : '还没有已发布的智能体')
    return
  }
  const history = [
    ...messages.value.map((item) => ({ role: item.role, content: item.content })),
    { role: 'user' as const, content },
  ]
  messages.value = [...messages.value, { role: 'user', content }, { role: 'assistant', content: '' }]
  draft.value = ''
  asking.value = true
  let started = false
  let failedBeforeText = false
  let savedId = ''
  await scrollBottom()
  try {
    await sendChat(
      {
        conversationId: activeId.value || undefined,
        agentId: activeId.value ? undefined : selectedAgentId.value,
        messages: history,
      },
      (event) => {
        if (event.kind === 'step') {
          if (event.status === 'start' && event.name === 'clock') addClock()
          if (event.status === 'start' && event.query) addStep(event.query)
          if (event.status === 'end') setSearching(false)
          void scrollBottom()
          return
        }
        if (event.kind === 'citations') {
          setCitations(event.citations)
          void scrollBottom()
          return
        }
        if (event.kind === 'text') {
          if (event.text) started = true
          appendAnswer(event.text)
          void scrollBottom()
          return
        }
        if (event.kind === 'error') {
          message.error(event.message)
          if (!started) failedBeforeText = true
          return
        }
        if (event.kind === 'conversation') {
          savedId = event.conversationId
          activeId.value = event.conversationId
        }
      },
    )
    if (failedBeforeText) {
      messages.value = messages.value.slice(0, -2)
      draft.value = content
      return
    }
    if (savedId) {
      await loadConversations()
      const detail = await fetchConversation(savedId)
      systemPrompt.value = detail.systemPrompt
      knowledgeName.value = detail.knowledgeName
      const saved = detail.messages.map(toViewMessage)
      messages.value = messages.value.map((item, index) => {
        const next = saved[index]
        if (!next || item.role !== 'assistant') return item
        return {
          ...item,
          queries: next.queries ?? item.queries,
          citations: item.citations ?? next.citations,
          trace: next.trace,
        }
      })
    }
    await scrollBottom()
  } catch {
    if (!started) {
      messages.value = messages.value.slice(0, -2)
      draft.value = content
    }
  } finally {
    asking.value = false
  }
}

function appendAnswer(text: string) {
  const next = messages.value.slice()
  const last = next[next.length - 1]
  if (!last || last.role !== 'assistant') return
  next[next.length - 1] = { ...last, content: last.content + text }
  messages.value = next
}

function addClock() {
  const next = messages.value.slice()
  const last = next[next.length - 1]
  if (!last || last.role !== 'assistant') return
  const steps = last.steps ?? []
  if (steps.includes('clock')) return
  next[next.length - 1] = { ...last, steps: [...steps, 'clock'] }
  messages.value = next
}

function addStep(query: string) {
  const next = messages.value.slice()
  const last = next[next.length - 1]
  if (!last || last.role !== 'assistant') return
  const steps = last.steps ?? []
  const queries = last.queries ?? []
  if (steps.at(-1) === query) return
  next[next.length - 1] = {
    ...last,
    searching: true,
    steps: [...steps, query],
    queries: [...queries, query],
  }
  messages.value = next
}

function setSearching(searching: boolean) {
  const next = messages.value.slice()
  const last = next[next.length - 1]
  if (!last || last.role !== 'assistant') return
  next[next.length - 1] = { ...last, searching }
  messages.value = next
}

function setCitations(citations: Citation[]) {
  const next = messages.value.slice()
  const last = next[next.length - 1]
  if (!last || last.role !== 'assistant') return
  next[next.length - 1] = { ...last, citations }
  messages.value = next
}

function openCite(cite: Citation, index: number) {
  activeCite.value = cite
  citeNo.value = index
  citeOpen.value = true
}

function isPdf(name: string) {
  return name.toLowerCase().endsWith('.pdf')
}

function removeHistory(id: string) {
  const current = conversations.value.find((item) => item.id === id)
  Modal.confirm({
    title: `删除对话「${current?.title ?? ''}」？`,
    okText: '删除',
    okType: 'danger',
    cancelText: '取消',
    onOk: async () => {
      await deleteConversation(id)
      if (activeId.value === id) createBlank()
      await loadConversations()
    },
  })
}

async function scrollBottom() {
  await nextTick()
  const box = messageBox.value
  if (box) box.scrollTop = box.scrollHeight
}

onMounted(async () => {
  await loadOptions()
  await loadConversations()
  const conversationId =
    props.variant === 'page' && typeof route.query.conversationId === 'string'
      ? route.query.conversationId
      : ''
  if (conversationId) {
    await openConversation(conversationId)
    return
  }
  applySelection()
})
</script>

<template>
  <div class="chat-page" :class="{ 'is-float': variant === 'float' }">
    <section class="panel">
      <header class="panel-head">
        <h3>对话历史</h3>
        <a-button type="link" size="small" @click="createBlank">新对话</a-button>
      </header>
      <a-button v-if="routeAgentId" class="show-all" type="link" size="small" @click="showAll">全部历史</a-button>
      <div class="history-list">
        <a-spin :spinning="historyLoading">
          <div
            v-for="item in conversations"
            :key="item.id"
            class="history-item"
            :class="{ 'is-active': item.id === activeId }"
            @click="openConversation(item.id)"
          >
            <div>
              <strong>{{ item.title }}</strong>
              <span>{{ item.agentName || '未绑定智能体' }}</span>
              <em>{{ formatDateTime(item.updatedAt) }}</em>
            </div>
            <a-button type="text" size="small" @click.stop="removeHistory(item.id)">
              <DeleteOutlined />
            </a-button>
          </div>
          <a-empty v-if="!historyLoading && !conversations.length" description="还没有对话" />
        </a-spin>
      </div>
    </section>
    <section class="panel qa">
      <header class="qa-head">
        <span />
        <h3>{{ activeTitle }}</h3>
        <a-select
          v-model:value="selectedAgentId"
          class="agent-select"
          :disabled="locked"
          placeholder="选择智能体"
          :options="agents.map((item) => ({ label: item.name, value: item.id }))"
        />
      </header>
      <div class="qa-tabs">
        <button type="button" :class="{ 'is-on': tab === 'chat' }" @click="tab = 'chat'">对话</button>
        <button type="button" :class="{ 'is-on': tab === 'trace' }" @click="tab = 'trace'">轨迹</button>
      </div>
      <div v-show="tab === 'chat'" ref="messageBox" class="messages">
        <a-empty v-if="!messages.length && !asking" :description="emptyText" />
        <div v-for="(item, index) in messages" :key="`${index}-${item.role}`" class="message" :class="item.role">
          <ChatAnswer
            v-if="item.role === 'assistant'"
            :content="item.content"
            :citations="item.citations"
            :steps="item.steps"
            :searching="item.searching"
            :pending="asking && index === messages.length - 1 && !item.content"
            @open="openCite"
            @trace="openTrace(index)"
          />
          <div v-else class="bubble">{{ item.content }}</div>
        </div>
      </div>
      <div v-show="tab === 'trace'" class="trace-board" :class="{ 'is-empty': !traceSpans.length }">
        <a-empty v-if="!traceSpans.length" description="发出问题后，这里按系统、用户、上下文、工具、助手展开每一轮" />
        <template v-else>
          <aside class="trace-list">
            <template v-for="(span, spanIndex) in traceSpans" :key="span.id">
              <div v-if="spanIndex === 0 || span.turn !== traceSpans[spanIndex - 1]?.turn" class="trace-turn">第 {{ span.turn }} 轮</div>
              <button
                type="button"
                class="trace-item"
                :class="{ 'is-on': span.id === selectedSpan?.id }"
                @click="pickTrace(span)"
              >
                <span class="trace-type" :class="span.type">{{ TRACE_LABEL[span.type] }}</span>
                <span class="trace-item-title">{{ span.title }}</span>
              </button>
            </template>
          </aside>
          <section v-if="selectedSpan" class="trace-detail">
            <header class="trace-detail-head">
              <span class="trace-type" :class="selectedSpan.type">{{ TRACE_LABEL[selectedSpan.type] }}</span>
              <strong>第 {{ selectedSpan.turn }} 轮 · 第 {{ selectedSpan.step }} 步</strong>
              <span class="trace-detail-title">{{ selectedSpan.title }}</span>
              <button type="button" class="trace-close" @click="closeTrace">×</button>
            </header>
            <div class="trace-tabs">
              <button type="button" :class="{ 'is-on': detailTab === 'overview' }" @click="detailTab = 'overview'">概述</button>
              <button type="button" :class="{ 'is-on': detailTab === 'args' }" @click="detailTab = 'args'">参数</button>
              <button type="button" :class="{ 'is-on': detailTab === 'result' }" @click="detailTab = 'result'">结果</button>
              <button type="button" :class="{ 'is-on': detailTab === 'schema' }" @click="detailTab = 'schema'">Schema</button>
              <button type="button" :class="{ 'is-on': detailTab === 'timing' }" @click="detailTab = 'timing'">计时</button>
            </div>
            <div class="trace-pane">
              <dl v-if="detailTab === 'overview'" class="trace-fields">
                <div><dt>层级</dt><dd>{{ TRACE_LAYER[selectedSpan.type] }}</dd></div>
                <div><dt>状态</dt><dd>已完成</dd></div>
                <div v-if="selectedSpan.tool"><dt>调用工具</dt><dd>{{ selectedSpan.tool }}</dd></div>
                <div v-if="selectedSpan.kb"><dt>知识库</dt><dd>{{ selectedSpan.kb }}</dd></div>
              </dl>
              <pre v-else-if="detailTab === 'args'">{{ selectedSpan.args }}</pre>
              <pre v-else-if="detailTab === 'result'">{{ selectedSpan.output }}</pre>
              <pre v-else-if="detailTab === 'schema'">{{ traceSchema(selectedSpan) }}</pre>
              <dl v-else class="trace-fields">
                <div><dt>开始时间</dt><dd>暂无</dd></div>
                <div><dt>时长</dt><dd>暂无</dd></div>
                <div><dt>Token</dt><dd>暂无</dd></div>
              </dl>
            </div>
          </section>
          <section v-else class="trace-detail is-blank">选择左侧一条轨迹</section>
        </template>
      </div>
      <div v-show="tab === 'chat'" class="composer">
        <a-textarea
          v-model:value="draft"
          :rows="3"
          :maxlength="2000"
          placeholder="输入问题，Enter 发送，Shift + Enter 换行"
          @press-enter="onPressEnter"
        />
        <a-button class="send" type="primary" :loading="asking" :disabled="!draft.trim()" @click="send">发送</a-button>
      </div>
    </section>
    <a-drawer v-model:open="citeOpen" title="引用来源" placement="right" :width="560" destroy-on-close>
      <div v-if="activeCite" class="origin">
        <div class="origin-file">
          <span class="file-badge" :class="{ pdf: isPdf(activeCite.documentName) }">
            <FilePdfOutlined v-if="isPdf(activeCite.documentName)" />
            <FileTextOutlined v-else />
          </span>
          <div class="origin-meta">
            <div class="origin-name">
              <span class="origin-no">[{{ citeNo }}]</span>
              <strong>{{ activeCite.documentName }}</strong>
            </div>
            <div v-if="citeHeadings.length" class="crumbs">
              <template v-for="(heading, headingIndex) in citeHeadings" :key="`${heading}-${headingIndex}`">
                <span v-if="headingIndex" class="crumb-sep">/</span>
                <span class="crumb" :class="{ 'is-last': headingIndex === citeHeadings.length - 1 }">{{ heading }}</span>
              </template>
            </div>
          </div>
        </div>
        <article class="origin-text">{{ citeText }}</article>
      </div>
    </a-drawer>
  </div>
</template>

<style scoped lang="less">
.chat-page {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: 12px;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 14px;
  background: #fff;
  border-radius: 8px;

  h3 {
    margin: 0;
    font-size: 15px;
  }
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.show-all {
  align-self: flex-start;
  padding-left: 0;
}

.history-list {
  flex: 1;
  margin-top: 8px;
  overflow: auto;
}

.history-item {
  display: flex;
  gap: 4px;
  align-items: flex-start;
  width: 100%;
  margin-bottom: 8px;
  padding: 8px;
  text-align: left;
  background: #fff;
  border: 1px solid #f0f0f0;
  border-radius: 8px;
  cursor: pointer;

  strong,
  span,
  em {
    display: block;
  }

  strong {
    margin-bottom: 2px;
  }

  span,
  em {
    color: #8b93a7;
    font-size: 12px;
    font-style: normal;
  }

  &.is-active {
    background: #f4f7ff;
    border-color: #d6e2ff;
  }
}

.qa {
  min-width: 0;
  padding: 0;
  overflow: hidden;
  background: #f5f7f6;
}

.qa-head {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  gap: 12px;
  align-items: center;
  padding: 14px 16px 0;

  h3 {
    text-align: center;
  }
}

.agent-select {
  justify-self: end;
  width: 180px;
}

.messages {
  flex: 1;
  min-height: 0;
  padding: 16px;
  overflow: auto;
}

.qa-tabs {
  display: flex;
  gap: 8px;
  padding: 10px 16px 0;

  button {
    padding: 4px 10px;
    color: #5c657a;
    background: transparent;
    border: 0;
    border-radius: 6px;
    cursor: pointer;

    &.is-on {
      color: #3a67e8;
      background: #eef2ff;
    }
  }
}

.trace-board {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(280px, 42%) minmax(0, 1fr);
  min-height: 0;
  overflow: hidden;
  background: #fff;
  border-top: 1px solid #eef0f4;

  &.is-empty {
    display: flex;
    align-items: center;
    justify-content: center;
  }
}

.trace-list {
  min-height: 0;
  padding: 8px 0;
  overflow: auto;
  background: #fafbfc;
  border-right: 1px solid #eef0f4;
}

.trace-turn {
  margin: 10px 12px 4px;
  color: #8b93a7;
  font-size: 12px;
}

.trace-item {
  display: flex;
  gap: 8px;
  align-items: center;
  width: 100%;
  height: 32px;
  padding: 0 12px;
  text-align: left;
  background: transparent;
  border: 0;
  cursor: pointer;

  &:hover {
    background: #f3f5f8;
  }

  &.is-on {
    background: #eef3ff;
  }
}

.trace-type {
  flex: none;
  padding: 0 6px;
  font-size: 12px;
  line-height: 18px;
  border-radius: 4px;

  &.system {
    color: #6d28d9;
    background: #f3e8ff;
  }

  &.user {
    color: #047857;
    background: #e7f8ef;
  }

  &.context {
    color: #1d4ed8;
    background: #e8f1ff;
  }

  &.assistant {
    color: #c2410c;
    background: #fff1e6;
  }

  &.tool {
    color: #7c3aed;
    background: #f3e8ff;
  }
}

.trace-item-title {
  overflow: hidden;
  color: #1f2430;
  font-size: 13px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.trace-detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #fff;

  &.is-blank {
    align-items: center;
    justify-content: center;
    color: #8b93a7;
  }
}

.trace-detail-head {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 12px 14px 0;

  strong {
    flex: none;
    font-size: 13px;
  }
}

.trace-detail-title {
  overflow: hidden;
  color: #5c657a;
  font-size: 13px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.trace-close {
  margin-left: auto;
  padding: 0 4px;
  color: #8b93a7;
  font-size: 18px;
  line-height: 1;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.trace-tabs {
  display: flex;
  gap: 16px;
  padding: 8px 14px 0;
  border-bottom: 1px solid #eef0f4;

  button {
    padding: 6px 0 8px;
    color: #5c657a;
    background: transparent;
    border: 0;
    border-bottom: 2px solid transparent;
    cursor: pointer;

    &.is-on {
      color: #1f2430;
      border-bottom-color: #3a67e8;
    }
  }
}

.trace-pane {
  flex: 1;
  min-height: 0;
  padding: 14px;
  overflow: auto;

  pre {
    margin: 0;
    color: #1f2430;
    font-family: Consolas, 'Courier New', monospace;
    font-size: 13px;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

.trace-fields {
  margin: 0;

  div {
    display: grid;
    grid-template-columns: 72px minmax(0, 1fr);
    gap: 8px;
    margin-bottom: 10px;
  }

  dt {
    color: #8b93a7;
  }

  dd {
    margin: 0;
    color: #1f2430;
  }
}

.message {
  display: flex;
  margin-bottom: 16px;

  &.user {
    justify-content: flex-end;
  }

  &.assistant {
    justify-content: flex-start;
  }
}

.bubble {
  max-width: min(72%, 520px);
  padding: 10px 14px;
  color: #fff;
  white-space: pre-wrap;
  word-break: break-word;
  background: #178f62;
  border-radius: 14px 14px 4px 14px;
  box-shadow: 0 6px 16px rgba(23, 143, 98, 0.16);
}

.composer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
  padding: 12px 16px 16px;
  background: #fff;
  border-top: 1px solid #e8eeea;

  :deep(textarea) {
    padding: 10px 12px;
    border-radius: 10px;
  }
}

.send {
  height: 40px;
  padding: 0 18px;
  border-radius: 8px;

  &:not(:disabled) {
    background: #178f62;
    border-color: #178f62;

    &:hover {
      background: #127a54;
      border-color: #127a54;
    }
  }
}

.origin-file {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  margin-bottom: 18px;
  padding: 14px;
  background: #f7f8fa;
  border-radius: 12px;
}

.file-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  color: #178f62;
  font-size: 18px;
  background: #e8f7f0;
  border-radius: 10px;

  &.pdf {
    color: #e25c4a;
    background: #fff1f0;
  }
}

.origin-meta {
  min-width: 0;
}

.origin-name {
  display: flex;
  gap: 6px;
  align-items: baseline;

  strong {
    color: #1f2430;
    font-size: 15px;
    line-height: 1.5;
    word-break: break-all;
  }
}

.origin-no {
  flex: none;
  color: #14915c;
  font-weight: 600;
}

.crumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-top: 8px;
}

.crumb,
.crumb-sep {
  color: #8b93a7;
  font-size: 12px;
}

.crumb.is-last {
  color: #14915c;
}

.origin-text {
  color: #3d4654;
  font-size: 14px;
  line-height: 1.9;
  white-space: pre-wrap;
  word-break: break-word;
}

.is-float {
  grid-template-columns: 220px minmax(0, 1fr);
}

@media (max-width: 900px) {
  .chat-page {
    grid-template-columns: 1fr;
    height: auto;
    overflow: visible;
  }

  .history-list {
    max-height: 240px;
  }

  .trace-board:not(.is-empty) {
    grid-template-columns: 1fr;
    grid-template-rows: 40% minmax(0, 1fr);
  }

  .trace-list {
    border-right: 0;
    border-bottom: 1px solid #eef0f4;
  }
}
</style>
