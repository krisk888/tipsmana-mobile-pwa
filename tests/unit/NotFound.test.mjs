/**
 * NotFound.vue — unit tests
 * Tests: renders 404 title, detail text, home link, i18n keys
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'

vi.mock('../../src/shared/api')
vi.mock('../../src/shared/auth', () => ({
  auth: { user: null, establishments: [], token: null },
  login: vi.fn(),
  loadToken: vi.fn(() => null),
  logout: vi.fn(),
  isAuthenticated: vi.fn(() => false),
  getEstablishmentId: vi.fn(() => null),
}))

import NotFound from '../../src/views/NotFound.vue'

function mountComponent() {
  return mount(NotFound, {
    global: {
      plugins: [
        createRouter({
          history: createMemoryHistory(),
          routes: [
            { path: '/', name: 'Home', component: { template: '<div/>' } },
            { path: '/:pathMatch(.*)*', name: 'NotFound', component: NotFound },
          ],
        }),
      ],
    },
  })
}

describe('NotFound.vue — Page 404', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('affiche le code 404', () => {
    const wrapper = mountComponent()
    expect(wrapper.text()).toContain('404')
  })

  it('affiche le titre de la page introuvable', () => {
    const wrapper = mountComponent()
    expect(wrapper.text()).toContain('Page introuvable')
  })

  it('affiche le message de détail', () => {
    const wrapper = mountComponent()
    expect(wrapper.text()).toContain('n\'existe pas')
  })

  it('affiche un lien vers la page d\'accueil', () => {
    const wrapper = mountComponent()
    const link = wrapper.find('a')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('/pilot')
    expect(link.text()).toContain('Retour à l\'accueil')
  })

  it('contient l\'icône de recherche', () => {
    const wrapper = mountComponent()
    expect(wrapper.text()).toContain('🔍')
  })
})