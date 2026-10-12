import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseArgs } from '../src/args.ts'

test('parseArgs reads graph path and port', () => {
  assert.deepEqual(parseArgs(['--graph', 'x/graph.json', '--port', '9000']), { graphPath: 'x/graph.json', port: 9000, open: true })
})

test('parseArgs defaults and --no-open', () => {
  const a = parseArgs(['--no-open'])
  assert.equal(a.port, 8790)
  assert.equal(a.open, false)
  assert.match(a.graphPath, /graph\.json$/)
})

test('parseArgs rejects bad ports and unknown flags', () => {
  assert.throws(() => parseArgs(['--port', '99999']), /port/)
  assert.throws(() => parseArgs(['--port', 'abc']), /port/)
  assert.throws(() => parseArgs(['--wat']), /--wat/)
  assert.throws(() => parseArgs(['--graph']), /--graph/)
})
