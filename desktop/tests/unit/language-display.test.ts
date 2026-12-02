import { describe, expect, it, vi } from "vitest";

import { formatLanguageTag, languageDisplayName } from "@/lib/language-display";

describe("language display formatting", () => {
  it("keeps the canonical BCP 47 tag visible beside a localized name", () => {
    const displayName = languageDisplayName("zh-Hant-TW", "en");
    const formatted = formatLanguageTag("zh-Hant-TW", "en");

    expect(displayName).not.toBe("zh-Hant-TW");
    expect(formatted).toContain(displayName);
    expect(formatted).toContain("zh-Hant-TW");
  });

  it("uses the requested display language when it is supported", () => {
    expect(formatLanguageTag("en", "fr")).toBe("anglais (en)");
  });

  it("uses the runtime display language under the POSIX locale", () => {
    const name = new Intl.DisplayNames(undefined, { type: "language" }).of("en-US");
    expect(formatLanguageTag("en-US", "C")).toBe(`${name} (en-US)`);
  });

  it("keeps a malformed recording tag unchanged", () => {
    expect(formatLanguageTag("invalid_tag", "C")).toBe("invalid_tag");
  });

  it("keeps the recording tag when the runtime lacks display names", () => {
    vi.stubGlobal("Intl", { getCanonicalLocales: Intl.getCanonicalLocales });
    try {
      expect(formatLanguageTag("en-US", "en")).toBe("en-US");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
