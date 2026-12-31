// Answers the calls Ethereum tools make, by asking the Trueport contract on Stellar.
//
// It holds no user keys. A signed transaction goes to the contract untouched, and the contract itself
// checks who signed it.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { Transaction, getAddress, keccak256 } from 'ethers'
import { scValToNative } from '@stellar/stellar-sdk'
import { ask, bytes, courier, fill, hex, live, maybe, number, payer, reached, refill, send, server, symbol, who, word } from '../tools/stellar.mjs'
import { answers, compare, isAddress, original } from '../tools/bring.mjs'
import { checkPrice } from '../tools/price.mjs'
import { fitState, startFit, startsWork } from './fits.mjs'
import { allowed } from './limits.mjs'
import { huntSome, tradeCheck } from './check.mjs'
import { another, replayState, startReplay } from './replays.mjs'

const HISTORY = new URL('./.history.jsonl', import.meta.url)
const NOBODY = '0x' + '0'.repeat(40)
const EMPTY = '0x' + '0'.repeat(64)
const NO_BLOOM = '0x' + '0'.repeat(512)
const MAX_GAS = 30_000_000
const TEST_XLM = 50n
const GIFTS_AN_HOUR = 100
const LOANS_AN_HOUR = 30
const FOR_A_LOAN = 4 // new accounts of the test faucet, with just under 10,000 XLM each
const HOUR = 3600_000
const REMEMBERED = 5000
const quantity = (n) => '0x' + BigInt(n).toString(16)

const known = new Map()
const byStellarHash = new Map()
function remember(t) {
  known.set(t.hash, t)
  if (t.stellar) byStellarHash.set(t.stellar, t.hash)
  if (known.size <= REMEMBERED) return
  const [[oldest, { stellar }]] = known
  known.delete(oldest)
  byStellarHash.delete(stellar)
}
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
  reached(n)
  const { ledgers } = await server.getLedgers({ startLedger: n, pagination: { limit: 1 } })
  return ledgers[0] ?? null
}

async function block(at) {
  const l = await ledger(at)
  if (!l) return null
  const transactions = [...known.values()].filter((t) => t.block === l.sequence).map((t) => t.hash)
  return {
    number: quantity(l.sequence),
    hash: '0x' + l.hash,
    parentHash: EMPTY,
    timestamp: quantity(l.ledgerCloseTime),
    gasLimit: quantity(MAX_GAS),
    gasUsed: '0x0',
    difficulty: '0x0',
    totalDifficulty: '0x0',
    nonce: '0x0000000000000000',
    miner: NOBODY,
    extraData: '0x',
    size: '0x0',
    logsBloom: NO_BLOOM,
    sha3Uncles: EMPTY,
    stateRoot: EMPTY,
    receiptsRoot: EMPTY,
    transactionsRoot: EMPTY,
    mixHash: EMPTY,
    transactions,
    uncles: [],
  }
}

function ethereumLog(topics, data, place) {
  const [kind, address, words] = topics.map(scValToNative)
  if (kind !== 'log') return null
  return { address: hex(address), topics: words.map(hex), data: hex(scValToNative(data)), removed: false, transactionIndex: '0x0', ...place }
}

async function deliver(raw, t) {
  const r = await courier(t.from, 'execute', bytes(raw), await operator())
  // It has happened by now, so a question that fails after this must not make it look lost.
  const l = await ledger(r.ledger).catch(() => null)
  const place = { blockNumber: quantity(r.ledger), blockHash: l ? '0x' + l.hash : EMPTY, transactionHash: t.hash }
  const logs = r.events.map((e) => ethereumLog(e.body.v0.topics, e.body.v0.data, place)).filter(Boolean)
  logs.forEach((log, i) => (log.logIndex = quantity(i)))
  return {
    ...t,
    waiting: false,
    stellar: r.hash,
    block: r.ledger,
    blockHash: place.blockHash,
    logs,
    ok: r.value.ok,
    gasUsed: Number(r.value.gas_used),
    signer: hex(r.value.from),
    created: r.value.created ? hex(r.value.created) : null,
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
    hash,
    waiting: true,
    from,
    to: tx.to?.toLowerCase() ?? null,
    nonce: tx.nonce,
    value: quantity(tx.value),
    gas: quantity(tx.gasLimit),
    input: tx.data,
    type: quantity(tx.type),
    gasPrice: quantity(tx.gasPrice ?? tx.maxFeePerGas ?? 0),
    r: tx.signature.r,
    s: tx.signature.s,
    v: quantity(tx.signature.v),
  }
  remember(t)
  deliver(raw, t).then(
    (done) => {
      remember(done)
      appendFileSync(HISTORY, JSON.stringify(done) + '\n')
      console.log(`${hash} from ${done.signer} ${done.ok ? 'done' : 'reverted'} on Stellar ${done.stellar}`)
      if (done.to === live.uniswap.router) checkPrice()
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
  reached(last)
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
        blockNumber: quantity(e.ledger),
        blockHash: EMPTY,
        logIndex: quantity(i),
        transactionHash: byStellarHash.get(e.txHash) ?? '0x' + e.txHash,
      }),
    )
    .filter((log) => log && fits(log))
}

/// Test money, for the test network only. Each address gets it once an hour, and only so many of them do.
function gift(most, give) {
  const given = new Map()
  return async ([address]) => {
    const a = getAddress(address).toLowerCase()
    for (const [one, at] of given) if (Date.now() - at > HOUR) given.delete(one)
    if (given.has(a)) throw problem('This address already got test XLM in the last hour')
    if (given.size >= most) throw problem('A lot of people are trying this right now. Please come back in an hour')
    given.set(a, Date.now())
    try {
      return await give(a)
    } catch (e) {
      given.delete(a)
      throw e
    }
  }
}
/// Enough XLM to try things.
const testMoney = gift(GIFTS_AN_HOUR, async (a) => {
  await refill().catch((e) => console.log(`The faucet did not refill us: ${e.message}`))
  const r = await send('deposit', who((await payer()).publicKey()), who(live.xlm), bytes(a), number(TEST_XLM * 10_000_000n, 'i128'))
  return r.hash
})
/// Enough for a loan from Liquity, whose smallest one needs more than 20,000 XLM.
const loanMoney = gift(LOANS_AN_HOUR, async (a) => (await fill(a, FOR_A_LOAN)).map((r) => r.hash))

/// Asks the contract to run a signed transaction without saving it, and says what it thought of it.
async function attempt([raw]) {
  if (typeof raw !== 'string' || !/^0x([0-9a-f]{2})+$/i.test(raw)) return { accepted: false, code: 1 }
  try {
    const r = await ask('execute', bytes(raw), await operator())
    return { accepted: true, signer: hex(r.from) }
  } catch (e) {
    if (e.detail === undefined) throw e
    return { accepted: false, code: e.code }
  }
}

/// Whether what was put on Stellar is the contract that is on Ethereum, and what it says about itself.
async function checkCopy([there, here]) {
  if (![there, here].every((a) => typeof a === 'string' && isAddress(a))) throw problem('two addresses are needed', -32602)
  const [compared, says] = await Promise.all([compare(there, here), answers(there, here).catch(() => [])])
  return { ...compared, says }
}

const METHODS = {
  eth_chainId: () => quantity(live.chainId),
  net_version: () => String(live.chainId),
  net_listening: () => true,
  web3_clientVersion: () => 'trueport/stellar-testnet',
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
      transactionHash: h,
      transactionIndex: '0x0',
      blockHash: t.blockHash,
      blockNumber: quantity(t.block),
      from: t.signer,
      to: t.to,
      type: t.type,
      gasUsed: quantity(t.gasUsed),
      cumulativeGasUsed: quantity(t.gasUsed),
      effectiveGasPrice: t.gasPrice,
      contractAddress: t.created,
      logs: t.logs,
      logsBloom: NO_BLOOM,
      status: t.ok ? '0x1' : '0x0',
    }
  },
  /// Where a wallet's transaction ended up on Stellar.
  trueport_transaction: ([h]) => {
    const t = known.get(h)
    return t ? { waiting: t.waiting, failed: t.failed, ok: t.ok, signer: t.signer, stellar: t.stellar, created: t.created } : null
  },
  trueport_testMoney: testMoney,
  trueport_loanMoney: loanMoney,
  /// Replays an Ethereum transaction on Stellar. The answer says how far it is, so ask again until it is done.
  trueport_replay: startReplay,
  trueport_replayState: replayState,
  trueport_recentTransaction: another,
  /// Runs a contract's latest Ethereum transactions on Stellar, to see whether it fits. Ask again until it is done.
  trueport_fit: startFit,
  trueport_fitState: fitState,
  /// Finds a contract on Ethereum and the bytes that create it here. Sending those is up to the person's wallet.
  trueport_original: ([address]) => original(String(address)),
  trueport_checkCopy: checkCopy,
  trueport_attempt: attempt,
  /// Tries one trade on a pool with the guard and on one without it, or a few random ones on either. Nothing is saved.
  trueport_tradeCheck: tradeCheck,
  trueport_hunt: huntSome,
}

export async function answer(q, visitor) {
  const head = { jsonrpc: '2.0', id: q?.id ?? null }
  try {
    if (!Object.hasOwn(METHODS, q?.method)) throw problem(`the method ${q?.method} is not supported`, -32601)
    const free = q.method === 'trueport_fit' && !startsWork(q.params ?? [])
    if (!allowed(visitor, free ? 'trueport_fitState' : q.method)) throw problem('That is a lot at once. Please wait a minute and try again', -32005)
    return { ...head, result: await METHODS[q.method](q.params ?? []) }
  } catch (e) {
    const { rpc: code = -32000, data } = e
    return { ...head, error: { code, message: String(e.message).slice(0, 300), ...(data && { data }) } }
  }
}
