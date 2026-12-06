<script setup lang="ts">
import { fetchAffairSummary } from '@/api/affair'
import { fetchWorkbench } from '@/api/rag'
import ChatWorkspace from '@/views/rag/chat/index.vue'
import { useUserStore } from '@/stores/user'
import type { AffairSummary } from '@/types/affair'
import type { WorkbenchOverview, WorkbenchRank } from '@/types/rag'
import { CommentOutlined } from '@ant-design/icons-vue'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const userStore = useUserStore()
const loading = ref(false)
const trend = ref<'count' | 'token'>('count')
const overview = ref<WorkbenchOverview | null>(null)
const affairs = ref<AffairSummary>({ pendingForMe: 0, mine: 0, minePending: 0 })
const floatOpen = ref(false)
const floatLeft = ref(248)
const floatTop = ref(96)
const chatRef = ref<{ openTarget: () => { conversationId?: string; pick?: string } } | null>(null)

const todayText = new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  day: 'numeric',
  weekday: 'long',
}).format(new Date())

const cards = computed(() => {
  const data = overview.value
  return [
    ['已发布智能体', data?.publishedAgents ?? 0, '当前企业'],
    ['知识库', data?.knowledges ?? 0, '我能看到的'],
    ['文档', data?.documents ?? 0, '我能看到的'],
    ['今日问答', data?.todayQuestions ?? 0, '本企业提问'],
    ['今日 Token', data?.todayTokens ?? 0, '尚未统计'],
    ['无答案率', `${data?.noAnswerRate ?? 0}%`, '兜底回答占比'],
  ]
})

const mineNote = computed(() =>
  affairs.value.minePending ? `${affairs.value.minePending} 条审批中` : '暂无审批中',
)

const series = computed(() =>
  trend.value === 'token' ? overview.value?.tokenCounts ?? [] : overview.value?.questionCounts ?? [],
)
const chart = computed(() => buildChart(series.value, overview.value?.days ?? []))

async function load() {
  loading.value = true
  try {
    const [board, summary] = await Promise.all([
      fetchWorkbench(),
      fetchAffairSummary().catch(() => null),
    ])
    overview.value = board
    if (summary) affairs.value = summary
  } finally {
    loading.value = false
  }
}

function openFull() {
  const target = chatRef.value?.openTarget() ?? {}
  const query: Record<string, string> = {}
  if (target.conversationId) query.conversationId = target.conversationId
  else if (target.pick) query.pick = target.pick
  floatOpen.value = false
  void router.push({ path: '/agent/chat', query })
}

function onDragStart(event: PointerEvent) {
  if ((event.target as HTMLElement).closest('button')) return
  const startX = event.clientX
  const startY = event.clientY
  const originLeft = floatLeft.value
  const originTop = floatTop.value
  const move = (next: PointerEvent) => {
    floatLeft.value = clamp(originLeft + next.clientX - startX, 12, window.innerWidth - 360)
    floatTop.value = clamp(originTop + next.clientY - startY, 60, window.innerHeight - 160)
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function buildChart(values: number[], labels: string[]) {
  const width = 640
  const height = 220
  const padL = 36
  const padR = 12
  const padT = 16
  const padB = 28
  const max = Math.max(...values, 1)
  const innerW = width - padL - padR
  const innerH = height - padT - padB
  const coords = values.map((value, index) => {
    const x = padL + (values.length <= 1 ? innerW / 2 : (index * innerW) / (values.length - 1))
    const y = padT + innerH - (value / max) * innerH
    return [x, y]
  })
  const line = coords.map((point, index) => `${index ? 'L' : 'M'}${point[0].toFixed(1)},${point[1].toFixed(1)}`).join(' ')
  const area = coords.length
    ? `${line} L${coords[coords.length - 1][0].toFixed(1)},${padT + innerH} L${coords[0][0].toFixed(1)},${padT + innerH} Z`
    : ''
  return { width, height, line, area, coords, labels, base: padT + innerH }
}

function rankWidth(item: WorkbenchRank, list: WorkbenchRank[]) {
  const max = Math.max(...list.map((row) => row.count), 1)
  return `${Math.round((item.count / max) * 100)}%`
}

onMounted(() => {
  void load()
})
</script>

<template>
  <a-spin :spinning="loading">
    <section class="dash">
      <header class="dash-head">
        <p>{{ todayText }}</p>
        <h2>欢迎回来，{{ userStore.user?.employeeName || userStore.user?.nickname }}</h2>
        <p>{{ userStore.user?.companyName }} · {{ userStore.user?.deptName }}</p>
      </header>
      <div class="kpis">
        <router-link class="kpi link" to="/affairs/approve">
          <span class="kpi-copy"><span>待我审批</span><em>请假与用印</em></span>
          <b>{{ affairs.pendingForMe }}</b>
        </router-link>
        <router-link class="kpi link" to="/affairs/mine">
          <span class="kpi-copy"><span>我的申请</span><em>{{ mineNote }}</em></span>
          <b>{{ affairs.mine }}</b>
        </router-link>
      </div>
      <div class="kpis">
        <article v-for="[label, value, note] in cards" :key="label" class="kpi">
          <span>{{ label }}</span>
          <b>{{ value }}</b>
          <em>{{ note }}</em>
        </article>
      </div>
      <div class="boards">
        <article class="panel">
          <div class="panel-head">
            <div>
              <h3>近 7 日趋势</h3>
              <p>按自然日汇总</p>
            </div>
            <a-radio-group v-model:value="trend" button-style="solid" size="small">
              <a-radio-button value="count">问答次数</a-radio-button>
              <a-radio-button value="token">Token</a-radio-button>
            </a-radio-group>
          </div>
          <svg class="chart" :viewBox="`0 0 ${chart.width} ${chart.height}`" role="img" aria-label="近 7 日趋势">
            <path v-if="chart.area" :d="chart.area" class="area" />
            <path v-if="chart.line" :d="chart.line" class="line" />
            <g v-for="(point, index) in chart.coords" :key="chart.labels[index]">
              <circle :cx="point[0]" :cy="point[1]" r="3.5" />
              <text :x="point[0]" :y="chart.base + 18" text-anchor="middle">{{ chart.labels[index] }}</text>
            </g>
          </svg>
        </article>
        <article class="panel">
          <h3>使用排行</h3>
          <section>
            <h4>知识库检索</h4>
            <p v-if="!overview?.knowledgeRank.length" class="quiet">近 7 日还没有检索</p>
            <div v-for="item in overview?.knowledgeRank ?? []" :key="item.name" class="rank">
              <span>{{ item.name }}</span>
              <i><b :style="{ width: rankWidth(item, overview?.knowledgeRank ?? []) }" /></i>
              <em>{{ item.count }}</em>
            </div>
          </section>
          <section>
            <h4>智能体问答</h4>
            <p v-if="!overview?.agentRank.length" class="quiet">近 7 日还没有提问</p>
            <div v-for="item in overview?.agentRank ?? []" :key="item.name" class="rank">
              <span>{{ item.name }}</span>
              <i><b :style="{ width: rankWidth(item, overview?.agentRank ?? []) }" /></i>
              <em>{{ item.count }}</em>
            </div>
          </section>
        </article>
      </div>
    </section>
  </a-spin>

  <button v-if="!floatOpen" class="fab" type="button" @click="floatOpen = true">
    <CommentOutlined />
    问答
  </button>
  <section
    v-else
    class="float"
    :style="{ left: `${floatLeft}px`, top: `${floatTop}px` }"
  >
    <header class="float-head" @pointerdown="onDragStart">
      <strong>智能体问答</strong>
      <span>
        <button type="button" @click="openFull">在智能体问答中打开</button>
        <button type="button" @click="floatOpen = false">关闭</button>
      </span>
    </header>
    <div class="float-body">
      <ChatWorkspace ref="chatRef" variant="float" />
    </div>
  </section>
</template>

<style scoped lang="less">
.dash {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dash-head {
  padding: 8px 4px 0;

  h2 {
    margin: 4px 0;
    color: #1f2430;
    font-size: 22px;
  }

  p {
    margin: 0;
    color: #8b93a7;
  }
}

.kpis {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
}

.kpi {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 108px;
  padding: 16px;
  background: #fff;
  border-radius: 10px;

  span,
  em {
    color: #8b93a7;
    font-size: 12px;
    font-style: normal;
  }

  b {
    color: #1f2430;
    font-size: 28px;
    line-height: 1.1;
  }
}

.kpi.link {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  min-height: 92px;
  color: inherit;
  text-decoration: none;

  b {
    margin: 0;
    font-size: 30px;
  }

  &:hover {
    box-shadow: 0 4px 14px rgba(36, 48, 86, 0.08);
  }
}

.kpi-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.boards {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(280px, 0.8fr);
  gap: 12px;
}

.panel {
  padding: 16px;
  background: #fff;
  border-radius: 10px;

  h3 {
    margin: 0 0 12px;
    font-size: 15px;
  }

  h4 {
    margin: 14px 0 8px;
    color: #333;
    font-size: 16px;
    font-weight: 600;
  }
}

.panel-head {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  justify-content: space-between;

  p {
    margin: 4px 0 0;
    color: #8b93a7;
    font-size: 12px;
  }
}

.chart {
  width: 100%;
  height: 220px;
  margin-top: 8px;

  .area {
    fill: rgba(58, 103, 232, 0.12);
  }

  .line {
    fill: none;
    stroke: #3a67e8;
    stroke-width: 2;
  }

  circle {
    fill: #3a67e8;
  }

  text {
    fill: #8b93a7;
    font-size: 11px;
  }
}

.rank {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr) 28px;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
  font-size: 13px;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  i {
    display: block;
    height: 8px;
    overflow: hidden;
    background: #f0f2f6;
    border-radius: 99px;
  }

  b {
    display: block;
    height: 100%;
    background: #3a67e8;
    border-radius: 99px;
  }

  em {
    color: #5c657a;
    font-style: normal;
    text-align: right;
  }
}

.quiet {
  margin: 0;
  color: #8b93a7;
  font-size: 12px;
}

.fab {
  position: fixed;
  right: 28px;
  bottom: 28px;
  z-index: 20;
  display: inline-flex;
  gap: 6px;
  align-items: center;
  height: 44px;
  padding: 0 16px;
  color: #fff;
  background: #3a67e8;
  border: 0;
  border-radius: 22px;
  box-shadow: 0 8px 20px rgba(58, 103, 232, 0.28);
  cursor: pointer;
}

.float {
  position: fixed;
  z-index: 30;
  display: flex;
  flex-direction: column;
  width: min(720px, calc(100vw - 24px));
  height: min(640px, calc(100vh - 120px));
  overflow: hidden;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 16px 48px rgba(31, 36, 48, 0.18);
}

.float-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  cursor: move;
  border-bottom: 1px solid #eef0f4;

  button {
    margin-left: 8px;
    color: #3a67e8;
    background: transparent;
    border: 0;
    cursor: pointer;
  }
}

.float-body {
  flex: 1;
  min-height: 0;
  padding: 8px;
  background: #f3f5f9;

  :deep(.chat-page) {
    height: 100%;
  }
}

@media (max-width: 900px) {
  .boards {
    grid-template-columns: 1fr;
  }

  .kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .float {
    left: 8px !important;
    width: calc(100vw - 16px);
    height: calc(100vh - 80px);
  }
}
</style>
