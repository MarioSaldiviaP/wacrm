import { describe, expect, it } from 'vitest'
import { extractTemplateVariables, validateTemplatePayload } from '@/lib/whatsapp/template-validators'
import { AUTOMATION_TEMPLATES, QUOTE_TEMPLATE } from './templates'
import { readSequenceRules } from './sequence-rules'
import { validateStepsForActivation, validateTriggerForActivation } from './validate'

describe('starter automations', () => {
  it('every starter has a trigger the validator accepts', () => {
    for (const tpl of Object.values(AUTOMATION_TEMPLATES)) {
      expect(validateTriggerForActivation(tpl.trigger_type, tpl.trigger_config), tpl.slug).toEqual([])
    }
  })

  it('the ones a stage starts can be switched on as they come', () => {
    const ofStage = Object.values(AUTOMATION_TEMPLATES).filter((tpl) => tpl.trigger_type === 'stage_reached')
    expect(ofStage.map((tpl) => tpl.slug)).toEqual(['quote_follow_up', 'qualified_now', 'bought_care'])
    for (const { slug, steps } of ofStage) {
      expect(validateStepsForActivation(steps.map((s) => ({ step_type: s.step_type, step_config: s.step_config as Record<string, unknown> }))), slug).toEqual([])
    }
  })

  it('the quote is chased with a template WhatsApp accepts, and the step fills its only blank', () => {
    expect(validateTemplatePayload(QUOTE_TEMPLATE).bodyVarCount).toBe(1)
    const step = AUTOMATION_TEMPLATES.quote_follow_up.steps[1].step_config as { variables: Record<string, string> }
    expect(Object.keys(step.variables)).toEqual(extractTemplateVariables(QUOTE_TEMPLATE.body_text))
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
