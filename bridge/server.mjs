// Lets MetaMask, Foundry and other Ethereum tools use the Verbatim contract on Stellar.
//
// It speaks Ethereum's own protocol on one side and Stellar's on the other. It holds no user keys: a
// signed transaction goes to the contract untouched, and the contract itself checks who signed it.
import http from 'node:http'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { Transaction, getAddress, keccak256 } from 'ethers'
import { scValToNative } from '@stellar/stellar-sdk'
import { ask, bytes, hex, live, maybe, number, payer, send, server, symbol, who, word } from '../tools/stellar.mjs'

const PORT = Number(process.env.PORT ?? 8790)
const HOST = process.env.HOST ?? '127.0.0.1'
const HISTORY = new URL('./.history.jsonl', import.meta.url)
const NOBODY = '0x' + '0'.repeat(40)
const EMPTY = '0x' + '0'.repeat(64)
const NO_BLOOM = '0x' + '0'.repeat(512)
const MAX_GAS = 30_000_000
const TEST_XLM = 50n
const quantity = (n) => '0x' + BigInt(n).toString(16)

const known = new Map()
const byStellarHash = new Map()
const remember = (t) => (known.set(t.hash, t), t.stellar && byStellarHash.set(t.stellar, t.hash))
if (existsSync(HISTORY)) for (const l of readFileSync(HISTORY, 'utf8').split('\n').filter(Boolean)) remember(JSON.parse(l))

const problem = (message, code = -32000, data) => Object.assign(new Error(message), { rpc: code, data })
// Wallets recognise these sentences, so they match the ones Ethereum's software uses.
const PLAIN = { 2: 'invalid chain id for signer', 3: 'nonce too low', 4: 'insufficient funds for gas * price + value', 5: 'intrinsic gas too low' }
const translate = (e) => (e.rpc ? e : problem(PLAIN[e.code] ?? e.message))

async function run(c) {
  const args = [bytes(c.from ?? NOBODY), maybe(c.to), word(c.value ?? 0), bytes(c.input ?? c.data ?? '0x')]
  const r = await ask('view', ...args).catch((e) => Promise.reject(translate(e)))
  if (!r.ok) throw problem('execution reverted', 3, hex(r.output))
  return r
}

async function ledger(at) {
  const latest = await server.getLatestLedger()
  const n = at === undefined || /^(latest|pending|safe|finalized)$/.test(at) ? latest.sequence : Number(at)
  if (n > latest.sequence) return null
  const { ledgers } = await server.getLedgers({ startLedger: n, pagination: { limit: 1 } })
  return ledgers[0] ?? null
}

async function block(at) {
  const l = await ledger(at)
  if (!l) return null
  const transactions = [...known.values()].filter((t) => t.block === l.sequence).map((t) => t.hash)
  return {
    number: quantity(l.sequence), hash: '0x' + l.hash, parentHash: EMPTY, timestamp: quantity(l.ledgerCloseTime), gasLimit: quantity(MAX_GAS),
    gasUsed: '0x0', difficulty: '0x0', totalDifficulty: '0x0', nonce: '0x0000000000000000', miner: NOBODY, extraData: '0x', size: '0x0',
    logsBloom: NO_BLOOM, sha3Uncles: EMPTY, stateRoot: EMPTY, receiptsRoot: EMPTY, transactionsRoot: EMPTY, mixHash: EMPTY, transactions, uncles: [],
  }
}

function ethereumLog(topics, data, place) {
  const [kind, address, words] = topics.map(scValToNative)
  if (kind !== 'log') return null
  return { address: hex(address), topics: words.map(hex), data: hex(scValToNative(data)), removed: false, transactionIndex: '0x0', ...place }
}

async function deliver(raw, t) {
  const r = await send('execute', bytes(raw), await operator())
  const l = await ledger(r.ledger)
  const place = { blockNumber: quantity(r.ledger), blockHash: '0x' + l.hash, transactionHash: t.hash }
  const events = (await server.getTransaction(r.hash)).events.contractEventsXdr.flat()
  const logs = events.map((e) => ethereumLog(e.body.v0.topics, e.body.v0.data, place)).filter(Boolean)
  logs.forEach((log, i) => (log.logIndex = quantity(i)))
  return {
    ...t, waiting: false, stellar: r.hash, block: r.ledger, blockHash: place.blockHash, logs, ok: r.value.ok, gasUsed: Number(r.value.gas_used),
    signer: hex(r.value.from), created: r.value.created ? hex(r.value.created) : null,
  }
}

let mine
/// Where the contract sends any fee a user offers: the Ethereum address of the account that pays Stellar.
const operator = async () => (mine ??= bytes(hex(await ask('address_of', who((await payer()).publicKey())))))
const waitingFrom = (from) => [...known.values()].filter((t) => t.waiting && t.from === from).length
const nonceOf = async (a) => Number((await ask('account', bytes(a)))[1])

/// Transactions sent together can arrive in the wrong order, so one that is early waits a little for the others.
async function itsTurn(from, nonce) {
  for (let i = 0; i < 20; i++) {
    const next = await nonceOf(from)
    if (nonce <= next + waitingFrom(from)) return
    await new Promise((done) => setTimeout(done, 500))
  }
  throw problem('nonce too high')
}

async function accept([raw]) {
  let tx
  try {
    tx = Transaction.from(raw)
  } catch {
    throw problem('could not read the transaction', -32602)
  }
  const from = tx.from.toLowerCase()
  const hash = keccak256(raw)
  if (known.has(hash) && !known.get(hash).failed) return hash
  await itsTurn(from, tx.nonce)
  // Try it for free first, so a wallet hears about a mistake at once. That is not possible behind another one.
  if (!waitingFrom(from)) await ask('execute', bytes(raw), await operator()).catch((e) => Promise.reject(translate(e)))
  const t = {
    hash, waiting: true, from, to: tx.to?.toLowerCase() ?? null, nonce: tx.nonce, value: quantity(tx.value), gas: quantity(tx.gasLimit), input: tx.data,
    type: quantity(tx.type), gasPrice: quantity(tx.gasPrice ?? tx.maxFeePerGas ?? 0), r: tx.signature.r, s: tx.signature.s, v: quantity(tx.signature.v),
  }
  remember(t)
  deliver(raw, t).then(
    (done) => {
      remember(done)
      appendFileSync(HISTORY, JSON.stringify(done) + '\n')
      console.log(`${hash} from ${done.signer} ${done.ok ? 'done' : 'reverted'} on Stellar ${done.stellar}`)
    },
    (e) => {
      known.set(hash, { ...t, waiting: false, failed: e.message })
      console.log(`${hash} not delivered: ${e.message}`)
    },
  )
  return hash
}

async function logs([f]) {
  const latest = (await server.getLatestLedger()).sequence
  const at = (b, other) => (b === undefined ? other : /^0x/.test(b) ? Number(b) : b === 'earliest' ? 1 : latest)
  let [first, last] = [at(f.fromBlock, latest), Math.min(at(f.toBlock, latest), latest)]
  if (f.blockHash) throw problem('ask for logs by block number, not by hash', -32602)
  const { oldestLedger } = await server.getHealth()
  first = Math.max(first, oldestLedger)
  if (first > last) return []
  const addresses = f.address ? [f.address].flat().map((a) => a.toLowerCase()) : null
  const topics = (addresses ?? ['*']).slice(0, 5).map((a) => [symbol('log').toXDR('base64'), a === '*' ? '*' : bytes(a).toXDR('base64'), '*'])
  const found = []
  let cursor
  do {
    const range = cursor ? { cursor } : { startLedger: first, endLedger: last + 1 }
    const page = await server.getEvents({ ...range, filters: [{ type: 'contract', contractIds: [live.contract], topics }], limit: 1000 })
    found.push(...page.events)
    cursor = page.events.length === 1000 ? page.cursor : null
  } while (cursor && found.length < 10_000)
  const fits = (log) => (f.topics ?? []).every((want, i) => want === null || [want].flat().some((w) => w.toLowerCase() === log.topics[i]))
  return found
    .map((e, i) =>
      ethereumLog(e.topic, e.value, {
        blockNumber: quantity(e.ledger), blockHash: EMPTY, logIndex: quantity(i), transactionHash: byStellarHash.get(e.txHash) ?? '0x' + e.txHash,
      }),
    )
    .filter((log) => log && fits(log))
}

const given = new Map()
/// Test money, for the test network only: enough XLM to try things.
async function testMoney([address]) {
  const a = getAddress(address).toLowerCase()
  if (Date.now() - (given.get(a) ?? 0) < 3600_000) throw problem('This address already got test XLM in the last hour')
  given.set(a, Date.now())
  try {
    const r = await send('deposit', who((await payer()).publicKey()), who(live.xlm), bytes(a), number(TEST_XLM * 10_000_000n, 'i128'))
    return r.hash
  } catch (e) {
    given.delete(a)
    throw e
  }
}

const METHODS = {
  eth_chainId: () => quantity(live.chainId),
  net_version: () => String(live.chainId),
  net_listening: () => true,
  web3_clientVersion: () => 'verbatim/stellar-testnet',
  eth_syncing: () => false,
  eth_accounts: () => [],
  eth_gasPrice: () => '0x0',
  eth_maxPriorityFeePerGas: () => '0x0',
  eth_blockNumber: async () => quantity((await server.getLatestLedger()).sequence),
  eth_getBlockByNumber: ([at]) => block(at),
  eth_getBlockByHash: async ([h]) => block([...known.values()].find((t) => t.blockHash === h)?.block),
  eth_getBalance: async ([a]) => quantity(hex((await ask('account', bytes(a)))[0])),
  eth_getTransactionCount: async ([a, at]) => quantity((await nonceOf(a)) + (at === 'pending' ? waitingFrom(a.toLowerCase()) : 0)),
  eth_getCode: async ([a]) => hex(await ask('code', bytes(a))),
  eth_call: async ([c]) => hex((await run(c)).output),
  // Gas given back at the end still has to be there on the way, and a contract keeps 1/64 back from each call.
  eth_estimateGas: async ([c]) => quantity(Math.min(MAX_GAS, Math.ceil(Number((await run(c)).gas_used) * 1.4) + 5000)),
  eth_getLogs: logs,
  eth_sendRawTransaction: accept,
  eth_getTransactionByHash: ([h]) => {
    const t = known.get(h)
    if (!t || t.failed) return null
    const { hash, from, to, value, gas, input, type, gasPrice, r, s, v } = t
    const place = { blockNumber: t.block ? quantity(t.block) : null, blockHash: t.blockHash ?? null, transactionIndex: t.block ? '0x0' : null }
    return { hash, from, to, value, gas, input, type, gasPrice, r, s, v, nonce: quantity(t.nonce), chainId: quantity(live.chainId), ...place }
  },
  eth_getTransactionReceipt: ([h]) => {
    const t = known.get(h)
    if (!t?.block) return null
    return {
      transactionHash: h, transactionIndex: '0x0', blockHash: t.blockHash, blockNumber: quantity(t.block), from: t.signer, to: t.to, type: t.type,
      gasUsed: quantity(t.gasUsed), cumulativeGasUsed: quantity(t.gasUsed), effectiveGasPrice: t.gasPrice, contractAddress: t.created, logs: t.logs,
      logsBloom: NO_BLOOM, status: t.ok ? '0x1' : '0x0',
    }
  },
  /// Where a wallet's transaction ended up on Stellar.
  verbatim_transaction: ([h]) => {
    const t = known.get(h)
    return t ? { waiting: t.waiting, failed: t.failed, ok: t.ok, signer: t.signer, stellar: t.stellar } : null
  },
  verbatim_testMoney: testMoney,
}

async function answer(q) {
  const head = { jsonrpc: '2.0', id: q?.id ?? null }
  try {
    if (!Object.hasOwn(METHODS, q?.method)) throw problem(`the method ${q?.method} is not supported`, -32601)
    return { ...head, result: await METHODS[q.method](q.params ?? []) }
  } catch (e) {
    const { rpc: code = -32000, data } = e
    return { ...head, error: { code, message: String(e.message).slice(0, 300), ...(data && { data }) } }
  }
}

const FILES = { '/': ['wallet.html', 'text/html; charset=utf-8'], '/deployment.json': ['../deployment.json', 'application/json'] }
http
  .createServer((request, response) => {
    response.setHeader('access-control-allow-origin', '*')
    response.setHeader('access-control-allow-headers', 'content-type')
    if (request.method === 'OPTIONS') return response.end()
    if (request.method === 'GET') {
      const file = FILES[request.url.split('?')[0]]
      if (!file) return response.writeHead(404).end('Not found')
      response.setHeader('content-type', file[1])
      return response.end(readFileSync(new URL(file[0], import.meta.url)))
    }
    let body = ''
    request.on('data', (part) => {
      body += part
      if (body.length > 1_000_000) request.destroy()
    })
    request.on('end', async () => {
      response.setHeader('content-type', 'application/json')
      let q
      try {
        q = JSON.parse(body)
      } catch {
        return response.writeHead(400).end('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"not JSON"}}')
      }
      response.end(JSON.stringify(Array.isArray(q) ? await Promise.all(q.slice(0, 100).map(answer)) : await answer(q)))
    })
  })
  .listen(PORT, HOST, () => console.log(`Open http://localhost:${PORT}\nContract ${live.contract} on Stellar's test network`))
