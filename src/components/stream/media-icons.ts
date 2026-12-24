import { createLucideIcon } from 'lucide-react'

// The marks of the networks, drawn with the same line as the rest: the
// icon set no longer brings them.

export const Instagram = createLucideIcon('instagram', [
  ['rect', { width: '20', height: '20', x: '2', y: '2', rx: '5', ry: '5', key: 'a' }],
  ['circle', { cx: '12', cy: '12', r: '4.2', key: 'b' }],
  ['path', { d: 'M17.5 6.5h.01', key: 'c' }],
])
export const Facebook = createLucideIcon('facebook', [
  ['path', { d: 'M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z', key: 'a' }],
])
export const Linkedin = createLucideIcon('linkedin', [
  ['path', { d: 'M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z', key: 'a' }],
  ['rect', { width: '4', height: '12', x: '2', y: '9', key: 'b' }],
  ['circle', { cx: '4', cy: '4', r: '2', key: 'c' }],
])
export const Youtube = createLucideIcon('youtube', [
  ['path', { d: 'M2.5 17a24 24 0 0 1 0-10 2 2 0 0 1 1.4-1.4 50 50 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24 24 0 0 1 0 10 2 2 0 0 1-1.4 1.4 50 50 0 0 1-16.2 0A2 2 0 0 1 2.5 17', key: 'a' }],
  ['path', { d: 'm10 15 5-3-5-3z', key: 'b' }],
])
export const Google = createLucideIcon('google', [
  ['path', { d: 'M18 5.9A8.6 8.6 0 1 0 20.6 12h-8.2', key: 'a' }],
])
