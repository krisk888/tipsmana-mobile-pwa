/**
 * Login.vue — unit tests
 * Tests: quick login error display, role buttons, regular login flow
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../../src/shared/api')
vi.mock('../../src/shared/auth', () => ({
  login: vi.fn(),
  loadToken: vi.fn(() => null),
  logout: vi.fn(),
  isAuthenticated: vi.fn(() => false),
  getEstablishmentId: vi.fn(() => null),
}))
vi.mock('../../src/stores/authStore', () => {
  const mockStore = {
    login: vi.fn(),
    quickLogin: vi.fn(),
    error: null,
    loading: false,
    roleCode: null,
  }
  return {
    useAuthStore: vi.fn(() => mockStore),
  }
})

import { useAuthStore } from '../../src/stores/authStore'
import Login from '../../src/views/Login.vue'

function mountComponent() {
  return mount(Login, {
    global: {
      plugins: [
        createRouter({
          history: createMemoryHistory(),
          routes: [
            { path: '/login', name: 'Login', component: Login },
            { path: '/pilot', name: 'Pilot' },
            { path: '/cuisine', name: 'Cuisine' },
          ],
        }),
      ],
    },
  })
}

describe('Login.vue — Quick login error display', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('affiche le message d erreur quand quickLogin echoue', async () => {
    const authStore = useAuthStore()
    authStore.quickLogin.mockImplementation(() => {
      authStore.error = 'Identifiants invalides'
      return Promise.resolve(false)
    })

    const wrapper = mountComponent()
    await wrapper.vm.$nextTick()

    // Cliquer sur le bouton quick login du rôle CUISINE
    const cuisineBtn = wrapper.findAll('.demo-btn').find(b =>
      b.text().includes('Chef cuisine')
    )
    if (cuisineBtn) await cuisineBtn.trigger('click')

    // L erreur doit etre visible dans le DOM
    const errorEl = wrapper.find('.error')
    expect(errorEl.exists()).toBe(true)
    expect(errorEl.text()).toContain('Identifiants')
  })

  it('affiche le message d erreur quand le login regular echoue', async () => {
    const authStore = useAuthStore()
    authStore.login.mockImplementation(() => {
      authStore.error = 'Serveur injoignable'
      return Promise.resolve(false)
    })

    const wrapper = mountComponent()
    await wrapper.vm.$nextTick()

    // Declencher le login en soumettant le formulaire
    const form = wrapper.find('.login-form')
    if (form) await form.trigger('submit.prevent')
    await wrapper.vm.$nextTick()

    const errorEl = wrapper.find('.error')
    expect(errorEl.exists()).toBe(true)
    expect(errorEl.text()).toContain('Serveur')
  })

  it('possede des boutons de role pour chaque role disponible', () => {
    const wrapper = mountComponent()
    const demoBtns = wrapper.findAll('.demo-btn')
    expect(demoBtns.length).toBe(7) // OWNER, MANAGER, CUISINE, INVENTAIRE, VENTES, ACHATS, SERVEUR
  })
})