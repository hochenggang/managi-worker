<template>
  <main class="settings-view">
    <aside class="settings-nav">
      <button
        v-for="section in sections"
        :key="section.key"
        class="nav-item"
        :class="{ active: currentSection === section.key }"
        @click="currentSection = section.key"
      >
        {{ section.label }}
      </button>
    </aside>

    <section class="settings-content">
      <Transition name="settings-section" mode="out-in">
        <div v-if="currentSection === 'appearance'" key="appearance" class="settings-group">
          <h2>{{ t('settings.appearance.title') }}</h2>
          <div class="setting-item">
            <label>{{ t('settings.appearance.theme') }}</label>
            <div class="theme-options">
              <button
                v-for="theme in themes"
                :key="theme.key"
                class="theme-card"
                :class="{ active: settingsStore.settings.theme === theme.key }"
                @click="settingsStore.setTheme(theme.key as ThemeName)"
              >
                <span class="theme-preview" :style="{ background: theme.preview }"></span>
                <span>{{ theme.label }}</span>
              </button>
            </div>
          </div>
          <div class="setting-item">
            <label>{{ t('settings.appearance.language') }}</label>
            <select v-model="settingsStore.settings.language">
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </div>
        </div>

        <div v-else-if="currentSection === 'terminal'" key="terminal" class="settings-group">
          <h2>{{ t('settings.terminal.title') }}</h2>
          <div class="setting-item">
            <label>{{ t('settings.terminal.fontSize') }}</label>
            <input type="number" :value="settingsStore.settings.terminalFontSize"
              min="8" max="32" @change="onFontSizeChange" />
          </div>
          <div class="setting-item">
            <label>{{ t('settings.terminal.fontFamily') }}</label>
            <select :value="settingsStore.settings.terminalFontFamily" @change="onFontFamilyChange">
              <option v-for="font in fontOptions" :key="font.labelKey" :value="font.fontFamily"
                :style="{ fontFamily: font.fontFamily }">
                {{ t(font.labelKey) }}
              </option>
            </select>
          </div>
        </div>

        <div v-else-if="currentSection === 'security'" key="security" class="settings-group">
          <h2>{{ t('settings.security.title') }}</h2>
          <p class="setting-desc">{{ t('settings.security.desc') }}</p>
        </div>

        <div v-else-if="currentSection === 'about'" key="about" class="settings-group">
          <h2>{{ t('settings.about.title') }}</h2>
          <p class="setting-desc">Managi v3</p>
          <p class="setting-desc">{{ t('settings.about.desc') }}</p>
        </div>

        <div v-else-if="currentSection === 'data'" key="data" class="settings-group">
          <h2>{{ t('settings.data.title') }}</h2>
          <p class="setting-desc">{{ t('settings.data.desc') }}</p>
          <div class="setting-actions data-actions">
            <button class="small-button async-button" :disabled="dataBusy" :aria-busy="backupBusy" @click="handleBackupConfig">
              <Spinner v-if="backupBusy" :size="12" :thicknesses="2" inherit-color />
              <span>{{ backupBusy ? t('settings.data.backuping') : t('settings.data.export') }}</span>
            </button>
            <button class="small-button async-button" :disabled="dataBusy" :aria-busy="localImportBusy" @click="startImportConfig">
              <Spinner v-if="localImportBusy" :size="12" :thicknesses="2" inherit-color />
              <span>{{ localImportBusy ? t('settings.data.importing') : t('settings.data.import') }}</span>
            </button>
            <button class="small-button async-button" :disabled="dataBusy" :aria-busy="webdavRunning === 'export'" @click="startWebdav('export')">
              <Spinner v-if="webdavRunning === 'export'" :size="12" :thicknesses="2" inherit-color />
              <span>{{ webdavRunning === 'export' ? t('settings.data.webdavExporting') : t('settings.data.webdavExport') }}</span>
            </button>
            <button class="small-button async-button" :disabled="dataBusy" :aria-busy="webdavRunning === 'import'" @click="startWebdav('import')">
              <Spinner v-if="webdavRunning === 'import'" :size="12" :thicknesses="2" inherit-color />
              <span>{{ webdavRunning === 'import' ? t('settings.data.webdavImporting') : t('settings.data.webdavImport') }}</span>
            </button>
            <button v-if="webdavConfigured" class="small-button danger-button"
              :disabled="dataBusy" @click="logoutWebdav">
              {{ t('settings.data.webdavLogout') }}
            </button>
          </div>
          <p v-if="webdavConfigured && webdavAccount" class="setting-desc webdav-account">
            {{ t('settings.data.webdavAccount', { server: webdavAccount.server, username: webdavAccount.username }) }}
          </p>
        </div>
      </Transition>
    </section>

    <Modal v-if="webdavDialogVisible" @close="closeWebdavDialog">
      <div class="webdav-dialog">
        <h3>{{ t('settings.data.webdavConfigTitle') }}</h3>
        <p class="setting-desc">{{ t('settings.data.webdavConfigDesc') }}</p>
        <label class="webdav-field">
          <span>{{ t('settings.data.webdavServer') }}</span>
          <input v-model="webdavForm.server" type="url" maxlength="2048"
            :placeholder="t('settings.data.webdavServerPlaceholder')"
            autocomplete="url" @keyup.enter="confirmWebdavAccount" />
        </label>
        <label class="webdav-field">
          <span>{{ t('settings.data.webdavUsername') }}</span>
          <input v-model="webdavForm.username" type="text" maxlength="256" autocomplete="username"
            @keyup.enter="confirmWebdavAccount" />
        </label>
        <label class="webdav-field">
          <span>{{ t('settings.data.webdavPassword') }}</span>
          <input v-model="webdavForm.password" type="password" maxlength="1024" autocomplete="current-password"
            @keyup.enter="confirmWebdavAccount" />
        </label>
        <p v-if="webdavDialogError" class="webdav-error">{{ webdavDialogError }}</p>
        <div class="webdav-dialog-actions">
          <button class="small-button" :disabled="webdavTesting" @click="closeWebdavDialog">
            {{ t('settings.data.webdavCancel') }}
          </button>
          <button class="small-button webdav-primary async-button" :disabled="webdavTesting" :aria-busy="webdavTesting" @click="confirmWebdavAccount">
            <Spinner v-if="webdavTesting" :size="12" :thicknesses="2" inherit-color />
            <span>{{ webdavTesting ? t('settings.data.webdavTesting') : t('settings.data.webdavTestAndSave') }}</span>
          </button>
        </div>
      </div>
    </Modal>

    <Modal v-if="importGuardVisible" @close="cancelImportGuard">
      <div class="config-import-dialog">
        <h3>{{ t('settings.data.importGuardTitle') }}</h3>
        <p class="config-import-message">
          {{ pendingImportSource === 'webdav'
            ? t('settings.data.importGuardWebdav')
            : t('settings.data.importGuardFile') }}
        </p>
        <p class="config-import-hint">{{ t('settings.data.importBackupHint') }}</p>
        <div class="config-import-actions">
          <button class="small-button" :disabled="importGuardBusy" @click="cancelImportGuard">
            {{ t('common.cancel') }}
          </button>
          <button class="small-button danger-button import-direct-button" :disabled="importGuardBusy" @click="proceedImport(false)">
            {{ t('settings.data.importWithoutBackup') }}
          </button>
          <button class="small-button webdav-primary async-button import-backup-button" :disabled="importGuardBusy" :aria-busy="importGuardBusy" @click="proceedImport(true)">
            <Spinner v-if="importGuardBusy" :size="12" :thicknesses="2" inherit-color />
            <span>{{ importGuardBusy ? t('settings.data.importBackingUp') : t('settings.data.importWithBackup') }}</span>
          </button>
        </div>
      </div>
    </Modal>
  </main>
</template>

<script setup lang="ts">
import { ref, computed, reactive, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import Modal from '@/components/Modal.vue'
import Spinner from '@/components/Spinner.vue'
import { useSettingsStore, TERMINAL_FONT_OPTIONS, type ThemeName, type Settings } from '@/stores/settingsStore'
import { useNodesStore } from '@/stores/nodesStore'
import { useShortcutsStore } from '@/stores/shortcutsStore'
import { useConfirm } from '@/composables/useConfirm'
import { handleError, handleMsg, toErrorMessage } from '@/helper'
import {
  clearWebdavAccount, exportToWebdav, importFromWebdav, loadWebdavAccount,
  normalizeWebdavServer, saveWebdavAccount, testWebdav, WEBDAV_ACCOUNT_STORAGE_KEY,
  type WebdavAccount,
} from '@/webdav'
import type { ApiNode, AppConfig, OldApiNode, ShortcutItem } from '@/protocol/types'
import { oldApiNodeConvert } from '@/api'

const { t } = useI18n()
const settingsStore = useSettingsStore()
const nodesStore = useNodesStore()
const shortcutsStore = useShortcutsStore()
const { confirm } = useConfirm()

const currentSection = ref('appearance')
const MAX_CONFIG_BYTES = 5 * 1024 * 1024

const webdavAccount = ref<WebdavAccount | null>(loadWebdavAccount())
const webdavDialogVisible = ref(false)
const webdavTesting = ref(false)
const webdavRunning = ref<'export' | 'import' | null>(null)
const localImportBusy = ref(false)
const backupBusy = ref(false)
const importGuardVisible = ref(false)
const importGuardBusy = ref(false)
const pendingImportSource = ref<'file' | 'webdav' | null>(null)
const pendingImportAccount = ref<WebdavAccount | null>(null)
const webdavDialogError = ref('')
const pendingWebdavAction = ref<'export' | 'import' | null>(null)
const webdavForm = reactive({ server: '', username: '', password: '' })
const webdavConfigured = computed(() => webdavAccount.value !== null)
const webdavBusy = computed(() => webdavRunning.value !== null)
const dataBusy = computed(() =>
  backupBusy.value || localImportBusy.value || webdavBusy.value || webdavTesting.value)

const sections = computed(() => {
  // t() 本身依赖 locale，locale 变化时 computed 自动重新求值
  return [
    { key: 'appearance', label: t('settings.appearance.title') },
    { key: 'terminal', label: t('settings.terminal.title') },
    // { key: 'security', label: t('settings.security.title') },
    { key: 'data', label: t('settings.data.title') },
    { key: 'about', label: t('settings.about.title') },
  ]
})

const themes = [
  { key: 'nord', label: 'Nord Dark', preview: '#2E3440' },
  { key: 'nord-light', label: 'Nord Light', preview: '#ECEFF4' },
  { key: 'github-dark', label: 'GitHub Dark', preview: '#0D1117' },
  { key: 'github-light', label: 'GitHub Light', preview: '#FFFFFF' },
]

const fontOptions = TERMINAL_FONT_OPTIONS

function buildConfigJson(): string {
  shortcutsStore.ensureLoaded()
  const config: AppConfig = {
    version: 3,
    nodes: nodesStore.nodes,
    groups: nodesStore.groups,
    shortcuts: shortcutsStore.shortcuts,
    settings: { ...settingsStore.settings },
  }
  return JSON.stringify(config, null, 2)
}

/** downloadConfig 只负责生成本地 JSON 并触发下载；确认与提示由调用方决定。 */
function downloadConfig(): void {
  const blob = new Blob([buildConfigJson()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `managi-config-${new Date().getTime()}.json`
  a.click()
  // 立刻 revoke 在部分浏览器上会在下载真正开始前就掐掉句柄，留一拍更稳
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function handleBackupConfig(): Promise<void> {
  if (dataBusy.value) return
  backupBusy.value = true
  try {
    if (!(await confirm(t('settings.data.backupConfirm')))) return
    downloadConfig()
    handleMsg(t('settings.data.backupSuccess'))
  } catch (error) {
    handleError(`${t('settings.data.backupFailed')}：${toErrorMessage(error)}`)
  } finally {
    backupBusy.value = false
  }
}

function startImportConfig(): void {
  if (dataBusy.value) return
  openImportGuard('file', null)
}

/** pickConfigFile 在用户已经确认「覆盖当前配置」之后才打开文件选择器。 */
function pickConfigFile(): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'application/json'
  input.click()
  input.onchange = () => {
    const file = input.files?.[0]
    if (!file) return
    if (file.size > MAX_CONFIG_BYTES) {
      handleError(t('settings.data.importTooLarge'))
      return
    }
    const reader = new FileReader()
    localImportBusy.value = true
    reader.onerror = () => {
      localImportBusy.value = false
      handleError(`${t('settings.data.importError')} ${toErrorMessage(reader.error)}`)
    }
    reader.onload = () => {
      try {
        if (typeof reader.result !== 'string') throw new Error(t('settings.data.importError'))
        applyConfigText(reader.result)
        handleMsg(t('settings.data.importSuccess'))
      } catch (error) {
        handleError(toErrorMessage(error))
      } finally {
        localImportBusy.value = false
      }
    }
    reader.readAsText(file)
  }
}

/** applyConfigText 解析并整体替换节点/快捷命令/设置；文件导入与 WebDAV 导入共用这一套校验。 */
function applyConfigText(text: string): void {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(`${t('settings.data.importError')} ${toErrorMessage(error)}`)
  }
  applyConfig(raw)
}

function applyConfig(raw: unknown): void {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(t('settings.data.importError'))
  }

  const config = raw as Record<string, unknown>
  const isV3Config = Object.prototype.hasOwnProperty.call(config, 'nodes')
  const inputNodes = isV3Config
    ? (config.nodes as Record<string, ApiNode | OldApiNode> | undefined)
    : (raw as Record<string, ApiNode | OldApiNode>)
  const inputShortcuts = isV3Config ? (config.shortcuts as ShortcutItem[] | undefined) : undefined
  const inputGroups = isV3Config ? (config.groups as string[] | undefined) : undefined
  const inputSettings = isV3Config ? (config.settings as Partial<Settings> | undefined) : undefined

  if (typeof inputNodes !== 'object' || inputNodes === null || Array.isArray(inputNodes)) {
    throw new Error(t('settings.data.importError'))
  }

  for (const [key1, rawNode] of Object.entries(inputNodes)) {
    if (typeof rawNode !== 'object' || rawNode === null || Array.isArray(rawNode)) {
      throw new Error(`${t('settings.data.importError')} -> [${key1}]`)
    }
    // 先转换为统一 ApiNode 格式，再校验必填字段与类型
    const n = oldApiNodeConvert(rawNode)
    if (typeof n.host !== 'string' || !n.host ||
      typeof n.username !== 'string' || !n.username ||
      typeof n.auth_type !== 'string' || !n.auth_type ||
      typeof n.auth_value !== 'string' || !n.auth_value ||
      typeof n.port !== 'number' || n.port < 1 || n.port > 65535) {
      throw new Error(`${t('settings.data.importError')} -> [${key1}]`)
    }
  }

  if (inputShortcuts !== undefined) {
    if (!Array.isArray(inputShortcuts)) throw new Error(t('settings.data.importError'))
    for (let i = 0; i < inputShortcuts.length; i++) {
      const sc = inputShortcuts[i]
      if (typeof sc?.label !== 'string' || typeof sc?.cmd !== 'string') {
        throw new Error(`${t('settings.data.importError')} -> shortcuts[${i}]`)
      }
    }
  }

  if (inputGroups !== undefined) {
    if (!Array.isArray(inputGroups) || inputGroups.some((group) => typeof group !== 'string')) {
      throw new Error(`${t('settings.data.importError')} -> groups`)
    }
  }

  if (inputSettings !== undefined
    && (typeof inputSettings !== 'object' || inputSettings === null || Array.isArray(inputSettings))) {
    throw new Error(`${t('settings.data.importError')} -> settings`)
  }

  nodesStore.setAllNodes(Object.values(inputNodes).map(oldApiNodeConvert), inputGroups)
  if (inputShortcuts) {
    shortcutsStore.setAll(inputShortcuts)
  }
  if (inputSettings) {
    settingsStore.importSettings(inputSettings)
  }
}

// ===== 配置导入护栏 =====

function openImportGuard(source: 'file' | 'webdav', account: WebdavAccount | null): void {
  pendingImportSource.value = source
  pendingImportAccount.value = account
  importGuardBusy.value = false
  importGuardVisible.value = true
}

function cancelImportGuard(): void {
  if (importGuardBusy.value) return
  importGuardVisible.value = false
  pendingImportSource.value = null
  pendingImportAccount.value = null
}

async function proceedImport(withBackup: boolean): Promise<void> {
  if (importGuardBusy.value) return
  const source = pendingImportSource.value
  const account = pendingImportAccount.value
  if (!source) return
  importGuardBusy.value = true
  try {
    if (withBackup) {
      downloadConfig()
      handleMsg(t('settings.data.importBackupDone'))
    }
  } catch (error) {
    handleError(`${t('settings.data.importBackupFailed')}：${toErrorMessage(error)}`)
    return
  } finally {
    importGuardBusy.value = false
  }

  importGuardVisible.value = false
  pendingImportSource.value = null
  pendingImportAccount.value = null

  if (source === 'file') {
    pickConfigFile()
    return
  }
  if (!account) {
    // 极端情况：护栏打开期间账号被另一个标签页清掉了，重新走一次账号配置
    openWebdavDialog('import')
    return
  }
  await executeWebdav('import', account)
}

// ===== WebDAV 备份 =====

function startWebdav(action: 'export' | 'import'): void {
  if (dataBusy.value) return
  // 以 localStorage 为准重新读一次：另一个标签页可能刚退出账号
  const saved = loadWebdavAccount()
  webdavAccount.value = saved
  if (!saved) {
    openWebdavDialog(action)
    return
  }
  if (action === 'export') {
    void startWebdavExport(saved)
    return
  }
  openImportGuard('webdav', saved)
}

/** startWebdavExport 先确认会覆盖远端上一份，再真正上传。 */
async function startWebdavExport(account: WebdavAccount): Promise<void> {
  if (dataBusy.value) return
  if (!(await confirm(t('settings.data.webdavExportConfirm')))) return
  await executeWebdav('export', account)
}

function openWebdavDialog(action: 'export' | 'import'): void {
  pendingWebdavAction.value = action
  webdavForm.server = ''
  webdavForm.username = ''
  webdavForm.password = ''
  webdavDialogError.value = ''
  webdavDialogVisible.value = true
}

function closeWebdavDialog(): void {
  // 测试在途时不让点遮罩/取消把对话框关掉，否则用户看不到结果也不知道账号有没有保存
  if (webdavTesting.value) return
  webdavDialogVisible.value = false
  pendingWebdavAction.value = null
  webdavDialogError.value = ''
  webdavForm.password = ''
}

async function confirmWebdavAccount(): Promise<void> {
  if (webdavTesting.value) return
  const server = webdavForm.server.trim()
  const username = webdavForm.username.trim()
  const password = webdavForm.password
  let url: URL
  try {
    url = new URL(server)
  } catch {
    webdavDialogError.value = t('settings.data.webdavInvalidServer')
    return
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    webdavDialogError.value = t('settings.data.webdavInvalidProtocol')
    return
  }
  if (url.username || url.password) {
    webdavDialogError.value = t('settings.data.webdavCredentialInUrl')
    return
  }
  if (!username || !password) {
    webdavDialogError.value = t('settings.data.webdavMissingCredential')
    return
  }

  const account: WebdavAccount = {
    server: normalizeWebdavServer(server),
    username,
    password,
  }
  webdavTesting.value = true
  webdavDialogError.value = ''
  try {
    // 先测连通与凭据，通过才允许落进 localStorage
    await testWebdav(account)
    try {
      saveWebdavAccount(account)
    } catch (error) {
      webdavDialogError.value = `${t('settings.data.webdavSaveFailed')}：${toErrorMessage(error)}`
      return
    }
    webdavAccount.value = account
    webdavDialogVisible.value = false
    const action = pendingWebdavAction.value
    pendingWebdavAction.value = null
    webdavForm.password = ''
    // 先退出测试态，否则自动继续的动作会被 dataBusy 拦下
    webdavTesting.value = false
    if (action === 'export') {
      void startWebdavExport(account)
    } else if (action === 'import') {
      openImportGuard('webdav', account)
    }
  } catch (error) {
    webdavDialogError.value = `${t('settings.data.webdavTestFailed')}：${toErrorMessage(error)}`
  } finally {
    webdavTesting.value = false
  }
}

async function executeWebdav(action: 'export' | 'import', account: WebdavAccount): Promise<void> {
  if (webdavRunning.value) return
  webdavRunning.value = action
  try {
    if (action === 'export') {
      // 每次 PUT 到同一个 /managi/config.json，服务端直接覆盖上一份
      await exportToWebdav(account, buildConfigJson())
      handleMsg(t('settings.data.webdavExportSuccess'))
      return
    }
    const text = await importFromWebdav(account)
    applyConfigText(text)
    handleMsg(t('settings.data.webdavImportSuccess'))
  } catch (error) {
    handleError(`${t('settings.data.webdavOperationFailed')}：${webdavErrorMessage(toErrorMessage(error))}`)
  } finally {
    webdavRunning.value = null
  }
}

/** webdavErrorMessage 对凭据类错误补一句可执行的下一步，避免用户只在原地重试。 */
function webdavErrorMessage(message: string): string {
  if (/密码|账号|401|Unauthorized/i.test(message)) {
    return `${message}；${t('settings.data.webdavRelogin')}`
  }
  return message
}

async function logoutWebdav(): Promise<void> {
  if (dataBusy.value) return
  if (!(await confirm(t('settings.data.webdavLogoutConfirm')))) return
  clearWebdavAccount()
  webdavAccount.value = null
  handleMsg(t('settings.data.webdavLogoutSuccess'))
}

/** 另一个标签页改了账号时，当前页的「退出」按钮也要跟着出现/消失。 */
function onWebdavStorage(event: StorageEvent): void {
  if (event.key === WEBDAV_ACCOUNT_STORAGE_KEY) webdavAccount.value = loadWebdavAccount()
}

onMounted(() => window.addEventListener('storage', onWebdavStorage))
onUnmounted(() => window.removeEventListener('storage', onWebdavStorage))

/** M9：字体大小变更时走 store 的 clamp 逻辑，避免 v-model 直接写入绕过边界校验 */
function onFontSizeChange(e: Event): void {
  const val = Number((e.target as HTMLInputElement).value)
  settingsStore.setTerminalFontSize(val)
}

function onFontFamilyChange(e: Event): void {
  settingsStore.setTerminalFontFamily((e.target as HTMLSelectElement).value)
}
</script>

<style scoped>
.settings-view {
  display: flex;
  height: 100%;
  background-color: var(--color-bg);
  overflow: hidden;
}

.settings-nav {
  width: 12rem;
  border-right: 1px solid var(--color-border);
  background-color: var(--color-panel-bg);
  flex-shrink: 0;
  padding: 0.5rem;
}

.nav-item {
  width: 100%;
  text-align: left;
  padding: 0.5rem 0.75rem;
  margin-bottom: 0.25rem;
  border: none;
  border-radius: 0; 
  background: transparent;
  color: var(--color-font-2);
  font-size: 0.9rem;
  cursor: pointer;
}

.nav-item.active,
.nav-item:hover {
  background-color: var(--color-hover-bg);
  color: var(--color-font-1);
}

.nav-item.active {
  color: var(--color-accent);
}

.settings-content {
  flex: 1;
  padding: 1rem;
  overflow-y: auto;
}

.settings-group h2 {
  font-size: 1.1rem;
  margin-bottom: 1rem;
  color: var(--color-font-1);
  text-align: left;
}

.setting-item {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-bottom: 1rem;
  max-width: 30rem;
}

.setting-item label {
  font-size: 0.85rem;
  color: var(--color-font-2);
}

.setting-item input,
.setting-item select {
  padding: 0.4rem 0.5rem;
  background-color: var(--color-input-bg);
  border: 1px solid var(--color-border);
  border-radius: 0; 
  color: var(--color-font-1);
  font-size: 0.9rem;
  text-align: left;
}

.theme-options {
  display: flex;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.theme-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.35rem;
  width: 5rem;
  padding: 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: 0;
  background-color: var(--color-panel-bg);
  color: var(--color-font-1);
  font-size: 0.8rem;
  cursor: pointer;
}

.theme-card.active {
  border-color: var(--color-accent);
  background-color: var(--color-selected-bg);
}

.theme-preview {
  width: 100%;
  height: 2.5rem;
  border-radius: 0;
  border: 1px solid var(--color-border);
}

.setting-desc {
  color: var(--color-font-3);
  font-size: 0.85rem;
  line-height: 1.5;
}

.setting-actions {
  display: flex;
  gap: 0.75rem;
  margin-top: 1rem;
  flex-wrap: wrap;
}

.data-actions {
  gap: 0.5rem;
}

.async-button {
  gap: 0.35rem;
}

.config-import-dialog {
  width: min(32rem, calc(100vw - 2rem));
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.config-import-dialog h3 {
  margin: 0;
  font-size: 1rem;
  color: var(--color-font-1);
}

.config-import-message {
  margin: 0;
  color: var(--color-font-2);
  font-size: 0.9rem;
  line-height: 1.6;
}

.config-import-hint {
  margin: 0;
  color: var(--color-font-3);
  font-size: 0.85rem;
  line-height: 1.6;
}

.config-import-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.danger-button {
  color: var(--color-red);
  border-color: var(--color-red);
}

.danger-button:hover {
  color: var(--color-red);
  border-color: var(--color-red);
}

.webdav-account {
  margin-top: 0.75rem;
  word-break: break-all;
}

.webdav-dialog {
  width: min(28rem, calc(100vw - 2rem));
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.webdav-dialog h3 {
  margin: 0;
  font-size: 1rem;
  color: var(--color-font-1);
}

.webdav-field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.85rem;
  color: var(--color-font-2);
}

.webdav-field input {
  padding: 0.4rem 0.5rem;
  background-color: var(--color-input-bg);
  border: 1px solid var(--color-border);
  border-radius: 0;
  color: var(--color-font-1);
  font-size: 0.9rem;
}

.webdav-error {
  margin: 0;
  color: var(--color-red);
  font-size: 0.8rem;
  line-height: 1.5;
  word-break: break-word;
}

.webdav-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}

.webdav-primary {
  background-color: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-bg);
}

/* section 切换过渡：淡入 + 轻微上移 */
.settings-section-enter-active,
.settings-section-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.settings-section-enter-from {
  opacity: 0;
  transform: translateY(0.5rem);
}

.settings-section-leave-to {
  opacity: 0;
  transform: translateY(-0.5rem);
}

/* nav-item 状态切换颜色过渡 */
.nav-item {
  transition: background-color 0.2s ease, color 0.2s ease;
}

/* theme-card 选中态过渡 */
.theme-card {
  transition: border-color 0.2s ease, background-color 0.2s ease;
}
</style>
