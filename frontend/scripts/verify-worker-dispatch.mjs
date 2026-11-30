import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const rootDir = path.resolve(new URL('../..', import.meta.url).pathname)
const backendPort = Number(process.env.WORKER_DISPATCH_BACKEND_PORT ?? 4197)
const frontendPort = Number(process.env.WORKER_DISPATCH_FRONTEND_PORT ?? 5197)
const token = 'c02-worker-dispatch-browser-fixture'
const backend = `http://127.0.0.1:${backendPort}`
const base = backend
const evidenceDir = path.resolve(
  process.env.WORKER_DISPATCH_EVIDENCE_DIR ??
    'frontend/evidence/worker-dispatch-2026-11-30',
)
const evidenceArgument = `'${evidenceDir.replaceAll("'", "'\\''")}'`
const playwrightPath =
  process.env.PLAYWRIGHT_MODULE ??
  '/tmp/mybot-browser-tools/node_modules/playwright/index.mjs'
const { chromium } = await import(pathToFileURL(playwrightPath).href)

const report = {
  fixture: true,
  status: 'running',
  acceptanceComplete: false,
  generatedAt: new Date().toISOString(),
  runtime:
    'Production frontend/dist with real FastAPI, SQLite, Engine, Worker and local deterministic model fixture.',
  checks: [],
  geometry: [],
  screenshots: [],
  requestIdentities: [],
  network: [],
  errors: [],
  externalRequests: [],
  retainedFailures: [],
  services: {
    backendPort,
    frontendPort,
    frontendMode: 'production',
    stopped: false,
  },
}
const check = (name) => {
  report.checks.push(name)
  console.log(`PASS ${name}`)
}
const fail = (name, error) => {
  report.retainedFailures.push({ name, error: String(error) })
  console.error(`FAIL ${name}: ${error}`)
}

assert.ok(![4180, 5173].includes(backendPort))
assert.ok(![4180, 5173].includes(frontendPort))

let tempRoot
let backendProcess = null
let browser = null
let context = null
let page = null
let serviceOutput = ''
let failure = null

const portClosed = async (port) => {
  for (let index = 0; index < 30; index += 1) {
    const closed = await new Promise((resolve) => {
      const socket = net.createConnection({ host: '127.0.0.1', port })
      socket.once('connect', () => {
        socket.destroy()
        resolve(false)
      })
      socket.once('error', () => resolve(true))
      socket.setTimeout(250, () => {
        socket.destroy()
        resolve(true)
      })
    })
    if (closed) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

const waitFor = async (url) => {
  for (let index = 0; index < 150; index += 1) {
    if (backendProcess && backendProcess.exitCode !== null)
      throw new Error(`fixture exited\n${serviceOutput}`)
    try {
      if ((await fetch(url)).ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`timed out waiting for ${url}\n${serviceOutput}`)
}

const startFixture = async () => {
  assert.equal(await portClosed(backendPort), true, `backend port ${backendPort} is occupied`)
  assert.equal(await portClosed(frontendPort), true, `frontend port ${frontendPort} is occupied`)
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'mybot-worker-dispatch.'))
  backendProcess = spawn(
    path.join(rootDir, '.venv/bin/python'),
    [
      'tests/worker_dispatch_browser_server.py',
      tempRoot,
      String(backendPort),
      'production',
    ],
    {
      cwd: rootDir,
      env: { ...process.env, PYTHONPATH: rootDir },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  )
  backendProcess.stdout.on('data', (value) => {
    serviceOutput += value.toString()
  })
  backendProcess.stderr.on('data', (value) => {
    serviceOutput += value.toString()
  })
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
    if (url.pathname.includes('/worker-dispatches/')) {
      report.network.push({
        kind: 'request',
        method: request.method(),
        path: url.pathname,
      })
    }
    if (url.protocol.startsWith('http') && url.origin !== new URL(base).origin)
      report.externalRequests.push(url.href)
  })
  context.on('response', async (response) => {
    const url = new URL(response.url())
    if (!url.pathname.includes('/worker-dispatches/')) return
    let body = ''
    try {
      body = (await response.text()).slice(0, 2000)
    } catch {}
    report.network.push({
      kind: 'response',
      status: response.status(),
      path: url.pathname,
      body,
    })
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

const api = async (pathname, body, method) =>
  page.evaluate(
    async ({ pathname, body, method }) => {
      const response = await fetch(`/api${pathname}`, {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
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
    { pathname, body, method },
  )
const rawPost = async (pathname, body) =>
  page.evaluate(
    async ({ pathname, body }) => {
      try {
        const response = await fetch(`/api${pathname}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Workbench-Request': '1',
          },
          body: JSON.stringify(body),
        })
        return { status: response.status }
      } catch (error) {
        return { error: String(error) }
      }
    },
    { pathname, body },
  )

const fixture = async (pathname, body, method = 'GET') =>
  page.evaluate(
    async ({ pathname, body, method }) => {
      const response = await fetch(pathname, {
        method,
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
    { pathname, body, method },
  )

const read = async (pathname) => {
  const response = await api(pathname)
  assert.equal(response.status, 200, JSON.stringify(response.data))
  return response.data
}
const post = async (pathname, body, status = 200) => {
  const response = await api(pathname, body)
  assert.equal(response.status, status, JSON.stringify(response.data))
  return response.data
}
const waitRun = async (id) => {
  let detail
  for (let index = 0; index < 300; index += 1) {
    detail = await read(`/runs/${id}`)
    if (['succeeded', 'failed', 'canceled'].includes(detail.run.status)) return detail
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Run did not settle: ${JSON.stringify(detail)}`)
}
const createTask = (projectId, title, goal) =>
  post(
    '/tasks',
    {
      project_id: projectId,
      title,
      goal,
      acceptance: 'Reports remain separate and require human review.',
      files: ['alpha.md', 'beta.md', '中文资料.md'],
    },
    201,
  )
const configFor = (models, parallel = 2) => ({
  workers: [
    {
      key: 'alpha',
      title: 'Alpha worker',
      objective:
        'OBJECTIVE_ALPHA 仅分析 alpha.md。需要人工审查，不代表已执行测试。长目标用于换行检查：这是一个较长的中文研究目标，必须保持焦点和原始内容。',
      model_id: models[0].id,
      files: ['alpha.md', '中文资料.md'],
    },
    {
      key: 'beta',
      title: 'Beta worker',
      objective:
        'OBJECTIVE_BETA 仅分析 beta.md。报告必须区分事实、推断与未知。Long objective for wrapping and focus retention.',
      model_id: models[1].id,
      files: ['beta.md'],
    },
  ],
  parallel,
  max_output_tokens: 512,
  call_timeout_seconds: 30,
  minutes: 2,
})

const openTask = async (id) => {
  await page.goto(`${base}/#task/${encodeURIComponent(id)}`)
  await page.getByTestId('task-workspace').waitFor()
}
const themeReady = async (style, mode, width) => {
  await page.evaluate(
    ({ style, mode, width }) => {
      localStorage.setItem('mybot.style', style)
      localStorage.setItem('mybot.mode', mode)
      localStorage.setItem('mybot.locale', width === 390 ? 'zh' : 'en')
    },
    { style, mode, width },
  )
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
  await page.reload()
  await page
    .locator(`.wb-theme[data-style="${style}"][data-mode="${mode}"]`)
    .waitFor()
  await page.waitForFunction(
    ({ style, mode, width }) => {
      const root = document.querySelector('.wb-theme')
      return (
        root?.getAttribute('data-style') === style &&
        root?.getAttribute('data-mode') === mode &&
        document.documentElement.lang === (width === 390 ? 'zh-CN' : 'en')
      )
    },
    { style, mode, width },
  )
}
const openRun = async (id) => {
  await page.goto(`${base}/#run/${encodeURIComponent(id)}`)
  const panel = page.getByTestId('run-execution')
  await panel.waitFor()
  if (!(await panel.evaluate((node) => node.open)))
    await panel.locator('summary').click()
  await page.waitForFunction(
    () => document.querySelector('[data-testid="run-execution"]')?.open === true,
    undefined,
    { timeout: 5000 },
  )
  const factsDisclosure = page
    .locator('details')
    .filter({ hasText: /Frozen workers and outcome ledger|冻结 Worker 与结果账本/ })
    .locator('summary')
    .first()
  if (await factsDisclosure.count()) {
    const parent = factsDisclosure.locator('..')
    if (!(await parent.evaluate((node) => node.open))) await factsDisclosure.click()
  }
}
const dialog = () => page.getByTestId('worker-dispatch-dialog')
const losePost = async (path) => {
  let complete
  let failed
  const receipt = new Promise((resolve, reject) => {
    complete = resolve
    failed = reject
  })
  const pattern = `**${path}`
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    try {
      const response = await route.fetch()
      const value = await response.json()
      await route.abort('failed')
      complete(value)
    } catch (error) {
      failed(error)
      await route.abort('failed').catch(() => {})
    }
  }
  await page.route(pattern, handler)
  return { receipt, stop: () => page.unroute(pattern, handler) }
}
const preparedFacts = async (taskId, requestId, navigate = true) => {
  if (navigate) {
    await page.goto(
      `${base}/#task/${encodeURIComponent(taskId)}?taskWorkerDispatchRequest=${requestId}`,
    )
    await page.reload()
  }
  await page.getByTestId('task-workspace').waitFor()
  await dialog().waitFor()
  let text = await dialog().innerText()
  if (/original request address|Original request:/i.test(text)) {
    const check = dialog().getByRole('button', { name: /Check original worker request/ })
    if (await check.count()) {
      await check.click()
      await dialog().getByText(/Frozen worker candidate|冻结 Worker 候选/).waitFor()
      text = await dialog().innerText()
    }
  }
  if (!/Frozen worker candidate/.test(text)) {
    try {
      await dialog().getByText(/Frozen worker candidate|冻结 Worker 候选/).waitFor()
    } catch (error) {
      report.retainedFailures.push({
        name: 'prepared-facts-reload',
        diagnostics: {
          taskId,
          requestId,
          url: page.url(),
          dialog: await dialog().innerText(),
          network: report.network.slice(-12),
        },
      })
      throw error
    }
    text = await dialog().innerText()
  }
  assert.match(text, /Frozen worker candidate|冻结 Worker 候选/)
  assert.doesNotMatch(
    text,
    /original request address could not be restored|original request was not saved/i,
  )
  assert.match(text, /Endpoint|模型名称|Model name/)
  return text
}
const hashRequestId = () => {
  const match = page.url().match(/[?&]taskWorkerDispatchRequest=([^&]+)/)
  assert.ok(match, `missing request marker in ${page.url()}`)
  return decodeURIComponent(match[1])
}
const configureDialog = async (models) => {
  const root = dialog()
  const keys = root.getByLabel('Key')
  const titles = root.getByLabel('Title')
  const objectives = root.getByLabel('Objective')
  const selects = root.getByRole('combobox')
  assert.equal(await keys.count(), 2)
  await keys.nth(0).fill('alpha')
  await keys.nth(1).fill('beta')
  await titles.nth(0).fill('Alpha worker')
  await titles.nth(1).fill('Beta worker')
  await objectives.nth(0).fill(configFor(models).workers[0].objective)
  await objectives.nth(1).fill(configFor(models).workers[1].objective)
  await selects.nth(0).click()
  await page.getByRole('option', { name: /Alpha model endpoint/ }).first().click()
  await selects.nth(1).click()
  await page.getByRole('option', { name: /Beta model endpoint/ }).first().click()
  const files = root.getByRole('checkbox')
  // Two identical Task file labels are rendered, once per worker.
  await root.getByRole('checkbox', { name: 'alpha.md' }).nth(0).check()
  await root.getByRole('checkbox', { name: '中文资料.md' }).nth(0).check()
  await root.getByRole('checkbox', { name: 'beta.md' }).nth(1).check()
  await root.getByRole('spinbutton', { name: 'Requested parallelism' }).fill('2')
  await root.getByRole('spinbutton', { name: 'Output tokens per worker' }).fill('512')
  await root.getByRole('spinbutton', { name: 'Call timeout (seconds)' }).fill('30')
  await root.getByRole('spinbutton', { name: 'Total timeout (minutes)' }).fill('2')
  await keys.nth(0).focus()
  const activeBefore = await page.evaluate(() => document.activeElement?.outerHTML)
  await page.keyboard.type('x')
  const activeAfter = await page.evaluate(() => document.activeElement?.outerHTML)
  assert.ok(activeBefore && activeAfter && activeAfter.includes('input'))
  await keys.nth(0).fill('alpha')
  assert.ok(await files.count() >= 3)
}

const geometry = async (surface, taskId, runId, style, mode, width) => {
  await themeReady(style, mode, width)
  if (surface === 'dialog')
    await preparedFacts(taskId, report.geometryRequestId)
  else await openRun(runId)
  if (surface === 'dialog') await dialog().waitFor()
  else await page.getByTestId('worker-dispatch-run-facts').waitFor()
  if (surface === 'run') {
    const details = page.getByTestId('run-execution')
    if (!(await details.evaluate((node) => node.open)))
      await details.locator('summary').click()
  }
  const value = await page.evaluate((surfaceKind) => {
    const selector =
      surfaceKind === 'dialog'
        ? '[data-testid="worker-dispatch-dialog"]'
        : '[data-testid="worker-dispatch-run-facts"]'
    const element = document.querySelector(selector)
    if (!element) throw new Error('surface_missing')
    const box = element.getBoundingClientRect()
    const outOfBounds = [...document.querySelectorAll(`${selector},${selector} *`)]
      .filter((node) => {
        const style = getComputedStyle(node)
        return style.display !== 'none' && style.visibility !== 'hidden'
      })
      .map((node) => {
        const rect = node.getBoundingClientRect()
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        }
      })
      .filter((rect) => rect.left < -1 || rect.right > innerWidth + 1)
    const root = document.querySelector('.wb-theme')
    const theme = root ? getComputedStyle(root) : undefined
    const computed = getComputedStyle(element)
    return {
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      box: { left: box.left, top: box.top, width: box.width, height: box.height },
      outOfBounds,
      color: computed.color,
      font: computed.fontFamily,
      style: root?.getAttribute('data-style'),
      mode: root?.getAttribute('data-mode'),
      locale: document.documentElement.lang,
      backgroundColor: computed.backgroundColor,
      surfaceColor: theme?.backgroundColor,
      backgroundToken: theme?.getPropertyValue('--wb-bg').trim(),
      surfaceToken: theme?.getPropertyValue('--wb-surface').trim(),
      radius: getComputedStyle(document.documentElement)
        .getPropertyValue('--radius-container')
        .trim(),
    }
  }, surface)
  assert.equal(value.style, style)
  assert.equal(value.mode, mode)
  assert.equal(value.locale, width === 390 ? 'zh-CN' : 'en')
  assert.equal(value.document <= width + 1, true, JSON.stringify(value))
  assert.deepEqual(value.outOfBounds, [], JSON.stringify(value))
  const name = `${surface}-${style}-${mode}-${width}.png`
  await page.screenshot({ path: path.join(evidenceDir, name), fullPage: false })
  report.screenshots.push(name)
  report.geometry.push({ surface, style, mode, width, ...value })
}

try {
  await startFixture()
  await page.goto(base)
  await page.evaluate(() => {
    localStorage.setItem('mybot.locale', 'en')
    localStorage.setItem('mybot.style', 'neutral')
    localStorage.setItem('mybot.mode', 'light')
  })
  await post('/auth', { token })
  await page.reload()
  const bootstrap = await read('/bootstrap')
  assert.equal(bootstrap.capabilities.worker_dispatch_v1, true)
  const project = await post(
    '/projects',
    {
      name: 'C02 browser project',
      goal: 'Verify durable bounded worker dispatch',
      directory: '.',
      notes: 'Owned disposable browser fixture',
    },
    201,
  )
  const models = [
    await post(
      '/models',
      {
        name: 'Alpha model endpoint with a deliberately long display name for wrapping',
        kind: 'chat_completions',
        endpoint: `${backend}/owned-fixture-alpha/v1`,
        model: 'fixture-alpha-long-model-name',
        key_env: '',
      },
      201,
    ),
    await post(
      '/models',
      {
        name: 'Beta model endpoint with a deliberately long display name for wrapping',
        kind: 'chat_completions',
        endpoint: `${backend}/owned-fixture-beta/v1`,
        model: 'fixture-beta-long-model-name',
        key_env: '',
      },
      201,
    ),
  ]
  await post('/settings/default-model', { model_id: models[0].id })
  await page.reload()
  const task = await createTask(
    project.id,
    'C02 primary same Task worker dispatch',
    'Prepare, reconcile, and execute two independent research workers.',
  )
  const config = configFor(models)
  await openTask(task.id)
  const dispatchButton = page.getByRole('button', { name: /Dispatch two research workers/ })
  try {
    await page.waitForFunction(
      () => {
        const button = [...document.querySelectorAll('button')].find((node) =>
          /Dispatch two research workers/.test(node.textContent ?? ''),
        )
        return Boolean(
          button &&
            !button.disabled &&
            button.getAttribute('aria-disabled') !== 'true',
        )
      },
      undefined,
      { timeout: 20000 },
    )
  } catch (error) {
    const diagnostics = await page.evaluate(async () => {
      const button = [...document.querySelectorAll('button')].find((node) =>
        /Dispatch two research workers/.test(node.textContent ?? ''),
      )
      const response = await fetch('/api/bootstrap')
      const bootstrap = await response.json()
      return {
        button: button
          ? {
              disabled: button.disabled,
              ariaDisabled: button.getAttribute('aria-disabled'),
              text: button.textContent,
            }
          : null,
        body: document.body.innerText.slice(0, 3000),
        capabilities: bootstrap.capabilities,
        models: bootstrap.models,
      }
    })
    report.retainedFailures.push({ name: 'dispatch-button-admission', diagnostics })
    throw error
  }
  await dispatchButton.click()
  await dialog().waitFor()
  await configureDialog(models)
  await dialog().getByRole('button', { name: /Review worker context/ }).click()
  await dialog().getByText('Frozen worker candidate').waitFor()
  const candidateText = await dialog().innerText()
  assert.match(candidateText, /fixture-alpha-long-model-name/)
  assert.match(candidateText, /fixture-beta-long-model-name/)
  assert.match(candidateText, /owned-fixture-alpha/)
  assert.match(candidateText, /chat_completions/)
  assert.match(candidateText, /alpha\.md/)
  assert.match(candidateText, /bytes/)
  assert.match(candidateText, /Total model-call limit/)
  assert.match(candidateText, /Effective parallelism/)
  const apiCandidate = await post(`/tasks/${task.id}/worker-dispatches/preview`, config)
  for (const worker of apiCandidate.snapshot.workers)
    for (const file of worker.files) assert.match(candidateText, new RegExp(file.sha256))
  check('owner dialog edits two workers, preserves key focus, and shows frozen model/files/budget facts')

  const preview = await read(`/tasks/${task.id}/worker-dispatches`)
  assert.equal(preview.prepared, null)
  const statusBeforePrepare = await fixture('/fixture/worker-dispatch-status')
  if (statusBeforePrepare.data.request_count !== 0) {
    report.retainedFailures.push({
      name: 'unexpected-preparation-provider-call',
      diagnostics: statusBeforePrepare.data,
    })
  }
  assert.equal(statusBeforePrepare.data.request_count, 0)
  check('preview and candidate preparation path has zero provider calls')

  const preparePath = `/api/tasks/${task.id}/worker-dispatches/prepare`
  const lostPrepare = await losePost(preparePath)
  await dialog().getByRole('checkbox').check()
  await dialog()
    .getByRole('button', { name: /Prepare worker dispatch/ })
    .click()
  const prepared = await lostPrepare.receipt
  lostPrepare.stop()
  const requestId = hashRequestId()
  report.requestIdentities.push({ kind: 'prepare', requestId, posts: 1 })
  await dialog()
    .getByRole('button', { name: /Check original worker request/ })
    .waitFor()
  await page.reload()
  await preparedFacts(task.id, requestId, false)
  const preparedConsent = dialog().getByRole('checkbox')
  assert.equal(await preparedConsent.count(), 1)
  assert.equal(await preparedConsent.isChecked(), false)
  assert.match(await dialog().innerText(), /Prepared; no model called/)
  check('UI lost prepare uses one POST, preserves original marker, reloads prepared facts, and requires fresh consent')

  const exactPath = `/api/tasks/${task.id}/worker-dispatches/${requestId}`
  const lose404 = async (route) => {
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ detail: { code: 'worker_dispatch_request_unavailable' } }),
    })
  }
  await page.route(`**${exactPath}`, lose404)
  await page.reload()
  await dialog().waitFor()
  await dialog()
    .getByRole('button', { name: /Check original worker request/ })
    .click()
  await dialog().getByText(/404 does not prove|404不表示/).waitFor()
  assert.equal(hashRequestId(), requestId)
  await page.unroute(`**${exactPath}`, lose404)
  await dialog()
    .getByRole('button', { name: /Check original worker request/ })
    .click()
  await dialog().getByText('Frozen worker candidate').waitFor()
  assert.match(await dialog().innerText(), /Prepared; no model called/)
  check('UI 404 reconciliation keeps the original marker locked and does not admit a replacement')

  const executeRoute = `**/api/tasks/${task.id}/worker-dispatches/${requestId}/execute`
  const executeGetRoute = `**${exactPath}`
  const lostExecute = await losePost(executeRoute)
  const blockExecuteGet = async (route) => route.abort('failed')
  await page.route(executeGetRoute, blockExecuteGet)
  await dialog().getByRole('checkbox').check()
  await dialog()
    .getByRole('button', { name: /Execute worker dispatch/ })
    .click()
  const applied = await lostExecute.receipt
  lostExecute.stop()
  assert.equal(requestId, hashRequestId())
  await dialog()
    .getByRole('button', { name: /Check original worker request/ })
    .waitFor()
  await page.unroute(executeGetRoute, blockExecuteGet)
  await dialog()
    .getByRole('button', { name: /Check original worker request/ })
    .click()
  const appliedJob = await read(`/tasks/${task.id}/worker-dispatches/${requestId}`)
  const runId = appliedJob.run_id
  assert.ok(runId)
  report.requestIdentities.push({ kind: 'execute', requestId, posts: 1, runId })
  await page.reload()
  await preparedFacts(task.id, requestId).catch(() => {})
  const successDetail = await waitRun(runId)
  assert.equal(successDetail.run.status, 'succeeded')
  assert.equal(successDetail.execution.schema_version, 2)
  assert.equal(successDetail.execution.harness.id, 'bounded-workers-v1')
  assert.equal(successDetail.worker_dispatch.unit, 'worker_dispatch_run')
  assert.equal(successDetail.worker_dispatch.workers.length, 2)
  assert.equal(successDetail.calls.length, 2)
  assert.equal(successDetail.agents.length, 2)
  assert.equal(successDetail.artifacts.length, 2)
  assert.equal(successDetail.artifacts.every((artifact) => artifact.decision === 'pending'), true)
  assert.equal(successDetail.run.context.worker_dispatch.snapshot.workers[0].model_id, undefined)
  assert.equal(
    successDetail.worker_dispatch.workers.every(
      (worker) => worker.call_id && worker.agent_id && worker.artifact_id,
    ),
    true,
  )
  check('lost execute reconciles by original GET; same Task Run has schema2, two calls, agents, and pending reports')

  await openRun(runId)
  await page.getByTestId('worker-dispatch-run-facts').waitFor()
  const runText = await page.locator('body').innerText()
  assert.match(runText, /Bounded worker dispatch/)
  assert.doesNotMatch(runText, /Local research|planning|synthesis/i)
  assert.equal(await page.getByRole('button', { name: /Pause|Resume/ }).count(), 0)
  await page.getByTestId('run-execution').locator('summary').click()
  assert.match(await page.getByTestId('worker-dispatch-run-facts').innerText(), /Call|Report/)
  check('global Run view exposes exact worker/call/report links without pause/resume or fictitious planning')

  const dirtyTask = await createTask(
    project.id,
    'C02 dirty and busy navigation',
    'Retain unsaved Worker edits and block navigation while preview is busy.',
  )
  await openTask(dirtyTask.id)
  await page.getByRole('button', { name: /Dispatch two research workers/ }).click()
  await dialog().waitFor()
  await dialog().getByLabel('Key').nth(0).fill('dirty-alpha')
  await page.keyboard.press('Escape')
  await page.getByText(/Discard worker draft\?|放弃 Worker 草稿/).waitFor()
  const activeAfterDirtyNav = await page.evaluate(() => document.activeElement?.outerHTML ?? '')
  assert.match(activeAfterDirtyNav, /button|dialog/i)
  await page.getByRole('button', { name: /Keep editing|继续编辑/ }).first().click()
  assert.equal(await dialog().count(), 1)
  await configureDialog(models)
  const previewPath = `**/api/tasks/${dirtyTask.id}/worker-dispatches/preview`
  let releasePreview
  let previewSeen
  const previewStarted = new Promise((resolve) => { previewSeen = resolve })
  const holdPreview = async (route) => {
    previewSeen()
    await new Promise((resolve) => { releasePreview = resolve })
    await route.continue().catch(() => {})
  }
  await page.route(previewPath, holdPreview)
  await dialog().getByRole('button', { name: /Review worker context/ }).click()
  await previewStarted
  await page.keyboard.press('Escape')
  assert.equal(await dialog().count(), 1)
  releasePreview()
  await page.unroute(previewPath, holdPreview)
  await dialog().getByText(/Frozen worker candidate|冻结 Worker 候选/).waitFor()
  check('dirty Escape navigation protects the draft and busy preview blocks close without a mutation')
  await page.goto(base)

  const partialTask = await createTask(
    project.id,
    'C02 partial unknown worker dispatch',
    'Retain a successful sibling when one HTTP5xx outcome is unknown.',
  )
  const partialConfig = configFor(models)
  const partialPreview = await post(`/tasks/${partialTask.id}/worker-dispatches/preview`, partialConfig)
  const partialJob = await post(`/tasks/${partialTask.id}/worker-dispatches/prepare`, {
    ...partialConfig,
    request_id: 'c02-partial-original',
    preview_hash: partialPreview.candidate_hash,
  })
  await fixture('/fixture/worker-mode', { mode: 'partial_unknown' }, 'POST')
  await openTask(partialTask.id)
  await page.goto(
    `${base}/#task/${encodeURIComponent(partialTask.id)}?taskWorkerDispatchRequest=${partialJob.request_id}`,
  )
  await dialog().waitFor()
  const partialApplied = await post(
    `/tasks/${partialTask.id}/worker-dispatches/${partialJob.request_id}/execute`,
    { candidate_hash: partialJob.candidate_hash, consent: true },
  )
  const partialRun = await waitRun(partialApplied.run_id)
  assert.equal(partialRun.run.status, 'failed')
  assert.equal(partialRun.worker_dispatch.outcome_unknown, true)
  const partialWorkers = Object.fromEntries(
    partialRun.worker_dispatch.workers.map((worker) => [worker.worker_key, worker]),
  )
  assert.equal(partialWorkers.alpha.outcome_unknown, true)
  assert.equal(partialWorkers.beta.status, 'succeeded')
  assert.ok(partialWorkers.beta.artifact_id)
  assert.equal(partialRun.calls.length, 2)
  assert.equal(partialRun.artifacts.length, 1)
  await page.goto(
    `${base}/#task/${encodeURIComponent(partialTask.id)}?taskWorkerDispatchRequest=${partialJob.request_id}`,
  )
  await page.reload()
  await dialog().waitFor()
  assert.equal(hashRequestId(), partialJob.request_id)
  const partialMarkerUrl = page.url()
  const reconciledPartial = await read(
    `/tasks/${partialTask.id}/worker-dispatches/${partialJob.request_id}`,
  )
  assert.equal(reconciledPartial.state, 'applied')
  assert.equal(reconciledPartial.run.outcome_unknown, true)
  await dialog()
    .locator('a[target="_blank"]')
    .filter({ hasText: /Run|Call|Report|未知|调用|报告/ })
    .first()
    .waitFor()
  assert.equal(
    await dialog().getByRole('button', { name: /Execute worker dispatch/ }).count(),
    0,
  )
  assert.equal(await dialog().getByRole('button', { name: /Discard preparation/ }).count(), 0)
  const unknownLink = dialog()
    .locator('a[target="_blank"][href*="#run/"]')
    .filter({ hasText: /Run|Call|Report|未知|调用|报告/ })
    .first()
  if (await unknownLink.count()) {
    const popupPromise = context.waitForEvent('page')
    await unknownLink.click()
    const popup = await popupPromise
    await popup.waitForURL(/#run\//, { timeout: 10000 })
    await popup.waitForLoadState('domcontentloaded')
    await popup.getByTestId('run-execution').waitFor()
    const popupExecution = popup.getByTestId('run-execution')
    if (!(await popupExecution.evaluate((node) => node.open)))
      await popupExecution.locator('summary').click()
    const popupFactsSummary = popup
      .locator('details')
      .filter({ hasText: /Frozen workers and outcome ledger|冻结 Worker 与结果账本/ })
      .locator('summary')
      .first()
    if (await popupFactsSummary.count()) await popupFactsSummary.click()
    await popup
      .getByTestId('worker-dispatch-run-facts')
      .waitFor()
    assert.match(popup.url(), /#run\//)
    assert.match(await popup.locator('body').innerText(), /Call|Report|调用|报告/)
    const popupCall = popup
      .getByRole('button', { name: /Open call|打开调用/ })
      .first()
    if (await popupCall.count()) {
      await popupCall.click()
      assert.match(await popup.locator('body').innerText(), new RegExp(partialWorkers.alpha.call_id))
      const closeCall = popup.getByRole('button', { name: /Close|关闭/ }).last()
      if (await closeCall.count()) await closeCall.click({ force: true })
    }
    const popupReport = popup
      .getByRole('button', { name: /Open report|打开报告/ })
      .first()
    if (await popupReport.count()) {
      await popupReport.click()
      assert.match(await popup.locator('body').innerText(), new RegExp(partialWorkers.beta.artifact_id))
    }
    await popup.close()
    assert.equal(page.url(), partialMarkerUrl)
    check('unknown Run/Call/Report link opens a real new tab while the original marker remains unchanged')
  } else {
    report.retainedFailures.push({
      name: 'unknown new-tab Run link',
      error: 'No target=_blank unknown Run/Call/Report link was exposed in the reconciled unknown dialog.',
      diagnostics: {
        dialog: await dialog().innerText(),
        anchors: await dialog().locator('a').evaluateAll((nodes) =>
          nodes.map((node) => ({
            text: node.textContent,
            href: node.getAttribute('href'),
            target: node.getAttribute('target'),
          })),
        ),
      },
    })
  }
  const originalUnknownPage = page
  assert.equal(originalUnknownPage.url(), partialMarkerUrl)
  const followupPage = await context.newPage()
  followupPage.setDefaultTimeout(20000)
  followupPage.on('pageerror', (error) => report.errors.push(error.message))
  followupPage.on('console', (message) => {
    if (message.type() === 'error') report.errors.push(message.text())
  })
  page = followupPage
  await openRun(partialRun.run.id)
  await page.getByTestId('worker-dispatch-run-facts').waitFor()
  assert.match(await page.locator('body').innerText(), /unknown|Unknown/)
  assert.match(await page.locator('body').innerText(), /Report|报告/)
  assert.doesNotMatch(await page.getByTestId('worker-dispatch-run-facts').innerText(), /online|progress/i)
  check('partial HTTP5xx keeps sibling report readable and original unknown Run link facts')

  const driftTask = await createTask(
    project.id,
    'C02 drift and malformed DTO checks',
    'Reject model drift and malformed worker facts without execution.',
  )
  const driftConfig = configFor(models)
  const driftPreview = await post(`/tasks/${driftTask.id}/worker-dispatches/preview`, driftConfig)
  const driftJob = await post(`/tasks/${driftTask.id}/worker-dispatches/prepare`, {
    ...driftConfig,
    request_id: 'c02-drift-original',
    preview_hash: driftPreview.candidate_hash,
  })
  await fixture(
    '/fixture/model-drift',
    { model_id: models[0].id, endpoint: `${backend}/drifted-model/v1` },
    'POST',
  )
  const driftResponse = await api(
    `/tasks/${driftTask.id}/worker-dispatches/${driftJob.request_id}/execute`,
    { candidate_hash: driftJob.candidate_hash, consent: true },
  )
  assert.equal(driftResponse.status, 409)
  const driftRead = await read(`/tasks/${driftTask.id}/worker-dispatches/${driftJob.request_id}`)
  assert.equal(driftRead.state, 'prepared')
  check('model drift preserves known prepared candidate and blocks execution')

  const discarded = await post(
    `/tasks/${driftTask.id}/worker-dispatches/${driftJob.request_id}/discard`,
    { candidate_hash: driftJob.candidate_hash, consent: true },
  )
  assert.equal(discarded.state, 'discarded')
  check('known prepared candidate remains explicitly discardable after a 409 drift rejection')

  const geometryTask = await createTask(
    project.id,
    'C02 geometry and auth fixture',
    'Render long worker facts across styles and responsive viewports.',
  )
  const geometryConfig = configFor(models)
  const geometryPreview = await post(
    `/tasks/${geometryTask.id}/worker-dispatches/preview`,
    geometryConfig,
  )
  const geometryJob = await post(
    `/tasks/${geometryTask.id}/worker-dispatches/prepare`,
    {
      ...geometryConfig,
      request_id: 'c02-geometry-prepared',
      preview_hash: geometryPreview.candidate_hash,
    },
  )
  report.geometryRequestId = geometryJob.request_id

  const malformedExact = `/api/tasks/${geometryTask.id}/worker-dispatches/${geometryJob.request_id}`
  const malformedRoute = async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        schema_version: 1,
        unit: 'worker_dispatch_job',
        request_id: geometryJob.request_id,
        task_id: geometryTask.id,
        state: 'prepared',
        run_id: null,
        candidate_hash: geometryJob.candidate_hash,
        candidate: {},
        created_at: geometryJob.created_at,
        run: null,
        workers: [],
      }),
    })
  }
  await page.route(`**${malformedExact}`, malformedRoute)
  await page.goto(
    `${base}/#task/${encodeURIComponent(geometryTask.id)}?taskWorkerDispatchRequest=${geometryJob.request_id}`,
  )
  await dialog().waitFor()
  assert.match(await dialog().innerText(), /unresolved|original request|核对/i)
  await page.unroute(`**${malformedExact}`, malformedRoute)
  await page.reload()
  await dialog().waitFor()
  assert.match(await dialog().innerText(), /Prepared; no model called/)
  check('malformed advertised job DTO fails closed while preserving the original marker')

  await context.clearCookies()
  await page.reload()
  await page.waitForTimeout(300)
  assert.match(page.url(), /taskWorkerDispatchRequest=c02-geometry-prepared/)
  assert.doesNotMatch(await page.locator('body').innerText(), /fixture-alpha-long-model-name/)
  await post('/auth', { token })
  await page.reload()
  await page.goto(
    `${base}/#task/${encodeURIComponent(geometryTask.id)}?taskWorkerDispatchRequest=${geometryJob.request_id}`,
  )
  await dialog().waitFor()
  check('hard authentication cleanup hides private candidate data without dropping the pending request marker')

  for (const style of ['neutral', 'zira', 'gothic']) {
    for (const mode of ['light', 'dark']) {
      for (const width of [1440, 390]) {
        await geometry('dialog', geometryTask.id, runId, style, mode, width)
        await geometry('run', geometryTask.id, runId, style, mode, width)
      }
    }
  }
  assert.equal(report.geometry.length, 24)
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
    new Set(
      report.geometry.map((item) =>
        `${item.backgroundColor}|${item.surfaceColor}|${item.font}|${item.radius}`,
      ),
    ).size >= 3,
    'styles must produce distinct computed theme tokens',
  )
  assert.ok(
    report.geometry
      .filter((item) => item.width === 390)
      .every((item) => item.locale === 'zh-CN'),
  )
  check('dialog and Run surfaces cover three styles, both modes, desktop/mobile, reduced motion and no overflow')

  const status = await fixture('/fixture/worker-dispatch-status')
  report.fixtureStatus = status.data
  assert.deepEqual(status.data.initial_hashes, status.data.current_hashes)
  assert.ok(status.data.request_count >= 4)
  assert.ok(status.data.peak_active >= 2)
  assert.ok(status.data.attempts.every((attempt) => attempt.attempt === 1))
  assert.ok(status.data.requests.every((request) => request.other_source_bodies.length === 0))
  assert.equal(report.externalRequests.length, 0)
  report.expectedBrowserErrors = report.errors.filter((message) =>
    /ERR_FAILED|status of 404|status of 409|404 \(Not Found\)|409 \(Conflict\)/i.test(
      message,
    ),
  )
  report.errors = report.errors.filter(
    (message) => !report.expectedBrowserErrors.includes(message),
  )
  assert.equal(report.errors.length, 0, report.errors.join('\n'))
  report.status = report.retainedFailures.length ? 'partial' : 'final'
  report.acceptanceComplete = report.retainedFailures.length === 0
  check('fixture protocol, request identities, overlap, attempts, and unchanged source hashes collected')
} catch (error) {
  failure = error
  report.status = 'failed'
  report.acceptanceComplete = false
  report.errors.push(String(error))
  console.error(error)
} finally {
  await browser?.close().catch(() => {})
  if (backendProcess) {
    try {
      process.kill(-backendProcess.pid, 'SIGTERM')
    } catch {
      try {
        backendProcess.kill('SIGTERM')
      } catch {}
    }
    await Promise.race([
      new Promise((resolve) => backendProcess.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ])
    if (backendProcess.exitCode === null) {
      try {
        process.kill(-backendProcess.pid, 'SIGKILL')
      } catch {
        try {
          backendProcess.kill('SIGKILL')
        } catch {}
      }
    }
  }
  const backendClosed = await portClosed(backendPort)
  const frontendClosed = await portClosed(frontendPort)
  report.services.backendClosed = backendClosed
  report.services.frontendClosed = frontendClosed
  const processGone = (() => {
    if (!backendProcess) return true
    try {
      process.kill(backendProcess.pid, 0)
      return false
    } catch {
      return true
    }
  })()
  report.services.childExited =
    !backendProcess || backendProcess.exitCode !== null || processGone
  report.services.stopped =
    backendClosed && frontendClosed && report.services.childExited
  report.services.output = serviceOutput.slice(-4000)
  await mkdir(evidenceDir, { recursive: true })
  await writeFile(
    path.join(evidenceDir, 'verification.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  )
  const readme = `# C02 worker dispatch production browser evidence

Generated ${report.generatedAt}.

Executed with:

\`\`\`sh
MYBOT_BROWSER_FIXTURE=1 WORKER_DISPATCH_BACKEND_PORT=${backendPort} WORKER_DISPATCH_FRONTEND_PORT=${frontendPort} WORKER_DISPATCH_FRONTEND_MODE=production WORKER_DISPATCH_EVIDENCE_DIR=${evidenceArgument} node frontend/scripts/verify-worker-dispatch.mjs
\`\`\`

The run used the current \`frontend/dist\` production build, a disposable empty
\`/tmp/mybot-worker-dispatch.*\` fixture, real FastAPI/SQLite/Engine/Worker
execution, and deterministic local provider responses. No paid endpoint or
external HTTP request was allowed. The backend fixture process group, child
exit, and both reserved ports are recorded in \`verification.json\`.

Checks recorded: ${report.checks.length}; geometry samples: ${report.geometry.length};
screenshots: ${report.screenshots.length}. Status: ${report.status};
Acceptance gaps retained:
${report.retainedFailures.length ? JSON.stringify(report.retainedFailures) : 'none'}.

Model text quality and paid-provider behavior are not certified. The fixture
records protocol/state/ledger evidence only.
`
  await writeFile(path.join(evidenceDir, 'README.md'), readme)
}

if (failure) process.exitCode = 1
