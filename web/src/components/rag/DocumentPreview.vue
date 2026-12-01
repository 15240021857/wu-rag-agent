<script setup lang="ts">
import { fetchDocumentFile } from '@/api/rag'
import type { DocumentPreview } from '@/types/rag'
import VueOfficeDocx from '@vue-office/docx'
import VueOfficeExcel from '@vue-office/excel'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import Papa from 'papaparse'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import '@vue-office/docx/lib/index.css'
import '@vue-office/excel/lib/index.css'

GlobalWorkerOptions.workerSrc = pdfWorker

const props = defineProps<{
  documentId: string
  preview: DocumentPreview
}>()

const loading = ref(false)
const failed = ref(false)
const buffer = ref<ArrayBuffer | null>(null)
const pdfHost = ref<HTMLElement | null>(null)
let pdfTask: { destroy: () => Promise<void> | void } | null = null

const rows = computed(() => parseCsv(props.preview.text ?? ''))
const columns = computed(() =>
  (rows.value[0] ?? []).map((title, index) => ({
    title: title || `列${index + 1}`,
    dataIndex: String(index),
    key: String(index),
    ellipsis: true,
  })),
)
const tableRows = computed(() =>
  rows.value.slice(1).map((row, index) => {
    const record: Record<string, string> = { key: String(index) }
    columns.value.forEach((column, columnIndex) => {
      record[column.dataIndex] = row[columnIndex] ?? ''
    })
    return record
  }),
)

watch(
  () => [props.documentId, props.preview.kind, props.preview.url] as const,
  () => {
    void load()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  void pdfTask?.destroy()
})

async function load() {
  failed.value = false
  buffer.value = null
  void pdfTask?.destroy()
  pdfTask = null
  if (props.preview.kind === 'docx' || props.preview.kind === 'xlsx') {
    loading.value = true
    try {
      buffer.value = await fetchDocumentFile(props.documentId)
    } catch {
      failed.value = true
    } finally {
      loading.value = false
    }
    return
  }
  if (props.preview.kind === 'pdf' && props.preview.url) {
    loading.value = true
    try {
      await renderPdf(props.preview.url)
    } catch {
      failed.value = true
    } finally {
      loading.value = false
    }
  }
}

async function renderPdf(url: string) {
  const task = getDocument({ url, withCredentials: false })
  pdfTask = task
  const pdf: PDFDocumentProxy = await task.promise
  await nextTick()
  const host = pdfHost.value
  if (!host) return
  host.replaceChildren()
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber)
    const base = page.getViewport({ scale: 1 })
    const width = host.clientWidth || 800
    const viewport = page.getViewport({ scale: Math.min(1.4, width / base.width) })
    const canvas = document.createElement('canvas')
    canvas.width = viewport.width
    canvas.height = viewport.height
    canvas.className = 'pdf-page'
    host.append(canvas)
    await page.render({ canvas, viewport }).promise
  }
}

function parseCsv(text: string) {
  if (!text.trim()) return []
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' })
  return parsed.data.filter((row) => row.some((cell) => cell.trim()))
}
</script>

<template>
  <div class="preview">
    <div v-if="preview.downloadUrl" class="toolbar">
      <a :href="preview.downloadUrl" target="_blank" rel="noopener">下载原文</a>
    </div>
    <a-spin :spinning="loading">
      <p v-if="preview.kind === 'none'" class="empty">暂不支持预览</p>
      <p v-else-if="failed" class="empty">预览失败。PDF 请确认 OSS 已允许当前页面跨域访问。</p>
      <div v-else-if="preview.kind === 'pdf'" ref="pdfHost" class="pdf-host" />
      <VueOfficeDocx v-else-if="preview.kind === 'docx' && buffer" :src="buffer" class="office" />
      <VueOfficeExcel
        v-else-if="preview.kind === 'xlsx' && buffer"
        :src="buffer"
        :options="{ showContextmenu: false }"
        class="office"
      />
      <a-table
        v-else-if="preview.kind === 'csv'"
        size="small"
        row-key="key"
        :columns="columns"
        :data-source="tableRows"
        :pagination="{ pageSize: 20, showSizeChanger: false }"
        :scroll="{ x: Math.max(columns.length, 1) * 140 }"
      />
      <a-textarea
        v-else-if="preview.kind === 'text'"
        class="text"
        readonly
        :auto-size="{ minRows: 12 }"
        :value="preview.text ?? ''"
      />
    </a-spin>
  </div>
</template>

<style scoped lang="less">
.preview {
  min-height: 240px;
}

.toolbar {
  margin-bottom: 8px;
  text-align: right;
}

.empty {
  margin: 24px 0;
  color: #8b93a7;
  text-align: center;
}

.pdf-host {
  max-height: 70vh;
  overflow: auto;
  background: #f4f6fa;
}

.pdf-host :deep(.pdf-page) {
  display: block;
  width: 100%;
  height: auto;
  margin: 0 auto 12px;
}

.office {
  height: 70vh;
}

.text :deep(textarea) {
  min-height: calc(1.5715em * 12 + 8px);
}
</style>
