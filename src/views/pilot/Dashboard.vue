<template>
  <div class="pilot-dashboard">
    <header class="page-header">
      <h2>{{ t('pilot.dashboard.greeting', { name: user?.first_name || t('common.roles.OWNER') }) }}</h2>
      <p class="date">{{ today }}</p>
    </header>

    <!-- Skeleton de chargement : visible uniquement au 1er chargement sans cache -->
    <div v-if="loading && !cacheAvailable" class="skeleton-grid" aria-busy="true" :aria-label="t('pilot.dashboard.loadingKpis')">
      <div v-for="n in 3" :key="n" class="skeleton-card">
        <div class="skeleton-bar w-40"></div>
        <div class="skeleton-bar w-70 tall"></div>
        <div class="skeleton-bar w-50"></div>
      </div>
    </div>

    <!-- État d'erreur : échec API ET aucun cache disponible -->
    <div v-else-if="error && !cacheAvailable" class="error-state" role="alert">
      <span class="error-icon">⚠️</span>
      <p class="error-title">{{ t('pilot.dashboard.connectionFailed') }}</p>
      <p class="error-detail">{{ error }}</p>
      <button class="retry-btn" @click="loadDashboard">{{ t('common.retry') }}</button>
    </div>

    <!-- Données : fraîches OU issues du cache localStorage -->
    <template v-else>
      <div v-if="usingCache" class="offline-banner" role="status">
        {{ t('pilot.dashboard.offlineData', { time: lastSyncLabel }) }}
      </div>

      <!-- ═══ Widget récapitulatif : commandes en cours + CA du jour ═══ -->
      <div class="summary-widget">
        <div class="summary-card">
          <span class="summary-label">{{ t('pilot.dashboard.pendingOrders') }}</span>
          <span class="summary-value">{{ pendingOrdersCount }}</span>
          <span class="summary-delta">{{ pendingOrdersLabel }}</span>
        </div>
        <div class="summary-card">
          <span class="summary-label">{{ t('pilot.dashboard.dayRevenue') }}</span>
          <span class="summary-value">{{ formatEur(dayRevenue) }}</span>
          <span class="summary-delta">{{ t('pilot.dashboard.transactions', { count: dayTransactions }) }}</span>
        </div>
      </div>

      <!-- ═══ Commandes récentes ═══ -->
      <div v-if="recentOrders.length" class="recent-orders">
        <h3>{{ t('pilot.dashboard.recentOrders') }}</h3>
        <router-link v-for="o in recentOrders" :key="o.id" to="/orders" class="recent-order-card">
          <div class="ro-header">
            <span class="ro-ticket">{{ o.ticket_ref || '#' + o.id }}</span>
            <span class="ro-status" :class="'status-' + o.status">{{ statusLabel(o.status) }}</span>
          </div>
          <div class="ro-meta">
            <span>{{ o.items?.length || 0 }} {{ t('orders.itemsShort', { count: o.items?.length || 0 }) }}</span>
            <span class="ro-age">{{ timeAgo(o.created_at) }}</span>
          </div>
        </router-link>
      </div>

      <!-- ═══ Plan de salle : occupation en direct ═══ -->
      <div class="floorplan-widget" v-if="floorplanSpaces.length">
        <h3>{{ t('pilot.dashboard.floorplan') }}
          <span class="floorplan-legend">
            <span class="fp-legend-dot libre"></span> {{ t('pilot.dashboard.legend.libre') }}
            <span class="fp-legend-dot occupee"></span> {{ t('pilot.dashboard.legend.occupee') }}
            <span class="fp-legend-dot addition"></span> {{ t('pilot.dashboard.legend.addition') }}
          </span>
        </h3>
        <div class="fp-spaces">
          <div v-for="sp in floorplanSpaces" :key="sp.id" class="fp-space">
            <div class="fp-space-header">
              <span class="fp-space-name">{{ sp.icon }} {{ sp.name }}</span>
              <span class="fp-space-counts">
                <span class="fp-count libre">{{ sp.tables.filter(tb => tb.state === 'libre').length }}</span>
                <span class="fp-count occupee">{{ sp.tables.filter(tb => tb.state === 'occupée').length }}</span>
                <span class="fp-count addition">{{ sp.tables.filter(tb => tb.state === 'addition').length }}</span>
              </span>
            </div>
            <div class="fp-mini-grid">
              <div
                v-for="tb in sp.tables"
                :key="tb.number"
                class="fp-mini-dot"
                :class="tb.state"
                :title="tableTitle(tb)"
              >{{ tb.number }}</div>
            </div>
          </div>
        </div>
      </div>

      <!-- ═══ Graphique : CA horaire et commandes/h ═══ -->
      <div class="chart-section">
        <h3>{{ t('pilot.dashboard.hourlyActivity') }}</h3>
        <div v-if="chartLoading" class="chart-loading">{{ t('common.loading') }}</div>
        <div v-else-if="chartError" class="chart-error">{{ t(chartError) }}</div>
        <svg v-else class="hourly-chart" :viewBox="'0 0 ' + chartWidth + ' ' + chartHeight" preserveAspectRatio="xMidYMid meet">
          <!-- Axe Y : lignes horizontales + labels -->
          <line v-for="(y, yi) in yGridLines" :key="'g'+yi"
            :x1="marginLeft" :y1="y" :x2="chartWidth - marginRight" :y2="y"
            stroke="#2a2a40" stroke-width="1" />
          <text v-for="(y, yi) in yGridLines" :key="'yl'+yi"
            :x="marginLeft - 6" :y="y + 4" text-anchor="end" fill="#666" font-size="9">
            {{ yLabel(yi) }}
          </text>
          <!-- Barres CA (bleues) -->
          <rect v-for="(h, i) in hourlyStats" :key="'ca'+i"
            :x="barX(i)" :y="barCAY(h.ca)" :width="barWidth" :height="barCAH(h.ca)"
            fill="#6366f1" rx="3" opacity="0.85">
            <title>{{ t('pilot.dashboard.chartRevenueTitle', { label: h.label, amount: formatEur(h.ca) }) }}</title>
          </rect>
          <!-- Barres commandes (vertes) -->
          <rect v-for="(h, i) in hourlyStats" :key="'co'+i"
            :x="barX(i) + barWidth + 2" :y="barOrdersY(h.orders)" :width="barWidth"
            :height="barOrdersH(h.orders)" fill="#10b981" rx="3" opacity="0.85">
            <title>{{ t('pilot.dashboard.chartOrdersTitle', { label: h.label, count: h.orders }) }}</title>
          </rect>
          <!-- Axe X : heures -->
          <text v-for="(h, i) in hourlyStats" :key="'xl'+i"
            :x="barX(i) + barWidth" :y="chartHeight - marginBottom + 14"
            text-anchor="middle" fill="#666" font-size="8">
            {{ h.shortLabel }}
          </text>
        </svg>
        <div class="chart-legend">
          <span class="legend-item"><span class="legend-dot ca"></span> {{ t('pilot.dashboard.legendRevenue') }}</span>
          <span class="legend-item"><span class="legend-dot orders"></span> {{ t('pilot.dashboard.legendOrders') }}</span>
        </div>
      </div>
      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">{{ t('pilot.dashboard.kpi.todayRevenue') }}</span>
          <span class="kpi-value">{{ formatEur(dashboard.today_revenue) }}</span>
          <span class="kpi-delta">{{ t('pilot.dashboard.transactions', { count: dashboard.today_transactions }) }}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">{{ t('pilot.dashboard.kpi.avgTicket') }}</span>
          <span class="kpi-value">{{ formatEur(dashboard.avg_ticket) }}</span>
          <span class="kpi-delta">{{ t('pilot.dashboard.kpi.perTicket') }}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">{{ t('pilot.dashboard.kpi.grossMargin') }}</span>
          <span class="kpi-value">{{ formatEur(dashboard.margin) }}</span>
          <span class="kpi-delta" :class="dashboard.margin_pct >= 60 ? 'up' : 'down'">
            {{ dashboard.margin_pct }}%
          </span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">{{ t('pilot.dashboard.kpi.activeProducts') }}</span>
          <span class="kpi-value">{{ dashboard.active_products }}</span>
          <span class="kpi-delta">{{ t('pilot.dashboard.kpi.lowStock', { count: dashboard.low_stock_items }) }}</span>
        </div>
      </div>

      <div v-if="alerts.length" class="alerts-section">
        <h3>{{ t('pilot.dashboard.alerts') }}</h3>
        <div v-for="alert in alerts.slice(0,3)" :key="alert.id" class="alert-item" :class="alert.severity">
          <span class="alert-icon">{{ alert.severity === 'high' ? '🔴' : '🟡' }}</span>
          <span class="alert-text">{{ alert.message }}</span>
        </div>
      </div>

      <div v-if="activities.length" class="activities-section">
        <h3>{{ t('pilot.dashboard.recentActivity') }}</h3>
        <div v-for="a in activities.slice(0,4)" :key="a.id" class="activity-item">
          <span class="activity-dot"></span>
          <span class="activity-text">{{ a.description }} — {{ a.user_name }}</span>
          <span class="activity-time">{{ timeAgo(a.created_at) }}</span>
        </div>
      </div>
    </template>

    <div class="quick-actions">
      <h3>{{ t('pilot.dashboard.quickActions') }}</h3>
      <div class="action-grid">
        <router-link to="/validations" class="action-btn">{{ t('pilot.dashboard.actionValidations') }}</router-link>
        <router-link to="/scan" class="action-btn">{{ t('pilot.dashboard.actionScan') }}</router-link>
        <router-link to="/stock" class="action-btn">{{ t('pilot.dashboard.actionStock') }}</router-link>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { auth } from '../../shared/auth'
import api from '../../shared/api'
import { useI18n } from '../../i18n'

const { t, intlLocale } = useI18n()

const user = computed(() => auth.user)
const today = computed(() => new Date().toLocaleDateString(intlLocale(), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }))

const dashboard = ref({
  today_revenue: 0, today_transactions: 0,
  avg_ticket: 0, margin: 0, margin_pct: 0,
  active_products: 0, low_stock_items: 0
})
const pendingOrdersCount = ref(0)
const dayRevenue = ref(0)
const dayTransactions = ref(0)
const pendingOrdersLabel = computed(() => {
  const n = pendingOrdersCount.value
  if (n === 0) return t('pilot.dashboard.pendingNone')
  return t('pilot.dashboard.pendingCount', { count: n })
})
const alerts = ref([])
const activities = ref([])
const loading = ref(true)
const error = ref(null)
const usingCache = ref(false)
const cacheAvailable = ref(false)
const lastSync = ref(null)
const floorplanSpaces = ref([])
const floorplanLoading = ref(false)
const recentOrders = ref([])

async function loadFloorplan() {
  floorplanLoading.value = true
  try {
    const res = await api.get('/floorplan/spaces')
    const body = res?.data || res || {}
    floorplanSpaces.value = body?.data || (Array.isArray(body) ? body : [])
  } catch {
    floorplanSpaces.value = []
  } finally {
    floorplanLoading.value = false
  }
}

// ── Graphique horaire ────────────────────────────────────
const hourlyStats = ref([])
const chartLoading = ref(false)
const chartError = ref(null)
const marginLeft = 36
const marginRight = 8
const marginTop = 8
const marginBottom = 24
const chartWidth = 320
const chartHeight = 160

const yGridLines = computed(() => {
  const lines = []
  const steps = 4
  for (let i = 0; i <= steps; i++) {
    const y = marginTop + (chartHeight - marginTop - marginBottom) * (1 - i / steps)
    lines.push(y)
  }
  return lines
})

function yLabel(index) {
  const maxCA = Math.max(...hourlyStats.value.map(h => h.ca || 0), 1)
  const steps = 4
  return formatEur((maxCA / steps) * index)
}

const barWidth = computed(() => {
  const n = hourlyStats.value.length || 1
  const avail = chartWidth - marginLeft - marginRight
  return Math.max(6, Math.floor(avail / n / 2.5))
})

function barX(i) { return marginLeft + i * (barWidth.value * 2.5 + 3) }

function barCAY(val) {
  const maxCA = Math.max(...hourlyStats.value.map(h => h.ca || 0), 1)
  const h = chartHeight - marginTop - marginBottom
  return marginTop + h - (val / maxCA) * h
}
function barCAH(val) {
  const maxCA = Math.max(...hourlyStats.value.map(h => h.ca || 0), 1)
  return (val / maxCA) * (chartHeight - marginTop - marginBottom)
}
function barOrdersY(val) {
  const maxOrders = Math.max(...hourlyStats.value.map(h => h.orders || 0), 1)
  const h = chartHeight - marginTop - marginBottom
  return marginTop + h - (val / maxOrders) * h
}
function barOrdersH(val) {
  const maxOrders = Math.max(...hourlyStats.value.map(h => h.orders || 0), 1)
  return (val / maxOrders) * (chartHeight - marginTop - marginBottom)
}

async function loadHourlyStats() {
  chartLoading.value = true
  chartError.value = null
  try {
    const res = await api.get('/dashboard/hourly-stats')
    const data = res?.data || res || {}
    const raw = data.hourly || data.stats || []
    hourlyStats.value = raw.map(h => ({
      label: `${h.hour || '?'}h`,
      shortLabel: `${h.hour || '?'}h`,
      ca: h.revenue || h.ca || 0,
      orders: h.orders || h.count || 0,
    }))
  } catch {
    // Fallback: generate placeholder data from the day's revenue split
    chartError.value = 'pilot.dashboard.hourlyUnavailable'
    // Keep empty — user sees the error message
  } finally {
    chartLoading.value = false
  }
}

// Cache localStorage des derniers KPI, isolé par établissement
function cacheKey() {
  const est = api.getEstablishmentId && api.getEstablishmentId()
  return `tipsmana_dashboard_cache_${est || 'default'}`
}

function saveCache(data) {
  try {
    const payload = { savedAt: Date.now(), data }
    localStorage.setItem(cacheKey(), JSON.stringify(payload))
  } catch {
    // localStorage indisponible (mode privé) → cache ignoré, pas bloquant
  }
}

function loadCache() {
  try {
    const raw = localStorage.getItem(cacheKey())
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !parsed.data) return null
    return parsed
  } catch {
    return null
  }
}

function applyData(data, fromCache) {
  const qs = data.quick_stats || {}
  const m = data.metrics || {}
  dashboard.value = {
    today_revenue: qs.today_revenue || 0,
    today_transactions: qs.today_transactions || 0,
    avg_ticket: m.average_ticket || 0,
    margin: (m.gross_profit || {}).current_value || 0,
    margin_pct: (m.profit_margin || {}).current_value || 0,
    active_products: qs.active_products || 0,
    low_stock_items: qs.low_stock_items || 0
  }
  // Also populate the summary widget from the same data
  dayRevenue.value = qs.today_revenue || 0
  dayTransactions.value = qs.today_transactions || 0
  if (qs.pending_orders !== undefined) {
    pendingOrdersCount.value = qs.pending_orders
  }
  alerts.value = (data.active_alerts || []).map(a => ({
    id: a.id || Math.random(),
    severity: (a.severity || 'medium').toLowerCase(),
    message: a.title || a.message || a.description || t('pilot.dashboard.alertFallback')
  }))
  activities.value = data.recent_activities || []
  usingCache.value = fromCache
}

// Les états viennent de l'API (libre / occupée / addition) : libellé traduit, sinon brut
const TABLE_STATE_KEYS = { libre: 'libre', 'occupée': 'occupee', occupee: 'occupee', addition: 'addition' }
function tableTitle(table) {
  const key = TABLE_STATE_KEYS[table.state]
  const state = key ? t(`pilot.dashboard.tableState.${key}`) : table.state
  return table.serveur !== '—'
    ? t('pilot.dashboard.tableTitleServer', { number: table.number, state, server: table.serveur })
    : t('pilot.dashboard.tableTitle', { number: table.number, state })
}

function formatEur(amount) {
  return new Intl.NumberFormat(intlLocale(), { style: 'currency', currency: 'EUR' }).format(amount || 0)
}

const lastSyncLabel = computed(() => {
  if (!lastSync.value) return ''
  return new Date(lastSync.value).toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' })
})

function timeAgo(iso) {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso).getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return t('pilot.dashboard.timeAgo.justNow')
  if (min < 60) return t('pilot.dashboard.timeAgo.minutes', { n: min })
  const h = Math.floor(min / 60)
  if (h < 24) return t('pilot.dashboard.timeAgo.hours', { n: h })
  return new Date(iso).toLocaleDateString(intlLocale())
}

function statusLabel(s) {
  const known = ['pending', 'printing', 'printed', 'preparing', 'ready', 'served']
  return known.includes(s) ? t(`orders.status.${s}`) : (s || '—')
}

// api.js avale l'offline (retour { success, offline, queued }) sans lever d'erreur :
// on détecte ce cas via l'absence de données exploitables dans la réponse.
function hasUsableData(data) {
  return !!data && typeof data === 'object' &&
    (data.quick_stats || data.metrics || data.active_alerts || data.recent_activities)
}

async function loadDashboard() {
  loading.value = true
  error.value = null
  try {
    const res = await api.get('/dashboard/bundle')
    const data = res && res.data && hasUsableData(res.data) ? res.data : res
    if (!hasUsableData(data)) throw new Error('offline')
    applyData(data, false)
    lastSync.value = Date.now()
    cacheAvailable.value = true
    saveCache(data)
  } catch (e) {
    // Réseau KO ou réponse vide → repli sur le dernier cache localStorage
    const cached = loadCache()
    if (cached && cached.data) {
      applyData(cached.data, true)
      lastSync.value = cached.savedAt
      cacheAvailable.value = true
    } else {
      cacheAvailable.value = false
      const msg = (e && e.message && e.message !== 'offline') ? e.message : ''
      error.value = msg || t('pilot.dashboard.serverUnreachable')
    }
  } finally {
    loading.value = false
  }
}

// Fetch orders independently: recent orders widget + pending count fallback
async function loadRecentOrders() {
  try {
    const res = await api.get('/cash/kds/cuisine')
    const data = res?.data?.data || res?.data || res || {}
    const orders = Array.isArray(data) ? data : (Array.isArray(data.items) ? data.items : [])
    const sorted = [...orders].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    recentOrders.value = sorted.slice(0, 3)
    // Fallback for pending orders count if dashboard didn't provide it
    const pending = orders.filter(o => o.status !== 'served').length
    if (pendingOrdersCount.value === 0 && pending > 0) {
      pendingOrdersCount.value = pending
    }
  } catch { /* silencieux — widget reste vide */ }
}

let refreshTimer
onMounted(() => {
  // Affiche immédiatement le cache s'il existe (stale-while-revalidate)
  const cached = loadCache()
  if (cached && cached.data) {
    applyData(cached.data, true)
    lastSync.value = cached.savedAt
    cacheAvailable.value = true
  }
  loadDashboard()
  loadRecentOrders()
  loadFloorplan()
  loadHourlyStats()
  refreshTimer = setInterval(() => {
    loadDashboard()
    loadFloorplan()
    loadHourlyStats()
  }, 30000)
})
onUnmounted(() => {
  clearInterval(refreshTimer)
})
</script>

<style scoped>
.pilot-dashboard { padding: 16px; padding-bottom: 80px; }
.page-header { margin-bottom: 20px; }
.page-header h2 { font-size: 22px; color: #fff; margin: 0; }
.date { font-size: 13px; color: #888; margin: 4px 0 0; }

/* ═══ Widget récapitulatif — Commandes en cours + CA du jour ═══ */
.summary-widget {
  display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px;
}
.summary-card {
  background: linear-gradient(135deg, #1a1a2e, #15152a);
  border: 1px solid #2a2a40; border-radius: 14px; padding: 16px 14px;
  display: flex; flex-direction: column; gap: 4px;
}
.summary-card:first-child {
  border-left: 4px solid #f59e0b;
}
.summary-card:last-child {
  border-left: 4px solid #10b981;
}
.summary-label { font-size: 11px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; }
.summary-value { font-size: 28px; font-weight: 800; color: #fff; letter-spacing: -0.5px; }
.summary-card:last-child .summary-value { color: #10b981; }
.summary-delta { font-size: 11px; font-weight: 600; color: #888; }

.kpi-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; }
.kpi-card {
  background: #1e1e32; border-radius: 12px; padding: 16px;
  display: flex; flex-direction: column;
}
.kpi-label { font-size: 12px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; }
.kpi-value { font-size: 24px; font-weight: 700; color: #fff; margin: 4px 0; }
.kpi-delta { font-size: 12px; font-weight: 600; color: #888; }
.kpi-delta.up { color: #00d2a0; }
.kpi-delta.down { color: #ff6b6b; }

/* ---- Skeleton de chargement (3 blocs gris animés) ---- */
.skeleton-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; }
.skeleton-card {
  background: #1e1e32; border-radius: 12px; padding: 16px;
  display: flex; flex-direction: column; gap: 10px;
}
.skeleton-bar {
  height: 12px; border-radius: 6px;
  background: linear-gradient(90deg, #2a2a40 25%, #3a3a52 50%, #2a2a40 75%);
  background-size: 200% 100%;
  animation: skeleton-shimmer 1.2s ease-in-out infinite;
}
.skeleton-bar.tall { height: 24px; }
.skeleton-bar.w-40 { width: 40%; }
.skeleton-bar.w-50 { width: 50%; }
.skeleton-bar.w-70 { width: 70%; }
@keyframes skeleton-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

/* ---- État d'erreur ---- */
.error-state {
  background: rgba(255,107,107,0.08); border: 1px solid rgba(255,107,107,0.35);
  border-radius: 12px; padding: 32px 20px; margin-bottom: 20px;
  display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px;
}
.error-icon { font-size: 40px; }
.error-title { font-size: 17px; font-weight: 700; color: #fff; margin: 4px 0 0; }
.error-detail { font-size: 13px; color: #999; margin: 0 0 12px; }
.retry-btn {
  background: #059669; color: #fff; border: none; border-radius: 10px;
  padding: 12px 28px; font-size: 15px; font-weight: 600; cursor: pointer;
  transition: background 0.2s;
}
.retry-btn:active { background: #047857; }

/* ---- Bandeau données hors ligne (cache) ---- */
.offline-banner {
  background: rgba(255,193,7,0.12); border: 1px solid rgba(255,193,7,0.35);
  color: #fbbf24; font-size: 13px; font-weight: 500;
  border-radius: 10px; padding: 10px 12px; margin-bottom: 14px; text-align: center;
}

.alerts-section, .activities-section { margin-bottom: 20px; }
.alerts-section h3, .quick-actions h3, .activities-section h3 { font-size: 14px; color: #aaa; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.5px; }
.alert-item {
  display: flex; align-items: center; gap: 10px;
  padding: 12px; border-radius: 10px; margin-bottom: 8px;
}
.alert-item.high { background: rgba(255,107,107,0.15); }
.alert-item.medium { background: rgba(255,193,7,0.15); }
.alert-text { font-size: 13px; color: #ddd; }
.activity-item {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 0; border-bottom: 1px solid #2a2a40;
}
.activity-dot { width: 8px; height: 8px; border-radius: 50%; background: #6c5ce7; flex-shrink: 0; }
.activity-text { font-size: 13px; color: #ddd; flex: 1; }
.activity-time { font-size: 11px; color: #666; white-space: nowrap; }
.action-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.action-btn {
  display: flex; align-items: center; justify-content: center;
  padding: 16px; background: #1e1e32; border-radius: 12px;
  color: #fff; text-decoration: none; font-size: 14px; font-weight: 500;
  transition: background 0.2s;
}
.action-btn:active { background: #2a2a40; }

/* ═══ Graphique horaire ═══ */
.chart-section {
  background: #1a1a2e; border: 1px solid #2a2a40; border-radius: 14px;
  padding: 14px; margin-bottom: 14px;
}
.chart-section h3 { font-size: 13px; color: #aaa; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.5px; }
.hourly-chart { width: 100%; height: auto; max-height: 170px; }
.chart-loading, .chart-error { text-align: center; padding: 24px; color: #888; font-size: 13px; }
.chart-error { color: #ff6b6b; }
.chart-legend { display: flex; gap: 16px; justify-content: center; margin-top: 8px; }
.legend-item { display: flex; align-items: center; gap: 6px; font-size: 11px; color: #888; }
.legend-dot { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
.legend-dot.ca { background: #6366f1; }
.legend-dot.orders { background: #10b981; }

/* ═══ Plan de salle widget ═══ */
.floorplan-widget {
  background: #1a1a2e; border: 1px solid #2a2a40; border-radius: 14px;
  padding: 14px; margin-bottom: 14px;
}
.floorplan-widget h3 {
  font-size: 13px; color: #aaa; margin-bottom: 10px;
  text-transform: uppercase; letter-spacing: 0.5px;
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
}
.floorplan-legend { font-size: 10px; text-transform: none; display: flex; align-items: center; gap: 6px; color: #666; letter-spacing: 0; }
.fp-legend-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.fp-legend-dot.libre { background: #10b981; }
.fp-legend-dot.occupee { background: #f59e0b; }
.fp-legend-dot.addition { background: #ef4444; }
.fp-space {
  background: #15152a; border-radius: 10px; padding: 10px; margin-bottom: 8px;
}
.fp-space-header {
  display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;
}
.fp-space-name { font-size: 13px; font-weight: 600; color: #ddd; }
.fp-space-counts { display: flex; gap: 8px; }
.fp-count { font-size: 12px; font-weight: 700; padding: 1px 6px; border-radius: 6px; }
.fp-count.libre { background: rgba(16,185,129,0.15); color: #10b981; }
.fp-count.occupee { background: rgba(245,158,11,0.15); color: #f59e0b; }
.fp-count.addition { background: rgba(239,68,68,0.15); color: #ef4444; }
.fp-mini-grid {
  display: flex; flex-wrap: wrap; gap: 4px;
}
.fp-mini-dot {
  width: 28px; height: 28px; border-radius: 6px;
  display: flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 700;
  transition: transform 0.15s;
}
.fp-mini-dot.libre { background: rgba(16,185,129,0.15); color: #10b981; }
.fp-mini-dot.occupee { background: rgba(245,158,11,0.2); color: #fbbf24; }
.fp-mini-dot.addition { background: rgba(239,68,68,0.2); color: #fca5a5; }
.fp-mini-dot:active { transform: scale(0.9); }

/* ═══ Commandes récentes ═══ */
.recent-orders { margin-bottom: 20px; }
.recent-orders h3 { font-size: 14px; color: #aaa; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.5px; }
.recent-order-card {
  display: block; text-decoration: none; color: inherit;
  background: #1a1a2e; border: 1px solid #2a2a40; border-radius: 12px;
  padding: 12px 14px; margin-bottom: 8px;
  transition: border-color 0.2s, background 0.2s;
}
.recent-order-card:active { background: #1e1e32; border-color: #3a3a52; }
.ro-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
.ro-ticket { font-size: 14px; font-weight: 700; color: #fff; }
.ro-status { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 6px; }
.ro-status.status-pending { background: rgba(245,158,11,0.15); color: #f59e0b; }
.ro-status.status-printing { background: rgba(245,158,11,0.15); color: #f59e0b; }
.ro-status.status-printed { background: rgba(139,139,139,0.15); color: #9ca3af; }
.ro-status.status-preparing { background: rgba(99,102,241,0.15); color: #818cf8; }
.ro-status.status-ready { background: rgba(16,185,129,0.15); color: #10b981; }
.ro-status.status-served { background: rgba(100,116,139,0.15); color: #94a3b8; }
.ro-meta { display: flex; justify-content: space-between; font-size: 12px; color: #666; }
.ro-age { color: #888; white-space: nowrap; }</style>