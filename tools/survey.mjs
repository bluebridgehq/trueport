// Replays random Ethereum transactions on Stellar and keeps every result, whatever it is:
//   node tools/survey.mjs 100 results.csv
// Each block gives up to twelve, picked from everything in it, including the kinds that cannot be replayed.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { ask as ethereum } from './ethereum.mjs'
import { replay } from './replayer.mjs'

const [wanted, file] = [Number(process.argv[2]), process.argv[3]]
if (!(wanted > 0) || !file) {
  console.log('Use: node tools/survey.mjs 100 results.csv')
  process.exit(1)
}
const AT_ONCE = 8
const A_BLOCK = 12
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
if (!existsSync(file)) appendFileSync(file, 'ethereum,block,type,action,gas,events,result,stellar,share\n')
const seen = new Set(
  readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.split(',')[0]),
)

const action = (t) => (!t.to ? 'creation' : t.input === '0x' ? 'payment' : 'call')
const queue = []
let left = wanted
let done = 0
let newest = 0

async function fill() {
  while (left > 0) {
    if (queue.length < A_BLOCK) {
      const number = Number(await ethereum('eth_blockNumber')) - 4
      const block = number > newest && (await ethereum('eth_getBlockByNumber', '0x' + number.toString(16), true))
      if (block) {
        newest = number
        const all = block.transactions.filter((t) => !seen.has(t.hash))
        for (let i = 0; i < A_BLOCK && left > 0 && all.length; i++) {
          const [t] = all.splice(Math.floor(Math.random() * all.length), 1)
          seen.add(t.hash)
          queue.push(t)
          left--
        }
      }
    }
    await sleep(1500)
  }
}

async function run(t) {
  // The free Ethereum node turns us away when it is busy, which says nothing about the transaction, so those wait for another try.
  for (let tries = 1; ; tries++) {
    try {
      return await replay(t.hash)
    } catch (e) {
      if (['big', 'kind'].includes(e.why)) return { verdict: e.why }
      if (tries === 8) return { verdict: 'not run', problem: e.message }
      await sleep(5000 * tries)
    }
  }
}

const count = {}
async function work() {
  while (left > 0 || queue.length) {
    const t = queue.shift()
    if (!t) {
      await sleep(500)
      continue
    }
    const r = await run(t)
    const row = [t.hash, Number(t.blockNumber), Number(t.type), action(t), r.ethereum?.gas, r.ethereum?.events, r.verdict, r.transaction, r.share?.toFixed(4)]
    appendFileSync(file, row.map((x) => x ?? '').join(',') + '\n')
    count[r.verdict] = (count[r.verdict] ?? 0) + 1
    done++
    if (r.problem || r.verdict === 'different') console.log(`${t.hash} ${r.verdict}: ${r.problem ?? JSON.stringify(r)}`)
    if (done % 25 === 0 || done === wanted) console.log(`${done} of ${wanted}: ${JSON.stringify(count)}`)
  }
}
await Promise.all([fill(), ...Array.from({ length: AT_ONCE }, work)])
