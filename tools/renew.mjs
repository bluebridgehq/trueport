// Stellar puts data away when nobody pays to keep it, on the test network after 7 days. This pays to keep everything the
// page and the checks use for as long as Stellar allows, about 180 days. Anyone may do that, for any contract.
//
//   npm run renew
import { readFileSync } from 'node:fs'
import { keccak256 } from 'ethers'
import { Address, xdr } from '@stellar/stellar-sdk'
import { app, soon } from './app.mjs'
import { attempt } from './check.mjs'
import { NOBODY, liquity } from './liquity.mjs'
import { saved } from './replayer.mjs'
import { bytes, extend, list, live, maybe, refill, server, symbol, touches, who, word } from './stellar.mjs'

const LONGEST = 3_110_399 // ledgers
const A_DAY = 86400 / 5
const AT_ONCE = 10
const GATEWAY = '0x5354454c4c4152' + '0'.repeat(26)

const entry = (contract, ...key) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key: list(key), durability: xdr.ContractDataDurability.persistent }),
  )
const { uniswap, challenge, usdc, xlm, xlmPriceFeed } = live
const view = (to, xlmSent, name, ...args) =>
  touches('view', bytes(challenge.wallet), maybe(to), word(BigInt(xlmSent) * 10n ** 18n), bytes(app.encodeFunctionData(name, args)))

const borrow = (name, asks, ...args) =>
  touches('view', bytes(live.liquity.ours), maybe(live.liquity[name]), word(0), bytes(liquity.encodeFunctionData(asks, args)))

const used = (
  await Promise.all([
    view(uniswap.router, 1, 'swapExactETHForTokens', 0, [uniswap.weth, usdc.ethereum], challenge.wallet, soon()),
    view(uniswap.factory, 0, 'getPair', uniswap.weth, usdc.ethereum),
    view(xlmPriceFeed.ethereum, 0, 'latestRoundData'),
    view(uniswap.router, 1, 'swapETHForExactTokens', 10n ** 15n, [uniswap.weth, usdc.ethereum, live.liquity.lusdToken], challenge.wallet, soon()),
    borrow('borrowerOperations', 'withdrawLUSD', 10n ** 17n, 10n ** 18n, NOBODY, NOBODY),
    borrow('borrowerOperations', 'closeTrove'),
    borrow('troveManager', 'liquidate', live.liquity.ours),
    borrow('stabilityPool', 'provideToSP', 10n ** 15n, NOBODY),
    borrow('multiTroveGetter', 'getMultipleSortedTroves', 0, 1),
    borrow('rounds', 'remember'),
    ...['hintHelpers', 'lockupContractFactory', 'gasPool'].map((name) => touches('code', bytes(live.liquity[name]))),
    ...[GATEWAY, challenge.wallet, challenge.shop].map((a) => touches('account', bytes(a))),
  ])
).flat()
// The contracts that the saved transactions ran.
const codes = saved().flatMap((hash) => {
  const { accounts } = JSON.parse(readFileSync(new URL(`../contract/tests/mainnet/${hash}.json`, import.meta.url)))
  return accounts.filter((a) => a.code !== '0x').map((a) => entry(live.contract, symbol('Code'), bytes(keccak256(a.code))))
})
// The guard, and the three pools to try it on.
const trade = { sold: xlm, bought: usdc.stellar, amount: 10_000_000n }
const pools = (await Promise.all(['plain', 'guarded', 'fixed'].map((name) => attempt(live.guard[name], trade)))).flatMap(({ keys }) => keys)
// The XLM and USDC the contract holds for everyone.
const held = [xlm, usdc.stellar].map((token) => entry(token, symbol('Balance'), who(live.contract)))

const keys = [...new Map([...used, ...codes, ...pools, ...held].map((k) => [k.toXDR('base64'), k])).values()]
const { sequence } = await server.getLatestLedger()
const found = []
for (let i = 0; i < keys.length; i += 100) found.push(...(await server.getLedgerEntries(...keys.slice(i, i + 100))).entries)
const left = (e) => (e.liveUntilLedgerSeq - sequence) / A_DAY
const short = found.filter((e) => e.liveUntilLedgerSeq && left(e) < LONGEST / A_DAY - 30)
console.log(
  `${found.length} pieces of data. ${short.length} can be kept for longer${short.length ? `, the first runs out in ${Math.min(...short.map(left)).toFixed(1)} days` : ''}.`,
)

await refill()
// Our contract's own code is by far the biggest piece. One transaction may not cost over 429 XLM, so it goes alone and in two
// steps.
const [big, small] = [true, false].map((code) => short.filter((e) => (e.key.type === 'contractCode') === code))
const groups = big.flatMap((e) => [
  [[e], Math.floor(LONGEST / 2)],
  [[e], LONGEST],
])
for (let i = 0; i < small.length; i += AT_ONCE) groups.push([small.slice(i, i + AT_ONCE), LONGEST])
let paid = 0
for (const [group, ledgers] of groups) {
  const { hash, fee } = await extend(
    group.map((e) => e.key),
    ledgers,
  )
  paid += fee
  console.log(`Paid for ${group.length}: ${hash}`)
}
if (short.length) console.log(`Everything is kept for about ${Math.round(LONGEST / A_DAY)} days. That cost ${paid.toFixed(2)} test XLM.`)
