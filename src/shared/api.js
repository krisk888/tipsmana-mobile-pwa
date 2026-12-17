/**
 * Tipsmana API Client — HTTP layer with JWT interceptors + offline caching
 *
 * Features:
 *  - Cache les réponses GET dans IndexedDB (via offlineStore)
 *  - En mode hors-ligne : sert le cache + queue les mutations
 *  - En ligne : flush automatique des requêtes en attente
 *  - Auto-refresh du token JWT sur 401
 *  - Rafraîchissement proactif du token 2 min avant l'expiration
 *  - Détection online/offline avec navigator.onLine
 */

import { offlineStore } from './offlineStore'
import { t } from '../i18n'

const API_BASE = import.meta.env.VITE_API_URL || '/api/v1'

// Timeout de requête en ms — les requêtes lentes sur mobile ne bloquent plus l'UI
const REQUEST_TIMEOUT = 10_000

// Retry : nombre maximal de tentatives après l'échec initial
const MAX_RETRIES = 3

// Retry : délai de base pour le backoff exponentiel (ms)
const BASE_RETRY_DELAY = 1_000

// Types de requêtes mutables (POST/PUT/PATCH/DELETE)
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// Marge de rafraîchissement proactif : 2 minutes avant l'expiration
const REFRESH_BUFFER_MS = 2 * 60 * 1000

class ApiClient {
  constructor() {
    this.baseUrl = API_BASE
    this._refreshTimer = null
  }

  getToken() {
    try {
      const stored = localStorage.getItem('tipsmana_token')
      if (!stored) return null
      const parsed = JSON.parse(stored)
      if (parsed.expires_at && Date.now() > parsed.expires_at) return null
      return parsed.access_token
    } catch {
      return null
    }
  }

  getEstablishmentId() {
    try {
      const stored = localStorage.getItem('tipsmana_token')
      return stored ? JSON.parse(stored).establishment_id || null : null
    } catch {
      return null
    }
  }

  getRefreshToken() {
    try {
      const stored = localStorage.getItem('tipsmana_token')
      if (!stored) return null
      return JSON.parse(stored).refresh_token
    } catch {
      return null
    }
  }

  /**
   * Construction de l'URL complète (sans le /api/v1 du path)
   */
  _buildUrl(path) {
    return `${this.baseUrl}${path}`
  }

  /**
   * Cache une réponse GET
   */
  async _cacheResponse(path, data) {
    const cacheKey = this._cacheKey(path)
    await offlineStore.setCached(cacheKey, data)
  }

  /**
   * Récupère le cache d'une route GET
   */
  async _getCachedResponse(path) {
    const cacheKey = this._cacheKey(path)
    return offlineStore.getCached(cacheKey)
  }

  /**
   * Invalide le cache lié à un préfixe de chemin
   */
  async _invalidateRelated(path) {
    // Invalide le cache exact
    await offlineStore.invalidateCached(this._cacheKey(path))
    // Invalide aussi les routes de dashboard qui pourraient être affectées
    // par une mutation stock/inventory (données KPI + horaire + plan de salle)
    if (path.includes('/stock/') || path.includes('/inventory/')) {
      await offlineStore.invalidateCached(this._cacheKey('/dashboard/bundle'))
      await offlineStore.invalidateCached(this._cacheKey('/dashboard/hourly-stats'))
      await offlineStore.invalidateCached(this._cacheKey('/floorplan/spaces'))
    }
  }

  _cacheKey(path) {
    const estId = this.getEstablishmentId()
    return `${estId || 'default'}:${path}`
  }

  /**
   * Pause pour backoff exponentiel.
   */
  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  /**
   * Détermine si une erreur est réessayable (réseau transitoire ou 5xx).
   * Ne retente PAS : erreurs 4xx, timeout (AbortError), erreurs auth.
   */
  _isRetryable(err) {
    // Timeout → pas de retry (l'utilisateur attendait déjà 10s)
    if (err.name === 'AbortError') return false
    // Erreur réseau (TypeError « Failed to fetch ») → retry
    if (err instanceof TypeError) return true
    // 5xx serveur → retry
    if (err.status && err.status >= 500) return true
    // 429 rate limit → retry
    if (err.status === 429) return true
    return false
  }

  /**
   * Delai de retry avec backoff exponentiel : 1s, 2s, 4s…
   */
  _retryDelay(attempt) {
    return BASE_RETRY_DELAY * Math.pow(2, attempt - 1)
  }

  /**
   * Queue une requête pour rejeu quand online
   */
  async _queueRequest(method, path, body) {
    // L'établissement est figé à la mise en file : un rejeu après bascule
    // d'établissement ne doit pas écrire chez le mauvais établissement
    await offlineStore.enqueueRequest(method, path, body, this.getEstablishmentId())
  }

  /**
   * Tente de flush la queue des requêtes en attente
   */
  async flushQueue() {
    if (!navigator.onLine) return { synced: 0, failed: 0 }
    return offlineStore.flushToServer(this)
  }

  async request(method, path, body = null, options = {}) {
    const token = this.getToken()
    const headers = { 'Content-Type': 'application/json' }

    if (token) headers['Authorization'] = `Bearer ${token}`
    const establishmentId = this.getEstablishmentId()
    if (establishmentId) headers['X-Establishment-ID'] = establishmentId
    // Les headers explicites (ex. rejeu de la file) priment
    Object.assign(headers, options.headers)
    // Rejeu de la file : jamais re-queue ni cache, l'échec doit remonter
    const replay = !!options.replay

    const url = this._buildUrl(path)
    const config = { method, headers }
    if (body) config.body = JSON.stringify(body)

    // ── Mode HORS-LIGNE ──
    if (!navigator.onLine) {
      if (replay) throw new Error(t('common.errors.network'))
      if (MUTATION_METHODS.has(method)) {
        // Mutation : on queue et on notifie
        await this._queueRequest(method, path, body)
        return { success: true, offline: true, queued: true, method, path }
      } else {
        // GET : on sert le cache
        const cached = await this._getCachedResponse(path)
        if (cached) {
          return { ...cached, offline: true, fromCache: true }
        }
        throw new Error(t('common.errors.networkNoCache'))
      }
    }

    // ── Mode EN-LIGNE avec timeout + retry ──
    let lastErr = null
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)

      try {
        config.signal = controller.signal
        const res = await fetch(url, config)
        clearTimeout(timeoutId)

        // Auto-refresh on 401
        if (res.status === 401 && this.getRefreshToken()) {
          const refreshed = await this._refreshToken()
          if (refreshed) {
            headers['Authorization'] = `Bearer ${this.getToken()}`
            const retryRes = await fetch(url, { ...config, headers })
            return await this._handleResponse(path, method, retryRes)
          }
        }

        // Token expired & refresh failed → force logout
        if (res.status === 401) {
          this._forceLogout()
          throw new Error(t('common.errors.sessionExpired'))
        }

        return await this._handleResponse(path, method, res)
      } catch (err) {
        clearTimeout(timeoutId)
        lastErr = err

        // Timeout → pas de retry (l'utilisateur attendait déjà 10s)
        if (err.name === 'AbortError') {
          throw new Error(t('common.errors.timeout'))
        }

        // Pas de retry sur les erreurs non réessayables
        if (!this._isRetryable(err)) {
          // Fallback réseau : cache pour les GET, file d'attente pour les mutations
          if (!replay && (err.name === 'TypeError' || err.message?.includes('fetch'))) {
            if (!MUTATION_METHODS.has(method)) {
              const cached = await this._getCachedResponse(path)
              if (cached) {
                return { ...cached, offline: true, fromCache: true }
              }
            }
            if (MUTATION_METHODS.has(method)) {
              await this._queueRequest(method, path, body)
              return { success: true, offline: true, queued: true, method, path }
            }
          }
          throw err
        }

        // Dernière tentative échouée → on lance le fallback avant de jeter
        if (attempt === MAX_RETRIES) break

        // Backoff exponentiel avant la prochaine tentative
        await this._sleep(this._retryDelay(attempt + 1))
      }
    }

    // Toutes les tentatives ont échoué → fallback identique à l'ancien comportement
    if (!replay && (lastErr.name === 'TypeError' || lastErr.message?.includes('fetch'))) {
      if (!MUTATION_METHODS.has(method)) {
        const cached = await this._getCachedResponse(path)
        if (cached) {
          return { ...cached, offline: true, fromCache: true }
        }
      }
      if (MUTATION_METHODS.has(method)) {
        await this._queueRequest(method, path, body)
        return { success: true, offline: true, queued: true, method, path }
      }
    }
    throw lastErr
  }

  async _handleResponse(path, method, res) {
    // Corps vide (204) ou non-JSON (page d'erreur proxy) : ne pas planter sur res.json()
    const text = await res.text()
    let data = {}
    if (text) {
      try { data = JSON.parse(text) } catch { data = { message: text.slice(0, 200) } }
    }
    if (!res.ok) {
      const err = new Error(data.message || data.detail || t('common.errors.generic'))
      err.status = res.status
      err.data = data
      throw err
    }

    // Cache les réponses GET réussies
    if (method === 'GET' || method === 'get') {
      // On évite de cachemiser la pagination longue
      if (!path.includes('?page=')) {
        this._cacheResponse(path, data).catch(() => {})
      }
    } else {
      // Invalide le cache lié aux mutations
      this._invalidateRelated(path).catch(() => {})
    }

    return data
  }

  async _refreshToken() {
    const refreshToken = this.getRefreshToken()
    if (!refreshToken) return false

    try {
      const res = await fetch(`${this.baseUrl}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken })
      })
      if (!res.ok) return false
      const data = await res.json()
      this._saveTokens(data.data || data)
      return true
    } catch {
      return false
    }
  }

  _saveTokens(data) {
    const token = {
      access_token: data.access_token || data.token,
      refresh_token: data.refresh_token,
      // /auth/refresh ne renvoie pas l'établissement : conserver celui du login
      establishment_id: this.getEstablishmentId(),
      expires_at: Date.now() + (data.expires_in || 900) * 1000  // default 15min
    }
    localStorage.setItem('tipsmana_token', JSON.stringify(token))
    // Rafraîchissement proactif : planifier un renouvellement avant l'expiration
    this._scheduleTokenRefresh()
  }

  _forceLogout() {
    this._cancelScheduledRefresh()
    localStorage.removeItem('tipsmana_token')
    offlineStore.clearCache().catch(() => {})
    if (typeof window !== 'undefined' && window.location) {
      window.location.href = '/mobile/login'
    }
  }

  /**
   * Planifie un rafraîchissement du token 2 minutes avant son expiration.
   * Annule tout rafraîchissement déjà planifié avant de programmer le nouveau.
   */
  _scheduleTokenRefresh() {
    this._cancelScheduledRefresh()
    const token = this.getToken()
    if (!token) return
    const stored = localStorage.getItem('tipsmana_token')
    if (!stored) return
    try {
      const parsed = JSON.parse(stored)
      if (!parsed.expires_at) return
      const delay = parsed.expires_at - Date.now() - REFRESH_BUFFER_MS
      if (delay <= 0) return
      this._refreshTimer = setTimeout(() => {
        this._refreshTimer = null
        this._refreshToken()
      }, delay)
    } catch { /* token invalide, pas de rafraîchissement planifié */ }
  }

  /**
   * Annule le rafraîchissement proactif en cours.
   */
  _cancelScheduledRefresh() {
    if (this._refreshTimer) {
      clearTimeout(this._refreshTimer)
      this._refreshTimer = null
    }
  }

  /**
   * Expose pour les appels externes (ex: authStore après login).
   * Lit le token actuellement stocké et planifie un rafraîchissement proactif.
   */
  scheduleProactiveRefresh() {
    this._scheduleTokenRefresh()
  }

  // Convenience methods
  get(path, opts) { return this.request('GET', path, null, opts) }
  post(path, body, opts) { return this.request('POST', path, body, opts) }
  put(path, body, opts) { return this.request('PUT', path, body, opts) }
  patch(path, body, opts) { return this.request('PATCH', path, body, opts) }
  del(path, opts) { return this.request('DELETE', path, null, opts) }

  // Image upload (multipart) — pas de cache pour l'upload
  async upload(path, file, fieldName = 'file') {
    const token = this.getToken()
    const formData = new FormData()
    formData.append(fieldName, file)

    const headers = {}
    if (token) headers['Authorization'] = `Bearer ${token}`
    const establishmentId = this.getEstablishmentId()
    if (establishmentId) headers['X-Establishment-ID'] = establishmentId

    if (!navigator.onLine) {
      throw new Error(t('common.errors.networkDownload'))
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: formData
    })
    return this._handleResponse(path, 'POST', res)
  }
}

export const api = new ApiClient()

// Expose la fonction de flush globale (utilisée par App.vue)
window.__flushOfflineQueue = () => api.flushQueue()

export default api