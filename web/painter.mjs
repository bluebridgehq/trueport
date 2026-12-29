// Draws rounded blocks, pills and round plates with soft shadows, straight on WebGL.
const TAU = Math.PI * 2
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const colours = {}
const rgb = (h) => (colours[h] ??= [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255))
export const blend = (a, b, k) => {
  const p = typeof a === 'string' ? rgb(a) : a,
    q = rgb(b)
  return p.map((v, i) => v + (q[i] - v) * clamp(k))
}

// Every corner of a mesh has a place on the inner box and a direction to round it off with.
const MESHES = {
  block() {
    const out = [],
      line = [
        [-1, -1],
        [-1, 0],
        [1, 0],
        [1, 1],
      ]
    for (let ax = 0; ax < 3; ax++)
      for (const s of [-1, 1])
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++)
            for (const [u, v] of [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 0],
              [1, 1],
              [0, 1],
            ]) {
              const inner = [0, 0, 0],
                off = [0, 0, 0],
                a = line[i + u],
                b = line[j + v]
              inner[ax] = s
              off[ax] = s
              inner[(ax + 1) % 3] = a[0]
              off[(ax + 1) % 3] = a[1]
              inner[(ax + 2) % 3] = b[0]
              off[(ax + 2) % 3] = b[1]
              out.push(...inner, ...off)
            }
    return out
  },
  pill() {
    const out = [],
      U = 28,
      V = 20,
      at = (i, j) => {
        const a = ((i + 0.5) / U) * TAU,
          b = ((j + 0.5) / V - 0.5) * Math.PI * (V / (V - 1)),
          n = [Math.cos(b) * Math.cos(a), Math.sin(b), Math.cos(b) * Math.sin(a)]
        return [...n.map(Math.sign), ...n]
      }
    for (let i = 0; i < U; i++)
      for (let j = 0; j < V - 1; j++)
        for (const [u, v] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
          [1, 1],
          [0, 1],
        ])
          out.push(...at(i + u, j + v))
    return out
  },
  puck() {
    const out = [],
      N = 28,
      ring = (i, y, o) => {
        const a = (i / N) * TAU,
          c = Math.cos(a),
          s = Math.sin(a)
        return [c, y, s, c * o, o < 1 ? y : 0, s * o]
      }
    for (let i = 0; i < N; i++) {
      const quad = (a, b) => out.push(...a(i), ...a(i + 1), ...b(i + 1), ...a(i), ...b(i + 1), ...b(i))
      for (const y of [-1, 1]) {
        const flat = (k) => ring(k, y, 0),
          edge = (k) => {
            const r = ring(k, y, 1)
            r[4] = y
            return r
          },
          side = (k) => {
            const r = ring(k, y, 1)
            r[4] = 0
            return r
          }
        out.push(0, y, 0, 0, y, 0, ...flat(i), ...flat(i + 1))
        quad(flat, edge)
        quad(edge, side)
      }
      quad(
        (k) => {
          const r = ring(k, -1, 1)
          r[4] = 0
          return r
        },
        (k) => {
          const r = ring(k, 1, 1)
          r[4] = 0
          return r
        },
      )
    }
    return out
  },
}
const HEAD = `#version 300 es
precision highp float;
in vec3 inner; in vec3 off; in vec4 A; in vec4 B; in vec4 C;
uniform mat4 sun; uniform vec4 tile;
vec3 N,P;
void place(){ N=normalize(off); vec3 q=inner*max(B.xyz-A.w,0.)+N*A.w; float c=cos(B.w),s=sin(B.w); mat2 m=mat2(c,-s,s,c); q.xz=m*q.xz; N.xz=m*N.xz; P=q+A.xyz; }`
const SHADE_V =
  HEAD +
  `
void main(){ place(); vec4 s=sun*vec4(P,1.); gl_Position=vec4(s.xy*tile.xy+tile.zw,s.z,1.); if(C.a<0.) gl_Position=vec4(9.); }`
const SHADE_F = `#version 300 es
precision mediump float; out vec4 o; void main(){ o=vec4(1.); }`
const VIEW_V =
  HEAD +
  `
uniform mat3 turn; uniform vec4 box; uniform vec2 frame; uniform float lift;
out vec3 n; out vec3 p; out vec4 c; out vec3 s;
void main(){ place(); n=N; p=P; c=C; vec4 k=sun*vec4(P,1.); s=vec3((k.xy*tile.xy+tile.zw)*.5+.5,k.z*.5+.5);
vec3 v=turn*(P+vec3(0.,lift,0.)); gl_Position=vec4((box.xy+v.xy*box.z)/frame,-v.z*.008,1.); }`
const VIEW_F = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 n; in vec3 p; in vec4 c; in vec3 s; out vec4 o;
uniform sampler2DShadow map; uniform vec3 light; uniform vec2 texel; uniform vec4 bounds; uniform float bare;
float shade(){ float t=0.; for(int i=-2;i<=2;i++) for(int j=-2;j<=2;j++){ vec2 u=clamp(s.xy+vec2(float(i),float(j))*texel*1.7,bounds.xy,bounds.zw); t+=texture(map,vec3(u,s.z-.0022)); } return t/25.; }
void main(){
vec3 N=normalize(n); float sh=shade();
if(c.a<0.){ float a=(1.-sh)*.17*smoothstep(12.,5.,max(abs(p.x),abs(p.z))); o=vec4(vec3(.1,.11,.36)*a,a); return; }
float d=max(dot(N,light),0.)*sh, sky=.5+.5*N.y;
float near=min(smoothstep(-5.4,-3.2,p.x),smoothstep(-5.4,-3.2,p.z)); near=max(near,bare);
float ao=mix(.86,1.,smoothstep(-.1,1.1,p.y))*mix(.86,1.,near); if(N.y>.7) ao=mix(.88,1.,near);
vec3 k=c.rgb*(mix(vec3(.55,.58,.80),vec3(.72,.755,.90),sky)*ao+vec3(1.,.965,.89)*d*.47);
k=mix(k,c.rgb*1.04,clamp(c.a,0.,1.)*.55);
o=vec4(min(k,1.),1.);
}`
const SIDE = 1024,
  COLS = 4,
  ROWS = 2,
  LIGHT = (() => {
    const v = [0.78, 1.05, 0.3],
      l = Math.hypot(...v)
    return v.map((x) => x / l)
  })()
const SUN_VIEW = (() => {
  const f = LIGHT,
    r = [f[2], 0, -f[0]].map((x) => x / Math.hypot(f[0], f[2])),
    u = [f[1] * r[2], f[2] * r[0] - f[0] * r[2], -f[1] * r[0]],
    size = 9.4,
    deep = 15,
    c = [0, 1.6, 0]
  const row = (v, k) => [v[0] / k, v[1] / k, v[2] / k, -(v[0] * c[0] + v[1] * c[1] + v[2] * c[2]) / k]
  const a = row(r, size),
    b = row(u, size),
    z = row(f, -deep)
  return [a[0], b[0], z[0], 0, a[1], b[1], z[1], 0, a[2], b[2], z[2], 0, a[3], b[3], z[3], 1]
})()

export class Painter {
  constructor(canvas) {
    this.canvas = canvas
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: true, alpha: true }))
    if (!gl) throw new Error('this browser cannot draw in 3D')
    const program = (vs, fs) => {
      const p = gl.createProgram()
      for (const [type, text] of [
        [gl.VERTEX_SHADER, vs],
        [gl.FRAGMENT_SHADER, fs],
      ]) {
        const sh = gl.createShader(type)
        gl.shaderSource(sh, text)
        gl.compileShader(sh)
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh))
        gl.attachShader(p, sh)
      }
      ;['inner', 'off', 'A', 'B', 'C'].forEach((name, i) => gl.bindAttribLocation(p, i, name))
      gl.linkProgram(p)
      const u = {}
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const { name } = gl.getActiveUniform(p, i)
        u[name] = gl.getUniformLocation(p, name)
      }
      return { p, u }
    }
    this.shadow = program(SHADE_V, SHADE_F)
    this.view = program(VIEW_V, VIEW_F)
    this.mesh = {}
    for (const [name, make] of Object.entries(MESHES)) {
      const data = new Float32Array(make()),
        array = gl.createVertexArray(),
        fixed = gl.createBuffer(),
        each = gl.createBuffer(),
        room = name === 'block' ? 4200 : 700
      gl.bindVertexArray(array)
      gl.bindBuffer(gl.ARRAY_BUFFER, fixed)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      for (const i of [0, 1]) {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12)
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, each)
      gl.bufferData(gl.ARRAY_BUFFER, room * 48, gl.DYNAMIC_DRAW)
      for (const i of [2, 3, 4]) {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribDivisor(i, 1)
      }
      this.mesh[name] = { array, each, corners: data.length / 6, data: new Float32Array(room * 12), used: 0, room }
    }
    this.map = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.map)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SIDE * COLS, SIDE * ROWS)
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
      [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v)
    this.target = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.map, 0)
    gl.drawBuffers([gl.NONE])
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.enable(gl.DEPTH_TEST)
  }
  wipe() {
    for (const m of Object.values(this.mesh)) m.used = 0
  }
  put(kind, x, y, z, hx, hy, hz, r, colour, yaw = 0, glow = 0) {
    const m = this.mesh[kind]
    if (m.used >= m.room) return
    const c = typeof colour === 'string' ? rgb(colour) : colour,
      d = m.data,
      i = m.used++ * 12
    d[i] = x
    d[i + 1] = y
    d[i + 2] = z
    d[i + 3] = Math.min(r, hx, hy, hz)
    d[i + 4] = hx
    d[i + 5] = hy
    d[i + 6] = hz
    d[i + 7] = yaw
    d[i + 8] = c[0]
    d[i + 9] = c[1]
    d[i + 10] = c[2]
    d[i + 11] = glow
  }
  group(make) {
    const from = Object.values(this.mesh).map((m) => m.used)
    make()
    return Object.values(this.mesh).map((m, i) => [m, from[i], m.used - from[i]])
  }
  render(group) {
    const { gl } = this
    for (const [m, from, count] of group) {
      if (!count) continue
      gl.bindVertexArray(m.array)
      gl.bindBuffer(gl.ARRAY_BUFFER, m.each)
      for (const i of [2, 3, 4]) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, from * 48 + (i - 2) * 16)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, m.corners, count)
    }
  }

  // Each pass is a group of shapes, a square of the shadow map, and the place on the screen it is seen at. That place
  // may have an edge above and below which nothing is drawn.
  paint(passes, W, H) {
    const { gl, canvas } = this,
      w = canvas.width,
      h = canvas.height
    for (const m of Object.values(this.mesh)) {
      gl.bindBuffer(gl.ARRAY_BUFFER, m.each)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, m.data, 0, m.used * 12)
    }
    // Shadows first, one square of the map for each scene.
    const spot = (i) => [1 / COLS, 1 / ROWS, ((i % COLS) * 2 + 1) / COLS - 1, (Math.floor(i / COLS) * 2 + 1) / ROWS - 1]
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target)
    gl.useProgram(this.shadow.p)
    gl.enable(gl.SCISSOR_TEST)
    gl.uniformMatrix4fv(this.shadow.u.sun, false, SUN_VIEW)
    gl.viewport(0, 0, SIDE * COLS, SIDE * ROWS)
    const done = new Set()
    for (const p of passes) {
      if (p.tile < 0 || done.has(p.tile)) continue
      done.add(p.tile)
      gl.scissor((p.tile % COLS) * SIDE, Math.floor(p.tile / COLS) * SIDE, SIDE, SIDE)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.uniform4fv(this.shadow.u.tile, spot(p.tile))
      this.render(p.g)
    }
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const { p: program, u } = this.view
    gl.useProgram(program)
    gl.uniformMatrix4fv(u.sun, false, SUN_VIEW)
    gl.uniform3fv(u.light, LIGHT)
    gl.uniform2f(u.texel, 1 / (SIDE * COLS), 1 / (SIDE * ROWS))
    gl.uniform2f(u.frame, W / 2, H / 2)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    let tile = 0
    for (const p of passes) {
      if (p.tile >= 0) tile = p.tile
      const { edge } = p.at
      if (edge) {
        const [top, bottom] = edge.map((y) => Math.round((1 - y / H) * h))
        gl.enable(gl.SCISSOR_TEST)
        gl.scissor(0, bottom, w, top - bottom)
      } else gl.disable(gl.SCISSOR_TEST)
      const c = tile % COLS,
        r = Math.floor(tile / COLS),
        e = 3 / SIDE
      gl.uniform4fv(u.tile, spot(tile))
      gl.uniform4f(u.bounds, (c + e) / COLS, (r + e) / ROWS, (c + 1 - e) / COLS, (r + 1 - e) / ROWS)
      gl.uniform1f(u.bare, p.bare ? 1 : 0)
      gl.uniformMatrix3fv(u.turn, false, p.m)
      gl.uniform4f(u.box, p.at.x - W / 2, H / 2 - p.at.y, p.at.scale, 0)
      gl.uniform1f(u.lift, p.lift)
      this.render(p.g)
    }
  }
}
