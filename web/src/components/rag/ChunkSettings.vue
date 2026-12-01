<script setup lang="ts">
import type { ChunkChoice } from '@/types/rag'
import { computed } from 'vue'

const props = defineProps<{
  chunkMethod: ChunkChoice
  chunkSeparator: string
  chunkSize: number
  /** pdf 等文件的标题切分发生在解析成 Markdown 之后。 */
  parsed?: boolean
}>()

const emit = defineEmits<{
  'update:chunkMethod': [value: ChunkChoice]
  'update:chunkSeparator': [value: string]
  'update:chunkSize': [value: number]
}>()

const hint = computed(() => {
  const size = props.chunkSize || 1024
  if (props.chunkMethod === 'HEADING') {
    const action = props.parsed ? '解析后的 Markdown 按标题切开' : '按标题切开'
    return `${action}，超过 ${size} 字再切开。`
  }
  return `遇到 ${props.chunkSeparator || '\\n\\n'} 切开，单块最多 ${size} 字。`
})

function onMethod(value: string | number) {
  if (value === 'CHAR' || value === 'HEADING') emit('update:chunkMethod', value)
}

function onSize(value: number | null) {
  emit('update:chunkSize', typeof value === 'number' ? value : 0)
}
</script>

<template>
  <div class="chunk-settings">
    <div class="field-label">分段设置</div>
    <a-radio-group :value="chunkMethod" button-style="solid" @update:value="onMethod">
      <a-radio-button value="CHAR">按字符</a-radio-button>
      <a-radio-button value="HEADING">按 Markdown 标题</a-radio-button>
    </a-radio-group>
    <div v-if="chunkMethod === 'CHAR'" class="field">
      <div class="field-label">分隔符</div>
      <a-input
        :value="chunkSeparator"
        placeholder="\n\n"
        @update:value="emit('update:chunkSeparator', $event)"
      />
    </div>
    <div class="field">
      <div class="field-label">最大块大小（100–4000 字）</div>
      <a-input-number
        :value="chunkSize"
        :min="100"
        :max="4000"
        :precision="0"
        style="width: 160px"
        @update:value="onSize"
      />
    </div>
    <p class="hint">{{ hint }}</p>
  </div>
</template>

<style scoped lang="less">
.field {
  margin-top: 12px;
}

.field-label {
  margin-bottom: 6px;
  color: #5c657a;
  font-size: 13px;
}

.hint {
  margin: 10px 0 0;
  color: #8b93a7;
  font-size: 12px;
}
</style>
