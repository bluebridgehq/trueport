// The original Uniswap V2, on Stellar.
//   node tools/uniswap.mjs setup         creates it from the transactions that created it on Ethereum
//   node tools/uniswap.mjs swap [XLM]    trades XLM for Stellar USDC through it
import { Interface, formatEther, formatUnits, parseEther } from 'ethers'
import { Asset, Networks, Operation, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { ask as ethereum } from './ethereum.mjs'
import { ask, bytes, explorer, hex, live, maybe, number, payer, record, send, server, who, word } from './stellar.mjs'

const ORIGINAL = {
  weth: ['0xb95343413e459a0f97461812111254163ae53467855c0d73e0f1e7c5b8442fa3', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'],
  factory: ['0xc31d7e7e85cab1d38ce1b8ac17e821ccd47dbde00f9d57f2bd8613bff9428396', '0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f'],
  router: ['0x4fc1580e7f66c58b7c26881cce0aab9c3509afe6e507527f30566fbf8039bcd0', '0x7a250d5630b4cf539739df2c5dacb4c659f2488d'],
}
const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5')
const PRICES = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63'
const POOL_XLM = 2000
const app = new Interface([
  'function getPair(address, address) view returns (address)',
  'function getReserves() view returns (uint112, uint112, uint32)',
  'function balanceOf(address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'function latestRoundData() view returns (uint80, int256 answer, uint256, uint256, uint80)',
  'function getAmountsOut(uint256, address[]) view returns (uint256[] amounts)',
  'function addLiquidityETH(address, uint256, uint256, uint256, address, uint256) payable returns (uint256, uint256, uint256)',
  'function swapExactETHForTokens(uint256, address[], address, uint256) payable returns (uint256[] amounts)',
  'function withdraw(string, uint256)',
])

const key = await payer()
const mine = hex(await ask('address_of', who(key.publicKey())))
const soon = () => Math.floor(Date.now() / 1000) + 1200
const short = (n, unit = 7) => Number(formatUnits(n, unit)).toLocaleString('en', { maximumFractionDigits: 4 })
const same = (a, b) => a.toLowerCase() === b.toLowerCase()

async function read(to, name, ...args) {
  const r = await ask('view', bytes(mine), maybe(to), word(0), bytes(app.encodeFunctionData(name, args)))
  if (!r.ok) throw new Error(`${name} was refused by the Ethereum contract`)
  return app.decodeFunctionResult(name, hex(r.output))
}

async function act(what, to, value, data) {
  const r = await send('call', who(key.publicKey()), maybe(to), word(value), bytes(data))
  if (!r.value.ok) throw new Error(`${what}: refused by the Ethereum contract (${hex(r.value.output)})`)
  console.log(`${what}\n   ${explorer(r.hash)}  (${(r.cpu / 4e6).toFixed(1)}% of Stellar's limit, ${r.fee.toFixed(4)} XLM)`)
  return r
}
const use = (what, to, value, name, ...args) => act(what, to, value, app.encodeFunctionData(name, args))

// Some of the free nodes do not keep old transactions, so an empty answer is worth another try.
async function original(tx) {
  for (let i = 0; i < 12; i++) {
    const t = await ethereum('eth_getTransactionByHash', tx)
    if (t) return t
    await new Promise((done) => setTimeout(done, 700))
  }
  throw new Error(`The Ethereum node does not have transaction ${tx}`)
}

async function create(name, change = (input) => input) {
  const [tx, home] = ORIGINAL[name]
  const { input } = await original(tx)
  const r = await act(`Created ${name} from Ethereum transaction ${tx.slice(0, 10)}…`, null, 0, change(input))
  return { address: hex(r.value.created), tx: r.hash, home }
}

// Each contract must hold the same code as on Ethereum. The router also carries the addresses it was
// created with, so those two are swapped for ours before comparing.
async function compare(name, { address, home }, swaps = []) {
  let theirs = await ethereum('eth_getCode', home, 'latest')
  for (const [from, to] of swaps) theirs = theirs.replaceAll(from.slice(2).toLowerCase(), to.slice(2).toLowerCase())
  const ours = hex(await ask('code', bytes(address)))
  if (!same(ours, theirs)) throw new Error(`${name} is not the same code as on Ethereum`)
  console.log(`   ${name}: all ${ours.length / 2 - 1} bytes are the same as on Ethereum${swaps.length ? ', apart from the two addresses given at creation' : ''}`)
}

async function classic(...operations) {
  const tx = new TransactionBuilder(await server.getAccount(key.publicKey()), { fee: '10000', networkPassphrase: Networks.TESTNET })
  operations.forEach((o) => tx.addOperation(o))
  const ready = tx.setTimeout(120).build()
  ready.sign(key)
  const sent = await server.sendTransaction(ready)
  const r = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 })
  if (r.status !== 'SUCCESS') throw new Error(`Stellar transaction ${sent.hash}: ${r.status}`)
  return sent.hash
}

async function setup() {
  const weth = await create('weth')
  const factory = await create('factory', (input) => input.slice(0, -40) + mine.slice(2))
  const router = await create('router', (input) => input.slice(0, -128) + factory.address.slice(2).padStart(64, '0') + weth.address.slice(2).padStart(64, '0'))
  await compare('weth', weth)
  await compare('factory', factory)
  await compare('router', router, [
    [factory.home, factory.address],
    [weth.home, weth.address],
  ])

  const usdc = USDC.contractId(Networks.TESTNET)
  const token = hex((await send('link_token', who(usdc))).value)
  const xlmPrice = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])
  const feed = hex((await send('link_feed', who(PRICES), xlmPrice)).value)
  const price = (await read(feed, 'latestRoundData')).answer
  console.log(`Stellar's live price feed, read the way Chainlink is read: 1 XLM = $${formatUnits(price, 8)}`)

  // The pool opens at the live price. The test USDC comes from Stellar's own test exchange.
  const dollars = (BigInt(POOL_XLM) * price) / 10n
  const bought = await classic(
    Operation.changeTrust({ asset: USDC }),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(), sendMax: '1500', destination: key.publicKey(), destAsset: USDC, destAmount: formatUnits(dollars, 7),
    }),
  )
  console.log(`Got ${short(dollars)} test USDC\n   ${explorer(bought)}`)
  await send('deposit', who(key.publicKey()), who(live.xlm), bytes(mine), number(BigInt(POOL_XLM + 500) * 10_000_000n, 'i128'))
  await send('deposit', who(key.publicKey()), who(usdc), bytes(mine), number(dollars, 'i128'))
  await use('Approved the router', token, 0, 'approve', router.address, dollars)
  const pool = await use('Opened the XLM and USDC pool', router.address, parseEther(String(POOL_XLM)), 'addLiquidityETH', token, dollars, 0, 0, mine, soon())
  const [pair] = await read(factory.address, 'getPair', weth.address, token)
  record({
    usdc: { stellar: usdc, ethereum: token },
    xlmPriceFeed: { stellar: PRICES, ethereum: feed },
    uniswap: { weth: weth.address, factory: factory.address, router: router.address, pair, created: { weth: weth.tx, factory: factory.tx, router: router.tx, pool: pool.hash } },
  })
}

async function swap(xlm = '10') {
  const { uniswap, usdc } = live
  const [spend, path] = [parseEther(xlm), [uniswap.weth, usdc.ethereum]]
  const dollars = async () => (await read(usdc.ethereum, 'balanceOf', mine))[0]
  const { amounts } = await read(uniswap.router, 'getAmountsOut', spend, path)
  console.log(`Uniswap offers ${short(amounts[1])} USDC for ${xlm} XLM`)
  const missing = spend - BigInt(hex((await ask('account', bytes(mine)))[0]))
  if (missing > 0n) await send('deposit', who(key.publicKey()), who(live.xlm), bytes(mine), number(missing / 10n ** 11n + 1n, 'i128'))
  const before = await dollars()
  await use(`Swapped ${xlm} XLM`, uniswap.router, spend, 'swapExactETHForTokens', (amounts[1] * 99n) / 100n, path, mine, soon())
  const got = (await dollars()) - before
  console.log(`Received ${short(got)} USDC`)
  const trusts = await server.getAssetBalance?.(key.publicKey(), USDC, Networks.TESTNET).catch(() => null)
  if (!trusts?.balanceEntry) await classic(Operation.changeTrust({ asset: USDC }))
  await use(`Sent the ${short(got)} USDC out to ${key.publicKey().slice(0, 6)}…, as ordinary Stellar USDC`, usdc.ethereum, 0, 'withdraw', key.publicKey(), got)
}

const [command, amount] = process.argv.slice(2)
if (command === 'setup') await setup()
else if (command === 'swap') await swap(amount)
else console.log('Use: node tools/uniswap.mjs setup, or: node tools/uniswap.mjs swap 10')
