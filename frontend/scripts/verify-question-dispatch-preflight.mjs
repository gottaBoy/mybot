import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { spawn } from 'node:child_process'
import path from 'node:path'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const evidence = path.join(root, 'frontend/evidence/question-dispatch-2026-11-30/preflight-guard')
const refusal = path.join(evidence, 'expected-refusal')
const backendPort = 4195
const frontendPort = 5195
const closed = (port) => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', () => { socket.destroy(); resolve(true) })
  socket.setTimeout(300, () => { socket.destroy(); resolve(true) })
})
const result = {
  generatedAt: new Date().toISOString(), status: 'running',
  backendPort, frontendPort, buildHash: process.env.QUESTION_DISPATCH_BUILD_HASH,
}
let server
let child
let output = ''
let evidenceCreated = false
try {
  assert.equal(await closed(backendPort), true)
  assert.equal(await closed(frontendPort), true)
  await mkdir(evidence, { recursive: false })
  evidenceCreated = true
  server = net.createServer((socket) => socket.end())
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(frontendPort, '127.0.0.1', resolve)
  })
  child = spawn(process.execPath, ['frontend/scripts/verify-question-dispatch.mjs'], {
    cwd: root,
    env: { ...process.env, QUESTION_DISPATCH_EVIDENCE_DIR: refusal },
    detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (value) => { output += value.toString() })
  child.stderr.on('data', (value) => { output += value.toString() })
  const code = await new Promise((resolve, reject) => {
    child.once('exit', resolve)
    child.once('error', reject)
  })
  assert.equal(code, 1, output)
  const refused = JSON.parse(await readFile(path.join(refusal, 'verification.json'), 'utf8'))
  assert.equal(refused.acceptanceComplete, false)
  assert.equal(refused.services.stopped, false)
  assert.equal(server.listening, true)
  assert.equal(await closed(frontendPort), false)
  result.status = 'passed'
  result.childExitCode = code
  result.existingListenerPreserved = true
  result.noFixtureStarted = true
  result.noFalseCleanupClaim = true
} catch (error) {
  result.status = 'failed'
  result.failure = String(error)
} finally {
  if (child?.exitCode === null) {
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
    await new Promise((resolve) => child.once('exit', resolve))
  }
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
  result.backendClosed = await closed(backendPort)
  result.frontendClosed = await closed(frontendPort)
  result.output = output
  if (evidenceCreated) {
    await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(result, null, 2) + '\n')
    await writeFile(path.join(evidence, 'README.md'),
      `# ADR-0043 Port Preflight Guard\n\nResult: ${result.status}.\n\nThe runner owned a listener on 5195, refused the fixture before startup, preserved the listener, and did not claim cleanup. The listener was closed by this process and both reserved ports were checked afterwards.\n`)
  }
}
assert.equal(result.status, 'passed')
console.log('PASS occupied ADR-0043 fixture port is refused without replacing or falsely cleaning the listener')
