import type { Locale } from './context'
import type { Reason, Status } from '../data/contracts'

export const labels: Record<Status, string> = {
  RESOLVED: 'Resolved',
  NEEDS_CLARIFICATION: 'Needs clarification',
  UNRESOLVABLE: "Can't locate",
  TEMPORARILY_UNAVAILABLE: 'Temporarily unavailable',
}
export const explanations: Record<Reason, string> = {
  EXACT_GATE_VERIFIED: 'The entrance is backed by verified evidence.',
  BOUNDED_AREA_ONLY: 'A handoff area was found, not a verified entrance.',
  AMBIGUOUS_ANCHOR: 'More than one public landmark matches.',
  AMBIGUOUS_FRAME: 'The approach direction changes the result.',
  UNDERSPECIFIED: 'One more detail would help narrow the area.',
  MISSING_ANCHOR: 'This public landmark is missing from the map.',
  CONTRADICTORY_CONSTRAINTS: "These conditions can't all be true together",
  OUT_OF_COVERAGE: 'This address is outside the declared coverage zone.',
  UNUSABLE_SPEECH: 'Try recording again or type your directions.',
  STT_OUTAGE: 'Transcription is temporarily unavailable.',
  GATEWAY_OUTAGE: 'The gateway is temporarily unavailable.',
  SOLVER_TIMEOUT: 'The solver did not respond in time.',
}
export const languageNames = { en: 'English', hi: 'Hindi', or: 'Odia', 'hi-Latn': 'Hinglish' }
export const receiptInfo =
  "This authenticates the gateway's listed metadata fields. It does not prove delivery success, total cost, or compliance."
export const shareWarning =
  "Expiry stops future online access. It can't remove copies that were already downloaded or screenshotted."
let messages: Record<string, string> = {}
let language: Locale = 'en'
let pending = 0
export async function applyLanguage(locale: Locale) {
  const id = ++pending
  if (locale === language) return
  const catalog = locale === 'en' ? {} : await fetch('/i18n/' + locale + '.json').then((r) => r.json())
  if (id !== pending) return
  messages = catalog
  language = locale
  document.documentElement.lang = locale
}
// English messages double as stable lookup keys in the other catalogs.
export function t(message: string): string {
  return messages[message] || message
}
