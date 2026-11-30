import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const evidence = path.join(root, 'frontend/evidence/worker-questions-2026-11-30/preflight-guard')
const refusal = path.join(evidence, 'expected-refusal')
const port = 5195
const closed = (port) => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => { socket.destroy(); resolve(error.code === 'ECONNREFUSED') })
})
const result = {
  generatedAt: new Date().toISOString(), status: 'running',
  purpose: 'Prove an occupied reserved port is refused and its existing owned listener is preserved',
  reservedPort: port, buildHash: process.env.WORKER_QUESTIONS_BUILD_HASH,
}
let child, server
let output = ''
let evidenceCreated = false
let failure
try {
  assert.equal(await closed(4195), true, 'Run this only after the browser fixture has stopped')
  assert.equal(await closed(port), true, 'Do not replace a pre-existing listener')
  await mkdir(evidence, { recursive: false })
  evidenceCreated = true
  server = net.createServer((socket) => socket.end())
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  result.existingOwnedListenerPid = process.pid
  child = spawn(process.execPath, ['frontend/scripts/verify-worker-questions.mjs'], {
    cwd: root,
    env: { ...process.env, WORKER_QUESTIONS_EVIDENCE_DIR: refusal },
    detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (value) => { output += value })
  child.stderr.on('data', (value) => { output += value })
  const code = await new Promise((resolve, reject) => {
    child.once('exit', resolve)
    child.once('error', reject)
  })
  assert.equal(code, 1, output)
  const refused = JSON.parse(await readFile(path.join(refusal, 'verification.json'), 'utf8'))
  assert.equal(refused.services.preflight.backendClosed, true)
  assert.equal(refused.services.preflight.frontendClosed, false)
  assert.equal(refused.services.noOwnedChild, true)
  assert.equal(refused.services.stopped, false, 'Refused runner must not falsely claim the occupied port was cleaned')
  assert.equal(refused.acceptanceComplete, false)
  assert.equal(server.listening, true)
  assert.equal(await closed(port), false)
  assert.equal(refused.services.temporaryRoot, undefined)
  result.childExitCode = code
  result.existingListenerPreserved = true
  result.noFixtureStarted = true
  result.noFalseCleanupClaim = true
  result.refusal = refused.failure.message
  result.status = 'passed'
} catch (error) {
  failure = error
  result.status = 'failed'
  result.failure = String(error)
} finally {
  if (child && child.exitCode === null) {
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
    await new Promise((resolve) => child.once('exit', resolve))
  }
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
  result.backendClosedAfterOwnedCleanup = await closed(4195)
  result.frontendClosedAfterOwnedCleanup = await closed(port)
  result.output = output
  if (evidenceCreated) {
    await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(result, null, 2) + '\n')
    await writeFile(path.join(evidence, 'README.md'), `# C03 Port Preflight Guard\n\nExecuted ${result.generatedAt}. Result: ${result.status}.\n\nCommand: \`MYBOT_BROWSER_FIXTURE=1 WORKER_QUESTIONS_FINAL_BUILD_READY=1 WORKER_QUESTIONS_BUILD_HASH=${result.buildHash} node frontend/scripts/verify-worker-questions-preflight.mjs\`.\n\nThe test owned an otherwise empty 5195 listener, invoked the exact production browser runner, verified refusal before any fixture startup, confirmed the original listener stayed alive, and verified the refused runner did not claim cleanup. It then closed only its own listener and checked 4195/5195 were closed. The inner expected-refusal directory is deliberate negative evidence, separate from the final browser acceptance.\n`)
  }
}
if (failure) throw failure
assert.equal(result.status, 'passed')
assert.equal(result.backendClosedAfterOwnedCleanup, true)
assert.equal(result.frontendClosedAfterOwnedCleanup, true)
console.log('PASS occupied-port refusal preserves the owned listener and makes no false cleanup claim')
