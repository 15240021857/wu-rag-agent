<script setup lang="ts">
import { decideAffair, fetchAffairs } from '@/api/affair'
import PageCard from '@/components/PageCard.vue'
import type { AffairBox, AffairItem } from '@/types/affair'
import { formatDateTime } from '@/utils/format'
import { PlusOutlined } from '@ant-design/icons-vue'
import { message } from 'ant-design-vue'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const route = useRoute()
const router = useRouter()
const loading = ref(false)
const rows = ref<AffairItem[]>([])

const kind = computed(() => {
  if (route.path.startsWith('/affairs/leave')) return 'leave'
  if (route.path.startsWith('/affairs/seal')) return 'seal'
  return ''
})

const box = computed<AffairBox>(() => {
  if (route.path === '/affairs/mine') return 'mine'
  if (route.path === '/affairs/approve') return 'approve'
  const value = route.query.box
  if (value === 'approve' || value === 'mine' || value === 'all') return value
  return 'all'
})

const title = computed(() => {
  if (kind.value === 'leave') return '请假'
  if (kind.value === 'seal') return '用印申请'
  return box.value === 'mine' ? '我的申请' : '待我审批'
})

const emptyText = computed(() => (box.value === 'approve' ? '没有待审批的申请' : '没有申请'))

const columns = [
  { title: '事项', dataIndex: 'title', key: 'title' },
  { title: '类型', dataIndex: 'typeLabel', key: 'typeLabel', width: 90 },
  { title: '申请人', key: 'applicant', width: 180 },
  { title: '说明', dataIndex: 'summary', key: 'summary' },
  { title: '状态', key: 'status', width: 100 },
  { title: '更新时间', key: 'updatedAt', width: 170 },
  { title: '操作', key: 'action', width: 160 },
]

watch(
  () => [route.path, box.value, kind.value] as const,
  () => {
    void load()
  },
  { immediate: true },
)

async function load() {
  loading.value = true
  try {
    rows.value = await fetchAffairs(box.value, kind.value || undefined)
  } catch {
    rows.value = []
  } finally {
    loading.value = false
  }
}

function openBox(next: AffairBox) {
  void router.replace({ path: route.path, query: { box: next } })
}

function onBoxChange(event: Event) {
  const value = (event.target as HTMLInputElement | null)?.value
  if (value === 'approve' || value === 'mine' || value === 'all') openBox(value)
}

function openCreate() {
  void router.push(`/affairs/${kind.value}/form`)
}

function openEdit(row: AffairItem) {
  void router.push({ path: `/affairs/${row.type}/form`, query: { id: row.id } })
}

async function onDecide(row: AffairItem, status: 'APPROVED' | 'REJECTED') {
  await decideAffair(row.id, status)
  message.success(status === 'APPROVED' ? '已通过' : '已驳回')
  await load()
}

function statusColor(status: AffairItem['status']) {
  if (status === 'APPROVED') return 'green'
  if (status === 'REJECTED') return 'red'
  return 'orange'
}
</script>

<template>
  <PageCard :title="title">
    <template #extra>
      <span v-if="!kind" class="quiet">请假、用印，全部类型</span>
      <a-button v-else type="primary" @click="openCreate">
        <PlusOutlined />
        新增
      </a-button>
    </template>
    <a-radio-group v-if="kind" :value="box" button-style="solid" class="tabs" @change="onBoxChange">
      <a-radio-button value="approve">待我审批</a-radio-button>
      <a-radio-button value="mine">我的申请</a-radio-button>
      <a-radio-button value="all">全部</a-radio-button>
    </a-radio-group>
    <a-table
      :columns="columns"
      :data-source="rows"
      :loading="loading"
      :pagination="false"
      row-key="id"
      :locale="{ emptyText }"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'applicant'">{{ record.applicantName }} · {{ record.deptName }}</template>
        <template v-else-if="column.key === 'status'">
          <a-tag :color="statusColor(record.status)">{{ record.statusLabel }}</a-tag>
        </template>
        <template v-else-if="column.key === 'updatedAt'">{{ formatDateTime(record.updatedAt) }}</template>
        <template v-else-if="column.key === 'action'">
          <a-button v-if="record.canEdit" type="link" size="small" @click="openEdit(record)">编辑</a-button>
          <a-button v-if="record.canDecide" type="link" size="small" @click="onDecide(record, 'APPROVED')">通过</a-button>
          <a-button v-if="record.canDecide" type="link" size="small" danger @click="onDecide(record, 'REJECTED')">驳回</a-button>
        </template>
      </template>
    </a-table>
  </PageCard>
</template>

<style scoped lang="less">
.quiet {
  color: #8b93a7;
  font-size: 13px;
}

.tabs {
  margin-bottom: 14px;
}
</style>
