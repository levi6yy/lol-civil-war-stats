import { onMounted, onUnmounted, ref } from 'vue'

// 统一断点：和 styles.css 里的 900px 保持一致，避免 JS 和 CSS 判断不一致。
export function useIsMobile(query = '(max-width: 900px)') {
  const isMobile = ref(typeof window !== 'undefined' ? window.matchMedia(query).matches : false)
  let mq = null
  const update = (e) => {
    isMobile.value = e.matches
  }
  onMounted(() => {
    mq = window.matchMedia(query)
    isMobile.value = mq.matches
    if (mq.addEventListener) mq.addEventListener('change', update)
    else mq.addListener(update)
  })
  onUnmounted(() => {
    if (!mq) return
    if (mq.removeEventListener) mq.removeEventListener('change', update)
    else mq.removeListener(update)
  })
  return isMobile
}
