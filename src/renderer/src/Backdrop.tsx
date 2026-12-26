import { useEffect, useRef } from 'react'

const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }'

/** Three soft lights that melt into each other. The noise hides the steps of a dark gradient */
const FRAGMENT = `
precision mediump float;
uniform vec2 size; uniform float time; uniform float strength;
float light (vec2 at, vec2 center, float radius) { vec2 d = (at - center) * vec2(.62, 1.); return exp(-dot(d, d) / (radius * radius)); }
float noise (vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453); }
void main () {
  float ratio = size.x / size.y;
  vec2 at = gl_FragCoord.xy / size.y;
  float t = time;
  vec2 bend = .09 * vec2(sin(at.y * 3.1 + t * .9), cos(at.x * 2.3 - t * .7));
  at += bend;
  float violet = light(at, vec2(ratio * .86 + .22 * sin(t * .53), 1.02 + .18 * cos(t * .41)), .78);
  float blue = light(at, vec2(ratio * .60 + .34 * cos(t * .37), .92 + .26 * sin(t * .47)), .52);
  float teal = light(at, vec2(ratio * .95 + .24 * cos(t * .61), .10 + .30 * sin(t * .33)), .46);
  float field = violet + blue + teal;
  vec3 color = (violet * vec3(.42, .36, .94) + blue * vec3(.33, .37, .96) + teal * vec3(.31, .70, .88)) / max(field, .001);
  float alpha = (1. - exp(-field * 1.15)) * strength + (noise(gl_FragCoord.xy) - .5) / 160.;
  alpha = clamp(alpha, 0., 1.);
  gl_FragColor = vec4(color * alpha, alpha);
}`

const FRAME_MS = 1000 / 30
/** Drawn small and stretched: the lights have no detail to lose */
const SCALE = .25
/** The grid follows the mouse and drifts on, as in the hero of the Patternity site */
const FOLLOW_MS = 180
const DRIFT_MS = 480
const CRUISE = .006
const GRID = 128

function createLight (canvas: HTMLCanvasElement): ((time: number, strength: number) => void) | null {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' })

  if (gl == null) {
    return null
  }

  const program = gl.createProgram()

  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)

    if (shader == null) {
      return null
    }

    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }

  gl.linkProgram(program)

  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    return null
  }

  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.bindAttribLocation(program, 0, 'p')
  gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0)
  const [size, clock, power] = ['size', 'time', 'strength'].map(name => gl.getUniformLocation(program, name))

  return (time, strength) => {
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(size, canvas.width, canvas.height)
    gl.uniform1f(clock, time)
    gl.uniform1f(power, strength)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}

/**
 * The moving background of a hero block, behind its content. It rests while the window is
 * not in use, and stands still for those who asked the system for less motion. Without
 * WebGL the gradient of the stylesheet stays.
 */
export function Backdrop (props: { strength?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { strength = .4 } = props

  useEffect(() => {
    const canvas = ref.current
    const surface = canvas?.parentElement

    if (canvas == null || surface == null) {
      return
    }

    const light = createLight(canvas)
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    const grid = { x: 0, y: 0, followX: 0, followY: 0, targetX: 0, targetY: 0, speedX: -CRUISE / 2, speedY: CRUISE / 4, headingX: -.5, headingY: .25 }
    let pointer: { x: number, y: number } | null = null
    let frame = 0
    let previous = 0
    let clock = 40

    const draw = (): void => {
      light?.(clock, strength)
      surface.style.setProperty('--grid-x', `${(grid.x + grid.followX).toFixed(2)}px`)
      surface.style.setProperty('--grid-y', `${(grid.y + grid.followY).toFixed(2)}px`)
    }
    const step = (now: number): void => {
      frame = requestAnimationFrame(step)
      const elapsed = previous === 0 ? FRAME_MS : now - previous

      if (elapsed < FRAME_MS - 2) {
        return
      }

      const time = Math.min(elapsed, 100)
      const follow = 1 - Math.exp(-time / FOLLOW_MS)
      const drift = 1 - Math.exp(-time / DRIFT_MS)
      const cruise = pointer == null ? CRUISE : 0
      previous = now
      clock += time / 1000 * .55
      grid.speedX += (grid.headingX * cruise - grid.speedX) * drift
      grid.speedY += (grid.headingY * cruise - grid.speedY) * drift
      grid.x = (grid.x + grid.speedX * time) % GRID
      grid.y = (grid.y + grid.speedY * time) % GRID
      grid.followX += (grid.targetX - grid.followX) * follow
      grid.followY += (grid.targetY - grid.followY) * follow
      draw()
    }
    const update = (): void => {
      cancelAnimationFrame(frame)
      frame = 0
      previous = 0

      if (!still.matches && !document.hidden && document.hasFocus()) {
        frame = requestAnimationFrame(step)
      }
    }
    const move = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') {
        return
      }

      if (pointer != null) {
        const [x, y] = [event.clientX - pointer.x, event.clientY - pointer.y]
        const distance = Math.hypot(x, y)

        if (distance >= 2) {
          grid.headingX = x / distance
          grid.headingY = y / distance
        }
      }

      const bounds = surface.getBoundingClientRect()
      pointer = { x: event.clientX, y: event.clientY }
      grid.targetX = ((event.clientX - bounds.left) / bounds.width - .5) * 36
      grid.targetY = ((event.clientY - bounds.top) / bounds.height - .5) * 24
    }
    const leave = (): void => { pointer = null }
    const resize = new ResizeObserver(() => {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * SCALE))
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * SCALE))
      draw()
    })

    surface.classList.toggle('lit', light != null)
    resize.observe(canvas)
    surface.addEventListener('pointermove', move, { passive: true })
    surface.addEventListener('pointerleave', leave)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    still.addEventListener('change', update)
    update()

    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      surface.removeEventListener('pointermove', move)
      surface.removeEventListener('pointerleave', leave)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      still.removeEventListener('change', update)
    }
  }, [strength])

  return <canvas ref={ref} className='backdrop' aria-hidden='true' />
}
