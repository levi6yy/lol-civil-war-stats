import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

export default defineConfig({
  base: './',
  plugins: [
    vue(),
    // Element Plus 组件按需注册：模板里用到哪个才打进包，样式仍用整包 CSS 保证稳定
    Components({
      resolvers: [ElementPlusResolver({ importStyle: false })],
      directives: true
    })
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      // 网页版开发：把 /api 转给本地 Node 服务（node web/server.js）
      '/api': { target: 'http://127.0.0.1:8080', changeOrigin: true }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000
  }
})
