// Checks the pages and what they ask of the bridge: node bridge/test/pages.mjs [address of the bridge]
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JsonRpcProvider, Transaction, Wallet, decodeRlp, encodeRlp, parseEther, toBeHex } from 'ethers'

const live = JSON.parse(readFileSync(new URL('../../deployment.json', import.meta.url)))
const home = process.argv[2] ?? 'http://localhost:8790'
const provider = new JsonRpcProvider(home, live.chainId, { staticNetwork: true, pollingInterval: 1000 })
const step = (what) => console.log('ok  ' + what)

async function links() {
  const pages = ['/', '/bring', '/cheat', '/proof']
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
  const found = await provider.send('verbatim_original', [there])
  const wallet = Wallet.createRandom(provider)
  const sent = await wallet.sendTransaction({ data: found.creation, gasLimit: 5_000_000, gasPrice: 0, type: 0 })
  const { contractAddress } = await sent.wait()
  const copy = await provider.send('verbatim_checkCopy', [there, contractAddress])
  assert(copy.same && copy.different === 0)
  assert(copy.says.some((s) => s.value === 'Wrapped Ether'))
  assert.equal((await provider.send('verbatim_checkCopy', [there, live.uniswap.factory])).same, false)
  await assert.rejects(provider.send('verbatim_original', [live.challenge.wallet]))
  step(`a contract from Ethereum was put on Stellar: all ${copy.size.toLocaleString('en')} bytes are the same, and it calls itself Wrapped Ether`)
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
  for (const [name, raw, code] of tricks) assert.deepEqual(await provider.send('verbatim_attempt', [raw]), { accepted: false, code }, name)
  assert.equal(Transaction.from(payment).from, wallet)
  assert.equal(await provider.getBalance(wallet), before)
  step(`refused, each for the right reason: ${tricks.map(([name]) => name).join(', ')}`)
}

await Promise.all([links(), bring(), cheat()])
provider.destroy()
