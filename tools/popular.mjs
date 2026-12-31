// Finds the contracts people used most on Ethereum in the last day, replays real transactions of each on Stellar, and keeps every result:
//   node tools/popular.mjs 50 10 contracts.csv results.csv
// The order is by gas used, among contracts that at least twenty different wallets called in the blocks we looked at.
import { appendFileSync, writeFileSync } from 'node:fs'
import { ask as ethereum } from './ethereum.mjs'
import { lately, random, together } from './fit.mjs'
import { patiently } from './replayer.mjs'

const [contracts, each] = process.argv.slice(2, 4).map(Number)
const [list, results] = process.argv.slice(4)
if (!(contracts > 0) || !(each > 0) || !results) {
  console.log('Use: node tools/popular.mjs 50 10 contracts.csv results.csv')
  process.exit(1)
}
const A_DAY = 7200
const LOOKED_AT = 240
const WALLETS = 20
const AT_ONCE = 8
const EACH_ROUND = 2
const rounds = Math.ceil(each / EACH_ROUND)

const at = (number) => '0x' + number.toString(16)

async function mostUsed() {
  const last = Number(await ethereum('eth_blockNumber')) - 5
  const seen = new Map()
  const blocks = Array.from({ length: LOOKED_AT }, (_, i) => last - i * (A_DAY / LOOKED_AT))
  await together(blocks, 6, async (block) => {
    for (const { to, from, gasUsed } of await ethereum('eth_getBlockReceipts', at(block))) {
      if (!to || Number(gasUsed) <= 21000) continue
      const c = seen.get(to) ?? { address: to, calls: 0, gas: 0, wallets: new Set() }
      c.calls++
      c.gas += Number(gasUsed)
      c.wallets.add(from)
      seen.set(to, c)
    }
  })
  console.log(`Blocks ${blocks.at(-1)} to ${last}, ${LOOKED_AT} of them: ${seen.size} contracts were called`)
  return [...seen.values()]
    .filter((c) => c.wallets.size >= WALLETS)
    .sort((a, b) => b.gas - a.gas)
    .slice(0, contracts)
}

/// The names its authors published, of the contract and of the one behind it.
async function nameOf(address) {
  const url = `https://sourcify.dev/server/v2/contract/1/${address}?fields=compilation.name,proxyResolution`
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) }).catch(() => null)
  const known = r?.ok ? await r.json() : {}
  return [known.compilation?.name, known.proxyResolution?.implementations?.[0]?.name].map((n) => n ?? '')
}

const taken = new Set()
/// Up to two transactions of each contract that we have not had yet.
async function pick(chosen) {
  const calls = (await lately()).filter((t) => !taken.has(t.hash))
  const picked = chosen.flatMap((c) =>
    random(
      calls.filter((t) => t.to === c.address),
      EACH_ROUND,
    ),
  )
  for (const t of picked) taken.add(t.hash)
  // The oldest go first, before the node forgets them.
  return picked.sort((a, b) => a.blockNumber - b.blockNumber)
}

const chosen = await mostUsed()
const names = await Promise.all(chosen.map((c) => nameOf(c.address)))
const rows = chosen.map((c, i) => [i + 1, c.address, ...names[i], c.calls, c.wallets.size, c.gas].join(','))
writeFileSync(list, ['rank,address,name,behind,calls,wallets,gas', ...rows].join('\n') + '\n')

writeFileSync(results, 'contract,ethereum,block,type,gas,events,result,stellar,share\n')
const count = {}
// In rounds, because the node would forget the last ones if they were all picked at the start.
for (let round = 1; round <= rounds; round++) {
  await together(await pick(chosen), AT_ONCE, async (t) => {
    const r = await patiently(t.hash)
    const row = [t.to, t.hash, t.blockNumber, Number(t.type), r.ethereum?.gas, r.ethereum?.events, r.verdict, r.transaction, r.share?.toFixed(4)]
    appendFileSync(results, row.map((x) => x ?? '').join(',') + '\n')
    count[r.verdict] = (count[r.verdict] ?? 0) + 1
    if (r.problem || r.verdict === 'different') console.log(`${t.hash} ${r.verdict}: ${r.problem ?? JSON.stringify(r)}`)
  })
  console.log(`${taken.size} transactions after round ${round}: ${JSON.stringify(count)}`)
}
