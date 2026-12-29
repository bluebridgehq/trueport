// Checks that we foresee the names of code that holds the time, without a network: node tools/test/clock.mjs
import assert from 'node:assert/strict'
import { keccak256 } from 'ethers'
import { mayMove, moving, names } from '../clock.mjs'

const full = (n) => n.toString(16).padStart(64, '0')
const code = (time, block) => Buffer.from(`607f7f${full(time)}5b7f${full(block)}01600035`, 'hex')
const [time, block] = [0x6b343aff, 6512256]
const first = code(time, block)

assert(mayMove(first), 'a filled in number is noticed')
assert(!mayMove(Buffer.from(`7f${keccak256('0x').slice(2)}6127106000`, 'hex')), 'a fingerprint or a small setting is not')
assert.deepEqual(moving(first, first, 1), [], 'nothing moves in ordinary code')

const later = code(time + 5, block + 1)
const both = moving(first, later, 1)
assert.deepEqual(both.map((n) => n.counts).sort(), ['blocks', 'seconds'])
const ahead = names(later, both)
for (const [s, b] of [
  [5, 1],
  [6, 1],
  [11, 2],
  [15, 3],
  [20, 4],
])
  assert(ahead.includes(keccak256(code(time + 5 + s, block + 1 + b))), `${s} seconds and ${b} blocks later`)
assert(!ahead.includes(keccak256(later)), 'the name Stellar already listed is not listed twice')
assert.equal(new Set(ahead).size, ahead.length)

const month = moving(code(time + 2592000, 7), code(time + 2592005, 7), 1)
const names20 = names(code(time + 2592005, 7), month)
assert(names20.includes(keccak256(code(time + 2592012, 7))), 'a moment worked out from the time moves along with it')
assert.equal(names20.length, 20)

const blockOnly = names(code(7, block + 2), moving(code(7, block), code(7, block + 2), 2))
assert(blockOnly.includes(keccak256(code(7, block + 3))) && blockOnly.length === 5)
assert.deepEqual(moving(first, code(time + 90000, block), 1), [], 'anything else is not guessed at')

console.log('ok  a contract that writes the time into its own code gets its names listed ahead')
