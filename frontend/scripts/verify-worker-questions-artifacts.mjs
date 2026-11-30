import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve(new URL('../..', import.meta.url).pathname)
const evidence = path.join(root, 'frontend/evidence/worker-questions-2026-11-30/final')
const report = JSON.parse(await readFile(path.join(evidence, 'verification.json'), 'utf8'))
const hash = (value) => createHash('sha256').update(value).digest('hex')
assert.equal(report.status, 'final')
assert.equal(report.acceptanceComplete, true)
assert.equal(report.checks.length, 18)
assert.equal(report.geometry.length, 48)
assert.equal(report.screenshots.length, 54)
assert.deepEqual(report.sourceDrift, [])
assert.deepEqual(report.browserErrors, [])
assert.deepEqual(report.externalHttp, [])
assert.equal(report.services.stopped, true)
assert.equal(report.services.exits.length, 2)
assert.equal(report.services.exits.every((item) => item.exited && item.portClosed), true)
for (const [file, expected] of Object.entries({
  ...report.sourceHashes, ...report.verifierHashes, ...report.buildHashes,
}))
  assert.equal(hash(await readFile(path.join(root, file))), expected, file)
for (const screenshot of report.screenshots) {
  const bytes = await readFile(path.join(evidence, screenshot.file))
  assert.equal(hash(bytes), screenshot.sha256, screenshot.file)
  assert.equal(bytes.readUInt32BE(16), screenshot.width)
  assert.equal(bytes.readUInt32BE(20), screenshot.height)
  assert.equal(screenshot.height, screenshot.width === 390 ? 844 : 1000)
}
for (const surface of ['initial-dialog', 'answer-dialog', 'question-run', 'answer-run']) {
  const rows = report.geometry.filter((item) => item.surface === surface)
  assert.equal(rows.length, 12)
  for (const style of ['neutral', 'zira', 'gothic'])
    for (const mode of ['light', 'dark'])
      for (const width of [1440, 390]) {
        const row = rows.find((item) => item.style === style && item.mode === mode && item.width === width)
        assert.ok(row)
        assert.equal(row.colorScheme, mode)
        assert.equal(row.locale, width === 390 ? 'zh-CN' : 'en')
        assert.deepEqual(row.overflow, [])
        assert.ok(row.documentWidth <= width + 1)
      }
}
const fixture = report.fixture
assert.equal(fixture.request_count, 10)
assert.equal(fixture.counts.calls, 10)
assert.equal(fixture.counts.agents, 10)
assert.equal(fixture.counts.runs, 10)
assert.equal(fixture.counts.artifacts, 5)
assert.equal(fixture.reports.every((item) => item.kind === 'report' && item.decision === 'accepted'), true)
assert.deepEqual(fixture.original_hashes, fixture.current_hashes)
assert.equal(fixture.requests.every((item) => !item.excluded_sibling && !item.unselected_history), true)
const executed = fixture.jobs.filter((item) => item.call_id)
assert.equal(new Set(executed.map((item) => item.call_id)).size, 10)
assert.deepEqual(executed.map((item) => item.input_hash).sort(), fixture.requests.map((item) => item.input_hash).sort())
assert.equal(report.originalSourceLedger.beforeHash, report.originalSourceLedger.afterHash)
assert.equal(report.originalSourceLedger.artifactIds.length, 0)
assert.equal(report.receipts.every((item) => item.posts === 1), true)
assert.equal(report.receipts.find((item) => item.kind === 'unknown-execute-loss').uninterruptedMarker, true)
assert.equal(report.conflictAdmission.beforeUrl, 'about:blank')
assert.equal(report.conflictAdmission.jobDialogs, 0)
assert.equal(report.conflictAdmission.dismissalDialogs, 0)
assert.equal(report.conflictAdmission.capability, true)
const guard = JSON.parse(await readFile(path.join(root,
  'frontend/evidence/worker-questions-2026-11-30/preflight-guard/verification.json'), 'utf8'))
assert.equal(guard.status, 'passed')
assert.equal(guard.existingListenerPreserved, true)
assert.equal(guard.noFalseCleanupClaim, true)
assert.equal(guard.backendClosedAfterOwnedCleanup, true)
assert.equal(guard.frontendClosedAfterOwnedCleanup, true)
console.log(JSON.stringify({
  generatedAt: new Date().toISOString(), status: 'passed',
  checks: report.checks.length, geometry: report.geometry.length, pngs: report.screenshots.length,
  modelRequests: fixture.request_count, runs: fixture.counts.runs, calls: fixture.counts.calls,
  reports: fixture.counts.artifacts, originalSourceLedgerUnchanged: true,
  productSourcesVerified: Object.keys(report.sourceHashes).length,
  verifierSourcesVerified: Object.keys(report.verifierHashes).length,
  buildFilesVerified: Object.keys(report.buildHashes).length,
  buildIndexHash: report.buildIndexHash,
  allPngHashesAndViewportDimensionsVerified: true,
  externalHttp: 0, unexpectedBrowserErrors: 0,
  ownedChildGroupsExited: true, occupiedPortGuardPassed: true,
}, null, 2))
