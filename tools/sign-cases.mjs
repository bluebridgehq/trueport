// Signs transactions the way an Ethereum wallet does, some of them honest and some tampered with:
// node tools/sign-cases.mjs contract/tests/signed.json
import { writeFileSync } from 'node:fs'
import { Transaction, Wallet, decodeRlp, encodeRlp, parseEther, toBeHex } from 'ethers'

// A key made up for these tests. It has never held anything.
const wallet = new Wallet('0x' + '5e'.repeat(32))
const friend = '0x' + '07'.repeat(20)
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const pay = { to: friend, value: parseEther('1'), nonce: 0, gasLimit: 60000, gasPrice: 0, chainId: 7835527 }
const places = [{ address: friend, storageKeys: ['0x' + '01'.repeat(32)] }]
const sign = (t) => wallet.signTransaction(t)

// Changes the fields inside a signed transaction and leaves the signature as it was.
function change(raw, edit) {
  const typed = parseInt(raw.slice(2, 4), 16) < 0xc0
  const fields = decodeRlp(typed ? '0x' + raw.slice(4) : raw)
  edit(fields)
  return (typed ? raw.slice(0, 4) : '0x') + encodeRlp(fields).slice(2)
}

const honest = {
  legacy: await sign({ ...pay, type: 0 }),
  access_list: await sign({ ...pay, type: 1, accessList: places }),
  fee_market: await sign({ ...pay, type: 2, gasPrice: undefined, maxFeePerGas: 0, maxPriorityFeePerGas: 0, accessList: places }),
}
// Whoever holds a signature can work out a second one that fits the same key.
const twin = (raw) =>
  change(raw, (f) => {
    const [v, s] = [f.length - 3, f.length - 1]
    f[s] = toBeHex(N - BigInt(f[s]), 32)
    f[v] = f.length === 9 ? toBeHex(BigInt(f[v]) % 2n ? BigInt(f[v]) + 1n : BigInt(f[v]) - 1n) : f[v] === '0x' ? '0x01' : '0x'
  })

// The swap shown on the web page, exactly as it was signed. Stellar transaction 64e5eb10…
const swap =
  '0xf90150808083022c749426e45612ce66a301c0b4437b33e6c32a733f7ee0888ac7230489e80000b8e47ff36ab500000000000000000000000000000000000000000000000000000000009d4766000000000000000000000000000000000000000000000000000000000000008000000000000000000000000052a42369768a51851a695c30bdc1e3e43c1ac2b2000000000000000000000000000000000000000000000000000000006b330f6e00000000000000000000000000000000000000000000000000000000000000020000000000000000000000000b1d868f05c5193ca1c6ebed85feaec1b96a8636000000000000000000000000a01e13028c2320d9db67265611f7ac8ad7289a1183ef1f32a0422942447294f2e325ee9801b9212a8e70b777eea812ad1b3ecb2ffff0cab66aa0555153afffda9dd41cda3777969846502ea9374e20f03f3fc7be2121c59c5d6b'

const cases = {
  signer: wallet.address,
  friend,
  honest,
  twins: Object.fromEntries(Object.entries(honest).map(([k, raw]) => [k, twin(raw)])),
  other_network: await sign({ ...pay, type: 0, chainId: 1 }),
  no_network: await sign({ ...pay, type: 0, chainId: 0 }),
  tip: await sign({ ...pay, type: 2, gasPrice: undefined, maxFeePerGas: 2e9, maxPriorityFeePerGas: 1e9 }),
  swap: { raw: swap, signer: Transaction.from(swap).from, changed: change(swap, (f) => (f[4] = toBeHex(parseEther('99')))) },
}
cases.swap.changed_signer = Transaction.from(cases.swap.changed).from
writeFileSync(process.argv[2], JSON.stringify(cases, null, 1) + '\n')
