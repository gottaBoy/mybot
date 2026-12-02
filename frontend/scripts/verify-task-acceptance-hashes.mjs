import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const root = path.resolve(new URL('../..', import.meta.url).pathname)
const hash = (value) => createHash('sha256').update(value).digest('hex')
const filesUnder = async (directory) => {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const file = path.join(directory, entry.name)
    files.push(...(entry.isDirectory() ? await filesUnder(file) : [file]))
  }
  return files.sort()
}

export async function acceptanceHashes() {
  const sourceHashes = {}
  const buildHashes = {}
  const verifierHashes = {}
  for (const directory of ['workbench', 'frontend/src']) {
    for (const file of await filesUnder(path.join(root, directory))) {
      if (/\.(?:py|ts|tsx|css)$/.test(file))
        sourceHashes[path.relative(root, file)] = hash(await readFile(file))
    }
  }
  for (const file of await filesUnder(path.join(root, 'frontend/dist'))) {
    if (!file.endsWith('.map'))
      buildHashes[path.relative(root, file)] = hash(await readFile(file))
  }
  for (const file of [
    'frontend/scripts/verify-task-acceptance-hashes.mjs',
    'frontend/scripts/verify-task-acceptance-preflight.mjs',
    'frontend/scripts/verify-task-acceptance.mjs',
    'tests/task_acceptance_browser_server.py',
    'tests/test_task_acceptance_review.py',
  ]) verifierHashes[file] = hash(await readFile(path.join(root, file)))
  return {
    sourceHashes, buildHashes, verifierHashes,
    sourceHash: hash(JSON.stringify(sourceHashes)),
    buildHash: hash(JSON.stringify(buildHashes)),
    verifierHash: hash(JSON.stringify(verifierHashes)),
    buildIndexHash: buildHashes['frontend/dist/index.html'],
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url)
  console.log(JSON.stringify(await acceptanceHashes(), null, 2))
