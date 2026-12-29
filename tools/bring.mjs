// Brings a contract that already exists on Ethereum to Stellar, from the bytes that created it there.
//   npm run bring 0x…             creates it on Stellar and compares the two
//   npm run bring 0x… 0xa=0xb     the same, but gives it address b where it was given a on Ethereum
import { fileURLToPath } from 'node:url'
import { AbiCoder, Interface, ParamType, getAddress } from 'ethers'
import { ask as ethereum, askAll, problem } from './ethereum.mjs'
import { ask, bytes, hex, maybe, word } from './stellar.mjs'

const SOURCES = 'https://sourcify.dev/server/v2/contract/1/'
const WANTED = 'creationBytecode.onchainBytecode,creationBytecode.transformationValues,runtimeBytecode.immutableReferences,compilation.name,proxyResolution,abi'
const ANYONE = '0x' + '11'.repeat(20)
export const isAddress = (a) => /^0x[0-9a-f]{40}$/i.test(a)

const library = new Map()
/// What Sourcify, a public library of contract sources, knows about a contract. Nothing, if nobody published it.
async function published(address) {
  if (library.has(address)) return library.get(address)
  const known = await lookUp(address)
  if (library.size > 200) library.clear()
  library.set(address, known)
  return known
}

async function lookUp(address) {
  const r = await fetch(`${SOURCES}${address}?fields=${WANTED}`, { signal: AbortSignal.timeout(15000) }).catch(() => null)
  if (r?.status === 404) return {}
  if (!r?.ok) throw problem('sources', 'The public library of contract sources is not answering. Please try again in a minute')
  const { creationBytecode: made, runtimeBytecode: runs, compilation, proxyResolution: front, abi } = await r.json()
  return {
    name: compilation?.name,
    abi: abi ?? [],
    creation: made?.onchainBytecode ?? null,
    given: made?.transformationValues?.constructorArguments ?? '0x',
    fixed: Object.values(runs?.immutableReferences ?? {}).flat(),
    behind: front?.isProxy ? front.implementations?.[0] : null,
  }
}

/// Addresses the contract was given when it was created that are contracts on Ethereum too.
async function pointsAt(given, abi) {
  const inputs = abi.find((x) => x.type === 'constructor')?.inputs ?? []
  if (given === '0x' || !inputs.length) return []
  const found = []
  const look = (type, value) => {
    if (type.baseType === 'array') for (const v of value) look(type.arrayChildren, v)
    else if (type.baseType === 'tuple') type.components.forEach((c, i) => look(c, value[i]))
    else if (type.type === 'address') found.push(value.toLowerCase())
  }
  const types = inputs.map((i) => ParamType.from(i))
  AbiCoder.defaultAbiCoder()
    .decode(types, given)
    .forEach((v, i) => look(types[i], v))
  const all = [...new Set(found)].filter((a) => BigInt(a) > 0n)
  const codes = await askAll(all.map((a) => ['eth_getCode', [a, 'latest']]))
  return all.filter((_, i) => codes[i] !== '0x')
}

/// Ten bytes that hand over the code behind them and do nothing else.
const plainCopy = (code) => '0x61' + ((code.length - 2) / 2).toString(16).padStart(4, '0') + '80600a5f395ff3' + code.slice(2)

async function tryIt(creation) {
  try {
    const { ok, gas_used } = await ask('view', bytes(ANYONE), maybe(null), word(0), bytes(creation))
    return { ok, gas: Number(gas_used) }
  } catch (e) {
    if (e.why === 'big') throw problem('big', 'It is too big. Creating it needs more than one Stellar transaction may use')
    throw e
  }
}

/// Finds a contract on Ethereum and works out how to create it on Stellar. `how` is `created` when the bytes that
/// created it there also work here, and `copied` when only its code can be carried over, without its setup.
/// `instead` swaps addresses it was given at creation, for contracts that already have a copy on Stellar.
export async function original(asked, instead = {}) {
  if (!isAddress(asked)) throw problem('wrong', 'That is not an Ethereum address')
  let address = asked.toLowerCase()
  let front = null
  let known = await published(address)
  // Many apps put a small front door before the real contract, which only passes calls on. The real one is what matters.
  if (known.behind && isAddress(known.behind.address)) {
    front = { address: getAddress(address), name: known.name }
    address = known.behind.address.toLowerCase()
    known = await published(address)
  }
  const code = (await ethereum('eth_getCode', address, 'latest')).toLowerCase()
  if (code === '0x' || code.startsWith('0xef0100'))
    throw problem('empty', 'There is no contract at that address on Ethereum. It may be an ordinary wallet, or be on another network')
  const found = { address: getAddress(address), front, name: known.name ?? null, size: code.length / 2 - 1, starts: code.slice(0, 122), abi: known.abi ?? [] }
  if (known.creation) {
    let { given } = known
    for (const [there, here] of Object.entries(instead)) given = given.replaceAll(there.slice(2).toLowerCase(), here.slice(2).toLowerCase())
    const creation = known.creation.slice(0, known.creation.length - given.length + 2) + given.slice(2)
    const { ok, gas } = await tryIt(creation)
    if (ok) return { ...found, how: 'created', creation, gas, pointsAt: await pointsAt(given, known.abi).catch(() => []) }
  }
  const { ok, gas } = await tryIt(plainCopy(code))
  if (!ok) throw problem('refused', 'Its code is of a kind that cannot be copied')
  return { ...found, how: 'copied', why: known.creation ? 'setup' : 'unpublished', creation: plainCopy(code), gas, pointsAt: [] }
}

/// Compares the code at an address on Stellar with the original on Ethereum, byte by byte. A contract may write a few
/// values into its own code when it is created, such as its own address. Those places are counted apart.
export async function compare(address, here) {
  const [{ fixed = [] }, there, ours] = await Promise.all([
    published(address.toLowerCase()).catch(() => ({})),
    ethereum('eth_getCode', address, 'latest'),
    ask('code', bytes(here)).then(hex),
  ])
  const [a, b] = [there, ours].map((h) => Buffer.from(h.slice(2), 'hex'))
  const own = new Set(fixed.flatMap(({ start, length }) => Array.from({ length }, (_, i) => start + i)))
  let [different, written] = [0, 0]
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) own.has(i) ? written++ : different++
  return { size: a.length, here: b.length, different, written, same: b.length > 0 && different === 0 }
}

const FIRST = ['name', 'symbol', 'decimals', 'version', 'VERSION', 'totalSupply', 'owner']
const shown = (v) => (typeof v === 'object' ? JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x)) : String(v))

/// Asks the copy on Stellar a few of its own questions, the ones that need nothing filled in.
export async function answers(address, here, most = 6) {
  const { abi = [] } = await published(address.toLowerCase())
  const app = new Interface(abi)
  const asks = app.fragments.filter((f) => f.type === 'function' && f.constant && !f.inputs.length && f.outputs.length)
  const rank = (f) => (FIRST.indexOf(f.name) + 1 || 99) - 1
  asks.sort((a, b) => rank(a) - rank(b))
  const got = await Promise.all(
    asks.slice(0, 16).map(async (f) => {
      const r = await ask('view', bytes(ANYONE), maybe(here), word(0), bytes(app.encodeFunctionData(f)))
      const value = r.ok && app.decodeFunctionResult(f, hex(r.output))
      return value && { name: f.name, value: shown(value.length === 1 ? value[0] : [...value]) }
    }),
  )
  return got.filter((a) => a && a.value !== '').slice(0, most)
}

async function command([asked, ...swaps]) {
  const instead = Object.fromEntries(swaps.map((s) => s.split('=')))
  if (!asked || !Object.entries(instead).flat().every(isAddress)) return console.log('Use: npm run bring 0x…, or npm run bring 0x… 0xthere=0xhere')
  const { act } = await import('./app.mjs')
  const { explorer, payer, send } = await import('./stellar.mjs')
  const c = await original(asked, instead)
  const count = (n) => n.toLocaleString('en')
  if (c.front) console.log(`${c.front.address} is only a front door (${c.front.name}). This is the contract behind it`)
  console.log(`${c.name ?? 'A contract nobody has published the source of'}\n  https://etherscan.io/address/${c.address}`)
  if (c.how === 'copied')
    console.log(
      `  ${c.why === 'setup' ? 'Its setup does not work here, because it needs something that is not on Stellar' : 'Nobody has published how it was created'}, so this copies its code and starts empty`,
    )
  for (const a of c.pointsAt) console.log(`  It points at ${a}, which is on Ethereum. If that is on Stellar too, add ${a}=0x… to use it`)
  const r = await act(send, await payer(), 'Creating it', null, 0, c.creation)
  const here = hex(r.value.created)
  console.log(`Created at ${here}\n  ${explorer(r.hash)}\n  ${count(Number(r.value.gas_used))} gas, ${r.fee.toFixed(4)} XLM`)
  const { size, different, written, same } = await compare(c.address, here)
  if (same) console.log(`SAME: all ${count(size)} bytes match Ethereum${written ? `, apart from ${written} it wrote into itself when it was created` : ''}`)
  else console.log(`DIFFERENT: ${count(different)} of ${count(size)} bytes`)
  for (const { name, value } of await answers(c.address, here).catch(() => [])) console.log(`  ${name}: ${value.slice(0, 90)}`)
  process.exitCode = same ? 0 : 1
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await command(process.argv.slice(2)).catch((e) => ((process.exitCode = 1), console.log(e.message)))
