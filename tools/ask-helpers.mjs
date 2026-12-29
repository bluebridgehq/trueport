// Asks a real Ethereum node what its built in helper contracts answer, and saves it as test data:
// node tools/ask-helpers.mjs contract/tests/helpers.json
import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { ask } from './ethereum.mjs'

const from = '0x' + '11'.repeat(20)
const hex = (b) => Buffer.from(b).toString('hex')
const word = (x) => BigInt(x).toString(16).padStart(64, '0')
const number = (h) => BigInt('0x' + h)

async function run(helper, inputs) {
  const calls = inputs.map((i) => ({ from, to: '0x' + helper.toString(16).padStart(40, '0'), input: '0x' + i, gas: '0x2dc6c0' }))
  const [r] = await ask('eth_simulateV1', { blockStateCalls: [{ calls }], validation: false }, 'latest')
  return r.calls.map((c, i) => ({ to: calls[i].to, input: calls[i].input, ok: c.status === '0x1', gas: Number(c.gasUsed), output: c.returnData }))
}

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const P = 0x30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47n
const random = () => hex(randomBytes(32))

// About half of all random r values are not on the curve, so both answers are covered.
const signatures = []
for (let i = 0; i < 40; i++) signatures.push(random() + word(27 + (i % 2)) + random() + random())
const s = number(signatures[0].slice(192))
signatures.push(signatures[0].slice(0, 192) + word(N - s), signatures[0].slice(0, 192) + word(0), signatures[0].slice(0, 192) + word(N))
signatures.push(random() + word(26) + random() + random(), signatures[0].slice(0, 150), signatures[0] + 'ff', '')

const texts = [0, 1, 55, 56, 63, 64, 65, 119, 120, 300].map((n) => hex(randomBytes(n)))

const powers = []
for (const [b, e, m] of [
  [32, 32, 32],
  [32, 1, 32],
  [1, 32, 32],
  [20, 7, 9],
  [0, 32, 32],
  [32, 0, 32],
  [32, 32, 0],
  [5, 5, 1],
])
  for (let i = 0; i < 2; i++) powers.push(word(b) + word(e) + word(m) + hex(randomBytes(b + e + m)))
powers.push(word(32) + word(32) + word(32) + random() + word(number(random()) >> 200n) + word(0), word(1) + word(1), '')

const one = word(1) + word(2)
const points = [one, word(0) + word(0)]
for (const r of await run(
  7,
  [random(), random(), random()].map((k) => one + k),
))
  points.push(r.output.slice(2))
const adds = points.flatMap((a) => points.map((b) => a + b))
adds.push(word(1) + word(3) + one, word(P + 1n) + word(2) + one, one, '')
const muls = points.map((p) => p + random())
muls.push(one + word(0), one + 'ff'.repeat(32), word(1) + word(1) + word(5))

const g2 = [
  0x198e9393920d483a7260bfb731fb5d25f1aa493335a9e71297e485b7aef312c2n,
  0x1800deef121f1e76426a00665e5c4479674322d4f75edadd46debd5cd992f6edn,
  0x090689d0585ff075ec9e99ad690c3395bc4b313370b38ef355acdadcd122975bn,
  0x12c85ea5db8c6deb4aab71808dcb408fe3d1e7690c43d37b4ce6cc0166fa7daan,
]
  .map(word)
  .join('')
const minus = (p) => p.slice(0, 64) + word(P - number(p.slice(64)))
const pairs = [
  '',
  one + g2,
  one + g2 + minus(one) + g2,
  points[2] + g2 + minus(points[2]) + g2,
  points[2] + g2 + points[3] + g2,
  word(1) + word(1) + g2,
  one + g2.slice(2),
]

const passkeys = []
for (let i = 0; i < 4; i++) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { x, y } = publicKey.export({ format: 'jwk' })
  const message = randomBytes(40)
  const signature = createSign('sha256').update(message).sign({ key: privateKey, dsaEncoding: 'ieee-p1363' })
  const digest = (await run(2, [hex(message)]))[0].output.slice(2)
  passkeys.push(digest + hex(signature) + hex(Buffer.from(x, 'base64url')) + hex(Buffer.from(y, 'base64url')))
}
passkeys.push(passkeys[0].slice(2), passkeys[0].slice(0, 64) + word(0) + passkeys[0].slice(128))

const all = []
for (const [helper, inputs] of [
  [1, signatures],
  [2, texts],
  [3, texts],
  [4, texts],
  [5, powers],
  [6, adds],
  [7, muls],
  [8, pairs],
  [0x100, passkeys],
])
  all.push(...(await run(helper, inputs)))
writeFileSync(process.argv[2], JSON.stringify(all, null, 1))
console.log(all.length, 'answers saved,', all.filter((a) => !a.ok).length, 'of them refusals')
