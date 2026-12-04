import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { acceptanceHashes } from './verify-task-acceptance-hashes.mjs'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const cli = process.env.ORCA_CLI_COMMAND, page = process.env.OBSERVATION_BROWSER_PAGE
assert.ok(cli && page, 'Pin the owned Orca browser page')
const evidence = path.resolve(process.env.OBSERVATION_EVIDENCE_DIR)
assert.ok(evidence.startsWith(path.join(root, 'frontend/evidence/run-observability-2026-12-04/')))
await mkdir(path.dirname(evidence), { recursive: true })
await mkdir(evidence, { recursive: false })
// A distinct host keeps the fixture session cookie away from primary 127.0.0.1.
const origin = 'http://localhost:4199'
const report = { status: 'running', checks: [], geometry: [], screenshots: [], errors: [] }
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const digest = (body) => createHash('sha256').update(body).digest('hex')
const hashes = async () => {
  const h = await acceptanceHashes()
  return {
    source: h.sourceHash, build: h.buildHash, index: h.buildIndexHash,
    verifier: digest(JSON.stringify(await Promise.all([
      'frontend/scripts/verify-run-observability.mjs', 'tests/run_observability_browser_server.py',
    ].map(async (file) => [file, digest(await readFile(path.join(root, file)))])))),
  }
}
const command = (args) => {
  let output
  try {
    output = execFileSync(cli, [...args, '--json'], {
      cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 3 * 1024 * 1024,
    })
  } catch (error) {
    const detail = error.stdout && JSON.parse(error.stdout)
    throw Error(detail?.error?.message ?? String(error))
  }
  const reply = JSON.parse(output)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return reply.result
}
const evaluate = (expression) => {
  const value = command(['eval', '--page', page, '--expression', expression]).result
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}
const wait = async (expression, label) => {
  for (let i = 0; i < 40; i++) {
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
const text = () => evaluate('document.querySelector(\'[data-testid="run-observability"]\')?.textContent??""')
const check = (name) => { report.checks.push(name); console.log(`PASS ${name}`) }
const portClosed = () => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port: 4199 })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => { socket.destroy(); resolve(error.code === 'ECONNREFUSED') })
})
const picture = async (name) => {
  evaluate('document.querySelector(\'[data-testid="run-observability"]\')?.scrollIntoView({block:"start"});true')
  const shot = command(['screenshot', '--page', page])
  await copyFile(shot.path, path.join(evidence, name))
  report.screenshots.push(name)
}
report.hashesBefore = await hashes()
assert.equal(await portClosed(), true, 'Refuse an occupied port')
const directory = await mkdtemp('/tmp/mybot-run-observation.')
let child, failure
try {
  child = spawn(path.join(root, '.venv/bin/python'), ['-m', 'tests.run_observability_browser_server', directory], {
    cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MYBOT_BROWSER_FIXTURE: '1', OBSERVATION_BUILD_HASH: report.hashesBefore.index, PYTHONPATH: '.:tests' },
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
  api('/auth', { token: 'adr0051-owned-fixture' })
  evaluate('localStorage.setItem("mybot.locale","en");localStorage.setItem("mybot.style","neutral");localStorage.setItem("mybot.mode","light");true')
  const project = api('/projects', { name: 'Owned observability fixture', directory: '.', notes: '' })
  const models = ['fixture-a', 'fixture-b'].map((model) => api('/models', {
    name: model, model, endpoint: 'http://127.0.0.1:9999/v1', key_env: '',
  }))
  const task = api('/tasks', { project_id: project.id, title: 'Inspect local usage',
    goal: 'Research the selected source.', acceptance: 'Report evidence.', files: ['README.md'] })
  const preview = api(`/tasks/${task.id}/preview`, {})
  const run = api(`/tasks/${task.id}/runs`, {
    coordinator_model: models[0].id, researcher_model: models[1].id, reviewer_model: models[0].id,
    max_calls: 3, parallel: 1, minutes: 5, max_output_tokens: 2000,
    consent: true, request_id: 'observation-fixture-run', context_hash: preview.context_hash,
  })
  let source
  for (let i = 0; i < 100; i++) {
    source = api(`/runs/${run.id}`)
    if (['succeeded', 'failed'].includes(source.run.status)) break
    await delay(100)
  }
  assert.equal(source.run.status, 'succeeded')
  assert.equal(source.calls.length, 3)
  const url = `${origin}/#run/${run.id}`
  const open = async (width = 1440) => {
    command(['goto', '--page', page, '--url', url])
    command(['reload', '--page', page])
    command(['viewport', '--page', page, '--width', String(width), '--height', '1000', ...(width === 390 ? ['--mobile'] : [])])
    command(['set', 'media', '--page', page, '--reduced-motion', 'reduce'])
    await wait('!!document.querySelector(".wb-run-tabs")', 'Run tabs')
    click(width === 390 ? '调用 3' : 'Calls 3')
    await wait('!!document.querySelector(\'[data-testid="run-observability"]\')', 'Usage surface')
  }
  await open()
  assert.match(text(), /125/)
  assert.match(text(), /1 calls with incomplete usage/)
  assert.match(text(), /Reported 1\/3/)
  assert.match(text(), /No pricing snapshot/)
  report.fixtureUsage = source.calls.map(({ input_tokens, output_tokens }) => ({ input_tokens, output_tokens }))
  check('Real HTTP/SQLite Run shows 125 reported tokens with cache subsets, a real zero and partial unknown usage')
  evaluate(`(()=>{
    window.__observationFetch=window.fetch;window.__observationWrites=[];window.__observationCase="none";
    window.fetch=async function(input,init){
      if(init?.method&&init.method!=="GET")window.__observationWrites.push(String(input));
      const r=await window.__observationFetch.call(this,input,init);
      if(String(input)!==${JSON.stringify('/api/runs/' + run.id)})return r;
      if(window.__observationCase==="unauthorized")return new Response('{"detail":"unauthorized"}',{status:401,headers:{"Content-Type":"application/json"}});
      const d=await r.clone().json();
      if(window.__observationCase==="corrupt")d.calls[0].input_tokens=-1;
      if(window.__observationCase==="empty"){d.calls=[];d.agents=[];d.artifacts=[];}
      if(window.__observationCase==="missing"){d.calls=d.calls.slice(1);}
      return new Response(JSON.stringify(d),{status:200,headers:{"Content-Type":"application/json"}});
    };true;
  })()`)
  const agent = source.agents.find((agent) => agent.id === source.calls[0].agent_id)
  click(`Inspect calls: ${agent.title}`, true)
  assert.equal(evaluate('document.querySelector(\'[data-testid="observed-calls"]\').querySelectorAll("button").length'), 1)
  click(`Inspect call ${source.calls[0].id}`, true)
  await wait('!!document.querySelector(\'dialog[open],[role="dialog"]\')', 'Exact Call details')
  assert.equal(evaluate('JSON.parse(document.querySelector(".wb-call-diagnostics").textContent).id'), source.calls[0].id)
  command(['keypress', '--page', page, '--key', 'Escape'])
  await wait('!document.querySelector(\'dialog[open],[role="dialog"]\')', 'Close details')
  assert.equal(evaluate('document.activeElement?.getAttribute("aria-label")'), `Inspect call ${source.calls[0].id}`)
  click('Clear call filter')
  assert.equal(evaluate('document.querySelector(\'[data-testid="observed-calls"]\').querySelectorAll("button").length'), 3)
  click('Model', false, 'radio')
  await wait('document.querySelector(\'[aria-label="Run usage groups"]\')?.textContent.includes("fixture-a")', 'Frozen model groups')
  click('Inspect calls: fixture-b')
  assert.equal(evaluate('document.querySelector(\'[data-testid="observed-calls"]\').querySelectorAll("button").length'), 1)
  click('Harness', false, 'radio')
  click('Inspect calls: local-superagent')
  assert.equal(evaluate('document.querySelector(\'[data-testid="observed-calls"]\').querySelectorAll("button").length'), 3)
  assert.deepEqual(evaluate('window.__observationWrites'), [])
  check('Keyboard Agent filtering, frozen Model/Harness groups and exact Call dialog preserve focus and issue zero POSTs')
  evaluate('window.__observationCase="corrupt";true')
  click('Refresh run')
  await wait('document.querySelector(\'[data-testid="run-observability"] [role="alert"]\')', 'Corrupt facts fail closed')
  assert.equal(evaluate('document.querySelector(\'[data-testid="run-observability"]\').querySelectorAll("button").length'), 0)
  evaluate('window.__observationCase="empty";true')
  click('Refresh run')
  await wait('document.querySelector(\'[data-testid="run-observability"]\')?.textContent.includes("No model calls")', 'True empty facts')
  evaluate('window.__observationCase="none";true')
  click('Refresh run')
  await wait('document.querySelector(\'[data-testid="observed-calls"]\')?.querySelectorAll("button").length===3', 'Restore facts')
  click(`Inspect call ${source.calls[0].id}`)
  evaluate('window.__observationCase="missing";true')
  command(['keypress', '--page', page, '--key', 'Escape'])
  click('Refresh run')
  await wait('document.querySelector(\'[data-testid="observed-calls"]\')?.querySelectorAll("button").length===2', 'Missing Call removed')
  assert.deepEqual(evaluate('window.__observationWrites'), [])
  check('Corrupt, truly empty and removed Call read responses stay distinct without model execution')
  evaluate('window.__observationCase="unauthorized";true')
  click('Refresh run')
  await wait('!document.querySelector(\'[data-testid="run-observability"]\')', '401 clears private facts')
  assert.deepEqual(evaluate('window.__observationWrites'), [])
  check('401 clears the private projection without write retries')
  for (const style of ['neutral', 'zira', 'gothic']) for (const mode of ['light', 'dark']) for (const width of [1440, 390]) {
    evaluate(`localStorage.setItem("mybot.style",${JSON.stringify(style)});localStorage.setItem("mybot.mode",${JSON.stringify(mode)});localStorage.setItem("mybot.locale",${JSON.stringify(width === 390 ? 'zh' : 'en')});true`)
    await open(width)
    await wait(`!!document.querySelector('.wb-theme[data-style="${style}"][data-mode="${mode}"]')`, 'Applied theme')
    if (width === 390) await wait('!!document.querySelector(\'[data-testid="run-observability"] [role="group"][tabindex="0"]\')', 'Table scroll focus target')
    if (width === 390) {
      evaluate('document.querySelector(\'[data-testid="run-observability"] [role="group"][tabindex="0"]\').scrollIntoView({block:"center"});true')
      const tree = command(['snapshot', '--page', page, '--interactive'])
      const group = Object.entries(tree.refs).find(([, item]) => item.role === 'group' && item.name === '运行用量分组')
      assert.ok(group, 'Named mobile table scroll group')
      command(['focus', '--page', page, '--element', '@' + group[0]])
      command(['keypress', '--page', page, '--key', 'Tab'])
      await wait(`(()=>{
        const group=document.querySelector('[data-testid="run-observability"] [role="group"][tabindex="0"]');
        const focused=document.activeElement,r=focused.getBoundingClientRect();
        return group.contains(focused)&&focused.getAttribute("aria-label")?.startsWith("查看调用：")&&
          r.left>=0&&r.right<=innerWidth&&group.scrollLeft>0;
      })()`, 'Keyboard reaches offscreen group action')
      evaluate('document.querySelector(\'[data-testid="run-observability"] [role="group"][tabindex="0"]\').scrollLeft=0;document.activeElement.blur();true')
    }
    const geometry = evaluate(`(()=>{
      const section=document.querySelector('[data-testid="run-observability"]'),theme=document.querySelector('.wb-theme');
      const r=section.getBoundingClientRect(),s=getComputedStyle(section),tables=[...section.querySelectorAll('[role="group"][aria-label]')];
      return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,left:r.left,right:r.right,
        style:theme.dataset.style,mode:theme.dataset.mode,locale:document.documentElement.lang,font:s.fontFamily,color:s.color,
        background:getComputedStyle(theme).backgroundColor,reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,
        textFits:[...section.querySelectorAll('button,.wb-observation-source,[role="columnheader"]')]
          .filter(el=>el.textContent.trim()).every(el=>el.scrollWidth<=el.clientWidth+1),
        iconsFit:[...section.querySelectorAll('button svg')].every(icon=>{
          const i=icon.getBoundingClientRect(),b=icon.closest('button').getBoundingClientRect();
          return i.left>=b.left&&i.right<=b.right&&i.top>=b.top&&i.bottom<=b.bottom;
        }),
        tables:tables.map(table=>({width:table.clientWidth,scroll:table.scrollWidth}))};
    })()`)
    assert.equal(geometry.locale, width === 390 ? 'zh-CN' : 'en')
    assert.equal(geometry.reducedMotion, true)
    assert.equal(geometry.textFits, true, JSON.stringify(geometry))
    assert.equal(geometry.iconsFit, true, JSON.stringify(geometry))
    assert.ok(geometry.documentWidth <= width + 1 && geometry.left >= -1 && geometry.right <= width + 1, JSON.stringify(geometry))
    if (width === 1440) assert.ok(geometry.tables.every((table) => table.scroll <= table.width + 1), JSON.stringify(geometry))
    report.geometry.push(geometry)
    await picture(`usage-${style}-${mode}-${width}.png`)
  }
  check('Three applied styles, two modes, reduced motion and English desktop/Chinese mobile retain fit and keyboard access to offscreen group actions')
  report.facts = await (await fetch('http://127.0.0.1:4199/fixture/facts')).json()
  assert.equal(report.facts.provider_requests, 3)
  assert.equal(report.facts.build_hash, report.hashesBefore.index)
  report.status = 'passed'
} catch (error) {
  failure = error
  report.status = 'failed'
  report.errors.push(String(error.stack ?? error))
  try {
    report.lastSnapshot = command(['snapshot', '--page', page, '--compact'])
    await picture('failure.png')
  } catch {}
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
  await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(report, null, 2) + '\n')
}
assert.equal(report.portClosed, true)
assert.equal(report.hashesMatch, true)
if (failure) throw failure
