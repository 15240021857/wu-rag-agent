<script setup lang="ts">
import { previewDocumentChunks, rechunkDocument } from '@/api/rag'
import ChunkPreviewList from '@/components/rag/ChunkPreviewList.vue'
import ChunkSettings from '@/components/rag/ChunkSettings.vue'
import { DEFAULT_CHUNK_SEPARATOR, DEFAULT_CHUNK_SIZE } from '@/constants/rag'
import type { ChunkChoice, DocumentChunk, KnowledgeDocument } from '@/types/rag'
import { message } from 'ant-design-vue'
import { computed, reactive, ref, watch } from 'vue'

const props = defineProps<{
  open: boolean
  document: KnowledgeDocument | null
}>()

const emit = defineEmits<{
  (event: 'update:open', open: boolean): void
  (event: 'saved'): void
}>()

const saving = ref(false)
const previewing = ref(false)
const previewed = ref(false)
const chunks = ref<DocumentChunk[]>([])
const form = reactive({
  chunkMethod: 'CHAR' as ChunkChoice,
  chunkSeparator: DEFAULT_CHUNK_SEPARATOR,
  chunkSize: DEFAULT_CHUNK_SIZE,
})

const parsed = computed(() => {
  const type = props.document?.fileType ?? ''
  return type !== 'txt' && type !== 'md'
})

watch(
  () => [props.open, props.document?.id] as const,
  ([visible]) => {
    if (!visible || !props.document) return
    form.chunkMethod = initialMethod(props.document)
    form.chunkSeparator = props.document.chunkSeparator || DEFAULT_CHUNK_SEPARATOR
    form.chunkSize = props.document.chunkSize || DEFAULT_CHUNK_SIZE
    previewed.value = false
    chunks.value = []
  },
)

watch(
  () => [form.chunkMethod, form.chunkSeparator, form.chunkSize] as const,
  () => {
    previewed.value = false
    chunks.value = []
  },
)

function initialMethod(document: KnowledgeDocument): ChunkChoice {
  if (document.chunkMethod === 'CHAR' || document.chunkMethod === 'HEADING') {
    return document.chunkMethod
  }
  return document.fileType === 'txt' ? 'CHAR' : 'HEADING'
}

function rule() {
  if (!form.chunkSize || form.chunkSize < 100 || form.chunkSize > 4000) {
    message.warning('最大块大小需在 100 到 4000 之间')
    return null
  }
  if (form.chunkMethod === 'CHAR' && !form.chunkSeparator.trim()) {
    message.warning('请填写分隔符')
    return null
  }
  return {
    chunkMethod: form.chunkMethod,
    chunkSeparator: form.chunkMethod === 'CHAR' ? form.chunkSeparator.trim() : '',
    chunkSize: form.chunkSize,
  }
}

async function onPreview() {
  const current = props.document
  const next = rule()
  if (!current || !next) return
  previewing.value = true
  try {
    const result = await previewDocumentChunks(current.id, next)
    chunks.value = result.chunks
    previewed.value = true
  } catch {
    // 错误提示由请求拦截器统一处理
  } finally {
    previewing.value = false
  }
}

async function onConfirm() {
  const current = props.document
  const next = rule()
  if (!current || !next) return
  saving.value = true
  try {
    await rechunkDocument(current.id, next)
    message.success('已开始重新切分')
    emit('saved')
    emit('update:open', false)
  } catch {
    // 错误提示由请求拦截器统一处理
  } finally {
    saving.value = false
  }
}

function close() {
  emit('update:open', false)
}
</script>

<template>
  <a-modal :open="open" :title="document ? `调整分段 · ${document.fileName}` : '调整分段'" :width="920" :footer="null" @cancel="close">
    <div v-if="document" class="layout">
      <div>
        <ChunkSettings
          v-model:chunk-method="form.chunkMethod"
          v-model:chunk-separator="form.chunkSeparator"
          v-model:chunk-size="form.chunkSize"
          :parsed="parsed"
        />
        <a-alert
          class="notice"
          type="info"
          show-icon
          :message="parsed ? '使用上次解析保存的 Markdown 重新分块，确认后更新向量，不再解析原文件。' : '按新规则重新分块，确认后更新向量。'"
        />
        <div class="footer">
          <a-button @click="close">取消</a-button>
          <a-button type="primary" :loading="saving" @click="onConfirm">确认并更新向量</a-button>
        </div>
      </div>
      <div class="preview">
        <strong>分块预览</strong>
        <ChunkPreviewList
          v-if="previewed"
          :chunks="chunks"
          :chunk-method="form.chunkMethod"
          :chunk-size="form.chunkSize"
        />
        <template v-else>
          <p>改完切法或最大块大小后，先看分块，再确认更新。</p>
          <a-button :loading="previewing" @click="onPreview">预览分块</a-button>
        </template>
      </div>
    </div>
  </a-modal>
</template>

<style scoped lang="less">
.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
}

.notice {
  margin-top: 16px;
}

.preview {
  padding: 12px;
  background: #f8fafc;
  border-radius: 8px;

  strong {
    display: block;
    margin-bottom: 8px;
  }

  p {
    margin: 0 0 12px;
    color: #8b93a7;
    font-size: 12px;
  }
}

.footer {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>
