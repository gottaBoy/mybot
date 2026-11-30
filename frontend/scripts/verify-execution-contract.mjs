import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const rootDir = path.resolve(new URL('../..', import.meta.url).pathname)
const backendPort = Number(process.env.EXECUTION_CONTRACT_BACKEND_PORT ?? 4199)
const frontendPort = Number(process.env.EXECUTION_CONTRACT_FRONTEND_PORT ?? 5179)
const token = 'c01-browser-fixture-token'
const backend = `http://127.0.0.1:${backendPort}`
const production =
  process.env.EXECUTION_CONTRACT_FRONTEND_MODE === 'production'
const base = production ? backend : `http://127.0.0.1:${frontendPort}`
const evidenceDir = path.resolve(
  process.env.EXECUTION_CONTRACT_EVIDENCE_DIR ??
    'frontend/evidence/execution-contracts-2026-11-30',
)
const playwrightPath =
  process.env.PLAYWRIGHT_MODULE ??
  '/tmp/mybot-browser-tools/node_modules/playwright/index.mjs'
const { chromium } = await import(pathToFileURL(playwrightPath).href)

const report = {
  fixture: true,
  generatedAt: new Date().toISOString(),
  runtime:
    'Application HTTP, SQLite, worker, coding test runner and browser are real; provider text/native responses are deterministic model fixtures.',
  checks: [],
  modes: [],
  geometry: [],
  screenshots: [],
  errors: [],
  externalRequests: [],
  services: {
    backendPort,
    frontendPort,
    frontendMode: production ? 'production' : 'development',
    stopped: false,
  },
}
const check = (name) => {
  report.checks.push(name)
  console.log(`PASS ${name}`)
}
assert.ok(![4180, 5173].includes(backendPort), 'never use the primary backend/frontend ports')
assert.ok(![4180, 5173].includes(frontendPort), 'never use the primary backend/frontend ports')
let tempRoot
let backendProcess = null
let frontendProcess = null
let browser = null
let context = null
let page = null
let serviceOutput = ''
const waitFor = async (url) => {
  for (let index = 0; index < 120; index += 1) {
    if (
      (backendProcess && backendProcess.exitCode !== null) ||
      (frontendProcess && frontendProcess.exitCode !== null)
    )
      throw new Error(serviceOutput)
    try {
      if ((await fetch(url)).ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for ${url}\n${serviceOutput}`)
}
async function startFixture() {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'mybot-execution-contract.'))
  backendProcess = spawn(
    path.join(rootDir, '.venv/bin/python'),
    [
      'tests/execution_contract_browser_server.py',
      tempRoot,
      String(backendPort),
      token,
      ...(production ? ['production'] : []),
    ],
    {
      cwd: rootDir,
      env: { ...process.env, PYTHONPATH: rootDir },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  )
  frontendProcess = production
    ? null
    : spawn(
        'pnpm',
        [
          'dev',
          '--host',
          '127.0.0.1',
          '--port',
          String(frontendPort),
          '--strictPort',
        ],
        {
          cwd: path.join(rootDir, 'frontend'),
          env: { ...process.env, MYBOT_BACKEND_URL: backend },
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: true,
        },
      )
  for (const process of [backendProcess, frontendProcess].filter(Boolean)) {
    process.stdout.on('data', (value) => {
      serviceOutput += value.toString()
    })
    process.stderr.on('data', (value) => {
      serviceOutput += value.toString()
    })
  }
  await waitFor(`${backend}/healthz`)
  await waitFor(`${base}/`)
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE ?? '/usr/bin/google-chrome',
  })
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
  })
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== new URL(base).origin)
      report.externalRequests.push(url.href)
  })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.protocol.startsWith('http') && url.origin !== new URL(base).origin)
      return route.abort()
    return route.continue()
  })
  page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (error) => report.errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') report.errors.push(message.text())
  })
}

async function api(pathname, body) {
  return page.evaluate(
    async ({ pathname, body }) => {
      const response = await fetch(`/api${pathname}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Workbench-Request': '1',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      let data
      try {
        data = await response.json()
      } catch {
        data = null
      }
      return { status: response.status, data }
    },
    { pathname, body },
  )
}
async function read(pathname) {
  const response = await api(pathname)
  assert.equal(response.status, 200, JSON.stringify(response.data))
  return response.data
}
async function post(pathname, body, status = 200) {
  const response = await api(pathname, body)
  assert.equal(response.status, status, JSON.stringify(response.data))
  return response.data
}
async function pollRun(id) {
  let detail
  for (let index = 0; index < 240; index += 1) {
    detail = await read(`/runs/${id}`)
    if (['succeeded', 'failed', 'canceled', 'paused'].includes(detail.run.status))
      return detail
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Run ${id} did not settle: ${JSON.stringify(detail)}`)
}
async function createTask(projectId, title, goal, files) {
  return (
    await post('/tasks', {
      project_id: projectId,
      title,
      goal,
      acceptance: 'The local fixture must expose a truthful execution contract.',
      files,
    }, 201)
  )
}
async function openRun(id) {
  await page.goto(`${base}/#run/${id}`)
  await page.getByTestId('run-execution').waitFor()
  const detail = await read(`/runs/${id}`)
  assert.equal(detail.run.task_id, detail.task.id)
  return detail
}
async function projection(id, expectedHarness, expectedScope) {
  const detail = await openRun(id)
  const panel = page.getByTestId('run-execution')
  await panel.locator('summary').focus()
  await page.keyboard.press('Enter')
  assert.equal(await panel.evaluate((node) => node.open), true)
  assert.match(await panel.innerText(), new RegExp(expectedHarness))
  const scopePattern =
    expectedScope === 'No tools'
      ? /无工具|No tools/
      : expectedScope === 'Isolated tests'
        ? /隔离测试|Isolated tests/
        : /冻结文件读取与搜索|Frozen file read & search/
  assert.match(await panel.innerText(), scopePattern)
  report.modes.push({
    id,
    harness: expectedHarness,
    scope: expectedScope,
    taskId: detail.task.id,
  })
  return detail
}
async function geometry(style, mode, width) {
  await page.evaluate(
    ({ style, mode, width }) => {
      localStorage.setItem('mybot.style', style)
      localStorage.setItem('mybot.mode', mode)
      localStorage.setItem('mybot.locale', width === 390 ? 'zh' : 'en')
    },
    { style, mode, width },
  )
  await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 })
  await page.reload()
  await page.getByTestId('run-execution').waitFor()
  const panel = page.getByTestId('run-execution')
  if (!(await panel.evaluate((node) => node.open)))
    await panel.locator('summary').click()
  const value = await page.evaluate(() => {
    const root = document.querySelector('.wb-theme')
    const panel = document.querySelector('[data-testid="run-execution"]')
    const computed = getComputedStyle(panel)
    const outOfBounds = [...document.querySelectorAll(
      '[data-testid="run-execution"],[data-testid="run-execution"] summary,.wb-run-heading,.wb-details',
    )]
      .map((node) => {
        const box = node.getBoundingClientRect()
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }
      })
      .filter((box) => box.left < -1 || box.right > innerWidth + 1)
    return {
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      outOfBounds,
      color: computed.color,
      font: computed.fontFamily,
      radius: getComputedStyle(root).getPropertyValue('--radius-container').trim(),
    }
  })
  assert.ok(value.document <= value.viewport + 1, JSON.stringify(value))
  assert.deepEqual(value.outOfBounds, [], JSON.stringify(value))
  report.geometry.push({ style, mode, width, ...value })
}

try {
  await startFixture()
  await page.goto(base)
  await post('/auth', { token })
  await page.reload()
  const bootstrap = await read('/bootstrap')
  assert.equal(bootstrap.capabilities.execution_contract_v1, true)
  const project = await post('/projects', {
    name: 'C01 browser project',
    goal: 'Verify execution contracts',
    directory: '.',
    notes: 'Disposable fixture',
  }, 201)
  const chatModel = await post('/models', {
    name: 'C01 browser chat',
    kind: 'chat_completions',
    endpoint: 'http://127.0.0.1:9999/v1',
    model: 'c01-browser-chat',
  }, 201)
  const piModel = await post('/models', {
    name: 'C01 browser Pi',
    kind: 'pi_sdk',
    endpoint: 'http://127.0.0.1:9999/v1',
    model: 'c01-browser-pi',
  }, 201)

  const researchTask = await createTask(project.id, 'C01 research', 'Run local research', ['README.md'])
  const researchPreview = await post(`/tasks/${researchTask.id}/preview`, {})
  const research = await post(`/tasks/${researchTask.id}/runs`, {
    coordinator_model: chatModel.id,
    researcher_model: chatModel.id,
    reviewer_model: chatModel.id,
    consent: true,
    request_id: 'c01-browser-research',
    context_hash: researchPreview.context_hash,
  }, 201)
  const researchDetail = await pollRun(research.id)
  assert.equal(researchDetail.run.status, 'succeeded', researchDetail.run.error)
  assert.equal(researchDetail.execution.harness.id, 'local-superagent')
  await projection(research.id, 'local-superagent', 'No tools')
  check('research run and exact local-superagent projection')

  const codingTask = await createTask(
    project.id,
    'C01 coding',
    'Run isolated coding',
    ['calculator.py', 'test_calculator.py'],
  )
  const codingConfig = {
    model_id: chatModel.id,
    writable: ['calculator.py'],
    tests: ['test_calculator.py'],
    profile: 'python-unittest',
    max_rounds: 1,
    test_timeout: 5,
    max_output_tokens: 2048,
  }
  const codingPreview = await post(`/tasks/${codingTask.id}/coding/preview`, codingConfig)
  const codingJob = await post(`/tasks/${codingTask.id}/coding/prepare`, {
    ...codingConfig,
    request_id: 'c01-browser-coding',
    preview_hash: codingPreview.candidate_hash,
  })
  const codingReceipt = await post(`/tasks/${codingTask.id}/coding/c01-browser-coding/execute`, {
    candidate_hash: codingJob.candidate_hash,
    consent: true,
  })
  const codingDetail = await pollRun(codingReceipt.run_id)
  assert.equal(codingDetail.run.status, 'succeeded', codingDetail.run.error)
  const tests = codingDetail.artifacts
    .filter((artifact) => artifact.kind === 'test_result')
    .map((artifact) => JSON.parse(artifact.content))
    .sort((left, right) => left.round - right.round)
  assert.deepEqual(tests.map((item) => item.passed), [false, true])
  assert.equal(codingDetail.execution.harness.id, 'isolated-coding')
  await projection(codingReceipt.run_id, 'isolated-coding', 'Isolated tests')
  check('coding run proves fail-fix-pass and isolated_tests scope')

  const suggestionTask = await createTask(
    project.id,
    'C01 suggestion',
    'Run a plan suggestion',
    ['README.md'],
  )
  const suggestionConfig = {
    model_id: chatModel.id,
    files: ['README.md'],
    max_calls: 1,
    max_output_tokens: 1200,
    call_timeout_seconds: 30,
  }
  const suggestionPreview = await post(`/tasks/${suggestionTask.id}/plan-suggestions/preview`, suggestionConfig)
  const suggestionJob = await post(`/tasks/${suggestionTask.id}/plan-suggestions/prepare`, {
    request_id: 'c01-browser-suggestion',
    preview_hash: suggestionPreview.preview_hash,
    candidate_hash: suggestionPreview.candidate_hash,
    config: suggestionPreview.config,
    consent: true,
  })
  const suggestionReceipt = await post(`/tasks/${suggestionTask.id}/plan-suggestions/c01-browser-suggestion/execute`, {
    request_id: 'c01-browser-suggestion',
    candidate_hash: suggestionJob.candidate_hash,
    consent: true,
  })
  const suggestionDetail = await pollRun(suggestionReceipt.run_id)
  assert.equal(suggestionDetail.run.status, 'succeeded', suggestionDetail.run.error)
  assert.equal(suggestionDetail.execution.harness.id, 'plan-suggestion-v1')
  await projection(suggestionReceipt.run_id, 'plan-suggestion-v1', 'No tools')
  assert.equal(await page.getByRole('button', { name: 'Pause' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Resume' }).count(), 0)
  check('suggestion run is cancel-only in the same Task-independent tree')

  const piTask = await createTask(project.id, 'C01 Pi', 'Run Pi snapshot tools', ['README.md'])
  const piConfig = {
    model_id: piModel.id,
    files: ['README.md'],
    max_calls: 2,
    max_tool_calls: 2,
    max_tool_result_bytes: 2048,
    max_output_tokens: 1200,
    call_timeout_seconds: 30,
    minutes: 2,
  }
  const piPreview = await post(`/tasks/${piTask.id}/pi-tools/preview`, piConfig)
  const piJob = await post(`/tasks/${piTask.id}/pi-tools/prepare`, {
    ...piConfig,
    request_id: 'c01-browser-pi',
    preview_hash: piPreview.candidate_hash,
  })
  const piReceipt = await post(`/tasks/${piTask.id}/pi-tools/c01-browser-pi/execute`, {
    candidate_hash: piJob.candidate_hash,
    consent: true,
  })
  const piDetail = await pollRun(piReceipt.run_id)
  assert.equal(piDetail.run.status, 'succeeded', piDetail.run.error)
  assert.equal(piDetail.execution.harness.id, 'pi-tools-v1')
  await projection(piReceipt.run_id, 'pi-tools-v1', 'Frozen file read & search')
  assert.equal(await page.getByRole('button', { name: 'Pause' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Resume' }).count(), 0)
  check('Pi run uses native_tools projection and frozen_read_search scope')

  // A held research request proves the live pause boundary and leaves source
  // and the recorded model binding untouched.
  await fetch(`${backend}/fixture/execution-contract-delay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seconds: 0.4 }),
  })
  const heldTask = await createTask(project.id, 'C01 held research', 'Pause a live research run', ['README.md'])
  const heldPreview = await post(`/tasks/${heldTask.id}/preview`, {})
  const held = await post(`/tasks/${heldTask.id}/runs`, {
    coordinator_model: chatModel.id,
    researcher_model: chatModel.id,
    reviewer_model: chatModel.id,
    consent: true,
    request_id: 'c01-browser-held',
    context_hash: heldPreview.context_hash,
  }, 201)
  await page.goto(`${base}/#run/${held.id}`)
  await page.getByTestId('run-execution').waitFor()
  for (let index = 0; index < 80; index += 1) {
    const detail = await read(`/runs/${held.id}`)
    if (['running', 'pause_requested'].includes(detail.run.status)) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const pauseButton = page.getByRole('button', { name: /Pause|暂停/ })
  if (await pauseButton.count()) {
    await pauseButton.click()
    await pollRun(held.id)
    const paused = await read(`/runs/${held.id}`)
    assert.ok(['paused', 'pause_requested'].includes(paused.run.status))
    check('research pause is exposed as a boundary control')
  } else {
    throw new Error('Expected live research Pause control')
  }

  // Missing execution data is fail-closed once the Bootstrap capability is
  // advertised; older servers without the capability retain legacy parsing.
  const malformed = async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    delete body.execution
    await route.fulfill({
      status: response.status(),
      headers: response.headers(),
      body: JSON.stringify(body),
    })
  }
  await page.route(`**/api/runs/${research.id}`, malformed)
  await page.goto(`${base}/#run/${research.id}`)
  await page.waitForTimeout(150)
  assert.equal(await page.getByTestId('run-execution').count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Pause' }).count(), 0)
  await page.unroute(`**/api/runs/${research.id}`, malformed)
  check('malformed required projection clears execution details and controls')

  for (const style of ['neutral', 'zira', 'gothic']) {
    for (const mode of ['light', 'dark']) {
      for (const width of [1440, 390]) await geometry(style, mode, width)
    }
  }
  assert.deepEqual(
    [...new Set(report.geometry.map((item) => item.style))].sort(),
    ['gothic', 'neutral', 'zira'],
  )
  assert.deepEqual(
    [...new Set(report.geometry.map((item) => item.mode))].sort(),
    ['dark', 'light'],
  )
  assert.deepEqual(
    [...new Set(report.geometry.map((item) => item.width))].sort((a, b) => a - b),
    [390, 1440],
  )
  assert.ok(
    new Set(report.geometry.map((item) => `${item.color}|${item.font}|${item.radius}`)).size >= 3,
    'computed theme geometry should vary across the three styles',
  )
  check('three styles, both modes, all viewports, reduced motion and no overlap')
  await page.evaluate(() => {
    localStorage.setItem('mybot.style', 'neutral')
    localStorage.setItem('mybot.mode', 'light')
    localStorage.setItem('mybot.locale', 'en')
  })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.reload()
  await page.getByTestId('run-execution').waitFor()
  if (!(await page.getByTestId('run-execution').evaluate((node) => node.open)))
    await page.getByTestId('run-execution').locator('summary').click()
  await page.screenshot({
    path: path.join(evidenceDir, 'execution-contract-desktop.png'),
    fullPage: true,
  })
  report.screenshots.push('execution-contract-desktop.png')
  await page.evaluate(() => {
    localStorage.setItem('mybot.style', 'gothic')
    localStorage.setItem('mybot.mode', 'dark')
    localStorage.setItem('mybot.locale', 'zh')
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByTestId('run-execution').waitFor()
  if (!(await page.getByTestId('run-execution').evaluate((node) => node.open)))
    await page.getByTestId('run-execution').locator('summary').click()
  await page.screenshot({
    path: path.join(evidenceDir, 'execution-contract-zh390.png'),
    fullPage: true,
  })
  report.screenshots.push('execution-contract-zh390.png')
  const status = await (await fetch(`${backend}/fixture/execution-contract-status`)).json()
  report.fixtureStatus = status
  assert.deepEqual(status.source_hashes, status.initial_hashes)
  assert.equal(report.errors.length, 0, report.errors.join('\n'))
  assert.deepEqual(report.externalRequests, [])
  check('fixture protocol and source hash report collected')
} finally {
  await browser?.close().catch(() => {})
  const stop = async (child) => {
    if (!child) return
    if (child.exitCode !== null) return
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ])
    if (child.exitCode === null) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
  }
  await stop(frontendProcess)
  await stop(backendProcess)
  const closed = async (url) => {
    for (let index = 0; index < 20; index += 1) {
      try {
        await fetch(url)
      } catch {
        return true
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return false
  }
  const backendClosed = await closed(`${backend}/healthz`)
  const frontendClosed = production ? true : await closed(`${base}/`)
  report.services.stopped = backendClosed && frontendClosed
  report.services.backendClosed = backendClosed
  report.services.frontendClosed = frontendClosed
  report.services.output = serviceOutput.slice(-2000)
  await mkdir(evidenceDir, { recursive: true })
  await writeFile(
    path.join(evidenceDir, 'execution-contract-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  )
}
process.exit(0)
