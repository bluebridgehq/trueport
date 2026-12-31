// Talks to the contract through /rpc, and to the person's wallet.
export const RPC = location.origin + '/rpc'
export const CHAIN = '0x778f87'
const NETWORK = {
  chainId: CHAIN,
  chainName: 'Trueport on Stellar (test)',
  rpcUrls: [RPC],
  nativeCurrency: { name: 'XLM', symbol: 'XLM', decimals: 18 },
}
const CALLS = {
  balanceOf: '0x70a08231',
  allowance: '0xdd62ed3e',
  approve: '0x095ea7b3',
  getReserves: '0x0902f1ac',
  getAmountsOut: '0xd06ca61f',
  swapExactETHForTokens: '0x7ff36ab5',
  swapExactTokensForETH: '0x18cbafe5',
}

export const live = await fetch('/deployment.json').then((r) => r.json())
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const same = (a, b) => a?.toLowerCase() === b?.toLowerCase()
export const word = (v) => BigInt(v).toString(16).padStart(64, '0')
const words = (h) =>
  h
    .slice(2)
    .match(/.{64}/g)
    .map((w) => BigInt('0x' + w))
const path = (back) => {
  const coins = [word(live.uniswap.weth), word(live.usdc.ethereum)]
  return word(2) + (back ? coins.reverse() : coins).join('')
}
const stroops = (n) => BigInt(Math.round(n * 1e7))
const wei = (xlm) => stroops(xlm) * 10n ** 11n

export async function rpc(method, params = []) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body }).catch(() => null)
  if (!r?.ok) throw new Error("This site isn't answering right now. Please try again in a moment.")
  const { error, result } = await r.json()
  if (error) throw Object.assign(new Error(error.message), error)
  return result
}
export const read = async (to, data) => words(await rpc('eth_call', [{ to, data }, 'latest']))

/// What the pool holds, in XLM and USDC.
export async function pool() {
  const [xlm, usdc] = await read(live.uniswap.pair, CALLS.getReserves)
  return [Number(xlm) / 1e18, Number(usdc) / 1e7]
}

const found = []
addEventListener('eip6963:announceProvider', (e) => found.push(e.detail))
dispatchEvent(new Event('eip6963:requestProvider'))

let provider
let listening
export let me = null
export let temporary = false
export const hasMetaMask = () => found.some((p) => /^io\.metamask/.test(p.info.rdns)) || !!window.ethereum

async function choose() {
  await provider.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] })
  return (await provider.request({ method: 'eth_accounts' }))[0]
}

/// Whether the wallet can reach the contract. One that saved this network from an older link cannot.
const reaches = () =>
  Promise.race([
    provider.request({ method: 'eth_call', params: [{ to: live.uniswap.pair, data: CALLS.getReserves }, 'latest'] }).then(
      (r) => r?.length > 2,
      () => false,
    ),
    sleep(12_000).then(() => false),
  ])

async function onNetwork() {
  if ((await provider.request({ method: 'eth_chainId' })) !== CHAIN) {
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN }] })
    } catch (e) {
      if (e.code === 4001) throw e
      return provider.request({ method: 'wallet_addEthereumChain', params: [NETWORK] })
    }
  }
  if (await reaches()) return
  await rpc('eth_chainId')
  // MetaMask keeps the first address it saved for a network, so only the person can clear it.
  throw new Error(
    'MetaMask saved this network from an older link that no longer works. In MetaMask, switch to Ethereum, open the list of networks and delete the one with "on Stellar" in its name. Then try again here.',
  )
}

/// Connects MetaMask. `changed` hears about it when the person picks another account there.
export async function connect(changed) {
  const wanted = found.find((p) => /^io\.metamask/.test(p.info.rdns))?.provider ?? window.ethereum
  if (!wanted) throw new Error("MetaMask isn't in this browser. Open this page where you use it, or try a temporary wallet.")
  if (listening !== wanted) {
    listening = wanted
    wanted.on?.('accountsChanged', ([account]) => {
      if (provider !== wanted || temporary) return
      me = account ?? null
      changed()
    })
  }
  const before = provider
  provider = wanted
  try {
    const account = await choose()
    await onNetwork()
    me = account
    temporary = false
  } catch (e) {
    // They said no, so whatever they were using before still works.
    provider = before
    throw e
  }
}

/// A wallet made in this page, for someone without MetaMask. It is gone when the tab is closed.
export async function useTemporary() {
  const { makeWallet } = await import('./temporary.mjs')
  provider = makeWallet(rpc, CHAIN)
  ;[me] = await provider.request({ method: 'eth_accounts' })
  temporary = true
}

export async function balances() {
  const [xlm, [usdc]] = await Promise.all([rpc('eth_getBalance', [me, 'latest']), read(live.usdc.ethereum, CALLS.balanceOf + word(me))])
  return { xlm: Number(BigInt(xlm)) / 1e18, usdc: Number(usdc) / 1e7 }
}

export const getTestMoney = () => rpc('trueport_testMoney', [me])

/// Makes sure the wallet is on our network, with the account it has open now.
export async function ready() {
  const [account] = await provider.request({ method: 'eth_accounts' })
  if (!same(account, me)) me = account ?? (await choose())
  await onNetwork()
}

/// Has the wallet sign and send what `make` gives, and waits. Resolves to what became of it on Stellar.
async function sign(make, tell, refused) {
  const send = () => provider.request({ method: 'eth_sendTransaction', params: [{ from: me, ...make() }] })
  const hash = await send().catch(async (e) => {
    // MetaMask sometimes forgets which account it allowed.
    if (e?.code !== 4100) throw e
    tell('MetaMask needs you to pick the account again.')
    me = await choose()
    return send()
  })
  tell('Signed. Stellar is checking it, which takes a few seconds.')
  for (let i = 0; i < 90; i++) {
    const t = await rpc('trueport_transaction', [hash])
    if (t && !t.waiting) {
      if (t.failed) throw new Error(t.failed)
      if (!t.ok) throw new Error(refused)
      if (!same(t.signer, me)) throw new Error('The contract found a different signer: ' + t.signer)
      return t
    }
    await sleep(1000)
  }
  throw new Error('Stellar has not answered yet. Your balance will show it when it does.')
}

/// Has the wallet sign one transaction for a contract, or for creating one when there is no `to`.
export async function transact(transaction, tell, asking = 'Waiting for you in MetaMask.') {
  await ready()
  tell(temporary ? 'Signing it.' : asking)
  return sign(() => transaction, tell, 'The contract refused it. Nothing changed.')
}

/// Swaps through the original Uniswap router: XLM for USDC, or USDC for XLM when `back` is set.
export async function swap(amount, back, tell) {
  await ready()
  const { router } = live.uniswap
  const given = back ? stroops(amount) : wei(amount)
  const moved = 'Uniswap refused the swap, because the price moved. Please try again.'
  // Uniswap may only take the USDC its owner allowed it to. We ask for the exact amount, so each swap back is signed twice.
  const [allowed] = back ? await read(live.usdc.ethereum, CALLS.allowance + word(me) + word(router)) : [given]
  if (allowed < given) {
    tell(temporary ? 'Letting Uniswap take your USDC.' : 'MetaMask will ask twice. First, let Uniswap take your USDC.')
    await sign(() => ({ to: live.usdc.ethereum, data: CALLS.approve + word(router) + word(given) }), tell, moved)
  }
  const offered = (await read(router, CALLS.getAmountsOut + word(given) + word(64) + path(back))).at(-1)
  const least = word((offered * 98n) / 100n)
  const until = word(Math.floor(Date.now() / 1000) + 1200)
  tell(temporary ? 'Signing it.' : allowed < given ? 'Now approve the swap in MetaMask.' : 'Waiting for you in MetaMask.')
  const { stellar } = await sign(
    () =>
      back
        ? { to: router, data: CALLS.swapExactTokensForETH + word(given) + least + word(160) + word(me) + until + path(back) }
        : { to: router, value: '0x' + given.toString(16), data: CALLS.swapExactETHForTokens + least + word(128) + word(me) + until + path(back) },
    tell,
    moved,
  )
  return stellar
}

/// Turns an error into something a person can act on.
export function explain(e) {
  if (e?.code === 4001) return 'You cancelled it in MetaMask. Press the button to try again.'
  if (e?.code === -32002) return 'MetaMask is already waiting for you. Open it from your browser bar.'
  const text = e?.data?.message || e?.message || String(e)
  if (/nonce/i.test(text) && !temporary)
    return 'MetaMask remembers an older version of this test network. In MetaMask open Settings, then Developer tools (or Advanced), choose "Clear activity tab data", and try again.'
  return text
}
