import './style.css'
import createGhostscript from 'ghostscript-wasm-esm'
import wasmUrl from 'ghostscript-wasm-esm/gs.wasm?url'

type GhostscriptModule = {
  FS: {
    writeFile(path: string, data: Uint8Array): void
    readFile(path: string, options?: { encoding?: 'utf8' }): Uint8Array | string
    unlink(path: string): void
  }
  callMain(args: string[]): number
}

type CoverageRecord = {
  page: number
  c: number
  m: number
  y: number
  k: number
  isColor: boolean
}

type AnalysisResult = {
  pdfPages: number
  totalPages: number
  colorPages: CoverageRecord[]
  records: CoverageRecord[]
  raw: string
  pageScope: string
}

const app = document.querySelector<HTMLDivElement>('#app')

if (!app) {
  throw new Error('App root not found')
}

app.innerHTML = `
  <main class="shell">
    <section class="workspace" aria-labelledby="app-title">
      <div class="intro">
        <p class="eyebrow">CMYK ink coverage</p>
        <h1 id="app-title">PDF 彩页统计</h1>
        <p class="lede">本地分析 PDF 每页 C/M/Y/K 覆盖率，按 Ghostscript inkcov 逻辑统计需要彩色打印的页面。</p>
      </div>

      <form class="panel" id="analyzer-form">
        <label class="drop-zone" id="drop-zone">
          <input id="pdf-input" type="file" accept="application/pdf,.pdf" />
          <span class="drop-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 3v12m0-12 4 4m-4-4-4 4M5 15v4h14v-4"/></svg>
          </span>
          <span class="drop-title" id="file-title">选择或拖入 PDF</span>
          <span class="drop-meta" id="file-meta">文件只在浏览器内处理，不上传到服务器</span>
        </label>

        <div class="controls">
          <label class="field">
            <span>彩色阈值</span>
            <input id="threshold-input" type="number" min="0" max="1" step="0.0001" value="0.0001" />
          </label>
          <label class="field">
            <span>页码范围</span>
            <input id="page-range-input" type="text" inputmode="numeric" placeholder="全部，或 1-3,8,10-12" />
          </label>
          <button id="analyze-button" class="primary-button" type="submit" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 13 5 5L20 7"/></svg>
            <span>开始统计</span>
          </button>
        </div>

        <div class="status-line" id="status-line" role="status">等待 PDF 文件</div>
      </form>
    </section>

    <section class="results" id="results" hidden>
      <div class="summary-grid">
        <div class="metric">
          <span>统计页数</span>
          <strong id="total-pages">0</strong>
        </div>
        <div class="metric color">
          <span>彩色页</span>
          <strong id="color-count">0</strong>
        </div>
        <div class="metric">
          <span>黑白页</span>
          <strong id="bw-count">0</strong>
        </div>
      </div>

      <div class="output">
        <div class="output-header">
          <h2>彩页页码</h2>
          <button id="copy-button" class="icon-button" type="button" title="复制彩页页码">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 8h11v11H8z"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>
          </button>
        </div>
        <p class="page-list" id="page-list">(none)</p>
      </div>

      <div class="output table-wrap">
        <div class="output-header">
          <h2>CMYK 覆盖率明细</h2>
          <button id="download-button" class="icon-button" type="button" title="下载 CSV">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M5 21h14"/></svg>
          </button>
        </div>
        <table>
          <thead>
            <tr>
              <th>页码</th>
              <th>C</th>
              <th>M</th>
              <th>Y</th>
              <th>K</th>
              <th>判定</th>
            </tr>
          </thead>
          <tbody id="coverage-body"></tbody>
        </table>
      </div>
    </section>
  </main>
`

const form = document.querySelector<HTMLFormElement>('#analyzer-form')!
const dropZone = document.querySelector<HTMLLabelElement>('#drop-zone')!
const fileInput = document.querySelector<HTMLInputElement>('#pdf-input')!
const fileTitle = document.querySelector<HTMLSpanElement>('#file-title')!
const fileMeta = document.querySelector<HTMLSpanElement>('#file-meta')!
const thresholdInput = document.querySelector<HTMLInputElement>('#threshold-input')!
const pageRangeInput = document.querySelector<HTMLInputElement>('#page-range-input')!
const analyzeButton = document.querySelector<HTMLButtonElement>('#analyze-button')!
const statusLine = document.querySelector<HTMLDivElement>('#status-line')!
const results = document.querySelector<HTMLElement>('#results')!
const totalPages = document.querySelector<HTMLElement>('#total-pages')!
const colorCount = document.querySelector<HTMLElement>('#color-count')!
const bwCount = document.querySelector<HTMLElement>('#bw-count')!
const pageList = document.querySelector<HTMLElement>('#page-list')!
const coverageBody = document.querySelector<HTMLTableSectionElement>('#coverage-body')!
const copyButton = document.querySelector<HTMLButtonElement>('#copy-button')!
const downloadButton = document.querySelector<HTMLButtonElement>('#download-button')!

let selectedFile: File | null = null
let latestResult: AnalysisResult | null = null

fileInput.addEventListener('change', () => {
  setFile(fileInput.files?.[0] ?? null)
})

for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault()
    dropZone.classList.add('is-dragging')
  })
}

for (const eventName of ['dragleave', 'drop']) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault()
    dropZone.classList.remove('is-dragging')
  })
}

dropZone.addEventListener('drop', (event) => {
  const file = event.dataTransfer?.files?.[0] ?? null
  setFile(file)
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()

  if (!selectedFile) {
    setStatus('请先选择 PDF 文件。', 'error')
    return
  }

  const threshold = Number(thresholdInput.value)
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    setStatus('阈值需要在 0 到 1 之间。', 'error')
    return
  }

  try {
    validatePageRangeSyntax(pageRangeInput.value)
  } catch (error) {
    const message = error instanceof Error ? error.message : '页码范围格式无效。'
    setStatus(message, 'error')
    return
  }

  await analyze(selectedFile, threshold, pageRangeInput.value)
})

copyButton.addEventListener('click', async () => {
  if (!latestResult) return

  const text = latestResult.colorPages.map((record) => record.page).join(',')
  await navigator.clipboard.writeText(text)
  setStatus('彩页页码已复制。', 'ok')
})

downloadButton.addEventListener('click', () => {
  if (!latestResult || !selectedFile) return

  const rows = [
    ['page', 'C', 'M', 'Y', 'K', 'is_color'],
    ...latestResult.records.map((record) => [
      String(record.page),
      record.c.toFixed(6),
      record.m.toFixed(6),
      record.y.toFixed(6),
      record.k.toFixed(6),
      record.isColor ? 'true' : 'false',
    ]),
  ]
  const blob = new Blob([rows.map((row) => row.join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `${selectedFile.name.replace(/\.pdf$/i, '')}-inkcov.csv`
  link.click()
  URL.revokeObjectURL(link.href)
})

function setFile(file: File | null) {
  if (!file) return

  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    setStatus('请选择 PDF 文件。', 'error')
    return
  }

  selectedFile = file
  latestResult = null
  results.hidden = true
  analyzeButton.disabled = false
  fileTitle.textContent = file.name
  fileMeta.textContent = `${formatBytes(file.size)} · 就绪`
  setStatus('准备开始统计。', 'idle')
}

async function analyze(file: File, threshold: number, pageRange: string) {
  setBusy(true)
  setStatus('正在加载 Ghostscript WASM...', 'busy')

  try {
    const outputLines: string[] = []
    const errorLines: string[] = []
    const gs = (await createGhostscript({
      locateFile: (path: string) => (path.endsWith('.wasm') ? wasmUrl : path),
      print: (line: string) => outputLines.push(line),
      printErr: (line: string) => errorLines.push(line),
    })) as GhostscriptModule

    setStatus('正在计算每页 CMYK 覆盖率...', 'busy')
    gs.FS.writeFile('/input.pdf', new Uint8Array(await file.arrayBuffer()))

    const exitCode = gs.callMain([
      '-q',
      '-dNOPAUSE',
      '-dBATCH',
      '-sDEVICE=inkcov',
      '-o',
      '/inkcov.txt',
      '/input.pdf',
    ])

    if (exitCode !== 0) {
      throw new Error(errorLines.at(-1) || `Ghostscript 退出码 ${exitCode}`)
    }

    const rawOutput = readOutput(gs, outputLines)
    const parsed = parseInkCoverage(rawOutput, threshold, pageRange)
    latestResult = parsed
    renderResult(parsed)
    setStatus(`完成：${parsed.pageScope} 中 ${parsed.colorPages.length} / ${parsed.totalPages} 页需要彩色打印。`, 'ok')

    safeUnlink(gs, '/input.pdf')
    safeUnlink(gs, '/inkcov.txt')
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误'
    setStatus(message, 'error')
  } finally {
    setBusy(false)
  }
}

function readOutput(gs: GhostscriptModule, fallbackLines: string[]) {
  try {
    const output = gs.FS.readFile('/inkcov.txt', { encoding: 'utf8' })
    return typeof output === 'string' ? output : new TextDecoder().decode(output)
  } catch {
    return fallbackLines.join('\n')
  }
}

function parseInkCoverage(raw: string, threshold: number, pageRange: string): AnalysisResult {
  const allRecords: CoverageRecord[] = []
  const linePattern = /^\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+CMYK\b/

  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(linePattern)
    if (!match) continue

    const c = Number(match[1])
    const m = Number(match[2])
    const y = Number(match[3])
    const k = Number(match[4])
    const page = allRecords.length + 1

    allRecords.push({
      page,
      c,
      m,
      y,
      k,
      isColor: c > threshold || m > threshold || y > threshold,
    })
  }

  if (allRecords.length === 0) {
    throw new Error('没有读到 CMYK 覆盖率记录，请确认这是有效 PDF。')
  }

  const pageSelection = parsePageSelection(pageRange, allRecords.length)
  const records = pageSelection ? allRecords.filter((record) => pageSelection.pages.has(record.page)) : allRecords

  if (records.length === 0) {
    throw new Error('页码范围内没有可统计的页面。')
  }

  return {
    pdfPages: allRecords.length,
    totalPages: records.length,
    colorPages: records.filter((record) => record.isColor),
    records,
    raw,
    pageScope: pageSelection?.label ?? `全部 ${allRecords.length} 页`,
  }
}

function renderResult(result: AnalysisResult) {
  const colorPages = result.colorPages.map((record) => record.page)

  totalPages.textContent = String(result.totalPages)
  colorCount.textContent = String(colorPages.length)
  bwCount.textContent = String(result.totalPages - colorPages.length)
  pageList.textContent = colorPages.length > 0 ? colorPages.join(',') : '(none)'
  coverageBody.innerHTML = result.records
    .map(
      (record) => `
        <tr class="${record.isColor ? 'color-row' : ''}">
          <td>${record.page}</td>
          <td>${record.c.toFixed(6)}</td>
          <td>${record.m.toFixed(6)}</td>
          <td>${record.y.toFixed(6)}</td>
          <td>${record.k.toFixed(6)}</td>
          <td>${record.isColor ? '彩色' : '黑白'}</td>
        </tr>
      `,
    )
    .join('')
  results.hidden = false
}

function setBusy(isBusy: boolean) {
  analyzeButton.disabled = isBusy || !selectedFile
  thresholdInput.disabled = isBusy
  pageRangeInput.disabled = isBusy
  fileInput.disabled = isBusy
  analyzeButton.classList.toggle('is-busy', isBusy)
}

function validatePageRangeSyntax(value: string) {
  const trimmed = normalizePageRange(value)
  if (!trimmed) return

  for (const segment of trimmed.split(',')) {
    if (!/^\d+(-\d+)?$/.test(segment)) {
      throw new Error('页码范围格式应类似 1-3,8,10-12。')
    }
  }
}

function parsePageSelection(value: string, totalPagesInPdf: number) {
  const normalized = normalizePageRange(value)
  if (!normalized) return null

  const pages = new Set<number>()
  const parts = normalized.split(',')

  for (const part of parts) {
    const [startText, endText] = part.split('-')
    const start = Number(startText)
    const end = endText ? Number(endText) : start

    if (start < 1 || end < 1 || start > end) {
      throw new Error('页码范围需要从小到大填写，且页码从 1 开始。')
    }

    if (end > totalPagesInPdf) {
      throw new Error(`页码范围超出 PDF 总页数：当前 PDF 共 ${totalPagesInPdf} 页。`)
    }

    for (let page = start; page <= end; page += 1) {
      pages.add(page)
    }
  }

  return {
    pages,
    label: `选中 ${pages.size} / ${totalPagesInPdf} 页`,
  }
}

function normalizePageRange(value: string) {
  return value.replace(/[，、]/g, ',').replace(/\s+/g, '').replace(/,+/g, ',').replace(/^,|,$/g, '')
}

function setStatus(message: string, tone: 'idle' | 'busy' | 'ok' | 'error') {
  statusLine.textContent = message
  statusLine.dataset.tone = tone
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024

  for (const unit of units) {
    if (value < 1024) {
      return `${value.toFixed(value >= 10 ? 1 : 2)} ${unit}`
    }
    value /= 1024
  }

  return `${value.toFixed(1)} TB`
}

function safeUnlink(gs: GhostscriptModule, path: string) {
  try {
    gs.FS.unlink(path)
  } catch {
    // Best effort cleanup inside the in-memory filesystem.
  }
}
