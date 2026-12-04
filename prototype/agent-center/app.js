// 智能体中心交互原型。数据都在内存里，刷新页面即恢复。
// 自由进入：左侧全量历史，右侧选框可改；点已有对话或发出第一条后选框锁住。
// 从智能体管理进入：地址带 agentId，历史按该智能体过滤，选框始终不可改。

// ---------------------------------------------------------------------------
// 假数据
// ---------------------------------------------------------------------------

const DEFAULT_PROMPT = `- 你是企业知识库助手。根据资料回答，资料没有的兜底回答在资料中没找到相关内容，
- 回答里用资料编号标注依据。
- 如果提问有不明确的地方，要先引导用户补充信息，禁止乱回答，禁止编造信息。
- 只回答用户提问的这个归属者的文件内容，不要透露不属于这个归属者的内容。注意其他归属者的隐私。`

const TOOLS = [
  { id: 'search_kb', name: '知识库检索' },
  { id: 'clock', name: '当前时间' },
]

const DOC_BY_KB = {
  kb1: { name: '员工手册.pdf', text: '年假按司龄分段：满 1 年 5 天，满 10 年 10 天，满 20 年 15 天。试用期请假另行计算。' },
  kb2: { name: '差旅制度.pdf', text: '差旅报销需在返回后 30 日内提交，附行程单、住宿发票和部门负责人签字。' },
  kb3: { name: '验收清单.docx', text: '验收单放在项目文档库的交付目录，需双方项目经理签字后归档。' },
  kb4: { name: '报销管理办法.pdf', text: '费用报销单需部门负责人和财务复核。单笔超过 5,000 元需分管领导审批。' },
  kb5: { name: '合同审批流程.pdf', text: '合同按金额分级审批：10 万以内部门负责人，10 万至 50 万加分管领导，超过 50 万提交总经理。' },
}

const state = {
  path: '/dashboard',
  query: {},
  tabs: [{ path: '/dashboard', hash: '/dashboard', title: '工作台', closable: false }],
  activeTab: '/dashboard',
  company: { name: '小昊科技', defaultAgentId: 'a1' },
  trend: 'count',
  metrics: {
    counts: [42, 55, 48, 63, 51, 70, 86],
    tokens: [12000, 15000, 13200, 18000, 14600, 21000, 24600],
  },
  kbRank: [
    { name: '员工手册', value: 1280 },
    { name: '制度汇编', value: 960 },
    { name: '项目文档', value: 740 },
    { name: '财务制度', value: 510 },
    { name: '合同资料', value: 260 },
  ],
  agentRank: [
    { id: 'a1', name: '企业知识助手', value: 640 },
    { id: 'a3', name: '财务报销助手', value: 410 },
    { id: 'a2', name: '项目交付助手', value: 280 },
    { id: 'a4', name: '合同审查助手', value: 190 },
    { id: 'a6', name: '旧版客服', value: 120 },
  ],
  knowledges: [
    { id: 'kb1', name: '员工手册', desc: '假期、考勤、入职与行为规范', visibility: '本企业公开', docs: 3, owner: '管理员', updatedAt: '2026-12-02 18:20' },
    { id: 'kb2', name: '制度汇编', desc: '差旅、报销和行政制度', visibility: '本企业公开', docs: 2, owner: '管理员', updatedAt: '2026-12-01 11:06' },
    { id: 'kb3', name: '项目文档', desc: '交付、验收和项目过程文件', visibility: '指定部门 + 白名单', docs: 2, owner: '管理员', updatedAt: '2026-11-28 09:40' },
    { id: 'kb4', name: '财务制度', desc: '费用报销与付款审批', visibility: '指定部门 + 白名单', docs: 2, owner: '管理员', updatedAt: '2026-11-26 16:12' },
    { id: 'kb5', name: '合同资料', desc: '合同审批层级与所需材料', visibility: '本企业公开', docs: 1, owner: '管理员', updatedAt: '2026-11-20 10:00' },
  ],
  documents: [
    { name: '员工手册.pdf', kb: 'kb1', status: '已完成', updatedAt: '2026-12-02 18:20' },
    { name: '考勤说明.docx', kb: 'kb1', status: '处理中', updatedAt: '2026-12-03 09:02' },
    { name: '入职清单.pdf', kb: 'kb1', status: '已完成', updatedAt: '2026-11-30 14:18' },
    { name: '差旅制度.pdf', kb: 'kb2', status: '已完成', updatedAt: '2026-12-01 11:06' },
    { name: '行政规范.docx', kb: 'kb2', status: '已完成', updatedAt: '2026-11-22 09:30' },
    { name: '验收清单.docx', kb: 'kb3', status: '已完成', updatedAt: '2026-11-28 09:40' },
    { name: '交付模板.pptx', kb: 'kb3', status: '处理中', updatedAt: '2026-12-03 08:16' },
    { name: '报销管理办法.pdf', kb: 'kb4', status: '已完成', updatedAt: '2026-11-26 16:12' },
    { name: '付款审批表.xlsx', kb: 'kb4', status: '已完成', updatedAt: '2026-11-18 15:44' },
    { name: '合同审批流程.pdf', kb: 'kb5', status: '已完成', updatedAt: '2026-11-20 10:00' },
  ],
  agents: [],
  conversations: [],
  kbKeyword: '',
  docKeyword: '',
  docKb: '',
  arrange: null,
  debugLogs: {},
  debugDraft: '',
  chat: blankChat(),
  float: {
    open: false,
    x: 232,
    y: 108,
    width: 720,
    ...blankChat(),
  },
  picker: null,
  modal: null,
  toast: '',
  navOpen: false,
}

function blankChat() {
  return {
    mode: 'free',
    lockedAgentId: null,
    activeConversationId: null,
    selectedAgentId: 'a1',
    selectorLocked: false,
    draft: '',
    tab: 'dialog',
    traceId: '',
    historyOpen: false,
  }
}

function config(prompt, kbIds, tools, visibility) {
  return { prompt, kbIds, tools, visibility }
}

state.agents = [
  {
    id: 'a1',
    name: '企业知识助手',
    desc: '回答假期、考勤和入职问题，并标注资料编号。',
    status: 'published',
    dirty: false,
    owner: '管理员',
    updatedAt: '2026-12-02 21:12',
    draft: config(DEFAULT_PROMPT, ['kb1', 'kb2'], ['search_kb'], 'PUBLIC'),
    published: config(DEFAULT_PROMPT, ['kb1', 'kb2'], ['search_kb'], 'PUBLIC'),
  },
  {
    id: 'a2',
    name: '项目交付助手',
    desc: '查询验收、交付和项目过程文件。',
    status: 'published',
    dirty: true,
    owner: '管理员',
    updatedAt: '2026-12-03 08:40',
    published: config('只根据项目文档回答交付和验收问题，资料没有就说明没有。', ['kb3'], ['search_kb'], 'PUBLIC'),
    draft: config('只根据项目文档和员工手册回答交付、验收和项目组请假问题。', ['kb3', 'kb1'], ['search_kb'], 'PUBLIC'),
  },
  {
    id: 'a3',
    name: '财务报销助手',
    desc: '解释报销材料、额度和审批路径。',
    status: 'published',
    dirty: false,
    owner: '管理员',
    updatedAt: '2026-12-01 19:05',
    draft: config('根据财务制度回答报销问题，金额和时限必须引用原文。', ['kb4', 'kb2'], ['search_kb'], 'CUSTOM'),
    published: config('根据财务制度回答报销问题，金额和时限必须引用原文。', ['kb4', 'kb2'], ['search_kb'], 'CUSTOM'),
  },
  {
    id: 'a4',
    name: '合同审查助手',
    desc: '说明合同审批层级和所需材料。',
    status: 'published',
    dirty: false,
    owner: '管理员',
    updatedAt: '2026-11-29 17:22',
    draft: config('根据合同资料回答审批层级，金额分界必须引用原文。', ['kb5'], ['search_kb', 'clock'], 'PUBLIC'),
    published: config('根据合同资料回答审批层级，金额分界必须引用原文。', ['kb5'], ['search_kb', 'clock'], 'PUBLIC'),
  },
  {
    id: 'a5',
    name: '招聘助手',
    desc: '草稿，尚未对员工开放。',
    status: 'draft',
    dirty: false,
    owner: '管理员',
    updatedAt: '2026-12-03 10:18',
    draft: config('协助整理岗位要求和面试问题。', ['kb5'], ['search_kb'], 'PUBLIC'),
    published: null,
  },
  {
    id: 'a6',
    name: '旧版客服',
    desc: '已停用，历史对话仍可查看。',
    status: 'disabled',
    dirty: false,
    owner: '管理员',
    updatedAt: '2026-11-20 18:11',
    draft: config('旧版客服提示词。', ['kb1'], ['search_kb'], 'PUBLIC'),
    published: config('旧版客服提示词。', ['kb1'], ['search_kb'], 'PUBLIC'),
  },
]

function messagePair(question, answer, cite, trace) {
  return [
    { role: 'user', content: question },
    { role: 'assistant', content: answer, citations: cite ? [cite] : [], trace },
  ]
}

state.conversations = [
  {
    id: 'c1',
    agentId: 'a1',
    title: '年假天数怎么算',
    updatedAt: '2026-12-03 09:12',
    messages: messagePair(
      '年假天数怎么算？',
      '按司龄分段计算。满 1 年 5 天，满 10 年 10 天，满 20 年 15 天 [1]。',
      { no: 1, ...DOC_BY_KB.kb1 },
      [
        { title: 'search_kb', detail: 'query：年假天数怎么算' },
        { title: '命中', detail: '[1] 员工手册.pdf' },
        { title: '生成回答', detail: '使用已发布配置「企业知识助手」' },
      ],
    ),
  },
  {
    id: 'c2',
    agentId: 'a3',
    title: '差旅报销要哪些材料',
    updatedAt: '2026-12-02 16:40',
    messages: messagePair(
      '差旅报销要哪些材料？',
      '返回后 30 日内提交，需要行程单、住宿发票和部门负责人签字 [1]。',
      { no: 1, ...DOC_BY_KB.kb2 },
      [
        { title: 'search_kb', detail: 'query：差旅报销要哪些材料' },
        { title: '命中', detail: '[1] 差旅制度.pdf' },
      ],
    ),
  },
  {
    id: 'c3',
    agentId: 'a2',
    title: '验收单放在哪个目录',
    updatedAt: '2026-12-02 11:05',
    messages: messagePair(
      '验收单放在哪个目录？',
      '放在项目文档库的交付目录，需双方项目经理签字后归档 [1]。',
      { no: 1, ...DOC_BY_KB.kb3 },
      [
        { title: 'search_kb', detail: 'query：验收单放在哪个目录' },
        { title: '命中', detail: '[1] 验收清单.docx' },
      ],
    ),
  },
  {
    id: 'c4',
    agentId: 'a4',
    title: '合同审批要几级',
    updatedAt: '2026-12-01 15:20',
    messages: messagePair(
      '一份 30 万的合同要几级审批？',
      '10 万至 50 万需要部门负责人和分管领导审批 [1]。',
      { no: 1, ...DOC_BY_KB.kb5 },
      [
        { title: 'search_kb', detail: 'query：30 万合同需要几级审批' },
        { title: '命中', detail: '[1] 合同审批流程.pdf' },
      ],
    ),
  },
  {
    id: 'c5',
    agentId: 'a1',
    title: '试用期请假算年假吗',
    updatedAt: '2026-11-28 10:02',
    messages: messagePair(
      '试用期请假算不算年假？',
      '试用期请假另行计算，不计入上述年假天数 [1]。',
      { no: 1, ...DOC_BY_KB.kb1 },
      [
        { title: 'search_kb', detail: 'query：试用期请假是否计入年假' },
        { title: '命中', detail: '[1] 员工手册.pdf' },
      ],
    ),
  },
  {
    id: 'c6',
    agentId: 'a6',
    title: '怎么联系人工客服',
    updatedAt: '2026-11-20 18:11',
    messages: messagePair(
      '怎么联系人工客服？',
      '旧版客服已停用。历史回答保留在这条对话里，不能再继续提问。',
      null,
      [{ title: '未调用工具', detail: '该智能体已停用，仅保留历史' }],
    ),
  },
]

state.conversations.forEach((conv) => {
  conv.messages.forEach((item) => {
    item.createdAt = conv.updatedAt
    if (item.role !== 'assistant') return
    item.status = 'done'
    item.elapsedMs = 900 + item.content.length * 18
    item.tokens = 120 + item.content.length * 3
    item.feedback = null
  })
})

state.affairs = [
  { id: 'f1', type: 'leave', title: '年假 2 天', applicant: '李航', dept: '财务部', summary: '12-08 至 12-09', status: '审批中', approver: '管理员', updatedAt: '2026-12-03 09:20', leaveKind: '年假', startDate: '2026-12-08', endDate: '2026-12-09', days: '2', reason: '回老家' },
  { id: 'f2', type: 'seal', title: '项目验收合同', applicant: '王倩', dept: '交付部', summary: '客户验收，合同章', status: '审批中', approver: '管理员', updatedAt: '2026-12-03 08:10', fileName: '项目验收合同', sealKind: '合同章', copies: '2', purpose: '客户验收' },
  { id: 'f3', type: 'leave', title: '事假 0.5 天', applicant: '管理员', dept: '企管部', summary: '12-04 至 12-04', status: '已通过', approver: '张敏', updatedAt: '2026-12-02 17:00', leaveKind: '事假', startDate: '2026-12-04', endDate: '2026-12-04', days: '0.5', reason: '下午办事' },
  { id: 'f4', type: 'seal', title: '营业执照复印件', applicant: '管理员', dept: '企管部', summary: '投标使用，公章', status: '审批中', approver: '张敏', updatedAt: '2026-12-03 11:02', fileName: '营业执照复印件', sealKind: '公章', copies: '1', purpose: '投标使用' },
  { id: 'f5', type: 'leave', title: '调休 1 天', applicant: '管理员', dept: '企管部', summary: '12-11 至 12-11', status: '审批中', approver: '张敏', updatedAt: '2026-12-03 14:20', leaveKind: '调休', startDate: '2026-12-11', endDate: '2026-12-11', days: '1', reason: '加班调休' },
]

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char])
}

function icon(name) {
  const paths = {
    home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1Z"/>',
    hub: '<circle cx="7" cy="8" r="2"/><circle cx="17" cy="8" r="2"/><circle cx="12" cy="16" r="2"/><path d="M8.8 9.2 10.6 14M15.2 9.2 13.4 14M9 8h6"/>',
    set: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.2M12 18.3V20.5M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18"/>',
    chat: '<path d="M5 16.2 4 20l3.6-1.2A8 8 0 1 0 5 16.2Z"/>',
    bot: '<rect x="5" y="8" width="14" height="10" rx="2"/><path d="M12 8V5M9 13h.01M15 13h.01"/>',
    book: '<path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H20v16H7.5A2.5 2.5 0 0 0 5 21.5Z"/><path d="M5 5.5A2.5 2.5 0 0 1 7.5 3"/>',
    file: '<path d="M7 3.5h7l5 5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5V9h5"/>',
    user: '<circle cx="12" cy="8" r="3"/><path d="M5.5 19a6.5 6.5 0 0 1 13 0"/>',
    shield: '<path d="M12 3 5 6v6c0 4 2.8 6.8 7 8 4.2-1.2 7-4 7-8V6Z"/>',
    building: '<path d="M4 20h16M6 20V5h8v15M14 9h4v11M9 8h2M9 12h2M9 16h2"/>',
    dept: '<path d="M4 20V9l8-5 8 5v11"/><path d="M9 20v-6h6v6"/>',
    menu: '<path d="M5 7h14M5 12h14M5 17h14"/>',
    leave: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M8 2.5v3M16 2.5v3M5 9h14"/>',
    seal: '<circle cx="12" cy="12" r="6"/><path d="M9 12h6M12 9v6"/>',
    approve: '<rect x="6" y="3.5" width="12" height="17" rx="2"/><path d="M9 12.5 11 14.5 15.5 10"/>',
    mine: '<circle cx="9" cy="8" r="2.4"/><path d="M4.5 18a4.5 4.5 0 0 1 9 0"/><path d="M15 6.5h5V19h-6"/>',
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ''}</svg>`
}

function agentById(id) {
  return state.agents.find((item) => item.id === id) || null
}

function convById(id) {
  return state.conversations.find((item) => item.id === id) || null
}

function kbName(id) {
  return state.knowledges.find((item) => item.id === id)?.name || id
}

function agentName(id) {
  return agentById(id)?.name || convNameFallback(id)
}

function convNameFallback(agentId) {
  const conv = state.conversations.find((item) => item.agentId === agentId)
  return conv ? agentById(agentId)?.name || '已删除的智能体' : '已删除的智能体'
}

function publishedAgents() {
  return state.agents.filter((item) => item.status === 'published')
}

function visibilityLabel(value) {
  return value === 'CUSTOM' ? '指定部门 + 白名单' : '本企业公开'
}

function formatToken(value) {
  if (value >= 10000) return `${(value / 10000).toFixed(1)} 万`
  return value.toLocaleString('zh-CN')
}

function nowText() {
  const date = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function todayLabel() {
  const date = new Date()
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 星期${'日一二三四五六'[date.getDay()]}`
}

function lastDays() {
  const labels = []
  for (let i = 6; i >= 0; i -= 1) {
    const date = new Date()
    date.setDate(date.getDate() - i)
    labels.push(`${date.getMonth() + 1}/${date.getDate()}`)
  }
  return labels
}

function ctx(scope) {
  return scope === 'float' ? state.float : state.chat
}

function sameConfig(a, b) {
  if (!a || !b) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function showToast(message) {
  state.toast = message
  const el = document.getElementById('toast')
  el.hidden = false
  el.textContent = message
  clearTimeout(showToast.timer)
  showToast.timer = setTimeout(() => {
    state.toast = ''
    el.hidden = true
  }, 2200)
}

// ---------------------------------------------------------------------------
// 路由与页签
// ---------------------------------------------------------------------------

const TITLES = {
  '/dashboard': '工作台',
  '/chat': '智能体问答',
  '/agents': '智能体管理',
  '/arrange': '智能体编排',
  '/kb': '知识库管理',
  '/docs': '文档管理',
  '/affairs/approve': '待我审批',
  '/affairs/mine': '我的申请',
  '/affairs/leave': '请假',
  '/affairs/seal': '用印申请',
  '/affairs/inbox': '办事',
  '/affairs/leave/form': '请假',
  '/affairs/seal/form': '用印申请',
  '/system/user': '用户管理',
  '/system/role': '角色管理',
  '/system/company': '公司管理',
  '/system/dept': '部门管理',
  '/system/menu': '菜单管理',
}

const NAV = [
  { id: 'workbench', name: '工作台', hash: '/dashboard', icon: 'home', children: [
    { name: '工作台', hash: '/dashboard', icon: 'home' },
  ] },
  { id: 'affairs', name: '办事中心', hash: '/affairs/approve', icon: 'approve', children: [
    { name: '待我审批', hash: '/affairs/approve', icon: 'approve' },
    { name: '我的申请', hash: '/affairs/mine', icon: 'mine' },
    { name: '请假', hash: '/affairs/leave', icon: 'leave' },
    { name: '用印申请', hash: '/affairs/seal', icon: 'seal' },
  ] },
  { id: 'center', name: '智能体中心', hash: '/chat', icon: 'hub', children: [
    { name: '智能体问答', hash: '/chat', icon: 'chat' },
    { name: '智能体管理', hash: '/agents', icon: 'bot' },
    { name: '知识库管理', hash: '/kb', icon: 'book' },
    { name: '文档管理', hash: '/docs', icon: 'file' },
  ] },
  { id: 'system', name: '系统管理', hash: '/system/user', icon: 'set', children: [
    { name: '用户管理', hash: '/system/user', icon: 'user' },
    { name: '角色管理', hash: '/system/role', icon: 'shield' },
    { name: '公司管理', hash: '/system/company', icon: 'building' },
    { name: '部门管理', hash: '/system/dept', icon: 'dept' },
    { name: '菜单管理', hash: '/system/menu', icon: 'menu' },
  ] },
]

function parseHash() {
  const raw = (location.hash || '#/dashboard').replace(/^#/, '')
  const [path, qs] = raw.split('?')
  return { path, query: Object.fromEntries(new URLSearchParams(qs || '')) }
}

function sectionOf(path) {
  if (path.startsWith('/system')) return 'system'
  if (path.startsWith('/affairs')) return 'affairs'
  if (path === '/dashboard') return 'workbench'
  return 'center'
}

function tabTitle(path) {
  if (path === '/arrange') {
    if (!state.arrange?.id) return '新建智能体'
    return `编排 · ${state.arrange.name || '智能体'}`
  }
  if (path === '/affairs/leave/form') return state.query.id ? '编辑请假' : '新建请假'
  if (path === '/affairs/seal/form') return state.query.id ? '编辑用印' : '新建用印'
  return TITLES[path] || '页面'
}

function rememberTab() {
  const hash = (location.hash || '#/dashboard').replace(/^#/, '')
  const path = hash.split('?')[0]
  if (!TITLES[path] && path !== '/arrange') return
  const title = tabTitle(path)
  const found = state.tabs.find((item) => item.path === path)
  if (found) {
    found.hash = hash
    found.title = title
  } else {
    state.tabs.push({ path, hash, title, closable: path !== '/dashboard' })
  }
  state.activeTab = path
}

function go(hash) {
  const next = hash.startsWith('#') ? hash : `#${hash}`
  if (location.hash === next) applyRoute()
  else location.hash = next
}

function initChat(query) {
  const conv = query.conversationId ? convById(query.conversationId) : null
  if (query.agentId) {
    const agentOk = query.agentId === conv?.agentId || !conv
    state.chat = {
      mode: 'locked',
      lockedAgentId: query.agentId,
      activeConversationId: agentOk ? conv?.id || null : null,
      selectedAgentId: agentOk && conv ? conv.agentId : query.agentId,
      selectorLocked: true,
      draft: '',
      tab: 'dialog',
      traceId: '',
    }
    return
  }
  if (conv) {
    state.chat = {
      mode: 'free',
      lockedAgentId: null,
      activeConversationId: conv.id,
      selectedAgentId: conv.agentId,
      selectorLocked: true,
      draft: '',
      tab: 'dialog',
      traceId: '',
    }
    return
  }
  const pick = query.pick && agentById(query.pick)?.status === 'published' ? query.pick : ''
  state.chat = {
    mode: 'free',
    lockedAgentId: null,
    activeConversationId: null,
    selectedAgentId: pick || state.company.defaultAgentId || '',
    selectorLocked: false,
    draft: '',
    tab: 'dialog',
    traceId: '',
  }
}

function initArrange(query) {
  const agent = agentById(query.id)
  if (agent) {
    state.arrange = {
      id: agent.id,
      name: agent.name,
      prompt: agent.draft.prompt,
      kbIds: [...agent.draft.kbIds],
      tools: [...agent.draft.tools],
      visibility: agent.draft.visibility,
    }
    return
  }
  state.arrange = {
    id: null,
    name: '',
    prompt: DEFAULT_PROMPT,
    kbIds: [],
    tools: ['search_kb'],
    visibility: 'PUBLIC',
  }
}

function applyRoute() {
  const { path, query } = parseHash()
  if (path === '/affairs/inbox') {
    const target = query.box === 'mine' ? '#/affairs/mine' : '#/affairs/approve'
    if (location.hash !== target) {
      location.replace(target)
      return
    }
  }
  state.path = path
  state.query = query
  state.picker = null
  state.navOpen = false
  if (path === '/chat') initChat(query)
  if (path === '/arrange') initArrange(query)
  if (path === '/docs' && query.knowledgeId) state.docKb = query.knowledgeId
  rememberTab()
  paint()
}

// ---------------------------------------------------------------------------
// 输入同步。paint 不读 DOM，避免把刚清空的输入又写回去。
// ---------------------------------------------------------------------------

function syncInputs() {
  const page = document.querySelector('[data-draft="page"]')
  if (page) state.chat.draft = page.value
  const floated = document.querySelector('[data-draft="float"]')
  if (floated) state.float.draft = floated.value
  const debug = document.querySelector('[data-draft="debug"]')
  if (debug) state.debugDraft = debug.value
  const root = document.getElementById('arrange-form')
  if (!root || !state.arrange) return
  state.arrange.name = root.querySelector('[name="name"]').value
  state.arrange.prompt = root.querySelector('[name="prompt"]').value
  state.arrange.visibility = root.querySelector('[name="visibility"]:checked')?.value || 'PUBLIC'
  state.arrange.kbIds = [...root.querySelectorAll('[name="kb"]:checked')].map((el) => el.value)
  state.arrange.tools = [...root.querySelectorAll('[name="tool"]:checked')].map((el) => el.value)
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

function paint(stick = true) {
  paintChrome()
  paintPage()
  paintFloat()
  paintModal()
  if (stick) requestAnimationFrame(stickBottom)
}

function paintChrome() {
  rememberTab()
  const section = sectionOf(state.path)
  document.getElementById('topnav').innerHTML = NAV.map((item) => `
    <a href="#${item.hash}" class="${item.id === section ? 'is-on' : ''}">${icon(item.icon)}${item.name}</a>
  `).join('')
  const side = NAV.find((item) => item.id === section)
  document.getElementById('sidemenu').innerHTML = side.children.map((item) => `
    <a class="menu-item ${sideOn(item.hash) ? 'is-on' : ''}" href="#${item.hash}">${icon(item.icon)}${item.name}</a>
  `).join('')
  document.getElementById('tabbar').innerHTML = state.tabs.map((tab) => `
    <div class="tab ${tab.path === state.activeTab ? 'is-on' : ''}">
      <a href="#${tab.hash}">${esc(tab.title)}</a>
      ${tab.closable ? `<button type="button" data-action="close-tab" data-path="${tab.path}" aria-label="关闭">×</button>` : ''}
    </div>
  `).join('')
  document.querySelector('.fab').classList.toggle('is-on', state.float.open)
  document.querySelector('.sider').classList.toggle('is-open', state.navOpen)
  document.getElementById('nav-mask').hidden = !state.navOpen
}

function sideOn(hash) {
  const path = hash.split('?')[0]
  if (path === '/chat') return state.path === '/chat'
  if (path === '/agents') return state.path === '/agents' || state.path === '/arrange'
  if (path.startsWith('/affairs/')) return state.path === path || state.path.startsWith(`${path}/`)
  return state.path === path
}

function paintPage() {
  const content = document.getElementById('content')
  const fill = state.path === '/chat' || state.path === '/arrange'
  content.classList.toggle('is-fill', fill)
  const pages = {
    '/dashboard': renderDashboard,
    '/chat': () => renderChat('page'),
    '/agents': renderAgents,
    '/arrange': renderArrange,
    '/kb': renderKb,
    '/docs': renderDocs,
    '/affairs/approve': () => renderAffairs(''),
    '/affairs/mine': () => renderAffairs(''),
    '/affairs/leave': () => renderAffairs('leave'),
    '/affairs/seal': () => renderAffairs('seal'),
    '/affairs/inbox': () => renderAffairs(''),
    '/affairs/leave/form': () => renderAffairForm('leave'),
    '/affairs/seal/form': () => renderAffairForm('seal'),
    '/system/user': () => renderSimple('用户管理', ['姓名', '账号', '部门', '角色', '状态'], [
      ['张敏', 'zhangmin', '企管部', '管理员', '正常'],
      ['李航', 'lihang', '财务部', '员工', '正常'],
      ['王倩', 'wangqian', '交付部', '员工', '正常'],
    ]),
    '/system/role': () => renderSimple('角色管理', ['角色', '编码', '说明'], [
      ['管理员', 'admin', '本企业全部菜单'],
      ['员工', 'staff', '工作台和智能体问答'],
    ]),
    '/system/company': () => renderSimple('公司管理', ['公司', '编码', '默认智能体'], [
      ['小昊科技', 'xiaohao', agentById(state.company.defaultAgentId)?.name || '未设置'],
    ]),
    '/system/dept': () => renderSimple('部门管理', ['部门', '所属公司', '负责人'], [
      ['企管部', '小昊科技', '张敏'],
      ['财务部', '小昊科技', '李航'],
      ['交付部', '小昊科技', '王倩'],
    ]),
    '/system/menu': () => renderSimple('菜单管理', ['菜单', '上级', '路径'], [
      ['工作台', '—', '/dashboard'],
      ['办事中心', '—', '/affairs/approve'],
      ['待我审批', '办事中心', '/affairs/approve'],
      ['我的申请', '办事中心', '/affairs/mine'],
      ['请假', '办事中心', '/affairs/leave'],
      ['用印申请', '办事中心', '/affairs/seal'],
      ['智能体中心', '—', '/chat'],
      ['智能体问答', '智能体中心', '/chat'],
      ['智能体管理', '智能体中心', '/agents'],
      ['知识库管理', '智能体中心', '/kb'],
      ['文档管理', '智能体中心', '/docs'],
      ['系统管理', '—', '/system'],
    ]),
  }
  content.innerHTML = (pages[state.path] || (() => renderSimple('页面', ['说明'], [['这个地址没有对应页面']])))()
}

function renderDashboard() {
  const days = lastDays()
  const series = state.trend === 'token' ? state.metrics.tokens : state.metrics.counts
  const kpis = [
    ['已发布智能体', state.agents.filter((item) => item.status === 'published').length, '当前企业'],
    ['知识库', state.knowledges.length, '当前企业'],
    ['文档', state.documents.length, '已入库'],
    ['今日问答', state.metrics.counts.at(-1), '含悬浮助手'],
    ['今日 Token', formatToken(state.metrics.tokens.at(-1)), '模型消耗'],
    ['无答案率', '6.2%', '兜底回答占比'],
  ]
  return `
    <section class="dash">
      <header class="dash-head">
        <p>${todayLabel()}</p>
        <h1>欢迎回来，管理员</h1>
        <p>小昊科技 · 企管部</p>
      </header>
      <div class="kpis">
        ${affairStats().map((item) => `
          <a class="kpi" href="#${item.hash}">
            <span class="kpi-copy"><span>${item.label}</span><em>${item.note}</em></span>
            <b>${item.value}</b>
          </a>`).join('')}
      </div>
      <div class="kpis">
        ${kpis.map(([label, value, note]) => `<article class="kpi"><span>${label}</span><b>${esc(value)}</b><em>${note}</em></article>`).join('')}
      </div>
      <div class="boards">
        <article class="panel">
          <div class="panel-head">
            <div><h2>近 7 日趋势</h2><p>按自然日汇总</p></div>
            <div class="seg">
              <button type="button" data-action="trend" data-metric="count" class="${state.trend === 'count' ? 'is-on' : ''}">问答次数</button>
              <button type="button" data-action="trend" data-metric="token" class="${state.trend === 'token' ? 'is-on' : ''}">Token</button>
            </div>
          </div>
          ${chartSvg(series, days, state.trend === 'token')}
        </article>
        <article class="panel rank-card">
          <h2>使用排行</h2>
          <section class="rank-block"><h3>知识库检索</h3>${rankList(state.kbRank)}</section>
          <section class="rank-block"><h3>智能体问答</h3>${rankList(state.agentRank)}</section>
        </article>
      </div>
    </section>`
}

function chartSvg(values, labels, token) {
  const w = 640
  const h = 230
  const padL = 48
  const padR = 12
  const padT = 16
  const padB = 28
  const max = Math.max(...values, 1)
  const rough = max * 1.08
  const pow = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((item) => item * pow).find((item) => rough / item <= 4) || pow * 10
  const top = Math.ceil(rough / step) * step
  const innerW = w - padL - padR
  const innerH = h - padT - padB
  const coords = values.map((value, index) => [
    padL + (index * innerW) / Math.max(values.length - 1, 1),
    padT + innerH - (value / top) * innerH,
  ])
  const line = coords.map((point, index) => `${index ? 'L' : 'M'}${point[0].toFixed(1)},${point[1].toFixed(1)}`).join(' ')
  const base = padT + innerH
  const grids = [0, 1, 2, 3, 4].map((index) => {
    const y = padT + (innerH * index) / 4
    const val = Math.round(top * (1 - index / 4))
    const text = token ? formatToken(val) : String(val)
    return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#e6e9f0"/>
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#8b93a7" font-size="11">${esc(text)}</text>`
  }).join('')
  const dots = coords.map((point) => `<circle cx="${point[0]}" cy="${point[1]}" r="3.5" fill="#fff" stroke="#3a67e8" stroke-width="2"/>`).join('')
  const axis = coords.map((point, index) => `<text x="${point[0]}" y="${h - 8}" text-anchor="middle" fill="#8b93a7" font-size="11">${labels[index]}</text>`).join('')
  return `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img">
    ${grids}
    <path d="${line} L${coords.at(-1)[0]},${base} L${coords[0][0]},${base} Z" fill="rgba(58,103,232,.12)"/>
    <path d="${line}" fill="none" stroke="#3a67e8" stroke-width="2"/>
    ${dots}${axis}
  </svg>`
}

function rankList(rows) {
  const max = Math.max(...rows.map((row) => row.value), 1)
  const top = rows.slice(0, 5)
  return `<ol class="rank">${top.map((row, index) => `
    <li>
      <span class="no">${index + 1}</span>
      <span>${esc(row.name)}</span>
      <span class="bar"><i style="width:${Math.max(8, (row.value / max) * 100)}%"></i></span>
      <b>${row.value.toLocaleString('zh-CN')}</b>
    </li>`).join('')}</ol>`
}

function historyFor(scope) {
  const list = [...state.conversations].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  const current = ctx(scope)
  if (scope === 'page' && current.mode === 'locked') return list.filter((item) => item.agentId === current.lockedAgentId)
  return list
}

function renderChat(scope) {
  const opened = ctx(scope).historyOpen ? ' is-history' : ''
  return `<section class="chat-page${opened}">${renderHistory(scope)}${renderDialog(scope)}</section>`
}

function renderHistory(scope) {
  const current = ctx(scope)
  const list = historyFor(scope)
  const lockedName = agentName(current.lockedAgentId)
  const note = current.mode === 'locked'
    ? `<div class="history-note"><span>仅显示「${esc(lockedName)}」</span><button type="button" class="link" data-action="all-history">全部历史</button></div>`
    : ''
  const items = list.map((item) => `
    <div class="history-item ${item.id === current.activeConversationId ? 'is-on' : ''}" data-action="open-conv" data-scope="${scope}" data-id="${item.id}">
      <div><strong>${esc(item.title)}</strong><span>${esc(agentName(item.agentId))} · ${esc(item.updatedAt.slice(5))}</span></div>
      <button type="button" class="x" data-action="delete-conv" data-scope="${scope}" data-id="${item.id}" aria-label="删除对话">×</button>
    </div>`).join('')
  return `
    <aside class="history">
      <button type="button" class="new-chat" data-action="new-chat" data-scope="${scope}">+ 新对话</button>
      ${note}
      <div class="history-list">
        ${items || '<div class="empty">还没有对话</div>'}
      </div>
    </aside>`
}

function renderDialog(scope) {
  const current = ctx(scope)
  const conv = convById(current.activeConversationId)
  const agent = agentById(current.selectedAgentId)
  const hint = current.selectorLocked
    ? '已绑定此智能体，不能更换。'
    : '新对话可以更换智能体，发送后即绑定。'
  const body = current.tab === 'trace' ? renderTrace(scope, conv) : renderMessages(scope, conv, agent)
  const box = composerState(current, agent)
  const title = conv?.title || '新对话'
  return `
    <section class="dialog">
      <header class="dialog-head">
        <div class="head-left">
          <button type="button" class="only-narrow" data-action="toggle-history" data-scope="${scope}">历史</button>
          ${renderPicker(scope, current, agent)}
        </div>
        <h2 class="conv-title">${esc(title)}</h2>
        <div class="head-right tabs">
          <button type="button" data-action="chat-tab" data-scope="${scope}" data-tab="dialog" class="${current.tab === 'dialog' ? 'is-on' : ''}">对话</button>
          <button type="button" data-action="chat-tab" data-scope="${scope}" data-tab="trace" class="${current.tab === 'trace' ? 'is-on' : ''}">轨迹</button>
        </div>
      </header>
      <p class="hint">${hint}</p>
      ${body}
      <div class="composer">
        <textarea data-draft="${scope}" placeholder="${esc(box.placeholder)}" ${box.disabled ? 'disabled' : ''}>${esc(current.draft)}</textarea>
        <button type="button" class="btn-primary" data-action="send" data-scope="${scope}" ${box.disabled ? 'disabled' : ''}>发送</button>
      </div>
    </section>`
}

function composerState(current, agent) {
  if (current.activeConversationId && (!agent || agent.status !== 'published')) {
    return { disabled: true, placeholder: '该智能体已停用或不可用，不能继续提问' }
  }
  if (!agent || agent.status !== 'published') {
    return { disabled: true, placeholder: '请先选择已发布的智能体' }
  }
  return { disabled: false, placeholder: '输入问题，Enter 发送，Shift + Enter 换行' }
}

function renderPicker(scope, current, agent) {
  const name = agent?.name || (current.selectedAgentId ? '已删除的智能体' : '选择智能体')
  const isDefault = agent && state.company.defaultAgentId === agent.id
  const extra = current.selectorLocked ? '已绑定' : (isDefault ? '企业默认' : '可更换')
  if (current.selectorLocked) {
    return `<div class="picker-lock"><strong>${esc(name)}</strong><span>${extra}</span></div>`
  }
  const open = state.picker === scope
  const options = publishedAgents().map((item) => `
    <button type="button" data-action="pick-agent" data-scope="${scope}" data-id="${item.id}" data-name="${esc(item.name)}" class="${item.id === current.selectedAgentId ? 'is-on' : ''}">
      <span>${esc(item.name)}</span><span>${item.id === state.company.defaultAgentId ? '企业默认' : ''}</span>
    </button>`).join('')
  return `
    <div class="picker">
      <button type="button" class="picker-btn" data-action="toggle-picker" data-scope="${scope}">
        <strong>${esc(name)}</strong><span>${extra}</span>
      </button>
      ${open ? `<div class="picker-pop"><input data-picker-filter placeholder="搜索智能体" />${options || '<div class="quiet">没有已发布的智能体</div>'}</div>` : ''}
    </div>`
}

function renderMessages(scope, conv, agent) {
  if (!conv) {
    if (!state.company.defaultAgentId && !agent) {
      return `<div class="messages"><div class="empty"><strong>管理员尚未设置默认智能体</strong><span>请在右上角选择一个已发布智能体，或让管理员在智能体管理里设置。</span></div></div>`
    }
    const who = agent ? `向「${esc(agent.name)}」提问` : '选择智能体后开始提问'
    return `<div class="messages"><div class="empty"><strong>${who}</strong><span>回答会附带引用</span></div></div>`
  }
  const html = conv.messages.map((item, index) => {
    const when = esc((item.createdAt || conv.updatedAt || '').slice(5))
    const copy = `<button type="button" data-action="copy-msg" data-id="${conv.id}" data-index="${index}">复制</button>`
    if (item.role === 'user') {
      return `<div class="message user"><div class="msg-col"><div class="bubble">${esc(item.content)}</div><div class="msg-meta"><time>${when}</time>${copy}</div></div></div>`
    }
    const cites = (item.citations || []).map((cite) => `<div class="cite"><b>[${cite.no}] ${esc(cite.name)}</b><div>${esc(cite.text)}</div></div>`).join('')
    const trace = item.role === 'assistant' ? `<button type="button" class="trace-btn" data-action="open-trace" data-scope="${scope}" data-trace="${conv.id}-${index - 1}-assistant">查看轨迹</button>` : ''
    const done = item.status === 'done' ? '已完成' : '生成中'
    const cost = item.elapsedMs ? ` · ${formatElapsed(item.elapsedMs)}` : ''
    const up = item.feedback === 'up' ? ' is-on' : ''
    const down = item.feedback === 'down' ? ' is-on' : ''
    return `<div class="message assistant"><div class="msg-col">
      <div class="msg-status">${done}${cost}</div>
      <div class="bubble">${esc(item.content)}${cites}${trace}</div>
      <div class="msg-meta">
        ${copy}
        <button type="button" class="${up}" data-action="feedback" data-id="${conv.id}" data-index="${index}" data-vote="up">赞</button>
        <button type="button" class="${down}" data-action="feedback" data-id="${conv.id}" data-index="${index}" data-vote="down">踩</button>
        <span>${item.tokens || 0} Token</span>
        <time>${when}</time>
      </div>
    </div></div>`
  }).join('')
  return `<div class="messages" data-messages>${html}</div>`
}

function formatElapsed(ms) {
  if (ms < 1000) return `${ms} 毫秒`
  return `${(ms / 1000).toFixed(1)} 秒`
}

const TRACE_LABEL = { system: '系统', user: '用户', context: '上下文', assistant: '助手', tool: '工具' }

/** 把一轮问答展开成轨迹：系统、用户、上下文、工具、助手。id 稳定，方便从回答跳到对应项。 */
function traceSpans(conv) {
  if (!conv) return []
  const agent = agentById(conv.agentId)
  const source = agent?.published || agent?.draft
  const prompt = source?.prompt || ''
  const kbNames = (source?.kbIds || []).map(kbName).join('、') || '未绑定知识库'
  const spans = []
  conv.messages.forEach((item, index) => {
    if (item.role !== 'user') return
    const answer = conv.messages[index + 1]
    if (!answer || answer.role !== 'assistant') return
    const turn = spans.reduce((n, span) => Math.max(n, span.turn), 0) + 1
    const prior = conv.messages.slice(0, index)
    const base = `${conv.id}-${index}`
    const steps = answer.trace || []
    const search = steps.find((step) => step.title === 'search_kb')
    const hit = steps.find((step) => step.title === '命中')
    const query = search ? search.detail.replace(/^query：/, '') : item.content
    spans.push({
      id: `${base}-system`,
      type: 'system',
      turn,
      title: '系统提示',
      durationMs: 18,
      tokens: Math.max(24, Math.round(prompt.length / 2)),
      input: prompt || '（没有系统提示）',
      output: '已装入本轮系统提示',
    })
    spans.push({
      id: `${base}-user`,
      type: 'user',
      turn,
      title: item.content,
      durationMs: 10,
      tokens: Math.max(8, Math.round(item.content.length / 2)),
      input: item.content,
      output: '已写入本轮用户消息',
    })
    spans.push({
      id: `${base}-context`,
      type: 'context',
      turn,
      title: prior.length ? `带入 ${prior.length} 条历史` : '无历史上下文',
      durationMs: prior.length ? 24 : 6,
      tokens: prior.reduce((sum, row) => sum + Math.round(row.content.length / 2), 0),
      input: prior.length
        ? prior.map((row) => `${row.role === 'user' ? '用户' : '助手'}：${row.content}`).join('\n\n')
        : '这是本对话的第一轮，没有更早的消息。',
      output: prior.length ? `本轮带入 ${prior.length} 条历史消息` : '未带入历史',
    })
    if (search) {
      const hits = answer.citations || []
      spans.push({
        id: `${base}-tool`,
        type: 'tool',
        turn,
        title: 'search_kb',
        durationMs: 160 + item.content.length * 6,
        tokens: 36 + hits.length * 48,
        input: query,
        output: hits.length
          ? hits.map((cite) => `[${cite.no}] ${cite.name}\n${cite.text}`).join('\n\n')
          : (hit?.detail || '没有检索到资料'),
        tool: 'search_kb 知识库检索',
        kb: kbNames,
      })
    } else {
      spans.push({
        id: `${base}-tool`,
        type: 'tool',
        turn,
        title: '未调用工具',
        durationMs: 8,
        tokens: 0,
        input: '本轮没有发起工具调用',
        output: steps.map((step) => step.detail).filter(Boolean).join('\n') || '未调用知识库',
        tool: '无',
      })
    }
    if ((source?.tools || []).includes('clock')) {
      spans.push({
        id: `${base}-clock`,
        type: 'tool',
        turn,
        title: 'clock',
        durationMs: 12,
        tokens: 6,
        input: '{}',
        output: conv.updatedAt,
        tool: 'clock 当前时间',
      })
    }
    spans.push({
      id: `${base}-assistant`,
      type: 'assistant',
      turn,
      title: '生成回答',
      durationMs: answer.elapsedMs || 900,
      tokens: answer.tokens || 0,
      input: [`系统提示已装入`, `用户：${item.content}`, search ? `工具结果：${hit?.detail || '已返回'}` : '本轮没有工具结果'].join('\n'),
      output: answer.content,
      thinking: search
        ? `问题需要查资料。检索问句是「${query}」，知识库是${kbNames}。命中后按引用编号组织回答。`
        : '问题不需要查资料，按系统提示直接回答。',
    })
  })
  return spans
}

function traceBlocks(span) {
  const blocks = [
    ['输入', span.input],
    ['输出', span.output],
  ]
  if (span.thinking) blocks.push(['思考过程', span.thinking])
  if (span.tool) blocks.push(['调用工具', span.tool])
  if (span.kb) blocks.push(['调用知识库', span.kb])
  return blocks
}

function renderTrace(scope, conv) {
  const spans = traceSpans(conv)
  if (!spans.length) return `<div class="trace"><div class="empty">发出问题后，这里按系统、用户、上下文、工具、助手展开每一轮</div></div>`
  const current = ctx(scope)
  const selectedId = spans.some((span) => span.id === current.traceId) ? current.traceId : spans[spans.length - 1].id
  current.traceId = selectedId
  const selected = spans.find((span) => span.id === selectedId)
  let lastTurn = 0
  const list = spans.map((span) => {
    const head = span.turn !== lastTurn ? `<div class="trace-turn">第 ${span.turn} 轮</div>` : ''
    lastTurn = span.turn
    return `${head}<button type="button" class="trace-item ${span.id === selectedId ? 'is-on' : ''}" data-action="trace-pick" data-scope="${scope}" data-trace="${span.id}">
      <span class="trace-type ${span.type}">${TRACE_LABEL[span.type]}</span>
      <span class="trace-item-title">${esc(span.title)}</span>
      <span class="trace-item-meta">${formatElapsed(span.durationMs)} · ${span.tokens} Token</span>
    </button>`
  }).join('')
  const blocks = traceBlocks(selected).map(([label, text]) => `
    <section class="trace-block"><h4>${label}</h4><pre>${esc(text)}</pre></section>`).join('')
  return `
    <div class="trace-board">
      <aside class="trace-list">${list}</aside>
      <section class="trace-detail">
        <div class="trace-detail-head">
          <span class="trace-type ${selected.type}">${TRACE_LABEL[selected.type]}</span>
          <h3>${esc(selected.title)}</h3>
        </div>
        <div class="trace-metrics"><span>时长 ${formatElapsed(selected.durationMs)}</span><span>${selected.tokens} Token</span></div>
        ${blocks}
      </section>
    </div>`
}

function badges(agent) {
  const list = []
  if (agent.status === 'draft') list.push(['草稿', 'gray'])
  if (agent.status === 'published') list.push(['已发布', 'green'])
  if (agent.status === 'disabled') list.push(['已停用', 'gray'])
  if (agent.dirty) list.push(['有未发布修改', 'orange'])
  if (state.company.defaultAgentId === agent.id) list.push(['企业默认', 'blue'])
  return list.map(([text, tone]) => `<span class="tag ${tone}">${text}</span>`).join('')
}

function renderAgents() {
  const cards = state.agents.map((agent) => {
    const actions = [`<button type="button" class="link" data-action="edit-agent" data-id="${agent.id}">编辑</button>`]
    if (agent.status === 'published') actions.push(`<button type="button" class="link" data-action="ask-agent" data-id="${agent.id}">问答</button>`)
    if (agent.status === 'draft' || agent.dirty) actions.push(`<button type="button" class="link" data-action="open-publish" data-id="${agent.id}">${agent.dirty ? '发布更新' : '发布'}</button>`)
    if (agent.status === 'published') actions.push(`<button type="button" class="link" data-action="disable-agent" data-id="${agent.id}">停用</button>`)
    if (agent.status === 'disabled') actions.push(`<button type="button" class="link" data-action="enable-agent" data-id="${agent.id}">启用</button>`)
    if (agent.status === 'published' && state.company.defaultAgentId !== agent.id) {
      actions.push(`<button type="button" class="link" data-action="default-agent" data-id="${agent.id}">设为默认</button>`)
    }
    actions.push(`<button type="button" class="link danger" data-action="ask-delete-agent" data-id="${agent.id}">删除</button>`)
    const kbCount = (agent.published || agent.draft).kbIds.length
    return `
      <article class="agent-card">
        <div class="card-top"><strong>${esc(agent.name)}</strong></div>
        <div>${badges(agent)}</div>
        <p>${esc(agent.desc)}</p>
        <div class="meta">${visibilityLabel((agent.published || agent.draft).visibility)} · ${kbCount} 个知识库 · ${esc(agent.updatedAt)}</div>
        <div class="card-actions">${actions.join('')}</div>
      </article>`
  }).join('')
  return `
    <section class="page-card">
      <header class="page-head">
        <h1>智能体管理</h1>
        <button type="button" class="btn-primary" data-action="create-agent">创建智能体</button>
      </header>
      <div class="cards">${cards}</div>
    </section>`
}

function renderArrange() {
  const form = state.arrange
  const agent = agentById(form.id)
  const logs = state.debugLogs[form.id || 'new'] || []
  const kbChecks = state.knowledges.map((item) => `
    <label><input type="checkbox" name="kb" value="${item.id}" ${form.kbIds.includes(item.id) ? 'checked' : ''}/>${esc(item.name)}</label>`).join('')
  const toolChecks = TOOLS.map((item) => `
    <label><input type="checkbox" name="tool" value="${item.id}" ${form.tools.includes(item.id) ? 'checked' : ''}/>${esc(item.name)}</label>`).join('')
  const status = !agent ? '未保存' : agent.dirty ? '有未发布修改' : agent.status === 'published' ? '已发布' : agent.status === 'disabled' ? '已停用' : '草稿'
  const debugHtml = logs.map((item) => `
    <div class="message ${item.role}"><div class="bubble">${esc(item.content)}</div></div>`).join('')
  return `
    <section class="arrange">
      <form class="arrange-form" id="arrange-form">
        <div class="page-head"><h1>${form.id ? '编辑智能体' : '创建智能体'}</h1><span class="tag blue">${status}</span></div>
        <div class="field"><label>名称</label><input name="name" value="${esc(form.name)}" maxlength="40" placeholder="例如：企业知识助手" /></div>
        <div class="field"><label>系统提示词</label><textarea name="prompt">${esc(form.prompt)}</textarea></div>
        <div class="field"><div class="check-title">知识库</div><div class="checks">${kbChecks}</div></div>
        <div class="field"><div class="check-title">工具</div><div class="checks">${toolChecks}</div></div>
        <div class="field">
          <div class="check-title">发布后的可见范围</div>
          <div class="checks">
            <label><input type="radio" name="visibility" value="PUBLIC" ${form.visibility === 'PUBLIC' ? 'checked' : ''}/>本企业公开</label>
            <label><input type="radio" name="visibility" value="CUSTOM" ${form.visibility === 'CUSTOM' ? 'checked' : ''}/>指定部门 + 白名单</label>
          </div>
          <p class="quiet">原型只演示范围选项，不选择具体部门。</p>
        </div>
        <div class="arrange-actions">
          <button type="button" class="btn" data-action="save-draft">保存草稿</button>
          <button type="button" class="btn-primary" data-action="open-publish">发布</button>
        </div>
      </form>
      <section class="debug">
        <header class="dialog-head"><strong>调试对话</strong><span class="quiet">不会进入员工的历史</span></header>
        <div class="messages" data-messages>${debugHtml || '<div class="empty">用当前草稿试一句</div>'}</div>
        <div class="composer">
          <textarea data-draft="debug" placeholder="输入调试问题">${esc(state.debugDraft)}</textarea>
          <button type="button" class="btn-primary" data-action="debug-send">发送</button>
        </div>
      </section>
    </section>`
}

function renderKb() {
  const keyword = state.kbKeyword.trim()
  const rows = state.knowledges.filter((item) => !keyword || `${item.name}${item.desc}`.includes(keyword))
  return `
    <section class="page-card">
      <header class="page-head"><h1>知识库管理</h1></header>
      <div class="search-row">
        <input id="kb-keyword" value="${esc(state.kbKeyword)}" placeholder="名称 / 描述" />
        <button type="button" class="btn-primary" data-action="search-kb">查询</button>
        <button type="button" class="btn" data-action="reset-kb">重置</button>
      </div>
      <table>
        <thead><tr><th>知识库</th><th>描述</th><th>可见范围</th><th>文档数</th><th>创建人</th><th>更新时间</th><th>操作</th></tr></thead>
        <tbody>${rows.map((item) => `<tr>
          <td>${esc(item.name)}</td><td>${esc(item.desc)}</td><td>${esc(item.visibility)}</td><td>${item.docs}</td><td>${esc(item.owner)}</td><td>${esc(item.updatedAt)}</td>
          <td><button type="button" class="link" data-action="open-docs" data-id="${item.id}">文档</button></td>
        </tr>`).join('')}</tbody>
      </table>
    </section>`
}

function renderDocs() {
  const keyword = state.docKeyword.trim()
  const rows = state.documents.filter((item) => {
    const kbOk = !state.docKb || item.kb === state.docKb
    const textOk = !keyword || item.name.includes(keyword)
    return kbOk && textOk
  })
  const options = state.knowledges.map((item) => `<option value="${item.id}" ${item.id === state.docKb ? 'selected' : ''}>${esc(item.name)}</option>`).join('')
  return `
    <section class="page-card">
      <header class="page-head"><h1>文档管理</h1></header>
      <div class="search-row">
        <select id="doc-kb"><option value="">全部知识库</option>${options}</select>
        <input id="doc-keyword" value="${esc(state.docKeyword)}" placeholder="文件名" />
        <button type="button" class="btn-primary" data-action="search-doc">查询</button>
      </div>
      <table>
        <thead><tr><th>文件</th><th>知识库</th><th>向量状态</th><th>更新时间</th></tr></thead>
        <tbody>${rows.map((item) => `<tr>
          <td>${esc(item.name)}</td><td>${esc(kbName(item.kb))}</td>
          <td><span class="tag ${item.status === '已完成' ? 'green' : 'blue'}">${item.status}</span></td>
          <td>${esc(item.updatedAt)}</td>
        </tr>`).join('') || '<tr><td colspan="4">没有文档</td></tr>'}</tbody>
      </table>
    </section>`
}

/** 工作台第一排。以后加报销、出差，往这个数组里追加一项即可。 */
function affairStats() {
  const todo = state.affairs.filter((item) => item.approver === '管理员' && item.status === '审批中')
  const mine = state.affairs.filter((item) => item.applicant === '管理员')
  const pending = mine.filter((item) => item.status === '审批中').length
  return [
    { label: '待我审批', value: todo.length, note: '请假与用印', hash: '/affairs/approve' },
    { label: '我的申请', value: mine.length, note: pending ? `${pending} 条审批中` : '暂无审批中', hash: '/affairs/mine' },
  ]
}

function renderAffairs(type) {
  const aggregate = !type
  const box = aggregate
    ? (state.path === '/affairs/mine' || state.query.box === 'mine' ? 'mine' : 'approve')
    : (state.query.box || 'all')
  const base = type ? `/affairs/${type}` : (box === 'mine' ? '/affairs/mine' : '/affairs/approve')
  const title = type === 'leave' ? '请假' : type === 'seal' ? '用印申请' : (box === 'mine' ? '我的申请' : '待我审批')
  let rows = state.affairs.filter((item) => !type || item.type === type)
  if (box === 'approve') rows = rows.filter((item) => item.approver === '管理员' && item.status === '审批中')
  if (box === 'mine') rows = rows.filter((item) => item.applicant === '管理员')
  const tabs = [
    ['approve', '待我审批'],
    ['mine', '我的申请'],
    ['all', '全部'],
  ]
  const empty = box === 'approve' ? '没有待审批的申请' : '没有申请'
  const typeName = { leave: '请假', seal: '用印' }
  return `
    <section class="page-card">
      <header class="page-head">
        <h1>${title}</h1>
        ${type ? `<button type="button" class="btn-primary" data-action="new-affair" data-type="${type}">新增</button>` : `<span class="quiet">请假、用印，全部类型</span>`}
      </header>
      ${aggregate ? '' : `<div class="seg affair-tabs">
        ${tabs.map(([key, label]) => `<a class="${box === key ? 'is-on' : ''}" href="#${base}?box=${key}">${label}</a>`).join('')}
      </div>`}
      <table>
        <thead><tr><th>事项</th><th>类型</th><th>申请人</th><th>说明</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead>
        <tbody>
          ${rows.map((item) => {
            const tone = item.status === '已通过' ? 'green' : item.status === '已驳回' ? 'red' : 'orange'
            const canAct = item.approver === '管理员' && item.status === '审批中'
            const canEdit = canEditAffair(item)
            return `<tr>
              <td>${esc(item.title)}</td>
              <td>${typeName[item.type]}</td>
              <td>${esc(item.applicant)} · ${esc(item.dept)}</td>
              <td>${esc(item.summary)}</td>
              <td><span class="tag ${tone}">${item.status}</span></td>
              <td>${esc(item.updatedAt)}</td>
              <td>
                ${canEdit ? `<button type="button" class="link" data-action="edit-affair" data-id="${item.id}">编辑</button>` : ''}
                ${canAct ? `<button type="button" class="link" data-action="affair-pass" data-id="${item.id}">通过</button><button type="button" class="link danger" data-action="affair-reject" data-id="${item.id}">驳回</button>` : ''}
              </td>
            </tr>`
          }).join('') || `<tr><td colspan="7">${empty}</td></tr>`}
        </tbody>
      </table>
    </section>`
}

/** 本人且还在审批中、或已被驳回，才能改。已通过的申请留档。 */
function canEditAffair(item) {
  return item.applicant === '管理员' && (item.status === '审批中' || item.status === '已驳回')
}

function affairOptions(list, current) {
  return list.map((value) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(value)}</option>`).join('')
}

/** 请假、用印共用一张表单页。有 id 是编辑，没有 id 是新增。 */
function renderAffairForm(type) {
  const existing = state.query.id ? state.affairs.find((item) => item.id === state.query.id && item.type === type) : null
  const back = `#/affairs/${type}?box=mine`
  if (state.query.id && !existing) {
    return `<section class="page-card"><header class="page-head"><h1>没有这条申请</h1><a class="btn" href="${back}">返回</a></header></section>`
  }
  const locked = existing && !canEditAffair(existing)
  const data = existing || (type === 'leave'
    ? { leaveKind: '年假', startDate: '', endDate: '', days: '1', reason: '', approver: '张敏' }
    : { fileName: '', sealKind: '公章', copies: '1', purpose: '', approver: '张敏' })
  const title = type === 'leave'
    ? (existing ? '编辑请假' : '新建请假')
    : (existing ? '编辑用印申请' : '新建用印申请')
  const disabled = locked ? 'disabled' : ''
  const approver = affairOptions(['张敏', '李航', '王倩'], data.approver)
  const fields = type === 'leave' ? `
    <div class="field">
      <label>请假类型</label>
      <select name="leaveKind" ${disabled}>${affairOptions(['年假', '事假', '病假', '调休'], data.leaveKind)}</select>
    </div>
    <div class="form-row">
      <div class="field"><label>开始日期</label><input name="startDate" type="date" value="${esc(data.startDate)}" ${disabled} /></div>
      <div class="field"><label>结束日期</label><input name="endDate" type="date" value="${esc(data.endDate)}" ${disabled} /></div>
    </div>
    <div class="field"><label>时长（天）</label><input name="days" type="number" min="0.5" step="0.5" value="${esc(data.days)}" ${disabled} /></div>
    <div class="field"><label>事由</label><textarea name="reason" ${disabled}>${esc(data.reason)}</textarea></div>
  ` : `
    <div class="field"><label>文件名称</label><input name="fileName" value="${esc(data.fileName)}" ${disabled} /></div>
    <div class="form-row">
      <div class="field">
        <label>印章类型</label>
        <select name="sealKind" ${disabled}>${affairOptions(['公章', '合同章', '财务章'], data.sealKind)}</select>
      </div>
      <div class="field"><label>份数</label><input name="copies" type="number" min="1" step="1" value="${esc(data.copies)}" ${disabled} /></div>
    </div>
    <div class="field"><label>用途</label><textarea name="purpose" ${disabled}>${esc(data.purpose)}</textarea></div>
  `
  return `
    <section class="page-card">
      <header class="page-head"><h1>${title}</h1><a class="btn" href="${back}">返回</a></header>
      <form id="affair-form" class="affair-form" data-type="${type}" data-id="${existing?.id || ''}">
        ${locked ? '<p class="quiet">已通过的申请不能修改。</p>' : ''}
        ${fields}
        <div class="field">
          <label>审批人</label>
          <select name="approver" ${disabled}>${approver}</select>
        </div>
        <div class="form-actions">
          ${locked ? '' : '<button type="button" class="btn-primary" data-action="save-affair">提交</button>'}
        </div>
      </form>
    </section>`
}

function renderSimple(title, columns, rows) {
  return `
    <section class="page-card">
      <header class="page-head"><h1>${title}</h1><span class="quiet">原型只展示结构</span></header>
      <table>
        <thead><tr>${columns.map((item) => `<th>${item}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </section>`
}

function paintFloat() {
  const root = document.getElementById('float')
  if (!state.float.open) {
    root.hidden = true
    return
  }
  root.hidden = false
  root.style.left = `${state.float.x}px`
  root.style.top = `${state.float.y}px`
  root.style.width = `${state.float.width}px`
  root.style.height = `${state.float.height}px`
  root.innerHTML = `
    <div class="float-bar" data-drag>
      <strong>智能体助手</strong>
      <div class="float-actions">
        <button type="button" class="link" data-action="open-float-page">在智能体问答中打开</button>
        <button type="button" class="link" data-action="close-float" aria-label="关闭">关闭</button>
      </div>
    </div>
    <div class="float-body">${renderChat('float')}</div>`
}

function paintModal() {
  const root = document.getElementById('modal')
  if (!state.modal) {
    root.innerHTML = ''
    return
  }
  if (state.modal.type === 'publish') {
    const name = state.modal.name
    root.innerHTML = `
      <div class="mask">
        <div class="dialog-box">
          <h3>发布智能体</h3>
          <p>发布后，有权限的员工可以在问答和悬浮助手里使用「${esc(name)}」。可见范围：${esc(state.modal.visibility)}。</p>
          <div class="dialog-actions">
            <button type="button" class="btn" data-action="close-modal">取消</button>
            <button type="button" class="btn-primary" data-action="confirm-publish">发布</button>
          </div>
        </div>
      </div>`
    return
  }
  const agent = agentById(state.modal.id)
  root.innerHTML = `
    <div class="mask">
      <div class="dialog-box">
        <h3>删除智能体</h3>
        <p>确认删除「${esc(agent?.name || '')}」？删除后不可恢复。它如果是企业默认，默认会被清空。已有对话仍留在历史里。</p>
        <div class="dialog-actions">
          <button type="button" class="btn" data-action="close-modal">取消</button>
          <button type="button" class="btn-danger" data-action="confirm-delete">删除</button>
        </div>
      </div>
    </div>`
}

function stickBottom() {
  document.querySelectorAll('[data-messages]').forEach((el) => {
    el.scrollTop = el.scrollHeight
  })
}

// ---------------------------------------------------------------------------
// 问答与编排动作
// ---------------------------------------------------------------------------

function buildReply(name, source, question, debug) {
  const usedSearch = source.tools.includes('search_kb')
  if (!usedSearch) {
    return {
      content: '当前配置没有开启知识库检索，只能按提示词直接回答，不能引用资料。',
      citations: [],
      trace: [{ title: '未调用工具', detail: debug ? '调试配置里没有勾选知识库检索' : '已发布配置里没有勾选知识库检索' }],
    }
  }
  if (!source.kbIds.length) {
    return {
      content: '在资料中没找到相关内容。',
      citations: [],
      trace: [
        { title: 'search_kb', detail: `query：${question}` },
        { title: '命中', detail: '没有检索到资料' },
      ],
    }
  }
  const doc = DOC_BY_KB[source.kbIds[0]]
  const kbText = source.kbIds.map(kbName).join('、')
  return {
    content: `根据${kbText}中的资料，关于「${question}」：${doc.text} [1]`,
    citations: [{ no: 1, ...doc }],
    trace: [
      { title: 'search_kb', detail: `query：${question}` },
      { title: '命中', detail: `[1] ${doc.name}` },
      { title: '生成回答', detail: debug ? `调试草稿「${name}」，未写入员工历史` : `使用已发布配置「${name}」` },
    ],
  }
}

function newChat(scope) {
  const current = ctx(scope)
  current.historyOpen = false
  if (current.mode === 'locked') {
    current.activeConversationId = null
    current.selectedAgentId = current.lockedAgentId
    current.selectorLocked = true
  } else {
    current.activeConversationId = null
    current.selectedAgentId = state.company.defaultAgentId || ''
    current.selectorLocked = false
  }
  current.draft = ''
  current.tab = 'dialog'
  if (scope === 'page') {
    go(current.mode === 'locked' ? `/chat?agentId=${current.lockedAgentId}` : '/chat')
    return
  }
  paint()
}

function openConv(scope, id) {
  const conv = convById(id)
  if (!conv) return
  if (scope === 'float') {
    state.float.activeConversationId = conv.id
    state.float.selectedAgentId = conv.agentId
    state.float.selectorLocked = true
    state.float.tab = 'dialog'
    state.float.historyOpen = false
    paint()
    return
  }
  if (state.chat.mode === 'locked') go(`/chat?agentId=${state.chat.lockedAgentId}&conversationId=${conv.id}`)
  else go(`/chat?conversationId=${conv.id}`)
}

function send(scope) {
  const current = ctx(scope)
  const text = current.draft.trim()
  if (!text) return
  const agent = agentById(current.selectedAgentId)
  if (!agent || agent.status !== 'published' || !agent.published) {
    showToast('请选择已发布的智能体')
    return
  }
  let conv = convById(current.activeConversationId)
  if (!conv) {
    conv = {
      id: `c${Date.now()}`,
      agentId: agent.id,
      title: text.slice(0, 18),
      updatedAt: nowText(),
      messages: [],
    }
    state.conversations.unshift(conv)
    current.activeConversationId = conv.id
    current.selectorLocked = true
  } else if (agent.status !== 'published') {
    showToast('该智能体已停用，不能继续提问')
    return
  }
  const at = nowText()
  const reply = buildReply(agent.name, agent.published, text, false)
  conv.messages.push({ role: 'user', content: text, createdAt: at })
  conv.messages.push({
    role: 'assistant',
    ...reply,
    createdAt: at,
    status: 'done',
    elapsedMs: 800 + text.length * 24,
    tokens: 160 + text.length * 2 + reply.content.length * 2,
    feedback: null,
  })
  conv.updatedAt = at
  current.draft = ''
  current.tab = 'dialog'
  const last = state.metrics.counts.length - 1
  state.metrics.counts[last] += 1
  state.metrics.tokens[last] += 860
  const rank = state.agentRank.find((item) => item.id === agent.id)
  if (rank) rank.value += 1
  state.agentRank.sort((a, b) => b.value - a.value)
  const kb = agent.published.kbIds[0]
  const kbRow = state.kbRank.find((item) => item.name === kbName(kb))
  if (kbRow) {
    kbRow.value += 1
    state.kbRank.sort((a, b) => b.value - a.value)
  }
  if (scope === 'page') {
    const hash = state.chat.mode === 'locked'
      ? `/chat?agentId=${state.chat.lockedAgentId}&conversationId=${conv.id}`
      : `/chat?conversationId=${conv.id}`
    history.replaceState(null, '', `#${hash}`)
    state.query = parseHash().query
  }
  paint()
}

function upsertFromArrange(publish) {
  syncInputs()
  const form = state.arrange
  if (!form.name.trim()) {
    showToast('请填写智能体名称')
    return null
  }
  let agent = agentById(form.id)
  const draft = config(form.prompt, [...form.kbIds], [...form.tools], form.visibility)
  if (!agent) {
    agent = {
      id: `a${Date.now()}`,
      name: form.name.trim(),
      desc: '新建智能体',
      status: 'draft',
      dirty: false,
      owner: '管理员',
      updatedAt: nowText(),
      draft,
      published: null,
    }
    state.agents.unshift(agent)
    if (state.debugLogs.new) {
      state.debugLogs[agent.id] = state.debugLogs.new
      delete state.debugLogs.new
    }
    form.id = agent.id
    history.replaceState(null, '', `#/arrange?id=${agent.id}`)
  }
  agent.name = form.name.trim()
  agent.draft = draft
  agent.updatedAt = nowText()
  if (publish) {
    agent.published = config(draft.prompt, [...draft.kbIds], [...draft.tools], draft.visibility)
    agent.status = 'published'
    agent.dirty = false
  } else if (agent.status === 'published') {
    agent.dirty = !sameConfig(agent.draft, agent.published)
  }
  return agent
}

function debugSend() {
  syncInputs()
  const text = state.debugDraft.trim()
  if (!text) return
  const form = state.arrange
  if (!form.name.trim()) {
    showToast('请先填写智能体名称')
    return
  }
  const key = form.id || 'new'
  const reply = buildReply(form.name.trim(), form, text, true)
  state.debugLogs[key] = [...(state.debugLogs[key] || []), { role: 'user', content: text }, { role: 'assistant', content: `${reply.content}\n\n（调试，未写入历史）` }]
  state.debugDraft = ''
  paint()
}

function openFloat() {
  const narrow = window.innerWidth < 760
  const y = narrow ? 8 : 68
  const width = narrow ? window.innerWidth - 16 : Math.min(720, Math.max(480, window.innerWidth - 248))
  state.float.width = width
  state.float.height = Math.max(320, Math.min(narrow ? window.innerHeight - 24 : 520, window.innerHeight - y - 16))
  state.float.x = narrow ? 8 : Math.min(228, Math.max(12, window.innerWidth - width - 16))
  state.float.y = y
  state.float.open = true
}

function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(() => showToast('已复制')).catch(() => fallbackCopy(text))
    return
  }
  fallbackCopy(text)
}

function fallbackCopy(text) {
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.left = '-999px'
  document.body.appendChild(area)
  area.select()
  document.execCommand('copy')
  area.remove()
  showToast('已复制')
}

/** 读取请假或用印表单，新增一条审批中的申请，或覆盖本人尚未通过的申请。 */
function saveAffair() {
  const root = document.getElementById('affair-form')
  if (!root) return
  const type = root.dataset.type
  const id = root.dataset.id
  const value = (name) => root.querySelector(`[name="${name}"]`)?.value.trim() || ''
  const approver = value('approver')
  let patch
  if (type === 'leave') {
    const leaveKind = value('leaveKind')
    const startDate = value('startDate')
    const endDate = value('endDate')
    const days = value('days')
    const reason = value('reason')
    if (!leaveKind || !startDate || !endDate || !days || !reason || !approver) return showToast('请把表单填完整')
    if (endDate < startDate) return showToast('结束日期不能早于开始日期')
    if (!(Number(days) > 0)) return showToast('时长要大于 0')
    patch = {
      leaveKind, startDate, endDate, days, reason, approver,
      title: `${leaveKind} ${days} 天`,
      summary: `${startDate.slice(5)} 至 ${endDate.slice(5)}`,
    }
  } else {
    const fileName = value('fileName')
    const sealKind = value('sealKind')
    const copies = value('copies')
    const purpose = value('purpose')
    if (!fileName || !sealKind || !copies || !purpose || !approver) return showToast('请把表单填完整')
    if (!Number.isInteger(Number(copies)) || Number(copies) < 1) return showToast('份数要是正整数')
    patch = {
      fileName, sealKind, copies, purpose, approver,
      title: fileName,
      summary: `${purpose}，${sealKind}`,
    }
  }
  if (id) {
    const item = state.affairs.find((row) => row.id === id)
    if (!item || !canEditAffair(item)) return showToast('这条申请不能编辑')
    Object.assign(item, patch, { status: '审批中', updatedAt: nowText() })
  } else {
    state.affairs.unshift({
      id: `f${Date.now()}`,
      type,
      applicant: '管理员',
      dept: '企管部',
      status: '审批中',
      updatedAt: nowText(),
      ...patch,
    })
  }
  showToast('已提交')
  go(`/affairs/${type}?box=mine`)
}

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------

function run(el) {
  const { action, scope, id } = el.dataset
  if (action === 'notice') return showToast('暂无新消息')
  if (action === 'toggle-float') {
    if (state.float.open) state.float.open = false
    else openFloat()
    paint()
    return
  }
  if (action === 'close-float') {
    state.float.open = false
    paint()
    return
  }
  if (action === 'open-float-page') {
    const current = state.float
    state.float.open = false
    if (current.activeConversationId) go(`/chat?conversationId=${current.activeConversationId}`)
    else go(current.selectedAgentId ? `/chat?pick=${current.selectedAgentId}` : '/chat')
    return
  }
  if (action === 'close-tab') {
    closeTab(el.dataset.path)
    return
  }
  if (action === 'trend') {
    state.trend = el.dataset.metric
    paint()
    return
  }
  if (action === 'new-chat') return newChat(scope)
  if (action === 'open-conv') return openConv(scope, id)
  if (action === 'all-history') return go('/chat')
  if (action === 'delete-conv') {
    state.conversations = state.conversations.filter((item) => item.id !== id)
    ;[state.chat, state.float].forEach((current) => {
      if (current.activeConversationId === id) {
        current.activeConversationId = null
        if (current.mode !== 'locked') {
          current.selectorLocked = false
          current.selectedAgentId = state.company.defaultAgentId || ''
        }
      }
    })
    showToast('已删除这条对话')
    paint()
    return
  }
  if (action === 'toggle-picker') {
    state.picker = state.picker === scope ? null : scope
    paint()
    return
  }
  if (action === 'pick-agent') {
    const current = ctx(scope)
    if (!current.selectorLocked) current.selectedAgentId = id
    state.picker = null
    paint()
    return
  }
  if (action === 'chat-tab') {
    ctx(scope).tab = el.dataset.tab
    paint()
    return
  }
  if (action === 'open-trace') {
    const current = ctx(scope)
    current.tab = 'trace'
    current.traceId = el.dataset.trace || ''
    paint(false)
    return
  }
  if (action === 'trace-pick') {
    ctx(scope).traceId = el.dataset.trace || ''
    paint(false)
    return
  }
  if (action === 'send') return send(scope)
  if (action === 'new-affair') return go(`/affairs/${el.dataset.type}/form`)
  if (action === 'edit-affair') {
    const item = state.affairs.find((row) => row.id === id)
    if (!item || !canEditAffair(item)) return showToast('这条申请不能编辑')
    return go(`/affairs/${item.type}/form?id=${item.id}`)
  }
  if (action === 'save-affair') return saveAffair()
  if (action === 'affair-pass' || action === 'affair-reject') {
    const item = state.affairs.find((row) => row.id === id)
    if (!item) return
    item.status = action === 'affair-pass' ? '已通过' : '已驳回'
    item.updatedAt = nowText()
    showToast(item.status === '已通过' ? '已通过' : '已驳回')
    paint(false)
    return
  }
  if (action === 'toggle-nav') {
    state.navOpen = !state.navOpen
    paint(false)
    return
  }
  if (action === 'close-nav') {
    state.navOpen = false
    paint(false)
    return
  }
  if (action === 'toggle-history') {
    ctx(scope).historyOpen = !ctx(scope).historyOpen
    paint(false)
    return
  }
  if (action === 'copy-msg') {
    const message = convById(id)?.messages[Number(el.dataset.index)]
    if (message) copyText(message.content)
    return
  }
  if (action === 'feedback') {
    const message = convById(id)?.messages[Number(el.dataset.index)]
    if (!message) return
    message.feedback = message.feedback === el.dataset.vote ? null : el.dataset.vote
    paint(false)
    return
  }
  if (action === 'create-agent') return go('/arrange')
  if (action === 'edit-agent') return go(`/arrange?id=${id}`)
  if (action === 'ask-agent') return go(`/chat?agentId=${id}`)
  if (action === 'save-draft') {
    const agent = upsertFromArrange(false)
    if (!agent) return
    showToast(agent.dirty ? '已保存，尚未覆盖线上配置' : '已保存草稿')
    paint()
    return
  }
  if (action === 'open-publish') {
    if (state.path === '/arrange' || !id) {
      syncInputs()
      if (!state.arrange.name.trim()) return showToast('请填写智能体名称')
      state.modal = { type: 'publish', name: state.arrange.name.trim(), visibility: visibilityLabel(state.arrange.visibility), from: 'arrange' }
    } else {
      const agent = agentById(id)
      state.modal = { type: 'publish', name: agent.name, visibility: visibilityLabel(agent.draft.visibility), from: id }
    }
    paint()
    return
  }
  if (action === 'confirm-publish') {
    if (state.modal.from === 'arrange') {
      const agent = upsertFromArrange(true)
      state.modal = null
      if (agent) showToast('已发布')
    } else {
      const agent = agentById(state.modal.from)
      agent.published = config(agent.draft.prompt, [...agent.draft.kbIds], [...agent.draft.tools], agent.draft.visibility)
      agent.status = 'published'
      agent.dirty = false
      agent.updatedAt = nowText()
      state.modal = null
      showToast('已发布')
    }
    paint()
    return
  }
  if (action === 'disable-agent') {
    const agent = agentById(id)
    agent.status = 'disabled'
    agent.updatedAt = nowText()
    if (state.company.defaultAgentId === agent.id) {
      state.company.defaultAgentId = null
      showToast('已停用，并清空了企业默认智能体')
    } else showToast('已停用')
    paint()
    return
  }
  if (action === 'enable-agent') {
    const agent = agentById(id)
    agent.status = 'published'
    agent.updatedAt = nowText()
    showToast('已重新发布')
    paint()
    return
  }
  if (action === 'default-agent') {
    const agent = agentById(id)
    if (agent.status !== 'published') return showToast('只能把已发布的智能体设为默认')
    state.company.defaultAgentId = agent.id
    showToast(`已设为${state.company.name}的默认智能体`)
    paint()
    return
  }
  if (action === 'ask-delete-agent') {
    const agent = agentById(id)
    if (agent.status === 'published') return showToast('请先停用，再删除')
    state.modal = { type: 'delete', id }
    paint()
    return
  }
  if (action === 'confirm-delete') {
    const agentId = state.modal.id
    state.agents = state.agents.filter((item) => item.id !== agentId)
    if (state.company.defaultAgentId === agentId) state.company.defaultAgentId = null
    state.modal = null
    showToast('已删除')
    if (state.path === '/arrange' && state.arrange?.id === agentId) go('/agents')
    else paint()
    return
  }
  if (action === 'close-modal') {
    state.modal = null
    paint()
    return
  }
  if (action === 'debug-send') return debugSend()
  if (action === 'search-kb') {
    state.kbKeyword = document.getElementById('kb-keyword').value
    paint()
    return
  }
  if (action === 'reset-kb') {
    state.kbKeyword = ''
    paint()
    return
  }
  if (action === 'search-doc') {
    state.docKeyword = document.getElementById('doc-keyword').value
    state.docKb = document.getElementById('doc-kb').value
    paint()
    return
  }
  if (action === 'open-docs') {
    state.docKb = id
    state.docKeyword = ''
    go(`/docs?knowledgeId=${id}`)
  }
}

function closeTab(path) {
  if (path === '/dashboard') return
  const index = state.tabs.findIndex((item) => item.path === path)
  if (index < 0) return
  const active = state.activeTab === path
  state.tabs.splice(index, 1)
  if (!active) {
    paint()
    return
  }
  const next = state.tabs[index] || state.tabs[index - 1]
  go(next.hash)
}

document.addEventListener('click', (event) => {
  if (event.target.classList.contains('mask')) {
    state.modal = null
    paint()
    return
  }
  const actionEl = event.target.closest('[data-action]')
  if (actionEl) {
    syncInputs()
    run(actionEl)
    return
  }
  if (state.picker && !event.target.closest('.picker')) {
    state.picker = null
    paint()
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (state.modal) {
      state.modal = null
      paint()
    } else if (state.picker) {
      state.picker = null
      paint()
    }
    return
  }
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  const box = event.target.closest('[data-draft]')
  if (!box) return
  event.preventDefault()
  if (box.dataset.draft === 'debug') debugSend()
  else {
    ctx(box.dataset.draft).draft = box.value
    send(box.dataset.draft)
  }
})

document.addEventListener('input', (event) => {
  if (!event.target.matches('[data-picker-filter]')) return
  const keyword = event.target.value.trim()
  event.target.closest('.picker-pop').querySelectorAll('[data-name]').forEach((button) => {
    button.hidden = keyword && !button.dataset.name.includes(keyword)
  })
})

document.addEventListener('submit', (event) => event.preventDefault())

let drag = null
document.addEventListener('pointerdown', (event) => {
  const bar = event.target.closest('[data-drag]')
  if (!bar || event.target.closest('button, a, input, textarea')) return
  drag = { dx: event.clientX - state.float.x, dy: event.clientY - state.float.y }
})
document.addEventListener('pointermove', (event) => {
  if (!drag) return
  const box = document.getElementById('float')
  const maxX = window.innerWidth - box.offsetWidth - 8
  const maxY = window.innerHeight - 48
  state.float.x = Math.min(Math.max(8, event.clientX - drag.dx), Math.max(8, maxX))
  state.float.y = Math.min(Math.max(8, event.clientY - drag.dy), Math.max(8, maxY))
  box.style.left = `${state.float.x}px`
  box.style.top = `${state.float.y}px`
})
document.addEventListener('pointerup', () => { drag = null })

window.addEventListener('hashchange', applyRoute)
if (!location.hash) history.replaceState(null, '', '#/dashboard')
applyRoute()
