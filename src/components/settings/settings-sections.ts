import {
  BookOpen,
  Bot,
  Coins,
  FileText,
  GitBranch,
  Inbox,
  KeyRound,
  LayoutGrid,
  MessageSquareReply,
  MessageSquareText,
  Palette,
  Phone,
  PlugZap,
  Radio,
  Shield,
  Siren,
  Smartphone,
  Tags,
  User,
  UsersRound,
  Waypoints,
  Workflow,
  Zap,
  type LucideIcon,
} from 'lucide-react';

import type { PieceKey } from '@/lib/engine/flow';

/** Every part of the system, and where it is set up. */
export const PARTS: Record<PieceKey, { icon: LucideIcon; href: string }> = {
  whatsapp: { icon: Smartphone, href: '/settings?tab=whatsapp' },
  agent: { icon: Bot, href: '/agents' },
  knowledge: { icon: BookOpen, href: '/agents' },
  sequences: { icon: Zap, href: '/automations' },
  templates: { icon: MessageSquareText, href: '/settings?tab=templates' },
  voice: { icon: Phone, href: '/settings?tab=voice' },
  pipeline: { icon: GitBranch, href: '/pipelines' },
  flows: { icon: Workflow, href: '/flows' },
  broadcasts: { icon: Radio, href: '/broadcasts' },
  quickReplies: { icon: MessageSquareReply, href: '/settings?tab=quick-replies' },
  teamAlert: { icon: Siren, href: '/agents' },
};

/**
 * Settings information architecture for the redesigned page.
 *
 * The flat tab strip became a grouped left rail with a new Overview
 * landing. The URL query param stays `?tab=` (deep-linkable, and it
 * keeps the existing links in sidebar.tsx / header.tsx working) — we
 * just map the old values onto the new sections.
 */
export const SETTINGS_SECTIONS = [
  'overview',
  'profile',
  'security',
  'appearance',
  'whatsapp',
  'voice',
  'sources',
  'templates',
  'quick-replies',
  'inbox',
  'fields',
  'deals',
  'members',
  'api',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const DEFAULT_SECTION: SettingsSection = 'overview';

/** Rail grouping. `adminOnly` items are hidden for non-admins. */
export interface SectionMeta {
  id: SettingsSection;
  label: string;
  icon: LucideIcon;
  group: 'top' | 'account' | 'workspace';
}

export const SECTION_META: Record<SettingsSection, SectionMeta> = {
  overview: { id: 'overview', label: 'Overview', icon: LayoutGrid, group: 'top' },
  profile: { id: 'profile', label: 'Your profile', icon: User, group: 'account' },
  security: { id: 'security', label: 'Login & security', icon: Shield, group: 'account' },
  appearance: { id: 'appearance', label: 'Appearance', icon: Palette, group: 'account' },
  whatsapp: { id: 'whatsapp', label: 'WhatsApp', icon: PlugZap, group: 'workspace' },
  voice: { id: 'voice', label: 'Voice', icon: Phone, group: 'workspace' },
  sources: { id: 'sources', label: 'Sources', icon: Waypoints, group: 'workspace' },
  templates: { id: 'templates', label: 'Templates', icon: FileText, group: 'workspace' },
  'quick-replies': { id: 'quick-replies', label: 'Quick replies', icon: Zap, group: 'workspace' },
  inbox: { id: 'inbox', label: 'Inbox', icon: Inbox, group: 'workspace' },
  fields: { id: 'fields', label: 'Fields & tags', icon: Tags, group: 'workspace' },
  deals: { id: 'deals', label: 'Deals & currency', icon: Coins, group: 'workspace' },
  members: { id: 'members', label: 'Team members', icon: UsersRound, group: 'workspace' },
  api: { id: 'api', label: 'API keys', icon: KeyRound, group: 'workspace' },
};

export const RAIL_GROUPS: { label: string | null; group: SectionMeta['group'] }[] = [
  { label: null, group: 'top' },
  { label: 'Account', group: 'account' },
  { label: 'Workspace', group: 'workspace' },
];

function isSection(value: string | null): value is SettingsSection {
  return !!value && (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

/**
 * Resolve a raw `?tab=` value to a section. Legacy tabs from the old
 * flat layout collapse onto their new home (Tags + Custom fields → the
 * merged "Fields & tags" section). Anything unknown falls back to the
 * Overview landing.
 */
export function resolveSection(raw: string | null): SettingsSection {
  if (raw === 'tags' || raw === 'custom-fields') return 'fields';
  if (isSection(raw)) return raw;
  return DEFAULT_SECTION;
}
