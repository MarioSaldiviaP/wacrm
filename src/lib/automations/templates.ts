import type {
  AutomationStepConfig,
  AutomationStepType,
  AutomationTriggerConfig,
  AutomationTriggerType,
} from '@/types'
import { AGENT_DEFAULTS } from '@/lib/ai/agent/defaults'
import { getT } from '@/lib/i18n/translate'
import { metaLanguage } from '@/lib/visits/templates'

export type TemplateSlug =
  | 'quote_follow_up'
  | 'qualified_now'
  | 'bought_care'
  | 'welcome_message'
  | 'out_of_office'
  | 'lead_qualifier'
  | 'follow_up_reminder'

export interface TemplateStepSeed {
  step_type: AutomationStepType
  step_config: AutomationStepConfig
  branch?: 'yes' | 'no' | null
  /** Index (within this seed list) of the Condition parent, if nested. */
  parent_index?: number | null
}

export interface AutomationTemplateDefinition {
  slug: TemplateSlug
  name: string
  description: string
  trigger_type: AutomationTriggerType
  trigger_config: AutomationTriggerConfig
  steps: TemplateStepSeed[]
}

const t = getT('StarterAutomations')

/** Comma-separated keyword list from the catalogue → trimmed array. */
function keywords(key: string): string[] {
  return t(key)
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
}

/**
 * What `quote_follow_up` sends. Two days later WhatsApp only takes a template,
 * so the recipe brings its own: the step that sends it registers it with Meta.
 */
export const QUOTE_TEMPLATE = {
  name: 'seguimiento_cotizacion',
  category: 'Marketing' as const,
  language: metaLanguage(process.env.NEXT_PUBLIC_APP_LOCALE),
  body_text: t('quote_follow_up.text', { name: '{{1}}' }),
  sample_values: { body: [t('quote_follow_up.sample')] },
}

export const AUTOMATION_TEMPLATES: Record<TemplateSlug, AutomationTemplateDefinition> = {
  quote_follow_up: {
    slug: 'quote_follow_up',
    name: t('quote_follow_up.name'),
    description: t('quote_follow_up.description'),
    trigger_type: 'stage_reached',
    trigger_config: {
      phase: 'quoted',
      rules: { stop_on_reply: true, hours: '09:00-20:30', timezone: AGENT_DEFAULTS.timezone },
    },
    steps: [
      { step_type: 'wait', step_config: { amount: 2, unit: 'days', from: 'start' } },
      {
        step_type: 'send_template',
        step_config: {
          template_name: QUOTE_TEMPLATE.name,
          language: QUOTE_TEMPLATE.language,
          variables: { 1: '{{ contact.name }}' },
        },
      },
      { step_type: 'wait', step_config: { amount: 5, unit: 'days', from: 'start' } },
      { step_type: 'create_task', step_config: { title: t('quote_follow_up.task'), days: 0 } },
    ],
  },
  qualified_now: {
    slug: 'qualified_now',
    name: t('qualified_now.name'),
    description: t('qualified_now.description'),
    trigger_type: 'stage_reached',
    trigger_config: { phase: 'qualified' },
    steps: [
      { step_type: 'notify_team', step_config: { text: t('qualified_now.alert') } },
      { step_type: 'create_task', step_config: { title: t('qualified_now.task'), days: 1 } },
    ],
  },
  bought_care: {
    slug: 'bought_care',
    name: t('bought_care.name'),
    description: t('bought_care.description'),
    trigger_type: 'stage_reached',
    trigger_config: { phase: 'bought' },
    steps: [{ step_type: 'create_task', step_config: { title: t('bought_care.task'), days: 3 } }],
  },
  welcome_message: {
    slug: 'welcome_message',
    name: t('welcome_message.name'),
    description: t('welcome_message.description'),
    // first_inbound_message (added in PR #33) catches both brand-new
    // contacts AND manually-added/imported contacts on their first-ever
    // reply, which is what a user setting up a "welcome" automation
    // almost always wants. new_contact_created would miss the
    // manually-imported case.
    trigger_type: 'first_inbound_message',
    trigger_config: {},
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text: t('welcome_message.text'),
        },
      },
      {
        step_type: 'add_tag',
        step_config: { tag_id: '' },
      },
    ],
  },
  out_of_office: {
    slug: 'out_of_office',
    name: t('out_of_office.name'),
    description: t('out_of_office.description'),
    trigger_type: 'new_message_received',
    trigger_config: {},
    steps: [
      {
        step_type: 'condition',
        step_config: {
          subject: 'time_of_day',
          operand: '18:00-09:00',
        },
      },
      {
        step_type: 'send_message',
        step_config: {
          text: t('out_of_office.text'),
        },
        parent_index: 0,
        branch: 'yes',
      },
    ],
  },
  lead_qualifier: {
    slug: 'lead_qualifier',
    name: t('lead_qualifier.name'),
    description: t('lead_qualifier.description'),
    trigger_type: 'keyword_match',
    trigger_config: {
      keywords: keywords('lead_qualifier.keywords'),
      match_type: 'contains',
    },
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text: t('lead_qualifier.text'),
        },
      },
      {
        step_type: 'wait',
        step_config: { amount: 10, unit: 'minutes' },
      },
      {
        step_type: 'assign_conversation',
        step_config: { mode: 'round_robin' },
      },
    ],
  },
  follow_up_reminder: {
    slug: 'follow_up_reminder',
    name: t('follow_up_reminder.name'),
    description: t('follow_up_reminder.description'),
    // A reminder that fires a day later, whatever happened in between,
    // is two bugs: the contact may have answered long ago, and after 24
    // hours WhatsApp no longer takes a free-form message. So this one is
    // a sequence: three hours, and only if nobody wrote in the meantime
    // (see sequence-rules.ts).
    trigger_type: 'new_message_received',
    trigger_config: {
      rules: {
        stop_on_reply: true,
        stop_on_human: true,
        service_window_only: true,
      },
    },
    steps: [
      {
        step_type: 'wait',
        step_config: { amount: 3, unit: 'hours', from: 'start' },
      },
      {
        step_type: 'send_message',
        step_config: {
          text: t('follow_up_reminder.text'),
        },
      },
    ],
  },
}

export function getTemplate(slug: string): AutomationTemplateDefinition | null {
  return AUTOMATION_TEMPLATES[slug as TemplateSlug] ?? null
}
