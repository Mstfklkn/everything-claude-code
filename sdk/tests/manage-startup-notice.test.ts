import { test } from 'node:test'
import assert from 'node:assert/strict'

import { startupNotice, type StartupNotice } from '../src/manage/startup-notice.ts'

const quiet: StartupNotice = { address: 'http://127.0.0.1:8788/', generated: [], configEdit: false, graphify: false, install: false, shell: false }

test('the notice gives the address and what each role may do, and nothing about features that are off', () => {
  const text = startupNotice(quiet)
  assert.match(text, /sign in:\n  http:\/\/127\.0\.0\.1:8788\/\n/)
  assert.match(text, /user can read and edit resources and run agents; superuser can also change settings/)
  assert.doesNotMatch(text, /ON \(/)
  assert.doesNotMatch(text, /password \(this start only\)/)
})

test('a password made up for this start is shown with its account, and only those', () => {
  const text = startupNotice({ ...quiet, generated: [{ username: 'user', password: 'abc-123' }, { username: 'superuser', password: 'xyz_789' }] })
  assert.match(text, /^  user       password \(this start only\): abc-123$/m)
  assert.match(text, /^  superuser  password \(this start only\): xyz_789$/m)
  assert.match(text, /\(this start only\): (\S+)/, 'the shape the start script reads')
})

test('every feature that is on is named with its risk, with the cost where there is one', () => {
  const text = startupNotice({ ...quiet, aiCostUsd: 2, teamsCostUsd: 10, configEdit: true, graphify: true, install: true, shell: true })
  for (const marker of ['AI ON (--allow-ai)', 'at most 2 USD', 'CONFIG EDITING ON', 'GRAPHIFY ON', 'TEAMS ON (--allow-teams)', 'worst case 10 USD', 'PACKAGE UPDATES ON', 'SHELL ON']) assert.ok(text.includes(marker), marker)
  assert.match(text, /signs in as superuser can run commands as you/)
})
