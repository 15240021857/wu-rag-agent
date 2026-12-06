<script setup lang="ts">
import { fetchConversation, fetchConversations, sendChat } from '@/api/rag'
import type { ChatMessage, ConversationSummary } from '@/types/rag'
import MarkdownBody from '@/components/rag/MarkdownBody.vue'
import { message } from 'ant-design-vue'
import { ref, watch } from 'vue'

const props = defineProps<{
  agentId: string
  /** 先把当前草稿存下来，返回智能体 id。名称为空时返回空字符串。 */
  ensureSaved: () => Promise<string>
}>()

const conversations = ref<ConversationSummary[]>([])
const conversationId = ref('')
const messages = ref<ChatMessage[]>([])
const draft = ref('')
const sending = ref(false)
const boundId = ref('')

watch(
  () => props.agentId,
  (id, previous) => {
    boundId.value = id
    if (previous !== undefined && !sending.value) {
      conversationId.value = ''
      messages.value = []
    }
    if (id) void loadHistory(id)
    else conversations.value = []
  },
  { immediate: true },
)

async function loadHistory(id: string) {
  conversations.value = await fetchConversations(id, true)
}

function onPick(value: unknown) {
  void openHistory(typeof value === 'string' ? value : '')
}

async function openHistory(id: string) {
  conversationId.value = id
  if (!id) {
    messages.value = []
    return
  }
  const detail = await fetchConversation(id)
  messages.value = detail.messages.map((item) => ({ role: item.role, content: item.content }))
}

function clearChat() {
  conversationId.value = ''
  messages.value = []
  draft.value = ''
}

async function onSend() {
  const content = draft.value.trim()
  if (!content || sending.value) return
  const agentId = await props.ensureSaved()
  if (!agentId) return
  boundId.value = agentId
  const history = [
    ...messages.value.map((item) => ({ role: item.role, content: item.content })),
    { role: 'user' as const, content },
  ]
  messages.value = [
    ...messages.value,
    { role: 'user', content },
    { role: 'assistant', content: '', searching: true },
  ]
  draft.value = ''
  sending.value = true
  try {
    await sendChat(
      {
        agentId,
        debug: true,
        conversationId: conversationId.value || undefined,
        messages: history,
      },
      (event) => {
        const last = messages.value[messages.value.length - 1]
        if (!last || last.role !== 'assistant') return
        if (event.kind === 'text') {
          last.searching = false
          last.content += event.text
        }
        if (event.kind === 'error') message.error(event.message)
        if (event.kind === 'conversation') conversationId.value = event.conversationId
      },
    )
  } catch {
    messages.value = messages.value.slice(0, -2)
    draft.value = content
  } finally {
    const last = messages.value[messages.value.length - 1]
    if (last?.role === 'assistant') last.searching = false
    sending.value = false
    if (boundId.value) void loadHistory(boundId.value)
  }
}
</script>

<template>
  <aside class="debug">
    <header>
      <strong>调试</strong>
      <a-button type="link" :disabled="!messages.length" @click="clearChat">清空</a-button>
    </header>
    <p class="quiet">发送时会先保存草稿。调试记录不会出现在员工的问答历史里。</p>
    <a-select
      v-if="boundId"
      :value="conversationId || undefined"
      allow-clear
      placeholder="新的调试对话"
      :options="conversations.map((item) => ({ label: item.title || '未命名', value: item.id }))"
      @change="onPick"
    />
    <div class="log">
      <p v-if="!messages.length" class="quiet">用当前草稿提问。发布前的修改在这里就能看到。</p>
      <div v-for="(item, index) in messages" :key="index" class="line" :class="item.role">
        <span>{{ item.role === 'user' ? '我' : '助手' }}</span>
        <p v-if="item.role === 'user'">{{ item.content }}</p>
        <p v-else-if="!item.content">{{ item.searching ? '思考中…' : '' }}</p>
        <MarkdownBody v-else class="debug-answer" :content="item.content" :cite-count="0" />
      </div>
    </div>
    <a-textarea v-model:value="draft" :rows="3" placeholder="输入问题后发送。调试不会进入员工历史。" />
    <a-button type="primary" block :loading="sending" @click="onSend">发送</a-button>
  </aside>
</template>

<style scoped lang="less">
.debug {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 360px;
  min-height: 520px;
  padding: 12px;
  background: #f7f8fb;
  border-radius: 8px;
}

header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.quiet {
  margin: 0;
  color: #8b93a7;
  font-size: 12px;
}

.log {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-height: 220px;
  max-height: 420px;
  overflow: auto;
}

.line {
  padding: 8px 10px;
  background: #fff;
  border-radius: 6px;

  span {
    color: #8b93a7;
    font-size: 12px;
  }

  p {
    margin: 4px 0 0;
    white-space: pre-wrap;
  }
}

.debug-answer {
  margin-top: 4px;
}

.line.user {
  background: #eef3ff;
}
</style>
