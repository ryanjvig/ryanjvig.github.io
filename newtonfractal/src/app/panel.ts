import { button, element, isTyping } from './dom'

const PHONE = '(max-width: 700px)'

/** The settings are a side panel on wide screens and a bottom sheet on phones. */
export function startPanel (): void {
  const toggle = button('panelToggle')
  const phone = window.matchMedia(PHONE)
  let open = true
  const setOpen = (next: boolean): void => {
    open = next
    document.body.classList.toggle('panel-open', open)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.textContent = open ? 'Hide settings' : 'Settings'
  }
  const setDefault = (): void => { setOpen(!phone.matches && window.innerHeight > 500) }
  setDefault()
  phone.addEventListener('change', setDefault)

  let swipeStart: number | null = null
  let swiped = false
  const header = element('panelHeader', HTMLElement)
  header.addEventListener('pointerdown', (event) => {
    swiped = false
    swipeStart = phone.matches ? event.clientY : null
  })
  window.addEventListener('pointerup', (event) => {
    if (swipeStart !== null && Math.abs(event.clientY - swipeStart) > 24) {
      swiped = true
      setOpen(event.clientY < swipeStart)
    }
    swipeStart = null
  })
  toggle.addEventListener('click', () => {
    if (!swiped) setOpen(!open)
    swiped = false
  })
  document.addEventListener('keydown', (event) => {
    if (event.shiftKey && event.code === 'Space' && !isTyping(event)) {
      event.preventDefault()
      setOpen(!open)
    }
  })
}
