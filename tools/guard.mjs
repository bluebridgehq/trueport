// Puts the second opinion on Stellar's test network, with three pools to try it on: Comet's real code as it was when it
// was robbed in August 2026, the same version with the guard added, and the version its authors fixed. Needs guard/comet/build.sh first.
//
//   node tools/guard.mjs
import { existsSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { Address, Asset, Contract, Keypair, Operation, hash, rpc } from '@stellar/stellar-sdk'
import { USDC, act } from './app.mjs'
import { compare, original } from './bring.mjs'
import { bytes, classic, explorer, hex, list, live, number, payer, record, send, server, submit, who } from './stellar.mjs'

const FACTORY = '0x9424B1412450D0f8Fc2255FAf6046b98213B76Bd' // Balancer's, on Ethereum
const COMET = '8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36' // Comet's code on Stellar's real network
const ONE = 10_000_000n
const file = (path) => new URL(`../guard/${path}`, import.meta.url)

function built(name) {
  const wasm = file(`target/comet/${name}.wasm`)
  if (!existsSync(wasm)) throw new Error('run guard/comet/build.sh first')
  return readFileSync(wasm)
}

const key = await payer()
const me = who(key.publicKey())
const facts = (live.guard ??= { made: {} })
async function step(name, work) {
  if (facts.made[name]) return
  const { hash, ...more } = await work()
  Object.assign(facts, more)
  facts.made[name] = hash
  record({ guard: facts })
  console.log(`${name}: ${explorer(hash)}`)
}
async function create(wasm, ...constructorArgs) {
  await submit(Operation.uploadContractWasm({ wasm }))
  const address = Address.fromString(key.publicKey())
  return submit(Operation.createCustomContract({ address, wasmHash: hash(wasm), salt: randomBytes(32), constructorArgs }))
}
const ask = (contract, fn, ...args) => submit(new Contract(contract).call(fn, ...args))

await step('factory', async () => {
  const { creation } = await original(FACTORY)
  const r = await act(send, key, 'factory', null, 0, creation)
  return { hash: r.hash, factory: hex(r.value.created) }
})
const same = await compare(FACTORY, facts.factory)
if (!same.same) throw new Error("the factory is not Balancer's code")

await step('original', async () => {
  const code = readFileSync(file('SecondOpinion.hex'), 'utf8').trim()
  const r = await act(send, key, 'original', null, 0, code + facts.factory.slice(2).padStart(64, '0'))
  return { hash: r.hash, original: hex(r.value.created) }
})
await step('guard', async () => {
  const wasm = readFileSync(file('target/wasm32v1-none/release/guard.wasm'))
  const r = await create(wasm, who(live.contract), bytes(facts.original))
  return { hash: r.hash, contract: r.value }
})

const xlm = Asset.native()
const [XLM, DOLLARS] = [live.xlm, live.usdc.stellar]
const open = (pool) =>
  // Four fifths XLM and one fifth USDC, with a fee of 0.3%: the shape of the pool that was robbed.
  ask(
    pool,
    'init',
    me,
    list([who(XLM), who(DOLLARS)]),
    list([number(8_000_000n, 'i128'), number(2_000_000n, 'i128')]),
    list([number(800n * ONE, 'i128'), number(40n * ONE, 'i128')]),
    number(30_000n, 'i128'),
  )
await step('dollars', async () => ({
  hash: await classic(
    key,
    Operation.changeTrust({ asset: USDC }),
    Operation.pathPaymentStrictReceive({ sendAsset: xlm, sendMax: '200', destination: key.publicKey(), destAsset: USDC, destAmount: '125' }),
  ),
}))
// Somebody with enough of both tokens to try trades as. Trying is free and signs nothing, so its key is not kept.
await step('trader', async () => {
  const trader = Keypair.random()
  await fetch('https://friendbot.stellar.org/?addr=' + trader.publicKey())
  const hash = await classic(
    trader,
    Operation.changeTrust({ asset: USDC }),
    Operation.pathPaymentStrictReceive({ sendAsset: xlm, sendMax: '200', destination: trader.publicKey(), destAsset: USDC, destAmount: '60' }),
  )
  return { hash, trader: trader.publicKey() }
})
await step('plain', async () => {
  const real = new rpc.Server('https://mainnet.sorobanrpc.com')
  const wasm = Buffer.from(await real.getContractWasmByHash(Buffer.from(COMET, 'hex')))
  if (Buffer.from(hash(wasm)).toString('hex') !== COMET) throw new Error("that is not Comet's code")
  const r = await create(wasm)
  return { hash: r.hash, plain: r.value }
})
await step('plain opened', () => open(facts.plain).then(({ hash }) => ({ hash })))
await step('guarded', async () => {
  const r = await create(built('guarded'))
  return { hash: r.hash, guarded: r.value }
})
await step('guarded opened', () => open(facts.guarded).then(({ hash }) => ({ hash })))
await step('guard named', () => ask(facts.guarded, 'set_guard', who(facts.contract)).then(({ hash }) => ({ hash })))
await step('fixed', async () => {
  const r = await create(built('fixed'))
  return { hash: r.hash, fixed: r.value }
})
await step('fixed opened', () => open(facts.fixed).then(({ hash }) => ({ hash })))
console.log(facts)
