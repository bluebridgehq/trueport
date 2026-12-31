// The building on the page: four floors, the swap shop, the pool and the two answers. It only says what stands
// where and how it moves. The page decides what is going on, through `set` and `begin`.
import { Painter, blend, clamp } from './painter.mjs'

const smooth = (x) => {
  x = clamp(x)
  return x * x * (3 - 2 * x)
}
const back = (x) => {
  x = clamp(x) - 1
  return 1 + 2.2 * x * x * x + 1.2 * x * x
}
const WHITE = '#ffffff',
  PALE = '#e3e8fa',
  BLUE = '#6c79ee',
  SKY = '#b9c3ff',
  INK = '#20245c',
  SUN = '#ffc61a',
  RED = '#ff5b45',
  GREY = '#cfd6ee'
const DUSK = '#1b1f4e'
export const RESULTS = { same: '#7d89f5', depends: SUN, different: RED, none: '#dfe4f7' }
const NAMES = ['check', 'app', 'money', 'match']
const WALL = 4.4,
  STOREY = 5.15,
  LID = 17,
  SHAFT = [3.7, -3.7],
  PITCH = 0.54,
  TURN = Math.PI / 4,
  HALF = Math.SQRT1_2,
  GONE = { seen: false } // a room that is not on this page
// The first 60 bytes of the Uniswap router's code. They are the coloured blocks on the second floor.
const ROUTER = [
  96, 128, 96, 64, 82, 96, 4, 54, 16, 97, 1, 143, 87, 96, 0, 53, 96, 224, 28, 128, 99, 136, 3, 219, 238, 17, 97, 0, 214, 87, 128, 99, 196, 90, 1, 85, 17, 97, 0,
  127, 87, 128, 99, 232, 227, 55, 0, 17, 97, 0, 89, 87, 128, 99, 232, 227, 55, 0, 20, 97,
]
// A place in a room, measured along the screen: across, then towards the reader.
const facing = (across, near) => [(across + near) * HALF, (near - across) * HALF]
const dice = (n) => {
  const x = Math.sin(n * 91.7 + 3.1) * 4375.5
  return x - Math.floor(x)
}

export class Building extends Painter {
  constructor(canvas, rooms, tags, state) {
    super(canvas)
    Object.assign(this, { rooms, tags, s: state })
    this.values = {}
    this.entered = {}
    this.on = -1
    this.now = 0
    this.last = 0
    this.pull = [0, 0]
    this.lean = [0, 0]
    this.over = ''
    this.spots = { picked: [0, 0, 0] }
    this.quiet = matchMedia('(prefers-reduced-motion: reduce)')
    this.wake = () => {
      if (!this.frame) this.frame = requestAnimationFrame((n) => this.draw(n))
    }
    this.quiet.addEventListener('change', this.wake)
    this.watch = new ResizeObserver(this.wake)
    this.watch.observe(canvas)
    Object.values(rooms).forEach((r) => this.watch.observe(r))
    this.wake()
  }
  get calm() {
    return this.quiet.matches
  }
  set(state) {
    this.s = state
    this.wake()
  }
  // Moves a value towards its target and keeps the drawing going until it is there.
  ease(key, target, rate = 7) {
    const v = this.values[key]
    if (v === undefined || this.calm) return (this.values[key] = target)
    const next = v + (target - v) * (1 - Math.exp(-this.dt * rate))
    if (Math.abs(target - next) < 0.0015) return (this.values[key] = target)
    this.moving = true
    return (this.values[key] = next)
  }
  // How far along something is that began at a given moment.
  since(name, length, delay = 0) {
    if (this.calm || this.whole) return 1
    const start = this.entered[name]
    if (start === undefined) return 0
    const k = (this.now - start - delay) / length
    if (k < 1) this.moving = true
    return clamp(k)
  }

  // The same, for things that stand square to the reader.
  stand(kind, across, y, near, hx, hy, hz, r, colour, glow = 0) {
    const [x, z] = facing(across, near)
    this.put(kind, x, y, z, hx, hy, hz, r, colour, TURN, glow)
  }

  shell(hot) {
    const cut = blend(INK, RED, hot),
      h = WALL / 2
    this.put('block', 0, -0.12, 0, 5.4, 0.12, 5.4, 0.03, '#f4f6ff')
    this.put('block', 0, -0.5, 0, 5.4, 0.26, 5.4, 0.03, cut, 0, hot)
    this.put('block', -5.2, h, 0, 0.2, h, 5.4, 0.02, WHITE)
    this.put('block', 0.2, h, -5.2, 5.2, h, 0.2, 0.02, WHITE)
    this.put('block', -5.2, WALL + 0.05, 0, 0.2, 0.05, 5.4, 0.02, cut, 0, hot)
    this.put('block', 0.2, WALL + 0.05, -5.2, 5.2, 0.05, 0.2, 0.02, cut, 0, hot)
    this.put('block', -5.2, h, 5.42, 0.2, h + 0.1, 0.03, 0.01, cut, 0, hot)
    this.put('block', 5.42, h, -5.2, 0.03, h + 0.1, 0.2, 0.01, cut, 0, hot)
    const [x, z] = SHAFT
    this.put('puck', x, 0.09, z, 0.98, 0.1, 0.98, 0.05, cut, 0, hot)
    this.put('puck', x, 0.13, z, 0.76, 0.09, 0.76, 0.02, '#0f1236')
  }
  // The app: a small swap shop. The same one stands on Ethereum, on Stellar and on the second floor.
  shop(X, Y, Z, size, paint) {
    const parts = [
      ['block', 0, 0.12, 0, 2.15, 0.12, 1.55, 0.06, INK],
      ['block', 0, 1.35, -0.6, 1.75, 1.15, 0.7, 0.08, WHITE],
      ['block', 0, 0.74, 0.72, 1.75, 0.5, 0.36, 0.08, BLUE],
      ['block', 0, 1.32, 0.76, 1.95, 0.08, 0.52, 0.05, WHITE],
      ['block', -1.78, 1.55, 1, 0.07, 1.35, 0.07, 0.03, INK],
      ['block', 1.78, 1.55, 1, 0.07, 1.35, 0.07, 0.03, INK],
      ...[0, 1, 2, 3, 4, 5, 6].map((i) => ['block', -1.74 + i * 0.58, 2.86, 0.62, 0.29, 0.13, 0.82, 0.06, i % 2 ? WHITE : BLUE]),
      ['block', 0, 3.42, -0.35, 1.3, 0.46, 0.2, 0.1, INK],
      ['pill', -0.5, 3.42, -0.12, 0.3, 0.3, 0.3, 0.3, SUN],
      ['pill', 0.5, 3.42, -0.12, 0.3, 0.3, 0.3, 0.3, '#8893f5'],
      ['puck', -0.95, 1.48, 0.8, 0.3, 0.08, 0.3, 0.03, SUN],
      ['puck', -0.95, 1.65, 0.8, 0.3, 0.08, 0.3, 0.03, '#ffd658'],
      ['puck', 0.95, 1.48, 0.8, 0.3, 0.08, 0.3, 0.03, BLUE],
    ]
    parts.forEach((part, i) => {
      const p = paint ? paint(part, i) : part
      if (!p) return
      const [kind, a, y, n, hx, hy, hz, r, colour, yaw = 0] = p,
        [x, z] = facing(a * size, n * size)
      this.put(kind, X + x, Y + y * size, Z + z, hx * size, hy * size, hz * size, r * size, colour, TURN + yaw)
    })
  }
  // The gate. Its bar only goes up when the signature fits what was signed.
  gate(bad, lift) {
    for (const side of [-1, 1]) {
      this.stand('block', side * 2.75, 2.3, -0.2, 0.34, 2.3, 0.42, 0.1, WHITE)
      this.stand('block', side * 2.75, 0.14, -0.2, 0.56, 0.14, 0.66, 0.06, INK)
    }
    this.stand('block', 0, 4.75, -0.2, 3.25, 0.26, 0.5, 0.1, INK)
    for (let k = 0; k < 8; k++) this.stand('block', -2.1 + k * 0.6, 1.25 + lift * 2.85, -0.2, 0.3, 0.19, 0.13, 0.02, k % 2 ? WHITE : blend(SUN, RED, bad), 0.3)
    this.stand('pill', 0, 5.32, -0.2, 0.36, 0.36, 0.36, 0.36, blend(blend(GREY, SUN, lift), RED, bad), Math.max(lift, bad))
  }
  // What the person signed, as a letter with a seal. The seal comes off when the letter was changed.
  letter(near, bad) {
    const low = 1.62
    this.stand('block', 0, low, near, 1.85, 1.2, 0.09, 0.07, WHITE)
    this.stand('block', -0.55 + bad * 0.3, low + 0.62, near + 0.1, 0.85 + bad * 0.3, 0.17, 0.05, 0.04, blend(BLUE, RED, bad), bad * 0.4)
    this.stand('block', -0.2, low + 0.12, near + 0.1, 1.2, 0.09, 0.04, 0.03, SKY)
    this.stand('block', -0.6, low - 0.22, near + 0.1, 0.8, 0.09, 0.04, 0.03, SKY)
    this.stand('pill', 1.1 + bad * 0.5, low - 0.55 - bad * 0.72, near + 0.12 + bad * 0.8, 0.4, 0.4, 0.4, 0.4, blend(SUN, GREY, bad))
    const [x, z] = facing(0, near)
    this.spots.letter = [x, low - 1.2, z]
  }
  check() {
    const bad = this.ease('bad', this.s.altered ? 1 : 0, 6),
      go = smooth(this.since('check', 0.7, 0.7)),
      pass = smooth(this.since('check', 1.3, 1.3)) * (1 - bad)
    this.gate(bad, go * (1 - bad))
    this.letter(3.1 - pass * 4.9, bad)
  }
  // The page where people try to cheat. The money is behind the gate, and the letter bounces off it.
  cheat() {
    const { step, altered } = this.s,
      tried = step === 'refused' ? this.since('tried', 1.1) : 0,
      hit = step === 'asking' ? this.ease('walk', 1, 3) : this.ease('walk', 0, 9),
      red = step === 'refused' ? smooth(tried * 5) : 0,
      through = this.ease('through', step === 'accepted' ? 1 : 0, 4)
    for (let i = 0; i < 9; i++)
      this.stand('puck', -1.3 + (i % 3) * 1.3, 0.12 + 0.13 + Math.floor(i / 3) * 0.28, -3.1, 0.56, 0.12, 0.56, 0.04, i % 2 ? SUN : '#ffd658')
    this.stand('block', 0, 0.06, -3.1, 2.3, 0.06, 0.95, 0.04, INK)
    this.gate(red, through)
    this.letter(3.3 - hit * 1.9 - through * 2.6 + Math.sin(tried * Math.PI) * 0.7, this.ease('torn', altered ? 1 : 0, 7))
  }
  // Two of the same pool: as it was, and with the guard, which is the barrier in front. Each has a pile of XLM and one of
  // USDC. The dark ring around a pile is what the pool's books say it has, and coins above it are missing from the books.
  pools() {
    const { step, pools, trade } = this.s.asked,
      thin = 0.055,
      asking = step === 'asking',
      // The two piles start equally tall.
      tall = (n, which) => Math.min(6.2, (n / (which ? 36.25 : 820)) * 3.7),
      t = step === 'told' ? this.since('told', 1.5) : 0
    pools.forEach(({ holds, books, before, back, stopped }, side) => {
      const mid = side ? 4.7 : -4.7,
        at = (across, near) => facing(mid + across, near),
        [x, z] = at(0, 0),
        moved = smooth(t * 1.6 - 0.5)
      this.put('puck', x, -0.35, z, 3.45, 0.35, 3.45, 0.08, side ? SUN : BLUE)
      this.put('puck', x, 0.02, z, 3.2, 0.06, 3.2, 0.03, '#f4f6ff')
      for (const [i, colour] of [SUN, BLUE].entries()) {
        const across = i ? 1.15 : -1.15,
          [px, pz] = at(across, -0.7),
          level = (n) => tall(n, i),
          high = level(before[i] + (holds[i] - before[i]) * moved),
          ring = this.ease(`ring${side}${i}`, 0.1 + level(t < 0.55 && !this.calm ? before[i] : books[i]), 5),
          count = Math.max(1, Math.ceil(high / (thin * 2.16)))
        for (let k = 0; k < count; k++) {
          const y = 0.08 + (k + 0.5) * thin * 2.16,
            lost = y > ring + 0.06
          this.put(
            'puck',
            px,
            y,
            pz,
            0.86,
            thin,
            0.86,
            0.02,
            lost ? (k % 2 ? RED : '#ff7a67') : k % 2 ? colour : blend(colour, WHITE, 0.24),
            0,
            lost ? 0.35 : 0,
          )
        }
        const top = 0.08 + count * thin * 2.16
        this.put('puck', px, Math.min(ring, top - 0.09), pz, 1.08, 0.07, 1.08, 0.03, INK)
        if (!side && i === (trade?.sold ?? 0)) this.spots.missing = [px, top, pz]
      }
      // What is paid flies in from the front, and what is bought flies out. With the guard, a bad trade is sent back.
      if (trade && t > 0 && t < 1) {
        const coin = (which, k, [fx, fy, fn], [tx, ty, tn]) => {
          if (k <= 0 || k >= 1) return
          const e = smooth(k),
            [cx, cz] = at(fx + (tx - fx) * e, fn + (tn - fn) * e)
          this.put('puck', cx, fy + (ty - fy) * e + Math.sin(k * Math.PI) * 1.5, cz, 0.42, 0.07, 0.42, 0.02, which ? BLUE : SUN, 0, 0.3)
        }
        const pile = (which) => [which ? 1.15 : -1.15, 0.1 + tall(before[which], which), -0.7]
        for (let k = 0; k < 7; k++) {
          const front = [(k - 3) * 0.55, 0.3, 4.4]
          coin(trade.sold, t * 2.2 - k * 0.07, front, back ? [front[0] * 0.8, 1.1, 2.6] : pile(trade.sold))
          coin(back ? trade.sold : trade.bought, t * 2.2 - 1.05 - k * 0.07, back ? [front[0] * 0.8, 1.1, 2.6] : pile(trade.bought), front)
        }
      }
      if (!side) return
      const no = this.ease('no', stopped ? smooth(t * 3 - 0.8) : 0, 9),
        lift = this.ease('raise', step === 'told' && !back ? 1 : 0, 6),
        beat = asking && !this.calm ? 0.5 + 0.5 * Math.sin(this.now * 9) : 0
      if (beat) this.moving = true
      for (const s of [-1, 1]) this.stand('block', mid + s * 2.05, 0.85, 2.05, 0.15, 0.85, 0.15, 0.05, INK)
      for (let k = 0; k < 7; k++)
        this.stand('block', mid - 1.71 + k * 0.57, 0.95 + lift * 0.62, 2.05, 0.285, 0.14, 0.08, 0.02, k % 2 ? WHITE : blend('#7a83b5', RED, no), no * 0.3)
      const [lx, lz] = at(2.05, 2.05)
      this.put('pill', lx, 1.98, lz, 0.3, 0.3, 0.3, 0.3, blend(blend(GREY, SUN, Math.max(lift, beat)), RED, no), Math.max(lift, beat, no))
      this.spots.guard = [lx, 2.2, lz]
    })
    this.put('block', 0, -0.72, 0, 14, 0.01, 14, 0, WHITE, 0, -1)
  }
  // A loan. The gold pile is what the locked XLM is worth and the blue one is the debt, drawn to the same scale. The gold
  // one has to stay above the ring.
  loan() {
    const { cover, open } = this.s.loan,
      thin = 0.085,
      step = thin * 2.16,
      tall = (n) => Math.min(6.6, n * 2.45),
      on = this.ease('mine', open ? 1 : 0, 5),
      risk = this.ease('risk', cover < 1.1 ? 1 : 0, 8),
      t = open ? this.since('opened', 1.6) : 1,
      pile = (x, z, high, size, colour, late) => {
        const count = Math.max(1, Math.round(high / step))
        for (let k = 0; k < count; k++) {
          const down = this.calm ? 1 : smooth(t * 2.6 - late - (k / count) * 0.9)
          if (down <= 0) continue
          const tint = k % 2 ? colour : blend(colour, WHITE, 0.24)
          this.put(
            'puck',
            x,
            0.1 + (k + 0.5) * step + (1 - down) * 5,
            z,
            size,
            thin,
            size,
            0.03,
            blend(blend(tint, WHITE, (1 - on) * 0.45), RED, colour === SUN ? risk * 0.8 : 0),
            0,
            risk * 0.12,
          )
        }
        return 0.1 + count * step
      }
    this.put('puck', 0, -0.4, 0, 5.3, 0.4, 5.3, 0.1, INK)
    this.put('puck', 0, 0.03, 0, 5.05, 0.06, 5.05, 0.03, '#f4f6ff')
    const [x, z] = facing(-1.75, 0.2),
      [bx, bz] = facing(2.5, 0.2),
      top = pile(x, z, tall(this.ease('cover', cover, 9)), 1.5, SUN, 0),
      owed = pile(bx, bz, tall(1), 1.05, BLUE, 0.7),
      ring = 0.1 + tall(1.1),
      parts = 40
    for (let i = 0; i < parts; i++) {
      const a = (i / parts) * Math.PI * 2
      this.put('block', x + Math.cos(a) * 1.95, ring, z + Math.sin(a) * 1.95, 0.09, 0.09, 0.17, 0.04, blend(INK, RED, risk), -a, risk * 0.4)
    }
    for (const [across, near] of [
      [-1.95, 0],
      [1.95, 0],
      [0, -1.95],
    ]) {
      const [px, pz] = facing(across, near)
      this.put('block', x + px, ring / 2, z + pz, 0.05, ring / 2, 0.05, 0.02, blend(INK, RED, risk))
    }
    const [lx, lz] = facing(-1.95, 0)
    this.spots.locked = [x, Math.max(top, ring), z]
    this.spots.line = [x + lx, ring, z + lz]
    this.spots.debt = [bx, owed, bz]
    this.put('block', 0, -0.82, 0, 14, 0.01, 14, 0, WHITE, 0, -1)
  }
  // The random trades, one block each. A block stands up when its answer is in, and the big trades are tall.
  hunt() {
    const { tries } = this.s,
      side = Math.ceil(Math.sqrt(tries.length)),
      gap = 10.6 / side,
      half = gap * 0.42
    this.plate()
    tries.forEach((one, i) => {
      const up = this.ease('try' + i, one ? 1 : 0, 6),
        h = 0.05 + (one ? 0.25 + one.tall * 1.5 : 0) * up
      this.put(
        'block',
        ((i % side) - (side - 1) / 2) * gap,
        h,
        (Math.floor(i / side) - (side - 1) / 2) * gap,
        half,
        h,
        half,
        0.06,
        blend('#333a80', one ? RESULTS[one.result] : '#333a80', up),
        0,
        0.15 * up,
      )
    })
  }
  plate() {
    this.put('block', 0, -0.25, 0, 5.6, 0.25, 5.6, 0.08, DUSK)
    this.put('block', 0, -0.72, 0, 5.9, 0.24, 5.9, 0.08, SUN)
    this.put('block', 0, -0.98, 0, 14, 0.01, 14, 0, WHITE, 0, -1)
  }
  // The first 60 bytes of a contract, as blocks. The left wall is Ethereum's, and each one is carried over to the right.
  // `shown` and `carried` say how far along a block is, from 0 to 1.
  bytes(code, shown, carried) {
    for (let i = 0; i < 60; i++) {
      const r = Math.floor(i / 10),
        c = i % 10,
        v = code[i] ?? 0,
        a = shown(i),
        deep = 0.1 + (v / 255) * 0.3 * a,
        y = 3.86 - r * 0.62,
        tint = blend(PALE, v > 170 ? INK : v > 95 ? BLUE : v > 40 ? SKY : SUN, a),
        near = 4.35 - c * 0.76
      this.put('block', -5 + deep, y, near, deep, 0.25, 0.32, 0.06, tint)
      const k = carried(i),
        e = smooth(k)
      if (k <= 0) continue
      const from = [-5 + deep, y, near],
        to = [-near, y, -5 + deep],
        out = Math.sin(k * Math.PI) * 2.6
      this.put(
        'block',
        from[0] + (to[0] - from[0]) * e + out,
        from[1] + Math.sin(k * Math.PI) * 0.8,
        from[2] + (to[2] - from[2]) * e + out,
        0.32,
        0.25,
        deep,
        0.06,
        tint,
        ((1 - e) * Math.PI) / 2,
      )
    }
  }
  app() {
    this.bytes(
      ROUTER,
      () => 1,
      (i) => this.since('app', 0.7, 0.35 + i * 0.022),
    )
    const [x, z] = facing(0, 1.7),
      up = back(this.since('app', 0.6, 0.1))
    if (up > 0.02) this.shop(x, 0, z, 0.92 * up)
  }
  // Somebody's own contract. Once it is on Stellar, a small building with it inside stands in the middle.
  bring() {
    const { code, step } = this.s,
      wave = this.ease('waiting', step === 'creating' ? 1 : 0, 5)
    this.bytes(
      code ?? [],
      (i) => {
        const k = code ? smooth(this.since('found', 0.35, i * 0.012)) : 0
        if (wave && !this.calm) this.moving = true
        return k * (1 + (this.calm ? 0 : wave * 0.9 * Math.max(0, Math.sin(this.now * 5 - i * 0.24))))
      },
      (i) => (step === 'created' ? this.since('created', 0.7, i * 0.022) : 0),
    )
    const [x, z] = facing(0, 1.7),
      up = (i) => (step === 'created' ? back(this.since('created', 0.5, 1.5 + i * 0.16)) : 0)
    this.put('puck', x, 0.1, z, 2.1, 0.1, 2.1, 0.05, INK)
    this.put('puck', x, 0.2, z, 1.9, 0.06, 1.9, 0.03, '#f4f6ff')
    ;[SUN, INK, BLUE].forEach((colour, i) => {
      const k = up(i)
      if (k > 0.02) this.put('block', x, 0.62 + i * 0.86, z, 1.3 * k, 0.3 * k, 1.3 * k, 0.1, colour, TURN)
    })
    const k = up(3.4)
    if (k > 0.02) this.stand('pill', 0.8, 1.55, 1.7, 0.26, 1.75 * k, 0.26, 0.26, RED, 0.2)
  }
  // The pool is behind, and what the person holds is in front.
  // `piles` is how many coins of XLM and of USDC they hold now. `gives` says which of the two they pay with.
  money(name, { piles, gives = 0, out, going, coming, t }) {
    const thin = 0.085,
      start = name === 'money' ? 'story' : name
    const stack = (x, z, count, colour, size) => {
      for (let i = 0; i < count; i++) this.put('puck', x, 0.4 + thin + i * thin * 2.08, z, size, thin, size, 0.03, i % 2 ? colour : blend(colour, WHITE, 0.22))
    }
    this.put('block', -2.1, 0.2, -2.3, 2.5, 0.2, 2, 0.12, INK)
    for (let i = 0; i < 4; i++) {
      stack(-3.9 + (i % 2) * 1.12, -3.2 + Math.floor(i / 2) * 1.15, i === 3 ? 9 : 11, SUN, 0.5)
      stack(-1.45 + (i % 2) * 1.12, -3.2 + Math.floor(i / 2) * 1.15, i === 3 ? 9 : 11, BLUE, 0.5)
    }
    this.put('block', 0.2, 0.2, 3.1, 4.4, 0.2, 1.15, 0.12, WHITE)
    const big = start === 'story',
      size = big ? 0.42 : 0.31,
      half = big ? 0.075 : 0.056,
      high = half * 2.23
    const spot = (i, side) =>
      big
        ? [(side ? 1.5 : -3) + (i >= 5 ? 1.1 : 0), 0.4 + half + (i % 5) * high, 3.1]
        : side
          ? [1.35 + (Math.floor(i / 10) % 5) * 0.72, 0.4 + half + (i % 10) * high, i >= 50 ? 3.5 : 2.75]
          : [-3.7 + (Math.floor(i / 10) % 5) * 0.72, 0.4 + half + (i % 10) * high, 3.1]
    const fly = (from, to, k) => [
      from[0] + (to[0] - from[0]) * smooth(k),
      from[1] + (to[1] - from[1]) * k + Math.sin(k * Math.PI) * 2.3,
      from[2] + (to[2] - from[2]) * smooth(k),
    ]
    const tints = [
        [SUN, '#ffd658'],
        [BLUE, '#8893f5'],
      ],
      inPool = [
        [-3.3, 2.6, -2.6],
        [-0.9, 2.6, -2.6],
      ],
      coin = (side, i, [x, y, z], glow = 0) => this.put('puck', x, y, z, size, half, size, 0.02, tints[side][(i + 1) % 2], 0, glow)
    piles.forEach((count, side) => {
      for (let i = 0; i < count; i++) {
        const up = this.ease(`${name}${side}-${i}`, side === gives && i >= count - out && t >= 1 ? 1 : 0, 12),
          fresh = side === gives ? -1 : i - (count - coming),
          k = fresh >= 0 ? clamp(t * 2.4 - 1.1 - (fresh / coming) * 0.3) : 1,
          [x, y, z] = fly(inPool[side], spot(i, side), k)
        if (k > 0) coin(side, i, [x, y + up * 0.35, z], up * 0.35)
      }
    })
    if (t < 1)
      for (let i = 0; i < going; i++) {
        const k = clamp(t * 2.4 - (i / going) * 0.9)
        if (k < 1) coin(gives, i, fly(spot(piles[gives] + i, gives), inPool[gives], k), 0.3)
      }
  }
  // Two answers side by side, and an equals sign that lights when every line is the same.
  match(name, { run, blank, wrong, busy }) {
    const row = (i) => 0.45 + dice(run * 13 + i) * 0.95,
      same = blank ? 0 : smooth(this.since(name, 0.4, 1.9)),
      off = this.ease('wrong' + name, wrong ? 1 : 0, 8)
    for (const [side, colour] of [
      [-1, BLUE],
      [1, SUN],
    ]) {
      this.stand('block', side * 2.75, 0.16, 0.4, 1.95, 0.16, 0.6, 0.08, INK)
      this.stand('block', side * 2.75, 2.3, 0.4, 1.75, 2.05, 0.12, 0.08, WHITE)
      this.stand('block', side * 2.75 - 1.15, 3.85, 0.55, 0.32, 0.2, 0.06, 0.05, colour)
      for (let i = 0; i < 6; i++) {
        const k = side < 0 ? 1 : blank ? 0 : smooth(this.since(name, 0.3, 0.45 + i * 0.22)),
          w = row(i)
        this.stand('block', side * 2.75 - 1.45 + w, 3.3 - i * 0.46, 0.54, w, 0.11, 0.05, 0.03, PALE)
        if (k > 0.01) this.stand('block', side * 2.75 - 1.45 + w * k, 3.3 - i * 0.46, 0.57, w * k, 0.12, 0.06, 0.03, blend(colour, GREY, off))
      }
    }
    // While Stellar works, a light runs down its empty page.
    if (busy) {
      const beat = this.calm ? 0.5 : (this.now * 0.55) % 1
      this.stand('block', 2.75, 3.3 - beat * 2.3, 0.6, 1.45, 0.1, 0.05, 0.03, SUN, 0.8 * Math.sin(beat * Math.PI))
      this.moving ||= !this.calm
    }
    for (const y of [2.62, 2.05]) this.stand('block', 0, y, 0.55, 0.52, 0.17, 0.17, 0.07, blend(blend(GREY, RED, off), SUN, same), Math.max(same, off * 0.4))
  }
  // Ethereum on the left, Stellar on the right, and the shop that has to get across.
  move() {
    const over = this.ease('over', this.s.over ? 1 : 0, 2.6),
      gone = clamp(over * 3),
      k = smooth((over - 0.12) / 0.88)
    const spot = (side) => facing(side * 4.7, 0)
    for (const [side, colour] of [
      [-1, BLUE],
      [1, SUN],
    ]) {
      const [x, z] = spot(side)
      this.put('puck', x, -0.35, z, 3.45, 0.35, 3.45, 0.08, colour)
      this.put('puck', x, 0.02, z, 3.2, 0.06, 3.2, 0.03, '#f4f6ff')
    }
    this.put('block', 0, -0.72, 0, 14, 0.01, 14, 0, WHITE, 0, -1)
    const [lx, lz] = spot(-1),
      [rx, rz] = spot(1)
    this.shop(lx, 0.08, lz, 1.05)
    // The usual way: a building site, with some of it up and the rest still on the ground.
    if (gone < 1) {
      const size = 1.05 * (1 - smooth(gone))
      this.shop(rx, 0.08, rz, size, ([kind, a, y, n, hx, hy, hz, r], i) =>
        i < 5
          ? [kind, a, y, n, hx, i === 1 ? hy * 0.55 : hy, hz, r, GREY]
          : [
              kind,
              (dice(i) - 0.5) * 4.6,
              0.12 + Math.min(hx, hy, hz),
              1.75 + dice(i + 40) * 0.8,
              hx,
              Math.min(hy, 0.13),
              Math.min(hz, 0.4),
              r,
              i % 3 ? GREY : PALE,
              (dice(i + 9) - 0.5) * 2,
            ],
      )
      for (const [a, n] of [
        [-2.3, -1.5],
        [2.3, -1.5],
        [-2.3, 1.2],
        [2.3, 1.2],
      ]) {
        const [x, z] = facing(a * size, n * size)
        this.put('block', rx + x, 0.08 + 2 * size, rz + z, 0.06, 2 * size, 0.06, 0.02, INK, TURN)
      }
      for (const y of [1.9, 3.7])
        for (const n of [-1.5, 1.2]) {
          const [x, z] = facing(0, n * size)
          this.put('block', rx + x, 0.08 + y * size, rz + z, 2.5 * size, 0.05, 0.05, 0.02, INK, TURN)
        }
    }
    if (k > 0) {
      for (let i = 1; i < 12; i++) {
        const u = i / 12,
          [x, z] = facing(-4.7 + 9.4 * u, 0),
          r = 0.1 * clamp(k * 14 - i)
        if (r > 0.01) this.put('pill', x, 4.3 + Math.sin(u * Math.PI) * 1.9, z, r, r, r, r, '#8d96cf')
      }
      const [x, z] = facing(-4.7 + 9.4 * k, 0)
      this.shop(x, 0.08 + Math.sin(k * Math.PI) * 4.4, z, 1.05)
    }
  }
  // Every transaction we replayed, one block each. The ones that did the most work are tall, and stand at the back.
  field() {
    const { replays, only, picked } = this.s,
      side = Math.ceil(Math.sqrt(replays.length)) || 1,
      gap = 10.6 / side
    this.plate()
    if (this.cells?.length !== side * side) {
      this.cells = Array.from({ length: side * side }, (_, i) => [i % side, Math.floor(i / side)])
      this.cells.sort(([a, b], [c, d]) => a + b - c - d || Math.abs(a - b) - Math.abs(c - d))
    }
    const lit = Object.fromEntries(Object.keys(RESULTS).map((r) => [r, this.ease('lit' + r, !only || only === r ? 1 : 0, 7)]))
    this.half = gap * 0.41
    this.stood = replays.map(({ tall, result }, i) => {
      const [c, r] = this.cells[i],
        on = lit[result],
        up = back(this.since('field', 0.6, 0.2 + (i / replays.length) * 1.1)),
        h = Math.max(0.03, (0.05 + tall * 1.4 * (0.25 + 0.75 * on)) * up),
        x = (c - (side - 1) / 2) * gap,
        z = (r - (side - 1) / 2) * gap,
        me = i === picked
      this.put(
        'block',
        x,
        h + (me ? 0.12 : 0),
        z,
        this.half,
        h,
        this.half,
        0.03,
        blend('#333a80', me ? WHITE : RESULTS[result], me ? 1 : on),
        0,
        me ? 1 : 0.15 * on,
      )
      return [x, h * 2, z]
    })
    if (this.stood[picked]) this.spots.picked = this.stood[picked]
  }
  // Which block of the field is under a point on the screen, or the nearest one to it, or -1.
  under(clientX, clientY) {
    const c = this.canvas.getBoundingClientRect(),
      a = this.at?.field
    if (!a?.m || !this.stood) return -1
    const on = (...p) => this.look(a.m, a, 0, p),
      [px, py] = [clientX - c.left, clientY - c.top],
      [ox, oy] = on(0, 0, 0),
      corners = [on(this.half, 0, this.half), on(this.half, 0, -this.half)],
      wide = Math.max(...corners.map(([x]) => Math.abs(x - ox))),
      deep = Math.max(...corners.map(([, y]) => Math.abs(y - oy)))
    let [best, near] = [-1, 18]
    this.stood.forEach(([x, h, z], i) => {
      const [bx, by] = on(x, 0, z),
        [, ty] = on(x, h, z),
        edge = deep * (1 - Math.abs(px - bx) / wide),
        inside = edge >= 0 && py >= ty - edge && py <= by + edge,
        d = inside ? 0 : Math.hypot(px - bx, py - clamp(py, ty, by))
      // The later ones stand in front.
      if (d <= near) [best, near] = [i, d]
    })
    return best
  }
  base() {
    this.put('block', 0, -0.55, 0, 5.9, 0.55, 5.9, 0.12, SUN)
    this.put('block', 0, -1.25, 0, 6.4, 0.18, 6.4, 0.08, INK)
    this.put('block', 0, -1.46, 0, 14, 0.01, 14, 0, WHITE, 0, -1)
  }
  chute(y) {
    const [x, z] = SHAFT
    this.put('puck', x, y, z, 0.86, 0.8, 0.86, 0.08, BLUE)
    this.put('puck', x, y + 0.85, z, 1.2, 0.18, 1.2, 0.08, INK)
    this.put('puck', x, y + 0.98, z, 0.95, 0.08, 0.95, 0.02, '#0f1236')
  }
  capsule(y) {
    this.put('pill', SHAFT[0], y, SHAFT[1], 0.48, 0.82, 0.48, 0.48, RED, 0, 0.35)
  }
  rails(from, to) {
    const [x, z] = SHAFT
    for (const [a, b] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
    ])
      this.put('block', x + a * 0.68, (from + to) / 2, z + b * 0.68, 0.045, (to - from) / 2, 0.045, 0.02, INK)
  }
  dashes(from, to) {
    for (const [x, z] of [
      [-5.3, 5.3],
      [5.3, -5.3],
    ])
      for (let y = from; y < to - 0.3; y += 0.9) this.put('block', x, y + 0.25, z, 0.03, Math.min(0.25, (to - y) / 2), 0.03, 0.01, '#8d96cf')
  }
  where(name) {
    const { canvas } = this,
      W = canvas.clientWidth,
      H = canvas.clientHeight,
      c = canvas.getBoundingClientRect(),
      r = this.rooms[name].getBoundingClientRect(),
      zoom = c.width / W || 1
    const left = (r.left - c.left) / zoom,
      top = (r.top - c.top) / zoom,
      w = r.width / zoom,
      h = r.height / zoom,
      cos = Math.cos(PITCH),
      sin = Math.sin(PITCH),
      tower = name === 'tower',
      slim = tower && w < 460
    let wide = 15.6,
      up = WALL * cos + 7.6 * sin,
      down = -0.8 * cos - 7.8 * sin - 0.1,
      shift = 0
    if (tower) {
      up = (3 * (STOREY + this.open) + WALL + 3.6) * cos + sin
      down = -2.3 * cos - 7.8 * sin - 0.1
      wide = slim ? 17 : 15.8
      shift = slim ? 52 : Math.min(76, w * 0.13)
    }
    if (name === 'build') wide = 17.8
    if (name === 'field' || name === 'hunt') {
      up = 2.8 * cos + 7.4 * sin
      down = -1 * cos - 8.3 * sin
      wide = 17
    }
    if (name === 'move') {
      wide = 16.6
      up = 6 * cos + 1.8 * sin
      down = -0.8 * cos - 3.6 * sin
    }
    if (name === 'pools') {
      wide = 16.6
      up = 6.4 * cos + 1.8 * sin
      down = -1 * cos - 5 * sin
    }
    if (name === 'loan') {
      wide = 13.4
      shift = w > 460 ? 26 : 0
      up = 7.4 * cos + 1.4 * sin
      down = -1 * cos - 5.4 * sin
    }
    const scale = Math.min((slim ? w - 104 : w) / wide, h / (up - down))
    return { scale, x: left + w / 2 + shift, y: top + h / 2 + ((up + down) / 2) * scale, left, top, w, h, seen: r.width > 0 && top + h > -120 && top < H + 120 }
  }
  turned(yaw, pitch) {
    const cy = Math.cos(yaw),
      sy = Math.sin(yaw),
      cx = Math.cos(pitch),
      sx = Math.sin(pitch)
    return [cy, -sx * sy, cx * sy, 0, cx, sx, -sy, -sx * cy, cx * cy]
  }
  look(m, at, lift, p) {
    const y = p[1] + lift
    return [at.x + (m[0] * p[0] + m[3] * y + m[6] * p[2]) * at.scale, at.y - (m[1] * p[0] + m[4] * y + m[7] * p[2]) * at.scale]
  }
  begin(name) {
    this.entered[name] = this.now
    this.wake()
  }
  hover(name, x, y) {
    this.over = name
    this.lean = [x, y]
    this.wake()
  }
  drag(dx, dy) {
    this.pull[0] = clamp(this.pull[0] + dx * 0.006, -0.55, 0.55)
    this.pull[1] = clamp(this.pull[1] + dy * 0.004, -0.3, 0.35)
    this.wake()
  }
  draw(stamp) {
    this.frame = 0
    const { gl, canvas, s } = this
    if (!canvas.isConnected || !s) return
    const W = canvas.clientWidth,
      H = canvas.clientHeight
    if (!W || !H) return
    this.dt = Math.min(0.1, (stamp - (this.last || stamp - 16)) / 1000)
    this.last = stamp
    this.now += this.dt
    this.moving = false
    const ratio = Math.min(Math.max(devicePixelRatio || 1, 1.6), 2, Math.sqrt(14e6 / (W * H))),
      w = Math.round(W * ratio),
      h = Math.round(H * ratio)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    if (!this.held) {
      this.pull[0] *= Math.exp(-this.dt * 1.6)
      this.pull[1] *= Math.exp(-this.dt * 1.6)
      if (Math.hypot(...this.pull) > 0.002) this.moving = true
    }
    this.entered.open ??= 0.01
    const running = s.flow > 0 && s.flow < 5,
      at = {}
    // The floors come together as the page opens, and part a little while a swap goes through.
    this.open = (1 - smooth(this.since('open', 1.4, 0.15))) * 1.6 + 1.4 + this.ease('open', running ? 0.7 : 0, 4)
    for (const name of ['tower', 'build', ...NAMES, 'move', 'try', 'replay', 'bring', 'cheat', 'field', 'pools', 'hunt', 'loan'])
      at[name] = this.rooms[name] ? this.where(name) : GONE
    this.at = at
    const { tower, build } = at,
      pinned = build.seen && build.top < H * 0.55 && build.top + build.h > H * 0.45
    if (pinned && this.on !== s.step) {
      this.on = s.step
      this.entered[NAMES[s.step]] = this.now
    }
    if (!build.seen) this.on = -1
    for (const name of [...NAMES, 'try', 'field'])
      if (at[name].seen && this.entered[name] === undefined && at[name].top < H * 0.7) this.entered[name] = this.now
    this.wipe()
    const passes = [],
      any = tower.seen || build.seen || NAMES.some((n) => at[n].seen),
      alone = !build.seen && !NAMES.some((n) => at[n].seen)
    const scenes = {
      check: () => this.check(),
      app: () => this.app(),
      money: () => this.money('money', { piles: [0, 10], out: 0, going: 10, coming: 10, t: this.since('money', 2.4, 0.7) }),
      match: () => this.match('match', { run: 0 }),
    }
    const made = NAMES.map(
      (name, i) =>
        any &&
        this.group(() => {
          const hot = tower.seen ? this.ease('hot' + i, s.flow === i + 1 ? 1 : 0, 9) : 0
          this.whole = alone
          this.shell(hot)
          scenes[name]()
          this.whole = false
        }),
    )
    const angle = (name) => {
      const mine = this.over === name ? 1 : 0,
        a = this.ease('yaw' + name, TURN + mine * (this.lean[0] * 0.09 + this.pull[0]), 8),
        b = this.ease('pitch' + name, PITCH + mine * (this.lean[1] * 0.03 + this.pull[1]), 8)
      return this.turned(a, b)
    }
    const pile = (gap) => NAMES.map((n, i) => (3 - i) * (STOREY + gap))
    const base = (tower.seen || build.seen) && this.group(() => this.base())
    // This one is taller than its section, which is all it may be drawn in.
    if (build.seen) {
      const c = canvas.getBoundingClientRect(),
        r = this.rooms.build.closest('section').getBoundingClientRect()
      build.edge = [r.top, r.bottom].map((y) => clamp(((y - c.top) / c.height) * H, 0, H))
    }
    if (tower.seen) {
      const m = (tower.m = angle('tower')),
        { open } = this,
        lifts = (tower.lifts = pile(open)),
        top = lifts[0] + WALL
      const y = this.ease('fall', running ? lifts[s.flow - 1] + 0.95 : s.flow === 5 ? 0.95 : top + 3.1, running ? 5 : 4)
      passes.push({ g: base, tile: 4, lift: -0.78, at: tower, m })
      made.forEach((g, i) => passes.push({ g, tile: i, lift: lifts[i], at: tower, m }))
      passes.push({
        g: this.group(() => {
          this.capsule(y)
          this.chute(top + 1)
          lifts.forEach((l, i) => this.rails(l, i ? lifts[i - 1] - 0.76 : top + 0.3))
          if (open > 0.05) for (let i = 1; i < 4; i++) this.dashes(lifts[i] + 0.1, lifts[i - 1] - 0.76)
        }),
        tile: -1,
        lift: 0,
        at: tower,
        m,
      })
    }
    if (build.seen) {
      // The floor being read is in the middle. The ones above have come off like lids. A phone shows one floor at a time.
      const solo = build.w < 560,
        m = (build.m = angle('build')),
        lifts = pile(0),
        eye = this.ease('eye', lifts[s.step], 4.5),
        y = this.ease('drop', lifts[s.step] + 0.95, 3.2)
      const real = (build.lifts = lifts.map((l, i) => l + this.ease('lid' + i, i < s.step ? 1 : solo && i > s.step ? -1 : 0, 3.4) * LID - eye)),
        reach = build.h / build.scale
      passes.push({ g: base, tile: 4, lift: real[3] - 0.78, at: build, m })
      made.forEach((g, i) => {
        if (Math.abs(real[i]) < reach + 6) passes.push({ g, tile: i, lift: real[i], at: build, m })
      })
      passes.push({
        g: this.group(() => {
          this.capsule(y)
          lifts.forEach((l, i) => {
            // They end in the tube on the roof. Further down, the roof is off and they go on up.
            const top = i > s.step ? lifts[i - 1] - 0.76 : i ? l + reach + 8 : l + WALL + 0.3
            if (solo ? i === s.step : i >= s.step) this.rails(l, top)
          })
          if (!s.step) this.chute(lifts[0] + WALL + 1)
        }),
        tile: -1,
        lift: -eye,
        at: build,
        m,
      })
    }
    NAMES.forEach((name, i) => {
      const a = at[name]
      if (!a.seen) return
      a.m = angle(name)
      passes.push(
        { g: made[i], tile: i, lift: 0, at: a, m: a.m },
        {
          g: this.group(() => {
            this.rails(0, WALL + 0.4)
            this.capsule(0.95)
            if (!i) this.chute(WALL + 1)
          }),
          tile: -1,
          lift: 0,
          at: a,
          m: a.m,
        },
      )
    })
    const extra = (name, tile, make) => {
      const a = at[name]
      if (a.seen) {
        a.m = angle(name)
        passes.push({ g: this.group(make), tile, lift: 0, at: a, m: a.m, bare: ['move', 'field', 'pools', 'hunt', 'loan'].includes(name) })
      }
    }
    extra('move', 5, () => this.move())
    // Coins on the table stop at 50 of each, however much the person has.
    extra('try', 6, () => {
      const { trade, back } = s,
        coins = ({ xlm, usdc }) => [xlm, usdc * 10].map((n) => Math.min(50, Math.round(n))),
        moved = trade ? coins(trade) : [0, 0]
      this.shell(0)
      this.money('try', {
        piles: coins(s),
        gives: Number(back),
        out: s.ready ? Math.round(back ? s.amount * 10 : s.amount) : 0,
        going: moved[Number(back)],
        coming: moved[Number(!back)],
        t: trade ? this.since('swapped', 1.7) : 1,
      })
    })
    extra('replay', 7, () => {
      this.shell(0)
      this.match('compared', { run: s.run, blank: s.replay !== 'answered', busy: s.replay === 'running', wrong: s.replay === 'problem' })
    })

    extra('bring', 5, () => {
      this.shell(0)
      this.bring()
    })
    extra('field', 5, () => this.field())
    extra('pools', 5, () => this.pools())
    extra('hunt', 6, () => this.hunt())
    extra('loan', 5, () => this.loan())
    extra('cheat', 5, () => {
      this.shell(0)
      this.cheat()
    })

    this.paint(passes, W, H)

    for (const tag of this.tags) {
      const a = at[tag.room]
      if (!a?.seen || !a.m) continue
      const [x, y] = this.look(a.m, a, a.lifts ? a.lifts[tag.floor] : 0, typeof tag.at === 'string' ? this.spots[tag.at] : tag.at)
      if (tag.room === 'build') tag.el.dataset.on = String(tag.floor === s.step)
      const foot = clamp(x - a.left, 0, a.w)
      tag.el.style.transform = `translate(${foot.toFixed(1)}px,${(y - a.top).toFixed(1)}px)`
      // Near the edge of a narrow screen the words move aside, and the line under them stays where it points.
      const half = tag.el.firstElementChild.offsetWidth / 2
      tag.el.style.setProperty('--aside', `${half * 2 > a.w ? 0 : Math.round(clamp(foot, half, a.w - half) - foot)}px`)
    }
    if (this.moving || this.held) this.wake()
    else this.last = 0
  }
  stop() {
    cancelAnimationFrame(this.frame)
    this.wake = () => {}
    this.watch.disconnect()
  }
}
