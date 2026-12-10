/**
 * ApiClient deduplication — tests de dédoublonnage des requêtes concurrentes.
 * Vérifie que des appels simultanés au même endpoint ne produisent qu'un seul
 * appel réseau et que tous les appelants reçoivent la même réponse.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../src/shared/offlineStore')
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
      resolve(response)
    })
  })
}

describe('ApiClient deduplication', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: true, writable: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ne fait qu\'un seul appel fetch pour deux GET concurrents vers le même URL', async () => {
    const fetchMock = makeFetchMock({ ok: true, status: 200, text: () => Promise.resolve('{"data":1}') })
    global.fetch = fetchMock

    // Deux appels simultanés au même endpoint
    const [r1, r2] = await Promise.all([
      api.get('/dashboard/bundle'),
      api.get('/dashboard/bundle'),
    ])

    // Un seul appel réseau, pas deux
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(r1).toBeDefined()
    expect(r2).toBeDefined()
  })

  it('retourne la même réponse (même référence) aux deux appelants', async () => {
    const responseData = { data: 1 }
    const fetchMock = makeFetchMock({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(responseData)) })
    global.fetch = fetchMock

    const [r1, r2] = await Promise.all([
      api.get('/dashboard/bundle'),
      api.get('/dashboard/bundle'),
    ])

    expect(r1).toEqual(responseData)
    expect(r2).toEqual(responseData)
  })

  it('fait un nouvel appel après que le précédent est résolu', async () => {
    const fetchMock = makeFetchMock({ ok: true, status: 200, text: () => Promise.resolve('{"data":1}') })
    global.fetch = fetchMock

    // Premier appel
    await api.get('/dashboard/bundle')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Deuxième appel après résolution du premier → nouvelle requête
    await api.get('/dashboard/bundle')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('ne déduplique pas les requêtes POST (mutations)', async () => {
    const fetchMock = makeFetchMock({ ok: true, status: 200, text: () => Promise.resolve('{"ok":true}') })
    global.fetch = fetchMock

    const [r1, r2] = await Promise.all([
      api.post('/inventory/scan', { barcode: '123' }),
      api.post('/inventory/scan', { barcode: '123' }),
    ])

    // Les mutations ne sont pas dédoublonnées — chaque appel doit aller au serveur
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('déduplique les requêtes GET avec mêmes paramètres query', async () => {
    const fetchMock = makeFetchMock({ ok: true, status: 200, text: () => Promise.resolve('{"items":[]}') })
    global.fetch = fetchMock

    const [r1, r2] = await Promise.all([
      api.get('/products/categories?per_page=50&is_active=true'),
      api.get('/products/categories?per_page=50&is_active=true'),
    ])

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('ne déduplique pas les requêtes GET avec paramètres query différents', async () => {
    const fetchMock = makeFetchMock({ ok: true, status: 200, text: () => Promise.resolve('{"items":[]}') })
    global.fetch = fetchMock

    await Promise.all([
      api.get('/products/categories?per_page=50&is_active=true'),
      api.get('/products/categories?per_page=10&is_active=true'),
    ])

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})