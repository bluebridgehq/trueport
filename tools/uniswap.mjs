// The original Uniswap V2, on Stellar.
//   node tools/uniswap.mjs setup         creates it from the transactions that created it on Ethereum
//   node tools/uniswap.mjs swap [XLM]    trades XLM for Stellar USDC through it
//   node tools/uniswap.mjs add [XLM]     puts more XLM and USDC in the pool, so that one trade moves the price less
//   node tools/uniswap.mjs price         brings the pool back to the real price
import { formatUnits, parseEther } from 'ethers'
import { Asset, Networks, Operation } from '@stellar/stellar-sdk'
import { ORIGINAL, USDC, XLM_PRICE, act, app, read, sameCode, soon } from './app.mjs'
import { ask as ethereum } from './ethereum.mjs'
import { buy, keepPrice } from './price.mjs'
import { ask, bytes, classic, explorer, fill, hex, live, number, payer, record, refill, send, server, who } from './stellar.mjs'

const PRICES = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63'
const POOL_XLM = 2000

const key = await payer()
const mine = hex(await ask('address_of', who(key.publicKey())))
const short = (n, unit = 7) => Number(formatUnits(n, unit)).toLocaleString('en', { maximumFractionDigits: 4 })

async function tell(what, ...call) {
  const r = await act(send, key, what, ...call)
  console.log(`${what}\n   ${explorer(r.hash)}  (${(r.cpu / 4e6).toFixed(1)}% of Stellar's limit, ${r.fee.toFixed(4)} XLM)`)
  return r
}
const use = (what, to, value, name, ...args) => tell(what, to, value, app.encodeFunctionData(name, args))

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
  const { tx } = ORIGINAL[name]
  const { input } = await original(tx)
  const r = await tell(`Created ${name} from Ethereum transaction ${tx.slice(0, 10)}…`, null, 0, change(input))
  return { address: hex(r.value.created), tx: r.hash }
}

async function setup() {
  const weth = await create('weth')
  const factory = await create('factory', (input) => input.slice(0, -40) + mine.slice(2))
  const router = await create('router', (input) => input.slice(0, -128) + factory.address.slice(2).padStart(64, '0') + weth.address.slice(2).padStart(64, '0'))
  const ours = { weth: weth.address, factory: factory.address, router: router.address }
  for (const name in ours)
    console.log(
      `   ${name}: all ${await sameCode(name, ours)} bytes are the same as on Ethereum${name === 'router' ? ', apart from the two addresses given at creation' : ''}`,
    )

  const usdc = USDC.contractId(Networks.TESTNET)
  const token = hex((await send('link_token', who(usdc))).value)
  const feed = hex((await send('link_feed', who(PRICES), XLM_PRICE)).value)
  const price = (await read(feed, 'latestRoundData')).answer
  console.log(`Stellar's live price feed, read the way Chainlink is read: 1 XLM = $${formatUnits(price, 8)}`)

  // The pool opens at the live price. The test USDC comes from Stellar's own test exchange.
  const dollars = (BigInt(POOL_XLM) * price) / 10n
  const bought = await classic(
    key,
    Operation.changeTrust({ asset: USDC }),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: '1500',
      destination: key.publicKey(),
      destAsset: USDC,
      destAmount: formatUnits(dollars, 7),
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
    uniswap: { ...ours, pair, created: { weth: weth.tx, factory: factory.tx, router: router.tx, pool: pool.hash } },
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
  if (!trusts?.balanceEntry) await classic(key, Operation.changeTrust({ asset: USDC }))
  await use(`Sent the ${short(got)} USDC out to ${key.publicKey().slice(0, 6)}…, as ordinary Stellar USDC`, usdc.ethereum, 0, 'withdraw', key.publicKey(), got)
}

async function add(xlm = '20000') {
  const { uniswap, usdc } = live
  while (await keepPrice());
  const [has, dollars] = await read(uniswap.pair, 'getReserves')
  const coins = parseEther(xlm)
  // A little more than its share, because someone may trade in between. What is left stays ours.
  const share = (coins * dollars * 102n) / (has * 100n)
  const price = Number(dollars) / 1e7 / (Number(has) / 1e18)
  while (await refill(payer, BigInt(Math.ceil((2 * Number(share)) / 1e7 / price)) + 1000n));
  console.log(`Bought ${short(share)} test USDC\n   ${explorer(await buy(key, share, price))}`)
  await fill(mine, Math.ceil(Number(xlm) / 9_990))
  await send('deposit', who(key.publicKey()), who(usdc.stellar), bytes(mine), number(share, 'i128'))
  await use('Approved the router', usdc.ethereum, 0, 'approve', uniswap.router, share)
  const least = [(share * 95n) / 100n, (coins * 95n) / 100n]
  await use(`Put ${xlm} XLM in the pool, and as much USDC`, uniswap.router, coins, 'addLiquidityETH', usdc.ethereum, share, ...least, mine, soon())
}

const [command, amount] = process.argv.slice(2)
if (command === 'setup') await setup()
else if (command === 'swap') await swap(amount)
else if (command === 'add') await add(amount)
else if (command === 'price') console.log((await keepPrice()) ?? 'The pool already has the real price')
else console.log('Use: node tools/uniswap.mjs setup, or swap 10, or add 20000, or price')
