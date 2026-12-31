// Checks the pages and what they ask of the bridge: node bridge/test/pages.mjs [address of the bridge]
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JsonRpcProvider, Transaction, Wallet, decodeRlp, encodeRlp, parseEther, toBeHex } from 'ethers'

import { app } from '../../tools/app.mjs'
import { buying, liquity, opening } from '../../tools/liquity.mjs'

const live = JSON.parse(readFileSync(new URL('../../deployment.json', import.meta.url)))
const home = process.argv[2] ?? 'http://localhost:8790'
const provider = new JsonRpcProvider(home, live.chainId, { staticNetwork: true, pollingInterval: 1000 })
const step = (what) => console.log('ok  ' + what)

async function links() {
  const pages = ['/', '/borrow', '/bring', '/cheat', '/check', '/fit', '/proof']
  const inside = new Map()
  const read = async (path) => {
    if (!inside.has(path)) {
      const r = await fetch(home + path)
      assert.equal(r.status, 200, `${path} answers ${r.status}`)
      inside.set(path, await r.text())
    }
    return inside.get(path)
  }
  let count = 0
  for (const page of pages) {
    const html = await read(page)
    assert(!html.includes('<!--'), `${page} has a part missing`)
    for (const [, link] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (link.startsWith('http')) continue
      const { pathname, hash } = new URL(link, home + page)
      const there = await read(pathname)
      if (hash) assert(there.includes(`id="${hash.slice(1)}"`), `${page} links to ${link}, which is not there`)
      count++
    }
  }
  assert.equal((await fetch(home + '/..%2f.account')).status, 404)
  step(`${pages.length} pages, and all ${count} links between them work`)
}

async function bring() {
  // The wrapped ether contract, because it is small.
  const there = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
  const found = await provider.send('trueport_original', [there])
  const wallet = Wallet.createRandom(provider)
  const sent = await wallet.sendTransaction({ data: found.creation, gasLimit: 5_000_000, gasPrice: 0, type: 0 })
  const { contractAddress } = await sent.wait()
  const copy = await provider.send('trueport_checkCopy', [there, contractAddress])
  assert(copy.same && copy.different === 0)
  assert(copy.says.some((s) => s.value === 'Wrapped Ether'))
  assert.equal((await provider.send('trueport_checkCopy', [there, live.uniswap.factory])).same, false)
  await assert.rejects(provider.send('trueport_original', [live.challenge.wallet]))
  step(`a contract from Ethereum was put on Stellar: all ${copy.size.toLocaleString('en')} bytes are the same, and it calls itself Wrapped Ether`)
}

async function fit() {
  const usdt = '0xdac17f958d2ee523a2206206994597c13d831ec7'
  let job = await provider.send('trueport_fit', [usdt])
  while (job.step !== 'done') {
    await new Promise((done) => setTimeout(done, 1500))
    job = await provider.send('trueport_fitState', [usdt])
  }
  assert(!job.problem, job.problem?.message)
  assert.equal(job.results.length, job.picked)
  const ran = job.results.filter((r) => r.verdict === 'same')
  assert(ran.length && ran.every((r) => r.share > 0 && r.share < 0.1 && r.transaction))
  assert(!job.results.some((r) => ['different', 'big'].includes(r.verdict)))
  for (const [asked, why] of [
    ['0x12', 'wrong'],
    [null, 'wrong'],
  ])
    assert.equal((await provider.send('trueport_fit', [asked])).problem.why, why)
  step(
    `USDT fits: ${ran.length} of its latest ${job.picked} transactions ran again with the same answer, and the largest used ${(Math.max(...ran.map((r) => r.share)) * 100).toFixed(1)}% of the limit`,
  )
}

async function borrow() {
  const wallet = Wallet.createRandom(provider)
  await provider.send('trueport_loanMoney', [wallet.address])
  await assert.rejects(provider.send('trueport_loanMoney', [wallet.address]))
  const had = await provider.getBalance(wallet.address)
  const read = async (name, asks, args, kind = liquity) =>
    kind.decodeFunctionResult(asks, await provider.call({ to: live.liquity[name], data: kind.encodeFunctionData(asks, args) }))
  const send = async (transaction) => (await wallet.sendTransaction({ ...transaction, gasPrice: 0, type: 0 })).wait()
  const close = { to: live.liquity.borrowerOperations, data: liquity.encodeFunctionData('closeTrove') }
  await send(await opening(parseEther('35000')))
  const { loans } = await read('multiTroveGetter', 'getMultipleSortedTroves', [-1, 30])
  const { debt, coll } = loans.find((l) => l.owner === wallet.address)
  assert.equal(coll, parseEther('35000'))
  // The page tries it like this first, to explain a refusal before anyone signs.
  await assert.rejects(provider.send('eth_call', [{ from: wallet.address, ...close }, 'latest']))
  const [has] = await read('lusdToken', 'balanceOf', [wallet.address], app)
  await send(await buying(debt - parseEther('200') - has, wallet.address))
  await send(close)
  assert.equal((await read('troveManager', 'getEntireDebtAndColl', [wallet.address])).debt, 0n)
  assert((await provider.getBalance(wallet.address)) > (had * 95n) / 100n)
  step('a loan from the original Liquity was opened, paid back with help from Uniswap, and closed, and the XLM came back')
}

async function cheat() {
  const { wallet, payment, forEthereum } = live.challenge
  const altered = (field, value) => {
    const fields = decodeRlp('0x' + payment.slice(4))
    fields[field] = value
    return '0x02' + encodeRlp(fields).slice(2)
  }
  const before = await provider.getBalance(wallet)
  const tricks = [
    ['a bigger amount', altered(6, toBeHex(parseEther('90'))), 4],
    ['another receiver', altered(5, Wallet.createRandom().address), 4],
    ['the same payment twice', payment, 3],
    ['a payment meant for Ethereum', forEthereum, 2],
    ['nonsense', '0x1234', 1],
  ]
  for (const [name, raw, code] of tricks) assert.deepEqual(await provider.send('trueport_attempt', [raw]), { accepted: false, code }, name)
  assert.equal(Transaction.from(payment).from, wallet)
  assert.equal(await provider.getBalance(wallet), before)
  step(`refused, each for the right reason: ${tricks.map(([name]) => name).join(', ')}`)
}

async function tradeCheck() {
  const ask = (sell, get, amount) => provider.send('trueport_tradeCheck', [{ sell, get, amount }])
  const [fair, back, trick, other, huge] = await Promise.all([
    ask('XLM', 'USDC', 50),
    ask('USDC', 'XLM', 5),
    ask('XLM', 'XLM', 250),
    ask('USDC', 'USDC', 5),
    ask('XLM', 'USDC', 100_000),
  ])
  for (const r of [fair, back]) {
    assert(r.original.same && r.plain.ok && r.guarded.ok)
    assert.deepEqual(r.guarded.books, r.guarded.holds)
  }
  for (const [r, token, n] of [
    [trick, 'XLM', 250],
    [other, 'USDC', 5],
  ]) {
    assert(r.plain.ok && !r.original.same && r.guarded.stopped)
    assert.equal(Math.round((r.plain.holds[token] - r.plain.books[token]) * 1e6) / 1e6, n)
  }
  assert(!huge.plain.ok && !huge.guarded.ok && !huge.guarded.stopped)
  await assert.rejects(ask('XLM', 'BTC', 1))
  await assert.rejects(ask('XLM', 'USDC', -1))
  step('the August trick is stopped by the guard and goes through without it, and fair trades go through on both')
  // Seed 1 is known to have trades of every kind among its first twelve.
  const some = async (pool) => (await Promise.all([0, 6].map((from) => provider.send('trueport_hunt', [pool, '1', from])))).flat().map((r) => r.went)
  const [plain, fixed, guarded] = await Promise.all(['plain', 'fixed', 'guarded'].map(some))
  assert(plain.includes('differ') && plain.includes('agree'))
  assert(!fixed.includes('differ') && !guarded.includes('differ') && guarded.includes('objected'))
  plain.forEach((went, i) => assert.equal(guarded[i], went === 'differ' ? 'objected' : went))
  await assert.rejects(provider.send('trueport_hunt', ['router', '1', 0]))
  step('random trades find the mistake in August’s code, and nothing in the fixed code or behind the guard')
}

await Promise.all([links(), bring(), fit(), cheat(), tradeCheck()])
// On its own, because the live page only does so much at once for one visitor.
await borrow()
provider.destroy()
