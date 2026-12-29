// Checks what we claim, live, on Ethereum and on Stellar's test network: npm run prove
// It needs only Node. Nothing here trusts a saved answer from us, and one wrong result makes it fail.
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Transaction, Wallet, decodeRlp, encodeRlp, formatUnits, parseEther, toBeHex } from 'ethers'
import { Networks, Operation } from '@stellar/stellar-sdk'
import { USDC, XLM_PRICE, app, read, sameCode, soon } from './app.mjs'
import { ask, askContract, bytes, classic, courier, explorer, hex, live, number, payer, send, server, who } from './stellar.mjs'
import { recent, replay, saved } from './replayer.mjs'

const { uniswap, usdc, xlmPriceFeed } = live
const BUILT = new URL('../contract/target/wasm32v1-none/release/verbatim.wasm', import.meta.url)
const digest = (data) => createHash('sha256').update(data).digest('hex')
const count = (n) => n.toLocaleString('en')
const expect = (fine, otherwise) => {
  if (!fine) throw new Error(otherwise)
}

async function sameApp(ok) {
  for (const name of ['weth', 'factory', 'router']) {
    const size = await sameCode(name, uniswap)
    ok(`${name}: all ${count(size)} bytes are the same on both networks${name === 'router' ? ', apart from the two addresses it was given' : ''}`)
  }
}

async function sameResults(ok) {
  const left = saved()
  const three = Array.from({ length: 3 }, () => left.splice(Math.floor(Math.random() * left.length), 1)[0])
  const tell = (r, from) => {
    expect(r.verdict === 'same', `${r.hash} gave a different answer from Ethereum`)
    ok(
      `${from} ${r.hash.slice(0, 10)}…: ${count(r.ethereum.gas)} gas and ${r.ethereum.events} event${r.ethereum.events === 1 ? '' : 's'}, exactly as on Ethereum`,
      r.transaction,
    )
  }
  await Promise.all(three.map(async (hash) => tell(await replay(hash), 'saved')))
  // Some cannot run alone, because of an earlier one in their block, or are too big. Those are named, not hidden.
  for (let tries = 0; tries < 6; tries++) {
    const [hash] = await recent(1)
    const r = await replay(hash).catch((e) => (['big', 'kind'].includes(e.why) ? { skipped: e.message } : Promise.reject(e)))
    if (r.verdict === 'depends') r.skipped = 'it needs an earlier transaction from its block'
    if (!r.skipped) return tell(r, 'from the last minute')
    ok(`skipped ${hash.slice(0, 10)}…: ${r.skipped}`, null, '--')
  }
  throw new Error('No recent transaction could run alone. Please try again')
}

// Changes the amount inside a signed transaction and leaves the signature as it was.
function raise(raw) {
  const fields = decodeRlp('0x' + raw.slice(4))
  fields[6] = toBeHex(parseEther('99'))
  return raw.slice(0, 4) + encodeRlp(fields).slice(2)
}

async function ethereumWallet(ok) {
  const key = await payer()
  const wallet = Wallet.createRandom()
  const nobody = bytes('0x' + '0'.repeat(40))
  const dollars = async () => (await read(usdc.ethereum, 'balanceOf', wallet.address))[0]
  const sign = (nonce, to, name, args, value = 0n) =>
    wallet.signTransaction({
      type: 2,
      chainId: live.chainId,
      nonce,
      to,
      value,
      data: app.encodeFunctionData(name, args),
      gasLimit: 400_000,
      maxFeePerGas: 0,
      maxPriorityFeePerGas: 0,
    })
  const run = async (raw) => {
    const r = await courier(wallet.address, 'execute', bytes(raw), nobody)
    expect(r.value.ok && hex(r.value.from) === wallet.address.toLowerCase(), 'the contract did not do what the wallet signed')
    return r.hash
  }
  const refused = (raw, reason) =>
    ask('execute', bytes(raw), nobody).then(
      () => expect(false, 'the contract accepted a transaction it should refuse'),
      (e) => expect(reason.includes(e.code), `refused for another reason: ${e.message}`),
    )

  await send('deposit', who(key.publicKey()), who(live.xlm), bytes(wallet.address), number(10_000_000n, 'i128'))
  const path = [uniswap.weth, usdc.ethereum]
  const { amounts } = await read(uniswap.router, 'getAmountsOut', parseEther('1'), path)
  const swap = await sign(0, uniswap.router, 'swapExactETHForTokens', [(amounts[1] * 95n) / 100n, path, wallet.address, soon()], parseEther('1'))

  const forged = raise(swap)
  expect(Transaction.from(forged).value === parseEther('99'), 'the altered copy was not made')
  await refused(forged, [4])
  ok('a copy with the amount raised to 99 XLM is refused')
  const swapped = await run(swap)
  const got = await dollars()
  expect(got >= (amounts[1] * 95n) / 100n, 'the swap paid less than was signed for')
  ok(`a brand new Ethereum key signed a swap of 1 XLM and got ${formatUnits(got, 7)} USDC`, swapped)
  await refused(swap, [3])
  ok('the same signed swap is refused the second time')

  const balance = async () => BigInt((await server.getAssetBalance(key.publicKey(), USDC, Networks.TESTNET)).balanceEntry?.amount ?? 0)
  await classic(key, Operation.changeTrust({ asset: USDC }))
  const before = await balance()
  const sent = await run(await sign(1, usdc.ethereum, 'withdraw', [key.publicKey(), got]))
  expect((await balance()) - before === got, 'the USDC did not arrive')
  expect((await dollars()) === 0n, 'the USDC was not taken from the Ethereum address')
  ok('that USDC arrived in an ordinary Stellar account', sent)
}

async function samePrice(ok) {
  for (let tries = 0; tries < 3; tries++) {
    const [[, seen], last, decimals] = await Promise.all([
      read(xlmPriceFeed.ethereum, 'latestRoundData'),
      askContract(xlmPriceFeed.stellar, 'lastprice', XLM_PRICE),
      askContract(xlmPriceFeed.stellar, 'decimals'),
    ])
    // The price may change between the two questions.
    if (seen > 0n && seen === last.price / 10n ** BigInt(decimals - 8))
      return ok(`1 XLM is $${formatUnits(seen, 8)}, both from Stellar's Reflector and read the way Ethereum apps read Chainlink`)
  }
  throw new Error('the two prices are not the same')
}

async function sameSource(ok) {
  const there = digest(await server.getContractWasmByContractId(live.contract))
  if (!existsSync(BUILT)) return ok('not checked, because the contract is not built here. Run: cd contract && stellar contract build', null, '--')
  expect(there === digest(readFileSync(BUILT)), `the build here is not what is on Stellar, which is ${there}`)
  ok(`the contract built here is byte for byte the one on Stellar, ${there.slice(0, 16)}…`)
}

const CLAIMS = [
  ['The original Uniswap is on Stellar, unchanged', sameApp],
  ['Real Ethereum transactions give the same result on Stellar', sameResults],
  ['An Ethereum key can use it, and nobody can change what it signed', ethereumWallet],
  ["Ethereum apps can read Stellar's prices", samePrice],
  ['The contract on Stellar is the code in this repository', sameSource],
]

console.log(`Verbatim is contract ${live.contract} on Stellar's test network`)
await payer()
const started = Date.now()
// All the checks run at once, and are shown in order.
const checks = CLAIMS.map(([claim, work]) => {
  const check = { claim, lines: [], print: null }
  const say = (line) => (check.print ? check.print(line) : check.lines.push(line))
  const ok = (what, tx, mark = 'ok') => say(`   ${mark}  ${what}${tx ? `\n       ${explorer(tx)}` : ''}`)
  check.done = work(ok).then(
    () => true,
    (e) => say(`   NO  ${e.message}`) && false,
  )
  return check
})
let wrong = 0
for (const check of checks) {
  console.log(`\n${check.claim}`)
  check.lines.forEach((line) => console.log(line))
  check.print = console.log
  if (!(await check.done)) wrong++
}
console.log(
  `\n${wrong ? `${wrong} of ${checks.length} claims did not hold` : `Every claim checked here holds`}, after ${Math.round((Date.now() - started) / 1000)} seconds`,
)
process.exitCode = wrong ? 1 : 0
