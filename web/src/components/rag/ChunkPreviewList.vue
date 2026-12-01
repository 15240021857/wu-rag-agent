<script setup lang="ts">
import type { ChunkChoice, DocumentChunk } from '@/types/rag'
import { computed } from 'vue'

const props = defineProps<{
  chunks: DocumentChunk[]
  chunkMethod: ChunkChoice
  chunkSize: number
}>()

const shown = computed(() => props.chunks.slice(0, 8))
const rest = computed(() => Math.max(props.chunks.length - shown.value.length, 0))
</script>

<template>
  <div class="chunk-list">
    <p class="summary">
      {{ chunks.length }} 块 · {{ chunkMethod === 'HEADING' ? '按 Markdown 标题' : '按字符' }} · 最大 {{ chunkSize }} 字
    </p>
    <article v-for="chunk in shown" :key="chunk.index" class="chunk">
      <header>
        <strong>{{ chunk.index }}</strong>
        <span>{{ chunk.charCount }} 字</span>
      </header>
      <p>{{ chunk.content.length > 120 ? `${chunk.content.slice(0, 120)}…` : chunk.content }}</p>
    </article>
    <p v-if="rest" class="rest">还有 {{ rest }} 块，确认后会全部入库。</p>
  </div>
</template>

<style scoped lang="less">
.summary,
.rest {
  margin: 0;
  color: #8b93a7;
  font-size: 12px;
}

.chunk {
  margin-top: 8px;
  padding: 8px 10px;
  background: #fff;
  border: 1px solid #e6ebf2;
  border-radius: 6px;

  header {
    display: flex;
    justify-content: space-between;
    margin-bottom: 4px;
    font-size: 12px;
  }

  span {
    color: #8b93a7;
  }

  p {
    margin: 0;
    color: #5c657a;
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
  }
}
</style>
