import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { chromium } from '/tmp/mybot-browser-tools/node_modules/playwright/index.mjs'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const origin = 'http://127.0.0.1:5195'
const evidence = path.join(root, 'frontend/evidence/task-entry-2026-12-01')
const report = { checks: [], samples: [], writes: [], errors: [], external: [], passed: false }
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const closed = (port) => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', () => { socket.destroy(); resolve(true) })
})
const digest = (value) => createHash('sha256').update(value).digest('hex')
const files = [
  'frontend/dist/index.html', 'frontend/src/workbench/FocusedWorkbench.tsx',
  'frontend/src/workbench/TaskInspector.tsx', 'frontend/src/workbench/TaskWorkspace.tsx',
  'frontend/src/workbench/focused-workbench.css',
]
const hashes = async () => Object.fromEntries(await Promise.all(files.map(async (file) =>
  [file, digest(await readFile(path.join(root, file)))])))
let child, browser, context, page, failure, serviceOutput = ''
try {
  for (const port of [4195, 5195]) assert.equal(await closed(port), true, `Port ${port} occupied`)
  await mkdir(evidence, { recursive: true })
  report.before = await hashes()
  const temporary = await mkdtemp('/tmp/mybot-question-dispatch.')
  child = spawn(path.join(root, '.venv/bin/python'), [
    'tests/question_dispatch_browser_server.py', temporary, '4195', 'fresh',
  ], {
    cwd: root, env: { ...process.env, PYTHONPATH: root }, detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (value) => { serviceOutput += value })
  child.stderr.on('data', (value) => { serviceOutput += value })
  let ready = false
  for (let attempt = 0; attempt < 150; attempt++) {
    if (child.exitCode !== null) throw new Error(`Fixture exited: ${serviceOutput}`)
    try { if ((await fetch(`${origin}/healthz`)).ok) { ready = true; break } } catch {}
    await delay(100)
  }
  assert.equal(ready, true, 'Fixture startup timed out')
  browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true })
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  page = await context.newPage()
  page.on('pageerror', (error) => report.errors.push(error.message))
  await page.goto(origin)
  const setup = await page.evaluate(async () => {
    const post = async (path, body) => {
      const response = await fetch('/api' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Workbench-Request': '1' },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error(`Setup ${path}: ${response.status}`)
      return response.json()
    }
    await post('/auth', { token: 'question-dispatch-v1-owned-browser' })
    const project = await post('/projects', { name: 'Task entry fixture', directory: '.', notes: '' })
    await post('/models', { name: 'Owned entry model', model: 'owned-entry',
      endpoint: 'http://127.0.0.1:1/never-contacted', key_env: '' })
    return post('/tasks', { project_id: project.id, title: 'Visible task workspace entry',
      goal: 'Review explicit requirements before any model request',
      acceptance: 'Open the exact task and clarification configuration without execution',
      files: ['alpha.md', 'beta.md'] })
  })
  await context.route('**/*', (route) => {
    const request = route.request(), url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== origin) {
      report.external.push(url.origin)
      return route.abort()
    }
    if (url.pathname.startsWith('/api/') && request.method() !== 'GET') {
      report.writes.push({ path: url.pathname, method: request.method() })
      return route.abort()
    }
    return route.continue()
  })
  for (const style of ['neutral', 'zira', 'gothic']) {
    for (const mode of ['light', 'dark']) {
      for (const width of [1440, 390]) {
        const locale = width === 390 ? 'zh' : 'en'
        await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
        await page.evaluate(({ style, mode, locale }) => {
          localStorage.setItem('mybot.style', style)
          localStorage.setItem('mybot.mode', mode)
          localStorage.setItem('mybot.locale', locale)
        }, { style, mode, locale })
        await page.goto(`${origin}/#workbench`)
        await page.reload()
        await page.getByRole('button', { name: setup.title, exact: true }).first().waitFor()
        const entryName = locale === 'zh' ? '打开任务工作区' : 'Open task workspace'
        const listEntry = page.getByRole('link', { name: entryName, exact: true }).first()
        await listEntry.waitFor()
        assert.ok((await listEntry.innerText()).includes(locale === 'zh' ? '工作区' : 'Workspace'))
        await page.screenshot({ path: path.join(evidence, `${style}-${mode}-${width}-list.png`) })
        await page.getByRole('button', { name: setup.title, exact: true }).first().click()
        const inspector = page.locator('.wf-task-inspector')
        await inspector.getByRole('link', { name: entryName, exact: true }).waitFor()
        await inspector.getByRole('link', { name: entryName, exact: true }).click()
        await page.getByTestId('task-workspace').waitFor()
        assert.ok(page.url().includes(`#task/${setup.id}`))
        const command = page.getByRole('button', {
          name: locale === 'zh' ? '派发两个可提问 Worker' : 'Dispatch two workers with clarification',
          exact: true,
        })
        await command.waitFor()
        const sample = await command.evaluate((element) => {
          const theme = document.querySelector('.wb-theme'), box = element.getBoundingClientRect()
          return {
            style: theme.dataset.style, mode: theme.dataset.mode,
            width: innerWidth, documentWidth: document.documentElement.scrollWidth,
            firstCommand: element.closest('.wb-task-heading-actions')?.firstElementChild === element,
            commandTop: box.top, commandRight: box.right,
            background: getComputedStyle(element).backgroundColor,
          }
        })
        assert.equal(sample.style, style)
        assert.equal(sample.mode, mode)
        assert.equal(sample.firstCommand, true)
        assert.ok(sample.commandTop >= 0 && sample.commandTop < (width === 390 ? 844 : 1000))
        assert.ok(sample.documentWidth <= width + 1 && sample.commandRight <= width + 1)
        await page.screenshot({ path: path.join(evidence, `${style}-${mode}-${width}-task.png`) })
        await command.click()
        const dialog = page.getByTestId('question-dispatch-dialog')
        await dialog.waitFor()
        assert.equal(await dialog.locator('input[type=checkbox]:checked').count(), 0)
        assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
        assert.equal(await command.evaluate((element) => element === document.activeElement), true)
        report.samples.push(sample)
        report.checks.push(`${style}/${mode}/${width}: visible list -> exact workspace -> pristine dialog -> keyboard focus`)
      }
    }
  }
  report.fixture = await page.evaluate(async () => (await fetch('/fixture/status')).json())
  assert.equal(report.fixture.request_count, 0)
  assert.deepEqual(report.fixture.original_hashes, report.fixture.current_hashes)
  assert.deepEqual(report.writes, [])
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.external, [])
  report.after = await hashes()
  assert.deepEqual(report.before, report.after)
  report.passed = true
} catch (error) {
  failure = error
  report.failure = String(error)
  if (page) {
    report.failureDom = await page.locator('body').innerText().catch(() => '')
    await page.screenshot({ path: path.join(evidence, 'failure.png') }).catch(() => {})
  }
} finally {
  await context?.close()
  await browser?.close()
  if (child && child.exitCode === null && child.signalCode === null) {
    try { process.kill(-child.pid, 'SIGTERM') } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(5000)])
    if (child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGKILL') } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
      await new Promise((resolve) => child.once('exit', resolve))
    }
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await closed(4195) && await closed(5195)) break
    await delay(100)
  }
  report.cleanup = { processExited: !child || child.exitCode !== null || child.signalCode !== null,
    backendClosed: await closed(4195), frontendClosed: await closed(5195) }
  if (!Object.values(report.cleanup).every(Boolean)) report.passed = false
  await mkdir(evidence, { recursive: true })
  await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(report, null, 2) + '\n')
}
if (failure) throw failure
assert.equal(report.passed, true)
console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, requests: 0, cleanup: report.cleanup }))
