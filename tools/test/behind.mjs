// Checks what we do when Stellar's node is behind or silent, with a pretend node: node tools/test/behind.mjs
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

let answers, asked
const node = createServer((question, r) => {
  asked++
  const next = answers.shift()
  question.resume()
  if (next) r.setHeader('content-type', 'application/json').end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...next }))
})
await new Promise((done) => node.listen(0, done))
process.env.STELLAR_RPC = `http://localhost:${node.address().port}`
const { server, reached } = await import('../stellar.mjs')
async function ask(method, ...given) {
  answers = given
  asked = 0
  const { data } = await server.httpClient.post(process.env.STELLAR_RPC, { jsonrpc: '2.0', id: 1, method })
  return data.result ?? data.error.message
}
const block = (sequence) => ({ result: { sequence } })
const outside = (first, latest) => ({
  error: { message: `start ledger (${first}) must be between the oldest ledger: 5 and the latest ledger: ${latest} for this rpc instance` },
})

assert.equal((await ask('getLatestLedger', block(100))).sequence, 100)
reached(101)
assert.equal((await ask('getLatestLedger', block(100), block(101))).sequence, 101, 'an answer from before our block is asked for again')
const found = { result: { latestLedger: 101, ledgers: [] } }
assert.deepEqual(await ask('getLedgers', outside(101, 100), found), found.result, 'so is a refusal from a node without our block')
const early = { error: { message: 'startLedger must be within the ledger range: 5 - 100' } }
assert.deepEqual(await ask('getEvents', early, found), found.result, 'which words it differently for events')
assert.match(await ask('getLedgers', outside(1, 101)), /start ledger/)
assert.equal(asked, 1, 'a question that is really wrong is asked once')
assert.equal((await ask('sendTransaction', { result: { status: 'PENDING', latestLedger: 100 } })).status, 'PENDING')
assert.equal(asked, 1, 'a transaction that was taken is sent once')
server.httpClient.defaults.timeout = 300
assert.equal((await ask('getLatestLedger', null, block(102))).sequence, 102, 'a node that says nothing is asked again')

node.closeAllConnections()
node.close()
console.log('ok  a node that is behind or silent is asked again, and nothing is sent twice')
