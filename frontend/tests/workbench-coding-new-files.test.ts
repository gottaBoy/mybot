import { describe, expect, it } from 'vitest'
import {
  parseCodeCheckpoint,
  parseCodingCandidate,
  parseCodingConfig,
  type CodingCandidate,
} from '../src/workbench/coding'

const candidate: CodingCandidate = {
  config: {
    model_id: 'model-a',
    writable: ['module.py'],
    new_files: ['module.py'],
    tests: ['test_code.py'],
    max_rounds: 2,
    test_timeout: 10,
    max_output_tokens: 8192,
  },
  candidate_hash: 'a'.repeat(64),
  snapshot: {
    task_id: 'task-a',
    goal: 'Create a module',
    acceptance: 'Pass actual tests',
    notes: '',
    files: [{ path: 'test_code.py', content: '', bytes: 0 }],
    absent_files: ['module.py'],
    profile: 'python-unittest',
    model: {
      id: 'model-a',
      name: 'Model',
      kind: 'chat_completions',
      model: 'm',
      endpoint: 'http://127.0.0.1:9999/v1',
    },
  },
}
const continued = (): CodingCandidate => ({
  ...structuredClone(candidate),
  config: {
    ...structuredClone(candidate.config),
    continuation: {
      checkpoint: { id: 'checkpoint-a', sha256: 'b'.repeat(64) },
      instruction: 'Improve the module',
    },
  },
  snapshot: {
    ...structuredClone(candidate.snapshot),
    origin_files: structuredClone(candidate.snapshot.files),
    files: [
      ...candidate.snapshot.files,
      { path: 'module.py', content: 'x=1\n', bytes: 4 },
    ],
    continuation: {
      id: 'checkpoint-a',
      sha256: 'b'.repeat(64),
      run_id: 'run-a',
      round: 1,
      origin_hash: 'c'.repeat(64),
      patch: 'new file patch',
    },
  },
})

describe('explicit isolated new files', () => {
  it('reads schema2 checkpoint bodies without changing legacy schema1', () => {
    const body = {
      schema_version: 2,
      task_id: 'task-a',
      run_id: 'run-a',
      candidate_hash: 'a'.repeat(64),
      origin_hash: 'b'.repeat(64),
      round: 1,
      absent_files: ['module.py'],
      files: continued().snapshot.files,
    }
    expect(
      parseCodeCheckpoint(JSON.stringify(body), 'task-a', 'run-a'),
    ).toEqual(body)
    const { absent_files: _absent, ...legacy } = body
    expect(
      parseCodeCheckpoint(
        JSON.stringify({ ...legacy, schema_version: 1 }),
        'task-a',
        'run-a',
      ),
    ).toEqual({ ...legacy, schema_version: 1 })
    expect(() =>
      parseCodeCheckpoint(JSON.stringify(legacy), 'task-a', 'run-a'),
    ).toThrow()
    expect(() =>
      parseCodeCheckpoint(
        JSON.stringify({ ...body, schema_version: 1 }),
        'task-a',
        'run-a',
      ),
    ).toThrow()
  })
  it('admits declared absent paths without inventing empty starting files', () => {
    expect(parseCodingCandidate(candidate, 'task-a', candidate.config)).toEqual(
      candidate,
    )
    expect(candidate.snapshot.files).toHaveLength(1)
  })
  it('admits a schema2 starting set with new files appended to the original records', () => {
    const value = continued()
    expect(parseCodingCandidate(value, 'task-a')).toEqual(value)
  })
  it.each([
    null,
    [],
    ['module.py', 'module.py'],
    ['../module.py'],
    ['test_module.py'],
    ['tests/module.py'],
  ])('rejects invalid explicit declaration %j', (new_files) => {
    expect(() =>
      parseCodingConfig({ ...candidate.config, new_files }),
    ).toThrow()
  })
  it('requires new paths to remain explicitly writable', () => {
    expect(() =>
      parseCodingConfig({ ...candidate.config, writable: ['other.py'] }),
    ).toThrow()
  })
  it('rejects absent-file substitution or omission', () => {
    const missing = structuredClone(candidate)
    delete missing.snapshot.absent_files
    expect(() => parseCodingCandidate(missing, 'task-a')).toThrow()
    expect(() =>
      parseCodingCandidate(
        {
          ...candidate,
          snapshot: { ...candidate.snapshot, absent_files: ['other.py'] },
        },
        'task-a',
      ),
    ).toThrow()
  })
  it('rejects new content smuggled into an initial snapshot', () => {
    expect(() =>
      parseCodingCandidate(
        {
          ...candidate,
          snapshot: {
            ...candidate.snapshot,
            files: [
              ...candidate.snapshot.files,
              { path: 'module.py', content: '', bytes: 0 },
            ],
          },
        },
        'task-a',
      ),
    ).toThrow()
  })
  it('does not allow an absent path to replace immutable selected tests', () => {
    expect(() =>
      parseCodingCandidate(
        {
          ...candidate,
          config: { ...candidate.config, tests: ['module.py'] },
        },
        'task-a',
      ),
    ).toThrow()
  })
  it('requires complete ordered existing records and only declared extras during continuation', () => {
    const value = continued()
    value.snapshot.files.push({ path: 'outside.py', content: '', bytes: 0 })
    expect(() => parseCodingCandidate(value, 'task-a')).toThrow()
    const reordered = continued()
    reordered.snapshot.files.reverse()
    expect(() => parseCodingCandidate(reordered, 'task-a')).toThrow()
  })
  it('rejects baseline reconciliation for the new-path contract', () => {
    const value = continued()
    value.config.continuation!.reconciliation = {
      review_hash: 'a'.repeat(64),
      expected_current_hash: 'b'.repeat(64),
      resolutions: [{ path: 'module.py', source: 'current' }],
    }
    expect(() => parseCodingConfig(value.config)).toThrow()
  })
})
