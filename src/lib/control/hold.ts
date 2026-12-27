/**
 * The bar has the word: it is being written in, or it has just taken somebody
 * somewhere and what they go on typing is still for it. A page that comes up
 * meanwhile leaves the cursor alone, so an order never lands in a customer's chat.
 */
let ledAt = -Infinity
export const holdCursor = () => void (ledAt = Date.now())
/** It took them there a moment ago. */
export const justLed = () => Date.now() - ledAt < 6000
export const barHasCursor = () => justLed() || !!document.activeElement?.closest('[data-control]')
