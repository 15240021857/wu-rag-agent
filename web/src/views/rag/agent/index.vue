<script setup lang="ts">
import {
  deleteAgent,
  disableAgent,
  enableAgent,
  fetchAgents,
  publishAgent,
  setDefaultAgent,
} from '@/api/rag'
import PageCard from '@/components/PageCard.vue'
import { visibilityLabel } from '@/constants/rag'
import type { Agent, AgentStatus } from '@/types/rag'
import { formatDateTime } from '@/utils/format'
import { PlusOutlined } from '@ant-design/icons-vue'
import { message, Modal } from 'ant-design-vue'
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const loading = ref(false)
const agents = ref<Agent[]>([])

const statusText: Record<AgentStatus, string> = {
  DRAFT: '草稿',
  PUBLISHED: '已发布',
  DISABLED: '已停用',
}

const statusColor: Record<AgentStatus, string> = {
  DRAFT: 'default',
  PUBLISHED: 'success',
  DISABLED: 'default',
}

async function load() {
  loading.value = true
  try {
    const page = await fetchAgents({ pageNum: 1, pageSize: 100 })
    agents.value = page.list
  } finally {
    loading.value = false
  }
}

function openCreate() {
  void router.push('/agent/arrange')
}

function openEdit(agent: Agent) {
  void router.push({ path: '/agent/arrange', query: { id: agent.id } })
}

function openChat(agent: Agent) {
  void router.push({ path: '/agent/chat', query: { agentId: agent.id } })
}

async function onPublish(agent: Agent) {
  await publishAgent(agent.id)
  message.success(agent.dirty ? '已发布更新' : '已发布')
  await load()
}

async function onDisable(agent: Agent) {
  await disableAgent(agent.id)
  message.success(agent.isDefault ? '已停用，企业默认已清空' : '已停用')
  await load()
}

async function onEnable(agent: Agent) {
  await enableAgent(agent.id)
  message.success('已启用')
  await load()
}

async function onDefault(agent: Agent) {
  await setDefaultAgent(agent.id)
  message.success('已设为企业默认')
  await load()
}

function onDelete(agent: Agent) {
  if (agent.status === 'PUBLISHED') {
    message.warning('请先停用，再删除')
    return
  }
  Modal.confirm({
    title: `确认删除「${agent.name}」？`,
    content: '删除后不可恢复。它如果是企业默认，默认会被清空。',
    okText: '删除',
    okType: 'danger',
    cancelText: '取消',
    onOk: async () => {
      await deleteAgent(agent.id)
      message.success('已删除')
      await load()
    },
  })
}

onMounted(() => {
  void load()
})
</script>

<template>
  <PageCard title="智能体管理">
    <template #extra>
      <a-button v-auth="'rag:agent:create'" type="primary" @click="openCreate">
        <PlusOutlined />
        创建智能体
      </a-button>
    </template>
    <a-spin :spinning="loading">
      <a-empty v-if="!agents.length && !loading" description="还没有智能体" />
      <div v-else class="cards">
        <article v-for="agent in agents" :key="agent.id" class="card">
          <header>
            <strong>{{ agent.name }}</strong>
          </header>
          <div class="tags">
            <a-tag :color="statusColor[agent.status]">{{ statusText[agent.status] }}</a-tag>
            <a-tag v-if="agent.dirty" color="warning">有未发布修改</a-tag>
            <a-tag v-if="agent.isDefault" color="processing">企业默认</a-tag>
          </div>
          <p>{{ agent.description || '暂无描述' }}</p>
          <div class="meta">
            {{ visibilityLabel(agent.visibility) }} · {{ agent.kbCount }} 个知识库 · {{ formatDateTime(agent.updatedAt) }}
          </div>
          <div class="actions">
            <a-button v-auth="'rag:agent:update'" type="link" @click="openEdit(agent)">编辑</a-button>
            <a-button v-if="agent.status === 'PUBLISHED'" type="link" @click="openChat(agent)">问答</a-button>
            <a-button
              v-if="agent.status === 'DRAFT' || agent.dirty"
              v-auth="'rag:agent:publish'"
              type="link"
              @click="onPublish(agent)"
            >
              {{ agent.dirty ? '发布更新' : '发布' }}
            </a-button>
            <a-button v-if="agent.status === 'PUBLISHED'" v-auth="'rag:agent:publish'" type="link" @click="onDisable(agent)">停用</a-button>
            <a-button v-if="agent.status === 'DISABLED'" v-auth="'rag:agent:publish'" type="link" @click="onEnable(agent)">启用</a-button>
            <a-button
              v-if="agent.status === 'PUBLISHED' && !agent.isDefault"
              v-auth="'rag:agent:publish'"
              type="link"
              @click="onDefault(agent)"
            >
              设为默认
            </a-button>
            <a-button v-auth="'rag:agent:delete'" type="link" danger @click="onDelete(agent)">删除</a-button>
          </div>
        </article>
      </div>
    </a-spin>
  </PageCard>
</template>

<style scoped lang="less">
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
  border: 1px solid #eef0f5;
  border-radius: 10px;

  header strong {
    font-size: 15px;
  }

  p {
    min-height: 40px;
    margin: 0;
    color: #5c657a;
  }
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.meta {
  color: #8b93a7;
  font-size: 12px;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  margin: 0 -8px;
  padding-top: 8px;
  border-top: 1px solid #f0f2f6;
}
</style>
