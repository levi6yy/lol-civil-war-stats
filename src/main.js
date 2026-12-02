import { createApp } from 'vue'
import { ElLoading } from 'element-plus'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
// 只注册模板和侧栏实际用到的图标，避免把整套图标打进首屏包
import {
  Avatar,
  DataLine,
  Document,
  DocumentCopy,
  Link,
  MagicStick,
  Menu,
  Picture,
  Plus,
  Refresh,
  Search,
  Select,
  SetUp,
  Tickets,
  Trophy,
  UploadFilled,
  User
} from '@element-plus/icons-vue'
import App from './App.vue'
import './styles.css'

const app = createApp(App)
const icons = {
  Avatar,
  DataLine,
  Document,
  DocumentCopy,
  Link,
  MagicStick,
  Menu,
  Picture,
  Plus,
  Refresh,
  Search,
  Select,
  SetUp,
  Tickets,
  Trophy,
  UploadFilled,
  User
}
for (const [key, component] of Object.entries(icons)) {
  app.component(key, component)
}
app.use(ElLoading)
app.mount('#app')
