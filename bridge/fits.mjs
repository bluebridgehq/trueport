// Checks asked for on the web page: does this Ethereum contract fit on Stellar? The page asks how far each one is.
import { fit } from '../tools/fit.mjs'

const TRIES = 6
const AT_ONCE = 2
const WAITING = 8
const FRESH = 10 * 60_000
const jobs = new Map()
const line = []
let running = 0

const show = ({ address, step, picked, straight, results, problem }) => ({
  address,
  step,
  picked,
  straight,
  results,
  problem,
  place: line.indexOf(address) + 1,
})
const refuse = (address, why, message) => ({ address, step: 'done', results: [], problem: { why, message } })

async function work(job) {
  running++
  job.step = 'reading'
  try {
    await fit(job.address, TRIES, {
      picked: (picked, straight) => Object.assign(job, { step: 'running', picked, straight }),
      result: ({ hash, verdict, share, transaction }) => job.results.push({ hash, verdict, share, transaction }),
    })
    console.log(`checked ${job.address}: ${job.results.map((r) => r.verdict).join(', ')}`)
  } catch (e) {
    job.problem = { why: e.why || 'unexpected', message: e.message }
    console.log(`could not check ${job.address}: ${e.message}`)
  }
  Object.assign(job, { step: 'done', at: Date.now() })
  running--
  next()
}

function next() {
  while (running < AT_ONCE && line.length) work(jobs.get(line.shift()))
}

const real = (asked) => typeof asked === 'string' && /^0x[0-9a-f]{40}$/i.test(asked)
function shared(address) {
  const old = jobs.get(address)
  if (old && (old.step !== 'done' || (!old.problem && Date.now() - old.at < FRESH))) return old
}

/// Whether asking for this check starts new work, which is what we limit.
export const startsWork = ([asked]) => real(asked) && !shared(asked.toLowerCase())

/// Starts a check. Someone who asks for one that is running, or finished lately, shares it.
export function startFit([asked]) {
  if (!real(asked)) return refuse(asked, 'wrong', 'That is not an Ethereum address')
  const address = asked.toLowerCase()
  const old = shared(address)
  if (old) return show(old)
  if (line.length >= WAITING) return refuse(address, 'busy', 'A lot of people are checking right now. Please try again in a minute')
  for (const [a, job] of jobs) if (job.step === 'done' && jobs.size > 200) jobs.delete(a)
  const job = { address, step: 'waiting', results: [] }
  jobs.set(address, job)
  line.push(address)
  next()
  return show(job)
}

export function fitState([address]) {
  const job = jobs.get(String(address).toLowerCase())
  return job ? show(job) : null
}
