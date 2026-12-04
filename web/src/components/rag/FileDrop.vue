<script setup lang="ts">
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_TYPE_MESSAGE,
  isAcceptedDocument,
  MAX_DOCUMENT_BYTES,
} from '@/constants/rag'
import { InboxOutlined } from '@ant-design/icons-vue'
import { message, type UploadProps } from 'ant-design-vue'

defineProps<{
  disabled?: boolean
}>()

const emit = defineEmits<{
  select: [file: File]
}>()

/** 只做选择和校验。真正上传由调用方决定走一次提交还是分片。 */
const beforeUpload: UploadProps['beforeUpload'] = (raw) => {
  const next = raw as File
  if (!isAcceptedDocument(next.name)) {
    message.error(DOCUMENT_TYPE_MESSAGE)
    return false
  }
  if (next.size > MAX_DOCUMENT_BYTES) {
    message.error('文件不能超过 120MB')
    return false
  }
  if (next.size <= 0) {
    message.error('文档内容为空')
    return false
  }
  emit('select', next)
  return false
}
</script>

<template>
  <a-upload-dragger :before-upload="beforeUpload" :show-upload-list="false" :accept="DOCUMENT_ACCEPT" :disabled="disabled">
    <p class="upload-icon"><InboxOutlined /></p>
    <p>点击或拖拽上传文档</p>
    <p class="upload-hint">支持 txt、md、markdown、pdf、docx、xlsx、csv、ppt，不超过 120MB。超过 10MB 会分片上传，并可以续传。</p>
  </a-upload-dragger>
</template>

<style scoped lang="less">
.upload-icon {
  margin-bottom: 8px;
  color: #3a67e8;
  font-size: 28px;
}

.upload-hint {
  color: #8b93a7;
  font-size: 12px;
}
</style>
