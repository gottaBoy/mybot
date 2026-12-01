import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
assert.equal(process.env.QUESTION_DISPATCH_FINAL_BUILD_READY, '1')

const root = path.resolve(new URL('../..', import.meta.url).pathname)
const backendPort = 4195
const frontendPort = 5195
const backend = `http://127.0.0.1:${backendPort}`
const origin = `http://127.0.0.1:${frontendPort}`
const token = 'question-dispatch-v1-owned-browser'
const evidence = path.resolve(process.env.QUESTION_DISPATCH_EVIDENCE_DIR ??
  'frontend/evidence/question-dispatch-2026-11-30/final')
const buildHash = process.env.QUESTION_DISPATCH_BUILD_HASH
const playwrightPath = process.env.PLAYWRIGHT_MODULE ??
  '/tmp/mybot-browser-tools/node_modules/playwright/index.mjs'
const { chromium } = await import(pathToFileURL(playwrightPath).href)
const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const report = {
  generatedAt: new Date().toISOString(), status: 'running', acceptanceComplete: false,
  checks: [], geometry: [], screenshots: [], requests: [], responses: [], browserErrors: [],
  expectedBrowserErrors: [], receipts: [],
  externalHttp: [], retainedFailures: [], services: { backendPort, frontendPort },
}
const check = (name) => { report.checks.push(name); console.log(`PASS ${name}`) }
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const portClosed = (port, host = '127.0.0.1') => new Promise((resolve) => {
  const socket = net.createConnection({ host, port })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => { socket.destroy(); resolve(error.code === 'ECONNREFUSED') })
  socket.setTimeout(300, () => { socket.destroy(); resolve(false) })
})
const waitClosed = async (port) => {
  for (let index = 0; index < 40; index += 1) {
    if (await portClosed(port)) return true
    await wait(100)
  }
  return false
}
const filesUnder = async (directory) => {
  const values = await readdir(directory, { withFileTypes: true })
  const result = []
  for (const value of values) {
    const file = path.join(directory, value.name)
    result.push(...(value.isDirectory() ? await filesUnder(file) : [file]))
  }
  return result.sort()
}
const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch { return false }
}

let child
let cleaned = false
let browser
let context
let page
let tempRoot
let output = ''
let failure
let evidenceCreated = false

const hashes = async () => {
  const result = {}
  result.verifierHashes = {
    'frontend/scripts/verify-question-dispatch.mjs':
      sha256(await readFile(path.join(root, 'frontend/scripts/verify-question-dispatch.mjs'))),
    'tests/question_dispatch_browser_server.py':
      sha256(await readFile(path.join(root, 'tests/question_dispatch_browser_server.py'))),
  }
  result.sourceHashes = {}
  for (const directory of ['workbench', 'frontend/src']) {
    for (const file of await filesUnder(path.join(root, directory))) {
      if (/\.(?:py|ts|tsx)$/.test(file))
        result.sourceHashes[path.relative(root, file)] = sha256(await readFile(file))
    }
  }
  result.buildHashes = {}
  for (const file of await filesUnder(path.join(root, 'frontend/dist'))) {
    if (!file.endsWith('.map'))
      result.buildHashes[path.relative(root, file)] = sha256(await readFile(file))
  }
  return result
}
const captureHashes = async () => {
  Object.assign(report, await hashes())
  report.buildIndexHash = report.buildHashes['frontend/dist/index.html']
  assert.equal(report.buildIndexHash, buildHash)
}

const stopChild = async () => {
  if (!child) return
  if (child.exitCode === null && alive(child.pid)) {
    process.kill(-child.pid, 'SIGTERM')
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), wait(3000)])
    if (alive(child.pid)) {
      process.kill(-child.pid, 'SIGKILL')
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), wait(2000)])
    }
  }
  assert.equal(alive(child.pid), false)
  assert.equal(await waitClosed(backendPort), true)
  assert.equal(await waitClosed(frontendPort), true)
  report.services.exits ??= []
  report.services.exits.push({ pid: child.pid, exited: true, backendClosed: true, frontendClosed: true })
  child = undefined
  cleaned = true
}

const startChild = async (mode) => {
  assert.equal(await portClosed(backendPort), true, 'Refuse occupied backend fixture port')
  assert.equal(await portClosed(frontendPort), true, 'Refuse occupied frontend fixture port')
  child = spawn(path.join(root, '.venv/bin/python'), [
    'tests/question_dispatch_browser_server.py', tempRoot, String(backendPort), mode,
  ], { cwd: root, env: { ...process.env, PYTHONPATH: root }, detached: true,
    stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (value) => { output += value.toString() })
  child.stderr.on('data', (value) => { output += value.toString() })
  for (let index = 0; index < 180; index++) {
    if (child.exitCode !== null) throw new Error(`Fixture exited: ${output}`)
    try {
      if ((await fetch(`${origin}/healthz`)).ok) return
    } catch {}
    await wait(100)
  }
  throw new Error(`Fixture did not become ready: ${output}`)
}

const api = async (pathname, body, expected = 200) => {
  const result = await page.evaluate(async ({ pathname, body }) => {
    const response = await fetch(`/api${pathname}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Workbench-Request': '1' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }, { pathname, body })
  assert.equal(result.status, expected, JSON.stringify(result.body))
  return result.body
}
const fixture = async (pathname = '/fixture/status', body) => {
  const result = await page.evaluate(async ({ pathname, body }) => {
    const response = await fetch(pathname, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }, { pathname, body })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  return result.body
}
const waitRun = async (runId) => {
  let detail
  for (let index = 0; index < 240; index++) {
    detail = await api(`/runs/${runId}`)
    if (['succeeded', 'failed', 'canceled'].includes(detail.run.status)) return detail
    await wait(50)
  }
  throw new Error(`Run did not finish: ${JSON.stringify(detail)}`)
}
const immutableRunLedger = (detail) => JSON.stringify(Object.fromEntries(
  ['run', 'task', 'project', 'agents', 'calls', 'artifacts', 'events', 'execution', 'question_dispatch', 'harness']
    .map((key) => [key, detail[key]]),
))
const screenshot = async (name) => {
  const file = `${name}.png`
  await page.screenshot({ path: path.join(evidence, file), fullPage: false })
  const data = await readFile(path.join(evidence, file))
  report.screenshots.push({
    file, sha256: sha256(data), width: data.readUInt32BE(16), height: data.readUInt32BE(20),
  })
}
const attachPage = (value) => {
  value.setDefaultTimeout(20000)
  value.on('dialog', (dialog) => dialog.accept())
  value.on('pageerror', (error) => report.browserErrors.push({ type: 'pageerror', message: error.message }))
  value.on('console', (message) => {
    if (message.type() !== 'error') return
    const record = { type: 'console', message: message.text() }
    if (/ERR_FAILED|status of (?:401|403|404|409)|(?:401|403|404|409) \(/i.test(record.message))
      report.expectedBrowserErrors.push(record)
    else report.browserErrors.push(record)
  })
}
const openTask = async (id, request, marker = 'taskQuestionDispatchRequest') => {
  await page.goto(`${origin}/#task/${id}${request ? `?${marker}=${request}` : ''}`)
  await page.getByTestId('task-workspace').waitFor()
}
const groupPanel = () => page.getByTestId('question-dispatch-group')
const answerDialog = () => page.getByTestId('question-dispatch-dialog')
const preparedUI = async () => {
  await answerDialog().getByText(/Prepared; no model called|已准备，尚未调用模型/).waitFor()
  assert.equal(await answerDialog().getByRole('checkbox').isChecked(), false)
}
const postCount = () => report.requests.filter((item) => item.method === 'POST').length
const losePost = async (pathname) => {
  let finish, reject, count = 0
  const receipt = new Promise((resolve, fail) => { finish = resolve; reject = fail })
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    count++
    try {
      const response = await route.fetch()
      const body = await response.json()
      assert.equal(response.ok(), true, JSON.stringify(body))
      await route.abort('failed')
      finish(body)
    } catch (error) { reject(error); await route.abort('failed').catch(() => {}) }
  }
  await page.route(`**/api${pathname}`, handler)
  return { receipt, count: () => count, stop: () => page.unroute(`**/api${pathname}`, handler) }
}
const reconcile404 = async (taskId, requestId, key = 'taskQuestionDispatchRequest') => {
  const dismissal = key === 'taskQuestionDispatchDismissRequest'
  const pathname = `/api/tasks/${taskId}/${dismissal ? 'dispatch-question-dismissals' : 'question-dispatches'}/${requestId}`
  const handler = (route) => route.fulfill({
    status: 404, contentType: 'application/json', body: JSON.stringify({ detail: { code: 'owned_expected_404' } }),
  })
  await page.route(`**${pathname}`, handler)
  const before = postCount()
  await page.reload()
  const surface = dismissal ? page.getByTestId('question-dismiss-dialog') : answerDialog()
  await surface.getByText(/404/).waitFor()
  assert.equal(markerValue(key), requestId)
  await surface.getByRole('button', { name: /Check original|核对原/ }).click()
  await surface.getByText(/404/).waitFor()
  assert.equal(postCount(), before)
  await page.unroute(`**${pathname}`, handler)
  await surface.getByRole('button', { name: /Check original|核对原/ }).click()
}
const markerValue = (key) => {
  const hash = new URL(page.url()).hash
  return new URLSearchParams(hash.split('?')[1] ?? '').get(key)
}
const loseHeldAction = async (pathname) => {
  await fixture('/fixture/hold-action', { path: pathname })
  let count = 0
  let resolveReceipt, rejectReceipt
  const receipt = new Promise((resolve, reject) => { resolveReceipt = resolve; rejectReceipt = reject })
  receipt.catch(() => {})
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    count++
    const original = route.fetch({ timeout: 60000 })
    original.then(async (response) => {
      const body = await response.json()
      assert.equal(response.ok(), true, JSON.stringify(body))
      resolveReceipt(body)
    }).catch(rejectReceipt)
    for (let index = 0; index < 100; index++) {
      if ((await fixture()).action_gate.started) {
        await route.abort('failed')
        return
      }
      await wait(20)
    }
    throw new Error('The original action did not reach the fixture hold gate')
  }
  const pattern = `**${pathname}`
  await page.route(pattern, handler)
  return {
    receipt, count: () => count,
    release: async () => {
      await fixture('/fixture/release-action', { path: pathname })
      const body = await receipt
      await page.unroute(pattern, handler)
      return body
    },
  }
}
const waitUnknownAction = async (requestId) => {
  await answerDialog().getByRole('button', { name: /Check original worker clarification request|核对原 Worker 问答请求/ }).waitFor()
  assert.equal(markerValue('taskQuestionDispatchActionRequest'), requestId)
  const execute = answerDialog().getByRole('button', { name: /Execute worker clarification|执行 Worker 问答/ })
  assert.equal(await execute.count(), 0, 'Unknown action must not expose Execute')
  const discard = answerDialog().getByRole('button', { name: /Discard preparation|放弃准备/ })
  assert.equal(await discard.count(), 0, 'Unknown action must not expose Discard')
}
const reconcileKnownAction = async (taskId, requestId, expectedState) => {
  const checkButton = answerDialog().getByRole('button', { name: /Check original worker clarification request|核对原 Worker 问答请求/ })
  await checkButton.click()
  await page.waitForFunction(() => !location.hash.includes('taskQuestionDispatchActionRequest='))
  assert.equal(markerValue('taskQuestionDispatchActionRequest'), null)
  const exact = await api(`/tasks/${taskId}/question-dispatches/${requestId}`)
  assert.equal(exact.state, expectedState)
}
const fillInitial = async (alphaModel, betaModel) => {
  const dialog = answerDialog()
  await dialog.waitFor()
  const titles = ['Alpha worker', 'Beta worker']
  const objectives = [
    'OBJECTIVE_ALPHA: inspect alpha only and preserve every unknown. 明确证据和未知。',
    'OBJECTIVE_BETA: inspect beta only and preserve every unknown. 独立判断资料。',
  ]
  const models = [alphaModel, betaModel]
  const files = ['alpha.md', 'beta.md']
  for (let index = 0; index < 2; index++) {
    await dialog.getByLabel(/^(Key|键)$/).nth(index).fill(index === 0 ? 'alpha' : 'beta')
    await dialog.getByLabel(/^(Title|标题)$/).nth(index).fill(titles[index])
    await dialog.getByLabel(/^(Objective|目标)$/).nth(index).fill(objectives[index])
    await dialog.getByRole('combobox').nth(index).click()
    await page.getByRole('option', { name: `${models[index].name} · ${models[index].model}`, exact: true }).click()
    await dialog.getByRole('checkbox', { name: files[index], exact: true }).nth(index).check()
  }
  await dialog.getByRole('spinbutton', { name: /Output token limit|输出 Token 上限/ }).fill('512')
  await dialog.getByRole('spinbutton', { name: /Call timeout|单次调用时限/ }).fill('30')
  await dialog.getByRole('spinbutton', { name: /This Run timeout|本轮时限/ }).fill('2')
}
const reviewUI = () => answerDialog().getByRole('button', { name: /Review worker clarification context|核对 Worker 问答资料/ }).click()
const prepareUI = async () => {
  await answerDialog().getByRole('checkbox').check()
  await answerDialog().getByRole('button', { name: /Prepare worker clarification|准备 Worker 问答/ }).click()
  await preparedUI()
  return markerValue('taskQuestionDispatchRequest')
}
const executeUI = async () => {
  await answerDialog().getByRole('checkbox').check()
  await answerDialog().getByRole('button', { name: /Execute worker clarification|执行 Worker 问答/ }).click()
}
const configureInitialDispatchUI = async (task, alphaModel, betaModel) => {
  await openTask(task.id)
  await page.reload()
  await page.getByTestId('task-workspace').waitFor()
  await page.getByRole('button', { name: /Dispatch two workers with clarification|派发两个可提问 Worker/ }).click()
  await fillInitial(alphaModel, betaModel)
  const dialog = answerDialog()
  await reviewUI()
  await dialog.getByTestId('question-dispatch-candidate-facts').waitFor()
  assert.equal((await fixture()).request_count, 0)
  await screenshot('initial-ui-preview-1440-neutral-light')
  const lost = await losePost(`/tasks/${task.id}/question-dispatches/prepare`)
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: /Prepare worker clarification|准备 Worker 问答/ }).click()
  const saved = await lost.receipt
  await lost.stop()
  const requestId = markerValue('taskQuestionDispatchRequest')
  assert.equal(requestId, saved.request_id)
  await reconcile404(task.id, requestId)
  await preparedUI()
  await page.reload()
  await preparedUI()
  assert.equal((await fixture()).request_count, 0)
  report.receipts.push({ kind: 'initial-prepare-loss', requestId, posts: lost.count(), candidate: saved.candidate_hash })
  await executeUI()
  return { requestId }
}
const createTask = (project, title) => api('/tasks', {
  project_id: project.id, title, goal: 'Read explicitly selected evidence only.',
  acceptance: 'Two exact reports require human review.', files: ['alpha.md', 'beta.md', 'excluded.md'],
}, 201)
const configFor = (alpha, beta = alpha) => ({
  workers: [
    { key: 'alpha', title: 'Alpha worker', objective: 'OBJECTIVE_ALPHA: inspect alpha only.',
      model_id: alpha.id, files: ['alpha.md'] },
    { key: 'beta', title: 'Beta worker', objective: 'OBJECTIVE_BETA: inspect beta only.',
      model_id: beta.id, files: ['beta.md'] },
  ],
  parallel: 2, max_output_tokens: 512, call_timeout_seconds: 30, minutes: 2,
})
const setupInitial = async (task, config, id, execute = true) => {
  const path = `/tasks/${task.id}/question-dispatches`
  const candidate = await api(path + '/preview', config)
  const job = await api(path + '/prepare', { ...config, request_id: id, preview_hash: candidate.candidate_hash })
  if (!execute) return { job }
  const applied = await api(path + `/${id}/execute`, { candidate_hash: job.candidate_hash, consent: true })
  const detail = await waitRun(applied.run_id)
  return { job, detail, group: await api(`/tasks/${task.id}/question-dispatch-groups/${id}`) }
}
const setupPlan = async (parent, items, requestId) => {
  const base = `/tasks/${parent.id}/plan`
  const preview = await api(base + '/preview', { items })
  const receipt = await api(base, {
    items, request_id: requestId, preview_hash: preview.preview_hash, consent: true,
  })
  return receipt.result.plan.items.map((item) => item.task)
}
const themeReady = async (style, mode, width) => {
  await page.evaluate(({ style, mode, width }) => {
    localStorage.setItem('mybot.style', style)
    localStorage.setItem('mybot.mode', mode)
    localStorage.setItem('mybot.locale', width === 390 ? 'zh' : 'en')
  }, { style, mode, width })
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
  await page.reload()
  await page.locator(`.wb-theme[data-style="${style}"][data-mode="${mode}"]`).waitFor()
  await page.waitForFunction((width) => document.documentElement.lang === (width === 390 ? 'zh-CN' : 'en'), width)
}
const geometry = async (surface, target, style, mode, width) => {
  let selector
  if (surface === 'group') {
    await openTask(target.task)
    await groupPanel().getByText(/Both reports accepted|两份报告已接受/).waitFor()
    selector = '[data-testid="question-dispatch-group"]'
  } else if (surface.endsWith('dialog')) {
    await openTask(target.task, target.request)
    await preparedUI()
    selector = '[data-testid="question-dispatch-dialog"]'
  } else {
    await page.goto(`${origin}/#run/${target.run}`)
    await page.getByTestId('run-execution').waitFor()
    const execution = page.getByTestId('run-execution')
    if (!(await execution.evaluate((node) => node.open))) await execution.locator('summary').click()
    await page.getByTestId('question-dispatch-run-facts').waitFor()
    selector = '[data-testid="question-dispatch-run-facts"]'
  }
  const summaries = page.locator(selector).locator('[data-testid="question-dispatch-candidate-facts"] details > summary')
  for (const summary of await summaries.all())
    if (!(await summary.evaluate((node) => node.parentElement.open))) await summary.click()
  const facts = await page.locator(selector).innerText()
  assert.match(facts, /Alpha worker|Beta worker/)
  if (surface === 'answer-dialog' || surface === 'answer-run')
    assert.match(facts, /ADR0043_HUMAN_ANSWER/)
  const value = await page.evaluate((selector) => {
    const node = document.querySelector(selector)
    const root = document.querySelector('.wb-theme')
    const theme = getComputedStyle(root)
    const box = node.getBoundingClientRect()
    const overflow = []
    for (const item of node.querySelectorAll('*')) {
      const computed = getComputedStyle(item)
      const rect = item.getBoundingClientRect()
      if (computed.display === 'none' || computed.visibility === 'hidden' || !rect.width) continue
      if (rect.left < -1 || rect.right > innerWidth + 1)
        overflow.push({ tag: item.tagName, text: item.textContent?.slice(0, 70), left: rect.left, right: rect.right })
    }
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const text = walker.currentNode
      if (!text.textContent.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(text)
      for (const rect of range.getClientRects()) {
        if (rect.width && (rect.left < -1 || rect.right > innerWidth + 1))
          overflow.push({ text: text.textContent.slice(0, 70), left: rect.left, right: rect.right })
      }
    }
    return {
      style: root.dataset.style, mode: root.dataset.mode, colorScheme: theme.colorScheme,
      locale: document.documentElement.lang, viewportWidth: innerWidth, viewportHeight: innerHeight,
      documentWidth: document.documentElement.scrollWidth,
      box: { left: box.left, top: box.top, width: box.width, height: box.height }, overflow,
      font: getComputedStyle(node).fontFamily, color: getComputedStyle(node).color,
      radius: getComputedStyle(node).getPropertyValue('--radius-container').trim(),
      surfaceToken: getComputedStyle(node).getPropertyValue('--color-background-surface').trim(),
      textToken: getComputedStyle(node).getPropertyValue('--color-text-primary').trim(),
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    }
  }, selector)
  assert.equal(value.style, style)
  assert.equal(value.mode, mode)
  assert.equal(value.colorScheme, mode)
  assert.equal(value.locale, width === 390 ? 'zh-CN' : 'en')
  assert.equal(value.reducedMotion, true)
  assert.ok(value.documentWidth <= width + 1, JSON.stringify(value))
  assert.deepEqual(value.overflow, [], JSON.stringify(value))
  assert.ok(value.font && value.radius && value.surfaceToken)
  report.geometry.push({ surface, style, mode, width, facts, ...value })
  const landmarks = page.locator(selector).locator('[data-worker-key], [data-testid="dispatch-frozen-answer"]')
  if (await landmarks.count()) {
    for (let index = 0; index < await landmarks.count(); index++) {
      const landmark = landmarks.nth(index)
      await landmark.scrollIntoViewIfNeeded()
      await screenshot(`${surface}-${style}-${mode}-${width}-facts-${index}`)
    }
  } else await page.locator(selector).scrollIntoViewIfNeeded()
  await screenshot(`${surface}-${style}-${mode}-${width}`)
}

try {
  await mkdir(evidence, { recursive: false })
  evidenceCreated = true
  report.services.preflight = {
    backendClosed: await portClosed(backendPort), frontendClosed: await portClosed(frontendPort),
    backendIPv6Closed: await portClosed(backendPort, '::1'), frontendIPv6Closed: await portClosed(frontendPort, '::1'),
  }
  assert.equal(report.services.preflight.backendClosed, true)
  assert.equal(report.services.preflight.frontendClosed, true)
  assert.equal(report.services.preflight.backendIPv6Closed, true)
  assert.equal(report.services.preflight.frontendIPv6Closed, true)
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'mybot-question-dispatch.'))
  report.services.temporaryRoot = tempRoot
  await captureHashes()
  await startChild('fresh')
  browser = await chromium.launch({
    headless: true, executablePath: process.env.BROWSER_EXECUTABLE ?? '/usr/bin/google-chrome',
  })
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce',
  })
  context.on('page', attachPage)
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== origin) report.externalHttp.push(url.href)
    if (url.pathname.startsWith('/api/'))
      report.requests.push({ method: request.method(), path: url.pathname,
        body: url.pathname === '/api/auth' ? { token: '[owned fixture token omitted]' } : request.postDataJSON?.(), time: new Date().toISOString() })
  })
  context.on('response', (response) => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/api/')) report.responses.push({
      path: url.pathname, status: response.status(),
    })
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.origin !== origin ? route.abort() : route.continue()
  })
  page = await context.newPage()
  await page.goto(origin)
  await api('/auth', { token })
  await page.evaluate(() => {
    localStorage.setItem('mybot.locale', 'en')
    localStorage.setItem('mybot.style', 'neutral')
    localStorage.setItem('mybot.mode', 'light')
  })
  await page.reload()
  const bootstrap = await api('/bootstrap')
  assert.equal(bootstrap.capabilities.question_dispatch_v1, true)
  const project = await api('/projects', {
    name: 'ADR-0043 browser project', directory: '.', goal: 'Two-worker questions',
    notes: 'Owned local fixture only',
  }, 201)
  const alphaModel = await api('/models', {
    name: 'ADR-0043 Alpha model', kind: 'chat_completions',
    endpoint: `${backend}/owned-model/v1`, model: 'owned-alpha', key_env: '',
  }, 201)
  const betaModel = await api('/models', {
    name: 'ADR-0043 Beta model', kind: 'chat_completions',
    endpoint: `${backend}/owned-model/v1`, model: 'owned-beta', key_env: '',
  }, 201)
  const parentTask = await api('/tasks', {
    project_id: project.id, title: 'ADR-0043 browser question parent',
    goal: 'Review two independent reports', acceptance: 'Both reports human accepted',
    files: ['alpha.md', 'beta.md', 'excluded.md'],
  }, 201)
  const planItems = [
    { key: 'source', title: 'Question source', goal: 'Obtain two exact worker reports',
      acceptance: 'Both reports human accepted', files: ['alpha.md', 'beta.md'], depends_on: [] },
    { key: 'dependent', title: 'Question dependent', goal: 'Run only after source group review',
      acceptance: 'The current two reports are accepted', files: ['alpha.md', 'beta.md'], depends_on: ['source'] },
  ]
  const planPreview = await api(`/tasks/${parentTask.id}/plan/preview`, { items: planItems })
  const planReceipt = await api(`/tasks/${parentTask.id}/plan`, {
    items: planItems, request_id: 'browser-question-plan', preview_hash: planPreview.preview_hash, consent: true,
  })
  const [task, dependentTask] = planReceipt.result.plan.items.map((item) => item.task)
  await api(`/tasks/${task.id}/turns`, {
    request_id: 'browser-unselected-history',
    content: 'ADR0043_UNSELECTED_HISTORY: saved message is not selected for any model request.',
  }, 201)
  await fixture('/fixture/mode', { mode: 'question-question' })
  const dispatchPath = `/tasks/${task.id}/question-dispatches`
  const initialUI = await configureInitialDispatchUI(task, alphaModel, betaModel)
  await answerDialog().waitFor({ state: 'detached' })
  const sourceJob = await api(dispatchPath + `/${initialUI.requestId}`)
  const source = await waitRun(sourceJob.run_id)
  const sourceLedger = immutableRunLedger(source)
  assert.equal(source.run.status, 'succeeded')
  assert.equal(source.run.source_run_id, null)
  assert.equal(source.execution.schema_version, 4)
  assert.equal(source.calls.length, 2)
  assert.equal(source.artifacts.length, 0)
  assert.equal((await fixture()).request_count, 2)
  check('schema4 two-worker fixture executes two isolated initial requests and prepare calls zero models')

  await page.goto(`${origin}/#task/${task.id}`)
  await page.getByTestId('task-workspace').waitFor()
  await groupPanel().waitFor()
  const panelText = await groupPanel().innerText()
  assert.match(panelText, /Alpha worker/)
  assert.match(panelText, /Beta worker/)
  assert.match(panelText, /Needs answer|需要回答|Pending|待回答/)
  await screenshot('group-pending-1440-neutral-light')
  check('actual Task UI renders both workers, both pending questions, and exact group facts')

  await stopChild()
  await startChild('restart')
  await api('/auth', { token })
  await page.reload()
  await groupPanel().waitFor()
  assert.match(await groupPanel().innerText(), /Alpha worker/)
  assert.equal((await fixture()).request_count, 2)
  check('pending questions survive owned backend restart without replay')

  // Separate report/question fixture for stale-answer and known-dismissal
  // coverage. Setup uses API only; the answer and dismissal decisions below
  // are made through the real Task UI.
  const secondaryProject = await api('/projects', {
    name: 'ADR-0043 dismissal project', directory: '.', goal: 'Dismiss stale question',
    notes: 'Owned secondary browser fixture',
  }, 201)
  const secondaryModel = await api('/models', {
    name: 'ADR-0043 dismissal model', kind: 'chat_completions',
    endpoint: `${backend}/owned-model/v1`, model: 'owned-dismissal', key_env: '',
  }, 201)
  const secondaryTask = await api('/tasks', {
    project_id: secondaryProject.id, title: 'ADR-0043 stale question Task',
    goal: 'Verify stale answer is blocked while dismissal remains legal',
    acceptance: 'Dismissal receipt remains readable', files: ['alpha.md', 'beta.md'],
  }, 201)
  const secondaryConfig = {
    workers: [
      { key: 'alpha', title: 'Dismiss alpha', objective: 'OBJECTIVE_ALPHA: inspect alpha only.',
        model_id: secondaryModel.id, files: ['alpha.md'] },
      { key: 'beta', title: 'Dismiss beta', objective: 'OBJECTIVE_BETA: inspect beta only.',
        model_id: secondaryModel.id, files: ['beta.md'] },
    ],
    parallel: 2, max_output_tokens: 512, call_timeout_seconds: 30, minutes: 2,
  }
  await fixture('/fixture/mode', { mode: 'report-question' })
  const secondaryPath = `/tasks/${secondaryTask.id}/question-dispatches`
  const secondaryCandidate = await api(secondaryPath + '/preview', secondaryConfig)
  const secondaryPrepared = await api(secondaryPath + '/prepare', {
    ...secondaryConfig, request_id: 'browser-dismissal-group', preview_hash: secondaryCandidate.candidate_hash,
  })
  const secondaryApplied = await api(secondaryPath + '/browser-dismissal-group/execute', {
    candidate_hash: secondaryPrepared.candidate_hash, consent: true,
  })
  const secondaryRun = await waitRun(secondaryApplied.run_id)
  assert.equal(secondaryRun.run.status, 'succeeded')
  const secondaryState = await api(secondaryPath)
  const staleQuestion = secondaryState.group.workers.find((worker) => worker.question).question
  await fixture('/fixture/drift', { kind: 'model', id: secondaryModel.id })
  await fixture('/fixture/drift', { kind: 'project', id: secondaryProject.id })
  await fixture('/fixture/drift', { kind: 'task', id: secondaryTask.id })
  await page.goto(`${origin}/#task/${secondaryTask.id}`)
  await groupPanel().waitFor()
  const staleAnswer = groupPanel().getByRole('button', { name: /Answer question|回答问题/ }).first()
  await staleAnswer.click()
  await answerDialog().waitFor()
  const reviewStale = answerDialog().getByRole('button', { name: /Review worker clarification context|核对 Worker 问答资料/ })
  await answerDialog().getByText(/unconfirmed|could not|未确认|读取失败/).first().waitFor()
  assert.ok(await reviewStale.count() === 0 || await reviewStale.isDisabled())
  await page.getByRole('button', { name: /^Close$|^关闭$/ }).last().click()
  await groupPanel().getByRole('button', { name: /Dismiss question|放弃问题/ }).first().click()
  const dismissDialog = page.getByTestId('question-dismiss-dialog')
  await dismissDialog.waitFor()
  const lostDismiss = await losePost(`/tasks/${secondaryTask.id}/dispatch-questions/${staleQuestion.id}/dismiss`)
  await dismissDialog.getByRole('checkbox').check()
  await dismissDialog.getByRole('button', { name: /Confirm dismiss question|确认放弃问题/ }).click()
  const lostDismissReceipt = await lostDismiss.receipt
  await lostDismiss.stop()
  assert.equal(markerValue('taskQuestionDispatchDismissRequest'), lostDismissReceipt.request_id)
  await reconcile404(secondaryTask.id, lostDismissReceipt.request_id, 'taskQuestionDispatchDismissRequest')
  await dismissDialog.waitFor({ state: 'detached' })
  const dismissedQuestion = await api(`/tasks/${secondaryTask.id}/dispatch-questions/${staleQuestion.id}`)
  assert.equal(dismissedQuestion.state, 'dismissed')
  const dismissalState = await fixture()
  const dismissalRequestId = dismissalState.dismissals.find((item) => item.question_id === staleQuestion.id).request_id
  const dismissalReceipt = await api(`/tasks/${secondaryTask.id}/dispatch-question-dismissals/${dismissalRequestId}`)
  assert.equal(dismissalReceipt.state, 'applied')
  assert.equal((await fixture()).request_count, 4)
  report.receipts.push({ kind: 'dismiss-loss', requestId: lostDismissReceipt.request_id,
    questionId: staleQuestion.id, posts: lostDismiss.count() })
  check('stale answer is blocked after model/project/task drift while known pending question is dismissed through real UI and receipt remains readable')

  await page.goto(`${origin}/#task/${task.id}`)
  await groupPanel().waitFor()

  const buttons = groupPanel().getByRole('button', { name: /^(Answer question|回答问题)$/ })
  assert.equal(await buttons.count(), 2)

  // Lost execute: action marker is admitted before the POST. Abort before the
  // server sees it, reload while GET still reports prepared, then reconcile
  // only after releasing the captured original POST.
  await buttons.nth(0).click()
  await answerDialog().waitFor()
  await answerDialog().getByLabel(/answer|回答/i).fill('ADR0043_HUMAN_ANSWER_ALPHA: use alpha selected evidence.')
  await answerDialog().getByRole('button', { name: /Review worker clarification context|核对 Worker 问答资料/ }).click()
  await answerDialog().getByRole('checkbox').check()
  await answerDialog().getByRole('button', { name: /Prepare worker clarification|准备 Worker 问答/ }).click()
  await answerDialog().getByText(/Prepared; no model called|已准备，尚未调用模型/).waitFor()
  const preparedAnswerId = markerValue('taskQuestionDispatchRequest')
  assert.ok(preparedAnswerId)
  const executePath = `/api/tasks/${task.id}/question-dispatches/${preparedAnswerId}/execute`
  const heldExecute = await loseHeldAction(executePath)
  await answerDialog().getByRole('checkbox').check()
  await answerDialog().getByRole('button', { name: /Execute worker clarification|执行 Worker 问答/ }).click()
  await waitUnknownAction(preparedAnswerId)
  assert.equal((await api(`/tasks/${task.id}/question-dispatches/${preparedAnswerId}`)).state, 'prepared')
  const heldExecutePosts = postCount()
  await page.reload()
  await answerDialog().waitFor()
  await waitUnknownAction(preparedAnswerId)
  assert.equal(postCount(), heldExecutePosts)
  assert.equal(heldExecute.count(), 1)
  const postsBefore404 = postCount()
  await reconcile404(task.id, preparedAnswerId, 'taskQuestionDispatchActionRequest')
  await waitUnknownAction(preparedAnswerId)
  assert.equal(postCount(), postsBefore404)
  const releasedExecute = await heldExecute.release()
  await reconcileKnownAction(task.id, preparedAnswerId, 'applied')
  const firstAnswerRun = releasedExecute.run_id
  const firstAnswerDetail = await waitRun(firstAnswerRun)
  assert.equal(firstAnswerDetail.run.source_run_id, source.run.id)
  assert.equal(firstAnswerDetail.calls.length, 1)
  assert.equal(firstAnswerDetail.artifacts.length, 1)
  check('lost execute keeps action marker and prepared unknown lock across reload, then settles only by original POST and GET')

  // Lost discard follows the same action-marker path, but settles to discarded
  // and leaves the original question pending with no model call.
  await page.goto(`${origin}/#task/${task.id}`)
  await groupPanel().waitFor()
  await groupPanel().locator('[data-worker-key="beta"]').getByRole('button', { name: /^(Answer question|回答问题)$/ }).click()
  await answerDialog().waitFor()
  await answerDialog().getByLabel(/answer|回答/i).fill('ADR0043_HUMAN_ANSWER_BETA: use beta selected evidence.')
  await answerDialog().getByRole('button', { name: /Review worker clarification context|核对 Worker 问答资料/ }).click()
  await answerDialog().getByRole('checkbox').check()
  await answerDialog().getByRole('button', { name: /Prepare worker clarification|准备 Worker 问答/ }).click()
  await answerDialog().getByText(/Prepared; no model called|已准备，尚未调用模型/).waitFor()
  const preparedDiscardId = markerValue('taskQuestionDispatchRequest')
  assert.ok(preparedDiscardId)
  const discardPath = `/api/tasks/${task.id}/question-dispatches/${preparedDiscardId}/discard`
  const heldDiscard = await loseHeldAction(discardPath)
  await answerDialog().getByRole('button', { name: /Discard preparation|放弃准备/ }).click()
  await page.getByRole('button', { name: /Confirm discard|确认放弃准备/ }).click()
  await waitUnknownAction(preparedDiscardId)
  assert.equal((await api(`/tasks/${task.id}/question-dispatches/${preparedDiscardId}`)).state, 'prepared')
  const heldDiscardPosts = postCount()
  await page.reload()
  await answerDialog().waitFor()
  await waitUnknownAction(preparedDiscardId)
  assert.equal(postCount(), heldDiscardPosts)
  assert.equal(heldDiscard.count(), 1)
  await heldDiscard.release()
  await reconcileKnownAction(task.id, preparedDiscardId, 'discarded')
  check('lost discard keeps action marker and prepared unknown lock across reload, then settles only by original POST and GET without a call')

  // A normal prepared marker is recoverable: reload restores the exact
  // prepared candidate with unchecked consent, then one fresh execute is
  // allowed. This is intentionally separate from the action-marker lock.
  await page.goto(`${origin}/#task/${task.id}`)
  await groupPanel().waitFor()
  await groupPanel().locator('[data-worker-key="beta"]').getByRole('button', { name: /^(Answer question|回答问题)$/ }).click()
  await answerDialog().waitFor()
  await answerDialog().getByLabel(/answer|回答/i).fill('ADR0043_HUMAN_ANSWER_BETA: use beta selected evidence.')
  await answerDialog().getByRole('button', { name: /Review worker clarification context|核对 Worker 问答资料/ }).click()
  await answerDialog().getByRole('checkbox').check()
  await answerDialog().getByRole('button', { name: /Prepare worker clarification|准备 Worker 问答/ }).click()
  await answerDialog().getByText(/Prepared; no model called|已准备，尚未调用模型/).waitFor()
  const ordinaryPreparedId = markerValue('taskQuestionDispatchRequest')
  assert.ok(ordinaryPreparedId)
  await page.reload()
  await answerDialog().waitFor()
  await answerDialog().getByText(/Prepared; no model called|已准备，尚未调用模型/).waitFor()
  assert.equal(markerValue('taskQuestionDispatchRequest'), ordinaryPreparedId)
  assert.equal(markerValue('taskQuestionDispatchActionRequest'), null)
  assert.equal(await answerDialog().getByRole('checkbox').isChecked(), false)
  await answerDialog().getByRole('checkbox').check()
  await answerDialog().getByRole('button', { name: /Execute worker clarification|执行 Worker 问答/ }).click()
  await answerDialog().waitFor({ state: 'detached' })
  await groupPanel().waitFor()
  const secondAnswerJob = await api(`/tasks/${task.id}/question-dispatches/${ordinaryPreparedId}`)
  const secondAnswerDetail = await waitRun(secondAnswerJob.run_id)
  assert.equal(secondAnswerDetail.run.source_run_id, source.run.id)
  assert.equal(secondAnswerDetail.calls.length, 1)
  assert.equal(secondAnswerDetail.artifacts.length, 1)
  const finalStatus = await fixture()
  assert.equal(finalStatus.request_count, 6)
  const finalGroup = await api(`/tasks/${task.id}/question-dispatch-groups/${initialUI.requestId}`)
  assert.equal(finalGroup.all_reports_present, true)
  check('ordinary prepared marker reload restores unchecked consent and permits one fresh answer execute after reconciliation')

  // Review both exact report Runs through the product UI. Each link is a
  // source-specific Run; accepting one must not stand in for the sibling.
  await page.goto(`${origin}/#task/${task.id}`)
  await groupPanel().waitFor()
  const reportHrefs = await groupPanel().getByRole('link', { name: /Open report and review|打开报告与审查/ })
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')).filter(Boolean))
  assert.equal(reportHrefs.length, 2)
  let acceptedCount = 0
  for (const href of reportHrefs) {
    await page.goto(`${origin}/${href}`)
    await page.getByTestId('run-execution').waitFor()
    const execution = page.getByTestId('run-execution')
    if (!(await execution.evaluate((node) => node.open))) await execution.locator('summary').click()
    await page.getByTestId('question-dispatch-run-facts').getByRole('button', { name: /^Open report$|^打开报告$/ }).first().click()
    const accept = page.getByRole('button', { name: /^Accept$|^接受方案$/ }).first()
    const receipt = page.waitForResponse((response) =>
      response.url().endsWith('/decision') && response.request().method() === 'POST' && response.status() === 200)
    await accept.click()
    await receipt
    acceptedCount++
    const gate = (await api(`/tasks/${dependentTask.id}/plan`)).gate
    assert.equal(gate.ready, acceptedCount === 2)
  }
  await page.goto(`${origin}/#task/${task.id}`)
  await groupPanel().waitFor()
  const reviewedGroup = await api(`/tasks/${task.id}/question-dispatch-groups/${initialUI.requestId}`)
  assert.equal(reviewedGroup.all_reports_accepted, true)
  await openTask(dependentTask.id)
  await page.getByText(/Prerequisites satisfied|前置条件已满足/).first().waitFor()
  const dependentEntry = page.getByRole('button', { name: /Dispatch two workers with clarification|派发两个可提问 Worker/ })
  assert.equal(await dependentEntry.isDisabled(), false)
  await dependentEntry.click()
  await fillInitial(alphaModel, betaModel)
  await reviewUI()
  await answerDialog().getByTestId('question-dispatch-candidate-facts').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Discard draft$|^放弃草稿$/ }).click()
  await page.goto(`${origin}/${reportHrefs[0]}`)
  await page.getByTestId('run-execution').waitFor()
  const withdrawExecution = page.getByTestId('run-execution')
  if (!(await withdrawExecution.evaluate((node) => node.open))) await withdrawExecution.locator('summary').click()
  await page.getByTestId('question-dispatch-run-facts').getByRole('button', { name: /^Open report$|^打开报告$/ }).first().click()
  const withdrawReceipt = page.waitForResponse((response) =>
    response.url().endsWith('/decision') && response.request().method() === 'POST' && response.status() === 200)
  await page.getByRole('button', { name: /^Request changes$|^要求修改$/ }).click()
  await withdrawReceipt
  await openTask(dependentTask.id)
  await page.getByText(/Waiting for prerequisite review|等待前置验收|Changes requested|要求修改/).first().waitFor()
  assert.equal(await dependentEntry.isDisabled(), true)
  assert.equal((await api(`/tasks/${dependentTask.id}/plan`)).gate.ready, false)
  await page.goto(`${origin}/${reportHrefs[0]}`)
  await page.getByTestId('run-execution').waitFor()
  const reacceptExecution = page.getByTestId('run-execution')
  if (!(await reacceptExecution.evaluate((node) => node.open))) await reacceptExecution.locator('summary').click()
  await page.getByTestId('question-dispatch-run-facts').getByRole('button', { name: /^Open report$|^打开报告$/ }).first().click()
  const reacceptReceipt = page.waitForResponse((response) =>
    response.url().endsWith('/decision') && response.request().method() === 'POST' && response.status() === 200)
  await page.getByRole('button', { name: /^Accept$|^接受方案$/ }).click()
  await reacceptReceipt
  check('human review accepts both exact report references across the initial and answer Runs')

  check('real prerequisite/dependent gate blocks one accepted report, admits both via UI preview, and blocks again after UI withdrawal')

  const draftTask = await createTask(project, 'Draft and busy navigation')
  await openTask(draftTask.id)
  await page.getByRole('button', { name: /Dispatch two workers with clarification/ }).click()
  await answerDialog().getByLabel('Title', { exact: true }).first().fill('Unsaved owned draft')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Keep editing$/ }).filter({ hasText: 'Keep editing' }).click()
  assert.equal(await answerDialog().getByLabel('Title', { exact: true }).first().inputValue(), 'Unsaved owned draft')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Discard draft$/ }).click()
  await page.getByRole('button', { name: /Dispatch two workers with clarification/ }).click()
  await fillInitial(alphaModel, betaModel)
  let releasePreview, previewSeen
  const previewArrived = new Promise((resolve) => { previewSeen = resolve })
  const previewHold = async (route) => {
    previewSeen()
    await new Promise((resolve) => { releasePreview = resolve })
    await route.continue()
  }
  const previewPattern = `**/api/tasks/${draftTask.id}/question-dispatches/preview`
  await page.route(previewPattern, previewHold)
  await reviewUI()
  await previewArrived
  const busyURL = page.url()
  await page.keyboard.press('Escape')
  await page.evaluate(() => history.back())
  await wait(150)
  assert.equal(page.url(), busyURL)
  assert.equal(await answerDialog().count(), 1)
  releasePreview()
  await answerDialog().getByTestId('question-dispatch-candidate-facts').waitFor()
  await page.unroute(previewPattern, previewHold)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Discard draft$/ }).click()
  check('real dirty Escape/Keep/discard and busy held-preview Escape/back preserve the draft and navigation')

  // A real unfinished background Run causes Bootstrap polling. Hold one
  // response, complete the Run, and ensure late unchanged data keeps consent.
  const backgroundTask = await createTask(project, 'Late poll background')
  const backgroundConfig = configFor(alphaModel, betaModel)
  await fixture('/fixture/delay', { seconds: 9 })
  const backgroundPrepared = await setupInitial(backgroundTask, backgroundConfig, 'browser-background-poll', false)
  const backgroundApplied = await api(`/tasks/${backgroundTask.id}/question-dispatches/browser-background-poll/execute`, {
    candidate_hash: backgroundPrepared.job.candidate_hash, consent: true,
  })
  await openTask(draftTask.id)
  await page.reload()
  await page.getByRole('button', { name: /Dispatch two workers with clarification/ }).click()
  await fillInitial(alphaModel, betaModel)
  await reviewUI()
  await answerDialog().getByTestId('question-dispatch-candidate-facts').waitFor()
  await answerDialog().getByRole('checkbox').check()
  let releasePoll, pollSeen, pollFinished, pollError
  let pollHeld = false
  const pollArrived = new Promise((resolve) => { pollSeen = resolve })
  const pollComplete = new Promise((resolve) => { pollFinished = resolve })
  const latePoll = async (route) => {
    if (pollHeld) return route.continue()
    pollHeld = true
    try {
      const response = await route.fetch()
      pollSeen()
      await new Promise((resolve) => { releasePoll = resolve })
      await route.fulfill({ response })
    } catch (error) {
      if (/already handled|Target.*closed|canceled|aborted/i.test(String(error)))
        report.expectedBrowserErrors.push({ type: 'obsolete-poll-route', message: String(error) })
      else pollError = error
    } finally { pollFinished() }
  }
  await page.route('**/api/bootstrap', latePoll)
  await Promise.race([pollArrived, wait(12000).then(() => { throw new Error('Actual late Bootstrap poll was not observed') })])
  await waitRun(backgroundApplied.run_id)
  releasePoll()
  await pollComplete
  await page.unroute('**/api/bootstrap', latePoll)
  if (pollError) throw pollError
  await wait(150)
  assert.equal(await answerDialog().getByRole('checkbox').isChecked(), true)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Discard draft$/ }).click()
  await fixture('/fixture/delay', { seconds: 0.05 })
  check('late actual Bootstrap polling preserves the same Task candidate and checked preview consent')

  // Separate known preparations provide stable geometry and negative admission
  // surfaces without executing them or borrowing the main Task's history.
  const initialGeometryTask = await createTask(project, 'Initial frozen geometry')
  const initialGeometry = await setupInitial(initialGeometryTask, configFor(alphaModel, betaModel), 'browser-initial-geometry', false)
  const answerGeometryTask = await createTask(project, 'Answer frozen geometry')
  await fixture('/fixture/mode', { mode: 'report-question' })
  const geometrySource = await setupInitial(answerGeometryTask, configFor(alphaModel, betaModel), 'browser-answer-geometry-source')
  await openTask(answerGeometryTask.id)
  await groupPanel().locator('[data-worker-key="beta"]').getByRole('button', { name: /^Answer question$/ }).click()
  await answerDialog().getByLabel('This answer', { exact: true }).fill('ADR0043_HUMAN_ANSWER: verified selected evidence. 冻结问题与回答必须完整显示。')
  await reviewUI()
  const answerGeometryId = await prepareUI()

  const malformedPattern = `**/api/tasks/${answerGeometryTask.id}/question-dispatches/${answerGeometryId}`
  const malformed = (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ unit: 'question_dispatch_job' }),
  })
  await page.route(malformedPattern, malformed)
  await page.reload()
  await answerDialog().getByText(/404|unresolved|未确认/).first().waitFor()
  assert.equal(await answerDialog().getByRole('button', { name: /^Execute worker clarification$/ }).count(), 0)
  assert.equal(markerValue('taskQuestionDispatchRequest'), answerGeometryId)
  await page.unroute(malformedPattern, malformed)
  await page.reload()
  await preparedUI()
  await context.clearCookies()
  await page.reload()
  await page.getByText(/Unlock workbench|Access token|访问令牌|解锁/).first().waitFor()
  assert.equal(markerValue('taskQuestionDispatchRequest'), answerGeometryId)
  assert.equal((await page.locator('body').innerText()).includes('ADR0043_HUMAN_ANSWER'), false)
  await api('/auth', { token })
  await page.reload()
  await preparedUI()
  const missingCapability = async (route) => {
    const response = await route.fetch()
    const value = await response.json()
    value.capabilities.question_dispatch_v1 = false
    await route.fulfill({ response, json: value })
  }
  await page.route('**/api/bootstrap', missingCapability)
  await page.reload()
  await preparedUI()
  assert.equal(await answerDialog().getByRole('button', { name: /^Execute worker clarification$/ }).isDisabled(), true)
  await page.unroute('**/api/bootstrap', missingCapability)
  await page.reload()
  await preparedUI()
  check('malformed successful DTO fails closed, auth clears private facts, and capability withdrawal disables the exact prepared candidate')

  for (const style of ['neutral', 'gothic', 'zira']) {
    for (const mode of ['light', 'dark']) {
      for (const width of [1440, 390]) {
        await themeReady(style, mode, width)
        await geometry('group', { task: task.id }, style, mode, width)
        await geometry('initial-dialog', { task: initialGeometryTask.id, request: initialGeometry.job.request_id }, style, mode, width)
        await geometry('answer-dialog', { task: answerGeometryTask.id, request: answerGeometryId }, style, mode, width)
        await geometry('answer-run', { run: firstAnswerRun }, style, mode, width)
      }
    }
  }
  assert.equal(report.geometry.length, 48)
  const signature = (item) => `${item.color}|${item.font}|${item.radius}|${item.surfaceToken}`
  const samples = report.geometry.filter((item) => item.surface === 'initial-dialog' && item.width === 1440)
  for (const mode of ['light', 'dark'])
    assert.equal(new Set(samples.filter((item) => item.mode === mode).map(signature)).size, 3)
  for (const style of ['neutral', 'zira']) {
    const styleSamples = samples.filter((item) => item.style === style)
    assert.notEqual(signature(styleSamples[0]), signature(styleSamples[1]))
  }
  report.themeComparisons = {
    samples,
    gothicFixedPalette: 'Pinned Gothic uses the same scalar palette in both modes; selected mode and computed color-scheme remain separately verified.',
  }
  assert.ok(report.screenshots.every((item) =>
    item.width === (item.file.includes('-390') ? 390 : 1440)))
  check('48 geometry samples cover group, frozen initial/answer dialogs and answer Run in all three styles, both modes, desktop/Chinese390 with computed tokens/font/radius/text bounds')

  await themeReady('neutral', 'light', 1440)
  await openTask(initialGeometryTask.id, initialGeometry.job.request_id)
  await preparedUI()
  const beforeDriftCalls = (await fixture()).request_count
  await fixture('/fixture/drift', { kind: 'task', id: initialGeometryTask.id })
  await page.reload()
  await preparedUI()
  assert.equal(await answerDialog().getByRole('button', { name: /^Execute worker clarification$/ }).isDisabled(), true)
  assert.equal((await fixture()).request_count, beforeDriftCalls)
  check('actual current Task drift withdraws frozen preparation consent and execution without a model call')

  await answerDialog().getByRole('button', { name: /^Close$/ }).last().click()
  const scopeRoot = await createTask(project, 'Nested scope fixture')
  const scopeItem = (key, depends = []) => ({
    key, title: `Scope ${key}`, goal: 'Research only the selected explicit evidence.',
    acceptance: 'Both exact reports are accepted.', files: ['alpha.md', 'beta.md'], depends_on: depends,
  })
  const [scopeSource, scopeContainer] = await setupPlan(scopeRoot,
    [scopeItem('source'), scopeItem('container', ['source'])], 'browser-scope-root')
  const [scopeFirst, scopeSecond] = await setupPlan(scopeContainer,
    [scopeItem('first'), scopeItem('second', ['first'])], 'browser-scope-nested')
  await fixture('/fixture/mode', { mode: 'report-report' })
  const acceptedFixtureGroup = async (task, requestId) => {
    const value = await setupInitial(task, configFor(alphaModel, betaModel), requestId)
    for (const artifact of value.detail.artifacts)
      await api(`/artifacts/${artifact.id}/decision`, { decision: 'accepted' })
    return value
  }
  await acceptedFixtureGroup(scopeSource, 'browser-scope-source')
  await acceptedFixtureGroup(scopeFirst, 'browser-scope-first')
  await acceptedFixtureGroup(scopeSecond, 'browser-scope-second')
  const dependentPrepared = await setupInitial(scopeContainer, configFor(alphaModel, betaModel), 'browser-frozen-dependent', false)
  const oldScope = dependentPrepared.job.candidate.snapshot.task_plan_scope
  await acceptedFixtureGroup(scopeSecond, 'browser-new-scope-evidence')
  const changedGate = (await api(`/tasks/${scopeContainer.id}/plan`)).gate
  assert.equal(changedGate.ready, true)
  assert.notEqual(changedGate.scope_hash, oldScope.scope_hash)
  await openTask(scopeContainer.id, dependentPrepared.job.request_id)
  await preparedUI()
  assert.equal(await answerDialog().getByRole('button', { name: /^Execute worker clarification$/ }).isDisabled(), true)
  assert.match(await answerDialog().innerText(), /unconfirmed|未确认/)
  check('changed-but-ready prerequisite scope from API-only fixture evidence blocks the original frozen dependent in the real UI')

  // Keep the unknown original page protected while following its real popup.
  await answerDialog().getByRole('button', { name: /^Close$/ }).last().click()
  const unknownTask = await createTask(project, 'Unknown sibling exact new-tab evidence')
  const unknownPrepared = await setupInitial(unknownTask, configFor(alphaModel, betaModel), 'browser-unknown-sibling', false)
  await fixture('/fixture/mode', { mode: 'unknown-beta' })
  await openTask(unknownTask.id, unknownPrepared.job.request_id)
  await preparedUI()
  const exactUnknownPattern = `**/api/tasks/${unknownTask.id}/question-dispatches/${unknownPrepared.job.request_id}`
  const blockUnknownGet = (route) => route.abort('failed')
  await page.route(exactUnknownPattern, blockUnknownGet)
  const lostUnknown = await losePost(`/tasks/${unknownTask.id}/question-dispatches/${unknownPrepared.job.request_id}/execute`)
  await executeUI()
  const unknownApplied = await lostUnknown.receipt
  await lostUnknown.stop()
  await waitUnknownAction(unknownPrepared.job.request_id)
  const unknownRun = await waitRun(unknownApplied.run_id)
  assert.equal(unknownRun.question_dispatch.outcome_unknown, true)
  assert.equal(unknownRun.artifacts.length, 1)
  await page.unroute(exactUnknownPattern, blockUnknownGet)
  await answerDialog().getByRole('button', { name: /^Check original worker clarification request$/ }).click()
  await answerDialog().locator('a[target="_blank"]').waitFor()
  const lockedURL = page.url()
  await page.reload()
  await answerDialog().locator('a[target="_blank"]').waitFor()
  const unknownPosts = postCount()
  const popupEvent = context.waitForEvent('page')
  await answerDialog().locator('a[target="_blank"]').click()
  const popup = await popupEvent
  await popup.waitForURL(new RegExp(`#run/${unknownRun.run.id}`))
  await popup.getByTestId('run-execution').waitFor()
  const popupExecution = popup.getByTestId('run-execution')
  if (!(await popupExecution.evaluate((node) => node.open))) await popupExecution.locator('summary').click()
  const unknownFacts = popup.getByTestId('question-dispatch-run-facts')
  await unknownFacts.waitFor()
  await unknownFacts.getByRole('button', { name: /^Open report$/ }).click()
  assert.ok((await popup.locator('body').innerText()).includes(unknownRun.artifacts[0].content))
  await unknownFacts.getByRole('button', { name: /^Open call$/ }).first().click()
  assert.ok((await popup.locator('body').innerText()).includes(unknownRun.calls.find((call) =>
    call.agent_id === unknownRun.artifacts[0].agent_id).id))
  assert.equal(page.url(), lockedURL)
  assert.equal(postCount(), unknownPosts)
  await screenshot('unknown-original-protected')
  const originalPage = page
  page = popup
  await screenshot('unknown-popup-exact-call')
  await popup.close()
  page = originalPage
  await waitUnknownAction(unknownPrepared.job.request_id)
  check('unknown sibling retains sticky original action lock and successful sibling exact report/Call readable through actual new-tab link without another POST')

  const sourceAfter = await api(`/runs/${source.run.id}`)
  assert.equal(immutableRunLedger(sourceAfter), sourceLedger)
  assert.deepEqual(sourceAfter.retry_runs.map((run) => run.id).sort(), [firstAnswerRun, secondAnswerJob.run_id].sort())
  report.originalSourceLedger = {
    runId: source.run.id, before: sha256(sourceLedger), after: sha256(immutableRunLedger(sourceAfter)),
    exactAnswerRunProjection: sourceAfter.retry_runs,
  }
  report.mainChain = {
    initialRequestId: initialUI.requestId, initialRunId: source.run.id,
    initialCallIds: source.calls.map((call) => call.id),
    answerRequestIds: [preparedAnswerId, ordinaryPreparedId],
    answerRunIds: [firstAnswerRun, secondAnswerJob.run_id],
    answerCallIds: [...firstAnswerDetail.calls, ...secondAnswerDetail.calls].map((call) => call.id),
    reportIds: [...firstAnswerDetail.artifacts, ...secondAnswerDetail.artifacts].map((artifact) => artifact.id),
    actualCalls: 4, humanReview: 'Both main reports accepted with actual UI; source/prerequisite fixtures separately identified.',
  }
  report.fixture = await fixture()
  assert.deepEqual(report.fixture.original_hashes, report.fixture.current_hashes)
  assert.equal(report.fixture.requests.every((item) =>
    !item.excluded_sibling && !item.other_objective && !item.unselected_history), true)
  assert.equal(report.fixture.requests.every((item) =>
    item.key === 'alpha' ? item.alpha_selected && !item.beta_selected : item.beta_selected && !item.alpha_selected), true)
  const finalHashes = await hashes()
  report.hashesAfter = finalHashes
  assert.deepEqual(finalHashes.sourceHashes, report.sourceHashes, 'Stable source gate changed during pass')
  assert.deepEqual(finalHashes.buildHashes, report.buildHashes, 'Production build changed during pass')
  assert.deepEqual(finalHashes.verifierHashes, report.verifierHashes, 'Verifier changed during pass')
  assert.deepEqual(report.externalHttp, [])
  assert.deepEqual(report.browserErrors, [])
  report.acceptanceComplete = true
  report.status = 'passed'
} catch (error) {
  failure = error
  report.status = 'failed'
  report.failure = { message: String(error), stack: error.stack, url: page?.url() }
  if (page && !page.isClosed()) {
    try { report.failure.dom = (await page.locator('body').innerText()).slice(-25000) } catch {}
    try { await screenshot('failure-actual-viewport') } catch {}
  }
  report.serviceOutput = output
} finally {
  try { await context?.close() } catch {}
  try { await browser?.close() } catch {}
  try { await stopChild() } catch (error) {
    report.cleanupFailure = String(error)
    failure ??= error
    report.status = 'failed'
    report.acceptanceComplete = false
  }
  report.services.backendClosed = await portClosed(backendPort)
  report.services.frontendClosed = await portClosed(frontendPort)
  report.services.backendIPv6Closed = await portClosed(backendPort, '::1')
  report.services.frontendIPv6Closed = await portClosed(frontendPort, '::1')
  report.services.stopped = cleaned && report.services.backendClosed && report.services.frontendClosed &&
    report.services.backendIPv6Closed && report.services.frontendIPv6Closed
  if (child && !report.services.stopped) {
    report.status = 'failed'; report.acceptanceComplete = false
    failure ??= new Error('Owned fixture cleanup was not confirmed')
  }
  if (evidenceCreated) {
    await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(report, null, 2) + '\n')
    await writeFile(path.join(evidence, 'README.md'),
      `# ADR-0043 Production Browser Verification\n\nExecuted ${report.generatedAt}. Result: ${report.status}; acceptanceComplete=${report.acceptanceComplete}.\n\n${report.checks.length} checks, ${report.geometry.length} geometry samples, ${report.screenshots.length} viewport screenshots. Exact sources, build/verifier hashes before and after, actual fixture calls/Runs/reports, original source ledger, HTTP/errors and owned process/port exits are recorded in verification.json.\n\nModel text is deterministic owned fixture text. No paid-model quality, physical-phone, primary 4180/5173 or production database evidence is claimed.\n${report.failure ? `\nThis failed or superseded round is retained separately: ${report.failure.message}.\n` : ''}`)
  }
}
if (failure) throw failure
assert.equal(report.status, 'passed')
console.log(`PASS ADR-0043 browser evidence written to ${evidence}`)
