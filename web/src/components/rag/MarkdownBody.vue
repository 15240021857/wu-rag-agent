<script setup lang="ts">
import { computed } from 'vue'
import { renderMarkdown } from './markdownAnswer'

const props = defineProps<{
  content: string
  /** 本条回答有几条引用。编号落在这个范围内才可点。 */
  citeCount?: number
}>()

const emit = defineEmits<{
  /** 点了引用角标，参数是从 1 开始的编号 */
  (event: 'cite', n: number): void
}>()

// 整段原文拆成已完成和未完成两段 HTML。流式增量只换掉未完成的那一段。
const html = computed(() => renderMarkdown(props.content, props.citeCount ?? 0))

function onClick(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Element)) return
  const button = target.closest('[data-cite]')
  if (!(button instanceof HTMLElement)) return
  const n = Number(button.dataset.cite)
  if (!Number.isInteger(n) || n < 1) return
  emit('cite', n)
}
</script>

<template>
  <!-- HTML 已在 renderMarkdown 里消毒，这里只负责分两段挂上，避免整卡重绘 -->
  <div class="markdown" @click="onClick">
    <div v-if="html.stableHtml" class="md-stable" v-html="html.stableHtml" />
    <div v-if="html.tailHtml" class="md-tail" v-html="html.tailHtml" />
  </div>
</template>

<style scoped lang="less">
.markdown {
  line-height: 1.75;
  word-break: break-word;
}

.markdown :deep(h1),
.markdown :deep(h2),
.markdown :deep(h3),
.markdown :deep(h4),
.markdown :deep(h5),
.markdown :deep(h6) {
  margin: 0 0 8px;
  font-weight: 600;
  line-height: 1.4;
}

.markdown :deep(h1) {
  font-size: 18px;
}

.markdown :deep(h2) {
  font-size: 17px;
}

.markdown :deep(h3),
.markdown :deep(h4),
.markdown :deep(h5),
.markdown :deep(h6) {
  font-size: 16px;
}

.markdown :deep(p) {
  margin: 0 0 10px;
}

.markdown :deep(.callout) {
  padding: 8px 12px;
  color: #8a5a12;
  background: #fff8eb;
  border-radius: 8px;
}

.markdown :deep(a) {
  color: #178f62;
}

.markdown :deep(ol),
.markdown :deep(ul) {
  margin: 4px 0 12px;
  padding-left: 1.35em;
}

.markdown :deep(li + li) {
  margin-top: 6px;
}

.markdown :deep(blockquote) {
  margin: 0 0 12px;
  padding: 4px 0 4px 12px;
  color: #5c657a;
  border-left: 3px solid #d5ddd8;
}

.markdown :deep(hr) {
  margin: 12px 0;
  border: 0;
  border-top: 1px solid #e7ece8;
}

.markdown :deep(.table-wrap) {
  margin: 0 0 12px;
  overflow-x: auto;
}

.markdown :deep(table) {
  width: max-content;
  min-width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  line-height: 1.5;
}

.markdown :deep(th),
.markdown :deep(td) {
  padding: 8px 12px;
  text-align: left;
  vertical-align: top;
  border: 1px solid #e1e6e3;
}

.markdown :deep(th) {
  background: #f6f8f7;
  font-weight: 600;
}

.markdown :deep(pre) {
  margin: 0 0 12px;
  padding: 12px 14px;
  overflow-x: auto;
  color: #24302a;
  font-size: 13px;
  line-height: 1.6;
  background: #f6f8fa;
  border-radius: 8px;
}

.markdown :deep(pre code) {
  padding: 0;
  font-family: Consolas, 'Courier New', monospace;
  font-size: inherit;
  white-space: pre;
  background: transparent;
}

.markdown :deep(:not(pre) > code) {
  padding: 0 4px;
  font-family: Consolas, 'Courier New', monospace;
  font-size: 0.92em;
  background: #f3f5f4;
  border-radius: 4px;
}

.markdown :deep(.hljs-keyword),
.markdown :deep(.hljs-selector-tag) {
  color: #cf222e;
}

.markdown :deep(.hljs-string),
.markdown :deep(.hljs-attr),
.markdown :deep(.hljs-attribute) {
  color: #0a3069;
}

.markdown :deep(.hljs-number),
.markdown :deep(.hljs-literal) {
  color: #0550ae;
}

.markdown :deep(.hljs-comment) {
  color: #6e7781;
}

.markdown :deep(.hljs-title),
.markdown :deep(.hljs-name),
.markdown :deep(.hljs-function) {
  color: #8250df;
}

.markdown :deep(.hljs-built_in),
.markdown :deep(.hljs-type),
.markdown :deep(.hljs-params) {
  color: #953800;
}

.markdown :deep(.cite-mark) {
  display: inline;
  margin: 0 1px;
  padding: 0 2px;
  color: #14915c;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: inherit;
  vertical-align: baseline;
  background: transparent;
  border: 0;
  border-radius: 4px;
}

.markdown :deep(button.cite-mark) {
  cursor: pointer;
}

.markdown :deep(button.cite-mark:hover) {
  background: #e7f6ee;
}

.markdown :deep(.cite-mark.is-plain) {
  cursor: text;
}
</style>
