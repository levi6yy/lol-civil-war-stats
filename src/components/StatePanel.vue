<template>
  <div class="state-panel" :class="[`is-${type}`, { compact }]" :role="type === 'error' ? 'alert' : 'status'">
    <div class="state-mark" aria-hidden="true">
      <span v-if="type === 'loading'" class="state-spinner"></span>
      <el-icon v-else-if="type === 'error'"><WarningFilled /></el-icon>
      <el-icon v-else><InfoFilled /></el-icon>
    </div>
    <div class="state-copy">
      <div class="state-title">{{ title }}</div>
      <div v-if="description" class="state-desc">{{ description }}</div>
      <slot />
    </div>
    <el-button
      v-if="actionText"
      class="state-action"
      size="small"
      :type="type === 'error' ? 'primary' : 'default'"
      :plain="type !== 'error'"
      :loading="loading"
      @click="$emit('action')"
    >
      {{ actionText }}
    </el-button>
  </div>
</template>

<script setup>
import { InfoFilled, WarningFilled } from '@element-plus/icons-vue'

defineProps({
  type: { type: String, default: 'empty' },
  title: { type: String, default: '' },
  description: { type: String, default: '' },
  actionText: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  compact: { type: Boolean, default: false }
})
defineEmits(['action'])
</script>

<style scoped>
.state-panel {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 28px 18px;
  border: 1px dashed rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.014);
  color: var(--text-3);
  text-align: left;
}
.state-panel.is-error {
  border-color: rgba(255, 107, 107, 0.3);
  background: rgba(255, 107, 107, 0.035);
}
.state-panel.compact {
  padding: 14px 12px;
  gap: 10px;
}
.state-mark {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: rgba(212, 175, 55, 0.08);
  color: var(--gold);
  font-size: 17px;
}
.state-panel.is-error .state-mark {
  background: rgba(255, 107, 107, 0.1);
  color: #ff8585;
}
.state-copy {
  min-width: 0;
  flex: 1 1 220px;
}
.state-title {
  color: var(--text-1);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.45;
}
.state-desc {
  margin-top: 3px;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.6;
}
.state-action {
  flex: 0 0 auto;
}
.state-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid rgba(212, 175, 55, 0.25);
  border-top-color: var(--gold);
  border-radius: 50%;
  animation: state-spin 0.8s linear infinite;
}
@keyframes state-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 640px) {
  .state-panel {
    padding: 18px 12px;
  }
  .state-action {
    width: 100%;
  }
}
</style>
