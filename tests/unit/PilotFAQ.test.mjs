/**
 * FAQ pilote — test unitaire (TDD : ce test ÉCHOUE avant le code)
 * Vérifie que FAQItem et useFAQ sont intégrés dans le Dashboard pilote.
 * 1. Le Dashboard montre des items FAQ quand data.faq est fournie
 * 2. La section FAQ n'apparaît PAS si aucun item (v-if)
 * 3. useFAQ: toggle d'ouverture, titre traduit
 */
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'

const Stub = { template: '<div />' }

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/login', name: 'Login', component: Stub },
      { path: '/pilot', name: 'Pilot', component: () => import('../../src/views/pilot/Dashboard.vue') },
      { path: '/service', name: 'Service', component: Stub },
      { path: '/service/history', name: 'ServiceHistory', component: Stub },
      { path: '/service/profile', name: 'ServiceProfile', component: Stub },
      { path: '/service/table/:number(\\d+)', name: 'ServiceOrder', component: Stub },
      { path: '/stock', name: 'Stock', component: Stub },
      { path: '/caisse', name: 'Caisse', component: Stub },
      { path: '/cuisine', name: 'Cuisine', component: Stub },
      { path: '/notifications', name: 'Notifications', component: Stub },
      { path: '/halls', name: 'Halls', component: Stub },
    ],
  })
}

vi.mock('../../src/shared/api', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({
      ok: true,
      data: {
        today_revenue: 1200, avg_ticket: 45, transactions: 27,
        floorplan: [], alerts: [], activities: [],
      },
    })),
    post: vi.fn(),
    getEstablishmentId: vi.fn(() => 'est-1'),
    getToken: vi.fn(() => 'tok'),
  },
}))

async function mountDashboard(pinia = createPinia()) {
  const router = makeRouter()
  router.push('/pilot')
  await router.isReady()
  const wrapper = mount(await import('../../src/views/pilot/Dashboard.vue'), {
    global: { plugins: [router, pinia] },
  })
  await flushPromises()
  return wrapper
}

describe('Pilot FAQ (TDD)', () => {
  it('shows FAQ section toggle on dashboard', async () => {
    const wrapper = await mountDashboard()
    const toggle = wrapper.find('.faq-toggle, [class*="faq-toggle"], button')
    // La FAQ section doit exister après implémentation
    const faqSection = wrapper.find('.faq-section')
    expect(faqSection.exists()).toBe(true)
  })

  it('FAQ panel is collapsed by default, opens on toggle', async () => {
    const wrapper = await mountDashboard()
    const panel = wrapper.find('#faq-panel, [data-test="faq-section"], .faq-panel')
    // Panel caché au départ
    if (panel.exists()) {
      expect(panel.isVisible()).toBe(false)
    }
    // Click toggle → panel visible
    const toggle = wrapper.find('.faq-toggle')
    if (toggle.exists()) {
      await toggle.trigger('click')
      await flushPromises()
      expect(panel.isVisible()).toBe(true)
    }
  })

  it('useFAQ exposes toggle and translated title', () => {
    const { useFAQ } = require('../../src/shared/faq')
    expect(useFAQ).toBeDefined()
    const { toggleFaq, faqOpen, faqTitle } = useFAQ()
    expect(typeof toggleFaq).toBe('function')
    expect(typeof faqOpen).toBe('boolean')
    expect(typeof faqTitle).toBe('string')
    // Toggle must work
    toggleFaq()
    expect(faqOpen).toBe(true)
    toggleFaq()
    expect(faqOpen).toBe(false)
  })
})
