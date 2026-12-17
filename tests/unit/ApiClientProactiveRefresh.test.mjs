/**
 * ApiClient — rafraîchissement proactif du token
 * Vérifie que l'API client planifie un rafraîchissement du token
 * avant son expiration (2 min avant) et annule le rafraîchissement
 * quand un nouveau token est sauvegardé ou lors du logout.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../src/shared/offlineStore', () => ({
  clearCache: vi.fn(() => Promise.resolve()),
  setCached: vi.fn(() => Promise.resolve()),
  getCached: vi.fn(() => Promise.resolve(null)),
  invalidateCached: vi.fn(() => Promise.resolve()),
  enqueueRequest: vi.fn(() => Promise.resolve()),
  flushToServer: vi.fn(() => Promise.resolve({ synced: 0, failed: 0 })),
  getBadgeCount: vi.fn(() => Promise.resolve(0)),
}))
vi.mock('../../src/i18n', () => ({
  t: (key) => key,
}))

import { api } from '../../src/shared/api'

function makeFetchMock(response) {
  return vi.fn((_url, config) => {
    if (response === null) {
      return new Promise(() => {})
    }
    return new Promise((resolve, reject) => {
      if (config?.signal) {
        config.signal.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      }
      if (response) {
        setTimeout(() => resolve(response), 0)
      }
    })
  })
}

describe('ApiClient — rafraîchissement proactif du token', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: true, writable: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('proactive token refresh scheduling', () => {
    it('planifie un rafraîchissement du token 2 minutes avant l\'expiration', async () => {
      const fetchMock = makeFetchMock({
        ok: true, status: 200,
        text: () => Promise.resolve(JSON.stringify({
          data: { access_token: 'new-token', refresh_token: 'new-refresh', expires_in: 900 }
        })),
      })
      global.fetch = fetchMock

      // Token qui expire dans 300s (5 min) — rafraîchissement planifié dans 180s (3 min)
      const tokenData = {
        access_token: 'old-token',
        refresh_token: 'old-refresh',
        establishment_id: 1,
        expires_at: Date.now() + 300_000,
      }
      localStorage.setItem('tipsmana_token', JSON.stringify(tokenData))

      // Appeler scheduleProactiveRefresh (ce que le auth store fait après login)
      api.scheduleProactiveRefresh()

      // Avancer le temps de 179s — le rafraîchissement n'a PAS encore eu lieu
      vi.advanceTimersByTime(179_000)
      let refreshCalls = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/auth/refresh')
      ).length
      expect(refreshCalls).toBe(0)

      // Avancer 1s de plus — le rafraîchissement est déclenché
      vi.advanceTimersByTime(1_000)
      refreshCalls = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/auth/refresh')
      ).length
      expect(refreshCalls).toBe(1)
    })

    it('annule le rafraîchissement planifié quand un nouveau token est sauvegardé', async () => {
      const fetchMock = makeFetchMock({
        ok: true, status: 200,
        text: () => Promise.resolve(JSON.stringify({
          data: { access_token: 'newer-token', refresh_token: 'newer-refresh', expires_in: 900 }
        })),
      })
      global.fetch = fetchMock

      // Token qui expire dans 300s — rafraîchissement planifié dans 180s
      const tokenData = {
        access_token: 'old-token',
        refresh_token: 'old-refresh',
        establishment_id: 1,
        expires_at: Date.now() + 300_000,
      }
      localStorage.setItem('tipsmana_token', JSON.stringify(tokenData))

      api.scheduleProactiveRefresh()

      // Avancer le temps de 100s — le rafraîchissement n'a pas encore eu lieu
      vi.advanceTimersByTime(100_000)

      // Maintenant, simuler un nouveau token sauvegardé (ex: refresh réussi)
      // _saveTokens() appelle _scheduleTokenRefresh() qui annule l'ancien timer
      const newTokenData = {
        access_token: 'fresh-token',
        refresh_token: 'fresh-refresh',
        establishment_id: 1,
        expires_at: Date.now() + 900_000, // expire dans 15 min
      }
      localStorage.setItem('tipsmana_token', JSON.stringify(newTokenData))
      api._saveTokens(newTokenData)

      // Avancer le temps — aucun appel de refresh supplémentaire ne devrait être fait
      // pour l'ancien token (le scheduler a été annulé)
      const refreshCallsBefore = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/auth/refresh')
      ).length

      vi.advanceTimersByTime(200_000)

      const refreshCallsAfter = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/auth/refresh')
      ).length

      // Le nombre d'appels de refresh ne doit pas avoir augmenté pour l'ancien token
      expect(refreshCallsAfter).toBe(refreshCallsBefore)
    })

    it('annule le rafraîchissement planifié lors du logout', async () => {
      const fetchMock = makeFetchMock({
        ok: true, status: 200,
        text: () => Promise.resolve(JSON.stringify({
          data: { access_token: 'new-token', refresh_token: 'new-refresh', expires_in: 900 }
        })),
      })
      global.fetch = fetchMock

      // Token qui expire dans 300s — rafraîchissement planifié dans 180s
      const tokenData = {
        access_token: 'old-token',
        refresh_token: 'old-refresh',
        establishment_id: 1,
        expires_at: Date.now() + 300_000,
      }
      localStorage.setItem('tipsmana_token', JSON.stringify(tokenData))

      api.scheduleProactiveRefresh()

      // Simuler le logout — annuler le scheduler et supprimer le token
      api._cancelScheduledRefresh()
      localStorage.removeItem('tipsmana_token')

      // Avancer le temps au-delà du rafraîchissement planifié
      vi.advanceTimersByTime(200_000)

      // Aucun appel de refresh ne devrait avoir été fait (le scheduler a été annulé)
      const refreshCalls = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/auth/refresh')
      ).length

      expect(refreshCalls).toBe(0)
    })
  })
})