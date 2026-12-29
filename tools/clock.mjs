// Some contracts write the moment they are created into their own code. We keep code under its fingerprint, so theirs is
// kept under a different name every second, and Stellar only lets a transaction touch the names it listed beforehand.
// Here we find the numbers that move, and work out the names for the next few seconds.
import { keccak256 } from 'ethers'

const SECONDS = 20
const BLOCKS = 5
const BLOCK_TIME = 5

/// A number of this size, spelled out in full, is one that was filled in while the contract was being created.
export const mayMove = (code) => /7f0{54}[0-9a-f]{10}/.test(code.toString('hex'))

/// Compares the same code from two trial runs, and finds where the time or the block number is written.
export function moving(earlier, later, blocks) {
  const found = []
  if (earlier.length !== later.length) return found
  for (let end = later.length; end >= 8;) {
    if (earlier[end - 1] === later[end - 1]) {
      end--
      continue
    }
    end -= 8
    const step = Number(later.readBigUInt64BE(end) - earlier.readBigUInt64BE(end))
    // Something else changed, which we cannot foresee.
    if (step <= 0 || step > blocks * BLOCK_TIME * 6) return []
    found.push({ at: end, counts: step === blocks ? 'blocks' : 'seconds' })
  }
  return found
}

/// The names this code may get if it is created within the next few seconds.
export function names(code, numbers) {
  const has = (what) => numbers.some((n) => n.counts === what)
  const upTo = (what, most) => (has(what) ? Array.from({ length: most }, (_, i) => i + 1) : [0])
  const both = has('seconds') && has('blocks')
  const all = []
  for (const seconds of upTo('seconds', SECONDS))
    for (const blocks of upTo('blocks', BLOCKS)) {
      if ((!seconds && !blocks) || (both && Math.abs(seconds - blocks * BLOCK_TIME) > BLOCK_TIME)) continue
      const next = Buffer.from(code)
      for (const { at, counts } of numbers) next.writeBigUInt64BE(code.readBigUInt64BE(at) + BigInt(counts === 'blocks' ? blocks : seconds), at)
      all.push(keccak256(next))
    }
  return all
}
