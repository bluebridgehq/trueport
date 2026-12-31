// The original Liquity, on Stellar. People lock XLM in it and borrow its dollar, LUSD.
//   node tools/liquity.mjs          shows every open loan
//   node tools/liquity.mjs setup    creates it from the bytes that created it on Ethereum, and joins it up like its authors did
//   node tools/liquity.mjs fund     opens our own loan, fills the safety pool, and lets people buy LUSD on Uniswap
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AbiCoder, Interface, formatEther, formatUnits, parseEther } from 'ethers'
import { Asset, Networks, Operation } from '@stellar/stellar-sdk'
import { USDC, act, app, soon } from './app.mjs'
import { compare, original } from './bring.mjs'
import { ask, bytes, classic, explorer, fill, hex, live, maybe, number, payer, record, refill, send, server, who, word } from './stellar.mjs'

/// Where each contract is on Ethereum, in the order they have to be created.
export const ON_ETHEREUM = {
  activePool: '0xDf9Eb223bAFBE5c5271415C75aeCD68C21fE3D7F',
  borrowerOperations: '0x24179CD81c9e782A4096035f7eC97fB8B783e007',
  troveManager: '0xA39739EF8b0231DbFA0DcdA07d7e29faAbCf4bb2',
  collSurplusPool: '0x3D32e8b97Ed5881324241Cf03b2DA5E2EBcE5521',
  communityIssuance: '0xD8c9D9071123a059C6E0A945cF0e0c82b508d816',
  defaultPool: '0x896a3F03176f05CFbb4f006BfCd8723F2B0D741C',
  hintHelpers: '0xE84251b93D9524E0d2e621Ba7dc7cb3579F997C0',
  lockupContractFactory: '0x2eBeF24dA09489218Ba2BECb01867F6DaAeDcD4B',
  lqtyStaking: '0x4f9Fbb3f1E99B56e0Fe2892e623Ed36A76Fc605d',
  priceFeed: '0x4c517D4e2C851CA76d7eC94B805269Df0f2201De',
  sortedTroves: '0x8FdD3fbFEb32b28fb73555518f8b361bCeA741A6',
  stabilityPool: '0x66017D22b0f8556afDd19FC67041899Eb65a21bb',
  gasPool: '0x9555b042F969E561855e5F28cB1230819149A8d9',
  lusdToken: '0x5f98805A4E8be255a32880FDeC7F6728C6568bA0',
  lqtyToken: '0x6DEA81C8171D0bA574754EF6F8b412F2Ed88c54D',
  tellor: '0xAd430500ECDa11E38C9bCB08a702274b94641112',
  multiTroveGetter: '0xFc92d0E9Fa35df17E3A6d9F40716ca2cE749922B',
}
// Which contracts each one is told about, once. After that nobody can change them.
const JOINED = {
  troveManager: 'borrowerOperations activePool defaultPool stabilityPool gasPool collSurplusPool priceFeed lusdToken sortedTroves lqtyToken lqtyStaking',
  borrowerOperations: 'troveManager activePool defaultPool stabilityPool gasPool collSurplusPool priceFeed sortedTroves lusdToken lqtyStaking',
  stabilityPool: 'borrowerOperations troveManager activePool lusdToken sortedTroves priceFeed communityIssuance',
  activePool: 'borrowerOperations troveManager stabilityPool defaultPool',
  defaultPool: 'troveManager activePool',
  collSurplusPool: 'borrowerOperations troveManager activePool',
  hintHelpers: 'sortedTroves troveManager',
  lqtyStaking: 'lqtyToken lusdToken troveManager borrowerOperations activePool',
  communityIssuance: 'lqtyToken stabilityPool',
  priceFeed: 'rounds tellor',
}
export const NOBODY = '0x' + '0'.repeat(40)
const HIGHEST_FEE = parseEther('0.05')
const MOST_LOANS = 1_000_000
const OUR_XLM = 120_000
const OUR_DEBT = 5_000
const SAFETY = 2_500
const POOL = 2_000

export const liquity = new Interface([
  'function setParams(uint256, address, address)',
  'function setLQTYTokenAddress(address)',
  'function remember()',
  'function openTrove(uint256, uint256, address, address) payable',
  'function addColl(address, address) payable',
  'function withdrawLUSD(uint256, uint256, address, address)',
  'function closeTrove()',
  'function liquidate(address)',
  'function provideToSP(uint256, address)',
  'function getCompoundedLUSDDeposit(address) view returns (uint256)',
  'function getEntireDebtAndColl(address) view returns (uint256 debt, uint256 coll, uint256, uint256)',
  'function findInsertPosition(uint256, address, address) view returns (address, address)',
  'function getMultipleSortedTroves(int256, uint256) view returns (tuple(address owner, uint256 debt, uint256 coll, uint256 stake, uint256, uint256)[] loans)',
  'function lastGoodPrice() view returns (uint256)',
])

/// Asks one of Liquity's contracts something, or anything else that speaks `kind`.
export async function see(name, asks, args = [], kind = liquity) {
  const r = await ask('view', bytes(NOBODY), maybe(live.liquity[name] ?? name), word(0), bytes(kind.encodeFunctionData(asks, args)))
  if (!r.ok) throw new Error(`Liquity refused ${asks}`)
  return kind.decodeFunctionResult(asks, hex(r.output))
}

/// What buys exactly this much LUSD with XLM on Uniswap, and the most it may cost.
export async function buying(amount, buyer) {
  const path = [live.uniswap.weth, live.usdc.ethereum, live.liquity.lusdToken]
  const { amounts } = await see(live.uniswap.router, 'getAmountsIn', [amount, path], app)
  return { to: live.uniswap.router, value: (amounts[0] * 103n) / 100n, data: app.encodeFunctionData('swapETHForExactTokens', [amount, path, buyer, soon()]) }
}

/// Liquity keeps loans in order of how well they are covered. Knowing the place beforehand keeps opening one cheap.
const placeFor = async (xlm, debt) => [...(await see('sortedTroves', 'findInsertPosition', [(xlm * 10n ** 20n) / debt, NOBODY, NOBODY]))]

/// What opens the smallest loan Liquity allows, with this much XLM locked. It owes 1,800, a fee of 9, and 200 set aside.
export async function opening(xlm) {
  const place = await placeFor(xlm, parseEther('2009'))
  const data = liquity.encodeFunctionData('openTrove', [HIGHEST_FEE, parseEther('1800'), ...place])
  return { to: live.liquity.borrowerOperations, value: xlm, data }
}

async function status() {
  const [[price], { loans }, [safety]] = await Promise.all([
    see(live.xlmPriceFeed.ethereum, 'latestRoundData', [], app).then((r) => [r.answer]),
    see('multiTroveGetter', 'getMultipleSortedTroves', [0, 50]),
    see('lusdToken', 'balanceOf', [live.liquity.stabilityPool], app),
  ])
  const dollars = Number(formatUnits(price, 8))
  const show = (n) => Number(formatEther(n)).toLocaleString('en', { maximumFractionDigits: 0 })
  console.log(`1 XLM = $${dollars}. The safety pool has ${show(safety)} LUSD`)
  for (const { owner, debt, coll } of loans)
    console.log(`${owner}  ${show(coll)} XLM for ${show(debt)} LUSD, covered ${Math.round((Number(coll) * dollars * 100) / Number(debt))}%`)
}

async function tell(what, to, value, data) {
  const r = await act(send, await payer(), what, to, value, data)
  console.log(`${what}\n   ${explorer(r.hash)}  (${(r.cpu / 4e6).toFixed(1)}% of Stellar's limit, ${r.fee.toFixed(4)} XLM)`)
  return r
}

// It goes on where it stopped, because every step is written down as soon as it is done.
async function setup() {
  const ours = { created: {}, joined: {}, ...live.liquity }
  const create = async (name, creation) => {
    if (ours[name]) return
    const r = await tell(`Created ${name}`, null, 0, await creation())
    ours[name] = hex(r.value.created)
    ours.created[name] = r.hash
    record({ liquity: ours })
  }
  const join = async (name, kind, asks, args) => {
    if (ours.joined[name]) return
    ours.joined[name] = (await tell(`Joined ${name}`, ours[name], 0, kind.encodeFunctionData(asks, args))).hash
    record({ liquity: ours })
  }
  await create('rounds', async () => {
    const code = readFileSync(new URL('./liquity/PriceRounds.hex', import.meta.url), 'utf8').trim()
    return code + AbiCoder.defaultAbiCoder().encode(['address'], [live.xlmPriceFeed.ethereum]).slice(2)
  })
  for (const [name, there] of Object.entries(ON_ETHEREUM)) {
    const instead = Object.fromEntries(Object.entries(ON_ETHEREUM).flatMap(([n, a]) => (ours[n] ? [[a, ours[n]]] : [])))
    await create(name, async () => (await original(there, instead)).creation)
    const { size, same } = await compare(there, ours[name])
    if (!same) throw new Error(`${name} is not the same as on Ethereum`)
    console.log(`   ${name}: all ${size.toLocaleString('en')} bytes are the same as on Ethereum`)
  }
  await join('sortedTroves', liquity, 'setParams', [MOST_LOANS, ours.troveManager, ours.borrowerOperations])
  await join('lockupContractFactory', liquity, 'setLQTYTokenAddress', [ours.lqtyToken])
  for (const [name, others] of Object.entries(JOINED)) {
    const given = others.split(' ').map((n) => ours[n])
    if (name === 'priceFeed') await remember(send)
    await join(name, new Interface([`function setAddresses(${given.map(() => 'address').join()})`]), 'setAddresses', given)
  }
}

/// Shows Liquity's helper the newest price. It compares each price with the one before, so that one may not get too old.
export async function remember(sender) {
  return sender('call', who((await payer()).publicKey()), maybe(live.liquity.rounds), word(0), bytes(liquity.encodeFunctionData('remember')))
}

// Liquity needs every loan together to stay covered 150%, and it never closes the last one. So we keep a safe one open.
async function fund() {
  const key = await payer()
  const mine = hex(await ask('address_of', who(key.publicKey())))
  const ours = live.liquity
  const { uniswap, usdc } = live
  const use = (what, to, value, asks, ...args) => tell(what, to, value, liquity.encodeFunctionData(asks, args))
  const allow = (token, amount, what) => tell(`Let Uniswap take ${what}`, token, 0, app.encodeFunctionData('approve', [uniswap.router, amount]))
  const lusd = async () => (await see('lusdToken', 'balanceOf', [mine], app))[0]

  const { debt, coll } = await see('troveManager', 'getEntireDebtAndColl', [mine])
  const more = parseEther(String(OUR_XLM)) - coll
  if (more > 0n) {
    await fill(mine, Math.ceil(Number(formatEther(more)) / 9_990))
    const asks = debt ? ['addColl', NOBODY, NOBODY] : ['openTrove', HIGHEST_FEE, parseEther('1800'), NOBODY, NOBODY]
    await use(`Locked ${formatEther(more)} XLM of our own`, ours.borrowerOperations, more, ...asks)
  }
  const borrow = parseEther(String(OUR_DEBT)) - (await see('troveManager', 'getEntireDebtAndColl', [mine])).debt
  if (borrow > 0n) await use(`Borrowed ${formatEther(borrow)} LUSD`, ours.borrowerOperations, 0, 'withdrawLUSD', HIGHEST_FEE, borrow, NOBODY, NOBODY)
  const missing = parseEther(String(SAFETY)) - (await see('stabilityPool', 'getCompoundedLUSDDeposit', [mine]))[0]
  if (missing > 0n) await use(`Put ${formatEther(missing)} LUSD in the safety pool`, ours.stabilityPool, 0, 'provideToSP', missing, NOBODY)

  if (ours.pool) return
  const dollars = [await lusd(), parseEther(String(POOL))].reduce((a, b) => (a < b ? a : b))
  const coins = dollars / 10n ** 11n
  const held = BigInt((await server.getAssetBalance(key.publicKey(), USDC, Networks.TESTNET).catch(() => null))?.balanceEntry?.amount ?? 0)
  if (held < coins) {
    const buy = formatUnits(coins - held, 7)
    const price = Number((await see(live.xlmPriceFeed.ethereum, 'latestRoundData', [], app)).answer) / 1e8
    const sendMax = ((Number(buy) * 1.5) / price).toFixed(7)
    while (await refill(payer, BigInt(Math.ceil(Number(sendMax))) + 1000n));
    const path = { sendAsset: Asset.native(), sendMax, destination: key.publicKey(), destAsset: USDC, destAmount: buy }
    console.log(`Bought ${buy} test USDC\n   ${explorer(await classic(key, Operation.changeTrust({ asset: USDC }), Operation.pathPaymentStrictReceive(path)))}`)
  }
  await send('deposit', who(key.publicKey()), who(usdc.stellar), bytes(mine), number(coins, 'i128'))
  await allow(ours.lusdToken, dollars, 'our LUSD')
  await allow(usdc.ethereum, coins, 'our USDC')
  const open = app.encodeFunctionData('addLiquidity', [ours.lusdToken, usdc.ethereum, dollars, coins, 0, 0, mine, soon()])
  const { hash } = await tell(`Opened a Uniswap pool with ${formatEther(dollars)} LUSD and as much USDC`, uniswap.router, 0, open)
  const [pair] = await see(uniswap.factory, 'getPair', [ours.lusdToken, usdc.ethereum], app)
  record({ liquity: { ...ours, ours: mine, pool: pair, created: { ...ours.created, pool: hash } } })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await ({ setup, fund }[process.argv[2]] ?? status)()
