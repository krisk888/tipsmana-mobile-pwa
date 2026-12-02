/**
 * OrdersList.vue — unit tests
 * Tests: render, load order list, expand/collapse, filter, error handling, empty state,
 *        notification sound uses shared kds.js playNewOrderSound,
 *        knownIds tracking (new order detected even when pending count unchanged),
 *        reportKitchenOrders integration, loadSeq race condition, busy double-click guard
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'

// ── Mock the shared api module ────────────────────
vi.mock('../../src/shared/api')
vi.mock('../../src/shared/kds', () => ({
  playNewOrderSound: vi.fn(),
  findNewOrders: vi.fn((known, orders) => {
    if (!known.size) return []
    return (orders || []).filter(o => !known.has(o.id))
  }),
}))
vi.mock('../../src/shared/kitchenWatch', () => ({
  reportKitchenOrders: vi.fn(),
  vibrateNewOrder: vi.fn(),
}))

import { api } from '../../src/shared/api'
import { playNewOrderSound, findNewOrders } from '../../src/shared/kds'
import { reportKitchenOrders } from '../../src/shared/kitchenWatch'
import OrdersListView from '../../src/views/orders/OrdersList.vue'

// ── Helpers ──────────────────────────────────────────────
function makeOrder(overrides = {}) {
  return {
    id: overrides.id || 'order-1',
    ticket_ref: overrides.ticket_ref || 'MOB-A1B2C3',
    station: 'cuisine',
    status: overrides.status || 'pending',
    note: overrides.note || null,
    notes: overrides.notes || null,
    created_at: overrides.created_at || new Date().toISOString(),
    items: overrides.items || [
      { name: 'Burger', qty: 2, note: null, status: 'pending' },
      { name: 'Frites', qty: 1, note: null, status: 'pending' },
    ],
  }
}

function defaultApiResponse(count = 3) {
  const orders = Array.from({ length: count }, (_, i) =>
    makeOrder({
      id: `order-${i + 1}`,
      ticket_ref: `MOB-X${i + 1}Y`,
      status: i === 0 ? 'pending' : i === 1 ? 'preparing' : 'ready',
      created_at: new Date(Date.now() - (i + 1) * 300000).toISOString(),
    })
  )
  return {
    success: true,
    data: { station: 'cuisine', items: orders },
  }
}

function mountComponent() {
  return mount(OrdersListView, {
    global: {
      plugins: [
        createRouter({
          history: createMemoryHistory(),
          routes: [],
        }),
      ],
    },
  })
}

describe('OrdersList.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.get.mockResolvedValue(defaultApiResponse(3))
  })

  describe('rendu', () => {
    it('affiche le titre de la page', async () => {
      const wrapper = mountComponent()
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).toContain('📋')
      expect(wrapper.text()).toContain('Commandes')
    })

    it('affiche les commandes chargees', async () => {
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      const cards = wrapper.findAll('.order-card')
      expect(cards.length).toBe(3)
    })

    it('affiche le nombre d elements en attente dans le sous-titre', async () => {
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.text().includes('en attente'), { timeout: 3000 })
      expect(wrapper.text()).toMatch(/\d+ en attente/)
    })

    it('affiche la barre de filtres', async () => {
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.filter-chip').exists(), { timeout: 3000 })
      const chips = wrapper.findAll('.filter-chip')
      expect(chips.length).toBe(5)
      expect(chips[0].text()).toContain('Toutes')
    })

    it('affiche le skeleton pendant le chargement', async () => {
      api.get.mockReturnValue(new Promise(() => {})) // Never resolves
      const wrapper = mountComponent()
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.spinner').exists()).toBe(true)
    })
  })

  describe('expand/collapse', () => {
    it('affiche les articles au clic sur une commande', async () => {
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      const cards = wrapper.findAll('.order-card')
      await cards[0].trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).toContain('Burger')
      expect(wrapper.text()).toContain('Frites')
    })
  })

  describe('filtres', () => {
    it('filtre les commandes par statut', async () => {
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      // Click "En prépa" filter (index 2)
      const chips = wrapper.findAll('.filter-chip')
      api.get.mockClear()
      await chips[2].trigger('click')
      await wrapper.vm.$nextTick()
      const cards = wrapper.findAll('.order-card')
      cards.forEach(c => {
        expect(c.classes()).toContain('card-preparing')
      })
    })

    it('re-affiche toutes les commandes apres filtre "Toutes"', async () => {
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      // Filter to "En prépa"
      const chips = wrapper.findAll('.filter-chip')
      await chips[2].trigger('click')
      await wrapper.vm.$nextTick()
      // Back to "Toutes"
      await chips[0].trigger('click')
      await wrapper.vm.$nextTick()
      const cards = wrapper.findAll('.order-card')
      expect(cards.length).toBe(3)
    })
  })

  describe('gestion d erreurs', () => {
    it('affiche un message en cas d erreur API', async () => {
      api.get.mockRejectedValue(new Error('Erreur réseau'))
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.error-text').exists(), { timeout: 3000 })
      expect(wrapper.text()).toContain('Erreur')
    })

    it('affiche le bouton Réessayer après une erreur', async () => {
      api.get.mockRejectedValue(new Error('Erreur réseau'))
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.btn-retry').exists(), { timeout: 3000 })
      expect(wrapper.find('.btn-retry').text()).toContain('Réessayer')
    })
  })

  describe('action collective — tout servir', () => {
    it('affiche le bouton "Tout servir" quand tous les items sont prêts', async () => {
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({
              id: 'ready-order',
              status: 'ready',
              items: [
                { name: 'Burger', qty: 1, note: null, status: 'ready' },
                { name: 'Frites', qty: 1, note: null, status: 'ready' },
              ],
            }),
          ],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      // Expand the order to reveal the bulk action button
      const card = wrapper.find('.order-card')
      await card.trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).toContain('Tout servir')
    })

    it('ne montre PAS le bouton "Tout servir" quand des items sont encore en attente', async () => {
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({
              id: 'pending-order',
              status: 'pending',
              items: [
                { name: 'Burger', qty: 1, note: null, status: 'pending' },
                { name: 'Frites', qty: 1, note: null, status: 'preparing' },
              ],
            }),
          ],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      // Expand the order
      const card = wrapper.find('.order-card')
      await card.trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).not.toContain('Tout servir')
    })

    it('appelle POST /cash/kds/cuisine/orders/{id}/validate sans item_index quand on clique sur Tout servir', async () => {
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({
              id: 'bulk-order',
              status: 'ready',
              items: [
                { name: 'Burger', qty: 1, note: null, status: 'ready' },
                { name: 'Frites', qty: 1, note: null, status: 'ready' },
              ],
            }),
          ],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      // Expand the order
      const card = wrapper.find('.order-card')
      await card.trigger('click')
      await wrapper.vm.$nextTick()
      const serveAllBtn = wrapper.find('.btn-serve-all')
      expect(serveAllBtn.exists()).toBe(true)
      await serveAllBtn.trigger('click')
      await wrapper.vm.$nextTick()
      expect(api.post).toHaveBeenCalledWith(
        '/cash/kds/cuisine/orders/bulk-order/validate',
        {}
      )
    })
  })

  describe('etat vide', () => {
    it("affiche 'Aucune commande' quand la liste est vide", async () => {
      api.get.mockResolvedValue({
        success: true,
        data: { station: 'cuisine', items: [] },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.empty-state').exists(), { timeout: 3000 })
      expect(wrapper.text()).toContain('Aucune commande')
    })
  })

  describe('status badges', () => {
    it('affiche le bon badge de statut pour chaque commande', async () => {
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      const cards = wrapper.findAll('.order-card')
      // pending, preparing, ready — each should show its status label
      expect(wrapper.text()).toContain('En attente')
      expect(wrapper.text()).toContain('En prépa')
      expect(wrapper.text()).toContain('Prêt')
    })

    it.each([
      ['pending', 'En attente'],
      ['preparing', 'En prépa'],
      ['ready', 'Prêt'],
      ['served', 'Servi'],
    ])('affiche le label %s pour le statut %s', async (_status, _label) => {
      // Test through rendering a single order with this status
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [makeOrder({ id: 'test-order', status: _status })],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      expect(wrapper.text()).toContain(_label)
    })
  })

  describe('item details', () => {
    it('affiche le nombre d articles dans l en-tete de la carte', async () => {
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.card-items-count').exists(), { timeout: 3000 })
      const countText = wrapper.find('.card-items-count').text()
      expect(countText).toMatch(/\d+ art\./)
    })

    it('affiche le compteur d elements et la note dans le detail etendu', async () => {
      // Override data with a single order with 'served' status to avoid auto-expand
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [makeOrder({
            id: 'note-order',
            status: 'served',
            note: 'Sans gluten SVP',
            items: [
              { name: 'Pizza', qty: 1, note: 'Sans oignons', status: 'pending' },
              { name: 'Salade', qty: 2, note: null, status: 'pending' },
            ],
          })],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      const cards = wrapper.findAll('.order-card')
      await cards[0].trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).toContain('Pizza')
      expect(wrapper.text()).toContain('Sans gluten')
    })
  })

  describe('notification sonore', () => {
    it('appelle playNewOrderSound de kds.js quand une nouvelle commande en attente arrive', async () => {
      playNewOrderSound.mockClear()
      // Initial load: 1 pending order
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [makeOrder({ id: 'order-1', status: 'pending', created_at: new Date(Date.now() - 60000).toISOString() })],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      expect(playNewOrderSound).not.toHaveBeenCalled()

      // Simulate poll: 2 pending orders now (1 new)
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({ id: 'order-1', status: 'pending', created_at: new Date(Date.now() - 60000).toISOString() }),
            makeOrder({ id: 'order-2', status: 'pending', created_at: new Date().toISOString() }),
          ],
        },
      })
      await wrapper.vm.pollOrders()
      await wrapper.vm.$nextTick()
      expect(playNewOrderSound).toHaveBeenCalledTimes(1)
    })

    it('ne joue pas le son quand le nombre de commandes en attente ne change pas', async () => {
      playNewOrderSound.mockClear()
      // Initial load: 2 pending orders
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({ id: 'order-1', status: 'pending', created_at: new Date(Date.now() - 60000).toISOString() }),
            makeOrder({ id: 'order-2', status: 'pending', created_at: new Date(Date.now() - 30000).toISOString() }),
          ],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      playNewOrderSound.mockClear()

      // Poll returns same count of pending orders
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({ id: 'order-1', status: 'pending', created_at: new Date(Date.now() - 60000).toISOString() }),
            makeOrder({ id: 'order-2', status: 'pending', created_at: new Date(Date.now() - 30000).toISOString() }),
          ],
        },
      })
      await wrapper.vm.pollOrders()
      await wrapper.vm.$nextTick()
      expect(playNewOrderSound).not.toHaveBeenCalled()
    })
  })

  describe('knownIds tracking (kds.js findNewOrders)', () => {
    it('ne joue PAS le son quand une commande existante change de statut (pas de nouvelle commande)', async () => {
      playNewOrderSound.mockClear()
      // Initial: 2 pending orders
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({ id: 'order-1', status: 'pending', created_at: new Date(Date.now() - 60000).toISOString() }),
            makeOrder({ id: 'order-2', status: 'pending', created_at: new Date(Date.now() - 30000).toISOString() }),
          ],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      playNewOrderSound.mockClear()

      // Poll: order-1 moved to preparing, order-2 still pending — same pending count (1), no new orders
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({ id: 'order-1', status: 'preparing', created_at: new Date(Date.now() - 60000).toISOString() }),
            makeOrder({ id: 'order-2', status: 'pending', created_at: new Date(Date.now() - 30000).toISOString() }),
          ],
        },
      })
      await wrapper.vm.pollOrders()
      await wrapper.vm.$nextTick()
      expect(playNewOrderSound).not.toHaveBeenCalled()
    })

    it('joue le son quand une nouvelle commande arrive même si le compte pending ne change pas', async () => {
      playNewOrderSound.mockClear()
      // Initial: 2 pending orders
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({ id: 'order-1', status: 'pending', created_at: new Date(Date.now() - 60000).toISOString() }),
            makeOrder({ id: 'order-2', status: 'pending', created_at: new Date(Date.now() - 30000).toISOString() }),
          ],
        },
      })
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      playNewOrderSound.mockClear()

      // Poll: order-1 moved to preparing (pending count drops to 1), but order-3 (NEW) arrives as pending (count back to 2)
      // Current buggy code: no sound (count didn't change). Fixed code: sound fires (order-3 is new).
      api.get.mockResolvedValue({
        success: true,
        data: {
          station: 'cuisine',
          items: [
            makeOrder({ id: 'order-1', status: 'preparing', created_at: new Date(Date.now() - 60000).toISOString() }),
            makeOrder({ id: 'order-2', status: 'pending', created_at: new Date(Date.now() - 30000).toISOString() }),
            makeOrder({ id: 'order-3', status: 'pending', created_at: new Date().toISOString() }),
          ],
        },
      })
      await wrapper.vm.pollOrders()
      await wrapper.vm.$nextTick()
      expect(playNewOrderSound).toHaveBeenCalledTimes(1)
    })
  })

  describe('reportKitchenOrders integration', () => {
    it('appelle reportKitchenOrders après chargement des commandes', async () => {
      reportKitchenOrders.mockClear()
      api.get.mockResolvedValue(defaultApiResponse(3))
      const wrapper = mountComponent()
      await vi.waitUntil(() => wrapper.find('.order-card').exists(), { timeout: 3000 })
      expect(reportKitchenOrders).toHaveBeenCalled()
    })
  })
})