<template>
  <div class="not-found">
    <div class="nf-icon">🔍</div>
    <h1 class="nf-code">404</h1>
    <p class="nf-title">{{ t('common.notFound.title') }}</p>
    <p class="nf-detail">{{ t('common.notFound.detail') }}</p>
    <router-link to="/pilot" class="nf-home">{{ t('common.notFound.goHome') }}</router-link>
  </div>
</template>

<script setup>
import { useI18n } from '../i18n'
const { t } = useI18n()
</script>

<style scoped>
.not-found {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
  padding: 32px 16px;
  text-align: center;
}
.nf-icon { font-size: 64px; margin-bottom: 16px; }
.nf-code {
  font-size: 72px;
  font-weight: 800;
  color: var(--nav-active, #059669);
  margin: 0 0 8px;
  line-height: 1;
}
.nf-title {
  font-size: 20px;
  font-weight: 600;
  color: var(--text, #fff);
  margin: 0 0 8px;
}
.nf-detail {
  font-size: 14px;
  color: var(--muted, #888);
  margin: 0 0 24px;
  max-width: 320px;
}
.nf-home {
  padding: 14px 32px;
  border-radius: 12px;
  background: #059669;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  text-decoration: none;
  transition: background 0.15s;
}
.nf-home:active { background: #047857; }
</style>