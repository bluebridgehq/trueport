// Talks to the Verbatim contract on Stellar's test network.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'

const HERE = new URL('../deployment.json', import.meta.url)
const ACCOUNT = new URL('../.account', import.meta.url)
const NODE = process.env.STELLAR_RPC ?? 'https://soroban-testnet.stellar.org'
export const server = new rpc.Server(NODE, { allowHttp: NODE.startsWith('http://localhost') })
server.httpClient.defaults.timeout = 15000
export const live = existsSync(HERE) ? JSON.parse(readFileSync(HERE)) : {}
export const record = (facts) => writeFileSync(HERE, JSON.stringify(Object.assign(live, facts), null, 2) + '\n')
export const explorer = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// Stellar's node turns us away when it is busy, and its library may call that "Account not found", so we ask again
// underneath it, and after a dropped connection. That is safe even when sending, since a transaction only counts once.
const BUSY = /queue full|retry later|status code (429|50[234])/i
const CUT_OFF = /fetch failed|network|timeout|timed out|socket|ECONN|EAI_AGAIN/i
const post = server.httpClient.post.bind(server.httpClient)

// The public address is several nodes, and one can be a block or two behind. Once we know of something in a block, an
// answer from before that block is out of date, so we ask again.
let newest = 0
export const reached = (ledger) => {
  if (ledger > newest) newest = ledger
}
function outOfDate({ result, error }) {
  const at = result?.latestLedger ?? result?.sequence ?? /(?:latest ledger: |range: \d+ - )(\d+)/.exec(error?.message)?.[1]
  return Number(at) < newest
}

server.httpClient.post = async (...question) => {
  const sending = question[1]?.method === 'sendTransaction'
  for (let wait = 500, late = 0; ;) {
    const [answer, failure] = await post(...question).then(
      (r) => [r, r.data?.error],
      (e) => [null, e],
    )
    const cut = !answer && CUT_OFF.test(failure.message)
    if (answer && !sending && outOfDate(answer.data) && late++ < 20) await sleep(700)
    else if ((cut || BUSY.test(failure?.message)) && wait <= 8000) {
      await sleep(wait * (1 + Math.random()))
      wait *= 2
    } else if (answer) return answer
    else throw cut ? new Error("Stellar's test network is not answering, please try again") : failure
  }
}

// In the order of the contract's error numbers.
const REASONS = [
  'refused by the contract',
  'could not read the transaction',
  'signed for another network',
  'wrong transaction number (nonce)',
  'not enough balance',
  'not enough gas',
  'the fee offered makes no sense',
  'too big',
  'that amount cannot be moved',
]

export const hex = (bytes) => '0x' + Buffer.from(bytes).toString('hex')
export const bytes = (h) => xdr.ScVal.scvBytes(Buffer.from(h.slice(2), 'hex'))
export const word = (n) => bytes('0x' + BigInt(n).toString(16).padStart(64, '0'))
export const maybe = (h) => (h ? bytes(h) : xdr.ScVal.scvVoid())
export const who = (a) => Address.fromString(a).toScVal()
export const number = (n, type) => nativeToScVal(n, { type })
export const symbol = (s) => xdr.ScVal.scvSymbol(s)
export const list = (items) => xdr.ScVal.scvVec(items)
export const fields = (values) =>
  xdr.ScVal.scvMap(
    Object.keys(values)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: values[k] })),
  )

async function askFaucet(address) {
  const r = await fetch('https://friendbot.stellar.org/?addr=' + address, { signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error(`Stellar's test faucet answered ${r.status}`)
  const { hash } = await r.json()
  reached((await server.pollTransaction(hash, { attempts: 30, sleepStrategy: () => 1000 })).ledger)
}

// Remembers the answer, but not a failure.
function once(work) {
  let answer
  return () =>
    (answer ??= work().catch((e) => {
      answer = null
      throw e
    }))
}

/// The account that pays: STELLAR_SECRET, or a name known to the Stellar CLI, or a new test account.
export const payer = once(async () => {
  if (process.env.STELLAR_SECRET) return Keypair.fromSecret(process.env.STELLAR_SECRET)
  if (process.env.STELLAR_ACCOUNT) {
    const secret = execFileSync('stellar', ['keys', 'secret', process.env.STELLAR_ACCOUNT], { encoding: 'utf8' })
    return Keypair.fromSecret(secret.trim())
  }
  if (existsSync(ACCOUNT)) return Keypair.fromSecret(readFileSync(ACCOUNT, 'utf8').trim())
  const fresh = Keypair.random()
  await askFaucet(fresh.publicKey())
  writeFileSync(ACCOUNT, fresh.secret() + '\n', { mode: 0o600 })
  console.log(`Made a free test account, kept in .account: ${fresh.publicKey()}`)
  return fresh
})

// Asking is free, so it does not matter who asks.
const ANYONE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'

const build = (account, operation) =>
  new TransactionBuilder(account, { fee: '1000000', networkPassphrase: Networks.TESTNET }).addOperation(operation).setTimeout(120).build()

function refused(problem) {
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(problem)?.[1] ?? 0)
  const big = !code && /ExceededLimit|exceeds|Budget/.test(problem)
  return Object.assign(new Error(big ? 'it needs more than one Stellar transaction may use' : REASONS[code]), { code, why: big && 'big', detail: problem })
}

async function simulate(operation, account) {
  const s = await server.simulateTransaction(build(account, operation))
  if (rpc.Api.isSimulationError(s)) throw refused(s.error)
  return s
}

/// Asks a contract something. Nothing is paid and nothing is saved.
export async function askContract(contract, fn, ...args) {
  const s = await simulate(new Contract(contract).call(fn, ...args), new Account(ANYONE, '0'))
  return scValToNative(s.result.retval)
}
export const ask = (fn, ...args) => askContract(live.contract, fn, ...args)

/// Everything a call would read or write on Stellar.
export async function touches(fn, ...args) {
  const s = await simulate(new Contract(live.contract).call(fn, ...args), new Account(ANYONE, '0'))
  return [...s.transactionData.getReadOnly(), ...s.transactionData.getReadWrite()]
}

export async function codeIsStored(hash) {
  const key = list([xdr.ScVal.scvSymbol('Code'), bytes(hash)])
  return server.getContractData(live.contract, key, rpc.Durability.Persistent).then(
    () => true,
    (e) => {
      if (e.code === 404) return false
      throw e
    },
  )
}

// Another program may be using the same account, in which case Stellar asks us to come back later. It says the same about
// a transaction that already went in, when only the answer to it got lost, so we look for that one before making another.
async function offer(operation, key) {
  let last
  for (let attempt = 0; attempt < 15; attempt++) {
    const account = await server.getAccount(key.publicKey())
    if (last && BigInt(account.sequenceNumber()) >= last.turn) {
      await sleep(3000)
      if ((await server.getTransaction(last.hash)).status !== 'NOT_FOUND') return last
    }
    const tx = build(account, operation)
    const s = await server.simulateTransaction(tx)
    if (rpc.Api.isSimulationError(s)) throw refused(s.error)
    const ready = rpc.assembleTransaction(tx, s).build()
    ready.sign(key)
    const sent = await server.sendTransaction(ready)
    last = { hash: sent.hash, turn: BigInt(ready.sequence), used: s.transactionData.build().resources }
    if (sent.status === 'PENDING' || sent.status === 'DUPLICATE') return last
    const reason = sent.errorResult?.result?.type ?? sent.status
    if (sent.status !== 'TRY_AGAIN_LATER' && !/BadSeq/i.test(reason)) throw new Error(`Stellar did not take the transaction: ${reason}`)
    await sleep(2000 + Math.random() * 1500)
  }
  throw new Error('Stellar is busy, please try again')
}

/// Waits for the result. Null means it was lost for good, because another program used the account's turn.
async function outcome({ hash, turn }, key) {
  let lost = false
  for (let i = 1; i < 90; i++) {
    const r = await server.getTransaction(hash)
    if (r.status !== 'NOT_FOUND') return r
    if (lost) return null
    await sleep(1000)
    if (i % 10 === 0) {
      lost = BigInt((await server.getAccount(key.publicKey())).sequenceNumber()) >= turn
      if (lost) await sleep(3000)
    }
  }
  return { status: 'NOT_FOUND' }
}

// An app may touch more once the clock has moved since the trial run. Uniswap does, right after someone else's trade.
// Stellar then stops it and changes nothing, so it is safe to try again.
async function deliver(operation, key) {
  let sent, r
  for (let failed = 0; ;) {
    sent = await offer(operation, key)
    r = await outcome(sent, key)
    if (r?.status === 'SUCCESS') break
    if (r?.status === 'NOT_FOUND' || (r && ++failed === 5)) throw new Error(`Stellar transaction ${sent.hash}: ${r.status}`)
  }
  const { hash, used } = sent
  reached(r.ledger)
  return {
    hash,
    ledger: r.ledger,
    events: r.events.contractEventsXdr.flat(),
    value: r.returnValue && scValToNative(r.returnValue),
    cpu: Number(used.instructions),
    fee: Number(r.resultXdr.feeCharged) / 1e7,
  }
}

// A Stellar account may only have one transaction waiting, so each account sends its own one at a time.
function line(account) {
  let last = Promise.resolve()
  const join = (operation) => {
    join.waiting++
    const job = last.then(async () => deliver(operation, await account())).finally(() => join.waiting--)
    last = job.catch(() => {})
    return job
  }
  join.waiting = 0
  return join
}

/// Sends one operation from the paying account and waits for it.
export const submit = line(payer)
const call = (fn, args) => new Contract(live.contract).call(fn, ...args)
export const send = (fn, ...args) => submit(call(fn, args))

/// Sends operations that do not involve a contract, such as an ordinary Stellar payment.
export async function classic(key, ...operations) {
  const tx = new TransactionBuilder(await server.getAccount(key.publicKey()), { fee: '10000', networkPassphrase: Networks.TESTNET })
  operations.forEach((o) => tx.addOperation(o))
  return (await finish(tx.setTimeout(120).build(), key)).hash
}

async function finish(ready, key) {
  ready.sign(key)
  const { hash } = await server.sendTransaction(ready)
  const r = await server.pollTransaction(hash, { attempts: 60, sleepStrategy: () => 1000 })
  if (r.status !== 'SUCCESS') throw new Error(`Stellar transaction ${hash}: ${r.status}`)
  reached(r.ledger)
  return { hash, fee: Number(r.resultXdr.feeCharged) / 1e7 }
}

/// Pays for Stellar to keep these entries for this many ledgers.
export async function extend(keys, ledgers) {
  const key = await payer()
  const tx = new TransactionBuilder(await server.getAccount(key.publicKey()), { fee: '1000000', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.extendFootprintTtl({ extendTo: ledgers }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
    .setTimeout(120)
  return finish(await server.prepareTransaction(tx.build()), key)
}

/// Tops one of our accounts up when it runs low, with an account the test faucet fills and we empty.
export async function refill(account = payer, low = 3000n) {
  const destination = (await account()).publicKey()
  if ((await server.getAccountEntry(destination)).balance > low * 10_000_000n) return false
  const extra = Keypair.random()
  await askFaucet(extra.publicKey())
  await classic(extra, Operation.accountMerge({ destination }))
  return true
}

// Extra accounts worked out from the paying one, so people do not wait for each other.
const helper = (n) =>
  once(async () => {
    const seed = createHash('sha256')
      .update((await payer()).rawSecretKey())
      .update(`helper ${n}`)
      .digest()
    const key = Keypair.fromRawEd25519Seed(seed)
    await server.getAccount(key.publicKey()).catch((e) => {
      if (!/not found/i.test(e.message)) throw e
      return askFaucet(key.publicKey())
    })
    return key
  })
const helpers = Array.from({ length: 9 }, (_, i) => helper(i + 1))
const workers = helpers.slice(0, 4).map(line)
const couriers = helpers.slice(4, 8).map(line)

/// An account of its own for keeping the pool at the real price, so nobody waits for that.
export const keeper = helpers[8]
export const keep = (
  (join) =>
  (fn, ...args) =>
    join(call(fn, args))
)(line(keeper))

/// The same as `send`, from whichever extra account is least busy.
export const work = (fn, ...args) => workers.reduce((a, b) => (b.waiting < a.waiting ? b : a))(call(fn, args))
/// Delivers what an Ethereum address signed. One address always gets the same account, so its transactions stay in order.
export const courier = (address, fn, ...args) => couriers[Number(BigInt(address) % 4n)](call(fn, args))

/// Makes sure every account that pays exists and has enough.
export async function refillAll() {
  for (const account of [payer, ...helpers]) await refill(account)
}
