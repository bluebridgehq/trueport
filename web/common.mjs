// What every page shares: the 3D rooms, the menu and a few small helpers.
import { Building } from './building.mjs'

export const $ = (id) => document.getElementById(id)
export const all = (q) => [...document.querySelectorAll(q)]
export const write = (el, text) => el.textContent !== text && (el.textContent = text)
export const press = (el, on) => el.setAttribute('aria-pressed', String(on))
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`
export const ON_STELLAR = 'https://stellar.expert/explorer/testnet/tx/'
export const ON_ETHEREUM = 'https://etherscan.io/'
export const calm = matchMedia('(prefers-reduced-motion: reduce)')

export const rooms = Object.fromEntries(all('[data-room]').map((e) => [e.dataset.room, e]))
export let building = null
const canvas = $('canvas')
let state

// Without 3D the page still works, as text.
function build() {
  const tags = all('.tag').map((el) => {
    const { at, floor } = el.dataset
    return { el, room: el.parentNode.dataset.room, floor: Number(floor), at: at.includes(',') ? at.split(',').map(Number) : at }
  })
  try {
    building = new Building(canvas, rooms, tags, state)
    delete document.body.dataset.flat
  } catch (e) {
    console.warn(e)
    document.body.dataset.flat = 'yes'
  }
}

/// Draws the rooms on this page. Gives back a function that changes what they show.
export function openRooms(first) {
  state = first
  build()
  return (next) => {
    Object.assign(state, next)
    building?.set(state)
  }
}
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  building?.stop()
  building = null
  document.body.dataset.flat = 'yes'
})
canvas.addEventListener('webglcontextrestored', build)

for (const [name, room] of Object.entries(rooms)) {
  let drop
  room.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return
    const r = room.getBoundingClientRect()
    building?.hover(name, ((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1)
  })
  room.addEventListener('pointerleave', () => building?.hover('', 0, 0))
  room.addEventListener('pointerdown', (e) => {
    if (!building || e.target.closest('button')) return
    drop?.()
    const touch = e.pointerType === 'touch'
    let { clientX: x, clientY: y } = e
    const move = (n) => {
      building?.drag(n.clientX - x, touch ? 0 : n.clientY - y)
      ;({ clientX: x, clientY: y } = n)
    }
    if (touch) building.hover(name, 0, 0)
    building.held = true
    drop = () => {
      removeEventListener('pointermove', move)
      for (const end of ['pointerup', 'pointercancel']) removeEventListener(end, drop)
      drop = null
      if (!building) return
      building.held = false
      if (touch) building.hover('', 0, 0)
      building.wake()
    }
    addEventListener('pointermove', move)
    for (const end of ['pointerup', 'pointercancel']) addEventListener(end, drop)
  })
}

function scrolled() {
  $('bar').dataset.moved = scrollY > 8 ? 'yes' : 'no'
  building?.wake()
}
addEventListener('scroll', scrolled, { passive: true })
addEventListener('resize', scrolled)
scrolled()

// The menu, which is only folded away on small screens.
const unfold = (on) => $('menu').setAttribute('aria-expanded', String(on))
$('menu').onclick = () => unfold($('menu').getAttribute('aria-expanded') !== 'true')
$('links-to').addEventListener('click', () => unfold(false))
addEventListener('keydown', (e) => e.key === 'Escape' && unfold(false))
document.addEventListener('pointerdown', (e) => !e.target.closest('.bar') && unfold(false))
for (const a of all('.bar nav a')) if (!a.hash && a.pathname === location.pathname) a.setAttribute('aria-current', 'page')
