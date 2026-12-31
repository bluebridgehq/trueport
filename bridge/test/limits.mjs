// Checks how much one visitor may ask for: node bridge/test/limits.mjs
import assert from 'node:assert/strict'
import { allowed } from '../limits.mjs'
import { answer } from '../methods.mjs'

const start = 1_800_000_000_000
const ask = (visitor, method, times, at = start) => Array.from({ length: times }, () => allowed(visitor, method, at)).filter(Boolean).length

assert.equal(ask('203.0.113.1', 'trueport_replay', 50), 12)
assert.equal(ask('203.0.113.1', 'eth_chainId', 5), 0)
assert.equal(ask('203.0.113.2', 'eth_chainId', 5), 5)
console.log('ok  one visitor may start 12 replays at once, and others are not held up by it')

assert.equal(ask('203.0.113.1', 'trueport_replay', 5, start + 10_000), 2)
assert.equal(ask('203.0.113.1', 'trueport_replay', 50, start + 3600_000), 12)
console.log('ok  it may start 12 more each minute, and never more than 12 at once')

assert.equal(ask('203.0.113.3', 'trueport_fit', 10), 4)
console.log('ok  it may check 4 contracts at once, because each check is several replays')

assert.equal(ask('203.0.113.5', 'trueport_loanMoney', 10), 6)
console.log('ok  it may ask 6 times at once for the XLM that a loan needs')

const wrong = { method: 'trueport_fit', params: ['0x12'] }
for (let i = 0; i < 10; i++) assert.equal((await answer(wrong, '203.0.113.4')).result?.problem.why, 'wrong')
assert.equal(ask('203.0.113.4', 'trueport_fit', 10, Date.now()), 3)
console.log('ok  a mistyped address costs almost nothing, because it starts no check')

assert.equal(ask('127.0.0.1', 'trueport_replay', 100), 100)
assert.equal(ask('::1', 'trueport_replay', 100), 100)
console.log('ok  someone running it on their own computer is not limited')
