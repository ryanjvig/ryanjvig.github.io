export function element <T extends HTMLElement> (id: string, type: new () => T): T {
  const found = document.getElementById(id)
  if (!(found instanceof type)) throw new Error(`Missing #${id}`)
  return found
}

export const input = (id: string): HTMLInputElement => element(id, HTMLInputElement)
export const button = (id: string): HTMLButtonElement => element(id, HTMLButtonElement)
export const select = (id: string): HTMLSelectElement => element(id, HTMLSelectElement)

export const isTyping = (event: Event): boolean =>
  event.target instanceof HTMLInputElement && event.target.type === 'text'
