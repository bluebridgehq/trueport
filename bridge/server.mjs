// Serves the web page, and lets MetaMask, Foundry and other Ethereum tools talk to the contract at /rpc.
import { createHash } from 'node:crypto'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { checkPrice } from '../tools/price.mjs'
import { remember } from '../tools/liquity.mjs'
import { live, refillAll, send } from '../tools/stellar.mjs'
import { answer } from './methods.mjs'

const PORT = Number(process.env.PORT ?? 8790)
const HOST = process.env.HOST ?? '127.0.0.1'
const LONGEST = 1_000_000
const PRICE_EVERY = 5 * 60_000
const REFILL_EVERY = 60 * 60_000
const zip = promisify(gzip)
const ELSEWHERE = {
  'deployment.json': '../deployment.json',
  'ethers.mjs': '../node_modules/ethers/dist/ethers.min.js',
  'replays.csv': '../docs/replays.csv',
  'popular.csv': '../docs/popular.csv',
  'popular-contracts.csv': '../docs/popular-contracts.csv',
}
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
const SAFETY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
}

const read = (where) => readFile(new URL(where, import.meta.url))
/// Every page has the same top and bottom, kept once in web/parts.
async function whole(html) {
  const text = String(html)
  const names = [...text.matchAll(/<!-- (\w+) -->/g)].map((m) => m[1])
  const parts = Object.fromEntries(await Promise.all(names.map(async (n) => [n, String(await read(`../web/parts/${n}.html`))])))
  return Buffer.from(text.replace(/<!-- (\w+) -->/g, (_, n) => parts[n]))
}

async function page(request, response) {
  const path = request.url.split('?')[0].slice(1) || 'index'
  const name = /^\w+$/.test(path) ? path + '.html' : path
  const where = ELSEWHERE[name] ?? `../web/${name}`
  // Only plain names inside the web folder, so nothing else on this computer can be asked for.
  let file = /^(fonts\/)?[\w-]+\.\w+$/.test(name) && TYPES[extname(name)] ? await read(where).catch(() => null) : null
  if (file && extname(name) === '.html') file = await whole(file)
  if (!file) return response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
  const tag = createHash('sha256').update(file).digest('base64url')
  if (request.headers['if-none-match']?.includes(tag)) return response.writeHead(304).end()
  const small = !/font|image\/png/.test(TYPES[extname(name)]) && /gzip/.test(request.headers['accept-encoding'] ?? '')
  response.writeHead(200, {
    ...SAFETY,
    'content-type': TYPES[extname(name)],
    etag: `"${tag}"`,
    'cache-control': name.startsWith('fonts/') ? 'public, max-age=31536000' : 'no-cache',
    ...(small && { 'content-encoding': 'gzip' }),
  })
  response.end(request.method === 'HEAD' ? undefined : small ? await zip(file) : file)
}

async function calls(request, response) {
  const parts = []
  let size = 0
  for await (const part of request) {
    size += part.length
    if (size > LONGEST) return response.writeHead(413).end()
    parts.push(part)
  }
  response.setHeader('content-type', 'application/json')
  let q
  try {
    q = JSON.parse(Buffer.concat(parts))
  } catch {
    return response.writeHead(400).end('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"not JSON"}}')
  }
  // A host in front of us says who is asking.
  const visitor = request.headers['x-real-ip'] ?? request.socket.remoteAddress
  const one = (question) => answer(question, visitor)
  response.end(JSON.stringify(Array.isArray(q) ? await Promise.all(q.slice(0, 100).map(one)) : await one(q)))
}

http
  .createServer(async (request, response) => {
    response.setHeader('access-control-allow-origin', '*')
    response.setHeader('access-control-allow-headers', 'content-type')
    try {
      if (request.method === 'OPTIONS') response.end()
      else if (request.method === 'POST') await calls(request, response)
      else await page(request, response)
    } catch (e) {
      console.log(`${request.method} ${request.url}: ${e.message}`)
      if (!response.headersSent) response.writeHead(500)
      response.end()
    }
  })
  .listen(PORT, HOST, () => console.log(`Open http://localhost:${PORT}\nContract ${live.contract} on Stellar's test network`))

// The real price of XLM moves even when nobody swaps.
checkPrice()
setInterval(checkPrice, PRICE_EVERY)

// The accounts that pay for everyone, made before the first visitor needs them. And Liquity's helper sees the newest price.
const refill = async () => {
  await refillAll().catch((e) => console.log(`Our accounts were not refilled: ${e.message}`))
  await remember(send).catch((e) => console.log(`The price was not remembered: ${e.message}`))
}
refill()
setInterval(refill, REFILL_EVERY)

// One visitor's problem must not stop the page for everyone.
process.on('unhandledRejection', (e) => console.log(`unexpected: ${e?.stack ?? e}`))
