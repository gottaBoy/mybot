import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import http from 'node:http'
import path from 'node:path'
import { acceptanceHashes } from './verify-task-acceptance-hashes.mjs'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const cli = process.env.ORCA_CLI_COMMAND, page = process.env.CODING_REPORTS_BROWSER_PAGE
assert.ok(cli && page)
const out = path.resolve(process.env.CODING_REPORTS_EVIDENCE_DIR)
assert.ok(out.startsWith(path.join(root, 'frontend/evidence/coding-reports-2026-12-05/')))
await mkdir(path.dirname(out), { recursive: true })
await mkdir(out, { recursive: false })
const origin = 'http://localhost:4199'
const report = { status: 'running', checks: [], geometry: [], screenshots: [], errors: [] }
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const sha = (text) => createHash('sha256').update(text).digest('hex')
async function hashes() {
  const values = await acceptanceHashes()
  return { source: values.sourceHash, build: values.buildHash, index: values.buildIndexHash,
    verifier: sha(JSON.stringify(await Promise.all([
      'frontend/scripts/verify-coding-reports.mjs', 'tests/coding_reports_browser_server.py',
    ].map(async (file) => [file, sha(await readFile(path.join(root, file)))])))) }
}
function command(args) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = JSON.parse(execFileSync(cli, [...args, '--json'], {
        cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 3 * 1024 * 1024,
      }))
      assert.equal(response.ok, true, JSON.stringify(response))
      return response.result
    } catch (error) {
      const message = error.stdout ? JSON.parse(error.stdout).error.message : String(error)
      if (attempt < 2 && ['click', 'focus', 'check'].includes(args[0]) &&
        message.includes('keyboard focus') && message.includes('not sent')) continue
      throw Error(message)
    }
  }
}
function evaluate(expression) {
  const result = command(['eval', '--page', page, '--expression', expression]).result
  if (typeof result !== 'string') return result
  try { return JSON.parse(result) } catch { return result }
}
async function wait(expression, label) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (evaluate(`Boolean(${expression})`)) return
    await delay(150)
  }
  throw Error(`Timed out: ${label}`)
}
function element(name, role = 'button') {
  const tree = command(['snapshot', '--page', page, '--interactive'])
  const entry = Object.entries(tree.refs).find(([, item]) => item.role === role && item.name === name)
  assert.ok(entry, `Missing ${role}: ${name}`)
  return '@' + entry[0]
}
function click(name, keyboard = false, role = 'button') {
  const ref = element(name, role)
  if (keyboard) {
    command(['focus', '--page', page, '--element', ref])
    command(['keypress', '--page', page, '--key', role === 'checkbox' ? 'Space' : 'Enter'])
  } else command(['click', '--page', page, '--element', ref])
}
const api = (route, body) => evaluate(`(async()=>{
  const r=await fetch(${JSON.stringify('/api' + route)},{
    ${body === undefined ? '' : `method:"POST",body:JSON.stringify(${JSON.stringify(body)}),`}
    headers:{"Content-Type":"application/json","X-Workbench-Request":"1"}});
  const v=await r.json();if(!r.ok)throw Error(JSON.stringify(v));return v;
})()`)
const fixtureRead = (route) => new Promise((resolve, reject) => {
  const request = http.get(`http://127.0.0.1:4199${route}`, { agent: false }, (response) => {
    let text = ''
    response.setEncoding('utf8')
    response.on('data', (part) => { text += part })
    response.on('end', () => {
      try {
        assert.equal(response.statusCode, 200)
        resolve(JSON.parse(text))
      } catch (error) { reject(error) }
    })
  })
  request.on('error', reject)
})
const facts = () => fixtureRead('/fixture/facts')
const check = (name) => { report.checks.push(name); console.log(`PASS ${name}`) }
const closed = () => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port: 4199 })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => { socket.destroy(); resolve(error.code === 'ECONNREFUSED') })
})
async function navigate(url, width = 1440) {
  command(['goto', '--page', page, '--url', url])
  command(['wait', '--page', page, '--load', 'load'])
  command(['reload', '--page', page])
  command(['wait', '--page', page, '--load', 'load'])
  command(['viewport', '--page', page, '--width', String(width), '--height', width === 390 ? '844' : '900',
    ...(width === 390 ? ['--mobile'] : [])])
  command(['set', 'media', '--page', page, '--reduced-motion', 'reduce'])
}
async function picture(name) {
  const shot = command(['screenshot', '--page', page])
  await copyFile(shot.path, path.join(out, name))
  report.screenshots.push(name)
}
const consent = () => click('Confirm sending this context, changing the isolated copy and running these tests; model charges may apply',
  true, 'checkbox')
async function finishRun(id) {
  let value
  for (let attempt = 0; attempt < 80; attempt++) {
    value = api(`/runs/${id}`)
    if (['succeeded', 'failed'].includes(value.run.status)) return value
    await delay(150)
  }
  throw Error('Run did not finish')
}
report.hashesBefore = await hashes()
assert.equal(await closed(), true, 'Refuse occupied fixture port')
const directory = await mkdtemp('/tmp/mybot-coding-reports.')
let child, failure
try {
  child = spawn(path.join(root, '.venv/bin/python'), ['-m', 'tests.coding_reports_browser_server', directory], {
    cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MYBOT_BROWSER_FIXTURE: '1', CODING_REPORTS_BUILD_HASH: report.hashesBefore.index, PYTHONPATH: '.:tests' },
  })
  let log = ''
  child.stdout.on('data', (text) => { log += text })
  child.stderr.on('data', (text) => { log += text })
  for (let attempt = 0; attempt < 60; attempt++) {
    try { if ((await fixtureRead('/healthz')).status === 'ok') break } catch {}
    if (child.exitCode !== null) throw Error(log)
    await delay(150)
  }
  command(['goto', '--page', page, '--url', origin])
  api('/auth', { token: 'adr0053-owned-fixture' })
  evaluate('localStorage.setItem("mybot.locale","en");localStorage.setItem("mybot.style","neutral");localStorage.setItem("mybot.mode","light");true')
  const project = api('/projects', { name: 'Owned research-to-code fixture', directory: '.', notes: '' })
  const model = api('/models', { name: 'Deterministic local adapter', model: 'owned-report-fixture',
    endpoint: 'http://127.0.0.1:9999/v1', key_env: '' })
  const task = api('/tasks', { project_id: project.id, title: 'Adopt a reviewed plan and correct signed addition',
    goal: 'Implement signed addition using an explicitly adopted research report.',
    acceptance: 'The original positive and negative regression tests pass.',
    files: ['calculator.py', 'test_calculator.py'] })
  report.taskId = task.id
  const config = {
    workers: [
      { key: 'solution', title: 'Adopted signed-addition findings', objective: 'Inspect the signed-addition correction',
        model_id: model.id, files: ['calculator.py'] },
      { key: 'alternative', title: 'Separate unselected findings', objective: 'Inspect an alternative',
        model_id: model.id, files: ['calculator.py'] },
    ],
    parallel: 2, max_output_tokens: 1800, call_timeout_seconds: 30, minutes: 2,
  }
  const candidate = api(`/tasks/${task.id}/worker-dispatches/preview`, config)
  const prepared = api(`/tasks/${task.id}/worker-dispatches/prepare`, {
    ...config, request_id: 'report-handoff-research', preview_hash: candidate.candidate_hash,
  })
  const started = api(`/tasks/${task.id}/worker-dispatches/${prepared.request_id}/execute`,
    { candidate_hash: prepared.candidate_hash, consent: true })
  const research = await finishRun(started.run_id)
  assert.equal(research.run.status, 'succeeded', JSON.stringify(research))
  const selected = research.artifacts.find((item) => item.title === config.workers[0].title)
  const hidden = research.artifacts.find((item) => item.title === config.workers[1].title)
  assert.ok(selected && hidden)
  await navigate(`${origin}/#run/${research.run.id}?runArtifact=${selected.id}`)
  await wait('document.body.textContent.includes("ADOPTED_FINDINGS")', 'Actual research body')
  click('Accept', true)
  await wait('document.body.textContent.includes("Accepted")', 'Human report decision')
  assert.equal(api(`/runs/${research.run.id}`).artifacts.find((item) => item.id === selected.id).decision, 'accepted')
  assert.equal((await facts()).provider_requests, 2)
  check('Two actual research workers produce independent reports; the selected report is accepted through the existing UI')
  const taskUrl = `${origin}/#task/${task.id}?taskTab=review`
  await navigate(taskUrl)
  await wait('[...document.querySelectorAll("button")].some(b=>b.textContent.includes("Prepare implementation from reviewed findings")&&!b.disabled&&b.getAttribute("aria-disabled")!=="true")', 'Source handoff action')
  click('Prepare implementation from reviewed findings', true)
  await wait('document.querySelector(\'[aria-label="Adopt research findings"]\')?.textContent.includes("Report accepted")', 'Report catalog')
  assert.equal(evaluate(`(()=>{
    const b=[...document.querySelectorAll('[data-testid="coding-run-dialog"] button')]
      .find(e=>e.textContent.includes("Review sources & test environment"));
    return Boolean(b&&(b.disabled||b.getAttribute("aria-disabled")==="true"));
  })()`), true)
  click(selected.title, true, 'checkbox')
  click('Review sources & test environment')
  await wait('document.querySelector(\'[aria-label="Findings adopted for this implementation"] pre\')?.textContent.includes("ADOPTED_FINDINGS")', 'Selected frozen body')
  assert.equal(evaluate('document.querySelector(\'[aria-label="Findings adopted for this implementation"]\').textContent.includes("UNSELECTED_FINDINGS")'), false)
  assert.equal((await facts()).provider_requests, 2)
  command(['keypress', '--page', page, '--key', 'Escape'])
  await wait('document.body.textContent.includes("Discard implementation settings?")', 'Dirty source guard')
  click('Keep editing')
  await wait('!!document.querySelector(\'[data-testid="coding-run-dialog"]\')', 'Retained source dialog')
  check('Keyboard handoff selects only an accepted report, shows its exact body, and preserves the selection through the dirty-close guard')
  evaluate(`(()=>{
    const previous=window.fetch;
    window.fetch=async function(input,init){
      const response=await previous.call(this,input,init);
      if(String(input).endsWith("/coding/prepare")&&init?.method==="POST")throw TypeError("Owned lost prepare response");
      return response;
    };return true;
  })()`)
  consent()
  click('Confirm implementation & tests')
  await wait('location.hash.includes("codingRequest=")&&document.body.textContent.includes("outcome is unknown")', 'Original-ID unknown preparation')
  report.preparedUrl = evaluate('location.href')
  report.requestId = new URL(report.preparedUrl).hash.match(/codingRequest=([^&]+)/)[1]
  await navigate(report.preparedUrl)
  await wait('document.body.textContent.includes("Discard this preparation")', 'GET-only original preparation')
  assert.equal(evaluate('[...document.querySelectorAll(\'[data-testid="coding-run-dialog"] input[type="checkbox"]\')].some(e=>e.checked)'), false)
  assert.equal((await facts()).provider_requests, 2)
  check('A lost prepare response restores the same frozen report and request by GET, with fresh unchecked execution consent')
  for (const style of ['neutral', 'zira', 'gothic']) for (const mode of ['light', 'dark']) for (const width of [1440, 390]) {
    evaluate(`localStorage.setItem("mybot.style",${JSON.stringify(style)});localStorage.setItem("mybot.mode",${JSON.stringify(mode)});localStorage.setItem("mybot.locale",${JSON.stringify(width === 390 ? 'zh' : 'en')});true`)
    await navigate(report.preparedUrl, width)
    await wait(`document.querySelector('.wb-theme[data-style="${style}"][data-mode="${mode}"]')&&document.querySelector('[data-testid="coding-run-dialog"] pre')?.textContent.includes("ADOPTED_FINDINGS")`, 'Frozen report theme')
    await wait(`innerWidth===${width}&&document.documentElement.scrollWidth<=${width + 1}`, 'Settled responsive viewport')
    const geometry = evaluate(`(()=>{
      const d=document.querySelector('[data-testid="coding-run-dialog"]'),box=d.getBoundingClientRect(),s=getComputedStyle(d),
        theme=document.querySelector('.wb-theme');
      return {width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,left:box.left,right:box.right,
        contentWidth:d.scrollWidth,clientWidth:d.clientWidth,color:s.color,background:getComputedStyle(theme).backgroundColor,
        font:s.fontFamily,style:theme.dataset.style,mode:theme.dataset.mode,locale:document.documentElement.lang,
        reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches};
    })()`)
    assert.ok(geometry.left >= -1 && geometry.right <= width + 1, JSON.stringify(geometry))
    assert.ok(geometry.documentWidth <= width + 1 && geometry.contentWidth <= geometry.clientWidth + 1, JSON.stringify(geometry))
    assert.equal(geometry.style, style); assert.equal(geometry.mode, mode)
    assert.equal(geometry.locale, width === 390 ? 'zh-CN' : 'en')
    assert.equal(geometry.reducedMotion, true)
    report.geometry.push(geometry)
    await picture(`prepared-${style}-${mode}-${width}.png`)
  }
  check('Twelve production theme/mode/locale/size combinations preserve the frozen body and contain the dialog without horizontal overflow')
  evaluate('localStorage.setItem("mybot.locale","en");true')
  await navigate(report.preparedUrl)
  await wait('document.body.textContent.includes("Discard this preparation")', 'Original prepared candidate')
  const original = api(`/tasks/${task.id}/coding/${report.requestId}`)
  api(`/artifacts/${selected.id}/decision`, { decision: 'changes_requested' })
  consent()
  click('Confirm implementation & tests')
  await wait('document.body.textContent.includes("selected findings, review or source changed")', 'Changed review refusal')
  assert.equal((await facts()).provider_requests, 2)
  assert.deepEqual(api(`/tasks/${task.id}/coding/${report.requestId}`).candidate, original.candidate)
  click('Discard this preparation')
  await wait('!document.querySelector(\'[data-testid="coding-run-dialog"]\')', 'Known preparation discarded')
  check('Revoking the selected report refuses execution, retains the original frozen candidate, and permits explicit discard without a model call')
  api(`/artifacts/${selected.id}/decision`, { decision: 'accepted' })
  await navigate(taskUrl)
  await wait('[...document.querySelectorAll("button")].some(b=>b.textContent.includes("Prepare implementation from reviewed findings")&&b.getAttribute("aria-disabled")!=="true")', 'New handoff')
  click('Prepare implementation from reviewed findings')
  await wait('document.querySelector(\'[aria-label="Adopt research findings"]\')?.textContent.includes("Report accepted")', 'Fresh source catalog')
  click(selected.title, false, 'checkbox')
  click('Review sources & test environment')
  await wait('!!document.querySelector(\'[aria-label="Findings adopted for this implementation"] pre\')', 'Fresh frozen findings')
  consent()
  click('Confirm implementation & tests')
  await wait('!document.querySelector(\'[data-testid="coding-run-dialog"]\')', 'Actual implementation starts')
  let coding
  for (let attempt = 0; attempt < 80; attempt++) {
    const value = api('/bootstrap').runs.find((run) => run.context.mode === 'coding-v1')
    if (value) { coding = await finishRun(value.id); break }
    await delay(150)
  }
  assert.equal(coding?.run.status, 'succeeded', JSON.stringify(coding))
  report.codingRunId = coding.run.id
  const tests = coding.artifacts.filter((item) => item.kind === 'test_result').map((item) => JSON.parse(item.content)).sort((a, b) => a.round - b.round)
  assert.deepEqual(tests.map((item) => item.passed), [false, false, true])
  assert.ok(tests.every((item) => item.tests_run === 2))
  const diff = coding.artifacts.find((item) => item.kind === 'diff' && item.content.includes('return a+b'))
  assert.ok(diff)
  report.facts = await facts()
  assert.equal(report.facts.provider_requests, 4)
  assert.equal(report.facts.coding_inputs.length, 2)
  assert.equal(report.facts.original_files_unchanged, true)
  for (const input of report.facts.coding_inputs) {
    assert.equal(input.research_reports.length, 1)
    assert.equal(input.research_reports[0].id, selected.id)
    assert.equal(input.research_reports[0].content, selected.content)
    assert.equal(JSON.stringify(input).includes(hidden.content), false)
    assert.equal(JSON.stringify(input).includes(hidden.id), false)
    assert.deepEqual(input.writable, ['calculator.py'])
  }
  check('Fresh explicit consent runs the actual isolated fail/fix/pass loop; both model calls receive only the selected report and originals remain unchanged')
  await navigate(`${origin}/#run/${coding.run.id}`)
  await wait('document.querySelector(\'[aria-label="Findings adopted for this implementation"]\')', 'Frozen Run findings')
  evaluate('document.querySelector(\'[aria-label="Findings adopted for this implementation"] details\').open=true;true')
  click(`Run ${research.run.id} · ${selected.id}`, true, 'link')
  await wait(`location.hash.includes(${JSON.stringify(selected.id)})&&document.body.textContent.includes("ADOPTED_FINDINGS")`, 'Precise source report')
  await navigate(`${origin}/#run/${coding.run.id}?runArtifact=${diff.id}`, 390)
  await wait('document.querySelector(\'[data-testid="coding-diff"]\')?.textContent.includes("return a+b")', 'Actual Diff')
  await picture('actual-coding-diff-mobile.png')
  assert.equal((await facts()).provider_requests, 4)
  check('The completed Run exposes the adopted source by exact keyboard link and its actual Diff without issuing another model request')
  report.status = 'passed'
} catch (error) {
  failure = error
  report.status = 'failed'
  report.errors.push(String(error.stack ?? error))
  try { report.lastSnapshot = command(['snapshot', '--page', page, '--compact']); await picture('failure.png') } catch {}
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
  report.hashesAfter = await hashes()
  report.hashesMatch = JSON.stringify(report.hashesBefore) === JSON.stringify(report.hashesAfter)
  if (!report.hashesMatch || !report.portClosed) {
    report.status = 'failed'
    report.errors.push('Source/build identity or fixture cleanup failed')
  }
  await writeFile(path.join(out, 'verification.json'), JSON.stringify(report, null, 2) + '\n')
}
assert.equal(report.hashesMatch, true)
assert.equal(report.portClosed, true)
if (failure) throw failure
