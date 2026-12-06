<script setup lang="ts">
import { createAffair, fetchAffair, fetchAffairApprovers, fetchAffairKinds, updateAffair } from '@/api/affair'
import PageCard from '@/components/PageCard.vue'
import type { AffairApprover, AffairField, AffairKind } from '@/types/affair'
import { message } from 'ant-design-vue'
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const route = useRoute()
const router = useRouter()
const loading = ref(false)
const saving = ref(false)
const locked = ref(false)
const kinds = ref<AffairKind[]>([])
const approvers = ref<AffairApprover[]>([])
const approverId = ref('')
const detail = reactive<Record<string, string | number | undefined>>({})

const type = computed(() => (typeof route.params.type === 'string' ? route.params.type : ''))
const affairId = computed(() => (typeof route.query.id === 'string' ? route.query.id : ''))
const kind = computed(() => kinds.value.find((item) => item.key === type.value))
const title = computed(() => {
  const name = kind.value?.label ?? '申请'
  if (!affairId.value) return `新建${name === '用印' ? '用印申请' : name}`
  return `编辑${name === '用印' ? '用印申请' : name}`
})

const fieldRows = computed(() => {
  const rows: AffairField[][] = []
  for (const field of kind.value?.fields ?? []) {
    const last = rows[rows.length - 1]
    if (field.pair && last?.length === 1 && last[0]?.pair === field.pair) last.push(field)
    else rows.push([field])
  }
  return rows
})

watch(
  () => [type.value, affairId.value] as const,
  () => {
    void load()
  },
  { immediate: true },
)

async function load() {
  loading.value = true
  locked.value = false
  approverId.value = ''
  for (const key of Object.keys(detail)) delete detail[key]
  try {
    const [kindRows, people] = await Promise.all([fetchAffairKinds(), fetchAffairApprovers()])
    kinds.value = kindRows
    approvers.value = people
    if (!kind.value) return
    if (!affairId.value) return
    const current = await fetchAffair(affairId.value)
    if (current.type !== type.value) return
    locked.value = !current.canEdit
    approverId.value = current.approverId
    for (const field of kind.value.fields) detail[field.key] = current.detail[field.key]
  } finally {
    loading.value = false
  }
}

function back() {
  const path = kind.value ? `/affairs/${kind.value.key}` : '/affairs/mine'
  void router.push({ path, query: { box: 'mine' } })
}

async function onSubmit() {
  if (!kind.value || locked.value || saving.value) return
  if (!approverId.value) {
    message.warning('请选择审批人')
    return
  }
  const body = {
    type: kind.value.key,
    approverId: approverId.value,
    detail: Object.fromEntries(
      kind.value.fields.map((field) => [field.key, detail[field.key] ?? '']),
    ) as Record<string, string | number>,
  }
  saving.value = true
  try {
    if (affairId.value) await updateAffair(affairId.value, body)
    else await createAffair(body)
    message.success('已提交')
    back()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <a-spin :spinning="loading">
    <PageCard :title="title">
      <template #extra>
        <a-button @click="back">返回</a-button>
      </template>
      <p v-if="!kind && !loading" class="quiet">没有这种申请</p>
      <a-form v-else layout="vertical" class="form">
        <p v-if="locked" class="quiet">已通过的申请不能修改。</p>
        <template v-for="(row, index) in fieldRows" :key="index">
          <div :class="row.length > 1 ? 'pair' : ''">
            <a-form-item v-for="field in row" :key="field.key" :label="field.label">
              <a-select
                v-if="field.input === 'select'"
                v-model:value="detail[field.key]"
                :disabled="locked"
                :options="(field.options ?? []).map((item) => ({ label: item, value: item }))"
              />
              <a-date-picker
                v-else-if="field.input === 'date'"
                v-model:value="detail[field.key]"
                value-format="YYYY-MM-DD"
                :disabled="locked"
                style="width: 100%"
              />
              <a-input-number
                v-else-if="field.input === 'number'"
                v-model:value="detail[field.key]"
                :disabled="locked"
                :min="field.min"
                :step="field.step"
                style="width: 100%"
              />
              <a-textarea v-else v-model:value="detail[field.key]" :disabled="locked" :maxlength="field.maxLength" :rows="3" />
            </a-form-item>
          </div>
        </template>
        <a-form-item label="审批人">
          <a-select
            v-model:value="approverId"
            :disabled="locked"
            show-search
            option-filter-prop="label"
            :options="approvers.map((item) => ({ label: item.deptName ? `${item.name}（${item.deptName}）` : item.name, value: item.id }))"
            placeholder="选择审批人"
          />
        </a-form-item>
        <a-button v-if="!locked && kind" type="primary" :loading="saving" @click="onSubmit">提交</a-button>
      </a-form>
    </PageCard>
  </a-spin>
</template>

<style scoped lang="less">
.form {
  max-width: 640px;
}

.pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.quiet {
  color: #8b93a7;
}
</style>
