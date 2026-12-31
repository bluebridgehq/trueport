// Says whether an Ethereum contract fits on Stellar, by running its latest real transactions there.
//   npm run fit 0x…        tries five of them
//   npm run fit 0x… 12     tries twelve
import { fileURLToPath } from 'node:url'
import { ask as ethereum, problem } from './ethereum.mjs'
import { isAddress } from './bring.mjs'
import { patiently } from './replayer.mjs'
import { explorer } from './stellar.mjs'

// Fifteen minutes. The free node forgets what a contract held after about 100 blocks, and running them takes a while.
export const REMEMBERED = 75
const at = (number) => '0x' + number.toString(16)

export async function together(items, workers, job) {
  const left = [...items]
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (left.length) await job(left.shift())
    }),
  )
}

const blocks = new Map()
/// Who called what in those blocks. Blocks already read are kept, so asking again soon costs little.
export async function lately() {
  const last = Number(await ethereum('eth_blockNumber')) - 5
  const wanted = Array.from({ length: REMEMBERED }, (_, i) => last - i)
  for (const number of blocks.keys()) if (number <= last - REMEMBERED) blocks.delete(number)
  await together(
    wanted.filter((number) => !blocks.has(number)),
    6,
    async (number) => {
      const { transactions } = await ethereum('eth_getBlockByNumber', at(number), true)
      const calls = transactions.filter((t) => t.to && t.input !== '0x')
      blocks.set(
        number,
        calls.map(({ hash, to, type }) => ({ hash, to, type, blockNumber: number })),
      )
    },
  )
  return wanted.flatMap((number) => blocks.get(number))
}

/// Takes some at random, so that nobody gets to choose the easy ones.
export function random(all, count) {
  const [left, taken] = [[...all], []]
  while (taken.length < count && left.length) taken.push(...left.splice(Math.floor(Math.random() * left.length), 1))
  return taken
}

/// Transactions sent straight to the contract. If nobody did that lately, those in which it did something for another one.
async function usedIn(address) {
  const calls = await lately()
  const straight = calls.filter((t) => t.to === address)
  if (straight.length) return { straight: true, found: straight }
  const last = Math.max(...blocks.keys())
  const logs = await ethereum('eth_getLogs', { address, fromBlock: at(last - REMEMBERED + 1), toBlock: at(last) })
  return { straight: false, found: [...new Set(logs.map((l) => l.transactionHash))].map((hash) => ({ hash })) }
}

/// `picked` hears how many it is going to try, and `result` hears each one as it comes in.
export async function fit(asked, count, { picked = () => {}, result = () => {} } = {}) {
  if (!isAddress(asked)) throw problem('wrong', 'That is not an Ethereum address')
  const address = asked.toLowerCase()
  const code = await ethereum('eth_getCode', address, 'latest')
  if (code === '0x' || code.startsWith('0xef0100')) throw problem('empty', 'There is no contract at that address on Ethereum')
  const { straight, found } = await usedIn(address)
  if (!found.length) throw problem('quiet', 'Nobody used that contract in the last fifteen minutes, so there is nothing to run again')
  const results = []
  const chosen = random(found, count)
  picked(chosen.length, straight)
  await together(chosen, 4, async ({ hash }) => {
    const r = { hash, ...(await patiently(hash, 4)) }
    results.push(r)
    result(r)
  })
  return { address, straight, found: found.length, results }
}

const percent = (share) => `${(share * 100).toFixed(1)}%`
const SAYS = {
  same: 'the same',
  depends: "can't run alone",
  different: 'DIFFERENT',
  big: 'TOO BIG for one Stellar transaction',
  kind: "a kind we can't run yet",
  'not run': 'not run, the Ethereum node was busy',
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [address = '', count = '5'] = process.argv.slice(2)
  try {
    if (!/^[1-9]\d?$/.test(count)) throw new Error('Give it an address, and a number from 1 to 99 if you like')
    const { straight, found, results } = await fit(address, Number(count), {
      picked: (n) => console.log(`Running ${n} of its latest transactions again on Stellar`),
      result: (r) =>
        console.log(`${r.hash.slice(0, 12)}…  ${SAYS[r.verdict].padEnd(18)}${r.share ? `${percent(r.share).padStart(6)}  ${explorer(r.transaction)}` : ''}`),
    })
    const shares = results.flatMap((r) => r.share ?? [])
    console.log(`\n${results.length} of ${found} transactions that ${straight ? 'called' : 'used'} it, picked at random`)
    if (shares.length) console.log(`The largest used ${percent(Math.max(...shares))} of what one Stellar transaction may use`)
    process.exitCode = results.some((r) => r.verdict === 'different') ? 1 : 0
  } catch (e) {
    console.log(e.message)
    process.exitCode = 1
  }
}
