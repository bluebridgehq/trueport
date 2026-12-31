// Checks how we find and leave out old block hashes in a contract's code: node tools/test/hashes.mjs
import assert from 'node:assert/strict'
import { withoutOldHashes } from '../ethereum.mjs'

assert.equal(withoutOldHashes('0x'), null)
assert.equal(withoutOldHashes('0x4340'), '0x4315', 'an instruction that asks for a hash is replaced')
assert.equal(withoutOldHashes('0x604000'), null, 'the same byte inside a number is left alone')
assert.equal(withoutOldHashes('0x7f' + '40'.repeat(32) + '40'), '0x7f' + '40'.repeat(32) + '15', 'also in the longest number')
assert.equal(withoutOldHashes('0x5f40'), '0x5f15', 'PUSH0 carries no number')
assert.equal(withoutOldHashes('0x6140'), null, 'a number cut off at the end is not an instruction')
console.log('Old block hashes are found and left out correctly')
