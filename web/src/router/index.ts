import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { setupGuard } from './guard'
import './meta'

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'Login',
    component: () => import('@/views/login/index.vue'),
    meta: { public: true, title: '登录' },
  },
  {
    path: '/',
    name: 'Layout',
    component: () => import('@/layouts/BasicLayout.vue'),
    children: [
      {
        path: 'agent/arrange',
        name: 'AgentArrange',
        component: () => import('@/views/rag/agent/arrange.vue'),
        meta: { title: '智能体编排' },
      },
      {
        path: 'affairs/:type/form',
        name: 'AffairForm',
        component: () => import('@/views/affair/form.vue'),
        meta: { title: '办事申请' },
      },
    ],
  },
  { path: '/chat', redirect: (to) => ({ path: '/agent/chat', query: to.query }) },
  { path: '/rag/document', redirect: (to) => ({ path: '/agent/document', query: to.query }) },
  { path: '/rag/knowledge', redirect: '/agent/knowledge' },
  { path: '/rag', redirect: '/agent/knowledge' },
  {
    path: '/:pathMatch(.*)*',
    name: 'NotFound',
    component: () => import('@/views/exception/404.vue'),
    meta: { title: '页面不存在' },
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

setupGuard(router)

export default router
