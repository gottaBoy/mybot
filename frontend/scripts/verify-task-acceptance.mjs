import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { acceptanceHashes } from './verify-task-acceptance-hashes.mjs'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
assert.equal(process.env.TASK_ACCEPTANCE_FINAL_BUILD_READY, '1',
  'Wait for root final build and stable-source hash gate')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const backendPort = 4197
const frontendPort = 5197
const origin = `http://127.0.0.1:${backendPort}`
const token = 'adr0044-task-acceptance-owned-browser'
const evidence = path.resolve(process.env.TASK_ACCEPTANCE_EVIDENCE_DIR ??
  'frontend/evidence/task-acceptance-2026-12-01/final')
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE ??
  '/tmp/mybot-browser-tools/node_modules/playwright/index.mjs').href)
const hash = (value) => createHash('sha256').update(value).digest('hex')
const report = {
  generatedAt: new Date().toISOString(),
  status: 'running',
  acceptanceComplete: false,
  checks: [],
  geometry: [],
  screenshots: [],
  requests: [],
  responses: [],
  browserErrors: [],
  expectedBrowserErrors: [],
  externalHttp: [],
  receipts: [],
  sourceHashes: {},
  buildHashes: {},
  services: { backendPort, frontendPort, started: false },
}
let child
let browser
let context
let page
let tempRoot
let serviceLog = ''
let failure
let evidenceCreated = false

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const check = (name) => { report.checks.push(name); console.log(`PASS ${name}`) }
const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch { return false }
}
const groupAlive = (pid) => {
  try { process.kill(-pid, 0); return true } catch { return false }
}
const signalOwnedGroup = (pid, signal) => {
  try { process.kill(-pid, signal) } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
}
const isClosed = (port, host = '127.0.0.1') => new Promise((resolve) => {
  const socket = net.createConnection({ host, port })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => {
    socket.destroy()
    resolve(error.code === 'ECONNREFUSED')
  })
  socket.setTimeout(400, () => { socket.destroy(); resolve(false) })
})
const waitClosed = async (port, host = '127.0.0.1') => {
  for (let index = 0; index < 40; index++) {
    if (await isClosed(port, host)) return true
    await delay(100)
  }
  return false
}
const captureHashes = async () => {
  const values = await acceptanceHashes()
  Object.assign(report, values)
  assert.equal(report.buildIndexHash, process.env.TASK_ACCEPTANCE_BUILD_HASH,
    'Root-provided built index hash must match actual production files')
  assert.equal(report.sourceHash, process.env.TASK_ACCEPTANCE_SOURCE_HASH,
    'Root-provided stable source hash must match the actual product sources')
  assert.equal(report.buildHash, process.env.TASK_ACCEPTANCE_BUILD_TREE_HASH,
    'Root-provided build tree hash must match all production assets')
  assert.equal(report.verifierHash, process.env.TASK_ACCEPTANCE_VERIFIER_HASH,
    'Root-provided verifier hash must match the final runner and fixture')
}
const stopChild = async () => {
  const owned = child
  if (!owned) return
  if (groupAlive(owned.pid)) {
    signalOwnedGroup(owned.pid, 'SIGTERM')
    for (let attempt = 0; attempt < 30 && groupAlive(owned.pid); attempt++) await delay(100)
    if (groupAlive(owned.pid)) {
      signalOwnedGroup(owned.pid, 'SIGKILL')
      for (let attempt = 0; attempt < 20 && groupAlive(owned.pid); attempt++) await delay(100)
    }
  }
  assert.equal(alive(owned.pid), false, 'Owned fixture child must actually exit')
  assert.equal(groupAlive(owned.pid), false, 'Owned fixture process group must actually exit')
  assert.equal(await waitClosed(backendPort), true, 'Owned fixture backend port must close')
  report.services.exits ??= []
  report.services.exits.push({
    pid: owned.pid,
    code: owned.exitCode,
    signal: owned.signalCode,
    exited: true,
    portClosed: true,
  })
  child = undefined
}
const startChild = async (mode) => {
  for (const host of ['127.0.0.1', '::1']) {
    assert.equal(await isClosed(backendPort, host), true,
      `Refuse occupied backend port ${backendPort} (${host})`)
    assert.equal(await isClosed(frontendPort, host), true,
      `Refuse occupied frontend port ${frontendPort} (${host})`)
  }
  child = spawn(path.join(root, '.venv/bin/python'), [
    'tests/task_acceptance_browser_server.py', tempRoot, String(backendPort), mode,
  ], {
    cwd: root,
    env: { ...process.env, PYTHONPATH: root },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  report.services.started = true
  child.stdout.on('data', (value) => { serviceLog += value })
  child.stderr.on('data', (value) => { serviceLog += value })
  for (let index = 0; index < 150; index++) {
    if (child.exitCode !== null) throw new Error(`Fixture exited: ${serviceLog}`)
    try {
      if ((await fetch(`${origin}/healthz`)).ok) return
    } catch {}
    await delay(100)
  }
  throw new Error(`Fixture readiness failed: ${serviceLog}`)
}
const attachPage = (value) => {
  value.setDefaultTimeout(20000)
  value.on('pageerror', (error) => report.browserErrors.push({
    type: 'pageerror', message: error.message,
  }))
  value.on('console', (message) => {
    if (message.type() !== 'error') return
    const record = { type: 'console', message: message.text() }
    if (/ERR_FAILED|status of (?:401|403|404|409|422)|(?:401|403|404|409|422) \(/i.test(record.message))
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
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }, { pathname, body })
  assert.equal(value.status, 200, JSON.stringify(value.body))
  return value.body
}
const screenshot = async (name) => {
  const file = `${name}.png`
  await page.screenshot({ path: path.join(evidence, file), fullPage: false })
  const data = await readFile(path.join(evidence, file))
  report.screenshots.push({
    file,
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
    sha256: hash(data),
  })
}
const acceptance = () => page.getByTestId('task-acceptance')
const acceptanceStatus = (label) => acceptance().locator(':scope > header').getByText(label, { exact: true })
const confirm = () => page.getByTestId('task-acceptance-confirm')
const openTask = async (taskId, requestId) => {
  await page.goto(`${origin}/#task/${taskId}${requestId ? `?taskAcceptanceRequest=${requestId}` : ''}`)
  await page.getByTestId('task-workspace').waitFor()
  await acceptance().getByRole('heading', { name: /Task delivery review|任务交付验收/, exact: true }).waitFor()
}
const runTerminal = async (runId) => {
  let detail
  for (let index = 0; index < 250; index++) {
    detail = await api(`/runs/${runId}`)
    if (['succeeded', 'failed', 'canceled'].includes(detail.run.status)) return detail
    await delay(50)
  }
  throw new Error(`Run did not finish: ${JSON.stringify(detail)}`)
}
const setupCodingSourceViaApi = async (task, model, requestId) => {
  const config = {
    model_id: model.id,
    writable: ['calculator.py'],
    tests: ['test_calculator.py'],
    profile: 'python-unittest',
    max_rounds: 1,
    test_timeout: 5,
    max_output_tokens: 2048,
  }
  const candidate = await api(`/tasks/${task.id}/coding/preview`, config)
  const job = await api(`/tasks/${task.id}/coding/prepare`, {
    ...config, request_id: requestId, preview_hash: candidate.candidate_hash,
  })
  const result = await api(`/tasks/${task.id}/coding/${requestId}/execute`, {
    candidate_hash: job.candidate_hash, consent: true,
  })
  const detail = await runTerminal(result.run_id)
  assert.equal(detail.run.status, 'succeeded', JSON.stringify(detail))
  const tests = detail.artifacts.filter((item) => item.kind === 'test_result')
    .map((item) => JSON.parse(item.content)).sort((a, b) => a.round - b.round)
  assert.deepEqual(tests.map((item) => item.passed), [false, true])
  assert.ok(tests.at(-1).tests_run > 0)
  report.apiOnlySourceFixtureSetup ??= []
  report.apiOnlySourceFixtureSetup.push({
    taskId: task.id, runId: detail.run.id,
    reason: 'Establish actual isolated coding evidence; acceptance actions below use the UI.',
    testRounds: tests.map((item) => ({
      round: item.round, passed: item.passed, exitCode: item.exit_code,
      testsRun: item.tests_run, profile: item.profile,
    })),
  })
  return detail
}
const reviewSourceReportViaUi = async (task, detail, expected = 'Delivery unreviewed') => {
  await openTask(task.id)
  const reportArtifact = detail.artifacts.find((item) => item.kind === 'report')
  assert.ok(reportArtifact)
  const link = acceptance().getByRole('link', {
    name: `Open source artifact: ${reportArtifact.title}`, exact: true,
  })
  assert.equal(await link.getAttribute('href'),
    `#run/${detail.run.id}?runArtifact=${reportArtifact.id}`)
  await link.click()
  await page.getByRole('button', { name: 'Accept', exact: true }).waitFor()
  const normalize = (value) => value.replace(/\s+/g, ' ').trim()
  assert.ok(normalize(await page.locator('.wb-artifact-content').innerText())
    .includes(normalize(reportArtifact.content)))
  const response = page.waitForResponse((value) =>
    value.url().endsWith(`/api/artifacts/${reportArtifact.id}/decision`) &&
    value.request().method() === 'POST' && value.status() === 200)
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await response
  assert.equal((await api(`/runs/${detail.run.id}`)).artifacts.find((item) =>
    item.id === reportArtifact.id).decision, 'accepted')
  await openTask(task.id)
  await acceptanceStatus(expected).waitFor()
  return reportArtifact
}
const previewDecisionViaUi = async (decision, notes) => {
  const field = acceptance().getByRole('textbox', { name: 'Review notes (required)', exact: true })
  await field.fill(notes)
  await field.focus()
  assert.equal(await field.evaluate((node) => node === document.activeElement), true)
  await acceptance().getByRole('button', {
    name: decision === 'accepted' ? 'Review & accept delivery' : 'Review & request rework',
    exact: true,
  }).click()
  await confirm().waitFor()
  assert.equal(await confirm().getByRole('checkbox').isChecked(), false)
  assert.ok((await confirm().innerText()).includes(notes))
  assert.equal(await confirm().getByRole('button', { name: 'Save human decision', exact: true }).isDisabled(), true)
}
const saveDecisionViaUi = async () => {
  const response = page.waitForResponse((value) =>
    /\/api\/tasks\/[^/]+\/acceptance\/decisions$/.test(new URL(value.url()).pathname) &&
    value.request().method() === 'POST')
  await confirm().getByRole('checkbox').check()
  await confirm().getByRole('button', { name: 'Save human decision', exact: true }).click()
  const result = await response
  assert.equal(result.status(), 200)
  const receipt = await result.json()
  assert.equal(receipt.state, 'applied', JSON.stringify(receipt))
  report.receipts.push(receipt)
  return receipt
}
const finishReceipt = async () => {
  const button = acceptance().getByRole('button', { name: 'Finish receipt review', exact: true })
  await button.waitFor()
  await button.click()
  await acceptance().getByTestId('task-acceptance-operation').waitFor({ state: 'detached' })
}
const currentMarker = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1] ?? '')
  .get('taskAcceptanceRequest')
const loseDecisionResponse = async (task) => {
  let resolveReceipt, rejectReceipt
  let count = 0
  const receipt = new Promise((resolve, reject) => { resolveReceipt = resolve; rejectReceipt = reject })
  const pattern = `**/api/tasks/${task.id}/acceptance/decisions`
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    count++
    try {
      const response = await route.fetch()
      const value = await response.json()
      assert.equal(response.status(), 200, JSON.stringify(value))
      await route.abort('failed')
      resolveReceipt(value)
    } catch (error) {
      rejectReceipt(error)
      await route.abort('failed').catch(() => {})
    }
  }
  await page.route(pattern, handler)
  return { receipt, count: () => count, stop: () => page.unroute(pattern, handler) }
}
const geometry = async (style, mode, width) => {
  await acceptance().getByRole('heading', { name: /Task delivery review|任务交付验收/, exact: true })
    .scrollIntoViewIfNeeded()
  await page.locator(`.wb-theme[data-style="${style}"][data-mode="${mode}"]`).waitFor()
  const value = await acceptance().evaluate((node) => {
    const theme = document.querySelector('.wb-theme')
    if (!theme) throw new Error('task_acceptance_theme_root_missing')
    const computed = getComputedStyle(node)
    const root = getComputedStyle(theme)
    const box = node.getBoundingClientRect()
    const overflow = [...node.querySelectorAll('*')].flatMap((item) => {
      const style = getComputedStyle(item)
      const rect = item.getBoundingClientRect()
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 &&
        (rect.left < -1 || rect.right > innerWidth + 1)
        ? [{ tag: item.tagName, text: item.textContent?.slice(0, 80), left: rect.left, right: rect.right }] : []
    })
    const textFit = [...node.querySelectorAll('button, a, p, code, h2, h3')].flatMap((item) => {
      const rect = item.getBoundingClientRect()
      return rect.width > 0 && item.scrollWidth > item.clientWidth + 2
        ? [{ tag: item.tagName, text: item.textContent?.slice(0, 80), scrollWidth: item.scrollWidth, clientWidth: item.clientWidth }] : []
    })
    return {
      style: theme.dataset.style, mode: theme.dataset.mode,
      locale: document.documentElement.lang, font: computed.fontFamily,
      color: computed.color, background: root.backgroundColor,
      surfaceToken: root.getPropertyValue('--wb-surface').trim(),
      radius: getComputedStyle(document.documentElement).getPropertyValue('--radius-container').trim(),
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      documentWidth: document.documentElement.scrollWidth,
      box: { left: box.left, top: box.top, width: box.width, height: box.height },
      overflow, textFit, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    }
  })
  assert.equal(value.style, style)
  assert.equal(value.mode, mode)
  assert.equal(value.locale, width === 390 ? 'zh-CN' : 'en')
  assert.ok(value.documentWidth <= width + 1, JSON.stringify(value))
  assert.deepEqual(value.overflow, [])
  assert.deepEqual(value.textFit, [])
  assert.equal(value.reducedMotion, true)
  assert.ok(value.box.top < value.viewportHeight && value.box.top + value.box.height > 0)
  report.geometry.push({ style, mode, width, ...value })
  if (style === 'gothic') {
    assert.equal(value.radius, '4px')
    assert.match(value.font, /Fustat/i)
  }
  await screenshot(`acceptance-${style}-${mode}-${width}`)
}
const themePass = async (style, mode, width) => {
  await page.evaluate(({ style, mode, width }) => {
    localStorage.setItem('mybot.style', style)
    localStorage.setItem('mybot.mode', mode)
    localStorage.setItem('mybot.locale', width === 390 ? 'zh' : 'en')
  }, { style, mode, width })
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
  await page.reload()
  await page.locator(`.wb-theme[data-style="${style}"][data-mode="${mode}"]`).waitFor()
  await geometry(style, mode, width)
  const notes = `Visible ${style}/${mode}/${width} human review notes 这是人工验收意见。`
  await acceptance().getByRole('textbox', { name: /Review notes \(required\)|验收意见（必填）/, exact: true }).fill(notes)
  const trigger = acceptance().getByRole('button', { name: /Review & accept delivery|核对并接受交付/, exact: true })
  await trigger.click()
  await confirm().waitFor()
  assert.equal(await confirm().getByRole('checkbox').isChecked(), false)
  const consent = confirm().getByRole('checkbox')
  await consent.scrollIntoViewIfNeeded()
  await consent.focus()
  assert.equal(await consent.evaluate((node) => node === document.activeElement), true)
  const dialogFacts = await confirm().evaluate((node) => {
    const dialog = node
    const box = dialog.getBoundingClientRect()
    return {
      width: innerWidth, height: innerHeight,
      left: box.left, right: box.right, top: box.top, bottom: box.bottom,
      scrollWidth: node.scrollWidth, clientWidth: node.clientWidth,
      consentInViewport: [...node.querySelectorAll('input,[role="checkbox"]')].some((item) => {
        const rect = item.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight
      }),
    }
  })
  assert.ok(dialogFacts.left >= -1 && dialogFacts.right <= width + 1, JSON.stringify(dialogFacts))
  assert.ok(dialogFacts.scrollWidth <= dialogFacts.clientWidth + 1, JSON.stringify(dialogFacts))
  assert.equal(dialogFacts.consentInViewport, true)
  report.geometry.push({ surface: 'confirmation', style, mode, width, ...dialogFacts })
  await screenshot(`confirmation-${style}-${mode}-${width}`)
  await page.keyboard.press('Escape')
  await confirm().waitFor({ state: 'detached' })
  assert.equal(await trigger.evaluate((node) => node === document.activeElement), true)
  assert.equal(await acceptance().getByRole('textbox', {
    name: /Review notes \(required\)|验收意见（必填）/, exact: true,
  }).inputValue(), notes)
  await acceptance().getByRole('button', { name: /Clear review draft|清除验收草稿/, exact: true }).click()
}

try {
  await mkdir(evidence, { recursive: false })
  evidenceCreated = true
  report.services.preflight = {
    backendIPv4Closed: await isClosed(backendPort, '127.0.0.1'),
    backendIPv6Closed: await isClosed(backendPort, '::1'),
    frontendIPv4Closed: await isClosed(frontendPort, '127.0.0.1'),
    frontendIPv6Closed: await isClosed(frontendPort, '::1'),
  }
  assert.equal(report.services.preflight.backendIPv4Closed, true)
  assert.equal(report.services.preflight.backendIPv6Closed, true)
  assert.equal(report.services.preflight.frontendIPv4Closed, true)
  assert.equal(report.services.preflight.frontendIPv6Closed, true)
  await captureHashes()
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'mybot-task-acceptance.'))
  report.services.temporaryRoot = tempRoot
  await startChild('fresh')
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE ?? '/usr/bin/google-chrome',
  })
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
  })
  context.on('page', attachPage)
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== origin)
      report.externalHttp.push(url.href)
    if (url.pathname.startsWith('/api/')) report.requests.push({
      method: request.method(),
      path: url.pathname,
      body: request.postDataJSON(),
    })
  })
  context.on('response', (response) => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/api/'))
      report.responses.push({ path: url.pathname, status: response.status() })
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.protocol.startsWith('http') && url.origin !== origin
      ? route.abort()
      : route.continue()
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
  assert.equal((await api('/bootstrap')).capabilities.task_acceptance_v1, true)
  await api('/task-acceptances?task_ids=[]', undefined, 422)
  check('final build serves the explicit Task acceptance capability and rejects malformed index input')
  const fixtureBefore = await fixture()
  assert.equal(fixtureBefore.requests.length, 0)

  const project = await api('/projects', {
    name: 'C04 actual delivery review project',
    directory: '.',
    goal: 'Review explicit requirements and actual confined test evidence.',
    notes: 'Owned temporary fixture. No production data or paid provider.',
  }, 201)
  const model = await api('/models', {
    name: 'C04 deterministic local response fixture',
    model: 'c04-owned-model',
    endpoint: 'http://127.0.0.1:1/owned-never-contact',
    key_env: '',
  }, 201)
  const task = await api('/tasks', {
    project_id: project.id,
    title: 'C04 delivery acceptance with actual isolated tests',
    goal: 'Correct only the selected calculator implementation and review the current delivery.',
    acceptance: 'The saved immutable addition test passes in the confined runner; a human reviews the final report, Diff and test evidence.',
    files: ['README.md', 'calculator.py', 'test_calculator.py'],
  }, 201)
  const source = await setupCodingSourceViaApi(task, model, 'c04-browser-main-source')
  await reviewSourceReportViaUi(task, source)
  for (const kind of ['diff', 'test_result']) {
    const artifact = source.artifacts.filter((item) => item.kind === kind)
      .sort((a, b) => kind === 'test_result'
        ? JSON.parse(b.content).round - JSON.parse(a.content).round
        : b.created_at.localeCompare(a.created_at))[0]
    assert.ok(artifact)
    await acceptance().getByRole('link', {
      name: `Open source artifact: ${artifact.title}`, exact: true,
    }).click()
    const content = page.locator('.wb-artifact-content')
    await content.getByRole('heading', { name: artifact.title, exact: true }).waitFor()
    if (kind === 'diff') {
      assert.ok((await page.getByTestId('coding-diff').innerText()).includes('return a + b'))
    } else {
      await content.getByText('Tests run', { exact: true }).waitFor()
      await content.getByText('Exit code', { exact: true }).waitFor()
      assert.ok((await page.getByTestId('coding-test-output').innerText()).includes('OK'))
    }
    await openTask(task.id)
  }
  const current = await api(`/tasks/${task.id}/acceptance`)
  assert.equal(current.status, 'unreviewed')
  assert.equal(current.snapshot.review.state, 'accepted')
  assert.equal(current.can_accept, true)
  const ledger = (detail) => ({
    run: detail.run, agents: detail.agents, calls: detail.calls,
    artifacts: detail.artifacts, events: detail.events,
  })
  const sourceLedger = ledger(await api(`/runs/${source.run.id}`))
  const sourceCalls = (await fixture()).requests.length
  const sourceStatus = await fixture()
  report.sourceLedgerBeforeHash = hash(JSON.stringify(sourceLedger))
  report.actualCodingEvidence = source.artifacts.filter((item) => item.kind === 'test_result')
    .map((item) => JSON.parse(item.content)).sort((a, b) => a.round - b.round)
  const facts = acceptance().getByTestId('task-acceptance-snapshot')
  assert.ok((await facts.innerText()).includes(task.goal))
  assert.ok((await facts.innerText()).includes(task.acceptance))
  for (const kind of ['diff', 'test_result', 'report'])
    assert.ok(current.snapshot.artifacts.some((item) => item.kind === kind))
  await previewDecisionViaUi('accepted',
    'Human checked the saved requirement, exact report, Diff, and actual final passing test evidence.')
  assert.ok((await confirm().innerText()).includes(task.acceptance))
  assert.ok((await confirm().innerText()).includes(source.run.id))
  await screenshot('main-acceptance-confirm')
  const firstReceipt = await saveDecisionViaUi()
  assert.equal(currentMarker(), firstReceipt.request_id)
  assert.equal((await fixture()).requests.length, sourceCalls)
  await finishReceipt()
  await acceptanceStatus('Delivery accepted').waitFor()
  await page.reload()
  await acceptanceStatus('Delivery accepted').waitFor()
  const history = page.getByTestId('task-acceptance-history')
  await history.getByRole('button', { name: 'View original review v1', exact: true }).click()
  const originalDialog = page.getByRole('dialog', { name: 'Original human review v1', exact: true })
  await originalDialog.waitFor()
  assert.ok((await originalDialog.innerText()).includes(firstReceipt.request_id))
  assert.ok((await originalDialog.innerText()).includes(firstReceipt.decision.notes))
  await page.getByRole('button', { name: 'Close original review', exact: true }).click()
  assert.deepEqual(await api(`/tasks/${task.id}/acceptance/operations/${firstReceipt.request_id}`), firstReceipt)
  check('actual report review precedes Task notes, frozen preview, fresh consent, accepted receipt, reload and exact immutable history')

  await previewDecisionViaUi('changes_requested', 'A human requests a focused rework of this same Task.')
  const reworkReceipt = await saveDecisionViaUi()
  assert.equal(reworkReceipt.decision.revision, 2)
  await finishReceipt()
  await acceptance().getByRole('button', { name: 'Continue work in this Task', exact: true }).click()
  await page.getByTestId('task-conversation').getByRole('textbox', {
    name: 'Supplemental requirements', exact: true,
  }).waitFor()
  assert.ok(page.url().includes(`#task/${task.id}`))
  assert.equal(await page.getByTestId('task-conversation').getByRole('textbox', {
    name: 'Supplemental requirements', exact: true,
  }).inputValue(), '')
  assert.equal((await fixture()).requests.length, sourceCalls)
  assert.equal((await api(`/tasks/${task.id}/turns`)).total, 0)
  check('rework saves a separate human record and opens the same Task conversation with empty composer and zero model calls')

  const newSource = await setupCodingSourceViaApi(task, model, 'c04-browser-new-source')
  await openTask(task.id)
  await acceptanceStatus('Delivery review stale').waitFor()
  await reviewSourceReportViaUi(task, newSource, 'Delivery review stale')
  await acceptanceStatus('Delivery review stale').waitFor()
  const afterNewSourceCalls = (await fixture()).requests.length
  await previewDecisionViaUi('accepted', 'Fresh manual review accepts this exact new source only.')
  const freshReceipt = await saveDecisionViaUi()
  assert.equal(freshReceipt.decision.revision, 3)
  assert.equal(freshReceipt.decision.snapshot.run.id, newSource.run.id)
  await finishReceipt()
  assert.equal((await fixture()).requests.length, afterNewSourceCalls)
  check('a new actual source makes the prior verdict stale and requires another manual preview, fresh consent and source-bound record')

  await page.goto(`${origin}/#workbench`)
  await page.getByRole('button', { name: task.title, exact: true }).first().waitFor()
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: task.title, exact: true }) })
  await row.getByText('Delivery accepted', { exact: true }).waitFor()
  await page.getByRole('button', { name: task.title, exact: true }).first().click()
  const inspector = page.locator('.wf-task-inspector')
  await inspector.getByText('Delivery accepted', { exact: true }).waitFor()
  assert.ok((await inspector.innerText()).includes('Completed'))
  await screenshot('main-current-list-inspector')
  check('the actual current-page list and Inspector show Task acceptance independently from the persisted Run execution badge')
  await openTask(task.id)

  await previewDecisionViaUi('changes_requested', 'Response loss keeps the original request identity.')
  const lost = await loseDecisionResponse(task)
  await confirm().getByRole('checkbox').check()
  await confirm().getByRole('button', { name: 'Save human decision', exact: true }).click()
  const lostReceipt = await lost.receipt
  await lost.stop()
  const originalId = currentMarker()
  assert.equal(originalId, lostReceipt.request_id)
  assert.equal(lost.count(), 1)
  const exactOperation = `**/api/tasks/${task.id}/acceptance/operations/${originalId}`
  const malformedOperation = (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ schema_version: 1, unit: 'task_acceptance_operation', request_id: originalId }),
  })
  await page.route(exactOperation, malformedOperation)
  await page.reload()
  await acceptance().getByRole('button', { name: 'Check original acceptance receipt', exact: true }).waitFor()
  assert.equal(await acceptance().getByRole('button', { name: 'Finish receipt review', exact: true }).count(), 0)
  assert.equal(currentMarker(), originalId)
  await page.unroute(exactOperation, malformedOperation)
  const missing = (route) => route.fulfill({
    status: 404, contentType: 'application/json',
    body: JSON.stringify({ detail: { code: 'task_acceptance_operation_unavailable' } }),
  })
  await page.route(exactOperation, missing)
  const beforeReloadWrites = report.requests.filter((item) => item.method === 'POST' &&
    item.path.endsWith('/acceptance/decisions')).length
  await page.reload()
  await acceptance().getByRole('button', { name: 'Check original acceptance receipt', exact: true }).waitFor()
  await acceptance().getByRole('button', { name: 'Check original acceptance receipt', exact: true }).click()
  await acceptance().getByRole('alert').filter({ hasText: /404/ }).waitFor()
  assert.equal(currentMarker(), originalId)
  assert.equal(report.requests.filter((item) => item.method === 'POST' &&
    item.path.endsWith('/acceptance/decisions')).length, beforeReloadWrites)
  await page.unroute(exactOperation, missing)
  await acceptance().getByRole('button', { name: 'Check original acceptance receipt', exact: true }).click()
  await finishReceipt()
  report.receipts.push(lostReceipt)
  check('lost decision response and repeated original-ID 404/reload stay locked without a replacement POST, then settle by exact original GET')

  await previewDecisionViaUi('accepted', 'CAS rejection is an original-ID receipt.')
  const frozenCandidate = await confirm().innerText()
  assert.ok(frozenCandidate.includes('CAS rejection'))
  const competing = await api(`/tasks/${task.id}/acceptance/preview`, {
    decision: 'changes_requested', notes: 'Explicit competing human decision fixture.',
  })
  await api(`/tasks/${task.id}/acceptance/decisions`, {
    request_id: 'c04-browser-competing-human',
    decision: competing.decision, notes: competing.notes,
    expected_revision: competing.expected_revision,
    candidate_hash: competing.candidate_hash, consent: true,
  })
  const rejectedResponse = page.waitForResponse((value) =>
    value.url().endsWith(`/api/tasks/${task.id}/acceptance/decisions`) &&
    value.request().method() === 'POST')
  await confirm().getByRole('checkbox').check()
  await confirm().getByRole('button', { name: 'Save human decision', exact: true }).click()
  const rejected = await (await rejectedResponse).json()
  assert.equal(rejected.state, 'rejected')
  assert.equal(rejected.error, 'task_acceptance_revision_conflict')
  assert.equal(rejected.decision, null)
  await acceptance().getByRole('alert').filter({ hasText: /Decision rejected/ }).waitFor()
  await finishReceipt()
  report.receipts.push(rejected)
  check('concurrent newer human decision causes a visible known CAS rejection receipt with no invented Decision')

  await acceptance().getByRole('textbox', { name: 'Review notes (required)', exact: true })
    .fill('Unsaved review notes survive a denied navigation.')
  await page.waitForFunction(() => {
    const section = document.querySelector('[data-testid="task-acceptance"]')
    const button = [...section.querySelectorAll('button')].find((node) =>
      node.textContent === 'Review & accept delivery')
    return button && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
  })
  assert.equal(await acceptance().getByRole('textbox', {
    name: 'Review notes (required)', exact: true,
  }).inputValue(), 'Unsaved review notes survive a denied navigation.')
  await page.locator('a[href="#workbench"]').first().click()
  await page.getByText('Discard review draft?', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Keep reviewing', exact: true })
    .filter({ hasText: 'Keep reviewing' }).click()
  assert.equal(await acceptance().getByRole('textbox', {
    name: 'Review notes (required)', exact: true,
  }).inputValue(), 'Unsaved review notes survive a denied navigation.')
  await acceptance().getByRole('button', { name: 'Clear review draft', exact: true }).click()
  check('dirty review notes use the shared navigation guard and remain intact after Keep reviewing')

  let releasePreview, seenPreview, finishedPreview
  const previewSeen = new Promise((resolve) => { seenPreview = resolve })
  const previewFinished = new Promise((resolve) => { finishedPreview = resolve })
  const heldPattern = `**/api/tasks/${task.id}/acceptance/preview`
  const heldPreview = async (route) => {
    seenPreview()
    await new Promise((resolve) => { releasePreview = resolve })
    try { await route.continue() } catch (error) {
      report.heldRouteError = String(error)
    } finally { finishedPreview() }
  }
  await page.route(heldPattern, heldPreview)
  await acceptance().getByRole('textbox', { name: 'Review notes (required)', exact: true })
    .fill('Busy preview stays on its protected original page.')
  await acceptance().getByRole('button', { name: 'Review & accept delivery', exact: true }).click()
  await previewSeen
  const busyPage = page
  const busyUrl = page.url()
  await page.keyboard.press('Escape')
  await page.evaluate(() => history.back())
  await delay(150)
  assert.equal(page.url(), busyUrl)
  assert.equal(await acceptance().count(), 1)
  page = await context.newPage()
  await openTask(task.id)
  const beforeCapability = report.requests.filter((item) =>
    item.method === 'POST' && item.path.includes('/acceptance/')).length
  const withdraw = async (route) => {
    const response = await route.fetch()
    const value = await response.json()
    value.capabilities.task_acceptance_v1 = false
    await route.fulfill({ response, json: value })
  }
  await page.route('**/api/bootstrap', withdraw)
  await page.reload()
  await page.getByTestId('task-workspace').waitFor()
  assert.equal(await page.getByTestId('task-acceptance').count(), 0)
  assert.equal(report.requests.filter((item) =>
    item.method === 'POST' && item.path.includes('/acceptance/')).length, beforeCapability)
  await page.unroute('**/api/bootstrap', withdraw)
  await page.reload()
  await acceptance().waitFor()
  const malformedCurrent = (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ schema_version: 1, unit: 'task_acceptance', task_id: task.id }),
  })
  const currentPattern = `**/api/tasks/${task.id}/acceptance`
  await page.route(currentPattern, malformedCurrent)
  await page.reload()
  await acceptance().getByRole('alert').filter({
    hasText: 'Delivery review is unavailable.',
  }).waitFor()
  assert.equal(await acceptance().getByRole('button', {
    name: 'Review & accept delivery', exact: true,
  }).count(), 0)
  await page.unroute(currentPattern, malformedCurrent)
  await page.reload()
  await acceptance().waitFor()
  const malformedPreview = (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ schema_version: 1, unit: 'task_acceptance_candidate', task_id: task.id }),
  })
  await page.route(heldPattern, malformedPreview)
  await acceptance().getByRole('textbox', { name: 'Review notes (required)', exact: true })
    .fill('Malformed successful candidates never reach consent.')
  await acceptance().getByRole('button', { name: 'Review & accept delivery', exact: true }).click()
  await acceptance().getByRole('alert').filter({
    hasText: 'The acceptance candidate could not be validated.',
  }).waitFor()
  assert.equal(await confirm().count(), 0)
  await page.unroute(heldPattern, malformedPreview)
  await acceptance().getByRole('button', { name: 'Clear review draft', exact: true }).click()
  check('busy preview preserves the protected original page; a separate page verifies capability withdrawal and strict malformed200 current/candidate failures')

  const hardAuth = (route) => route.fulfill({
    status: 403, contentType: 'application/json',
    body: JSON.stringify({ detail: { code: 'owned_expected_auth_revocation' } }),
  })
  await page.route(currentPattern, hardAuth)
  await acceptance().getByRole('button', { name: 'Refresh delivery evidence', exact: true }).click()
  await acceptance().getByRole('alert').filter({
    hasText: 'Delivery review is unavailable.',
  }).waitFor()
  assert.equal(await acceptance().getByTestId('task-acceptance-snapshot').count(), 0)
  assert.equal(await acceptance().getByRole('textbox', {
    name: 'Review notes (required)', exact: true,
  }).count(), 0)
  await page.unroute(currentPattern, hardAuth)
  await page.close()
  page = busyPage
  releasePreview()
  await previewFinished
  await page.unroute(heldPattern, heldPreview)
  assert.equal(report.heldRouteError, undefined)
  await confirm().waitFor()
  await page.keyboard.press('Escape')
  await acceptance().getByRole('button', { name: 'Clear review draft', exact: true }).click()
  check('hard authentication clears private acceptance evidence/controls, and the held original preview completes without route errors')

  await previewDecisionViaUi('accepted', 'A currentness race withdraws preview and consent.')
  await confirm().getByRole('checkbox').check()
  await fixture('/fixture/drift', { kind: 'task', id: task.id })
  await confirm().waitFor({ state: 'detached' })
  await acceptance().getByRole('alert').filter({
    hasText: 'Requirements, source or admission facts changed.',
  }).waitFor()
  assert.equal(await acceptance().getByRole('textbox', {
    name: 'Review notes (required)', exact: true,
  }).inputValue(), 'A currentness race withdraws preview and consent.')
  await acceptance().getByRole('button', { name: 'Clear review draft', exact: true }).click()
  check('changed actual Task requirements withdraw the frozen candidate and checked consent while retaining unsent notes')

  let releaseCurrent, seenCurrent, finishedCurrent
  const lateSeen = new Promise((resolve) => { seenCurrent = resolve })
  const lateFinished = new Promise((resolve) => { finishedCurrent = resolve })
  const lateCurrent = async (route) => {
    const response = await route.fetch()
    seenCurrent()
    await new Promise((resolve) => { releaseCurrent = resolve })
    try { await route.fulfill({ response }) } catch (error) {
      report.lateRouteError = String(error)
    } finally { finishedCurrent() }
  }
  await page.route(currentPattern, lateCurrent)
  await acceptance().getByRole('button', { name: 'Refresh delivery evidence', exact: true }).click()
  await lateSeen
  await page.locator('a[href="#workbench"]').first().click()
  await page.getByRole('button', { name: task.title, exact: true }).first().waitFor()
  releaseCurrent()
  await lateFinished
  await page.unroute(currentPattern, lateCurrent)
  assert.equal(report.lateRouteError, undefined)
  assert.equal(await page.getByTestId('task-workspace').count(), 0)
  await openTask(task.id)
  check('a late actual current-evidence response cannot restore private Task content after navigation')

  const appearanceNotes = 'Appearance changes retain this unsent human review draft.'
  await acceptance().getByRole('textbox', { name: 'Review notes (required)', exact: true }).fill(appearanceNotes)
  await page.getByRole('button', { name: 'Preferences', exact: true }).click()
  const preferences = page.getByRole('dialog', { name: 'Preferences', exact: true })
  await preferences.waitFor()
  for (const style of ['Zira', 'Gothic', 'Neutral']) {
    await preferences.getByRole('radio', { name: style, exact: true }).click()
    await page.locator(`.wb-theme[data-style="${style.toLowerCase()}"]`).waitFor()
    for (const mode of ['Dark', 'Light']) {
      await preferences.getByRole('radio', { name: mode, exact: true }).click()
      await page.locator(`.wb-theme[data-mode="${mode.toLowerCase()}"]`).waitFor()
      assert.equal(await acceptance().locator('textarea').inputValue(), appearanceNotes)
    }
  }
  await page.keyboard.press('Escape')
  await preferences.waitFor({ state: 'detached' })
  await acceptance().getByRole('button', { name: 'Clear review draft', exact: true }).click()
  check('actual appearance controls switch three styles and both modes without remounting or losing unsent Task review notes')

  for (const style of ['neutral', 'zira', 'gothic'])
    for (const mode of ['light', 'dark'])
      for (const width of [1440, 390])
        await themePass(style, mode, width)
  check('three styles and both modes across English1440 and Chinese390 have computed tokens/font/radius, visible meaningful content and no overflowing text')
  report.gothicPalette = 'Pinned @astryxdesign/theme-gothic uses scalar surface/text colors in both modes; the selected mode, Fustat font and 4px radius are independently verified.'

  const statusAfter = await fixture()
  assert.deepEqual(statusAfter.original_hashes, statusAfter.current_hashes)
  assert.equal(statusAfter.requests.length, afterNewSourceCalls)
  const sourceLedgerAfter = ledger(await api(`/runs/${source.run.id}`))
  report.sourceLedgerAfterHash = hash(JSON.stringify(sourceLedgerAfter))
  assert.equal(report.sourceLedgerAfterHash, report.sourceLedgerBeforeHash)
  for (const table of ['runs', 'agents', 'calls', 'artifacts'])
    assert.ok(statusAfter.counts[table] >= sourceStatus.counts[table])
  assert.deepEqual(report.externalHttp, [])
  assert.deepEqual(report.browserErrors, [])
  const beforeHashes = {
    sourceHashes: structuredClone(report.sourceHashes),
    buildHashes: structuredClone(report.buildHashes),
    verifierHashes: structuredClone(report.verifierHashes),
  }
  await captureHashes()
  assert.deepEqual(report.sourceHashes, beforeHashes.sourceHashes)
  assert.deepEqual(report.buildHashes, beforeHashes.buildHashes)
  assert.deepEqual(report.verifierHashes, beforeHashes.verifierHashes)
  report.beforeAfterHashesMatch = true
  report.noPaidModelOrPhysicalPhoneQualityClaim = true
  report.acceptanceComplete = true
  report.status = 'passed'
} catch (error) {
  failure = error
  report.status = 'failed'
  report.error = String(error?.stack ?? error)
  if (page && evidenceCreated) {
    report.failureDom = await page.locator('body').innerText().catch(() => '')
    await screenshot('failure').catch(() => {})
  }
} finally {
  if (page) await page.close().catch(() => {})
  if (context) await context.close().catch(() => {})
  if (browser) await browser.close().catch(() => {})
  await stopChild().catch((error) => {
    report.cleanupError = String(error?.stack ?? error)
    failure ??= error
    report.status = 'failed'
    report.acceptanceComplete = false
  })
  report.fixtureStatus = tempRoot && child === undefined ? 'stopped' : 'unknown'
  report.services.backendIPv4Closed = await isClosed(backendPort, '127.0.0.1')
  report.services.backendIPv6Closed = await isClosed(backendPort, '::1')
  report.services.frontendIPv4Closed = await isClosed(frontendPort, '127.0.0.1')
  report.services.frontendIPv6Closed = await isClosed(frontendPort, '::1')
  report.services.noOwnedChild = child === undefined
  report.services.stopped = report.services.started && report.services.noOwnedChild &&
    report.services.backendIPv4Closed && report.services.backendIPv6Closed &&
    report.services.frontendIPv4Closed && report.services.frontendIPv6Closed
  if (report.services.started && !report.services.stopped) {
    report.status = 'failed'
    report.acceptanceComplete = false
    failure ??= new Error('Owned process group or reserved-port cleanup was not confirmed')
  }
  if (evidenceCreated) {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(path.join(evidence, 'verification.json'),
      JSON.stringify(report, null, 2), 'utf8')
  }
}
if (failure) throw failure
