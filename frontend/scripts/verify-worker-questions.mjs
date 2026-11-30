import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
assert.equal(process.env.WORKER_QUESTIONS_FINAL_BUILD_READY, '1', 'Wait for root final C03 build gate')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const port = 4195
const unusedPort = 5195
const origin = `http://127.0.0.1:${port}`
const token = 'c03-worker-questions-owned-browser'
const evidence = path.resolve(process.env.WORKER_QUESTIONS_EVIDENCE_DIR ??
  'frontend/evidence/worker-questions-2026-11-30/final')
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE ??
  '/tmp/mybot-browser-tools/node_modules/playwright/index.mjs').href)
const hash = (value) => createHash('sha256').update(value).digest('hex')
const report = {
  generatedAt: new Date().toISOString(), status: 'running', acceptanceComplete: false,
  checks: [], geometry: [], screenshots: [], requests: [], responses: [],
  expectedBrowserErrors: [], browserErrors: [], externalHttp: [], receipts: [],
  sourceHashes: {}, buildHashes: {}, services: { backendPort: port, unusedReservedPort: unusedPort },
}
let child, browser, context, page, tempRoot
let serviceLog = ''
let failure
let evidenceCreated = false
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const check = (name) => { report.checks.push(name); console.log(`PASS ${name}`) }
const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch { return false }
}
const isClosed = (value, host = '127.0.0.1') => new Promise((resolve) => {
  const socket = net.createConnection({ host, port: value })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => { socket.destroy(); resolve(error.code === 'ECONNREFUSED') })
  socket.setTimeout(300, () => { socket.destroy(); resolve(false) })
})
const waitClosed = async (value) => {
  for (let index = 0; index < 40; index++) {
    if (await isClosed(value)) return true
    await delay(100)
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
const captureHashes = async () => {
  report.verifierHashes = {}
  for (const file of ['frontend/scripts/verify-worker-questions.mjs', 'tests/worker_questions_browser_server.py'])
    report.verifierHashes[file] = hash(await readFile(path.join(root, file)))
  for (const directory of ['workbench', 'frontend/src/workbench']) {
    for (const file of await filesUnder(path.join(root, directory))) {
      if (/\.(?:py|ts|tsx)$/.test(file)) report.sourceHashes[path.relative(root, file)] = hash(await readFile(file))
    }
  }
  for (const file of await filesUnder(path.join(root, 'frontend/dist'))) {
    if (!file.endsWith('.map')) report.buildHashes[path.relative(root, file)] = hash(await readFile(file))
  }
  report.buildIndexHash = report.buildHashes['frontend/dist/index.html']
  assert.equal(report.buildIndexHash, process.env.WORKER_QUESTIONS_BUILD_HASH,
    'Root-provided built index hash must match actual production files')
}
const stopChild = async () => {
  const owned = child
  if (!owned) return
  if (owned.exitCode === null && alive(owned.pid)) {
    process.kill(-owned.pid, 'SIGTERM')
    await Promise.race([new Promise((resolve) => owned.once('exit', resolve)), delay(3000)])
    if (alive(owned.pid)) {
      process.kill(-owned.pid, 'SIGKILL')
      await Promise.race([new Promise((resolve) => owned.once('exit', resolve)), delay(2000)])
    }
  }
  assert.equal(alive(owned.pid), false, 'Owned fixture child must actually exit')
  assert.equal(await waitClosed(port), true, 'Owned fixture port must close')
  report.services.exits ??= []
  report.services.exits.push({ pid: owned.pid, code: owned.exitCode, signal: owned.signalCode, exited: true, portClosed: true })
  child = undefined
}
const startChild = async (mode) => {
  assert.equal(await isClosed(port), true, 'Refuse occupied reserved backend port')
  child = spawn(path.join(root, '.venv/bin/python'), [
    'tests/worker_questions_browser_server.py', tempRoot, String(port), mode,
  ], { cwd: root, env: { ...process.env, PYTHONPATH: root }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (value) => { serviceLog += value })
  child.stderr.on('data', (value) => { serviceLog += value })
  for (let index = 0; index < 150; index++) {
    if (child.exitCode !== null) throw new Error(`Fixture exited: ${serviceLog}`)
    try { if ((await fetch(`${origin}/healthz`)).ok) return } catch {}
    await delay(100)
  }
  throw new Error(`Fixture readiness failed: ${serviceLog}`)
}
const attachPage = (value) => {
  value.setDefaultTimeout(20000)
  value.on('pageerror', (error) => report.browserErrors.push({ type: 'pageerror', message: error.message }))
  value.on('console', (message) => {
    if (message.type() !== 'error') return
    const record = { type: 'console', message: message.text() }
    if (/ERR_FAILED|status of (?:401|403|404|409)|(?:401|403|404|409) \(/i.test(record.message))
      report.expectedBrowserErrors.push(record)
    else report.browserErrors.push(record)
  })
  value.on('dialog', (dialog) => dialog.accept())
}
const api = async (pathname, body, expected = 200) => {
  const value = await page.evaluate(async ({ pathname, body }) => {
    const response = await fetch(`/api${pathname}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Workbench-Request': '1' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }, { pathname, body })
  assert.equal(value.status, expected, JSON.stringify(value.body))
  return value.body
}
const fixture = async (pathname = '/fixture/status', body) => {
  const value = await page.evaluate(async ({ pathname, body }) => {
    const response = await fetch(pathname, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Workbench-Request': '1' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }, { pathname, body })
  assert.equal(value.status, 200, JSON.stringify(value.body))
  return value.body
}
const jobPath = (taskId, id = '') => `/tasks/${taskId}/question-runs${id ? `/${id}` : ''}`
const dialog = () => page.getByTestId('question-run-dialog')
const dismissDialog = () => page.getByTestId('question-dismiss-dialog')
const marker = (key = 'taskQuestionRequest') => {
  const url = new URL(page.url())
  const params = new URLSearchParams(url.hash.split('?')[1] ?? '')
  const value = params.get(key)
  assert.ok(value, `Missing ${key} in ${page.url()}`)
  return value
}
const openTask = async (taskId, requestId, key = 'taskQuestionRequest') => {
  await page.goto(`${origin}/#task/${taskId}${requestId ? `?${key}=${requestId}` : ''}`)
  await page.getByTestId('task-workspace').waitFor()
}
const runTerminal = async (id) => {
  let detail
  for (let index = 0; index < 250; index++) {
    detail = await api(`/runs/${id}`)
    if (['succeeded', 'failed', 'canceled'].includes(detail.run.status)) return detail
    await delay(50)
  }
  throw new Error(`Run did not finish: ${JSON.stringify(detail)}`)
}
const prepared = async () => {
  await dialog().getByText(/Prepared; no model called|已准备，尚未调用模型/).waitFor()
  assert.equal(await dialog().getByRole('checkbox').isChecked(), false)
  return dialog().innerText()
}
const preview = async () => {
  await dialog().getByRole('button', { name: /Review research context|核对研究资料/ }).click()
  await dialog().getByTestId('question-candidate-facts').waitFor()
}
const consent = () => dialog().getByRole('checkbox').check()
const clickPrepare = () => dialog().getByRole('button', { name: /Prepare research|准备研究/, exact: true }).click()
const clickExecute = () => dialog().getByRole('button', { name: /Execute research|执行研究/, exact: true }).click()
const losePost = async (pathname) => {
  let finish, reject
  const receipt = new Promise((resolve, fail) => { finish = resolve; reject = fail })
  let count = 0
  const pattern = `**/api${pathname}`
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    count++
    try {
      const response = await route.fetch()
      const body = await response.json()
      assert.ok(response.ok(), JSON.stringify(body))
      await route.abort('failed')
      finish(body)
    } catch (error) {
      reject(error)
      await route.abort('failed').catch(() => {})
    }
  }
  await page.route(pattern, handler)
  return { receipt, count: () => count, stop: () => page.unroute(pattern, handler) }
}
const reconcile404 = async (taskId, id, dismissal = false) => {
  const pathname = dismissal ? `/tasks/${taskId}/question-dismissals/${id}` : jobPath(taskId, id)
  const pattern = `**/api${pathname}`
  const handler = (route) => route.fulfill({
    status: 404, contentType: 'application/json', body: JSON.stringify({ detail: { code: 'owned_expected_404' } }),
  })
  await page.route(pattern, handler)
  const posts = report.requests.filter((item) => item.method === 'POST').length
  await page.reload()
  const surface = dismissal ? dismissDialog() : dialog()
  await surface.getByText(/404/).waitFor()
  assert.equal(marker(dismissal ? 'taskQuestionDismissRequest' : 'taskQuestionRequest'), id)
  await surface.getByRole('button', { name: /Check original|核对原/ }).click()
  await surface.getByText(/404/).waitFor()
  assert.equal(report.requests.filter((item) => item.method === 'POST').length, posts)
  await page.unroute(pattern, handler)
  await surface.getByRole('button', { name: /Check original|核对原/ }).click()
}
const readOnlyFacts = async (runId) => {
  await page.goto(`${origin}/#run/${runId}`)
  await page.getByTestId('run-execution').waitFor()
  const execution = page.getByTestId('run-execution')
  if (!(await execution.evaluate((node) => node.open))) await execution.locator('summary').click()
  await page.getByTestId('question-run-facts').waitFor()
}
const config = (model) => ({
  title: 'Evidence researcher with a long explicit bilingual title 研究资料优先级',
  objective: 'C03_ONLY_SELECTED: inspect the two explicitly selected files; preserve facts, assumptions and unknowns. 这是较长的研究目标，用于核对换行和键盘焦点。',
  model_id: model.id,
  files: ['selected.md', 'long-selected-evidence-name-for-responsive-file-manifest.md'],
  max_output_tokens: 512, call_timeout_seconds: 30, minutes: 2,
})
const configureInitial = async (model) => {
  await dialog().waitFor()
  const emptySelection = await dialog().getByRole('combobox').innerText()
  assert.match(emptySelection, /^Select|^选择|^请选择/)
  assert.equal(emptySelection.includes(model.name), false)
  assert.equal(await dialog().getByRole('button', { name: /Review research context|核对研究资料/ }).isDisabled(), true)
  for (const item of await dialog().getByRole('checkbox').all()) assert.equal(await item.isChecked(), false)
  const title = dialog().getByLabel(/Worker title|Worker 标题/, { exact: true })
  await title.fill('Focus retained')
  await title.focus()
  await page.keyboard.type('x')
  assert.equal(await title.evaluate((node) => node === document.activeElement), true)
  await title.fill(config(model).title)
  await dialog().getByLabel(/Worker objective|Worker 目标/, { exact: true }).fill(config(model).objective)
  await dialog().getByRole('combobox').click()
  await page.getByRole('option', { name: new RegExp(model.name) }).click()
  for (const file of config(model).files) await dialog().getByRole('checkbox', { name: file, exact: true }).check()
  await dialog().getByRole('spinbutton', { name: /Output token limit|输出 Token 上限/ }).fill('512')
  await dialog().getByRole('spinbutton', { name: /Call timeout|单次调用时限/ }).fill('30')
  await dialog().getByRole('spinbutton', { name: /This Run timeout|本轮时限/ }).fill('2')
}
const createTask = (project, title) => api('/tasks', {
  project_id: project.id, title, goal: 'Research explicit evidence and preserve the human decision boundary.',
  acceptance: 'One final report needs an explicit human review.',
  files: ['selected.md', 'excluded.md', 'long-selected-evidence-name-for-responsive-file-manifest.md'],
}, 201)
const setupQuestion = async (task, model, id) => {
  const candidate = await api(jobPath(task.id) + '/preview', config(model))
  const job = await api(jobPath(task.id) + '/prepare', {
    ...config(model), request_id: id, preview_hash: candidate.candidate_hash,
  })
  const applied = await api(jobPath(task.id, id) + '/execute', { candidate_hash: job.candidate_hash, consent: true })
  const detail = await runTerminal(applied.run_id)
  assert.equal(detail.run.status, 'succeeded')
  assert.equal(detail.question_run.result.type, 'question')
  return { job, detail, question: (await api(jobPath(task.id))).question }
}
const setupReport = async (task, model, id) => {
  const candidate = await api(jobPath(task.id) + '/preview', config(model))
  const job = await api(jobPath(task.id) + '/prepare', {
    ...config(model), request_id: id, preview_hash: candidate.candidate_hash,
  })
  const applied = await api(jobPath(task.id, id) + '/execute', { candidate_hash: job.candidate_hash, consent: true })
  const detail = await runTerminal(applied.run_id)
  assert.equal(detail.run.status, 'succeeded')
  assert.equal(detail.question_run.result.type, 'report')
  await api(`/artifacts/${detail.artifacts[0].id}/decision`, { decision: 'accepted' })
  return detail
}
const setupPlan = async (parent, items, id) => {
  const pathname = `/tasks/${parent.id}/plan`
  const candidate = await api(pathname + '/preview', { items })
  const receipt = await api(pathname, { items, request_id: id, preview_hash: candidate.preview_hash, consent: true })
  return receipt.result.plan.items.map((item) => item.task)
}
const screenshot = async (name) => {
  const file = `${name}.png`
  await page.screenshot({ path: path.join(evidence, file), fullPage: false })
  const data = await readFile(path.join(evidence, file))
  report.screenshots.push({ file, width: data.readUInt32BE(16), height: data.readUInt32BE(20), sha256: hash(data) })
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
const geometry = async (surface, style, mode, width, target) => {
  let selector
  if (surface.endsWith('dialog')) {
    await openTask(target.task, target.request)
    await prepared()
    selector = '[data-testid="question-run-dialog"]'
    await dialog().locator('details > summary').first().click()
    if (surface === 'answer-dialog') {
      await page.getByTestId('question-frozen-answer').waitFor()
      await page.getByTestId('question-frozen-answer').scrollIntoViewIfNeeded()
    }
  } else {
    await readOnlyFacts(target.run)
    selector = '[data-testid="question-run-facts"]'
    if (surface === 'answer-run') {
      await page.getByTestId('question-frozen-answer').waitFor()
      await page.getByTestId('question-frozen-answer').scrollIntoViewIfNeeded()
    } else {
      await page.getByTestId('worker-question-body').scrollIntoViewIfNeeded()
    }
  }
  const facts = await page.locator(selector).innerText()
  assert.match(facts, /Evidence researcher/)
  if (surface.startsWith('answer')) assert.match(facts, /C03_EXPLICIT_HUMAN_ANSWER/)
  if (surface === 'question-run') assert.match(facts, /Which verified requirement/)
  const value = await page.evaluate((selector) => {
    const node = document.querySelector(selector)
    const root = document.querySelector('.wb-theme')
    const box = node.getBoundingClientRect()
    const computed = getComputedStyle(node)
    const theme = getComputedStyle(root)
    const overflow = [...node.querySelectorAll('*')].flatMap((item) => {
      const style = getComputedStyle(item)
      const rect = item.getBoundingClientRect()
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 &&
        (rect.left < -1 || rect.right > innerWidth + 1)
        ? [{ tag: item.tagName, text: item.textContent?.slice(0, 70), left: rect.left, right: rect.right }] : []
    })
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight, documentWidth: document.documentElement.scrollWidth,
      box: { left: box.left, top: box.top, width: box.width, height: box.height }, overflow,
      style: root.dataset.style, mode: root.dataset.mode, locale: document.documentElement.lang,
      color: computed.color, background: theme.backgroundColor, font: computed.fontFamily,
      colorScheme: theme.colorScheme,
      radius: getComputedStyle(document.documentElement).getPropertyValue('--radius-container').trim(),
      surfaceToken: theme.getPropertyValue('--wb-surface').trim(), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    }
  }, selector)
  assert.equal(value.style, style); assert.equal(value.mode, mode)
  assert.equal(value.locale, width === 390 ? 'zh-CN' : 'en')
  assert.equal(value.colorScheme, mode)
  assert.ok(value.documentWidth <= width + 1, JSON.stringify(value))
  assert.deepEqual(value.overflow, [], JSON.stringify(value))
  assert.equal(value.reducedMotion, true)
  if (surface.startsWith('answer') || surface === 'question-run') {
    const content = page.getByTestId(surface.startsWith('answer') ? 'question-frozen-answer' : 'worker-question-body')
    const box = await content.boundingBox()
    assert.ok(box && box.y < value.viewportHeight && box.y + box.height > 0, 'Meaningful question/answer content must be in the viewport')
    report.visibleContent ??= []
    report.visibleContent.push({ surface, style, mode, width, box, text: await content.innerText() })
  }
  report.geometry.push({ surface, style, mode, width, ...value })
  await screenshot(`${surface}-${style}-${mode}-${width}`)
}

try {
  await mkdir(evidence, { recursive: false })
  evidenceCreated = true
  report.services.preflight = {
    backendClosed: await isClosed(port), frontendClosed: await isClosed(unusedPort),
    backendIPv6Closed: await isClosed(port, '::1'), frontendIPv6Closed: await isClosed(unusedPort, '::1'),
  }
  assert.equal(report.services.preflight.backendClosed, true, 'Pre-existing listener preserved; fixture refused')
  assert.equal(report.services.preflight.frontendClosed, true, 'Pre-existing listener preserved; fixture refused')
  assert.equal(report.services.preflight.backendIPv6Closed, true, 'Pre-existing IPv6 listener preserved; fixture refused')
  assert.equal(report.services.preflight.frontendIPv6Closed, true, 'Pre-existing IPv6 listener preserved; fixture refused')
  await captureHashes()
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'mybot-worker-questions.'))
  report.services.temporaryRoot = tempRoot
  await startChild('fresh')
  browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE ?? '/usr/bin/google-chrome' })
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  context.on('page', attachPage)
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== origin) report.externalHttp.push(url.href)
    if (url.pathname.startsWith('/api/')) report.requests.push({
      method: request.method(), path: url.pathname, body: request.postDataJSON(), time: new Date().toISOString(),
    })
  })
  context.on('response', (response) => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/api/')) report.responses.push({ path: url.pathname, status: response.status() })
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.protocol.startsWith('http') && url.origin !== origin ? route.abort() : route.continue()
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
  assert.equal((await api('/bootstrap')).capabilities.worker_questions_v1, true)
  const project = await api('/projects', {
    name: 'C03 explicit evidence project', directory: '.', goal: 'Independent question workflow verification',
    notes: 'Owned browser fixture. No production data or paid model.',
  }, 201)
  const model = await api('/models', {
    name: 'Clarification model with a deliberately long display name for wrapping',
    kind: 'chat_completions', endpoint: `${origin}/owned-model/v1`,
    model: 'c03-owned-explicit-text-model-long-name', key_env: '',
  }, 201)
  await api('/settings/default-model', { model_id: model.id })
  await page.reload()
  const task = await createTask(project, 'C03 main explicit question and answer Task')
  await api(`/tasks/${task.id}/turns`, {
    request_id: 'c03-unselected-history-message',
    content: 'C03_UNSELECTED_TASK_HISTORY: this saved supplement was not selected for either research request.',
  }, 201)
  await openTask(task.id)
  await page.getByRole('button', { name: /Research with clarification/ }).click()
  await configureInitial(model)
  await preview()
  const initialText = await dialog().innerText()
  for (const text of [model.name, model.model, model.endpoint, 'selected.md', '512', '30'])
    assert.ok(initialText.includes(text), text)
  const initialFacts = dialog().getByTestId('question-candidate-facts')
  await initialFacts.locator('summary').click()
  for (const text of [task.id, project.name, task.goal, project.goal]) assert.ok((await initialFacts.innerText()).includes(text))
  assert.equal((await fixture()).request_count, 0)
  await screenshot('main-initial-preview')
  check('initial UI keeps defaults empty, keyboard focus stable, and shows exact frozen Task/Project/model/manifests/budgets')

  const lostInitial = await losePost(jobPath(task.id) + '/prepare')
  await consent(); await clickPrepare()
  const initialJob = await lostInitial.receipt; await lostInitial.stop()
  assert.equal(lostInitial.count(), 1)
  const initialId = marker()
  assert.equal(initialId, initialJob.request_id)
  assert.equal((await fixture()).request_count, 0)
  await reconcile404(task.id, initialId)
  await prepared()
  await page.reload(); await prepared()
  report.receipts.push({ kind: 'initial-prepare-loss', requestId: initialId, posts: 1, candidateHash: initialJob.candidate_hash })
  check('initial prepare response loss and 404 reconcile original ID with zero calls and fresh unchecked consent')

  const exactInitial = `**/api${jobPath(task.id, initialId)}`
  const blockGet = (route) => route.abort('failed')
  await page.route(exactInitial, blockGet)
  const lostInitialExecute = await losePost(jobPath(task.id, initialId) + '/execute')
  await consent(); await clickExecute()
  const initialApplied = await lostInitialExecute.receipt; await lostInitialExecute.stop()
  await dialog().getByRole('button', { name: /Check original research request/ }).waitFor()
  assert.equal(marker(), initialId)
  await page.unroute(exactInitial, blockGet)
  await dialog().getByRole('button', { name: /Check original research request/ }).click()
  const source = await runTerminal(initialApplied.run_id)
  assert.equal(source.run.status, 'succeeded')
  assert.equal(source.run.source_run_id, null)
  assert.equal(source.artifacts.length, 0)
  assert.equal(source.calls.length, 1)
  assert.equal(source.question_run.result.type, 'question')
  await page.getByTestId('worker-question-panel').getByText('Needs answer', { exact: true }).waitFor()
  const sourceRecord = JSON.stringify(source.run)
  const sourceLedger = JSON.stringify({
    run: source.run, agents: source.agents, calls: source.calls, artifacts: source.artifacts, events: source.events,
  })
  const question = (await api(jobPath(task.id))).question
  assert.equal(question.question_hash, hash(JSON.stringify([
    question.question, question.reason, question.source_request_id, question.source_run_id,
    question.source_agent_id, question.source_call_id, question.input_hash,
  ])))
  report.sourceQuestion = question
  const panelText = await page.getByTestId('worker-question-panel').innerText()
  for (const text of [question.question, question.reason, question.source_run_id, question.source_agent_id, question.source_call_id])
    assert.ok(panelText.includes(text), text)
  await screenshot('main-pending-question')
  assert.equal(lostInitialExecute.count(), 1)
  report.receipts.push({ kind: 'initial-execute-loss', requestId: initialId, posts: 1, runId: source.run.id, callId: source.calls[0].id, inputHash: source.question_run.input_hash })
  const beforeRestartResearchPosts = report.requests.filter((item) =>
    item.method === 'POST' && /\/(?:question-runs|questions)\//.test(item.path)).length
  await stopChild(); await startChild('restart')
  await api('/auth', { token })
  await page.reload()
  await page.getByTestId('worker-question-panel').getByText('Needs answer', { exact: true }).waitFor()
  assert.equal((await fixture()).request_count, 1)
  assert.equal(report.requests.filter((item) =>
    item.method === 'POST' && /\/(?:question-runs|questions)\//.test(item.path)).length, beforeRestartResearchPosts)
  check('actual model question creates one successful phase without a report; pending question survives GET-only refresh and process restart')

  await page.getByTestId('worker-question-panel').getByRole('button', { name: 'Answer question', exact: true }).click()
  await dialog().getByLabel('This answer', { exact: true }).waitFor()
  assert.ok((await dialog().innerText()).includes(question.question))
  const answerText = 'C03_EXPLICIT_HUMAN_ANSWER: prioritize verified selected evidence and state every remaining unknown. 明确回答，不导入其他历史。'
  await dialog().getByLabel('This answer', { exact: true }).fill(answerText)
  await dialog().getByRole('spinbutton', { name: 'Output token limit' }).fill('768')
  await dialog().getByRole('spinbutton', { name: 'Call timeout (seconds)' }).fill('30')
  await dialog().getByRole('spinbutton', { name: 'This Run timeout (minutes)' }).fill('2')
  await preview()
  assert.ok((await dialog().getByTestId('question-frozen-answer').innerText()).includes(answerText))
  assert.equal((await fixture()).request_count, 1)
  const lostAnswer = await losePost(`/tasks/${task.id}/questions/${question.id}/prepare-answer`)
  await consent(); await clickPrepare()
  const answerJob = await lostAnswer.receipt; await lostAnswer.stop()
  const answerId = marker()
  assert.equal(lostAnswer.count(), 1)
  assert.equal(answerId, answerJob.request_id)
  await reconcile404(task.id, answerId)
  await prepared()
  await dialog().getByRole('button', { name: 'Close', exact: true }).click()
  await page.reload(); await prepared()
  assert.ok((await dialog().innerText()).includes(answerText))
  await dialog().getByTestId('question-frozen-answer').scrollIntoViewIfNeeded()
  await screenshot('main-answer-prepared-content')
  await dialog().getByRole('button', { name: 'Execute research', exact: true }).scrollIntoViewIfNeeded()
  await screenshot('main-answer-prepared-actions')
  assert.equal((await fixture()).request_count, 1)
  report.receipts.push({ kind: 'answer-prepare-loss', requestId: answerId, posts: 1, candidateHash: answerJob.candidate_hash, inputHash: answerJob.candidate.snapshot.input_hash })
  check('answer loads independent source facts, freezes explicit answer/new budget, prepares without a call and reloads original ID without consent')

  const exactAnswer = `**/api${jobPath(task.id, answerId)}`
  await page.route(exactAnswer, blockGet)
  const lostAnswerExecute = await losePost(jobPath(task.id, answerId) + '/execute')
  await consent(); await clickExecute()
  const answerApplied = await lostAnswerExecute.receipt; await lostAnswerExecute.stop()
  await dialog().getByRole('button', { name: 'Check original research request' }).waitFor()
  await page.unroute(exactAnswer, blockGet)
  await dialog().getByRole('button', { name: 'Check original research request' }).click()
  const answerRun = await runTerminal(answerApplied.run_id)
  assert.equal(answerRun.run.status, 'succeeded')
  assert.notEqual(answerRun.run.id, source.run.id)
  assert.equal(answerRun.run.source_run_id, source.run.id)
  assert.equal(answerRun.calls.length, 1); assert.equal(answerRun.agents.length, 1); assert.equal(answerRun.artifacts.length, 1)
  assert.equal(answerRun.artifacts[0].decision, 'pending')
  assert.equal(answerRun.execution.schema_version, 3)
  const sourceAfterAnswer = await api(`/runs/${source.run.id}`)
  assert.equal(JSON.stringify(sourceAfterAnswer.run), sourceRecord)
  const sourceLedgerAfter = JSON.stringify({
    run: sourceAfterAnswer.run, agents: sourceAfterAnswer.agents, calls: sourceAfterAnswer.calls,
    artifacts: sourceAfterAnswer.artifacts, events: sourceAfterAnswer.events,
  })
  assert.equal(sourceLedgerAfter, sourceLedger)
  report.originalSourceLedger = {
    runId: source.run.id, agentIds: source.agents.map((item) => item.id),
    callIds: source.calls.map((item) => item.id), artifactIds: source.artifacts.map((item) => item.id),
    eventSeqs: source.events.map((item) => item.seq), beforeHash: hash(sourceLedger), afterHash: hash(sourceLedgerAfter),
  }
  assert.equal((await fixture()).request_count, 2)
  assert.equal(lostAnswerExecute.count(), 1)
  report.receipts.push({ kind: 'answer-execute-loss', requestId: answerId, posts: 1, runId: answerRun.run.id, callId: answerRun.calls[0].id, reportId: answerRun.artifacts[0].id })
  await readOnlyFacts(answerRun.run.id)
  assert.doesNotMatch(await page.getByTestId('question-run-facts').innerText(), /Planning|Synthesis|规划阶段|汇总阶段/)
  assert.equal(await page.getByRole('button', { name: /^(?:Pause|Resume)$/ }).count(), 0)
  await page.getByTestId('question-run-facts').getByRole('button', { name: 'Open call', exact: true }).click()
  assert.ok((await page.locator('body').innerText()).includes(answerRun.calls[0].id))
  await page.getByRole('button', { name: 'Close', exact: true }).last().click()
  await page.getByTestId('question-run-facts').getByRole('button', { name: 'Open report', exact: true }).click()
  const normalizeWhitespace = (value) => value.replace(/\s+/g, ' ').trim()
  assert.ok(normalizeWhitespace(await page.locator('body').innerText())
    .includes(normalizeWhitespace(answerRun.artifacts[0].content)))
  const reviewReceipt = page.waitForResponse((response) =>
    response.url().endsWith(`/api/artifacts/${answerRun.artifacts[0].id}/decision`) &&
    response.request().method() === 'POST' && response.status() === 200)
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await reviewReceipt
  assert.equal((await api(`/runs/${answerRun.run.id}`)).artifacts[0].decision, 'accepted')
  check('answer executes one new Run/Call/report; source history stays unchanged and actual report UI confirms one human acceptance')

  const dirtyTask = await createTask(project, 'C03 draft and busy navigation')
  await page.locator('a[href="#workbench"]').first().click()
  await page.locator(`a[href="#task/${dirtyTask.id}"]`).first().click()
  await page.getByTestId('task-workspace').waitFor()
  await page.getByRole('button', { name: 'Research with clarification', exact: true }).click()
  await dialog().getByLabel('Worker title', { exact: true }).fill('Unsaved owned draft')
  await page.keyboard.press('Escape')
  await page.getByText('Discard research draft?', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Keep editing', exact: true }).filter({ hasText: 'Keep editing' }).click()
  assert.equal(await dialog().getByLabel('Worker title', { exact: true }).inputValue(), 'Unsaved owned draft')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click()
  await dialog().waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Research with clarification', exact: true }).click()
  await configureInitial(model)
  let release, seen, heldFinished, holdError
  const held = new Promise((resolve) => { seen = resolve })
  const holdComplete = new Promise((resolve) => { heldFinished = resolve })
  const holdPattern = `**/api${jobPath(dirtyTask.id)}/preview`
  const hold = async (route) => {
    seen()
    await new Promise((resolve) => { release = resolve })
    try { await route.continue() } catch (error) { holdError = error }
    finally { heldFinished() }
  }
  await page.route(holdPattern, hold)
  await dialog().getByRole('button', { name: 'Review research context' }).click()
  await held
  const busyUrl = page.url()
  await page.keyboard.press('Escape')
  assert.equal(await dialog().count(), 1)
  await page.evaluate(() => history.back())
  await delay(150)
  assert.equal(page.url(), busyUrl)
  assert.equal(await dialog().count(), 1)
  release(); await holdComplete; await page.unroute(holdPattern, hold)
  if (holdError) throw holdError
  await dialog().getByTestId('question-candidate-facts').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click()
  check('dirty Escape Keep/discard and busy held-preview Escape/back protect draft and original navigation')

  const staleBackground = await createTask(project, 'C03 real background Call for stale-read check')
  const staleDraft = await createTask(project, 'C03 draft survives late unchanged reads')
  await fixture('/fixture/delay', { seconds: 9 })
  const backgroundCandidate = await api(jobPath(staleBackground.id) + '/preview', config(model))
  const backgroundJob = await api(jobPath(staleBackground.id) + '/prepare', {
    ...config(model), request_id: 'c03-stale-background', preview_hash: backgroundCandidate.candidate_hash,
  })
  const backgroundApplied = await api(jobPath(staleBackground.id, backgroundJob.request_id) + '/execute', {
    candidate_hash: backgroundJob.candidate_hash, consent: true,
  })
  await openTask(staleDraft.id); await page.reload()
  await page.getByRole('button', { name: 'Research with clarification', exact: true }).click()
  await configureInitial(model); await preview(); await consent()
  let pollSeen, releasePoll, pollFinished, pollError
  const pollStarted = new Promise((resolve) => { pollSeen = resolve })
  const pollComplete = new Promise((resolve) => { pollFinished = resolve })
  const latePoll = async (route) => {
    try {
      const response = await route.fetch()
      pollSeen()
      await new Promise((resolve) => { releasePoll = resolve })
      await route.fulfill({ response })
    } catch (error) { pollError = error }
    finally { pollFinished() }
  }
  await page.route('**/api/bootstrap', latePoll)
  await Promise.race([pollStarted, delay(12000).then(() => { throw new Error('Actual background poll was not observed') })])
  await runTerminal(backgroundApplied.run_id)
  releasePoll(); await pollComplete; await page.unroute('**/api/bootstrap', latePoll)
  if (pollError) throw pollError
  await delay(200)
  assert.equal(await dialog().getByRole('checkbox').isChecked(), true)
  assert.ok((await dialog().getByTestId('question-candidate-facts').innerText()).includes(config(model).objective))
  await dialog().getByRole('button', { name: 'Back to edit', exact: true }).click()
  assert.equal(await dialog().getByLabel('Worker title', { exact: true }).inputValue(), config(model).title)
  assert.equal(await dialog().getByLabel('Worker objective', { exact: true }).inputValue(), config(model).objective)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click()
  await fixture('/fixture/delay', { seconds: 0.05 })
  check('late real Bootstrap polling leaves the same-Task research draft and checked preview consent intact')

  const dismissTask = await createTask(project, 'C03 explicit dismissal response loss')
  const dismissalSource = await setupQuestion(dismissTask, model, 'c03-dismiss-source')
  await openTask(dismissTask.id)
  await page.getByTestId('worker-question-panel').getByRole('button', { name: 'Dismiss question', exact: true }).click()
  await dismissDialog().getByRole('checkbox').waitFor()
  assert.equal(await dismissDialog().getByRole('checkbox').isChecked(), false)
  const beforeDismiss = (await fixture()).request_count
  const lostDismissal = await losePost(`/tasks/${dismissTask.id}/questions/${dismissalSource.question.id}/dismiss`)
  await dismissDialog().getByRole('checkbox').check()
  await dismissDialog().getByRole('button', { name: 'Confirm dismiss question', exact: true }).click()
  const dismissal = await lostDismissal.receipt; await lostDismissal.stop()
  assert.equal(lostDismissal.count(), 1)
  const dismissalId = marker('taskQuestionDismissRequest')
  assert.equal(dismissalId, dismissal.request_id)
  assert.ok(!page.url().includes('taskQuestionRequest='))
  assert.equal((await api(jobPath(dismissTask.id))).question, null)
  await reconcile404(dismissTask.id, dismissalId, true)
  await dismissDialog().waitFor({ state: 'detached' })
  assert.equal((await fixture()).request_count, beforeDismiss)
  assert.deepEqual(await api(`/tasks/${dismissTask.id}/question-dismissals/${dismissalId}`), dismissal)
  report.receipts.push({ kind: 'dismiss-loss', requestId: dismissalId, questionId: dismissal.question_id, posts: 1 })
  check('actual dismiss UI uses explicit consent, zero calls, exclusive dismissal marker and Task-scoped GET receipt after disappearance/404')

  const initialGeometry = await createTask(project, 'C03 initial frozen geometry')
  const initialPreview = await api(jobPath(initialGeometry.id) + '/preview', config(model))
  const initialGeometryJob = await api(jobPath(initialGeometry.id) + '/prepare', {
    ...config(model), request_id: 'c03-initial-geometry', preview_hash: initialPreview.candidate_hash,
  })
  const geometryTask = await createTask(project, 'C03 pending answer geometry and prepared discard')
  const geometrySource = await setupQuestion(geometryTask, model, 'c03-geometry-source')
  await openTask(geometryTask.id)
  await page.getByTestId('worker-question-panel').getByRole('button', { name: 'Answer question', exact: true }).click()
  await dialog().getByLabel('This answer', { exact: true }).fill('C03_EXPLICIT_HUMAN_ANSWER: use verified evidence only. 冻结问题与回答必须完整显示。')
  await preview(); await consent(); await clickPrepare(); await prepared()
  const discardedAnswerId = marker()
  await dialog().getByRole('button', { name: 'Discard preparation', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm discard', exact: true }).click()
  await dialog().waitFor({ state: 'detached' })
  assert.equal((await api(jobPath(geometryTask.id, discardedAnswerId))).state, 'discarded')
  assert.equal((await api(jobPath(geometryTask.id))).question.id, geometrySource.question.id)
  await page.getByTestId('worker-question-panel').getByRole('button', { name: 'Answer question', exact: true }).click()
  await dialog().getByLabel('This answer', { exact: true }).fill('C03_EXPLICIT_HUMAN_ANSWER: use verified evidence only. 冻结问题与回答必须完整显示。')
  await preview(); await consent(); await clickPrepare(); await prepared()
  const geometryRequest = marker()
  check('known answer preparation discards explicitly while its original question stays pending and readable')

  const malformedPattern = `**/api${jobPath(geometryTask.id, geometryRequest)}`
  const malformed = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ unit: 'question_run_job' }) })
  await page.route(malformedPattern, malformed)
  await page.reload()
  await dialog().getByText(/404/).waitFor()
  assert.equal(marker(), geometryRequest)
  assert.equal(await dialog().getByRole('button', { name: 'Execute research', exact: true }).count(), 0)
  await page.unroute(malformedPattern, malformed)
  await page.reload(); await prepared()
  await context.clearCookies()
  await page.reload()
  await delay(200)
  assert.equal(marker(), geometryRequest)
  assert.ok(!(await page.locator('body').innerText()).includes(model.model))
  await api('/auth', { token }); await page.reload(); await prepared()
  check('malformed successful DTO fails closed; hard authentication clears private facts and retains original marker')

  const noCapability = async (route) => {
    const response = await route.fetch()
    const value = await response.json()
    value.capabilities.worker_questions_v1 = false
    await route.fulfill({ response, json: value })
  }
  const beforeCapability = (await fixture()).request_count
  await page.route('**/api/bootstrap', noCapability)
  await page.reload(); await prepared()
  assert.equal(await dialog().getByRole('button', { name: 'Execute research', exact: true }).isDisabled(), true)
  assert.equal(marker(), geometryRequest)
  await page.unroute('**/api/bootstrap', noCapability)
  await page.reload(); await prepared()
  assert.equal((await fixture()).request_count, beforeCapability)
  check('explicit capability withdrawal disables execution while keeping the exact known preparation readable')

  const originalPage = page
  page = await context.newPage()
  const conflictStartedAt = report.requests.length
  const conflictBeforeUrl = page.url()
  await page.goto(`${origin}/#task/${initialGeometry.id}?taskQuestionRequest=c03-conflict-original&taskQuestionDismissRequest=c03-conflicting-dismiss`)
  await page.getByTestId('task-workspace').waitFor()
  await page.getByRole('alert').filter({ hasText: /identifier is invalid/ }).waitFor()
  assert.equal(await dialog().count(), 0)
  assert.equal(await dismissDialog().count(), 0)
  assert.match(await page.locator('body').innerText(), /invalid|conflict|不支持|无效|冲突/i)
  assert.equal((await api('/bootstrap')).capabilities.worker_questions_v1, true)
  report.conflictAdmission = {
    beforeUrl: conflictBeforeUrl, afterUrl: page.url(), jobDialogs: await dialog().count(),
    dismissalDialogs: await dismissDialog().count(), capability: true,
    alert: await page.getByRole('alert').filter({ hasText: /identifier is invalid/ }).innerText(),
    requests: report.requests.slice(conflictStartedAt),
  }
  assert.equal(report.conflictAdmission.requests.some((item) => item.method === 'POST'), false)
  await page.close(); page = originalPage
  check('conflicting job/dismiss request markers fail closed without a replacement write')

  for (const style of ['neutral', 'zira', 'gothic']) {
    for (const mode of ['light', 'dark']) {
      for (const width of [1440, 390]) {
        await themeReady(style, mode, width)
        await geometry('initial-dialog', style, mode, width, { task: initialGeometry.id, request: initialGeometryJob.request_id })
        await geometry('answer-dialog', style, mode, width, { task: geometryTask.id, request: geometryRequest })
        await geometry('question-run', style, mode, width, { run: geometrySource.detail.run.id })
        await geometry('answer-run', style, mode, width, { run: answerRun.run.id })
      }
    }
  }
  assert.equal(report.geometry.length, 48)
  const signature = (item) => `${item.color}|${item.background}|${item.font}|${item.radius}|${item.surfaceToken}`
  const styleSamples = report.geometry.filter((item) => item.surface === 'initial-dialog' && item.width === 1440)
  for (const mode of ['light', 'dark'])
    assert.equal(new Set(styleSamples.filter((item) => item.mode === mode).map(signature)).size, 3)
  for (const style of ['neutral', 'zira']) {
    const samples = styleSamples.filter((item) => item.style === style)
    assert.notEqual(signature(samples[0]), signature(samples[1]))
  }
  report.themeComparisons = {
    samples: styleSamples,
    gothicFixedPalette: 'Pinned @astryxdesign/theme-gothic defines scalar surface/text colors in both modes; mode/color-scheme, distinct Fustat font and 4px radius are independently verified.',
  }
  assert.ok(report.screenshots.every((item) => item.width === (item.file.includes('-390.') ? 390 : 1440)))
  check('initial/answer dialogs and question/answer Runs cover all three styles, both modes, desktop/Chinese mobile, computed tokens and 48 viewport PNGs')

  await themeReady('neutral', 'light', 1440)
  await openTask(initialGeometry.id, initialGeometryJob.request_id); await page.reload(); await prepared()
  await fixture('/fixture/drift', { kind: 'task', id: initialGeometry.id })
  await page.reload(); await prepared()
  assert.equal(await dialog().getByRole('button', { name: 'Execute research', exact: true }).isDisabled(), true)
  assert.match(await dialog().innerText(), /Current input or execution admission is unconfirmed/)
  assert.equal(marker(), initialGeometryJob.request_id)
  check('changed current Task identity blocks the frozen preparation in the actual dialog')

  await dialog().getByRole('button', { name: 'Close', exact: true }).click()
  const scopeRoot = await createTask(project, 'C03 nested scope browser gate')
  const scopeItem = (key, dependencies = []) => ({
    key, title: key, goal: 'Research explicit selected evidence only',
    acceptance: 'The exact final report is reviewed',
    files: ['selected.md', 'long-selected-evidence-name-for-responsive-file-manifest.md'],
    depends_on: dependencies,
  })
  const [scopeSource, scopeContainer] = await setupPlan(scopeRoot,
    [scopeItem('source'), scopeItem('container', ['source'])], 'c03-browser-scope-root')
  const [scopeFirst, scopeSecond] = await setupPlan(scopeContainer,
    [scopeItem('first'), scopeItem('second', ['first'])], 'c03-browser-scope-nested')
  await fixture('/fixture/mode', { mode: 'report' })
  await setupReport(scopeSource, model, 'c03-browser-scope-source')
  await setupReport(scopeFirst, model, 'c03-browser-scope-first')
  await setupReport(scopeSecond, model, 'c03-browser-scope-second')
  const scopePreview = await api(jobPath(scopeContainer.id) + '/preview', config(model))
  const scopeJob = await api(jobPath(scopeContainer.id) + '/prepare', {
    ...config(model), request_id: 'c03-browser-scope-parent', preview_hash: scopePreview.candidate_hash,
  })
  await setupReport(scopeSecond, model, 'c03-browser-scope-second-new')
  const currentGate = (await api(`/tasks/${scopeContainer.id}/plan`)).gate
  assert.equal(currentGate.ready, true)
  assert.notEqual(currentGate.scope_hash, scopeJob.candidate.snapshot.task_plan_scope.scope_hash)
  const beforeScope = (await fixture()).request_count
  await openTask(scopeContainer.id, scopeJob.request_id); await page.reload(); await prepared()
  assert.equal(await dialog().getByRole('button', { name: 'Execute research', exact: true }).isDisabled(), true)
  assert.match(await dialog().innerText(), /Current input or execution admission is unconfirmed/)
  assert.equal((await fixture()).request_count, beforeScope)
  await dialog().getByRole('button', { name: 'Close', exact: true }).click()
  await fixture('/fixture/mode', { mode: 'question' })
  check('real changed-but-ready nested scope withdraws execution admission without sending child reports or calling the prepared parent')

  await openTask(geometryTask.id, geometryRequest); await page.reload(); await prepared()
  const beforeDrift = (await fixture()).request_count
  await fixture('/fixture/drift', { kind: 'model', id: model.id })
  await consent(); await clickExecute()
  await prepared()
  assert.equal((await api(jobPath(geometryTask.id, geometryRequest))).state, 'prepared')
  assert.equal((await fixture()).request_count, beforeDrift)
  check('current model drift rejects execution, preserves original preparation and withdraws consent')
  await dialog().getByRole('button', { name: 'Close', exact: true }).click()
  const unknownTask = await createTask(project, 'C03 sticky unknown original request')
  const unknownModel = await api('/models', {
    name: 'C03 unknown owned model', kind: 'chat_completions', endpoint: `${origin}/owned-unknown/v1`,
    model: 'c03-unknown-model', key_env: '',
  }, 201)
  await fixture('/fixture/mode', { mode: 'unknown' })
  await openTask(unknownTask.id)
  await page.reload()
  await page.getByRole('button', { name: 'Research with clarification', exact: true }).click()
  await configureInitial(unknownModel); await preview(); await consent(); await clickPrepare(); await prepared()
  const unknownId = marker()
  const unknownExactPattern = `**/api${jobPath(unknownTask.id, unknownId)}`
  await page.route(unknownExactPattern, blockGet)
  const lostUnknownExecution = await losePost(jobPath(unknownTask.id, unknownId) + '/execute')
  await consent(); await clickExecute()
  const unknownApplied = await lostUnknownExecution.receipt
  await lostUnknownExecution.stop()
  assert.equal(unknownApplied.state, 'applied')
  assert.equal(typeof unknownApplied.run_id, 'string')
  assert.equal(lostUnknownExecution.count(), 1)
  await dialog().getByRole('button', { name: 'Check original research request' }).waitFor()
  assert.equal(marker(), unknownId)
  const unknownRun = await runTerminal(unknownApplied.run_id)
  assert.equal(unknownRun.question_run.outcome_unknown, true)
  await page.unroute(unknownExactPattern, blockGet)
  await dialog().getByRole('button', { name: 'Check original research request' }).click()
  await dialog().locator('a[target="_blank"]').waitFor()
  assert.equal(marker(), unknownId)
  const unknownJob = await api(jobPath(unknownTask.id, unknownId))
  assert.equal(unknownJob.run_id, unknownApplied.run_id)
  assert.equal(unknownJob.run.outcome_unknown, true)
  report.receipts.push({
    kind: 'unknown-execute-loss', requestId: unknownId, posts: 1,
    runId: unknownRun.run.id, callId: unknownRun.calls[0].id, uninterruptedMarker: true,
  })
  await page.reload()
  await dialog().locator('a[target="_blank"]').waitFor()
  const lockedUrl = page.url()
  assert.equal(await dialog().getByRole('button', { name: 'Execute research', exact: true }).count(), 0)
  assert.equal(await dialog().getByRole('button', { name: 'Discard preparation', exact: true }).count(), 0)
  await dialog().locator('a[target="_blank"]').scrollIntoViewIfNeeded()
  await screenshot('main-unknown-original-dialog')
  const popupEvent = context.waitForEvent('page')
  await dialog().locator('a[target="_blank"]').click()
  const popup = await popupEvent
  await popup.waitForURL(/#run\//)
  await popup.getByTestId('run-execution').waitFor()
  const popupExecution = popup.getByTestId('run-execution')
  if (!(await popupExecution.evaluate((node) => node.open))) await popupExecution.locator('summary').click()
  await popup.getByTestId('question-run-facts').waitFor()
  await popup.getByTestId('question-run-facts').getByRole('button', { name: 'Open call', exact: true }).click()
  assert.ok((await popup.locator('body').innerText()).includes(unknownRun.calls[0].id))
  assert.equal(unknownRun.artifacts.length, 0)
  const originalUnknownPage = page
  page = popup
  await screenshot('main-unknown-popup-call')
  page = originalUnknownPage
  await popup.close()
  assert.equal(page.url(), lockedUrl)
  assert.equal(marker(), unknownId)
  check('applied unknown retains original lock and actual new-tab Run/Call link without execution/discard or invented report')

  report.fixture = await fixture()
  assert.deepEqual(report.fixture.original_hashes, report.fixture.current_hashes)
  assert.equal(report.fixture.requests.every((item) => !item.excluded_sibling), true)
  assert.equal(report.fixture.requests.every((item) => !item.unselected_history), true)
  const mainRequests = report.fixture.requests.slice(0, 2)
  assert.equal(mainRequests[0].stage, 'initial')
  assert.equal(mainRequests[1].stage, 'answer')
  assert.equal(mainRequests[1].explicit_answer, true)
  assert.equal(mainRequests[1].explicit_question, true)
  assert.equal(mainRequests[1].selected_original, true)
  for (const job of report.fixture.jobs) {
    const request = report.fixture.requests.find((item) => item.input_hash === job.input_hash)
    if (job.call_id) assert.ok(request, JSON.stringify(job))
  }
  assert.equal(report.externalHttp.length, 0)
  assert.equal(report.browserErrors.length, 0, JSON.stringify(report.browserErrors))
  const finalSourceHashes = {}
  for (const file of Object.keys(report.sourceHashes)) finalSourceHashes[file] = hash(await readFile(path.join(root, file)))
  report.sourceAfter = finalSourceHashes
  report.sourceDrift = Object.keys(report.sourceHashes)
    .filter((file) => report.sourceHashes[file] !== finalSourceHashes[file])
    .map((file) => ({ file, before: report.sourceHashes[file], after: finalSourceHashes[file] }))
  assert.equal(report.sourceDrift.length, 0, `Product source changed during final whole pass: ${JSON.stringify(report.sourceDrift)}`)
  report.status = 'final'
  report.acceptanceComplete = true
  check('actual request input hashes, selected bodies, exact IDs, no sibling/history, unchanged sources and zero external HTTP verified')
} catch (error) {
  failure = error
  report.status = 'failed'
  report.acceptanceComplete = false
  report.failure = { message: String(error), stack: error.stack, url: page?.url() }
  if (page && !page.isClosed()) {
    try { report.failure.dom = (await page.locator('body').innerText()).slice(-20000) } catch {}
    try { await screenshot('failure-actual-viewport') } catch {}
  }
  console.error(error)
} finally {
  await browser?.close().catch(() => {})
  try { await stopChild() } catch (error) {
    report.cleanupError = String(error); failure ??= error
    report.acceptanceComplete = false; report.status = 'failed'
  }
  report.services.backendClosed = await isClosed(port)
  report.services.frontendClosed = await isClosed(unusedPort)
  report.services.backendIPv6Closed = await isClosed(port, '::1')
  report.services.frontendIPv6Closed = await isClosed(unusedPort, '::1')
  report.services.noOwnedChild = child === undefined
  report.services.output = serviceLog.slice(-6000)
  report.services.stopped = report.services.backendClosed && report.services.frontendClosed &&
    report.services.backendIPv6Closed && report.services.frontendIPv6Closed && report.services.noOwnedChild
  if (!report.services.stopped) {
    report.acceptanceComplete = false; report.status = 'failed'
    failure ??= new Error('Fixture cleanup or reserved-port closure was not confirmed')
  }
  if (evidenceCreated) {
    await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(report, null, 2) + '\n')
    await writeFile(path.join(evidence, 'README.md'), `# C03 worker question verification\n\nExecuted ${report.generatedAt}.\n\nCommand: \`MYBOT_BROWSER_FIXTURE=1 WORKER_QUESTIONS_FINAL_BUILD_READY=1 WORKER_QUESTIONS_BUILD_HASH=${report.buildIndexHash ?? 'unavailable'} WORKER_QUESTIONS_EVIDENCE_DIR=${evidence} node frontend/scripts/verify-worker-questions.mjs\`.\n\nResult: ${report.status}; acceptanceComplete=${report.acceptanceComplete}; ${report.checks.length} checks, ${report.geometry.length} geometry samples, ${report.screenshots.length} viewport PNGs. Source/build hashes, exact original request identities, actual HTTP/SQLite/Engine/Worker records and process/port cleanup are in verification.json. Model text is deterministic owned fixture text; external HTTP count=${report.externalHttp.length}.\n\n${report.failure ? `Failure: ${report.failure.message}. This round is incomplete and retained separately.\n\n` : ''}Physical phone, paid-model quality and user visual approval were not tested. Local primary services/data were not used.\n`)
  }
}
if (failure) process.exitCode = 1
