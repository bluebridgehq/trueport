// Talks to the Verbatim contract on Stellar's test network.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { Account, Address, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk'

const HERE = new URL('../deployment.json', import.meta.url)
const ACCOUNT = new URL('../.account', import.meta.url)
export const server = new rpc.Server(process.env.STELLAR_RPC ?? 'https://soroban-testnet.stellar.org')
export const live = existsSync(HERE) ? JSON.parse(readFileSync(HERE)) : {}
export const record = (facts) => writeFileSync(HERE, JSON.stringify(Object.assign(live, facts), null, 2) + '\n')
export const explorer = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`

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

let me
/// The account that pays: STELLAR_SECRET, or a name known to the Stellar CLI, or a new test account.
export async function payer() {
  if (me) return me
  if (process.env.STELLAR_SECRET) return (me = Keypair.fromSecret(process.env.STELLAR_SECRET))
  if (process.env.STELLAR_ACCOUNT) {
    const secret = execFileSync('stellar', ['keys', 'secret', process.env.STELLAR_ACCOUNT], { encoding: 'utf8' })
    return (me = Keypair.fromSecret(secret.trim()))
  }
  if (existsSync(ACCOUNT)) return (me = Keypair.fromSecret(readFileSync(ACCOUNT, 'utf8').trim()))
  const fresh = Keypair.random()
  const r = await fetch('https://friendbot.stellar.org/?addr=' + fresh.publicKey(), { signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error(`Stellar's test faucet answered ${r.status}`)
  writeFileSync(ACCOUNT, fresh.secret() + '\n', { mode: 0o600 })
  console.log(`Made a free test account, kept in .account: ${fresh.publicKey()}`)
  return (me = fresh)
}

// Asking is free, so it does not matter who asks.
const ANYONE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'

const build = (account, operation) =>
  new TransactionBuilder(account, { fee: '1000000', networkPassphrase: Networks.TESTNET }).addOperation(operation).setTimeout(120).build()

function refused(problem) {
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(problem)?.[1] ?? 0)
  const limit = /ExceededLimit|exceeds|Budget/.test(problem) ? "it needs more than one Stellar transaction may use" : null
  return Object.assign(new Error(code ? REASONS[code] : (limit ?? REASONS[0])), { code, detail: problem })
}

async function simulate(operation, account) {
  const s = await server.simulateTransaction(build(account, operation))
  if (rpc.Api.isSimulationError(s)) throw refused(s.error)
  return s
}

/// Asks the contract something. Nothing is paid and nothing is saved.
export async function ask(fn, ...args) {
  const s = await simulate(new Contract(live.contract).call(fn, ...args), new Account(ANYONE, '0'))
  return scValToNative(s.result.retval)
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

// Another program may be using the same account, in which case Stellar asks us to come back later.
async function offer(operation, key) {
  for (let attempt = 0; attempt < 15; attempt++) {
    const tx = build(await server.getAccount(key.publicKey()), operation)
    const s = await server.simulateTransaction(tx)
    if (rpc.Api.isSimulationError(s)) throw refused(s.error)
    const ready = rpc.assembleTransaction(tx, s).build()
    ready.sign(key)
    const sent = await server.sendTransaction(ready)
    if (sent.status === 'PENDING') return { hash: sent.hash, used: s.transactionData.build().resources }
    const reason = sent.errorResult?.result?.type ?? sent.status
    if (sent.status !== 'TRY_AGAIN_LATER' && !/BadSeq/i.test(reason)) throw new Error(`Stellar did not take the transaction: ${reason}`)
    await new Promise((done) => setTimeout(done, 2000 + Math.random() * 1500))
  }
  throw new Error('Stellar is busy, please try again')
}

async function deliver(operation) {
  const { hash, used } = await offer(operation, await payer())
  const r = await server.pollTransaction(hash, { attempts: 60, sleepStrategy: () => 1000 })
  if (r.status !== 'SUCCESS') throw new Error(`Stellar transaction ${hash}: ${r.status}`)
  return {
    hash,
    ledger: r.ledger,
    value: r.returnValue && scValToNative(r.returnValue),
    cpu: Number(used.instructions),
    fee: Number(r.resultXdr.feeCharged) / 1e7,
  }
}

let line = Promise.resolve()
/// Sends one operation and waits for it. One at a time, because a Stellar account may only have one waiting.
export function submit(operation) {
  const job = line.then(() => deliver(operation))
  line = job.catch(() => {})
  return job
}

export const send = (fn, ...args) => submit(new Contract(live.contract).call(fn, ...args))
