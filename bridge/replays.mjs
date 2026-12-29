// Replays asked for on the web page. Each one takes several seconds, so the page asks how far it is.
import { recent, isHash, replay } from '../tools/replayer.mjs'

const AT_ONCE = 4
const WAITING = 12
const FRESH = 20_000
const jobs = new Map()
const line = []
let running = 0

const show = ({ hash, step, contracts, result, problem }) => ({ hash, step, contracts, result, problem, place: line.indexOf(hash) + 1 })
const refuse = (hash, why, message) => ({ hash, step: 'done', problem: { why, message } })

async function work(job) {
  running++
  try {
    job.result = await replay(job.hash, (step, contracts) => Object.assign(job, { step, contracts }))
    console.log(`replayed ${job.hash}: ${job.result.verdict} ${job.result.transaction ?? ''}`)
  } catch (e) {
    job.problem = { why: e.why || 'unexpected', message: e.message }
    console.log(`could not replay ${job.hash}: ${e.message}`)
  }
  Object.assign(job, { step: 'done', at: Date.now() })
  running--
  next()
}

function next() {
  while (running < AT_ONCE && line.length) work(jobs.get(line.shift()))
}

/// Starts a replay. Someone who asks for one that is running, or only just finished, shares it.
export function startReplay([asked]) {
  if (typeof asked !== 'string' || !isHash(asked)) return refuse(asked, 'wrong', 'That is not an Ethereum transaction')
  const hash = asked.toLowerCase()
  const old = jobs.get(hash)
  if (old && (old.step !== 'done' || (old.result && Date.now() - old.at < FRESH))) return show(old)
  if (line.length >= WAITING) return refuse(hash, 'busy', 'A lot of people are comparing right now. Please try again in a minute')
  for (const [h, job] of jobs) if (job.step === 'done' && jobs.size > 500) jobs.delete(h)
  const job = { hash, step: 'waiting' }
  jobs.set(hash, job)
  line.push(hash)
  next()
  return show(job)
}

export function replayState([hash]) {
  const job = jobs.get(String(hash).toLowerCase())
  return job ? show(job) : null
}

/// The hash of a random transaction Ethereum finished less than a minute ago.
export const another = async () => (await recent(1))[0]
