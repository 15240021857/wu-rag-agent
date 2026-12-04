<script setup lang="ts">
import { createAgent, fetchAgent, fetchKnowledges, publishAgent, saveAgentDraft } from '@/api/rag'
import { fetchDepts } from '@/api/dept'
import { fetchUsers } from '@/api/user'
import ArrangeDebug from '@/views/rag/agent/ArrangeDebug.vue'
import type { AgentDraft, AgentStatus, Knowledge, KnowledgeVisibility } from '@/types/rag'
import type { Dept, User } from '@/types/system'
import { message } from 'ant-design-vue'
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const DEFAULT_PROMPT = `- 你是企业知识库助手。根据资料回答，资料没有的兜底回答在资料中没找到相关内容，
- 回答里用资料编号标注依据。
- 如果提问有不明确的地方，要先引导用户补充信息，禁止乱回答，禁止编造信息。
- 只回答用户提问的这个归属者的文件内容，不要透露不属于这个归属者的内容。注意其他归属者的隐私。`

const TOOLS = [
  { value: 'search_kb', label: '知识库检索' },
  { value: 'clock', label: '当前时间' },
]

const route = useRoute()
const router = useRouter()
const loading = ref(false)
const saving = ref(false)
const knowledges = ref<Knowledge[]>([])
const depts = ref<Array<{ label: string; value: string }>>([])
const users = ref<Array<{ label: string; value: string }>>([])
const status = ref<AgentStatus | ''>('')
const dirty = ref(false)

const form = reactive<AgentDraft>({
  name: '',
  description: '',
  prompt: DEFAULT_PROMPT,
  visibility: 'PUBLIC',
  kbIds: [],
  tools: ['search_kb'],
  deptIds: [],
  userIds: [],
})

const agentId = computed(() => (typeof route.query.id === 'string' ? route.query.id : ''))

const statusText = computed(() => {
  if (!agentId.value) return '未保存'
  if (dirty.value) return '有未发布修改'
  if (status.value === 'PUBLISHED') return '已发布'
  if (status.value === 'DISABLED') return '已停用'
  return '草稿'
})

async function loadKnowledges() {
  const page = await fetchKnowledges({ pageNum: 1, pageSize: 100, name: '' })
  knowledges.value = page.list
}

async function loadAgent() {
  if (!agentId.value) return
  const agent = await fetchAgent(agentId.value)
  form.name = agent.name
  form.description = agent.description
  form.prompt = agent.prompt
  form.visibility = agent.visibility
  form.kbIds = [...agent.kbIds]
  form.tools = [...agent.tools]
  form.deptIds = [...(agent.deptIds ?? [])]
  form.userIds = [...(agent.userIds ?? [])]
  status.value = agent.status
  dirty.value = agent.dirty
}

function payload(): AgentDraft {
  return {
    name: form.name.trim(),
    description: form.description.trim(),
    prompt: form.prompt,
    visibility: form.visibility as KnowledgeVisibility,
    kbIds: [...form.kbIds],
    tools: [...form.tools],
    deptIds: form.visibility === 'CUSTOM' ? [...form.deptIds] : [],
    userIds: form.visibility === 'CUSTOM' ? [...form.userIds] : [],
  }
}

function flattenDepts(nodes: Dept[], into: Dept[] = []) {
  for (const node of nodes) {
    into.push(node)
    if (node.children?.length) flattenDepts(node.children, into)
  }
  return into
}

async function loadAudience() {
  const [deptPage, userPage] = await Promise.all([
    fetchDepts({ pageNum: 1, pageSize: 200 }),
    fetchUsers({ pageNum: 1, pageSize: 200 }),
  ])
  depts.value = flattenDepts(deptPage.list).map((item) => ({ label: item.name, value: item.id }))
  users.value = userPage.list.map((item) => ({
    label: userLabel(item),
    value: item.id,
  }))
}

function userLabel(item: User) {
  const name = item.employeeName || item.nickname || item.username
  return item.deptName ? `${name}（${item.deptName}）` : name
}

/** 把当前表单存成草稿，返回智能体 id。名称为空时返回空字符串。 */
async function persistDraft() {
  if (!form.name.trim()) {
    message.warning('请填写智能体名称')
    return ''
  }
  saving.value = true
  try {
    const body = payload()
    if (!agentId.value) {
      const created = await createAgent(body)
      await router.replace({ path: '/agent/arrange', query: { id: created.id } })
      status.value = created.status
      dirty.value = created.dirty
      return created.id
    }
    const saved = await saveAgentDraft(agentId.value, body)
    status.value = saved.status
    dirty.value = saved.dirty
    return agentId.value
  } finally {
    saving.value = false
  }
}

async function onSave() {
  const id = await persistDraft()
  if (!id) return
  message.success(dirty.value ? '已保存，尚未覆盖线上配置' : '已保存草稿')
}

async function onPublish() {
  const id = await persistDraft()
  if (!id) return
  saving.value = true
  try {
    const published = await publishAgent(id)
    status.value = published.status
    dirty.value = published.dirty
    message.success('已发布')
  } finally {
    saving.value = false
  }
}

onMounted(async () => {
  loading.value = true
  try {
    await Promise.all([loadKnowledges(), loadAudience(), loadAgent()])
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <a-spin :spinning="loading">
    <section class="arrange">
      <a-form layout="vertical" class="form">
        <header class="head">
          <h2>{{ agentId ? '编辑智能体' : '创建智能体' }}</h2>
          <a-tag color="processing">{{ statusText }}</a-tag>
        </header>
        <a-form-item label="名称" required>
          <a-input v-model:value="form.name" :maxlength="40" placeholder="例如：企业知识助手" />
        </a-form-item>
        <a-form-item label="描述">
          <a-input v-model:value="form.description" :maxlength="200" placeholder="员工在列表里看到的一句话" />
        </a-form-item>
        <a-form-item label="系统提示词">
          <a-textarea v-model:value="form.prompt" :rows="8" :maxlength="4000" />
        </a-form-item>
        <a-form-item label="知识库">
          <a-checkbox-group v-model:value="form.kbIds" class="checks">
            <a-checkbox v-for="item in knowledges" :key="item.id" :value="item.id">{{ item.name }}</a-checkbox>
          </a-checkbox-group>
          <div v-if="!knowledges.length" class="quiet">还没有可用的知识库</div>
        </a-form-item>
        <a-form-item label="工具">
          <a-checkbox-group v-model:value="form.tools" class="checks">
            <a-checkbox v-for="item in TOOLS" :key="item.value" :value="item.value">{{ item.label }}</a-checkbox>
          </a-checkbox-group>
        </a-form-item>
        <a-form-item label="发布后的可见范围">
          <a-radio-group v-model:value="form.visibility">
            <a-radio value="PUBLIC">本企业公开</a-radio>
            <a-radio value="CUSTOM">指定部门 + 白名单</a-radio>
          </a-radio-group>
        </a-form-item>
        <template v-if="form.visibility === 'CUSTOM'">
          <a-form-item label="指定部门">
            <a-select
              v-model:value="form.deptIds"
              mode="multiple"
              allow-clear
              show-search
              option-filter-prop="label"
              :options="depts"
              placeholder="选择可以看见这个智能体的部门"
            />
          </a-form-item>
          <a-form-item label="用户白名单">
            <a-select
              v-model:value="form.userIds"
              mode="multiple"
              allow-clear
              show-search
              option-filter-prop="label"
              :options="users"
              placeholder="部门之外还要单独放行的人"
            />
          </a-form-item>
        </template>
        <div class="actions">
          <a-button :loading="saving" @click="onSave">保存草稿</a-button>
          <a-button v-auth="'rag:agent:publish'" type="primary" :loading="saving" @click="onPublish">发布</a-button>
          <a-button type="link" @click="router.push('/agent/manage')">返回列表</a-button>
        </div>
      </a-form>
      <ArrangeDebug :ensure-saved="persistDraft" :agent-id="agentId" />
    </section>
  </a-spin>
</template>

<style scoped lang="less">
.arrange {
  display: flex;
  gap: 24px;
  align-items: flex-start;
  min-height: 100%;
  padding: 16px 18px 24px;
  background: #fff;
  border-radius: 8px;
}

.form {
  flex: 1;
  min-width: 0;
  max-width: 720px;
}

.head {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 16px;

  h2 {
    margin: 0;
    font-size: 16px;
  }
}

.checks {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.quiet {
  margin-top: 6px;
  color: #8b93a7;
  font-size: 12px;
}

.actions {
  display: flex;
  gap: 8px;
}
</style>
