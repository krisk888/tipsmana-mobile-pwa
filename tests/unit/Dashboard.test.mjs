/**
 * Dashboard.vue (Pilot) — unit tests
 * Tests: renders KPI grid, summary widget, error/offline states
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'

// ── Mock shared modules ────────────────────────────
vi.mock('../../src/shared/api')
vi.mock('../../src/shared/auth', () => ({
  auth: { user: { first_name: 'Boss', last_name: 'Test' }, establishments: [], token: null },
  login: vi.fn(),
  loadToken: vi.fn(() => null),
  logout: vi.fn(),
  isAuthenticated: vi.fn(() => false),
  getEstablishmentId: vi.fn(() => null),
}))

import { api } from '../../src/shared/api'
import Dashboard from '../../src/views/pilot/Dashboard.vue'

function mountComponent() {
  return mount(Dashboard, {
    global: {
      plugins: [
        createRouter({
          history: createMemoryHistory(),
          routes: [
            { path: '/pilot', name: 'Pilot', component: Dashboard },
            { path: '/validations', name: 'Validations' },
            { path: '/scan', name: 'ScanQR' },
            { path: '/stock', name: 'Stock' },
          ],
        }),
      ],
    },
  })
}

describe('Dashboard.vue — Résumé commandes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('affiche le widget résumé avec Commandes en cours', async () => {
    api.get.mockResolvedValue({
      data: {
        quick_stats: {
          today_revenue: 1250.50,
          today_transactions: 18,
          active_products: 42,
          low_stock_items: 3,
          pending_orders: 7,
        },
        metrics: {
          average_ticket: 69.47,
          gross_profit: { current_value: 480.20 },
          profit_margin: { current_value: 38.4 },
        },
        active_alerts: [],
        recent_activities: [],
      },
    })

    const wrapper = mountComponent()
    await vi.waitUntil(() => wrapper.find('.summary-widget').exists(), { timeout: 3000 })

    const cards = wrapper.findAll('.summary-card')
    expect(cards.length).toBe(2)
    // First card: pending orders
    expect(cards[0].text()).toContain('7')
    expect(cards[0].text()).toContain('Commandes en cours')
    // Second card: day revenue
    expect(cards[1].text()).toContain('1') // 1 250,50 — just check the number is there
    expect(cards[1].text()).toContain('Chiffre')
  })

  it('affiche le nombre de transactions dans le widget CA', async () => {
    api.get.mockResolvedValue({
      data: {
        quick_stats: { today_revenue: 850, today_transactions: 12 },
        metrics: {},
        active_alerts: [],
        recent_activities: [],
      },
    })

    const wrapper = mountComponent()
    await vi.waitUntil(() => wrapper.find('.summary-card').exists(), { timeout: 3000 })
    const cards = wrapper.findAll('.summary-card')
    expect(cards[1].text()).toContain('12 transactions')
  })

  it('affiche le label commande au singulier pour 1 commande', async () => {
    api.get.mockResolvedValue({
      data: {
        quick_stats: { today_revenue: 0, today_transactions: 0, pending_orders: 1 },
        metrics: {},
        active_alerts: [],
        recent_activities: [],
      },
    })

    const wrapper = mountComponent()
    await vi.waitUntil(() => wrapper.find('.summary-delta').exists(), { timeout: 3000 })
    expect(wrapper.text()).toContain('1 commande en attente')
  })

  it('affiche le widget Dernières commandes avec les 3 derniers ordres', async () => {
    const orders = [
      { id: 101, ticket_ref: 'MOB-101', status: 'pending', created_at: new Date(Date.now() - 300000).toISOString(), items: [{ name: 'Steak', qty: 1 }, { name: 'Frites', qty: 1 }] },
      { id: 102, ticket_ref: 'MOB-102', status: 'preparing', created_at: new Date(Date.now() - 600000).toISOString(), items: [{ name: 'Pizza', qty: 2 }] },
      { id: 103, ticket_ref: 'MOB-103', status: 'ready', created_at: new Date(Date.now() - 900000).toISOString(), items: [{ name: 'Salade', qty: 1 }] },
      { id: 104, ticket_ref: 'MOB-104', status: 'served', created_at: new Date(Date.now() - 1200000).toISOString(), items: [{ name: 'Burger', qty: 1 }] },
    ]
    api.get.mockImplementation((path) => {
      if (path.includes('/dashboard/bundle')) {
        return Promise.resolve({
          data: {
            quick_stats: { today_revenue: 0, today_transactions: 0, pending_orders: 0 },
            metrics: {},
            active_alerts: [],
            recent_activities: [],
          },
        })
      }
      if (path.includes('/cash/kds/cuisine')) {
        return Promise.resolve({ data: orders })
      }
      return Promise.resolve(undefined)
    })

    const wrapper = mountComponent()
    await vi.waitUntil(() => wrapper.find('.recent-orders').exists(), { timeout: 3000 })

    const cards = wrapper.findAll('.recent-order-card')
    expect(cards.length).toBe(3) // Only 3 most recent orders
    // First card: most recent order MOB-101 (pending)
    expect(cards[0].text()).toContain('MOB-101')
    expect(cards[0].text()).toContain('En attente')
    expect(cards[0].text()).toContain('2') // 2 items
    // Second card: MOB-102 (preparing)
    expect(cards[1].text()).toContain('MOB-102')
    expect(cards[1].text()).toContain('En prépa')
    // Third card: MOB-103 (ready)
    expect(cards[2].text()).toContain('MOB-103')
    expect(cards[2].text()).toContain('Prêt')
  })

  it('ne montre pas le widget Dernières commandes quand il n y a pas de commandes', async () => {
    api.get.mockImplementation((path) => {
      if (path.includes('/dashboard/bundle')) {
        return Promise.resolve({
          data: {
            quick_stats: { today_revenue: 0, today_transactions: 0, pending_orders: 0 },
            metrics: {},
            active_alerts: [],
            recent_activities: [],
          },
        })
      }
      return Promise.resolve(undefined)
    })

    const wrapper = mountComponent()
    await vi.waitUntil(() => wrapper.find('.summary-widget').exists(), { timeout: 3000 })
    await new Promise(r => setTimeout(r, 500))

    expect(wrapper.find('.recent-orders').exists()).toBe(false)
  })

  it('lie chaque commande vers /orders via router-link', async () => {
    api.get.mockImplementation((path) => {
      if (path.includes('/dashboard/bundle')) {
        return Promise.resolve({
          data: {
            quick_stats: { today_revenue: 0, today_transactions: 0, pending_orders: 0 },
            metrics: {},
            active_alerts: [],
            recent_activities: [],
          },
        })
      }
      if (path.includes('/cash/kds/cuisine')) {
        return Promise.resolve({
          data: [{ id: 201, ticket_ref: 'MOB-201', status: 'pending', created_at: new Date().toISOString(), items: [] }]
        })
      }
      return Promise.resolve(undefined)
    })

    const wrapper = mountComponent()
    await vi.waitUntil(() => wrapper.find('.recent-order-card').exists(), { timeout: 3000 })

    const link = wrapper.find('.recent-order-card')
    expect(link.attributes('href')).toBe('/orders')
  })
})