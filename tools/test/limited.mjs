// Checks what we do when the free Ethereum node reaches its own limit, with a pretend node: node tools/test/limited.mjs
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

let answers, asked
const node = createServer((question, r) => {
  asked++
  question.resume()
  r.end(JSON.stringify([{ jsonrpc: '2.0', id: 0, ...answers.shift() }]))
})
await new Promise((done) => node.listen(0, done))
process.env.ETHEREUM_RPC = `http://localhost:${node.address().port}`
const { simulate } = await import('../ethereum.mjs')
const ask = (...given) => {
  answers = given
  asked = 0
  return simulate({ t: {}, block: {} }, '0x1')
}
const limit = { error: { code: -38026, message: 'Client adjustable limit reached' } }
const ran = { result: [{ calls: [{ status: '0x1', gasUsed: '0x5', logs: [] }] }] }

assert.equal((await ask(limit, limit, ran)).gasUsed, 5)
await assert.rejects(ask(limit, limit, limit), { why: 'node' })
assert.equal(asked, 3)
await assert.rejects(ask({ error: { message: 'nonce too high' } }), /nonce/)
assert.equal(asked, 1, 'a real answer is not asked for again')

node.closeAllConnections()
node.close()
console.log('ok  a node that reached its limit is asked again, and never counts as an answer')
