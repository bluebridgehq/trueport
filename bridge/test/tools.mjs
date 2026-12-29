// Uses the bridge the way any Ethereum app would, with ethers: node bridge/test/tools.mjs [address of the bridge]
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Contract, JsonRpcProvider, Wallet, formatEther, formatUnits, parseEther } from 'ethers'

const live = JSON.parse(readFileSync(new URL('../../deployment.json', import.meta.url)))
const provider = new JsonRpcProvider(process.argv[2] ?? 'http://localhost:8790', live.chainId, { staticNetwork: true, pollingInterval: 1000 })
const wallet = Wallet.createRandom(provider)
const { router, weth, pair } = live.uniswap
const usdc = new Contract(live.usdc.ethereum, ['function balanceOf(address) view returns (uint256)', 'function symbol() view returns (string)', 'function transfer(address, uint256) returns (bool)', 'event Transfer(address indexed from, address indexed to, uint256 value)'], wallet)
const uniswap = new Contract(router, ['function getAmountsOut(uint256, address[]) view returns (uint256[])', 'function swapExactETHForTokens(uint256, address[], address, uint256) payable returns (uint256[])'], wallet)
const step = (what) => console.log('ok  ' + what)

await provider.send('verbatim_testMoney', [wallet.address])
assert.equal(await provider.getBalance(wallet.address), parseEther('50'))
step(`a new wallet holds ${formatEther(await provider.getBalance(wallet.address))} XLM`)
assert.equal(await usdc.symbol(), 'USDC')

const path = [weth, live.usdc.ethereum]
const soon = () => Math.floor(Date.now() / 1000) + 1200
for (const type of [0, 1, 2]) {
  const [, offer] = await uniswap.getAmountsOut(parseEther('5'), path)
  const before = await usdc.balanceOf(wallet.address)
  const sent = await uniswap.swapExactETHForTokens(offer, path, wallet.address, soon(), { value: parseEther('5'), type, ...(type < 2 && { gasPrice: 0 }) })
  const receipt = await sent.wait()
  assert.equal(receipt.status, 1)
  assert.equal((await usdc.balanceOf(wallet.address)) - before, offer)
  assert(receipt.logs.some((l) => l.address === pair || l.address.toLowerCase() === pair))
  step(`signature type ${type}: 5 XLM became ${formatUnits(offer, 7)} USDC, ${receipt.gasUsed} gas, ${receipt.logs.length} events`)
}

const shop = Wallet.createRandom().address
const paid = await (await usdc.transfer(shop, 1000)).wait()
const seen = await usdc.queryFilter(usdc.filters.Transfer(wallet.address, shop), paid.blockNumber, paid.blockNumber)
assert.equal(seen.length, 1)
assert.equal(seen[0].transactionHash, paid.hash)
assert.equal(seen[0].args.value, 1000n)
step('a payment is found again by searching the events')

await assert.rejects(usdc.transfer(shop, 10n ** 15n), (e) => e.code === 'CALL_EXCEPTION' && /Not enough balance/.test(e.reason))
await assert.rejects(wallet.sendTransaction({ to: shop, value: parseEther('5000'), gasLimit: 21000, gasPrice: 0, type: 0 }), (e) => e.code === 'INSUFFICIENT_FUNDS')
await assert.rejects(wallet.sendTransaction({ to: shop, value: 1, nonce: 0, gasLimit: 21000, gasPrice: 0, type: 0 }), (e) => e.code === 'NONCE_EXPIRED')
const forOther = await Wallet.createRandom().signTransaction({ to: shop, value: 1, nonce: 0, gasLimit: 21000, gasPrice: 0, type: 0, chainId: 1 })
await assert.rejects(provider.broadcastTransaction(forOther), /invalid chain id/)
step('mistakes are refused with the words Ethereum tools expect')

const nonce = await wallet.getNonce()
const both = await Promise.all([0, 1].map((i) => wallet.sendTransaction({ to: shop, value: parseEther('1'), nonce: nonce + i, gasLimit: 21000, gasPrice: 0, type: 0 }).then((t) => t.wait())))
assert.deepEqual(both.map((r) => r.status), [1, 1])
assert.equal(await provider.getBalance(shop), parseEther('2'))
step('two payments sent at once both arrive')
provider.destroy()
