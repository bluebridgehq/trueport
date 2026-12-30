// Uses the bridge the way any Ethereum app would, with ethers: node bridge/test/tools.mjs [address of the bridge]
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Contract, JsonRpcProvider, Wallet, formatEther, formatUnits, parseEther } from 'ethers'

const live = JSON.parse(readFileSync(new URL('../../deployment.json', import.meta.url)))
const provider = new JsonRpcProvider(process.argv[2] ?? 'http://localhost:8790', live.chainId, { staticNetwork: true, pollingInterval: 1000 })
const { router, weth, pair } = live.uniswap
const dollars = (wallet) =>
  new Contract(
    live.usdc.ethereum,
    [
      'function balanceOf(address) view returns (uint256)',
      'function symbol() view returns (string)',
      'function transfer(address, uint256) returns (bool)',
      'function approve(address, uint256) returns (bool)',
      'event Transfer(address indexed from, address indexed to, uint256 value)',
    ],
    wallet,
  )
const exchange = (wallet) =>
  new Contract(
    router,
    [
      'function getAmountsOut(uint256, address[]) view returns (uint256[])',
      'function swapExactETHForTokens(uint256, address[], address, uint256) payable returns (uint256[])',
      'function swapExactTokensForETH(uint256, uint256, address[], address, uint256) returns (uint256[])',
    ],
    wallet,
  )
const step = (what) => console.log('ok  ' + what)

const PATIENCE = 90_000
const path = [weth, live.usdc.ethereum]
const soon = () => Math.floor(Date.now() / 1000) + 1200

async function funded() {
  const wallet = Wallet.createRandom(provider)
  await provider.send('trueport_testMoney', [wallet.address])
  assert.equal(await provider.getBalance(wallet.address), parseEther('50'))
  return wallet
}

async function swaps(type, wallet) {
  const [usdc, uniswap] = [dollars(wallet), exchange(wallet)]
  const [, offer] = await uniswap.getAmountsOut(parseEther('1'), path)
  const sent = await uniswap.swapExactETHForTokens((offer * 95n) / 100n, path, wallet.address, soon(), {
    value: parseEther('1'),
    type,
    ...(type < 2 && { gasPrice: 0 }),
  })
  const receipt = await sent.wait(1, PATIENCE)
  const got = await usdc.balanceOf(wallet.address)
  assert.equal(receipt.status, 1)
  assert(got >= (offer * 95n) / 100n)
  assert(receipt.logs.some((l) => l.address.toLowerCase() === pair.toLowerCase()))
  step(`signature type ${type}: 1 XLM became ${formatUnits(got, 7)} USDC, ${receipt.gasUsed} gas, ${receipt.logs.length} events`)
  return usdc
}

async function swapsBack(usdc, wallet) {
  const uniswap = exchange(wallet)
  const all = await usdc.balanceOf(wallet.address)
  const [there, before] = [[...path].reverse(), await provider.getBalance(wallet.address)]
  const least = ((await uniswap.getAmountsOut(all, there))[1] * 95n) / 100n
  const trade = [all, least, there, wallet.address, soon()]
  await assert.rejects(uniswap.swapExactTokensForETH(...trade), (e) => e.code === 'CALL_EXCEPTION')
  await (await usdc.approve(router, all)).wait(1, PATIENCE)
  await (await uniswap.swapExactTokensForETH(...trade)).wait(1, PATIENCE)
  const got = (await provider.getBalance(wallet.address)) - before
  assert.equal(await usdc.balanceOf(wallet.address), 0n)
  assert(got >= least)
  step(`and back: ${formatUnits(all, 7)} USDC became ${formatEther(got)} XLM, but only once Uniswap was allowed to take it`)
}

async function payment(usdc, from) {
  assert.equal(await usdc.symbol(), 'USDC')
  const shop = Wallet.createRandom().address
  const paid = await (await usdc.transfer(shop, 1000)).wait(1, PATIENCE)
  const seen = await usdc.queryFilter(usdc.filters.Transfer(from, shop), paid.blockNumber, paid.blockNumber)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].transactionHash, paid.hash)
  assert.equal(seen[0].args.value, 1000n)
  step('a payment is found again by searching the events')
}

async function mistakes(wallet) {
  const shop = Wallet.createRandom().address
  const plain = { to: shop, value: 1, gasLimit: 21000, gasPrice: 0, type: 0 }
  await assert.rejects(dollars(wallet).transfer(shop, 10n ** 15n), (e) => e.code === 'CALL_EXCEPTION' && /Not enough balance/.test(e.reason))
  await assert.rejects(wallet.sendTransaction({ ...plain, value: parseEther('5000') }), (e) => e.code === 'INSUFFICIENT_FUNDS')
  await assert.rejects(wallet.sendTransaction({ ...plain, nonce: 0 }), (e) => e.code === 'NONCE_EXPIRED')
  await assert.rejects(provider.broadcastTransaction(await Wallet.createRandom().signTransaction({ ...plain, nonce: 0, chainId: 1 })), /invalid chain id/)
  step('mistakes are refused with the words Ethereum tools expect')
}

async function together(wallet) {
  const shop = Wallet.createRandom().address
  const nonce = await wallet.getNonce()
  const both = [0, 1].map((i) =>
    wallet.sendTransaction({ to: shop, value: parseEther('1'), nonce: nonce + i, gasLimit: 21000, gasPrice: 0, type: 0 }).then((t) => t.wait(1, PATIENCE)),
  )
  assert.deepEqual(
    (await Promise.all(both)).map((r) => r.status),
    [1, 1],
  )
  assert.equal(await provider.getBalance(shop), parseEther('2'))
  step('two payments sent at once both arrive')
}

// Its own code is `PUSH32 time PUSH32 block ADD`, then it answers with the sum.
async function holdsTheTime(wallet) {
  const data = '0x607f5f5342600152607f6021534360225266015f5260205ff360c81b60425260495ff3'
  const { contractAddress: to, blockNumber } = await (await wallet.sendTransaction({ data, maxFeePerGas: 0, maxPriorityFeePerGas: 0 })).wait(1, PATIENCE)
  const [, time, block] = /^0x7f(.{64})7f(.{64})015f5260205ff3$/.exec(await provider.getCode(to)).map((n) => BigInt('0x' + n.replace('0x', '')))
  const made = await provider.getBlock(blockNumber)
  assert.equal(block, BigInt(blockNumber))
  assert.equal(time, BigInt(made.timestamp))
  assert.equal(BigInt(await provider.call({ to })), time + block)
  step('a contract that writes the time and the block into its own code can be created')
}

await Promise.all(
  [0, 1, 2].map(async (type) => {
    const wallet = await funded()
    const usdc = await swaps(type, wallet)
    if (type === 0) await payment(usdc, wallet.address)
    if (type === 1) await Promise.all([mistakes(wallet), swapsBack(usdc, wallet)])
    if (type === 2) {
      await together(wallet)
      await holdsTheTime(wallet)
    }
  }),
)
provider.destroy()
