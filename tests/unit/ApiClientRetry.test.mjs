/**
 * ApiClient retry — tests de résilience réseau.
 * Vérifie que l'API client retente les requêtes échouées avec backoff exponentiel.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../src/shared/offlineStore')
vi.mock('../../src/i18n', () => ({
  t: (key) => key,
}))

import { api } from '../../src/shared/api'

/**
 * Mock fetch qui résout immédiatement (pas de setTimeout, compatible fake timers).
 * Quand response est null, la promesse reste en attente (simule un réseau qui ne répond pas).
 * Pas de listener abort sur les promesses null — mockRejectedValue gère le rejet.
 */
function makeFetchMock(response) {
  return vi.fn((_url, config) => {
    if (response === null) {
      // Promesse qui ne se résout jamais — le timeout AbortController interrompt
      return new Promise(() => {})
    }
    return new Promise((resolve, reject) => {
      if (config?.signal) {
        config.signal.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      }
      resolve(response)
    })
  })
}

describe('ApiClient retry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: true, writable: true })
    vi.useFakeTimers()
    // _forceLogout modifie window.location.href — on empêche la navigation en test
    vi.spyOn(api, '_forceLogout').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('retry on network failure', () => {
    it('retente une requête qui échoue avec TypeError (réseau) et réussit au 3e essai', async () => {
      const fetchMock = makeFetchMock(null)
      fetchMock
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({ ok: true, status: 200, text: () => Promise.resolve('{}') })
      global.fetch = fetchMock

      const promise = api.get('/dashboard/bundle')

      // 1ère tentative échoue immédiatement
      expect(fetchMock).toHaveBeenCalledTimes(1)

      // Advance past the 1st retry delay (1000ms)
      await vi.advanceTimersByTimeAsync(1000)
      // 2ème tentative échoue aussi
      expect(fetchMock).toHaveBeenCalledTimes(2)

      // Advance past the 2nd retry delay (2000ms)
      await vi.advanceTimersByTimeAsync(2000)
      // 3ème tentative réussit
      expect(fetchMock).toHaveBeenCalledTimes(3)

      const result = await promise
      expect(result).toBeDefined()
    })

    it('retente sur 5xx et réussit au 2e essai', async () => {
      const fetchMock = makeFetchMock(null)
      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 503, text: () => Promise.resolve('') })
        .mockResolvedValueOnce({ ok: true, status: 200, text: () => Promise.resolve('{"data":[]}') })
      global.fetch = fetchMock

      const promise = api.get('/dashboard/bundle')

      // 1ère tentative : 503 → retryable
      expect(fetchMock).toHaveBeenCalledTimes(1)

      // Advance past the 1st retry delay
      await vi.advanceTimersByTimeAsync(1000)

      const result = await promise
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(result.data).toEqual([])
    })

    it('retente sur 429 (rate limit) et réussit au 2e essai', async () => {
      const fetchMock = makeFetchMock(null)
      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 429, text: () => Promise.resolve('') })
        .mockResolvedValueOnce({ ok: true, status: 200, text: () => Promise.resolve('{"data":[]}') })
      global.fetch = fetchMock

      const promise = api.get('/dashboard/bundle')

      // 1ère tentative : 429 → retryable
      expect(fetchMock).toHaveBeenCalledTimes(1)

      // Advance past the 1st retry delay
      await vi.advanceTimersByTimeAsync(1000)

      const result = await promise
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(result.data).toEqual([])
    })

    it('abandonne après maxRetries sur 429 et lance la dernière erreur', async () => {
      const fetchMock = makeFetchMock(null)
      fetchMock.mockResolvedValue({ ok: false, status: 429, text: () => Promise.resolve('') })
      global.fetch = fetchMock

      const promise = api.get('/dashboard/bundle')

      expect(fetchMock).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1000)
      expect(fetchMock).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(2000)
      expect(fetchMock).toHaveBeenCalledTimes(3)

      await vi.advanceTimersByTimeAsync(4000)
      expect(fetchMock).toHaveBeenCalledTimes(4)

      await expect(promise).rejects.toThrow()
    })

    it('ne retente PAS sur 4xx (erreur client)', async () => {
      const fetchMock = makeFetchMock(null)
      fetchMock.mockResolvedValueOnce({ ok: false, status: 404, text: () => Promise.resolve('') })
      global.fetch = fetchMock

      await expect(api.get('/dashboard/bundle')).rejects.toThrow()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('ne retente PAS sur 401 (non authentifié)', async () => {
      const fetchMock = makeFetchMock(null)
      fetchMock.mockResolvedValueOnce({ ok: false, status: 401, text: () => Promise.resolve('') })
      global.fetch = fetchMock

      await expect(api.get('/dashboard/bundle')).rejects.toThrow()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('exponential backoff', () => {
    it('abandonne après maxRetries et lance la dernière erreur', async () => {
      const fetchMock = makeFetchMock(null)
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
      global.fetch = fetchMock

      const promise = api.get('/dashboard/bundle')

      // 1ère tentative échoue
      expect(fetchMock).toHaveBeenCalledTimes(1)

      // Advance past each retry delay: 1000ms, 2000ms, 4000ms
      await vi.advanceTimersByTimeAsync(1000)
      expect(fetchMock).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(2000)
      expect(fetchMock).toHaveBeenCalledTimes(3)

      await vi.advanceTimersByTimeAsync(4000)
      expect(fetchMock).toHaveBeenCalledTimes(4)

      await expect(promise).rejects.toThrow('Failed to fetch')
    })
  })

  describe('pas de retry quand succès', () => {
    it('ne retente pas une requête qui réussit du premier coup', async () => {
      const fetchMock = makeFetchMock(null)
      fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: () => Promise.resolve('{}') })
      global.fetch = fetchMock

      await api.get('/dashboard/bundle')

      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })
})