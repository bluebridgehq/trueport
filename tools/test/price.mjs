// Checks the sums that keep the pool at the real price, without a network: node tools/test/price.mjs
import assert from 'node:assert/strict'
import { difference } from '../price.mjs'

/// What Uniswap leaves in the pool, once it has kept its 0.3%.
function after([xlm, usdc], given) {
  const swap = (paid, a, b) => [a + paid, (a * b) / (a + paid * 0.997)]
  if (given.xlm) return swap(given.xlm, xlm, usdc)
  return swap(given.usdc, usdc, xlm).reverse()
}
const off = ([xlm, usdc], price) => Math.abs(usdc / xlm / price - 1)

const price = 0.109
for (const pool of [
  [2260, 196],
  [2000, 300],
  [2000, 214],
  [5, 0.4],
]) {
  const given = difference(pool, price)
  assert.equal(pool[1] / pool[0] < price, 'usdc' in given, 'it pays with the coin the pool is short of')
  assert(off(after(pool, given), price) < 0.001, `${pool} should end at the real price`)
}
assert.equal(difference([2000, 219], price), null, 'a pool that is close enough is left alone')

// A price that jumps is followed in steps, so a wrong one cannot empty our account in one go.
let pool = [2000, 100]
assert.equal(difference(pool, price).usdc, 25)
let steps = 0
for (let given; (given = difference(pool, price)); steps++) pool = after(pool, given)
assert(steps > 1 && steps < 5 && off(pool, price) < 0.01)
console.log('ok  the pool ends at the real price from either side, and a big jump takes a few steps')
