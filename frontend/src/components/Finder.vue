<template>
  <div class="file-manager" :class="{ progress: isUploading || isDownloading, dragging: dragOver }"
    @dragenter="onDragEnter" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop"
    @contextmenu="onContextMenu">
      <div class="toolbar">
        <div class="path-navigator" @click="enterPathEditMode">
          <input v-if="pathEditing" ref="pathInputEl" v-model="pathInputValue" class="path-input" type="text"
            @keyup.enter="commitPath" @keyup.esc="cancelPathEdit" @blur="cancelPathEdit" @click.stop />
          <span v-for="(part, index) in currentPathParts" v-else :key="index" @click.stop="navigateTo(index)"
            class="path-part small-button">
            {{ part }}
          </span>
        </div>
        <div class="actions">
          <button class="small-button" @click="refresh" :disabled="loading || isDeleting" :aria-busy="loading"
            :title="t('finder.actions.reflush')">
            <Spinner v-if="loading" :size="16" :thicknesses="2" inherit-color />
            <svg v-else viewBox="0 0 24 24" width="16" height="16">
              <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
            </svg>
          </button>
          <button class="small-button" @click="createFolder" :disabled="!directoryReady || isDeleting"
            :title="t('finder.actions.newDir')">
            <svg viewBox="0 0 24 24" width="16" height="16">
              <path d="M20 6h-8l-2-2H4c-1.11 0-1.99.89-1.99 2L2 18c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V8c0-1.11-.89-2-2-2zm-1 8h-3v3h-2v-3h-3v-2h3V9h2v3h3v2z" />
            </svg>
          </button>
          <span class="tip-anchor upload-tip-anchor" @mouseenter="openUploadTip" @mouseleave="scheduleCloseUploadTip"
            @focusin="openUploadTip" @focusout="scheduleCloseUploadTip">
            <button class="small-button" @click="uploadFile"
              :disabled="isUploading || isDeleting || !directoryReady"
              :class="{ uploading: isUploading, 'has-failure': transferFailed > 0 }"
              :aria-label="t('finder.actions.upload')" :aria-describedby="uploadTipVisible ? 'upload-transfer-tip' : undefined">
              <svg v-if="!isUploading" viewBox="0 0 24 24" width="16" height="16">
                <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
              </svg>
              <CirclePercent v-else :percent="uploadProgress" />
              <span v-if="transferFailed > 0" class="tip-badge" aria-hidden="true">{{ transferFailed }}</span>
            </button>
          </span>
          <span class="tip-anchor download-tip-anchor" @mouseenter="openDownloadTip" @mouseleave="scheduleCloseDownloadTip"
            @focusin="openDownloadTip" @focusout="scheduleCloseDownloadTip">
            <button class="small-button" @click="downloadSelected"
              :disabled="!selectedFile || selectedFile.is_dir || isDownloading || isUploading || isDeleting || !directoryReady"
              :class="{ downloading: isDownloading }" :aria-label="t('finder.actions.download')"
              :aria-describedby="downloadTipVisible ? 'download-transfer-tip' : undefined">
              <svg v-if="!isDownloading" viewBox="0 0 24 24" width="16" height="16">
                <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
              </svg>
              <CirclePercent v-else :percent="downloadProgress" />
            </button>
          </span>

          <button class="small-button" @click="deleteSelected"
            :disabled="!selectedFile || isUploading || isDownloading || isDeleting"
            :aria-busy="isDeleting"
            :title="t('finder.actions.delete')">
            <Spinner v-if="isDeleting" :size="16" :thicknesses="2" inherit-color />
            <svg v-else viewBox="0 0 24 24" width="16" height="16">
              <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
            </svg>
          </button>
        </div>
      </div>

      <div class="file-list" @click.prevent="clearSelection">
        <div class="file-list-header">
          <div class="file-name">{{ t('finder.filename') }}</div>
          <div class="file-size">{{ t('finder.size') }}</div>
          <div class="file-modified">{{ t('finder.mtime') }}</div>
        </div>

        <!-- 不加 out-in 淡入淡出：隐藏标签页里 CSS transition 不推进、transitionend 永不到来，
             列表会卡在「空文件夹」的 leave 状态而整块不渲染。目录列表的正确性优先于这一下淡入。 -->
        <!-- 首屏与后续加载分开：没读到目录之前不能显示「空文件夹」，那是错误信息 -->
        <div v-if="initialLoading" class="loading" role="status" aria-live="polite">
          <span class="loading-spinner" aria-hidden="true"></span>
          <span>{{ t('finder.connecting') }}</span>
        </div>

        <div v-else-if="initialError" class="load-error" role="alert">
          <div class="load-error-title">{{ t('finder.loadFailed') }}</div>
          <div class="load-error-detail">{{ initialError }}</div>
          <button class="small-button" @click="retry" :disabled="loading">{{ t('finder.retry') }}</button>
        </div>

        <div v-else-if="loading" class="loading" role="status" aria-live="polite">
          <span class="loading-spinner" aria-hidden="true"></span>
          <span>{{ t('finder.loading') }}</span>
        </div>

        <div v-else-if="files.length === 0" key="empty" class="empty-folder">
          {{ t('finder.empty') }}
        </div>

        <div v-else key="items" class="file-items">
          <div v-show="currentPath.length > 1" class="file-item directory" @dblclick="navigateUp">
            <div class="file-icon">
              <svg viewBox="0 0 24 24" width="24" height="24">
                <path d="M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z" />
              </svg>
            </div>
            <div class="file-name">{{ t('finder.upDir') }}</div>
            <div class="file-size">-</div>
            <div class="file-modified">-</div>
          </div>

          <div v-for="(file, index) in files" :key="file.filename" class="file-item" :class="{
            'selected': selectedFile && selectedFile.filename === file.filename,
            'directory': file.is_dir
          }" :style="{ '--file-index': index }" @click.stop="selectFile(file)"
            @dblclick.stop="handleFileDoubleClick(file)"
            @contextmenu.stop="openFileMenu($event, file)">
            <div class="file-icon">
              <svg viewBox="0 0 24 24" width="24" height="24">
                <path v-if="file.is_dir"
                  d="M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z" />
                <path v-else
                  d="M6 2c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6H6zm7 7V3.5L18.5 9H13z" />
              </svg>
            </div>
            <div class="file-name">{{ file.filename }}</div>
            <div class="file-size">{{ formatFileSize(file.size) }}</div>
            <div class="file-modified">{{ formatDate(file.mtime) }}</div>
          </div>
        </div>
      </div>

      <!-- 拖入的落点提示：只盖在文件区上，工具栏与对话框仍然可见 -->
      <div v-if="dragOver" class="drop-overlay" role="presentation">
        <div class="drop-card">
          <svg viewBox="0 0 24 24" width="40" height="40" aria-hidden="true">
            <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
          </svg>
          <div class="drop-title">{{ t('finder.drop.title') }}</div>
          <div class="drop-hint">{{ t('finder.drop.hint', { path: currentPath }) }}</div>
        </div>
      </div>

      <div class="status-bar">
        <div class="status-info">
          {{ t("finder.total") }} {{ files.length }} {{ t("finder.item") }}
          {{ selectedFile ? `${t("finder.current")}${selectedFile.is_dir ? t("finder.dir") : t("finder.file")} ${getFullPath(selectedFile.filename)}` : "" }}
        </div>
        <div class="selected-info">
          <span>{{ props.node.name }}</span>
          <span v-if="statusText" :class="['sftp-status', 'status-line', statusClass]"><i class="status-dot"
              aria-hidden="true"></i>{{ statusText }}</span>
        </div>
      </div>

      <Tooltip :visible="uploadTipVisible" :x="uploadTipX" :y="uploadTipY"
        @enter="keepUploadTip" @leave="scheduleCloseUploadTip">
        <div id="upload-transfer-tip" class="tip-body">
          <div class="tip-head">
            <span class="tip-title">{{ t('finder.transfer.uploadTitle') }}</span>
            <span v-if="transferTotal" class="tip-count">{{ transferDone }}/{{ transferTotal }}</span>
          </div>

          <template v-if="transferActiveItem">
            <div class="tip-file" :title="transferActiveItem.name">{{ transferActiveItem.name }}</div>
            <div class="tip-progress-line">
              <span>{{ t('finder.transfer.progress') }}</span><b>{{ uploadProgress }}%</b>
            </div>
            <div class="tip-bar" role="progressbar" :aria-valuenow="uploadProgress" aria-valuemin="0"
              aria-valuemax="100"><i :style="{ width: `${uploadProgress}%` }"></i></div>
            <div class="tip-meta">
              <span>{{ formatFileSize(uploadBytes) }} / {{ formatFileSize(uploadTotalBytes) }}</span>
              <span>{{ t('finder.transfer.speed') }} {{ formatSpeed(uploadSpeed) }}</span>
              <span>{{ t('finder.transfer.eta') }} {{ formatEta(uploadRemainingBytes, uploadSpeed) }}</span>
            </div>
          </template>

          <div v-else-if="collecting" class="tip-note">{{ t('finder.transfer.preparing') }}</div>
          <div v-else-if="transferQueuedCount" class="tip-note">
            {{ t('finder.transfer.queuedCount', { n: transferQueuedCount }) }}
          </div>
          <div v-else-if="transferTotal" class="tip-note">
            {{ t('finder.transfer.doneCount', { done: transferDone, total: transferTotal }) }}
          </div>
          <div v-else class="tip-note">{{ t('finder.transfer.idle') }}</div>

          <div v-if="transferFailedItems.length" class="tip-fail-list">
            <div class="tip-section-title">{{ t('finder.transfer.failedTitle') }}</div>
            <div v-for="item in transferFailedItems" :key="item.id" class="tip-fail-row">
              <span class="tip-fail-name" :title="item.name">{{ item.name }}</span>
              <span class="tip-fail-reason" :title="item.error">{{ item.error }}</span>
            </div>
          </div>

          <div v-if="transferFailedItems.length || transferTotal" class="tip-actions">
            <button
              v-if="(transferFailedItems.length || retryingTransfers) && (!transferBusy || retryingTransfers)"
              class="tip-action" @click="retryTransfers" :disabled="retryingTransfers"
              :aria-busy="retryingTransfers">
              <Spinner v-if="retryingTransfers" :size="10" :thicknesses="2" inherit-color />
              {{ retryingTransfers ? t('finder.transfer.retrying') : t('finder.transfer.retry') }}
            </button>
            <button v-if="transferTotal && !transferBusy" class="tip-action" @click="clearTransfers">
              {{ t('finder.transfer.clearShort') }}
            </button>
          </div>
        </div>
      </Tooltip>

      <Tooltip :visible="downloadTipVisible" :x="downloadTipX" :y="downloadTipY"
        @enter="keepDownloadTip" @leave="scheduleCloseDownloadTip">
        <div id="download-transfer-tip" class="tip-body">
          <div class="tip-head">
            <span class="tip-title">{{ t('finder.transfer.downloadTitle') }}</span>
            <span v-if="isDownloading" class="tip-count">{{ downloadProgress }}%</span>
          </div>

          <template v-if="isDownloading">
            <div class="tip-file" :title="downloadDisplayName">{{ downloadDisplayName }}</div>
            <div class="tip-progress-line">
              <span>{{ t('finder.transfer.progress') }}</span><b>{{ downloadProgress }}%</b>
            </div>
            <div class="tip-bar" role="progressbar" :aria-valuenow="downloadProgress" aria-valuemin="0"
              aria-valuemax="100"><i :style="{ width: `${downloadProgress}%` }"></i></div>
            <div class="tip-meta">
              <span>{{ formatFileSize(downloadBytes) }} / {{ formatFileSize(downloadTotalBytes) }}</span>
              <span>{{ t('finder.transfer.speed') }} {{ formatSpeed(downloadSpeed) }}</span>
              <span>{{ t('finder.transfer.eta') }} {{ formatEta(downloadRemainingBytes, downloadSpeed) }}</span>
            </div>
            <div class="tip-note">{{ t('finder.transfer.downloadNote') }}</div>
          </template>

          <div v-else-if="selectedFile?.is_dir" class="tip-note">{{ t('finder.transfer.folderNoDownload') }}</div>
          <div v-else-if="selectedFile" class="tip-note">
            {{ t('finder.transfer.downloadReady', { name: selectedFile.filename }) }}
          </div>
          <div v-else class="tip-note">{{ t('finder.transfer.downloadIdle') }}</div>
        </div>
      </Tooltip>

      <Transition name="finder-dialog">
      <div v-if="showCreateFolderDialog" class="dialog-overlay">
        <Transition name="finder-dialog-content" appear>
        <div class="dialog">
          <div class="dialog-header">
            {{ t("finder.actions.newDir") }}
            <button class="small-button close-btn" :disabled="creatingFolder"
              @click="showCreateFolderDialog = false">×</button>
          </div>
          <div class="dialog-body">
            <input v-model="newFolderName" type="text" :placeholder="t('finder.newDirPlaceholder')"
              :disabled="creatingFolder" @keyup.enter="confirmCreateFolder" />
          </div>
          <div class="dialog-footer">
            <button :disabled="creatingFolder" @click="showCreateFolderDialog = false">{{ t("finder.cancle") }}</button>
            <button class="sucess" @click="confirmCreateFolder"
              :disabled="!newFolderName || creatingFolder" :aria-busy="creatingFolder">
              <Spinner v-if="creatingFolder" :size="12" :thicknesses="2" inherit-color />
              <span>{{ creatingFolder ? t("finder.creatingDir") : t("finder.ok") }}</span>
            </button>
          </div>
        </div>
        </Transition>
      </div>
      </Transition>

      <ContextMenu v-model:visible="contextMenu.visible" :x="contextMenu.x" :y="contextMenu.y"
        :items="contextMenu.items" />

      <input type="file" ref="fileInput" style="display: none" @change="handleFileUpload" multiple />
    </div>
</template>

<script setup lang="ts">
// SFTP 文件管理器：基于 useSFTP composable（共享 /ws 上的一路 SFTP 通道）。
import { ref, computed, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import CirclePercent from '@/components/CirclePercent.vue'
import ContextMenu from '@/components/ContextMenu.vue'
import Spinner from '@/components/Spinner.vue'
import Tooltip from '@/components/Tooltip.vue'
import { useSFTP } from '@/composables/useSFTP'
import { useConfirm } from '@/composables/useConfirm'
import { collectDroppedFiles, type DropSource } from '@/composables/dropEntries'
import { useUploadQueue, type UploadBatchResult } from '@/composables/useUploadQueue'
import { handleError, handleMsg } from '@/helper'
import type { ApiNode } from '@/protocol/types'
import type { SFTPFile } from '@/protocol/sftp'
import type { ConnectionStatus } from '@/composables/useWSHub'

const props = defineProps<{ node: ApiNode }>()
const { t } = useI18n()

const {
  currentPath, files, loading, loaded, loadError, uploadProgress, downloadProgress,
  uploadBytes, uploadSize, uploadSpeed,
  downloadName, downloadBytes, downloadSize, downloadSpeed,
  status, list, upload, download, mkdir, del, retry, close,
} = useSFTP(props.node)

const selectedFile = ref<SFTPFile | null>(null)
const showCreateFolderDialog = ref(false)
const newFolderName = ref('')
const creatingFolder = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const isDownloading = ref(false)
const isDeleting = ref(false)

// 拖入内容统一走上传队列：与「选择文件」共用同一条串行流水线、
// 同一套失败隔离与 .part 续传，不再维护两份上传代码。
const {
  busy: transferBusy, activeItem: transferActiveItem,
  queuedItems: transferQueuedItems, failedItems: transferFailedItems,
  doneCount: transferDone, failedCount: transferFailed, totalCount: transferTotal,
  accept: acceptUploads, retryFailed: retryFailedUploads, clear: clearTransfers, dispose: disposeUploads,
} = useUploadQueue({ upload, mkdir, progress: uploadProgress })

// 拖拽悬停状态：dragenter/dragleave 会随子元素反复触发，用计数器才不闪。
const dragOver = ref(false)
// 收集目录条目期间也算「忙」：用户看到的是同一条上传进度，不该再点一次上传。
const collecting = ref(false)
const isUploading = computed(() => transferBusy.value || collecting.value)
let dragDepth = 0

const transferQueuedCount = computed(() => transferQueuedItems.value.length)
const uploadTotalBytes = computed(() => uploadSize.value || transferActiveItem.value?.size || 0)
const uploadRemainingBytes = computed(() => Math.max(0, uploadTotalBytes.value - uploadBytes.value))
const retryingTransfers = ref(false)

const downloadDisplayName = computed(() => {
  if (isDownloading.value && downloadName.value && downloadName.value !== 'download') return downloadName.value
  return selectedFile.value?.filename ?? ''
})
const downloadTotalBytes = computed(() => downloadSize.value || selectedFile.value?.size || 0)
const downloadRemainingBytes = computed(() => Math.max(0, downloadTotalBytes.value - downloadBytes.value))

// Tooltip 用 fixed 坐标，锚点是图标按钮的中心/底边；贴边时由 Tooltip 自己收进视口。
const uploadTipVisible = ref(false)
const downloadTipVisible = ref(false)
const uploadTipX = ref(0)
const uploadTipY = ref(0)
const downloadTipX = ref(0)
const downloadTipY = ref(0)
let uploadTipTimer: ReturnType<typeof setTimeout> | null = null
let downloadTipTimer: ReturnType<typeof setTimeout> | null = null

function anchorOf(event: Event): { x: number; y: number } {
  const el = event.currentTarget as HTMLElement | null
  const rect = el?.getBoundingClientRect()
  return rect ? { x: rect.left + rect.width / 2, y: rect.bottom } : { x: 0, y: 0 }
}

function clearTipTimer(kind: 'upload' | 'download'): void {
  const timer = kind === 'upload' ? uploadTipTimer : downloadTipTimer
  if (timer) clearTimeout(timer)
  if (kind === 'upload') uploadTipTimer = null
  else downloadTipTimer = null
}

function openUploadTip(event: Event): void {
  clearTipTimer('upload')
  const anchor = anchorOf(event)
  uploadTipX.value = anchor.x
  uploadTipY.value = anchor.y
  uploadTipVisible.value = true
}

function scheduleCloseUploadTip(): void {
  clearTipTimer('upload')
  uploadTipTimer = setTimeout(() => { uploadTipVisible.value = false }, 180)
}

function keepUploadTip(): void {
  clearTipTimer('upload')
  uploadTipVisible.value = true
}

function openDownloadTip(event: Event): void {
  clearTipTimer('download')
  const anchor = anchorOf(event)
  downloadTipX.value = anchor.x
  downloadTipY.value = anchor.y
  downloadTipVisible.value = true
}

function scheduleCloseDownloadTip(): void {
  clearTipTimer('download')
  downloadTipTimer = setTimeout(() => { downloadTipVisible.value = false }, 180)
}

function keepDownloadTip(): void {
  clearTipTimer('download')
  downloadTipVisible.value = true
}

// 速度/ETA 只在传输中才有意义：0 表示样本还不足半秒，用“—”避免闪烁。
function formatSpeed(bytesPerSecond: number): string {
  return bytesPerSecond > 0 ? `${formatFileSize(bytesPerSecond)}/s` : '—'
}

function formatEta(remainingBytes: number, bytesPerSecond: number): string {
  if (remainingBytes <= 0) return '0s'
  if (bytesPerSecond <= 0) return '—'
  const seconds = Math.ceil(remainingBytes / bytesPerSecond)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

// 首屏是否还在读目录：loaded=false 之前的空列表不能当成「空文件夹」。
// 没读到且没有错误原因时一律视为加载中，避免任何中间态闪出空目录。
const initialError = computed(() => (!loaded.value ? loadError.value : null))
const initialLoading = computed(() => !loaded.value && !loadError.value)
// 目录还没读出来时 currentPath 只是占位的 '/'：此刻上传/建目录会落到错误的位置。
const directoryReady = computed(() => loaded.value && !loading.value)

interface FinderMenuItem {
  label: string
  action?: () => void
  danger?: boolean
  disabled?: boolean
}

// 右键菜单用 fixed 坐标：文件列表滚动、页面缩放都不会把菜单带跑。
const contextMenu = ref<{ visible: boolean; x: number; y: number; items: FinderMenuItem[] }>({
  visible: false, x: 0, y: 0, items: [],
})

// 切目录后旧选中项已经不存在了：不清掉的话，工具栏的「下载/删除」会对旧路径下手。
watch(currentPath, () => {
  selectedFile.value = null
  contextMenu.value.visible = false
})

// 路径编辑模式：点击 path-navigator 缝隙时切换为 input，回车提交、Esc/blur 取消
const pathEditing = ref(false)
const pathInputValue = ref('')
const pathInputEl = ref<HTMLInputElement | null>(null)

const enterPathEditMode = (): void => {
  pathInputValue.value = normalizePath(currentPath.value)
  pathEditing.value = true
  nextTick(() => {
    const el = pathInputEl.value
    if (!el) return
    el.focus()
    // 光标置于末尾，不选中全部路径
    const len = el.value.length
    el.setSelectionRange(len, len)
  })
}

const commitPath = (): void => {
  const target = normalizePath(pathInputValue.value)
  pathEditing.value = false
  // 路径未变化时无需请求
  if (target === normalizePath(currentPath.value)) return
  list(target).catch((e) => handleError(String(e)))
}

const cancelPathEdit = (): void => {
  pathEditing.value = false
}

// 连接状态 UI：断开/重连/开不起来都得让用户看见，否则只剩一个不动的目录列表。
const statusText = computed(() => {
  const map: Record<ConnectionStatus, string> = {
    idle: '',
    connecting: t('finder.connecting'),
    connected: t('finder.connected'),
    reconnecting: t('finder.reconnecting'),
    failed: t('finder.error'),
  }
  return map[status.value]
})
const statusClass = computed(() => {
  const map: Record<ConnectionStatus, string> = {
    idle: '',
    connecting: 'connecting',
    connected: 'connected',
    reconnecting: 'connecting',
    failed: 'failed',
  }
  return map[status.value]
})

// 路径规范化。折叠多个连续斜杠、去除尾部斜杠（根 '/' 除外）。
// navigateTo 原用 join('/') 会产生 '//foo//bar/' 双斜杠；navigateUp 对带尾斜杠的路径会错算层级。
function normalizePath(p: string): string {
  const collapsed = p.replace(/\/+/g, '/')
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed
}

const getFullPath = (filename: string): string => {
  return normalizePath(`${currentPath.value}/${filename}`)
}

const refresh = async () => {
  // 还没成功读到目录时 currentPath 只是占位的 '/'：刷新要走首屏重试，回到服务端 home
  if (!loaded.value) {
    retry()
    return
  }
  try {
    await list(normalizePath(currentPath.value))
  } catch (e) {
    handleError(String(e))
  }
}

const navigateUp = () => {
  const normalized = normalizePath(currentPath.value)
  if (normalized === '/') return
  const parts = normalized.split('/').filter((p) => p !== '')
  parts.pop()
  list('/' + parts.join('/')).catch((e) => handleError(String(e)))
}

const navigateTo = (index: number) => {
  const newPath = normalizePath(currentPathParts.value.slice(0, index + 1).join('/'))
  list(newPath).catch((e) => handleError(String(e)))
}

const openDirectory = (file: SFTPFile, fullPath = getFullPath(file.filename)): void => {
  if (!file.is_dir) return
  list(fullPath).catch((e) => handleError(String(e)))
}

const handleFileDoubleClick = (file: SFTPFile) => {
  openDirectory(file)
}

const selectFile = (file: SFTPFile) => {
  selectedFile.value = file
}

const clearSelection = () => {
  selectedFile.value = null
}

// ===== 右键菜单 =====

/** closeContextMenu 收菜单；菜单开着时页面滚动/窗口缩放/按 Esc 都要能收。 */
const closeContextMenu = (): void => {
  contextMenu.value.visible = false
}

/** onContextMenu 只在文件管理器里接管右键：输入框保留原生菜单（否则没法右键粘贴）。 */
const onContextMenu = (event: MouseEvent): void => {
  const target = event.target
  if (target instanceof HTMLElement && target.closest('input, textarea, [contenteditable="true"]')) return
  event.preventDefault()
  openRootMenu(event)
}

/** openRootMenu 空白处的菜单：刷新、新建文件夹、上传。 */
const openRootMenu = (event: MouseEvent): void => {
  // 右键空白处等同于点空白：先清掉上一行的选中，避免工具栏继续对旧文件操作
  clearSelection()
  contextMenu.value = {
    visible: true,
    x: event.clientX,
    y: event.clientY,
    items: [
      { label: t('finder.menu.refresh'), action: () => { void refresh() }, disabled: loading.value || isDeleting.value },
      { label: t('finder.menu.newFolder'), action: createFolder, disabled: !directoryReady.value || isUploading.value || isDeleting.value },
      { label: t('finder.menu.upload'), action: uploadFile, disabled: isUploading.value || isDeleting.value || !directoryReady.value },
    ],
  }
}

/** openFileMenu 文件/文件夹菜单：按 is_dir 给不同动作，传输中禁用会争抢字节流的操作。 */
const openFileMenu = (event: MouseEvent, file: SFTPFile): void => {
  event.preventDefault()
  selectFile(file)
  const busy = isUploading.value || isDownloading.value || isDeleting.value
  // 右键那一刻就把完整路径定死：菜单开着时目录若被重连/刷新换掉，动作也不能打偏。
  const fullPath = getFullPath(file.filename)
  const items: FinderMenuItem[] = []
  if (file.is_dir) {
    items.push({ label: t('finder.menu.open'), action: () => openDirectory(file, fullPath) })
  } else {
    items.push({
      label: t('finder.menu.download'),
      action: () => { void downloadFile(file, fullPath) },
      disabled: busy,
    })
  }
  items.push({ label: t('finder.menu.copyPath'), action: () => { void copyPath(fullPath) } })
  items.push({
    label: t('finder.menu.delete'),
    action: () => { void deleteFile(file, fullPath) },
    danger: true,
    // 上传/下载在途时删同一个目录里的东西风险太高：先让传输落定
    disabled: busy,
  })
  contextMenu.value = { visible: true, x: event.clientX, y: event.clientY, items }
}

/** copyPath 优先用异步剪贴板；HTTP 非安全上下文没有 navigator.clipboard，退回 execCommand。 */
const copyPath = async (path: string): Promise<void> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(path)
      handleMsg(t('finder.copied'))
      return
    }
  } catch {
    // 权限被拒/非安全上下文：继续走兜底，不在这里报错
  }
  if (legacyCopy(path)) handleMsg(t('finder.copied'))
  else handleError(t('finder.copyFailed'))
}

/** legacyCopy 是剪贴板不可用时的兜底：临时 textarea + execCommand。 */
function legacyCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

const createFolder = () => {
  if (!directoryReady.value || isDeleting.value) return
  showCreateFolderDialog.value = true
  newFolderName.value = ''
}

const confirmCreateFolder = async () => {
  if (!newFolderName.value || creatingFolder.value) return
  const path = getFullPath(newFolderName.value)
  creatingFolder.value = true
  try {
    await mkdir(path)
    showCreateFolderDialog.value = false
    await refresh()
  } catch (e) {
    handleError(String(e))
  } finally {
    creatingFolder.value = false
  }
}

const uploadFile = (): void => {
  if (isUploading.value || isDeleting.value || !directoryReady.value) return
  fileInput.value?.click()
}

/** reportUpload 把一批上传的结果说清楚：失败数必须带上，否则用户不知道漏了哪几个。 */
const reportUpload = (result: UploadBatchResult): void => {
  if (result.total === 0) return
  if (result.failed > 0) {
    handleError(`${t('finder.uploadFailed')}：${result.failed}/${result.total}`)
    return
  }
  handleMsg(t('finder.uploaded'))
}

/** retryTransfers 重试失败项：权限改好了、磁盘腾出来了，不必重新拖一遍。
 *  重试是一批文件，不是瞬时动作：按钮要有一个覆盖整批的忙碌态。 */
const retryTransfers = async (): Promise<void> => {
  if (retryingTransfers.value) return
  retryingTransfers.value = true
  try {
    const summary = await retryFailedUploads()
    await refresh()
    reportUpload(summary)
  } catch (e) {
    handleError(String(e))
  } finally {
    retryingTransfers.value = false
  }
}

const handleFileUpload = async (event: Event): Promise<void> => {
  const input = event.target as HTMLInputElement
  const selected = Array.from(input.files ?? [])
  // 先清空：同一批文件再次选择时也要能触发 change
  input.value = ''
  if (selected.length === 0) return
  if (!directoryReady.value) {
    handleError(t('finder.notReady'))
    return
  }
  collecting.value = true
  try {
    const result = await acceptUploads(
      selected.map((file) => ({ file, relativePath: file.name })),
      normalizePath(currentPath.value),
    )
    await refresh()
    reportUpload(result)
  } catch (e) {
    handleError(String(e))
  } finally {
    collecting.value = false
  }
}

/** hasFileDrag 只接管「拖文件」，不接管拖动选中的文本。 */
const hasFileDrag = (event: DragEvent): boolean => {
  const types = event.dataTransfer?.types
  return !!types && Array.from(types).includes('Files')
}

const onDragEnter = (event: DragEvent): void => {
  if (!hasFileDrag(event) || !directoryReady.value) return
  event.preventDefault()
  dragDepth += 1
  dragOver.value = true
}

const onDragOver = (event: DragEvent): void => {
  if (!hasFileDrag(event) || !directoryReady.value) return
  // dragover 必须 preventDefault，否则浏览器不把这里当成合法落点，drop 永远不来
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

const onDragLeave = (event: DragEvent): void => {
  if (!hasFileDrag(event)) return
  // relatedTarget=null 表示指针已经离开窗口（拖到标题栏或别的应用）：
  // 这时要直接收起，不能再等下一次成对的 dragenter 来抵消。
  if (event.relatedTarget === null) {
    dragDepth = 0
    dragOver.value = false
    return
  }
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragOver.value = false
}

const onDrop = async (event: DragEvent): Promise<void> => {
  event.preventDefault()
  dragDepth = 0
  dragOver.value = false
  const source = event.dataTransfer
  if (!source || !directoryReady.value) {
    if (source && !directoryReady.value) handleError(t('finder.notReady'))
    return
  }
  collecting.value = true
  // 落点是「松手那一刻」的目录：收集目录条目可能很慢，期间用户切了目录也不能改落点。
  const targetPath = normalizePath(currentPath.value)
  try {
    // 传 DataTransfer 而不是先做异步预处理：collectDroppedFiles 在第一个 await 之前
    // 就把 entry 全部取出来，事件返回后条目列表被清空也不会丢内容。
    const result = await collectDroppedFiles(source)
    if (result.truncated) handleError(t('finder.drop.truncated'))
    else if (result.skipped > 0) handleError(t('finder.drop.skipped', { n: result.skipped }))
    if (result.files.length === 0) {
      if (!result.truncated && result.skipped === 0) handleError(t('finder.drop.empty'))
      return
    }
    const summary = await acceptUploads(result.files, targetPath)
    await refresh()
    reportUpload(summary)
  } catch (e) {
    handleError(String(e))
  } finally {
    collecting.value = false
  }
}

/** blockWindowFileDrop 拦住落在页面其他区域的拖放：
 *  否则浏览器会切走当前页面、直接打开那个本地文件，把工作台整个顶掉。 */
const blockWindowFileDrop = (event: DragEvent): void => {
  if (hasFileDrag(event)) event.preventDefault()
}

/** 页面滚动、窗口缩放、Esc 由 ContextMenu 统一收起，这里不再重复挂全局监听。 */
onMounted(() => {
  window.addEventListener('dragover', blockWindowFileDrop)
  window.addEventListener('drop', blockWindowFileDrop)
})

/** downloadFile 下载单个文件：文件管理只有一条字节流，在途时直接拒绝第二次下载。 */
const downloadFile = async (file: SFTPFile, fullPath = getFullPath(file.filename)): Promise<void> => {
  if (file.is_dir || isDownloading.value) return
  isDownloading.value = true
  try {
    // 把列表里已知的大小带上：超上限时直接说清楚，不必白开一次连接
    await download(fullPath, file.size)
    handleMsg(t('finder.downloaded'))
  } catch (e) {
    handleError(String(e))
  } finally {
    isDownloading.value = false
  }
}

const downloadSelected = (): void => {
  if (!selectedFile.value || isDeleting.value) return
  void downloadFile(selectedFile.value)
}

const { confirm } = useConfirm()

/** deleteFile 删除单个文件/目录；确认框带名字，删错了也看得见删的是谁。 */
const deleteFile = async (file: SFTPFile, fullPath = getFullPath(file.filename)): Promise<void> => {
  if (isDeleting.value) return
  if (await confirm(`${t("finder.deleteConfire")}\n${file.filename}`)) {
    isDeleting.value = true
    try {
      await del(fullPath)
      if (selectedFile.value?.filename === file.filename) selectedFile.value = null
      await refresh()
    } catch (e) {
      handleError(String(e))
    } finally {
      isDeleting.value = false
    }
  }
}

const deleteSelected = (): void => {
  if (!selectedFile.value || isDeleting.value) return
  void deleteFile(selectedFile.value)
}

const formatFileSize = (bytes: number): string => {
  // 负数/零归一为 0 B；Math.min 防止极大文件越界；sizes 补 PB
  if (bytes <= 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1)
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

const formatDate = (timestamp: number): string => {
  return new Date(timestamp * 1000).toLocaleString()
}

const currentPathParts = computed(() => {
  const parts = currentPath.value.split('/').filter(part => part !== '').map(part => `${part}/`)
  return ['/'].concat(parts)
})

// 首屏目录列表由 useSFTP 在通道就绪后自动发出（起始目录用服务端报出的 home）。
onBeforeUnmount(() => {
  window.removeEventListener('dragover', blockWindowFileDrop)
  window.removeEventListener('drop', blockWindowFileDrop)
  clearTipTimer('upload')
  clearTipTimer('download')
  disposeUploads()
  close()
})
</script>

<style scoped>
.file-manager {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: var(--color-panel-bg);
  overflow: hidden;
  /* 拖入遮罩与传输面板都以它为定位/裁剪边界 */
  position: relative;
}

.progress {
  cursor: progress;
}

/* ===== 传输 Tooltip ===== */

.tip-anchor {
  display: inline-flex;
  position: relative;
}

.tip-badge {
  position: absolute;
  top: -3px;
  right: -3px;
  min-width: 0.85rem;
  height: 0.85rem;
  padding: 0 2px;
  box-sizing: border-box;
  border: 1px solid var(--color-panel-bg);
  background-color: var(--color-red);
  color: #fff;
  font-size: 0.58rem;
  line-height: 0.75rem;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.tip-body {
  min-width: 0;
}

.tip-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}

.tip-title {
  font-weight: 600;
  letter-spacing: 0.02em;
}

.tip-count {
  flex-shrink: 0;
  color: var(--color-font-2);
  font-variant-numeric: tabular-nums;
}

.tip-file {
  margin-top: 0.4rem;
  color: var(--color-font-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tip-progress-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-top: 0.45rem;
  color: var(--color-font-2);
}

.tip-progress-line b {
  color: var(--color-accent);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.tip-bar {
  height: 2px;
  margin-top: 0.2rem;
  overflow: hidden;
  background-color: var(--color-border-subtle);
}

.tip-bar i {
  display: block;
  height: 100%;
  background-color: var(--color-accent);
  transition: width 0.15s linear;
}

.tip-meta {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.15rem 0.6rem;
  margin-top: 0.45rem;
  color: var(--color-font-2);
  font-variant-numeric: tabular-nums;
}

.tip-note {
  margin-top: 0.45rem;
  color: var(--color-font-2);
}

.tip-fail-list {
  max-height: 5.5rem;
  margin-top: 0.55rem;
  padding-top: 0.4rem;
  border-top: 1px solid var(--color-border);
  overflow-y: auto;
}

.tip-section-title {
  margin-bottom: 0.2rem;
  color: var(--color-red);
  font-weight: 600;
}

.tip-fail-row {
  display: flex;
  gap: 0.5rem;
  padding: 0.1rem 0;
}

.tip-fail-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-font-1);
}

.tip-fail-reason {
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-red);
  font-size: 0.7rem;
}

.tip-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-top: 0.55rem;
}

.tip-action {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.18rem 0.45rem;
  border: 1px solid var(--color-border);
  background-color: transparent;
  color: var(--color-font-1);
  font-size: 0.7rem;
  cursor: pointer;
}

.tip-action:disabled {
  opacity: 0.6;
  cursor: progress;
}

.tip-action:hover {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

/* ===== 拖入落点 ===== */

/* pointer-events:none 是必须的：遮罩只是视觉提示，事件必须继续落到下面的列表与根节点 */
.drop-overlay {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: rgba(0, 0, 0, 0.45);
  border: 2px dashed var(--color-accent);
  pointer-events: none;
}

.drop-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.4rem;
  padding: 1.5rem 2rem;
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  color: var(--color-font-1);
  text-align: center;
}

.drop-card svg {
  fill: var(--color-accent);
}

.drop-title {
  font-weight: 600;
}

.drop-hint {
  font-size: 0.75rem;
  color: var(--color-font-2);
  max-width: 26rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 2.5rem;
  padding: 0 0.75rem;
  border-bottom: 1px solid var(--color-border);
  color: var(--color-font-1);
  background-color: var(--color-panel-bg);
  flex-shrink: 0;
}

.path-navigator {
  flex: 1;
  display: flex;
  padding: 0 0.25rem;
  margin-right: 1rem;
  align-items: center;
  border: 1px solid var(--color-border);
  border-radius: 0;
  white-space: nowrap;
  overflow-x: auto;
  min-width: 10rem;
  height: 1.75rem;
}

.path-part {
  flex-shrink: 0;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 0;
  margin-right: 2px;
  font-size: 0.85rem;
}

.path-part:hover {
  background-color: var(--color-hover-bg);
}

.path-input {
  width: 100%;
  height: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--color-font-1);
  font-size: 0.85rem;
  padding: 0 4px;
  text-align: left;
}

.actions {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}

.actions button {
  flex-shrink: 0;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: auto;
  height: auto;
  padding: 0.25rem;
}

.actions button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

/* 传输中按钮虽然不可再点，但进度环本身必须是清楚的，不能被 disabled 的透明度压暗 */
.actions button.uploading:disabled,
.actions button.downloading:disabled {
  opacity: 1;
  cursor: progress;
}

.actions button svg {
  fill: var(--color-font-1);
}

.actions button:hover svg {
  fill: var(--color-accent);
}

.uploading {
  cursor: progress;
}

.file-list {
  flex: 1;
  overflow-y: auto;
  border-bottom: 1px solid var(--color-border);
  background-color: var(--color-panel-bg);
  min-height: 0;
}

.file-list-header {
  display: flex;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--color-border);
  font-weight: bold;
  position: sticky;
  top: 0;
  z-index: 1;
  background-color: var(--color-panel-bg);
  color: var(--color-font-2);
  font-size: 0.85rem;
}

.file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: none;
}

.file-size {
  width: 100px;
  text-align: right;
  padding-right: 1rem;
}

.file-modified {
  width: 160px;
}

.file-items {
  padding-bottom: 2rem;
}

.file-item {
  display: flex;
  align-items: center;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--color-border-subtle);
  cursor: pointer;
  font-size: 0.85rem;
  /* 进入目录时逐行错峰浮现；delay 上限 0.24s，长列表不会等最后一行 */
  animation: file-item-in 0.18s ease-out backwards;
  animation-delay: min(calc(var(--file-index, 0) * 8ms), 0.24s);
  transition: background-color 0.15s ease, box-shadow 0.15s ease;
}

@keyframes file-item-in {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
}

.file-item:hover {
  background-color: var(--color-hover-bg);
  box-shadow: inset 2px 0 0 var(--color-accent);
}

.file-item.selected {
  background-color: var(--color-selected-bg);
  box-shadow: inset 2px 0 0 var(--color-accent);
}

.file-icon {
  width: 24px;
  height: 24px;
  margin-right: 0.5rem;
  display: flex;
  align-items: center;
  justify-content: center;
}

.file-icon svg {
  fill: var(--color-font-2);
}

.directory .file-icon svg {
  fill: var(--color-accent);
}

.loading,
.empty-folder {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 20rem;
  color: var(--color-font-3);
}

.loading {
  gap: 0.5rem;
}

/* 首屏/翻页都用这个转圈：静态文字看不出「还在动」，用户会以为卡死 */
.loading-spinner {
  width: 1rem;
  height: 1rem;
  border-radius: 50%;
  border: 2px solid var(--color-border);
  border-top-color: var(--color-accent);
  animation: finder-spin 0.8s linear infinite;
}

@keyframes finder-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .loading-spinner { animation-duration: 2s; }
}

.load-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  height: 20rem;
  padding: 0 1.5rem;
  color: var(--color-font-2);
  text-align: center;
}

.load-error-title {
  color: var(--color-error, #bf616a);
  font-weight: 600;
}

.load-error-detail {
  max-width: 40rem;
  font-size: 0.8rem;
  color: var(--color-font-3);
  word-break: break-word;
}

.status-bar {
  height: 2rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 0.75rem;
  font-size: 0.75rem;
  color: var(--color-font-2);
  background-color: var(--color-panel-bg);
  border-top: 1px solid var(--color-border);
  flex-shrink: 0;
}

.selected-info {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

/* 修复 B23：SFTP 连接状态指示器 */
.sftp-status {
  padding: 0 0.35rem;
  border-radius: 0;
  font-size: 0.7rem;
}
.sftp-status.connecting { color: var(--color-yellow); }
.sftp-status.connected { color: var(--color-green); }
.sftp-status.failed { color: var(--color-red); }

.dialog-overlay {
  position: fixed;
  inset: 0;
  background-color: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.dialog {
  background-color: var(--color-surface);
  border-radius: 0;
  width: 26rem;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
  border: 1px solid var(--color-border);
}

.dialog-header {
  padding: 1rem;
  border-bottom: 1px solid var(--color-border);
  font-weight: bold;
  display: flex;
  justify-content: space-between;
  align-items: center;
  color: var(--color-font-1);
}

.close-btn {
  background: none;
  border: none;
  font-size: 1.25rem;
  cursor: pointer;
  color: var(--color-font-3);
}

.dialog-body {
  padding: 1rem;
}

.dialog-body input {
  width: 100%;
  padding: 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: 0;
  background-color: var(--color-input-bg);
  color: var(--color-font-1);
}

.dialog-footer {
  padding: 0.75rem 1rem;
  border-top: 1px solid var(--color-border);
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}

.dialog-footer button {
  padding: 0.35rem 0.75rem;
  border-radius: 0;
  cursor: pointer;
}

.dialog-footer .sucess {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

/* 新建文件夹对话框遮罩淡入淡出 */
.finder-dialog-enter-active,
.finder-dialog-leave-active {
  transition: opacity 0.2s ease;
}

.finder-dialog-enter-from,
.finder-dialog-leave-to {
  opacity: 0;
}

/* 对话框内容缩放上浮 */
.finder-dialog-content-enter-active {
  transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.2s ease;
}

.finder-dialog-content-enter-from {
  opacity: 0;
  transform: scale(0.92) translateY(1rem);
}
</style>
