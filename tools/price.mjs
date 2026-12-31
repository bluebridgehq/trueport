// Keeps our test pool at the real price of XLM. On Ethereum, traders do that because it earns them money. Nobody
// does it on a test network, so an account of ours trades the difference, through the same Uniswap router as everyone.
import { formatUnits } from 'ethers'
import { Networks, Operation, Asset } from '@stellar/stellar-sdk'
import { USDC, act, app, read, soon } from './app.mjs'
import { ask, bytes, classic, hex, keep, keeper, live, number, server, who } from './stellar.mjs'

const NEAR = 0.01 // how far off the price may be
const MOST = 0.25 // the biggest part of the pool to trade in one go
const WEI = 1e18
const STROOPS = 1e7
const units = (n) => BigInt(Math.floor(n * STROOPS))

/// What to trade with a pool of this much XLM and USDC, so it ends at `price` dollars. Null when it is close enough.
export function difference([xlm, usdc], price) {
  const off = usdc / xlm / price - 1
  if (Math.abs(off) < NEAR) return null
  return off < 0 ? { usdc: Math.min(Math.sqrt(xlm * usdc * price) - usdc, usdc * MOST) } : { xlm: Math.min(Math.sqrt((xlm * usdc) / price) - xlm, xlm * MOST) }
}

const pool = async () => {
  const [xlm, usdc] = await read(live.uniswap.pair, 'getReserves')
  return [Number(xlm) / WEI, Number(usdc) / STROOPS]
}
const realPrice = async () => Number((await read(live.xlmPriceFeed.ethereum, 'latestRoundData')).answer) / 1e8

// The test USDC comes from Stellar's own test exchange.
export const buy = (key, amount, price) =>
  classic(
    key,
    Operation.changeTrust({ asset: USDC }),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: formatUnits((amount * units(2 / price)) / BigInt(STROOPS), 7),
      destination: key.publicKey(),
      destAsset: USDC,
      destAmount: formatUnits(amount, 7),
    }),
  )

async function trade(given, price) {
  const key = await keeper()
  const mine = hex(await ask('address_of', who(key.publicKey())))
  const { uniswap, usdc } = live
  const bring = (token, amount) => keep('deposit', who(key.publicKey()), who(token), bytes(mine), number(amount, 'i128'))
  const use = (to, value, name, ...args) => act(keep, key, name, to, value, app.encodeFunctionData(name, args))
  // At least 99% of what Uniswap offers, so if someone else has just put the price right, ours is refused.
  const least = async (amount, path) => ((await read(uniswap.router, 'getAmountsOut', amount, path)).amounts[1] * 99n) / 100n

  if (given.usdc) {
    const amount = units(given.usdc)
    const path = [usdc.ethereum, uniswap.weth]
    const missing = amount - (await read(usdc.ethereum, 'balanceOf', mine))[0]
    if (missing > 0n) {
      const held = (await server.getAssetBalance(key.publicKey(), USDC, Networks.TESTNET).catch(() => null))?.balanceEntry?.amount ?? 0
      if (missing > BigInt(held)) await buy(key, missing - BigInt(held), price)
      await bring(usdc.stellar, missing)
    }
    await use(usdc.ethereum, 0, 'approve', uniswap.router, amount)
    return use(uniswap.router, 0, 'swapExactTokensForETH', amount, await least(amount, path), path, mine, soon())
  }
  const amount = units(given.xlm)
  const path = [uniswap.weth, usdc.ethereum]
  const wei = amount * 10n ** 11n
  const missing = wei - BigInt(hex((await ask('account', bytes(mine)))[0]))
  if (missing > 0n) await bring(live.xlm, missing / 10n ** 11n + 1n)
  return use(uniswap.router, wei, 'swapExactETHForTokens', await least(wei, path), path, mine, soon())
}

/// Checks the pool and trades if it is off. Resolves to a line saying what it did, or to nothing.
export async function keepPrice() {
  const [before, price] = await Promise.all([pool(), realPrice()])
  const given = difference(before, price)
  if (!given) return null
  const { hash } = await trade(given, price)
  const after = await pool()
  const show = ([xlm, usdc]) => (usdc / xlm).toFixed(4)
  return `Pool price ${show(before)} to ${show(after)}, real price ${price.toFixed(4)}, Stellar transaction ${hash}`
}

let checking = null
/// The same for a server that runs all the time: one check at a time, and a problem only means the next one tries again.
export const checkPrice = () =>
  (checking ??= keepPrice()
    .then(
      (did) => did && console.log(did),
      (e) => console.log(`The pool's price was left as it is: ${e.message}`),
    )
    .finally(() => (checking = null)))
