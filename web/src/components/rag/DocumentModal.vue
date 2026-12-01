<script setup lang="ts">
import { createDocument, fetchDocument, fetchKnowledges, previewChunkText } from '@/api/rag'
import ChunkPreviewList from '@/components/rag/ChunkPreviewList.vue'
import ChunkSettings from '@/components/rag/ChunkSettings.vue'
import {
  canPreviewChunkFile,
  DEFAULT_CHUNK_SEPARATOR,
  DEFAULT_CHUNK_SIZE,
  defaultChunkMethod,
  DOCUMENT_ACCEPT,
  DOCUMENT_TYPE_MESSAGE,
  isAcceptedDocument,
  MAX_DOCUMENT_BYTES,
  VECTOR_POLL_MS,
} from '@/constants/rag'
import type { ChunkChoice, DocumentChunk, VectorStatus } from '@/types/rag'
import { formatFileSize } from '@/utils/format'
import { CheckCircleFilled, CloseCircleFilled, InboxOutlined, LoadingOutlined } from '@ant-design/icons-vue'
import { message, type FormInstance, type UploadProps } from 'ant-design-vue'
import { computed, onUnmounted, reactive, ref, watch } from 'vue'

const props = defineProps<{
  open: boolean
  /** 从某个知识库点进来时，预选这个知识库 */
  knowledgeId?: string
}>()

const emit = defineEmits<{
  (event: 'update:open', open: boolean): void
  /** 文档已创建，列表需要刷新 */
  (event: 'saved'): void
}>()

// ---------------------------------------------------------------------------
// 弹窗状态：选中的文件、切分表单、预览结果、提交后的向量化进度
// ---------------------------------------------------------------------------

const formRef = ref<FormInstance>()
const saving = ref(false)
const previewing = ref(false)
const previewed = ref(false)
const chunks = ref<DocumentChunk[]>([])
const file = ref<File | null>(null)
const createdId = ref('')
const vectorStatus = ref<VectorStatus>('PROCESSING')
const knowledgeOptions = ref<Array<{ label: string; value: string }>>([])
let pollTimer = 0

const form = reactive({
  knowledgeId: '',
  chunkMethod: 'HEADING' as ChunkChoice,
  chunkSeparator: DEFAULT_CHUNK_SEPARATOR,
  chunkSize: DEFAULT_CHUNK_SIZE,
})

/** txt / md 可以在弹窗里预览；pdf 等要等服务端解析，这里不预览 */
const canPreview = computed(() => (file.value ? canPreviewChunkFile(file.value.name) : false))

const rules = {
  knowledgeId: [{ required: true, message: '请选择知识库' }],
}

const statusTitle = computed(() => {
  if (vectorStatus.value === 'READY') return '处理完成'
  if (vectorStatus.value === 'FAILED') return '处理失败'
  return '向量化中'
})

/** 切法或块大小一改，旧预览作废，需要再点一次预览 */
watch(
  () => [form.chunkMethod, form.chunkSeparator, form.chunkSize] as const,
  () => {
    previewed.value = false
    chunks.value = []
  },
)

watch(
  () => props.open,
  (visible) => {
    if (!visible) {
      stopPoll()
      return
    }
    resetState()
    void loadKnowledges()
  },
)

/** 每次打开弹窗回到「还没选文件」 */
function resetState() {
  stopPoll()
  file.value = null
  createdId.value = ''
  vectorStatus.value = 'PROCESSING'
  saving.value = false
  previewing.value = false
  previewed.value = false
  chunks.value = []
  form.knowledgeId = props.knowledgeId || ''
  form.chunkMethod = 'HEADING'
  form.chunkSeparator = DEFAULT_CHUNK_SEPARATOR
  form.chunkSize = DEFAULT_CHUNK_SIZE
  void formRef.value?.clearValidate()
}

// ---------------------------------------------------------------------------
// 选择文件：只留在浏览器里，不立刻上传。txt 默认按字符，其余默认按标题
// ---------------------------------------------------------------------------

function applyFile(next: File) {
  file.value = next
  form.chunkMethod = defaultChunkMethod(next.name)
  previewed.value = false
  chunks.value = []
}

/** 拦截 antd 自动上传，先校验类型、大小、空文件 */
const beforeUpload: UploadProps['beforeUpload'] = (raw) => {
  if (createdId.value) return false
  const next = raw as File
  if (!isAcceptedDocument(next.name)) {
    message.error(DOCUMENT_TYPE_MESSAGE)
    return false
  }
  if (next.size > MAX_DOCUMENT_BYTES) {
    message.error('文件不能超过 10MB')
    return false
  }
  if (next.size <= 0) {
    message.error('文档内容为空')
    return false
  }
  applyFile(next)
  return false
}

function clearFile() {
  file.value = null
}

// ---------------------------------------------------------------------------
// 切分规则：最大块 100–4000；按字符时分隔符必填。预览和确定都用这份规则
// ---------------------------------------------------------------------------

function chunkRule() {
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

// ---------------------------------------------------------------------------
// 知识库下拉：打开弹窗时拉一次
// ---------------------------------------------------------------------------

async function loadKnowledges() {
  try {
    const page = await fetchKnowledges({ pageNum: 1, pageSize: 200, name: '' })
    knowledgeOptions.value = page.list.map((item) => ({ label: item.name, value: item.id }))
  } catch {
    knowledgeOptions.value = []
  }
}

// ---------------------------------------------------------------------------
// 预览分块：读本地 txt/md 原文，走和入库相同的切分接口
// ---------------------------------------------------------------------------

async function onPreview() {
  const selected = file.value
  const rule = chunkRule()
  if (!selected || !rule || !canPreview.value) return
  previewing.value = true
  try {
    const content = await selected.text()
    const result = await previewChunkText({ ...rule, content, fileName: selected.name })
    chunks.value = result.chunks
    previewed.value = true
  } catch {
    // 错误提示由请求拦截器统一处理
  } finally {
    previewing.value = false
  }
}

// ---------------------------------------------------------------------------
// 确定：创建文档并开始向量化，之后轮询状态；关掉弹窗处理仍会继续
// ---------------------------------------------------------------------------

async function onConfirm() {
  const selected = file.value
  const rule = chunkRule()
  if (!selected) {
    message.warning('请先上传文档')
    return
  }
  if (!rule) return
  try {
    await formRef.value?.validate()
  } catch {
    return
  }
  saving.value = true
  try {
    const document = await createDocument(form.knowledgeId, selected, rule)
    createdId.value = document.id
    vectorStatus.value = document.vectorStatus
    message.success('已开始处理')
    emit('saved')
    void poll(document.id)
  } catch {
    // 错误提示由请求拦截器统一处理
  } finally {
    saving.value = false
  }
}

/** 处理中就隔一段时间再查一次，完成或失败后停止 */
async function poll(id: string) {
  try {
    const document = await fetchDocument(id)
    vectorStatus.value = document.vectorStatus
    if (document.vectorStatus === 'PROCESSING' && props.open) {
      pollTimer = window.setTimeout(() => {
        void poll(id)
      }, VECTOR_POLL_MS)
    }
  } catch {
    stopPoll()
  }
}

function stopPoll() {
  if (!pollTimer) return
  window.clearTimeout(pollTimer)
  pollTimer = 0
}

function close() {
  stopPoll()
  emit('update:open', false)
}

onUnmounted(stopPoll)
</script>

<template>
  <a-modal :open="open" title="新增文档" :width="file && !createdId ? 920 : 640" :footer="null" :mask-closable="true" @cancel="close">
    <!-- 所属知识库 -->
    <a-form ref="formRef" :model="form" :rules="rules" layout="vertical">
      <a-form-item label="所属知识库" name="knowledgeId">
        <a-select
          v-model:value="form.knowledgeId"
          show-search
          option-filter-prop="label"
          :disabled="Boolean(createdId)"
          :options="knowledgeOptions"
          placeholder="请选择知识库"
        />
      </a-form-item>
    </a-form>
    <!-- 还没选文件：拖拽上传 -->
    <a-upload-dragger v-if="!file" :before-upload="beforeUpload" :show-upload-list="false" :accept="DOCUMENT_ACCEPT">
      <p class="upload-icon"><InboxOutlined /></p>
      <p>点击或拖拽上传文档</p>
      <p class="upload-hint">支持 txt、md、markdown、pdf、docx、xlsx、csv、ppt，不超过 10MB。PDF 含扫描件，上传后由服务端 OCR、切块并向量化。</p>
    </a-upload-dragger>
    <!-- 已选文件 -->
    <div v-else class="file-row">
      <div>
        <strong>{{ file.name }}</strong>
        <span>{{ formatFileSize(file.size) }}</span>
      </div>
      <a-button v-if="!createdId" type="link" @click="clearFile">重新选择</a-button>
    </div>
    <!-- 分段设置 + 分块预览。txt/md 可预览，pdf 等提示去列表里看 -->
    <div v-if="file && !createdId" class="split-layout">
      <div>
        <ChunkSettings
          v-model:chunk-method="form.chunkMethod"
          v-model:chunk-separator="form.chunkSeparator"
          v-model:chunk-size="form.chunkSize"
          :parsed="!canPreview"
        />
        <p class="upload-hint pipeline">
          {{
            canPreview
              ? '确定后：按上面的规则分块并向量化入库。'
              : '确定后：上传、解析成 Markdown、按上面的规则分块、向量化入库。弹窗可以关掉。'
          }}
        </p>
      </div>
      <div class="preview-pane">
        <strong>分块预览</strong>
        <a-alert
          v-if="!canPreview"
          type="info"
          show-icon
          message="列表里再看分块"
          description="这类文件还没有 Markdown。处理完成后，在文档列表点「调整分段」查看和修改。"
        />
        <ChunkPreviewList
          v-else-if="previewed"
          :chunks="chunks"
          :chunk-method="form.chunkMethod"
          :chunk-size="form.chunkSize"
        />
        <template v-else>
          <p>用与入库相同的规则看前几块。改切法或最大块大小后，再点一次预览。</p>
          <a-button :loading="previewing" @click="onPreview">预览分块</a-button>
        </template>
      </div>
    </div>
    <!-- 提交后的向量化进度 -->
    <div v-if="createdId" class="vector-box" :class="vectorStatus.toLowerCase()">
      <LoadingOutlined v-if="vectorStatus === 'PROCESSING'" class="status-icon processing" spin />
      <CheckCircleFilled v-else-if="vectorStatus === 'READY'" class="status-icon ready" />
      <CloseCircleFilled v-else class="status-icon failed" />
      <div>
        <strong>{{ statusTitle }}</strong>
        <p v-if="vectorStatus === 'READY'">文档已可用于问答。</p>
        <p v-else-if="vectorStatus === 'FAILED'">向量化失败，可稍后重新上传。</p>
        <p v-else>可以关闭弹窗，处理会继续。完成后，文档列表中的向量化状态会变为已完成。</p>
      </div>
    </div>
    <!-- 底部按钮：确定前可取消，确定后只保留关闭 -->
    <div class="doc-footer">
      <span v-if="!createdId" class="footer-hint">确定后开始向量化并入库</span>
      <a-button @click="close">{{ createdId ? '关闭' : '取消' }}</a-button>
      <a-button v-if="!createdId" type="primary" :loading="saving" :disabled="!file" @click="onConfirm">确定</a-button>
    </div>
  </a-modal>
</template>

<style scoped lang="less">
.upload-icon {
  margin-bottom: 8px;
  color: #3a67e8;
  font-size: 28px;
}

.upload-hint,
.footer-hint,
.file-row span,
.vector-box p {
  color: #8b93a7;
  font-size: 12px;
}

.split-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  margin-top: 16px;
}

.pipeline {
  margin: 12px 0 0;
}

.preview-pane {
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

.file-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px;
  background: #f6f8ff;
  border: 1px solid #e6ebff;
  border-radius: 8px;

  strong,
  span {
    display: block;
  }

  strong {
    margin-bottom: 4px;
  }
}

.vector-box {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  margin-top: 16px;
  padding: 12px 14px;
  background: #f8fafc;
  border: 1px solid #e6ebf2;
  border-radius: 8px;

  strong {
    font-size: 14px;
    font-weight: 500;
  }

  p {
    margin: 4px 0 0;
  }

  &.ready {
    background: #f6ffed;
    border-color: #b7eb8f;
  }

  &.failed {
    background: #fff2f0;
    border-color: #ffccc7;
  }
}

.status-icon {
  flex: 0 0 22px;
  margin-top: 1px;
  font-size: 22px;

  &.processing {
    color: #3a67e8;
  }

  &.ready {
    color: #52c41a;
  }

  &.failed {
    color: #ff4d4f;
  }
}

.doc-footer {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
  margin-top: 16px;
}

.footer-hint {
  margin-right: auto;
}
</style>
