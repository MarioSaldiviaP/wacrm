import { describe, expect, it } from 'vitest'
import { AUTOMATION_TEMPLATES } from './templates'
import { readSequenceRules } from './sequence-rules'
import { validateStepsForActivation, validateTriggerForActivation } from './validate'

describe('starter automations', () => {
  it('every starter has a trigger the validator accepts', () => {
    for (const tpl of Object.values(AUTOMATION_TEMPLATES)) {
      expect(validateTriggerForActivation(tpl.trigger_type, tpl.trigger_config), tpl.slug).toEqual([])
    }
  })

  describe('follow-up reminder', () => {
    const tpl = AUTOMATION_TEMPLATES.follow_up_reminder

    it('is a sequence that stops by itself, not a message a day later no matter what', () => {
      expect(readSequenceRules(tpl.trigger_config)).toEqual({
        stop_on_reply: true,
        stop_on_human: true,
        service_window_only: true,
      })
    })

    it('writes inside the 24 hours in which WhatsApp still takes a free-form message', () => {
      const wait = tpl.steps[0]
      expect(wait.step_type).toBe('wait')
      const cfg = wait.step_config as { amount: number; unit: string; from?: string }
      const hours = cfg.unit === 'days' ? cfg.amount * 24 : cfg.unit === 'hours' ? cfg.amount : cfg.amount / 60
      expect(hours).toBeLessThan(24)
      expect(cfg.from).toBe('start')
      expect(tpl.steps[1].step_type).toBe('send_message')
    })

    it('can be switched on as it comes', () => {
      expect(
        validateStepsForActivation(
          tpl.steps.map((s) => ({ step_type: s.step_type, step_config: s.step_config as Record<string, unknown> })),
        ),
      ).toEqual([])
    })
  })
})
