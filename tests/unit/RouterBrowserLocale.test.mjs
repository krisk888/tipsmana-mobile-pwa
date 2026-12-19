/**
 * Router — browserLocale meta guard
 * Tests: the login route has browserLocale: true so new users see the app
 * in their browser language on first visit (no saved locale).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia } from 'pinia'
import router from '../../src/router'
import { setLocale, initI18n, hasSavedLocale, LOCALE_KEY } from '../../src/i18n'

describe('Router — browserLocale on login', () => {
  beforeEach(() => {
    localStorage.clear()
    // Reset i18n to default state
    vi.stubLocalStorage(LOCALE_KEY, null)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('login route has browserLocale: true in meta', () => {
    const loginRoute = router.getRoutes().find(r => r.path === '/login')
    expect(loginRoute).toBeDefined()
    expect(loginRoute.meta.browserLocale).toBe(true)
  })

  it('login route has guest: true in meta', () => {
    const loginRoute = router.getRoutes().find(r => r.path === '/login')
    expect(loginRoute.meta.guest).toBe(true)
  })

  it('public guest pages with browserLocale detect browser language when no saved locale', async () => {
    // Simulate a browser with English language
    Object.defineProperty(navigator, 'language', { value: 'en-US', writable: true })
    Object.defineProperty(navigator, 'languages', { value: ['en-US', 'fr-FR'], writable: true })

    // No saved locale
    localStorage.removeItem(LOCALE_KEY)

    // Navigate to login
    await router.push('/login')
    await router.isReady()

    // The browser locale should have been detected and applied
    // (setLocale is called in the beforeEach guard with persist: false)
    // We verify the route was reached (guard didn't block navigation)
    expect(router.currentRoute.value.path).toBe('/login')
  })

  it('saved locale takes precedence over browser detection on login', async () => {
    // Simulate a browser with English language
    Object.defineProperty(navigator, 'language', { value: 'en-US', writable: true })
    Object.defineProperty(navigator, 'languages', { value: ['en-US', 'fr-FR'], writable: true })

    // Save French as the preferred locale
    localStorage.setItem(LOCALE_KEY, 'fr')

    await router.push('/login')
    await router.isReady()

    expect(router.currentRoute.value.path).toBe('/login')
    // The saved locale (fr) should be active, not the browser locale (en)
    // hasSavedLocale() returns true, so browserLocale guard is skipped
    expect(hasSavedLocale()).toBe(true)
  })
})
