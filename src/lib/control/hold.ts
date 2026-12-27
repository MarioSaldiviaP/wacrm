/**
 * The bar has the word: it is being written in, or it has just taken somebody
 * somewhere and what they go on typing is still for it. A page that comes up
 * meanwhile leaves the cursor alone, so an order never lands in a customer's chat.
 */
let ledAt = -Infinity
export const holdCursor = () => {
  ledAt = Date.now()
  // Whatever they touch next is where they want to be.
  window.addEventListener('pointerdown', () => void (ledAt = -Infinity), { once: true, capture: true })
}
/** How long is left of the moment after it took them there. */
export const heldFor = () => ledAt + 4000 - Date.now()
export const justLed = () => heldFor() > 0
export const barHasCursor = () => justLed() || !!document.activeElement?.closest('[data-control]')
