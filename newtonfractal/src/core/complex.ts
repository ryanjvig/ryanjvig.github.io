/** Complex arithmetic on plain values. Used for constants and reference evaluation, not in the render loop. */
export interface Complex {
  readonly re: number
  readonly im: number
}

export const complex = (re: number, im = 0): Complex => ({ re, im })

export const add = (a: Complex, b: Complex): Complex => complex(a.re + b.re, a.im + b.im)
export const sub = (a: Complex, b: Complex): Complex => complex(a.re - b.re, a.im - b.im)
export const neg = (a: Complex): Complex => complex(0 - a.re, 0 - a.im)
export const mul = (a: Complex, b: Complex): Complex =>
  complex(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re)
export const abs = (a: Complex): number => Math.hypot(a.re, a.im)
export const isFinite = (a: Complex): boolean => Number.isFinite(a.re) && Number.isFinite(a.im)

export function div (a: Complex, b: Complex): Complex {
  const n = b.re * b.re + b.im * b.im
  return complex((a.re * b.re + a.im * b.im) / n, (a.im * b.re - a.re * b.im) / n)
}

export function exp (a: Complex): Complex {
  const m = Math.exp(a.re)
  return a.im === 0 ? complex(m) : complex(m * Math.cos(a.im), m * Math.sin(a.im))
}

/** Principal logarithm: imaginary part in (-pi, pi]. */
export const log = (a: Complex): Complex => complex(Math.log(abs(a)), Math.atan2(a.im, a.re))

export function sqrt (a: Complex): Complex {
  const m = abs(a)
  if (m === 0) return complex(0)
  if (a.re >= 0) {
    const re = Math.sqrt((m + a.re) / 2)
    return complex(re, a.im / (2 * re))
  }
  const im = Math.sqrt((m - a.re) / 2)
  return complex(Math.abs(a.im) / (2 * im), a.im < 0 ? -im : im)
}

export const sin = (a: Complex): Complex =>
  complex(Math.sin(a.re) * Math.cosh(a.im), Math.cos(a.re) * Math.sinh(a.im))
export const cos = (a: Complex): Complex =>
  complex(Math.cos(a.re) * Math.cosh(a.im), 0 - Math.sin(a.re) * Math.sinh(a.im))
export const sinh = (a: Complex): Complex =>
  complex(Math.sinh(a.re) * Math.cos(a.im), Math.cosh(a.re) * Math.sin(a.im))
export const cosh = (a: Complex): Complex =>
  complex(Math.cosh(a.re) * Math.cos(a.im), Math.sinh(a.re) * Math.sin(a.im))

export function tan (a: Complex): Complex {
  // cosh overflows for large |im|, where tan has already settled at +-i
  if (Math.abs(a.im) > 20) return complex(0, Math.sign(a.im))
  const d = Math.cos(2 * a.re) + Math.cosh(2 * a.im)
  return complex(Math.sin(2 * a.re) / d, Math.sinh(2 * a.im) / d)
}

export function tanh (a: Complex): Complex {
  const t = tan(complex(0 - a.im, a.re))
  return complex(t.im, 0 - t.re)
}

/** Largest |n| for which z^n is expanded into multiplications rather than using exp and log. */
export const MAX_INTEGER_POWER = 1024

export const isIntegerPower = (p: Complex): boolean =>
  p.im === 0 && Number.isInteger(p.re) && Math.abs(p.re) <= MAX_INTEGER_POWER

export function pow (base: Complex, power: Complex): Complex {
  if (isIntegerPower(power)) {
    let result = complex(1)
    let square = base
    for (let n = Math.abs(power.re); n > 0; n = Math.floor(n / 2)) {
      if (n % 2 === 1) result = mul(result, square)
      square = mul(square, square)
    }
    return power.re < 0 ? div(complex(1), result) : result
  }
  if (base.re === 0 && base.im === 0 && power.re > 0) return complex(0)
  return exp(mul(power, log(base)))
}
