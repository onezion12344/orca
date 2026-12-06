export type NativeChatConcurrencySettings = {
  /** Agent chat processes this host keeps live at once; 0 runs as many as asked (default). */
  nativeChatMaxConcurrent?: number
}

/** Off by default: the governor only changes behavior when an operator opts in. */
export const NATIVE_CHAT_MAX_CONCURRENT_OFF = 0
export const DEFAULT_NATIVE_CHAT_MAX_CONCURRENT = NATIVE_CHAT_MAX_CONCURRENT_OFF

/** Saved limit as given, or "off" when absent or unusable; persisted settings are untrusted. */
export function nativeChatConcurrencyLimit(
  settings: { readonly nativeChatMaxConcurrent?: unknown } | null | undefined
): number {
  const value = settings?.nativeChatMaxConcurrent
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : DEFAULT_NATIVE_CHAT_MAX_CONCURRENT
}
