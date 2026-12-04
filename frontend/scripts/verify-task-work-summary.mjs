import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { acceptanceHashes } from './verify-task-acceptance-hashes.mjs'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const cli = process.env.ORCA_CLI_COMMAND, page = process.env.TASK_WORK_BROWSER_PAGE
assert.ok(cli && page)
const evidence = path.resolve(process.env.TASK_WORK_EVIDENCE_DIR)
assert.ok(evidence.startsWith(path.join(root, 'frontend/evidence/task-work-summary-2026-12-04/')))
await mkdir(path.dirname(evidence), { recursive: true })
await mkdir(evidence, { recursive: false })
const origin = 'http://localhost:4199'
const report = { status: 'running', checks: [], geometry: [], screenshots: [], errors: [] }
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const digest = (body) => createHash('sha256').update(body).digest('hex')
const hashes = async () => {
  const h = await acceptanceHashes()
  return {
    source: h.sourceHash, build: h.buildHash, index: h.buildIndexHash,
    verifier: digest(JSON.stringify(await Promise.all([
      'frontend/scripts/verify-task-work-summary.mjs', 'tests/task_work_summary_browser_server.py',
    ].map(async (file) => [file, digest(await readFile(path.join(root, file)))])))),
  }
}
const command = (args) => {
  let raw
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      raw = execFileSync(cli, [...args, '--json'], { cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 3 * 1024 * 1024 })
      break
    } catch (error) {
      const message = error.stdout ? JSON.parse(error.stdout).error.message : String(error)
      if (attempt < 2 && ['click', 'focus'].includes(args[0]) && message.includes("keyboard focus") && message.includes("not sent")) {
        (report.focusGuardRetries ??= []).push({ command: args[0], message })
        continue
      }
      throw Error(message)
    }
  }
  const reply = JSON.parse(raw)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return reply.result
}
const evaluate = (expression) => {
  const value = command(['eval', '--page', page, '--expression', expression]).result
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}
const wait = async (expression, label) => {
  for (let i = 0; i < 50; i++) {
    if (evaluate(`Boolean(${expression})`)) return
    await delay(150)
  }
  throw Error(`Timed out: ${label}`)
}
const click = (name, keyboard = false, role = 'button') => {
  const tree = command(['snapshot', '--page', page, '--interactive'])
  const ref = Object.entries(tree.refs).find(([, item]) => item.role === role && item.name === name)
  assert.ok(ref, `Missing ${role}: ${name}`)
  if (keyboard) {
    command(['focus', '--page', page, '--element', '@' + ref[0]])
    command(['keypress', '--page', page, '--key', 'Enter'])
  } else command(['click', '--page', page, '--element', '@' + ref[0]])
}
const api = (route, body) => evaluate(`(async()=>{
  const r=await fetch(${JSON.stringify('/api' + route)},{
    ${body === undefined ? '' : `method:"POST",body:JSON.stringify(${JSON.stringify(body)}),`}
    headers:{"Content-Type":"application/json","X-Workbench-Request":"1"}});
  const v=await r.json();if(!r.ok)throw Error(JSON.stringify(v));return v;
})()`)
const check = (name) => { report.checks.push(name); console.log(`PASS ${name}`) }
const portClosed = () => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port: 4199 })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => { socket.destroy(); resolve(error.code === 'ECONNREFUSED') })
})
const picture = async (name) => {
  evaluate('window.scrollTo(0,0);document.querySelector("main")?.scrollTo(0,0);true')
  const shot = command(['screenshot', '--page', page])
  await copyFile(shot.path, path.join(evidence, name))
  report.screenshots.push(name)
}
const summaryText = () => evaluate('document.querySelector(\'[data-testid="task-work-summary"]\')?.textContent??""')
const ready = () => wait('document.querySelector(\'[data-testid="task-work-summary"]\')?.getAttribute("aria-busy")!=="true" && !!document.querySelector(\'[data-testid="task-work-summary"] button\')', 'Current work summary')
const audit = () => evaluate(`(()=>{
  window.__workFetch=window.fetch;window.__workWrites=[];
  window.fetch=async function(input,init){if(init?.method&&init.method!=="GET")window.__workWrites.push(String(input));return window.__workFetch.call(this,input,init)};
  true;
})()`)
report.hashesBefore = await hashes()
assert.equal(await portClosed(), true, 'Refuse occupied fixture port')
const directory = await mkdtemp('/tmp/mybot-task-work.')
let child, failure
try {
  child = spawn(path.join(root, '.venv/bin/python'), ['-m', 'tests.task_work_summary_browser_server', directory], {
    cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MYBOT_BROWSER_FIXTURE: '1', TASK_WORK_BUILD_HASH: report.hashesBefore.index, PYTHONPATH: '.:tests' },
  })
  let log = ''
  child.stdout.on('data', (value) => { log += value })
  child.stderr.on('data', (value) => { log += value })
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch('http://127.0.0.1:4199')).ok) break } catch {}
    if (child.exitCode !== null) throw Error(log)
    await delay(150)
  }
  command(['goto', '--page', page, '--url', origin])
  api('/auth', { token: 'adr0052-owned-fixture' })
  evaluate('localStorage.setItem("mybot.locale","en");localStorage.setItem("mybot.style","neutral");localStorage.setItem("mybot.mode","light");true')
  const project = api('/projects', { name: 'Owned task flow fixture', directory: '.', notes: '' })
  const model = api('/models', { name: 'Local deterministic research', model: 'research-fixture', endpoint: 'http://127.0.0.1:9999/v1', key_env: '' })
  const questionModel = api('/models', { name: 'Local deterministic clarification', model: 'question-fixture', endpoint: 'http://127.0.0.1:9999/v1', key_env: '' })
  const task = api('/tasks', { project_id: project.id, title: 'Fix input boundary while preserving valid values',
    goal: 'Reject invalid values and preserve the existing valid input behavior.',
    acceptance: 'The selected existing regression tests pass.', files: ['README.md'] })
  const open = async (taskId = task.id, width = 1440) => {
    command(['goto', '--page', page, '--url', `${origin}/#task/${taskId}`])
    command(['reload', '--page', page])
    command(['viewport', '--page', page, '--width', String(width), '--height', width === 390 ? '844' : '900', ...(width === 390 ? ['--mobile'] : [])])
    command(['set', 'media', '--page', page, '--reduced-motion', 'reduce'])
    await ready()
  }
  await open()
  assert.match(summaryText(), /Not started/)
  assert.equal(evaluate('document.querySelector(\'[data-testid="task-work-options"]\').open'), false)
  assert.equal(evaluate('document.querySelector(\'[data-testid="task-acceptance"]\').hidden'), true)
  audit()
  click('Arrange work', true)
  assert.equal(evaluate('document.querySelector(\'[data-testid="task-work-options"]\').open'), true)
  assert.deepEqual(evaluate('window.__workWrites'), [])
  assert.equal((await (await fetch('http://127.0.0.1:4199/fixture/facts')).json()).provider_requests, 0)
  check('An API-created Task opens with its saved goal, current progress and next step; arranging work opens choices with zero model calls')
  click('Change code & validate')
  await wait('document.querySelector(\'dialog[open],[role="dialog"]\')', 'Existing coding confirmation')
  command(['keypress', '--page', page, '--key', 'Escape'])
  await wait('!document.querySelector(\'dialog[open],[role="dialog"]\')', 'Coding dismissal')
  assert.deepEqual(evaluate('window.__workWrites'), [])
  check('Existing implementation settings remain reachable and keyboard-dismissable without execution')
  for (const style of ['neutral', 'zira', 'gothic']) for (const mode of ['light', 'dark']) for (const width of [1440, 390]) {
    evaluate(`localStorage.setItem("mybot.style",${JSON.stringify(style)});localStorage.setItem("mybot.mode",${JSON.stringify(mode)});localStorage.setItem("mybot.locale",${JSON.stringify(width === 390 ? 'zh' : 'en')});true`)
    await open(task.id, width)
    await wait(`!!document.querySelector('.wb-theme[data-style="${style}"][data-mode="${mode}"]')`, 'Applied theme')
    const geometry = evaluate(`(()=>{
      const brief=document.querySelector('[data-testid="task-brief-summary"]'),section=document.querySelector('[data-testid="task-work-summary"]');
      const primary=section.querySelector('button'),s=getComputedStyle(section),theme=document.querySelector('.wb-theme');
      const box=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}};
      return {width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,goal:box(brief),next:box(primary),
        current:box(section),style:theme.dataset.style,mode:theme.dataset.mode,locale:document.documentElement.lang,font:s.fontFamily,color:s.color,
        reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,optionsClosed:!document.querySelector('[data-testid="task-work-options"]').open,
        acceptanceHidden:document.querySelector('[data-testid="task-acceptance"]').hidden};
    })()`)
    assert.ok(geometry.documentWidth <= width + 1, JSON.stringify(geometry))
    assert.ok(geometry.goal.top >= 0 && geometry.goal.bottom < geometry.height, JSON.stringify(geometry))
    assert.ok(geometry.next.top >= 0 && geometry.next.bottom < geometry.height, JSON.stringify(geometry))
    assert.equal(geometry.optionsClosed, true)
    assert.equal(geometry.acceptanceHidden, true)
    assert.equal(geometry.reducedMotion, true)
    assert.equal(geometry.locale, width === 390 ? 'zh-CN' : 'en')
    report.geometry.push(geometry)
    await picture(`task-${style}-${mode}-${width}.png`)
  }
  check('All twelve actual theme/mode/locale/size combinations show goal, current work and next action in the first viewport')
  evaluate('localStorage.setItem("mybot.locale","en");true')
  await open()
  const preview = api(`/tasks/${task.id}/preview`, {})
  const run = api(`/tasks/${task.id}/runs`, {
    coordinator_model: model.id, researcher_model: model.id, reviewer_model: model.id,
    max_calls: 3, parallel: 1, minutes: 5, max_output_tokens: 1800,
    request_id: 'work-summary-research', context_hash: preview.context_hash, consent: true,
  })
  let detail
  for (let i = 0; i < 100; i++) {
    detail = api(`/runs/${run.id}`)
    if (detail.run.status === 'succeeded') break
    await delay(100)
  }
  assert.equal(detail.run.status, 'succeeded')
  await open()
  assert.match(summaryText(), /findings still need review/)
  audit()
  click('Inspect current results', true)
  await wait('location.hash.includes("taskTab=review")', 'Source review destination')
  assert.equal(evaluate('document.querySelector(\'[data-testid="task-acceptance"]\').hidden'), false)
  assert.deepEqual(evaluate('window.__workWrites'), [])
  check('Actual completed research leads to its exact review view without accepting the Task or invoking a model')
  const questionTask = api('/tasks', { project_id: project.id, title: 'Clarify the negative boundary',
    goal: 'Analyze whether negative values need rejection.', acceptance: 'Human answers the question.', files: ['README.md'] })
  const config = { model_id: questionModel.id, title: 'Boundary researcher', objective: 'Ask the missing requirement.', files: ['README.md'],
    max_output_tokens: 512, call_timeout_seconds: 30, minutes: 2 }
  const candidate = api(`/tasks/${questionTask.id}/question-runs/preview`, config)
  const job = api(`/tasks/${questionTask.id}/question-runs/prepare`, {
    ...config, request_id: 'work-summary-question', preview_hash: candidate.candidate_hash,
  })
  await open(questionTask.id)
  assert.match(summaryText(), /awaiting your confirmation/)
  audit()
  click('Continue prepared work')
  await wait('document.querySelector(\'dialog[open],[role="dialog"]\')', 'Original prepared question dialog')
  assert.match(evaluate('location.hash'), /work-summary-question/)
  assert.deepEqual(evaluate('window.__workWrites'), [])
  command(['keypress', '--page', page, '--key', 'Escape'])
  const started = api(`/tasks/${questionTask.id}/question-runs/${job.request_id}/execute`, { candidate_hash: job.candidate_hash, consent: true })
  for (let i = 0; i < 100; i++) {
    detail = api(`/runs/${started.run_id}`)
    if (detail.run.status === 'succeeded') break
    await delay(100)
  }
  await open(questionTask.id)
  assert.match(summaryText(), /needs your answer/)
  audit()
  await wait(`(()=>{
    const b=[...document.querySelectorAll('[data-testid="task-work-summary"] button')].find(b=>b.textContent.includes("View pending question"));
    return b&&!b.disabled&&b.getAttribute("aria-disabled")!=="true";
  })()`, 'Current question navigation enabled')
  click('View pending question', true)
  await wait('location.hash.includes("taskTab=work")', 'Exact question source')
  await wait('document.querySelector(\'[data-testid="worker-question-panel"]\')?.textContent.includes("negative values")', 'Actual pending question')
  assert.deepEqual(evaluate('window.__workWrites'), [])
  check('Original prepared request and actual pending question lead to their existing precise surfaces with zero implicit execution')
  const codingModel = api('/models', { name: 'Local deterministic coding', model: 'coding-fixture', endpoint: 'http://127.0.0.1:9999/v1', key_env: '' })
  const codingTask = api('/tasks', { project_id: project.id, title: 'Correct signed addition',
    goal: 'Implement add for positive and negative inputs.', acceptance: 'Both selected tests pass.',
    files: ['calculator.py', 'test_calculator.py'] })
  const codingConfig = { model_id: codingModel.id, writable: ['calculator.py'], tests: ['test_calculator.py'],
    max_rounds: 1, test_timeout: 10, max_output_tokens: 8192 }
  const codingCandidate = api(`/tasks/${codingTask.id}/coding/preview`, codingConfig)
  const codingJob = api(`/tasks/${codingTask.id}/coding/prepare`, {
    ...codingConfig, request_id: 'work-summary-coding', preview_hash: codingCandidate.candidate_hash,
  })
  const codingRun = api(`/tasks/${codingTask.id}/coding/${codingJob.request_id}/execute`, { candidate_hash: codingJob.candidate_hash, consent: true })
  for (let i = 0; i < 100; i++) {
    detail = api(`/runs/${codingRun.run_id}`)
    if (detail.run.status === 'succeeded') break
    await delay(100)
  }
  assert.equal(detail.run.status, 'succeeded')
  await open(codingTask.id)
  assert.match(summaryText(), /Code and actual tests are ready/)
  assert.equal(api(`/tasks/${codingTask.id}/work-summary`).acceptance.status, 'unreviewed')
  check('Real confined failure-to-pass coding appears as ready for review while Task acceptance remains human-owned')
  const unknownModel = api('/models', { name: 'Local deterministic timeout', model: 'unknown-fixture', endpoint: 'http://127.0.0.1:9999/v1', key_env: '' })
  const unknownTask = api('/tasks', { project_id: project.id, title: 'Keep a timeout outcome explicit',
    goal: 'Analyze source once.', acceptance: 'Retain uncertain request identity.', files: ['README.md'] })
  const unknownPreview = api(`/tasks/${unknownTask.id}/preview`, {})
  const unknownRun = api(`/tasks/${unknownTask.id}/runs`, {
    coordinator_model: unknownModel.id, researcher_model: unknownModel.id, reviewer_model: unknownModel.id,
    max_calls: 3, parallel: 1, minutes: 5, max_output_tokens: 1800,
    request_id: 'work-summary-unknown', context_hash: unknownPreview.context_hash, consent: true,
  })
  for (let i = 0; i < 100; i++) {
    detail = api(`/runs/${unknownRun.id}`)
    if (detail.run.status === 'failed') break
    await delay(100)
  }
  assert.equal(detail.run.status, 'failed')
  await open(unknownTask.id)
  assert.match(summaryText(), /outcome is unconfirmed/)
  audit()
  click('Check original request', true)
  await wait(`location.hash.includes(${JSON.stringify(unknownRun.id)})`, 'Exact original uncertain Run')
  assert.deepEqual(evaluate('window.__workWrites'), [])
  check('An actual deterministic timeout leads to the exact original Run and never starts a replacement request')
  await open()
  evaluate(`(()=>{
    window.__workFetch=window.fetch;window.__workCase="error";window.__workWrites=[];
    window.fetch=async function(input,init){
      if(init?.method&&init.method!=="GET")window.__workWrites.push(String(input));
      const r=await window.__workFetch.call(this,input,init);
      if(String(input)!==${JSON.stringify(`/api/tasks/${task.id}/work-summary`)})return r;
      if(window.__workCase==="error")return new Response('{"detail":{"code":"task_work_summary_read_failed"}}',{status:503,headers:{"Content-Type":"application/json"}});
      if(window.__workCase==="unauthorized")return new Response('{"detail":"unauthorized"}',{status:401,headers:{"Content-Type":"application/json"}});
      const d=await r.clone().json();d.task.id="wrong-task";
      return new Response(JSON.stringify(d),{status:200,headers:{"Content-Type":"application/json"}});
    };true;
  })()`)
  for (const variant of ['error', 'wrong-identity']) {
    evaluate(`window.__workCase=${JSON.stringify(variant)};true`)
    click('Refresh work status')
    await wait('document.querySelector(\'[data-testid="task-work-summary"] [role="alert"]\')', variant)
    assert.equal(evaluate('document.querySelector(\'[data-testid="task-work-summary"] button\')?.getAttribute("aria-disabled")'), null)
    assert.deepEqual(evaluate('window.__workWrites'), [])
  }
  check('Advertised read failure and wrong Task identity never fall back to an executable next step')
  evaluate('window.__workCase="unauthorized";true')
  click('Refresh work status')
  await wait('!document.querySelector(\'[data-testid="task-work-summary"]\')', '401 private clearing')
  check('401 removes private Task summary and controls')
  report.facts = await (await fetch('http://127.0.0.1:4199/fixture/facts')).json()
  assert.equal(report.facts.provider_requests, 6)
  assert.equal(report.facts.original_files_unchanged, true)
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
  report.portClosed = await portClosed()
  report.hashesAfter = await hashes()
  report.hashesMatch = JSON.stringify(report.hashesBefore) === JSON.stringify(report.hashesAfter)
  if (!report.hashesMatch || !report.portClosed) {
    report.status = 'failed'
    report.errors.push('Final source/build identity or fixture cleanup validation failed')
  }
  await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(report, null, 2) + '\n')
}
assert.equal(report.portClosed, true)
assert.equal(report.hashesMatch, true)
if (failure) throw failure
