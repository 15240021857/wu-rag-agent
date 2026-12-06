<script setup lang="ts">
import type { Citation, LiveCall } from '@/types/rag'
import { formatElapsed, formatMessageTime } from '@/utils/format'
import { CopyOutlined, DislikeOutlined, FilePdfOutlined, FileTextOutlined, LikeOutlined } from '@ant-design/icons-vue'
import { message } from 'ant-design-vue'
import { computed, ref } from 'vue'
import MarkdownBody from './MarkdownBody.vue'

const props = defineProps<{
  content: string
  citations?: Citation[]
  calls?: LiveCall[]
  pending?: boolean
  messageId?: string
  createdAt?: string
  elapsedMs?: number
  totalTokens?: number
  reaction?: 'UP' | 'DOWN' | null
}>()

const emit = defineEmits<{
  (event: 'open', citation: Citation, index: number): void
  (event: 'trace'): void
  (event: 'react', reaction: 'UP' | 'DOWN'): void
}>()

const openCallId = ref('')

const elapsedText = computed(() =>
  typeof props.elapsedMs === 'number' ? formatElapsed(props.elapsedMs) : '',
)
const timeText = computed(() => formatMessageTime(props.createdAt ?? ''))

function toggleCall(id: string) {
  openCallId.value = openCallId.value === id ? '' : id
}

function callLabel(call: LiveCall) {
  if (call.status === 'running') return '进行中'
  if (call.status === 'failed') return '失败'
  return '完成'
}

async function copyAnswer() {
  try {
    await navigator.clipboard.writeText(props.content)
    message.success('已复制')
  } catch {
    message.error('复制失败')
  }
}

function isPdf(name: string) {
  return name.toLowerCase().endsWith('.pdf')
}

function onCite(n: number) {
  const cite = props.citations?.[n - 1]
  if (cite) emit('open', cite, n)
}

function onSource(cite: Citation, index: number) {
  emit('open', cite, index)
}

function scoreText(score: number | undefined) {
  if (typeof score !== 'number' || !Number.isFinite(score)) return ''
  return score.toFixed(2)
}
</script>

<template>
  <div class="answer-wrap">
    <div v-if="elapsedText" class="elapsed">{{ elapsedText }}</div>
    <article class="answer-card">
    <div v-if="calls?.length" class="calls">
      <section v-for="call in calls" :key="call.id" class="call" :class="call.status">
        <button type="button" class="call-line" @click="toggleCall(call.id)">
          <span class="call-name">{{ call.name }}</span>
          <span v-if="call.query" class="call-query">{{ call.query }}</span>
          <span class="call-status">{{ callLabel(call) }}</span>
          <span class="call-arrow">{{ openCallId === call.id ? '▾' : '›' }}</span>
        </button>
        <div v-if="openCallId === call.id" class="call-detail">
          <div class="call-label">参数</div>
          <pre>{{ call.args }}</pre>
          <div class="call-label">{{ call.error ? '错误' : '结果' }}</div>
          <pre>{{ call.error || call.result || (call.status === 'running' ? '进行中' : '') }}</pre>
        </div>
      </section>
    </div>
    <p v-if="pending && !content && !calls?.length" class="pending">正在检索知识库…</p>
    <p v-else-if="pending && !content" class="pending">正在组织回答…</p>
    <MarkdownBody v-if="content" :content="content" :cite-count="citations?.length ?? 0" @cite="onCite" />
    <div v-if="citations?.length" class="sources">
      <div class="sources-label">引用来源</div>
      <button
        v-for="(cite, index) in citations"
        :key="`${cite.documentId}-${cite.chunkIndex}-${index}`"
        type="button"
        class="source"
        :title="cite.documentName"
        @click="onSource(cite, index + 1)"
      >
        <span class="source-no">[{{ index + 1 }}]</span>
        <FilePdfOutlined v-if="isPdf(cite.documentName)" class="file-icon pdf" />
        <FileTextOutlined v-else class="file-icon" />
        <span class="source-name">{{ cite.documentName }}</span>
        <span v-if="scoreText(cite.score)" class="source-score">{{ scoreText(cite.score) }}</span>
      </button>
    </div>
    <button v-if="content" type="button" class="trace-link" @click="emit('trace')">查看轨迹</button>
    </article>
    <div v-if="content || messageId" class="answer-bar">
      <button type="button" class="bar-btn" :disabled="!content" @click="copyAnswer">
        <CopyOutlined />
        <span>复制</span>
      </button>
      <button
        type="button"
        class="bar-btn"
        :class="{ 'is-on': reaction === 'UP' }"
        :disabled="!messageId"
        @click="emit('react', 'UP')"
      >
        <LikeOutlined />
      </button>
      <button
        type="button"
        class="bar-btn"
        :class="{ 'is-on': reaction === 'DOWN' }"
        :disabled="!messageId"
        @click="emit('react', 'DOWN')"
      >
        <DislikeOutlined />
      </button>
      <span v-if="typeof totalTokens === 'number'" class="bar-meta">{{ totalTokens }} tok</span>
      <span v-if="timeText" class="bar-meta">{{ timeText }}</span>
    </div>
  </div>
</template>

<style scoped lang="less">
.answer-wrap {
  width: 100%;
}

.elapsed {
  margin-bottom: 6px;
  color: #8b93a7;
  font-size: 12px;
}

.calls {
  margin-bottom: 10px;
}

.call {
  border: 1px solid #e7ece8;
  border-radius: 8px;

  & + & {
    margin-top: 6px;
  }

  &.failed .call-status {
    color: #c2410c;
  }
}

.call-line {
  display: flex;
  gap: 8px;
  align-items: center;
  width: 100%;
  padding: 6px 8px;
  color: #24302a;
  font: inherit;
  text-align: left;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.call-name {
  flex: none;
  color: #7c3aed;
  font-size: 13px;
}

.call-query {
  overflow: hidden;
  color: #5c657a;
  font-size: 13px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.call-status {
  flex: none;
  margin-left: auto;
  color: #8b93a7;
  font-size: 12px;
}

.call-arrow {
  flex: none;
  color: #3a67e8;
  font-size: 16px;
  line-height: 1;
}

.call-detail {
  padding: 0 10px 8px;

  pre {
    margin: 0 0 8px;
    color: #1f2430;
    font-family: Consolas, 'Courier New', monospace;
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

.call-label {
  margin-bottom: 4px;
  color: #8b93a7;
  font-size: 12px;
}

.answer-bar {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-top: 8px;
  color: #8b93a7;
  font-size: 12px;
}

.bar-btn {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 0;
  color: #5c657a;
  font: inherit;
  background: transparent;
  border: 0;
  cursor: pointer;

  &:disabled {
    cursor: default;
    opacity: 0.4;
  }

  &.is-on {
    color: #178f62;
  }
}

.bar-meta {
  color: #8b93a7;
}

.answer-card {
  width: 100%;
  padding: 16px 18px 14px;
  color: #24302a;
  font-size: 15px;
  line-height: 1.75;
  background: #fff;
  border: 1px solid #e7ece8;
  border-radius: 14px;
  box-shadow: 0 8px 24px rgba(22, 40, 32, 0.04);
}

.steps {
  margin: 0 0 10px;
  padding: 0;
  list-style: none;
  color: #8b93a7;
  font-size: 13px;
  line-height: 1.6;
}

.pending {
  margin: 0;
  color: #8b93a7;
}

.sources {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid #eef1f4;
}

.sources-label {
  margin-bottom: 6px;
  color: #8b93a7;
  font-size: 13px;
  line-height: 1.4;
}

.source {
  display: flex;
  gap: 8px;
  align-items: center;
  width: 100%;
  margin: 0;
  padding: 7px 8px;
  color: inherit;
  font: inherit;
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: 8px;
  cursor: pointer;

  &:hover {
    background: #f3faf6;
  }
}

.source-no {
  flex: none;
  color: #14915c;
  font-size: 14px;
  font-weight: 600;
}

.file-icon {
  flex: none;
  color: #178f62;
  font-size: 16px;

  &.pdf {
    color: #e25c4a;
  }
}

.source-name {
  overflow: hidden;
  color: #1f2430;
  font-size: 14px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.source-score {
  flex: none;
  margin-left: auto;
  color: #8b93a7;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.trace-link {
  margin-top: 8px;
  padding: 0;
  color: #3a67e8;
  font-size: 13px;
  background: transparent;
  border: 0;
  cursor: pointer;
}
</style>
