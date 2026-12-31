// The original Liquity, as the page uses it: what is open there, and opening, paying back and closing a loan.
import * as chain from './wallet.mjs'

const { live, read, rpc, word } = chain
const { liquity, uniswap, usdc, xlmPriceFeed } = live
const CALLS = {
  latestRoundData: '0xfeaf968c',
  getTroveOwnersCount: '0x49eefeee',
  getEntireDebtAndColl: '0xb91af97c',
  getMultipleSortedTroves: '0xb90bce45',
  findInsertPosition: '0x416980dc',
  openTrove: '0x860665b3',
  closeTrove: '0x0e704d50',
  liquidate: '0x2f865568',
  balanceOf: '0x70a08231',
  getAmountsIn: '0x1f00ca74',
  swapETHForExactTokens: '0xfb3bdb41',
}
const ONE = 10n ** 18n
const LISTED = 30
const HIGHEST_FEE = ONE / 20n
const amount = (n) => Number(n) / 1e18
const address = (w) => '0x' + w.toString(16).padStart(40, '0')

/// The smallest loan Liquity allows, its fee, and what it sets aside until the loan is paid back.
export const BORROW = 1800
export const FEE = 9
export const KEPT = 200
/// How well a loan has to stay covered.
export const LEAST = 1.1
/// The most XLM to lock, so that some of the test money is left.
export const MOST = 39_500

const debtOf = (who) => read(liquity.troveManager, CALLS.getEntireDebtAndColl + word(who))

/// The price, the riskiest loans first, and what this person has.
export async function look() {
  const { me } = chain
  const asks = CALLS.getMultipleSortedTroves + word(2n ** 256n - 1n) + word(LISTED)
  const [[, price], [count], [, , ...found], own, held] = await Promise.all([
    read(xlmPriceFeed.ethereum, CALLS.latestRoundData),
    read(liquity.troveManager, CALLS.getTroveOwnersCount),
    read(liquity.multiTroveGetter, asks),
    me && debtOf(me),
    me && rpc('eth_getBalance', [me, 'latest']),
  ])
  const loans = Array.from({ length: found.length / 6 }, (_, i) => {
    const [owner, debt, xlm] = found.slice(i * 6)
    return { owner: address(owner), debt: amount(debt), xlm: amount(xlm), ours: address(owner) === liquity.ours }
  })
  return {
    price: Number(price) / 1e8,
    loans,
    more: Number(count) - loans.length,
    mine: own?.[0] ? { owner: me, debt: amount(own[0]), xlm: amount(own[1]) } : null,
    held: held ? amount(BigInt(held)) : 0,
  }
}

export const getMoney = () => rpc('trueport_loanMoney', [chain.me])

// What Liquity says when it refuses, in words that help.
const REFUSALS = [
  [/TCR < CCR|ICR >= CCR|new ICR|ICR < MCR/, 'Liquity wants more XLM for this loan right now. Lock more and try again.'],
  [/Recovery Mode/, 'XLM fell so far that Liquity has paused this until loans are better covered. Please try again later.'],
  [/doesnt have enough LUSD/i, "You don't have enough dollars to pay it back yet."],
  [/insufficient funds/i, "You don't have that much XLM. Lock less and try again."],
  [/nothing to liquidate/i, 'The price moved, and this loan is covered again.'],
  [/does not exist|not active/i, 'Somebody else already closed this loan.'],
]
function reason(e) {
  const known = (said) => REFUSALS.find(([sign]) => sign.test(said))?.[1]
  if (!/^0x08c379a0/.test(e.data)) return known(e.message) ? new Error(known(e.message)) : e
  const text = e.data.slice(10)
  const bytes = text.slice(128, 128 + 2 * Number('0x' + text.slice(64, 128))).match(/../g) ?? []
  const said = bytes.map((b) => String.fromCharCode(parseInt(b, 16))).join('')
  return new Error(known(said) ?? `Liquity refused it: ${said}`)
}

/// Tries it for free first, so a refusal is explained before anybody signs.
async function run(transaction, tell, asking) {
  await rpc('eth_call', [{ from: chain.me, ...transaction }, 'latest']).catch((e) => Promise.reject(reason(e)))
  return (await chain.transact(transaction, tell, asking)).stellar
}

export async function borrow(xlm, tell) {
  await chain.ready()
  const [lock, owed] = [BigInt(Math.round(xlm * 1e7)) * 10n ** 11n, BigInt(BORROW + FEE + KEPT) * ONE]
  // Liquity keeps loans in order. Telling it the place saves it from searching.
  const place = await read(liquity.sortedTroves, CALLS.findInsertPosition + word((lock * 100n * ONE) / owed) + word(0) + word(0))
  const data = CALLS.openTrove + [HIGHEST_FEE, BigInt(BORROW) * ONE, ...place].map(word).join('')
  return run({ to: liquity.borrowerOperations, value: '0x' + lock.toString(16), data }, tell)
}

/// Buys the dollars that are missing, which is Liquity's fee, on the original Uniswap. Then pays the loan back.
export async function payBack(tell) {
  await chain.ready()
  const [[debt], [has]] = await Promise.all([debtOf(chain.me), read(liquity.lusdToken, CALLS.balanceOf + word(chain.me))])
  const missing = debt - BigInt(KEPT) * ONE - has
  if (missing > 0n) {
    const path = [3, uniswap.weth, usdc.ethereum, liquity.lusdToken].map(word).join('')
    const [, , costs] = await read(uniswap.router, CALLS.getAmountsIn + word(missing) + word(64) + path)
    const most = (costs * 103n) / 100n
    if (BigInt(await rpc('eth_getBalance', [chain.me, 'latest'])) < most)
      throw new Error(`You need about ${Math.ceil(amount(most))} XLM more, to buy the ${Math.ceil(amount(missing))} dollars that are missing.`)
    const until = Math.floor(Date.now() / 1000) + 1200
    const data = CALLS.swapETHForExactTokens + [missing, 128, chain.me, until].map(word).join('') + path
    const dollars = Math.ceil(amount(missing))
    await run(
      { to: uniswap.router, value: '0x' + most.toString(16), data },
      (says) => tell(chain.temporary ? `Buying the missing ${dollars} dollars on Uniswap.` : says),
      `MetaMask will ask twice. First, buy the missing ${dollars} dollars on Uniswap.`,
    )
  }
  return run({ to: liquity.borrowerOperations, data: CALLS.closeTrove }, tell, 'Now approve paying it back in MetaMask.')
}

export const close = async (owner, tell) => {
  await chain.ready()
  return run({ to: liquity.troveManager, data: CALLS.liquidate + word(owner) }, tell)
}

/// A loan of our own that we let fail on 31 December 2026.
export const failed = {
  story: [
    'We opened a loan with almost nothing to spare: 20,328 XLM for a debt of 2,009 dollars, covered 110.04%.',
    'Minutes later XLM slipped from $0.10875 to $0.10859. That left it covered 109.88%, so we closed it. The borrower kept the 1,800 dollars and lost the XLM.',
  ],
  opened: 'de9c20289b20a664f08f45a1690b8ae215af507a610824affddee49b16589640',
  closed: '575cfd126e578dc3b01b94dd26aa4a13c57150ffee19d6f47c30fa35f41ee20f',
  rows: [
    ['The debt', "2,009 dollars, paid by Liquity's safety pool"],
    ['The locked XLM', '20,227 XLM went to that pool, worth $2,197'],
    ['Paid for closing it', '200 dollars and 102 XLM'],
  ],
}
