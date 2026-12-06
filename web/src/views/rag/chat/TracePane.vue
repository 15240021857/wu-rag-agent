<script setup lang="ts">
import { formatElapsed, formatMessageTime } from '@/utils/format'
import { computed, ref, watch } from 'vue'
import { TRACE_LABEL, TRACE_LAYER, toolCatalog, toolSchema, type TraceSpan } from './trace'

const props = defineProps<{
  span: TraceSpan
  /** 这个对话配置里的工具名。系统页用来展示定义。 */
  tools: string[]
}>()

const emit = defineEmits<{ close: [] }>()

const tab = ref('overview')
const openTool = ref('')

watch(
  () => props.span.id,
  () => {
    tab.value = firstTab(props.span.type)
    openTool.value = ''
  },
  { immediate: true },
)

const tabs = computed(() => tabsOf(props.span))
const catalog = computed(() => toolCatalog(props.tools))
const blocks = computed(() => overviewBlocks(props.span))
const pageText = computed(() => pageOf(props.span, tab.value))

function firstTab(type: TraceSpan['type']) {
  if (type === 'system') return 'prompt'
  if (type === 'user' || type === 'context') return 'body'
  return 'overview'
}

function tabsOf(span: TraceSpan) {
  if (span.type === 'system') return [
    { id: 'prompt', label: '系统提示词' },
    { id: 'tools', label: '工具' },
  ]
  if (span.type === 'assistant') {
    const items = [
      { id: 'overview', label: '概述' },
      { id: 'preview', label: '预览' },
      { id: 'raw', label: '原始内容' },
      { id: 'timing', label: '计时' },
    ]
    if (span.thinking) items.splice(1, 0, { id: 'thinking', label: '思考' })
    return items
  }
  if (span.type === 'tool') return [
    { id: 'overview', label: '概述' },
    { id: 'args', label: '参数' },
    { id: 'result', label: '结果' },
    { id: 'schema', label: 'Schema' },
  ]
  return []
}

function overviewBlocks(span: TraceSpan) {
  if (span.type === 'assistant') return assistantBlocks(span)
  if (span.type === 'tool') return toolBlocks(span)
  return []
}

function assistantBlocks(span: TraceSpan) {
  const blocks: OverviewBlock[] = [{ title: '状态', text: '已完成' }]
  if (typeof span.totalTokens === 'number') {
    blocks.push({ title: 'Token', text: `${span.totalTokens} tok` })
  }
  if (span.thinking) {
    blocks.push({ title: '思考', text: span.thinking, tab: 'thinking', clip: true })
  }
  blocks.push({ title: '预览', text: span.output, tab: 'preview', clip: true })
  if (span.toolsUsed?.length) {
    blocks.push({ title: '调用工具', text: span.toolsUsed.join('、') })
  }
  blocks.push({ title: '计时', text: timingText(span), tab: 'timing', clip: true })
  return blocks
}

function toolBlocks(span: TraceSpan) {
  const blocks: OverviewBlock[] = [
    { title: '层级', text: TRACE_LAYER.tool },
    { title: '状态', text: '已完成' },
    { title: '参数', text: span.args, tab: 'args', clip: true },
    { title: '结果', text: span.output, tab: 'result', clip: true },
    { title: 'Schema', text: toolSchema(toolKey(span)), tab: 'schema', clip: true },
  ]
  if (span.kb) blocks.push({ title: '知识库', text: span.kb })
  if (span.kbIds?.length) blocks.push({ title: 'kb_id', text: span.kbIds.join('、') })
  return blocks
}

function pageOf(span: TraceSpan, current: string) {
  if (span.type === 'system' && current === 'prompt') return span.input
  if (span.type === 'user' || span.type === 'context') return span.input
  if (current === 'thinking') return span.thinking ?? ''
  if (current === 'preview' || current === 'raw' || current === 'result') return span.output
  if (current === 'args') return span.args
  if (current === 'schema') return toolSchema(toolKey(span))
  if (current === 'timing') return timingText(span)
  return ''
}

function timingText(span: TraceSpan) {
  const lines: string[] = []
  if (span.startedAt) lines.push(`开始时间  ${formatMessageTime(span.startedAt)}`)
  if (typeof span.elapsedMs === 'number') lines.push(`总时长  ${formatElapsed(span.elapsedMs)}`)
  if (typeof span.firstTokenMs === 'number') {
    lines.push(`首 token 延迟  ${formatElapsed(span.firstTokenMs)}`)
  }
  return lines.join('\n')
}

function toolKey(span: TraceSpan) {
  return span.tool?.startsWith('clock') ? 'clock' : 'search_kb'
}

function toggleTool(name: string) {
  openTool.value = openTool.value === name ? '' : name
}

interface OverviewBlock {
  title: string
  text: string
  tab?: string
  clip?: boolean
}
</script>

<template>
  <section class="trace-detail">
    <header class="trace-detail-head">
      <span class="trace-type" :class="span.type">{{ TRACE_LABEL[span.type] }}</span>
      <strong>第 {{ span.turn }} 轮 · 第 {{ span.step }} 步</strong>
      <span class="trace-detail-title">{{ span.title }}</span>
      <button type="button" class="trace-close" @click="emit('close')">×</button>
    </header>
    <div v-if="tabs.length" class="trace-tabs">
      <button
        v-for="item in tabs"
        :key="item.id"
        type="button"
        :class="{ 'is-on': tab === item.id }"
        @click="tab = item.id"
      >
        {{ item.label }}
      </button>
    </div>
    <div class="trace-pane">
      <template v-if="tab === 'overview'">
        <section v-for="block in blocks" :key="block.title" class="trace-block">
          <header class="trace-block-head">
            <span>{{ block.title }}</span>
            <button v-if="block.tab" type="button" class="trace-jump" @click="tab = block.tab">›</button>
          </header>
          <pre v-if="block.clip" class="is-clip">{{ block.text }}</pre>
          <div v-else class="trace-value">{{ block.text }}</div>
        </section>
      </template>
      <div v-else-if="tab === 'tools'" class="tool-catalog">
        <p v-if="!catalog.length" class="trace-muted">这个对话没有挂工具</p>
        <section v-for="item in catalog" :key="item.name" class="trace-block">
          <header class="trace-block-head">
            <span>{{ item.label }}</span>
            <button type="button" class="trace-jump" @click="toggleTool(item.name)">
              {{ openTool === item.name ? '▾' : '›' }}
            </button>
          </header>
          <pre v-if="openTool === item.name">{{ item.detail }}</pre>
        </section>
      </div>
      <pre v-else>{{ pageText }}</pre>
    </div>
  </section>
</template>

<style scoped lang="less">
.trace-detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #fff;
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

.trace-block {
  margin-bottom: 14px;
}

.trace-block-head {
  display: flex;
  align-items: center;
  margin-bottom: 6px;
  color: #8b93a7;
  font-size: 13px;
}

.trace-jump {
  margin-left: 6px;
  padding: 0 4px;
  color: #3a67e8;
  font-size: 16px;
  line-height: 1;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.is-clip {
  max-height: 8.5em;
  overflow: auto;
}

.trace-value {
  color: #1f2430;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.trace-muted {
  margin: 0;
  color: #8b93a7;
}
</style>
