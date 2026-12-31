// Keeps one visitor from using up what is meant for everyone. Each may ask for a lot at once, then a bit every second.
const MOST = 1200
const BACK = 20
const VISITORS = 10_000
// What takes real work, or costs our accounts test XLM. Anything else counts as one.
const COST = {
  trueport_fit: 300,
  trueport_loanMoney: 200,
  trueport_replay: 100,
  trueport_testMoney: 60,
  trueport_original: 40,
  trueport_checkCopy: 40,
  trueport_hunt: 40,
  trueport_tradeCheck: 25,
  eth_sendRawTransaction: 30,
  eth_getLogs: 20,
}
const visitors = new Map()

/// Whether this visitor may ask for this now. Someone on their own computer always may.
export function allowed(visitor, method, now = Date.now()) {
  if (/^(::1|(::ffff:)?127\..*)$/.test(visitor)) return true
  const { left, at } = visitors.get(visitor) ?? { left: MOST, at: now }
  const has = Math.min(MOST, left + ((now - at) / 1000) * BACK)
  const cost = COST[method] ?? 1
  // Put back at the end, so the one who has been away the longest is forgotten first.
  visitors.delete(visitor)
  visitors.set(visitor, { left: has < cost ? has : has - cost, at: now })
  if (visitors.size > VISITORS) visitors.delete(visitors.keys().next().value)
  return has >= cost
}
