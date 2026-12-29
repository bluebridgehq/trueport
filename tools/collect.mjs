// Saves random recent Ethereum transactions as test cases: node tools/collect.mjs <how many> <folder>
import { mkdirSync, writeFileSync } from 'node:fs'
import { ask, buildCase, loadTransaction, simulate } from './ethereum.mjs'

const [count = '40', folder = 'cases'] = process.argv.slice(2)
mkdirSync(folder, { recursive: true })
const number = BigInt(await ask('eth_blockNumber')) - 6n
const block = await ask('eth_getBlockByNumber', '0x' + number.toString(16), true)
const pick = block.transactions.filter((t) => t.input.length >= 10 && ['0x0', '0x1', '0x2'].includes(t.type))
for (let i = pick.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1))
  ;[pick[i], pick[j]] = [pick[j], pick[i]]
}
const queue = pick.slice(0, Number(count))
let saved = 0
async function work() {
  for (let t = queue.pop(); t; t = queue.pop()) {
    try {
      const real = await loadTransaction(t.hash)
      const c = await buildCase(real)
      const control = await simulate(real, c.before).catch((e) => ({ problem: e.message }))
      const accounts = [...c.state.accounts].map(([address, a]) => ({ address, ...a }))
      const slots = [...c.state.slots].map(([s, value]) => [...s.split(' '), value])
      const { hash, raw, expected } = c
      writeFileSync(`${folder}/${hash}.json`, JSON.stringify({ hash, block: c.block, raw, accounts, slots, expected, control }))
      saved++
    } catch (e) {
      console.log('skipped', t.hash, e.message)
    }
  }
}
await Promise.all(Array.from({ length: 6 }, work))
console.log(`Block ${number}: saved ${saved} of ${count}`)
