function displayLocales(locale: string | undefined) {
  try {
    return Intl.getCanonicalLocales(locale);
  } catch {
    // WebKitGTK can report the POSIX locale "C". An empty list uses Intl's default.
    return [];
  }
}

export function languageDisplayName(languageBcp47: string, displayLocale = globalThis.navigator?.language) {
  try {
    return new Intl.DisplayNames(displayLocales(displayLocale), { type: "language" }).of(languageBcp47)
      ?? languageBcp47;
  } catch {
    return languageBcp47;
  }
}

export function formatLanguageTag(languageBcp47: string, displayLocale?: string) {
  const displayName = languageDisplayName(languageBcp47, displayLocale);
  return displayName === languageBcp47
    ? languageBcp47
    : `${displayName} (${languageBcp47})`;
}
