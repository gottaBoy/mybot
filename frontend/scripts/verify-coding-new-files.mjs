import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { acceptanceHashes } from './verify-task-acceptance-hashes.mjs'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const cli = process.env.ORCA_CLI_COMMAND
assert.ok(cli, 'Use the version-matched Orca CLI from the current session')
const page = process.env.NEW_FILES_BROWSER_PAGE
assert.ok(page, 'Provide an owned Orca browser page')
const out = path.resolve(process.env.NEW_FILES_EVIDENCE_DIR)
assert.ok(out.startsWith(path.join(root, 'frontend/evidence/coding-new-files-2026-12-02/')))
await mkdir(out, { recursive: true })
const origin = 'http://127.0.0.1:4198'
const report = { status: 'running', checks: [], geometry: [], screenshots: [], errors: [] }
const verifierHash = async () => {
  const files = ['frontend/scripts/verify-coding-new-files.mjs', 'tests/new_files_browser_server.py']
  return createHash('sha256').update(JSON.stringify(await Promise.all(files.map(async (file) =>
    [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])))).digest('hex')
}
report.verifierHashBefore = await verifierHash()
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const command = (args) => {
  const value = JSON.parse(execFileSync(cli, [...args, '--json'], {
    cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024,
  }))
  assert.equal(value.ok, true, JSON.stringify(value))
  return value.result
}
const evaluate = (expression) => {
  const result = command(['eval', '--page', page, '--expression', expression])
  if (typeof result.result !== 'string') return result.result
  try { return JSON.parse(result.result) } catch { return result.result }
}
const navigate = (url) => {
  command(['goto', '--page', page, '--url', url])
  command(['reload', '--page', page])
}
const wait = async (expression, label) => {
  for (let i = 0; i < 35; i++) {
    if (evaluate(expression)) return
    await delay(150)
  }
  throw new Error(`Timed out: ${label}`)
}
const api = (route, body) => evaluate(`(async()=>{
  const r=await fetch(${JSON.stringify('/api' + route)},{
    ${body === undefined ? '' : `method:"POST",body:JSON.stringify(${JSON.stringify(body)}),`}
    headers:{"Content-Type":"application/json","X-Workbench-Request":"1"}});
  const value=await r.json(); if(!r.ok) throw Error(JSON.stringify(value)); return value;
})()`)
const click = (name) => evaluate(`(()=>{
  const buttons=[...document.querySelectorAll('button,[role="button"]')];
  const e=buttons.find(b=>(b.getAttribute("aria-label")??b.textContent.trim())===${JSON.stringify(name)});
  if(!e || e.disabled || e.getAttribute("aria-disabled")==="true") throw Error("Button unavailable: "+${JSON.stringify(name)});
  e.click(); return true;
})()`)
const fill = (name, value) => evaluate(`(()=>{
  const e=[...document.querySelectorAll("textarea,input")].find(e=>
    (e.getAttribute("aria-label")??[...(e.labels??[])].map(l=>l.textContent.trim()).join(" "))===${JSON.stringify(name)});
  if(!e) throw Error("Field unavailable: "+${JSON.stringify(name)});
  Object.getOwnPropertyDescriptor(e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(e,${JSON.stringify(value)});
  e.dispatchEvent(new Event("input",{bubbles:true})); return true;
})()`)
const choose = async (name, option) => {
  const ref = async (role, matches) => {
    for (let i = 0; i < 20; i++) {
      const tree = command(['snapshot', '--page', page, '--interactive'])
      const entry = Object.entries(tree.refs).find(([, item]) => item.role === role && matches(item.name))
      if (entry) return '@' + entry[0]
      await delay(150)
    }
    throw Error(`Accessible ${role} unavailable: ${name}/${option}`)
  }
  command(['click', '--page', page, '--element', await ref('combobox', (value) => value === name)])
  command(['click', '--page', page, '--element', await ref('option', (value) => value.includes(option))])
}
const consent = () => evaluate(`(()=>{
  const d=document.querySelector('dialog,[role="dialog"]');
  const e=d?.querySelector('input[type="checkbox"],[role="checkbox"]');
  if(!e) throw Error("Consent unavailable"); e.click(); return true;
})()`)
const check = (name) => { report.checks.push(name); console.log(`PASS ${name}`) }
const closed = () => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port: 4198 })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => { socket.destroy(); resolve(error.code === 'ECONNREFUSED') })
})
const before = await acceptanceHashes()
report.hashesBefore = { source: before.sourceHash, build: before.buildHash, index: before.buildIndexHash }
assert.equal(await closed(), true, 'Refuse an occupied fixture port')
const fixture = await mkdtemp('/tmp/mybot-new-files.')
let child, failure
try {
  child = spawn(path.join(root, '.venv/bin/python'), ['-m', 'tests.new_files_browser_server', fixture], {
    cwd: root, env: { ...process.env, MYBOT_BROWSER_FIXTURE: '1', NEW_FILES_BUILD_HASH: before.buildIndexHash },
    stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  })
  let logs = ''
  child.stdout.on('data', (value) => { logs += value })
  child.stderr.on('data', (value) => { logs += value })
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(origin)).ok) break } catch {}
    if (child.exitCode !== null) throw Error(logs)
    await delay(150)
  }
  navigate(origin)
  api('/auth', { token: 'adr0045-owned-fixture' })
  evaluate('localStorage.setItem("mybot.locale","en"); localStorage.setItem("mybot.style","neutral"); localStorage.setItem("mybot.mode","light"); true')
  const project = api('/projects', { name: 'Owned creation verification', directory: '.', notes: 'Explicit local fixture only.' })
  const model = api('/models', { name: 'Deterministic fixture', model: 'new-files-fixture', endpoint: 'http://127.0.0.1:9999/v1', key_env: '' })
  const task = api('/tasks', {
    project_id: project.id, title: 'Create an addition module',
    goal: 'Create helpers/addition.py implementing signed addition.',
    acceptance: 'The two immutable tests pass. Original files remain unchanged.',
    files: ['test_addition.py'],
  })
  report.taskId = task.id
  assert.equal(api('/bootstrap').capabilities.coding_new_files, true)
  navigate(`${origin}/#task/${task.id}`)
  await wait('!!document.querySelector(".wb-shell") && [...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Implement & validate")', 'Task entry')
  click('Implement & validate')
  await wait('!!document.querySelector(\'dialog textarea,[role="dialog"] textarea\')', 'Coding dialog')
  fill('New files (one per line)', 'helpers/addition.py')
  click('Review sources & test environment')
  await wait('document.body.textContent.includes("New paths in the copy")', 'Frozen absent paths')
  assert.equal((await (await fetch(`${origin}/fixture/facts`)).json()).calls, 0)
  check('The real dialog freezes explicit absent paths without a model call')

  // Drop only the response seen by the product after its one real prepare.
  evaluate(`(()=>{
    const original=window.fetch;
    window.fetch=async function(input,init){
      const response=await original.call(this,input,init);
      if(String(input).endsWith("/coding/prepare") && init?.method==="POST") throw TypeError("Fixture lost prepare response");
      return response;
    }; return true;
  })()`)
  consent()
  click('Confirm implementation & tests')
  await wait('location.hash.includes("codingRequest=") && document.body.textContent.includes("outcome is unknown")', 'Unknown original request')
  report.preparedUrl = evaluate('location.href')
  navigate(report.preparedUrl)
  await wait('document.body.textContent.includes("Discard this preparation")', 'Prepared GET recovery')
  assert.equal(evaluate('document.querySelector(\'dialog input[type="checkbox"],[role="dialog"] input[type="checkbox"]\')?.checked ?? false'), false)
  check('A lost prepare restores the same frozen candidate and unchecked consent by GET')

  for (const style of ['neutral', 'zira', 'gothic']) {
    for (const mode of ['light', 'dark']) {
      for (const width of [1440, 390]) {
        evaluate(`localStorage.setItem("mybot.style",${JSON.stringify(style)});localStorage.setItem("mybot.mode",${JSON.stringify(mode)});localStorage.setItem("mybot.locale",${JSON.stringify(width === 390 ? 'zh' : 'en')});true`)
        navigate(report.preparedUrl)
        command(['viewport', '--page', page, '--width', String(width), '--height', '1000', ...(width === 390 ? ['--mobile'] : [])])
        await wait('!!document.querySelector(\'dialog,[role="dialog"]\') && document.body.textContent.includes("helpers/addition.py")', 'Prepared theme render')
        await wait(`!!document.querySelector('.wb-theme[data-style="${style}"][data-mode="${mode}"]')`, 'Applied theme')
        const geometry = evaluate(`(()=>{
          const d=document.querySelector('dialog,[role="dialog"]'), r=d.getBoundingClientRect(), s=getComputedStyle(d);
          const theme=document.querySelector('.wb-theme');
          return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,left:r.left,right:r.right,color:s.color,background:s.backgroundColor,
            appliedStyle:theme.dataset.style,appliedMode:theme.dataset.mode,font:s.fontFamily,locale:document.documentElement.lang};
        })()`)
        assert.ok(geometry.left >= -1 && geometry.right <= width + 1, JSON.stringify(geometry))
        assert.ok(geometry.scrollWidth <= width + 1, JSON.stringify(geometry))
        assert.equal(geometry.appliedStyle, style)
        assert.equal(geometry.appliedMode, mode)
        assert.equal(geometry.locale, width === 390 ? 'zh-CN' : 'en')
        report.geometry.push({ style, mode, width, ...geometry })
        const shot = command(['screenshot', '--page', page])
        const png = shot.path ?? shot.file ?? shot.screenshotPath
        assert.ok(png, JSON.stringify(shot))
        const name = `prepared-${style}-${mode}-${width}.png`
        await copyFile(png, path.join(out, name))
        report.screenshots.push(name)
      }
    }
  }
  check('One prepared dialog retains exact paths across three styles, both modes and desktop/Chinese mobile')
  evaluate('localStorage.setItem("mybot.locale","en");true')
  navigate(report.preparedUrl)
  command(['viewport', '--page', page, '--width', '1440', '--height', '1000'])
  await wait('document.body.textContent.includes("Confirm implementation & tests")', 'English prepared dialog')
  consent()
  click('Confirm implementation & tests')
  await wait('!document.querySelector(\'dialog,[role="dialog"]\')', 'Run started')
  let result
  for (let i = 0; i < 50; i++) {
    const data = api('/bootstrap'), run = data.runs[0]
    if (run && ['succeeded', 'failed'].includes(run.status)) {
      result = api(`/runs/${run.id}`)
      break
    }
    await delay(150)
  }
  assert.equal(result?.run.status, 'succeeded', JSON.stringify(result))
  report.runId = result.run.id
  const tests = result.artifacts.filter((a) => a.kind === 'test_result').map((a) => JSON.parse(a.content)).sort((a,b) => a.round-b.round)
  assert.deepEqual(tests.map((t) => t.passed), [false, false, true])
  assert.deepEqual(tests.map((t) => t.tests_run), [2, 2, 2])
  await wait('document.body.textContent.includes("New paths")', 'Actual Run scope')
  const checkpoint = result.artifacts.find((a) => a.kind === 'code_checkpoint')
  assert.equal(JSON.parse(checkpoint.content).schema_version, 2)
  navigate(`${origin}/#run/${result.run.id}?runArtifact=${checkpoint.id}`)
  await wait('!!document.querySelector(\'[data-testid="code-checkpoint"]\')', 'Schema2 artifact UI')
  check('Actual baseline failure, creation failure and repair pass produce a readable schema2 checkpoint')
  report.actualTests = tests.map(({ round, passed, tests_run, exit_code }) => ({ round, passed, tests_run, exit_code }))
  navigate(`${origin}/#task/${task.id}`)
  await wait('[...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Implement & validate")', 'Continuation entry')
  click('Implement & validate')
  await wait('!!document.querySelector(\'dialog textarea,[role="dialog"] textarea\')', 'Continuation dialog')
  fill('New files (one per line)', 'helpers/addition.py')
  await choose('Implementation starting point', 'Prior code checkpoint')
  await choose('Code starting point', checkpoint.title)
  fill('Requirements for this implementation', 'Keep the module and document signed addition.')
  click('Review sources & test environment')
  await wait('document.body.textContent.includes("Continuation code snapshot")', 'Inherited module preview')
  consent()
  click('Confirm implementation & tests')
  await wait('!document.querySelector(\'dialog,[role="dialog"]\')', 'Continuation started')
  let continued
  for (let i = 0; i < 50; i++) {
    const data = api('/bootstrap'), run = data.runs.find((r) => r.id !== result.run.id)
    if (run && ['succeeded', 'failed'].includes(run.status)) { continued = api(`/runs/${run.id}`); break }
    await delay(150)
  }
  assert.equal(continued?.run.status, 'succeeded', JSON.stringify(continued))
  report.continuationRunId = continued.run.id
  const freshTests = continued.artifacts.filter((a) => a.kind === 'test_result').map((a) => JSON.parse(a.content))
  assert.equal(freshTests.length, 2)
  assert.ok(freshTests.every((t) => t.passed && t.tests_run === 2))
  const incremental = continued.artifacts.find((a) => a.kind === 'incremental_diff')
  assert.ok(incremental.content.includes('--- a/helpers/addition.py'))
  navigate(`${origin}/#run/${continued.run.id}?runArtifact=${incremental.id}`)
  await wait('!!document.querySelector(\'[data-testid="coding-diff"]\')', 'Incremental module Diff')
  check('The checkpoint picker starts a new Run with inherited module contents, fresh tests and an incremental Diff')
  report.facts = await (await fetch(`${origin}/fixture/facts`)).json()
  assert.equal(report.facts.calls, 3)
  assert.equal(report.facts.original_tests_unchanged, true)
  assert.equal(report.facts.new_path_absent, true)
  check('Three fixture calls across two Runs preserve immutable originals and original-path absence')
  report.status = 'passed'
} catch (error) {
  failure = error
  report.status = 'failed'
  report.errors.push(String(error.stack ?? error))
  try { report.lastSnapshot = command(['snapshot', '--page', page, '--compact']) } catch {}
  console.error(report.errors.at(-1))
} finally {
  if (child?.exitCode === null && child.signalCode === null) {
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(4000)])
    if (child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGKILL') } catch {}
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(2000)])
    }
  }
  report.portClosed = await closed()
  const after = await acceptanceHashes()
  report.hashesAfter = { source: after.sourceHash, build: after.buildHash, index: after.buildIndexHash }
  report.hashesMatch = JSON.stringify(report.hashesBefore) === JSON.stringify(report.hashesAfter)
  report.verifierHashAfter = await verifierHash()
  report.verifierHashesMatch = report.verifierHashBefore === report.verifierHashAfter
  await writeFile(path.join(out, 'verification.json'), JSON.stringify(report, null, 2) + '\n')
}
assert.equal(report.portClosed, true)
assert.equal(report.hashesMatch, true)
assert.equal(report.verifierHashesMatch, true)
if (failure) throw failure
