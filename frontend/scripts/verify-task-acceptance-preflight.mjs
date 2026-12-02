import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'

assert.equal(process.env.MYBOT_BROWSER_FIXTURE, '1')
assert.equal(process.env.TASK_ACCEPTANCE_FINAL_BUILD_READY, '1',
  'Wait for root final build and stable-source hash gate')
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const evidence = path.resolve(process.env.TASK_ACCEPTANCE_PREFLIGHT_EVIDENCE_DIR ??
  'frontend/evidence/task-acceptance-2026-12-01/preflight')
const ports = [4197, 5197]
const result = { generatedAt: new Date().toISOString(), status: 'running', checks: [] }
const closed = (port, host) => new Promise((resolve) => {
  const socket = net.createConnection({ host, port })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error) => {
    socket.destroy()
    resolve(error.code === 'ECONNREFUSED')
  })
  socket.setTimeout(400, () => { socket.destroy(); resolve(false) })
})
let server, child, failure, evidenceCreated = false
try {
  for (const port of ports)
    for (const host of ['127.0.0.1', '::1'])
      assert.equal(await closed(port, host), true,
        `Reserved port ${port} (${host}) is occupied; refusing preflight`)
  await mkdir(evidence, { recursive: false })
  evidenceCreated = true
  for (const port of ports) {
    for (const host of ['127.0.0.1', '::1']) {
      server = net.createServer((socket) => socket.end())
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen({ port, host, ipv6Only: host === '::1' }, resolve)
      })
      const refusal = path.join(evidence, `refused-${port}-${host === '::1' ? 'ipv6' : 'ipv4'}`)
      let output = ''
      child = spawn(process.execPath, ['frontend/scripts/verify-task-acceptance.mjs'], {
        cwd: root,
        env: { ...process.env, TASK_ACCEPTANCE_EVIDENCE_DIR: refusal },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      child.stdout.on('data', (value) => { output += value })
      child.stderr.on('data', (value) => { output += value })
      const code = await new Promise((resolve, reject) => {
        child.once('exit', resolve)
        child.once('error', reject)
      })
      assert.equal(code, 1, output)
      const refused = JSON.parse(await readFile(path.join(refusal, 'verification.json'), 'utf8'))
      assert.equal(refused.acceptanceComplete, false)
      assert.equal(refused.services.started, false)
      assert.equal(refused.services.stopped, false)
      assert.equal(server.listening, true)
      assert.equal(await closed(port, host), false)
      result.checks.push({
        port, host, childExitCode: code, listenerPreserved: true,
        noFixtureStarted: true, noFalseCleanupClaim: true,
      })
      await new Promise((resolve) => server.close(resolve))
      server = undefined
      child = undefined
    }
  }
  result.status = 'passed'
} catch (error) {
  failure = error
  result.status = 'failed'
  result.error = String(error?.stack ?? error)
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    try { process.kill(-child.pid, 'SIGTERM') } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
    await new Promise((resolve) => child.once('exit', resolve))
  }
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
  result.closed = []
  for (const port of ports)
    for (const host of ['127.0.0.1', '::1'])
      result.closed.push({ port, host, closed: await closed(port, host) })
  if (!result.closed.every((item) => item.closed)) {
    result.status = 'failed'
    failure ??= new Error('Reserved ports did not close')
  }
  if (evidenceCreated)
    await writeFile(path.join(evidence, 'verification.json'), JSON.stringify(result, null, 2))
}
if (failure) throw failure
console.log('PASS occupied4197/5197 IPv4/IPv6 listeners are preserved and refused before fixture startup')
