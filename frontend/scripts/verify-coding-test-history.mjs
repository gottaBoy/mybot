import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { acceptanceHashes } from './verify-task-acceptance-hashes.mjs'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const cli = process.env.ORCA_CLI_COMMAND, page = process.env.TEST_HISTORY_BROWSER_PAGE
assert.ok(cli && page, 'Use the current Orca CLI and an owned browser page')
const evidence = path.resolve(process.env.TEST_HISTORY_EVIDENCE_DIR)
assert.ok(evidence.startsWith(path.join(root, 'frontend/evidence/coding-test-history-2026-12-02/')))
await mkdir(path.dirname(evidence), { recursive: true })
await mkdir(evidence, { recursive: false })
const origin = 'http://127.0.0.1:4198'
const report = { status: 'running', checks: [], geometry: [], screenshots: [], errors: [] }
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const digest = (body) => createHash('sha256').update(body).digest('hex')
const hashes = async () => {
  const h = await acceptanceHashes()
  return {
    source: h.sourceHash, build: h.buildHash, index: h.buildIndexHash,
    verifier: digest(JSON.stringify(await Promise.all([
      'frontend/scripts/verify-coding-test-history.mjs',
      'tests/new_files_browser_server.py',
    ].map(async (file) => [file, digest(await readFile(path.join(root, file)))])))),
  }
}
const command = (args) => {
  const reply = JSON.parse(execFileSync(cli, [...args, '--json'], {
    cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024,
  }))
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return reply.result
}
const evaluate = (expression) => {
  const value = command(['eval', '--page', page, '--expression', expression]).result
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}
const navigate = (url) => {
  command(['goto', '--page', page, '--url', url])
  command(['reload', '--page', page])
}
const wait = async (expression, name) => {
  for (let i = 0; i < 35; i++) {
    if (evaluate(expression)) return
    await delay(150)
  }
  throw Error(`Timed out: ${name}`)
}
const api = (route, body) => evaluate(`(async()=>{
  const response=await fetch(${JSON.stringify('/api' + route)},{
    ${body === undefined ? '' : `method:"POST",body:JSON.stringify(${JSON.stringify(body)}),`}
    headers:{"Content-Type":"application/json","X-Workbench-Request":"1"}});
  const value=await response.json(); if(!response.ok) throw Error(JSON.stringify(value)); return value;
})()`)
const click = (name, keyboard = false) => {
  const snapshot = command(['snapshot', '--page', page, '--interactive'])
  const ref = Object.entries(snapshot.refs).find(([, item]) => item.role === 'button' && item.name === name)
  assert.ok(ref, `Missing button: ${name}`)
  if (keyboard) {
    command(['focus', '--page', page, '--element', '@' + ref[0]])
    command(['keypress', '--page', page, '--key', 'Enter'])
  } else command(['click', '--page', page, '--element', '@' + ref[0]])
}
const historyText = () => evaluate('document.querySelector(\'[data-testid="coding-test-history"]\')?.textContent??""')
const check = (name) => { report.checks.push(name); console.log(`PASS ${name}`) }
const closed = () => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port: 4198 })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => { socket.destroy(); resolve(error.code === 'ECONNREFUSED') })
})
const snapshot = async (name) => {
  evaluate('document.querySelector(\'[data-testid="coding-test-history"]\')?.scrollIntoView({block:"center"});true')
  const result = command(['screenshot', '--page', page])
  await copyFile(result.path, path.join(evidence, name))
  report.screenshots.push(name)
}
report.hashesBefore = await hashes()
assert.equal(await closed(), true, 'Refuse an occupied fixture port')
const fixture = await mkdtemp('/tmp/mybot-new-files.')
let child, failure
try {
  child = spawn(path.join(root, '.venv/bin/python'), ['-m', 'tests.new_files_browser_server', fixture], {
    cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MYBOT_BROWSER_FIXTURE: '1', NEW_FILES_BUILD_HASH: report.hashesBefore.index },
  })
  let log = ''
  child.stdout.on('data', (value) => { log += value })
  child.stderr.on('data', (value) => { log += value })
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(origin)).ok) break } catch {}
    if (child.exitCode !== null) throw Error(log)
    await delay(150)
  }
  navigate(origin)
  api('/auth', { token: 'adr0045-owned-fixture' })
  evaluate('localStorage.setItem("mybot.locale","en");localStorage.setItem("mybot.style","neutral");localStorage.setItem("mybot.mode","light");true')
  const project = api('/projects', { name: 'Owned test history fixture', directory: '.', notes: 'Explicit local fixture only.' })
  const model = api('/models', { name: 'Deterministic test fixture', model: 'new-files-fixture', endpoint: 'http://127.0.0.1:9999/v1', key_env: '' })
  const task = api('/tasks', { project_id: project.id, title: 'Validate the addition module',
    goal: 'Create helpers/addition.py for signed addition.', acceptance: 'Both immutable tests pass.',
    files: ['test_addition.py'] })
  const config = { model_id: model.id, writable: ['helpers/addition.py'], new_files: ['helpers/addition.py'],
    tests: ['test_addition.py'], max_rounds: 2, test_timeout: 10, max_output_tokens: 8192 }
  const start = async (config, requestId) => {
    const candidate = api(`/tasks/${task.id}/coding/preview`, config)
    const job = api(`/tasks/${task.id}/coding/prepare`, { ...config, request_id: requestId, preview_hash: candidate.candidate_hash })
    const applied = api(`/tasks/${task.id}/coding/${job.request_id}/execute`, { candidate_hash: job.candidate_hash, consent: true })
    for (let i = 0; i < 100; i++) {
      const detail = api(`/runs/${applied.run_id}`)
      if (['succeeded', 'failed'].includes(detail.run.status)) {
        assert.equal(detail.run.status, 'succeeded', JSON.stringify(detail))
        return detail
      }
      await delay(100)
    }
    throw Error('Fixture Run did not finish')
  }
  // API-only fixture setup; the tested feature is read-only Run evidence.
  const initial = await start(config, 'history-initial-request')
  const resultArtifacts = initial.artifacts.filter((a) => a.kind === 'test_result')
    .sort((a, b) => JSON.parse(a.content).round - JSON.parse(b.content).round)
  report.actualTests = resultArtifacts.map((a) => {
    const { round, passed, tests_run, exit_code } = JSON.parse(a.content)
    return { round, passed, tests_run, exit_code }
  })
  assert.deepEqual(report.actualTests.map((t) => t.passed), [false, false, true])
  const initialUrl = `${origin}/#run/${initial.run.id}`
  navigate(initialUrl)
  await wait('!!document.querySelector(\'[data-testid="coding-test-history"]\')', 'Actual test history')
  assert.match(historyText(), /Original baseline/)
  assert.match(historyText(), /Validation · 1/)
  assert.match(historyText(), /Passed/)
  check('Real confined baseline failure, repair failure and pass appear as separate attempts')
  evaluate(`(()=>{
    window.__historyFetch=window.fetch;window.__historyWrites=[];
    window.fetch=async function(input,init){if(init?.method && init.method!=="GET")window.__historyWrites.push(String(input));return window.__historyFetch.call(this,input,init)};
    return true;
  })()`)
  for (const [index, artifact] of resultArtifacts.entries()) {
    const label = index === 0 ? 'Original baseline' : `Validation · ${index}`
    click(`View test evidence: ${label}`, index === 0)
    await wait(`document.querySelector(".wb-artifact-content h2")?.textContent===${JSON.stringify(artifact.title)}`, 'Exact test Artifact')
    assert.equal(evaluate('document.querySelector(\'[data-testid="coding-test-output"]\')?.textContent'), JSON.parse(artifact.content).output)
  }
  assert.deepEqual(evaluate('window.__historyWrites'), [])
  check('Keyboard and pointer evidence actions open the exact prefetched test body with zero POSTs')

  for (const style of ['neutral', 'zira', 'gothic']) for (const mode of ['light', 'dark']) for (const width of [1440, 390]) {
    evaluate(`localStorage.setItem("mybot.style",${JSON.stringify(style)});localStorage.setItem("mybot.mode",${JSON.stringify(mode)});localStorage.setItem("mybot.locale",${JSON.stringify(width === 390 ? 'zh' : 'en')});true`)
    navigate(initialUrl)
    command(['viewport', '--page', page, '--width', String(width), '--height', '1000', ...(width === 390 ? ['--mobile'] : [])])
    await wait(`!!document.querySelector('.wb-theme[data-style="${style}"][data-mode="${mode}"]') && !!document.querySelector('[data-testid="coding-test-history"]')`, 'Applied appearance')
    if (width === 390) {
      await wait('!!document.querySelector(\'[data-testid="coding-test-history"] [role="group"][tabindex="0"]\')',
        'Table resize observer exposes its scroll focus target')
    }
    const geometry = evaluate(`(()=>{
      const section=document.querySelector('[data-testid="coding-test-history"]'), theme=document.querySelector('.wb-theme');
      const r=section.getBoundingClientRect(), table=section.querySelector('[role="group"][aria-label]'), s=getComputedStyle(section);
      return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,left:r.left,right:r.right,
        style:theme.dataset.style,mode:theme.dataset.mode,locale:document.documentElement.lang,font:s.fontFamily,color:s.color,
        tableWidth:table?.clientWidth,tableScrollWidth:table?.scrollWidth,evidenceButtons:section.querySelectorAll("button").length};
    })()`)
    assert.equal(geometry.style, style)
    assert.equal(geometry.mode, mode)
    assert.equal(geometry.locale, width === 390 ? 'zh-CN' : 'en')
    assert.ok(geometry.documentWidth <= width + 1, JSON.stringify(geometry))
    assert.ok(geometry.left >= -1 && geometry.right <= width + 1, JSON.stringify(geometry))
    assert.equal(geometry.evidenceButtons, 3)
    if (width === 1440) assert.ok(geometry.tableScrollWidth <= geometry.tableWidth + 1, JSON.stringify(geometry))
    else {
      evaluate('document.querySelector(\'[data-testid="coding-test-history"] [role="group"][tabindex="0"]\').scrollIntoView({block:"center"});true')
      await wait('(()=>{const r=document.querySelector(\'[data-testid="coding-test-history"] [role="group"]\').getBoundingClientRect();return r.top>0 && r.bottom<innerHeight})()',
        'Visible keyboard scroll region')
      const tree = command(['snapshot', '--page', page, '--interactive'])
      const group = Object.entries(tree.refs).find(([, item]) =>
        item.role === 'group' && item.name === '逐轮测试结果')
      assert.ok(group, 'The actual named table scroll group must be focusable')
      command(['focus', '--page', page, '--element', '@' + group[0]])
      command(['keypress', '--page', page, '--key', 'Tab'])
      await wait('document.querySelector(\'[data-testid="coding-test-history"] [role="group"]\').scrollLeft>0', 'Keyboard table scrolling')
      const keyboard = evaluate(`(()=>{
        const group=document.querySelector('[data-testid="coding-test-history"] [role="group"]');
        const focused=document.activeElement, box=focused.getBoundingClientRect();
        return {name:focused.getAttribute("aria-label"),inside:group.contains(focused),
          visible:box.left>=0&&box.right<=innerWidth,scrollLeft:group.scrollLeft};
      })()`)
      assert.equal(keyboard.name, '查看测试证据：原始基线')
      assert.equal(keyboard.inside, true)
      assert.equal(keyboard.visible, true)
      geometry.keyboard = keyboard
      command(['focus', '--page', page, '--element', '@' + group[0]])
      evaluate('document.querySelector(\'[data-testid="coding-test-history"] [role="group"]\').scrollLeft=0;true')
    }
    report.geometry.push(geometry)
    await snapshot(`history-${style}-${mode}-${width}.png`)
  }
  check('Three actual styles, two modes and Chinese mobile keep the wide table inside its own scroll area')

  evaluate('localStorage.setItem("mybot.locale","en");true')
  const checkpoints = api(`/tasks/${task.id}/coding/checkpoints`)
  const source = checkpoints.items[0]
  const continued = await start({ ...config, continuation: { checkpoint: { id: source.id, sha256: source.sha256 },
    instruction: 'Keep signed addition and document the implementation.' } }, 'history-continuation-request')
  report.runIds = [initial.run.id, continued.run.id]
  navigate(`${origin}/#run/${continued.run.id}`)
  command(['viewport', '--page', page, '--width', '1440', '--height', '1000'])
  await wait('document.querySelector(\'[data-testid="coding-test-history"]\')?.textContent.includes("Inherited code baseline")', 'Fresh inherited baseline')
  assert.equal(evaluate('document.querySelector(\'[data-testid="coding-test-history"]\').querySelectorAll("button").length'), 2)
  check('A separate continuation shows its newly executed inherited baseline rather than old Run tests')

  navigate(initialUrl)
  await wait('!!document.querySelector(\'[data-testid="coding-test-history"]\')', 'Original evidence')
  evaluate(`(()=>{
    window.__historyFetch=window.fetch;window.__historyCase="none";window.__historyWrites=[];
    window.fetch=async function(input,init){
      if(init?.method && init.method!=="GET")window.__historyWrites.push(String(input));
      const r=await window.__historyFetch.call(this,input,init);
      if(String(input)!==${JSON.stringify('/api/runs/' + initial.run.id)})return r;
      if(window.__historyCase==="unauthorized")return new Response('{"detail":"unauthorized"}',{status:401,headers:{"Content-Type":"application/json"}});
      const d=await r.clone().json();
      if(window.__historyCase==="corrupt")d.artifacts.find(a=>a.kind==="test_result").content="{broken";
      if(window.__historyCase==="missing")d.artifacts=d.artifacts.filter(a=>!(a.kind==="test_result" && JSON.parse(a.content).round===0));
      if(window.__historyCase==="running"){d.run.status="running";d.artifacts=d.artifacts.filter(a=>!(a.kind==="test_result" && JSON.parse(a.content).round===2));d.agents.find(a=>a.step_key==="test-2").status="running";}
      return new Response(JSON.stringify(d),{status:200,headers:{"Content-Type":"application/json"}});
    };return true;
  })()`)
  for (const [mode, text] of [
    ['running', 'Testing'], ['missing', 'Test evidence unavailable'], ['corrupt', 'Test sources or attempts could not be verified'],
  ]) {
    evaluate(`window.__historyCase=${JSON.stringify(mode)};true`)
    click('Refresh run')
    await wait(`document.querySelector('[data-testid="coding-test-history"]')?.textContent.includes(${JSON.stringify(text)})`, mode)
    if (mode === 'running') assert.equal(evaluate('document.querySelector(\'[data-testid="run-test-state"]\')?.textContent'), 'Testing')
    if (mode === 'corrupt') assert.equal(evaluate('document.querySelector(\'[data-testid="coding-test-history"]\').querySelectorAll("button").length'), 0)
  }
  check('Synthetic read responses distinguish in-flight, missing and malformed evidence without writes')
  evaluate('window.__historyCase="unauthorized";true')
  click('Refresh run')
  await wait('!document.querySelector(\'[data-testid="coding-test-history"]\')', 'Authentication content clearing')
  assert.deepEqual(evaluate('window.__historyWrites'), [])
  check('Authentication failure clears the private test projection and read checks issue zero POSTs')
  report.facts = await (await fetch(`${origin}/fixture/facts`)).json()
  assert.equal(report.facts.calls, 3)
  assert.equal(report.facts.original_tests_unchanged, true)
  assert.equal(report.facts.new_path_absent, true)
  report.status = 'passed'
} catch (error) {
  failure = error; report.status = 'failed'; report.errors.push(String(error.stack ?? error))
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
  report.hashesAfter = await hashes()
  report.hashesMatch = JSON.stringify(report.hashesBefore) === JSON.stringify(report.hashesAfter)
  await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(report, null, 2) + '\n')
}
assert.equal(report.portClosed, true)
assert.equal(report.hashesMatch, true)
if (failure) throw failure
