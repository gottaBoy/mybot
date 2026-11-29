import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const base = process.env.MYBOT_FRONTEND_URL ?? 'http://127.0.0.1:5178/'
const backend = process.env.PI_TOOLS_FIXTURE_URL ?? 'http://127.0.0.1:4198/'
for (const url of [new URL(base), new URL(backend)]) {
  assert.equal(url.hostname, '127.0.0.1')
  assert.ok(!['4180', '5173'].includes(url.port))
}
const origin = new URL(base).origin
const out = resolve(
  process.env.PI_TOOLS_EVIDENCE_DIR ?? 'evidence/pi-tools-2026-11-29/browser',
)
await mkdir(out, { recursive: true })
const { chromium } = await import(
  pathToFileURL(
    process.env.PLAYWRIGHT_MODULE ??
      '/tmp/mybot-browser-tools/node_modules/playwright/index.mjs',
  ).href
)
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_EXECUTABLE ?? '/usr/bin/google-chrome',
})
const report = {
  fixture: true,
  timestamp: new Date().toISOString(),
  browser: browser.version(),
  node: process.version,
  presentation: process.env.PI_TOOLS_FRONTEND_MODE ?? 'development',
  runtime:
    'Actual pinned Pi SDK and owned loopback SSE; model replies are deterministic fixtures',
  actual:
    'Application HTTP, SQLite, worker, native tool transcript, frozen reads and report review',
  checks: [],
  errors: [],
  external: [],
  reads: [],
  writes: [],
  screenshots: [],
  geometry: [],
}
const check = (name) => {
  report.checks.push(name)
  console.log(`PASS ${name}`)
}
const context = await browser.newContext({
  viewport: { width: 1440, height: 1100 },
  reducedMotion: 'reduce',
})
await context.addInitScript(() => {
  if (!['http:', 'https:'].includes(location.protocol)) return
  for (const [key, value] of Object.entries({
    'mybot.locale': 'en',
    'mybot.style': 'neutral',
    'mybot.mode': 'light',
  }))
    if (!localStorage.getItem(key)) localStorage.setItem(key, value)
})
context.on('request', (request) => {
  const url = new URL(request.url())
  if (!url.pathname.startsWith('/api/')) return
  const item = { path: url.pathname, method: request.method() }
  if (request.method() === 'GET') report.reads.push(item)
  else report.writes.push(item)
})
await context.route('**/*', (route) => {
  const url = new URL(route.request().url())
  if (url.protocol.startsWith('http') && url.origin !== origin) {
    report.external.push(url.origin)
    return route.abort()
  }
  return route.continue()
})
const page = await context.newPage()
page.setDefaultTimeout(18000)
page.on('pageerror', (error) => report.errors.push(error.message))
page.on('dialog', (dialog) => {
  if (dialog.type() === 'beforeunload') void dialog.accept()
  else void dialog.dismiss()
})
const panel = () => page.getByTestId('pi-tool-dialog')
const disabled = async (locator) =>
  (await locator.isDisabled()) ||
  (await locator.getAttribute('aria-disabled')) === 'true'
const posts = (path) =>
  report.writes.filter((item) => item.path === path && item.method === 'POST')
    .length
async function api(path, body) {
  return page.evaluate(
    async ({ path, body }) => {
      const response = await fetch(`/api${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Workbench-Request': '1',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: response.status, data: await response.json() }
    },
    { path, body },
  )
}
async function read(path) {
  const result = await api(path)
  assert.equal(result.status, 200, JSON.stringify(result.data))
  return result.data
}
async function post(path, body, status = 200) {
  const result = await api(path, body)
  assert.equal(result.status, status, JSON.stringify(result.data))
  return result.data
}
async function fixtureStatus() {
  const response = await fetch(new URL('fixture/pi-tools-status', backend))
  assert.equal(response.status, 200)
  const value = await response.json()
  assert.equal(value.fixture, true)
  assert.equal(new URL(value.endpoint).hostname, '127.0.0.1')
  assert.deepEqual(value.initial_hashes, value.current_hashes)
  assert.deepEqual(value.fixture_writes, [])
  return value
}
async function poll(test, name) {
  for (let index = 0; index < 450; index++) {
    if (await test()) return
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error(`Timed out: ${name}`)
}
async function capture(file) {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: resolve(out, file), fullPage: true })
  report.screenshots.push(file)
}
async function openTask(taskId, suffix = '') {
  await page.goto(`${base}#task/${taskId}${suffix}`)
  await page.reload()
  await page.getByTestId('task-workspace').waitFor()
  await page
    .getByRole('button', { name: 'Arrange execution', exact: true })
    .waitFor()
}
async function chooseModel(label) {
  const selector = panel().getByRole('combobox', {
    name: 'Pi model',
    exact: true,
  })
  await selector.click()
  await page.getByRole('option', { name: label, exact: true }).click()
}
async function openEditor(task, model, keyboard = false) {
  await openTask(task.id)
  const action = page.getByRole('button', {
    name: 'Pi tool research',
    exact: true,
  })
  await poll(
    async () => !(await disabled(action)),
    'Task Pi lock read admission',
  )
  await action.click()
  await panel().waitFor()
  assert.ok(
    await disabled(
      panel().getByRole('button', {
        name: 'Review Pi tool context',
        exact: true,
      }),
    ),
  )
  assert.ok(
    !(await panel()
      .getByRole('checkbox')
      .evaluateAll((nodes) => nodes.some((node) => node.checked))),
  )
  if (keyboard) {
    const selector = panel().getByRole('combobox', {
      name: 'Pi model',
      exact: true,
    })
    assert.equal(await selector.getAttribute('aria-expanded'), 'false')
    await selector.focus()
    await selector.press('Enter')
    await selector.press('End')
    await selector.press('Enter')
    await poll(
      async () => (await selector.innerText()).includes(model.name),
      'keyboard explicit Pi model selection',
    )
  } else await chooseModel(`${model.name} · ${model.model}`)
  await panel()
    .getByRole('checkbox', { name: 'src/selected.py', exact: true })
    .check()
}
async function preview() {
  await panel()
    .getByRole('button', { name: 'Review Pi tool context', exact: true })
    .click()
  await panel().getByTestId('pi-tool-candidate').waitFor()
  await panel().getByRole('checkbox').waitFor()
  assert.ok(
    await disabled(
      panel().getByRole('button', {
        name: 'Prepare Pi tool candidate',
        exact: true,
      }),
    ),
  )
}
async function prepare() {
  await panel().getByRole('checkbox').check()
  await panel()
    .getByRole('button', { name: 'Prepare Pi tool candidate', exact: true })
    .click()
  await panel()
    .getByText('Prepared; no model called', { exact: true })
    .waitFor()
  assert.ok(!(await panel().getByRole('checkbox').isChecked()))
  assert.ok(
    await disabled(
      panel().getByRole('button', {
        name: 'Run Pi tool research',
        exact: true,
      }),
    ),
  )
}
async function losePost(path) {
  let complete, fail
  const receipt = new Promise((resolveReceipt, rejectReceipt) => {
    complete = resolveReceipt
    fail = rejectReceipt
  })
  const pattern = `**${path}`
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    try {
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      const value = await response.json()
      await route.abort('failed')
      complete(value)
    } catch (error) {
      fail(error)
      await route.abort('failed').catch(() => {})
    }
  }
  await page.route(pattern, handler)
  return { receipt, stop: () => page.unroute(pattern, handler) }
}
async function settledRun(task, id, expected = 'succeeded') {
  let detail
  await poll(async () => {
    detail = await read(`/runs/${id}`)
    return ['succeeded', 'failed', 'canceled', 'interrupted'].includes(
      detail.run.status,
    )
  }, `Run ${id} settlement`)
  assert.equal(detail.run.task_id, task.id)
  assert.equal(detail.run.status, expected, detail.run.error)
  return detail
}
async function theme(style, mode) {
  const locale = mode === 'dark' ? 'zh' : 'en'
  const width = mode === 'dark' ? 390 : 1440
  await page.evaluate(
    ({ style, mode, locale }) => {
      localStorage.setItem('mybot.style', style)
      localStorage.setItem('mybot.mode', mode)
      localStorage.setItem('mybot.locale', locale)
    },
    { style, mode, locale },
  )
  await page.setViewportSize({ width, height: 1100 })
  await page.reload()
  await page
    .locator(`.wb-theme[data-style="${style}"][data-mode="${mode}"]`)
    .waitFor()
  return { locale, width }
}
async function geometry(kind, style, mode) {
  const value = await page.evaluate(() => {
    const root = document.querySelector('.wb-theme')
    const surface =
      document.querySelector('[data-testid="pi-tool-dialog"]') ?? root
    const computed = getComputedStyle(surface)
    const theme = getComputedStyle(root)
    const outside = [
      ...document.querySelectorAll(
        '[data-testid="pi-tool-dialog"],.wb-pi-tool-facts,.wb-pi-tool-facts dd,.wb-pi-tool-facts code',
      ),
    ].flatMap((node) => {
      const box = node.getBoundingClientRect()
      return box.width > 0 && (box.left < -1 || box.right > innerWidth + 1)
        ? [
            {
              tag: node.tagName,
              class: node.className,
              left: box.left,
              right: box.right,
            },
          ]
        : []
    })
    return {
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      outside,
      color: computed.color,
      font: computed.fontFamily,
      body: theme.getPropertyValue('--wb-bg').trim(),
      surface: theme.getPropertyValue('--wb-surface').trim(),
      radius: theme.getPropertyValue('--radius-container').trim(),
    }
  })
  assert.ok(value.document <= value.viewport + 1, JSON.stringify(value))
  assert.deepEqual(value.outside, [], JSON.stringify(value.outside))
  report.geometry.push({ kind, style, mode, ...value })
}
async function unknownRun(task, model, timeout) {
  await openEditor(task, model)
  if (timeout)
    await panel()
      .getByRole('spinbutton', { name: 'Call timeout (seconds)', exact: true })
      .fill('10')
  await preview()
  await prepare()
  const requestId = new URL(page.url()).hash.match(
    /taskPiToolRequest=([^&]+)/,
  )[1]
  await panel().getByRole('checkbox').check()
  await panel()
    .getByRole('button', { name: 'Run Pi tool research', exact: true })
    .click()
  await poll(
    async () => new URL(page.url()).hash.includes('taskRun='),
    'same Task queued unknown scenario',
  )
  const queued = await read(`/tasks/${task.id}/pi-tools/${requestId}`)
  assert.equal(queued.state, 'applied')
  const detail = await settledRun(task, queued.run_id, 'failed')
  assert.equal(detail.calls.length, 1)
  assert.equal(detail.artifacts.length, 0)
  const receipt = await read(`/tasks/${task.id}/pi-tools/${requestId}`)
  assert.equal(receipt.run.outcome_unknown, true)
  if (timeout) assert.match(detail.run.error, /timeout/)
  await openTask(task.id)
  await page.getByTestId('pi-tool-lock').waitFor()
  assert.ok(
    await disabled(
      page.getByRole('button', { name: 'Arrange execution', exact: true }),
    ),
  )
  await page
    .getByRole('button', { name: 'Check Pi tool state', exact: true })
    .click()
  await panel()
    .getByRole('button', {
      name: 'Check original Pi tool request',
      exact: true,
    })
    .waitFor()
  assert.equal(
    await panel()
      .getByRole('button', { name: 'Discard preparation', exact: true })
      .count(),
    0,
  )
  const before = (await fixtureStatus()).calls
  const originalPath = `/api/tasks/${task.id}/pi-tools/${requestId}`
  if (!timeout) {
    await page.route(`**${originalPath}`, (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: '{"detail":"fixture_missing_original_request"}',
      }),
    )
    await panel()
      .getByRole('button', {
        name: 'Check original Pi tool request',
        exact: true,
      })
      .click()
    await panel()
      .getByText(/A 404 does not prove/)
      .waitFor()
    assert.ok(page.url().includes(`taskPiToolRequest=${requestId}`))
    await page.unroute(`**${originalPath}`)
  }
  await panel()
    .getByRole('button', {
      name: 'Check original Pi tool request',
      exact: true,
    })
    .click()
  await panel()
    .getByText(/The original request stays locked/)
    .waitFor()
  assert.equal((await fixtureStatus()).calls, before)
  assert.equal(posts(`${originalPath}/execute`), 1)
  assert.equal(posts(`${originalPath}/discard`), 0)
  await capture(
    timeout ? 'timeout-original-lock.png' : 'unknown-original-get-lock.png',
  )
  report[timeout ? 'timeout' : 'unknown'] = {
    task_id: task.id,
    request_id: requestId,
    run_id: detail.run.id,
    status: detail.run.status,
    error: detail.run.error,
    outcome_unknown: receipt.run.outcome_unknown,
    calls: detail.calls.length,
    execute_posts: posts(`${originalPath}/execute`),
    discard_posts: posts(`${originalPath}/discard`),
  }
}

try {
  await page.goto(base)
  await post('/auth', { token: 'astryx-browser-fixture' })
  const initial = await read('/bootstrap')
  assert.equal(initial.capabilities.pi_tools_v1, true)
  const empty = await fixtureStatus()
  assert.equal(empty.calls, 0)
  assert.equal(empty.counts.tasks, 0)
  const project = await post(
    '/projects',
    {
      name: 'Pi restricted tool acceptance',
      directory: '.',
      goal: 'Inspect selected frozen code with auditable read/search tools.',
      notes: 'Disposable browser fixture; no paid model or source write.',
    },
    201,
  )
  const models = []
  for (const [name, model] of [
    ['Pi native read and search', 'mybot-pi-tools'],
    ['Pi timeout fixture', 'mybot-pi-tools-timeout'],
    ['Pi unknown fixture', 'mybot-pi-tools-unknown'],
  ])
    models.push(
      await post(
        '/models',
        {
          kind: 'pi_sdk',
          name,
          endpoint: empty.endpoint,
          model,
          key_env: '',
        },
        201,
      ),
    )
  const tasks = []
  for (const title of [
    'Native Pi read/search report',
    'Persisted Pi preparation',
    'Pi call timeout',
    'Pi disconnected outcome',
  ]) {
    tasks.push(
      await post(
        '/tasks',
        {
          project_id: project.id,
          title,
          goal: 'Read and literally search the explicitly selected file.',
          acceptance:
            'Keep exact Call, safe tool event and report evidence; do not claim tests.',
          files: ['src/selected.py', 'README.md'],
        },
        201,
      ),
    )
  }
  assert.equal((await fixtureStatus()).calls, 0)
  check(
    'Saving Project, Tasks and explicit Pi model configurations starts zero SDK requests',
  )

  await openTask(tasks[0].id)
  await page
    .getByRole('button', { name: 'Pi tool research', exact: true })
    .click()
  await panel().waitFor()
  await capture('explicit-empty-model-files.png')
  assert.ok(
    await disabled(
      panel().getByRole('button', {
        name: 'Review Pi tool context',
        exact: true,
      }),
    ),
  )
  assert.match(
    await panel()
      .getByRole('combobox', { name: 'Pi model', exact: true })
      .innerText(),
    /^Select/,
  )
  assert.ok(
    !(await panel()
      .getByRole('checkbox')
      .evaluateAll((nodes) => nodes.some((node) => node.checked))),
  )
  assert.equal((await fixtureStatus()).calls, 0)
  const selector = panel().getByRole('combobox', {
    name: 'Pi model',
    exact: true,
  })
  await selector.focus()
  await selector.press('Enter')
  await selector.press('End')
  await selector.press('Enter')
  await poll(
    async () => (await selector.innerText()).includes(models[0].name),
    'keyboard selects explicit Pi model',
  )
  await panel()
    .getByRole('checkbox', { name: 'src/selected.py', exact: true })
    .check()
  await preview()
  await capture('reviewed-frozen-candidate.png')
  assert.equal((await fixtureStatus()).counts.runs, 0)
  assert.equal((await fixtureStatus()).calls, 0)
  check(
    'Pi dialog defaults to no model/no files; keyboard explicitly selects a model and preview creates zero Runs or Calls',
  )

  const preparePath = `/api/tasks/${tasks[0].id}/pi-tools/prepare`
  const lostPrepare = await losePost(preparePath)
  await panel().getByRole('checkbox').check()
  await panel()
    .getByRole('button', { name: 'Prepare Pi tool candidate', exact: true })
    .click()
  const prepared = await lostPrepare.receipt
  assert.deepEqual(prepared.candidate.config, {
    model_id: models[0].id,
    files: ['src/selected.py'],
    max_calls: 4,
    max_tool_calls: 8,
    max_tool_result_bytes: 65536,
    max_output_tokens: 1800,
    call_timeout_seconds: 120,
    minutes: 5,
  })
  await panel()
    .getByRole('button', {
      name: 'Check original Pi tool request',
      exact: true,
    })
    .waitFor()
  await capture('prepare-response-lost.png')
  await lostPrepare.stop()
  assert.equal((await fixtureStatus()).counts.runs, 0)
  assert.equal((await fixtureStatus()).calls, 0)
  assert.ok(page.url().includes(`taskPiToolRequest=${prepared.request_id}`))
  await page.reload()
  await panel()
    .getByText('Prepared; no model called', { exact: true })
    .waitFor()
  assert.ok(!(await panel().getByRole('checkbox').isChecked()))
  assert.ok(
    await disabled(
      panel().getByRole('button', {
        name: 'Run Pi tool research',
        exact: true,
      }),
    ),
  )
  assert.equal(posts(preparePath), 1)
  assert.ok(
    report.reads.some((item) =>
      item.path.endsWith(`/pi-tools/${prepared.request_id}`),
    ),
  )
  await capture('prepared-reopen-fresh-consent.png')
  check(
    'Lost preparation response preserves its exclusive URL ID; reload GET recovers exact prepared candidate with fresh unchecked execution consent',
  )

  const executePath = `/api/tasks/${tasks[0].id}/pi-tools/${prepared.request_id}/execute`
  const lostExecute = await losePost(executePath)
  await panel().getByRole('checkbox').check()
  await panel()
    .getByRole('button', { name: 'Run Pi tool research', exact: true })
    .click()
  const applied = await lostExecute.receipt
  assert.equal(applied.state, 'applied')
  assert.equal(applied.request_id, prepared.request_id)
  assert.equal(applied.candidate_hash, prepared.candidate_hash)
  await panel()
    .getByRole('button', {
      name: 'Check original Pi tool request',
      exact: true,
    })
    .waitFor()
  await capture('execute-response-lost.png')
  await lostExecute.stop()
  await page.reload()
  await poll(
    async () =>
      page
        .url()
        .includes(`task/${tasks[0].id}?taskTab=work&taskRun=${applied.run_id}`),
    'same Task original receipt navigation',
  )
  const detail = await settledRun(tasks[0], applied.run_id)
  assert.equal(detail.calls.length, 2)
  assert.equal(detail.artifacts.length, 1)
  assert.equal(detail.artifacts[0].kind, 'report')
  assert.equal(detail.artifacts[0].decision, 'pending')
  assert.ok(
    detail.calls.every(
      (call) =>
        call.error_detail.requests === 1 &&
        call.error_detail.process_reaped === true,
    ),
  )
  assert.equal(posts(executePath), 1)
  const sdk = await fixtureStatus()
  assert.equal(sdk.calls, 2)
  assert.deepEqual(
    sdk.requests.map((item) => item.message_roles),
    [
      ['system', 'user'],
      ['system', 'user', 'assistant', 'tool', 'tool'],
    ],
  )
  assert.ok(
    sdk.requests.every(
      (item) =>
        item.max_tokens === 1800 &&
        item.stream === true &&
        !item.authorization_present &&
        !item.selected_body_in_initial_messages,
    ),
  )
  assert.equal(sdk.requests[1].selected_body_in_results, true)
  const audit = detail.events.filter((event) =>
    event.kind.startsWith('pi_tool.'),
  )
  assert.equal(audit.length, 4)
  assert.deepEqual(
    audit.map((event) => [
      event.payload.sequence,
      event.payload.tool_name,
      event.payload.status,
    ]),
    [
      [1, 'read_selected_file', 'started'],
      [1, 'read_selected_file', 'succeeded'],
      [2, 'search_selected_text', 'started'],
      [2, 'search_selected_text', 'succeeded'],
    ],
  )
  for (const event of audit) {
    assert.deepEqual(
      Object.keys(event.payload).sort(),
      [
        'call_id',
        'toolset_id',
        'sequence',
        'tool_call_id',
        'tool_name',
        'candidate_hash',
        'snapshot_hash',
        'arguments_sha256',
        'status',
        'output_bytes',
        'error_code',
      ].sort(),
    )
    assert.equal(event.payload.candidate_hash, prepared.candidate_hash)
    assert.ok(!JSON.stringify(event).includes('PI_BROWSER_SELECTED_SENTINEL'))
  }
  assert.ok(
    !JSON.stringify(detail.run.context).includes(
      'PI_BROWSER_SELECTED_SENTINEL',
    ),
  )
  await page.getByText('Frozen context & tool audit', { exact: true }).click()
  await page.getByTestId('pi-tool-run-facts').waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Pause', exact: true }).count(),
    0,
  )
  assert.equal(
    await page
      .getByRole('button', { name: 'Retry & resources', exact: true })
      .count(),
    0,
  )
  await capture('native-tools-report-audit.png')
  report.execution = {
    task_id: tasks[0].id,
    request_id: prepared.request_id,
    candidate_hash: prepared.candidate_hash,
    run_id: detail.run.id,
    run_status: detail.run.status,
    calls: detail.calls.length,
    report_count: detail.artifacts.length,
    tool_events: audit.length,
    prepare_posts: posts(preparePath),
    execute_posts: posts(executePath),
    call_usage: detail.calls.map(
      ({ input_tokens, output_tokens, error_detail }) => ({
        input_tokens,
        output_tokens,
        diagnostics: error_detail,
      }),
    ),
  }
  await writeFile(
    resolve(out, 'safe-tool-audit.json'),
    JSON.stringify(audit, null, 2),
  )
  check(
    'Real pinned SDK read/search native tool results produce exactly two Calls and one pending report; lost execute uses original GET and navigates the same Task Run',
  )

  await openTask(tasks[0].id, `?taskTab=review&taskRun=${detail.run.id}`)
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await poll(
    async () =>
      (await read(`/runs/${detail.run.id}`)).artifacts[0].decision ===
      'accepted',
    'ordinary manual report acceptance',
  )
  check(
    'Pi final report uses the existing explicit human review; model completion never auto-accepts it',
  )

  await openEditor(tasks[1], models[0])
  await preview()
  await prepare()
  const persistedId = new URL(page.url()).hash.match(
    /taskPiToolRequest=([^&]+)/,
  )[1]
  assert.equal((await fixtureStatus()).calls, 2)
  await panel().getByRole('button', { name: 'Close', exact: true }).click()
  await openTask(tasks[1].id)
  await page.getByTestId('pi-tool-lock').waitFor()
  assert.ok(
    await disabled(
      page.getByRole('button', { name: 'Arrange execution', exact: true }),
    ),
  )
  await page
    .getByRole('button', { name: 'Check Pi tool state', exact: true })
    .click()
  await panel()
    .getByText('Prepared; no model called', { exact: true })
    .waitFor()
  assert.ok(page.url().includes(`taskPiToolRequest=${persistedId}`))
  assert.ok(!(await panel().getByRole('checkbox').isChecked()))
  for (const style of ['neutral', 'zira', 'y2k'])
    for (const mode of ['light', 'dark']) {
      const { locale } = await theme(style, mode)
      await panel()
        .getByText(
          locale === 'zh'
            ? '已准备，尚未调用模型'
            : 'Prepared; no model called',
          { exact: true },
        )
        .waitFor()
      assert.ok(!(await panel().getByRole('checkbox').isChecked()))
      await geometry('prepared', style, mode)
      await capture(`prepared-${style}-${mode}.png`)
      if (locale === 'zh') {
        const action = panel().getByRole('button', {
          name: '运行Pi工具研究',
          exact: true,
        })
        await action.scrollIntoViewIfNeeded()
        assert.ok(await disabled(action))
        assert.ok(!(await panel().getByRole('checkbox').isChecked()))
        await capture(`prepared-${style}-${mode}-actions.png`)
      }
    }
  const signatures = report.geometry.filter((item) => item.kind === 'prepared')
  assert.ok(
    new Set(signatures.map((item) => `${item.color}|${item.body}|${item.font}`))
      .size >= 3,
  )
  await theme('neutral', 'light')
  await panel()
    .getByText('Prepared; no model called', { exact: true })
    .waitFor()
  const discardTrigger = panel().getByRole('button', {
    name: 'Discard preparation',
    exact: true,
  })
  await discardTrigger.focus()
  await discardTrigger.press('Enter')
  const discard = page.getByRole('dialog', {
    name: 'Discard Pi tool preparation?',
    exact: true,
  })
  await discard.waitFor()
  await capture('explicit-discard-confirmation.png')
  await page.keyboard.press('Escape')
  await discard.waitFor({ state: 'hidden' })
  assert.ok(
    await discardTrigger.evaluate((node) => node === document.activeElement),
  )
  await discardTrigger.click()
  await discard
    .getByRole('button', { name: 'Confirm discard', exact: true })
    .click()
  await panel().waitFor({ state: 'hidden' })
  const discarded = await read(`/tasks/${tasks[1].id}/pi-tools/${persistedId}`)
  assert.equal(discarded.state, 'discarded')
  assert.equal(discarded.run_id, null)
  assert.equal((await fixtureStatus()).calls, 2)
  check(
    'Independently hydrated prepared job reopens by original ID, renders three styles/both modes/Chinese 390 without overflow, and requires keyboard-confirmed discard with Escape focus restoration',
  )

  for (const style of ['neutral', 'zira', 'y2k'])
    for (const mode of ['light', 'dark']) {
      await theme(style, mode)
      const zh = mode === 'dark'
      await page.goto(
        `${base}#task/${tasks[0].id}?taskTab=work&taskRun=${detail.run.id}`,
      )
      await page.reload()
      await page
        .getByText(zh ? '冻结资料与工具审计' : 'Frozen context & tool audit', {
          exact: true,
        })
        .click()
      await page.getByTestId('pi-tool-run-facts').waitFor()
      await geometry('run', style, mode)
      await capture(`run-${style}-${mode}.png`)
    }
  check(
    'One Run/report/audit component tree renders across three styles, both modes, English desktop and Chinese mobile with actual computed token differences',
  )
  await theme('neutral', 'light')
  await unknownRun(tasks[2], models[1], true)
  check(
    'Real SDK ten-second timeout creates one failed unknown Call, no report, and a persisted GET-only Task lock without discard/retry',
  )
  await page.goto(base)
  await page.reload()
  await unknownRun(tasks[3], models[2], false)
  check(
    'Real SDK connection loss retains its original request lock through a synthetic 404 and later GET; no execute replay, replacement or discard occurs',
  )
  const final = await fixtureStatus()
  assert.equal(final.calls, 4)
  assert.deepEqual(final.counts, {
    projects: 1,
    tasks: 4,
    models: 3,
    runs: 3,
    calls: 4,
    artifacts: 1,
    events: final.counts.events,
    pi_tool_jobs: 4,
  })
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.external, [])
  report.final = final
  await writeFile(
    resolve(out, 'sdk-request-counts.json'),
    JSON.stringify(final, null, 2),
  )
  check(
    'Final isolated SQLite counts and source hashes confirm no original-source writes, no hidden SDK retries, no browser page errors and no external browser HTTP',
  )
} catch (reason) {
  report.failure = String(reason)
  await page
    .screenshot({ path: resolve(out, 'failure.png'), fullPage: true })
    .catch(() => {})
  throw reason
} finally {
  await writeFile(
    resolve(out, 'verification.json'),
    JSON.stringify(report, null, 2),
  )
  await browser.close()
}
