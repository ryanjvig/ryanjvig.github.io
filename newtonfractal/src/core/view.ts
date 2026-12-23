import type { Complex } from './complex'

/** The part of the plane being shown. Pixels are square, and the imaginary axis points up. */
export interface View {
  readonly center: Complex
  /** Length of the real axis across the full image width. */
  readonly width: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

export const unitsPerPixel = (view: View, size: Size): number => view.width / size.width

/** Plane coordinates of a pixel position. The center of pixel n is n + 0.5. */
export function pixelToPlane (view: View, size: Size, x: number, y: number): Complex {
  const scale = unitsPerPixel(view, size)
  return {
    re: view.center.re + (x - size.width / 2) * scale,
    im: view.center.im - (y - size.height / 2) * scale
  }
}

export function planeToPixel (view: View, size: Size, point: Complex): { x: number, y: number } {
  const scale = unitsPerPixel(view, size)
  return {
    x: size.width / 2 + (point.re - view.center.re) / scale,
    y: size.height / 2 - (point.im - view.center.im) / scale
  }
}

/** Scales the view by `factor` (below 1 zooms in) while keeping the point under a pixel in place. */
export function zoomAt (view: View, size: Size, x: number, y: number, factor: number): View {
  const anchor = pixelToPlane(view, size, x, y)
  return {
    center: {
      re: anchor.re + (view.center.re - anchor.re) * factor,
      im: anchor.im + (view.center.im - anchor.im) * factor
    },
    width: view.width * factor
  }
}
