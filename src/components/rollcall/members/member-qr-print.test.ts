import { afterEach, describe, expect, it, vi } from "vitest";

import { isSafeQrDataUrl, printMemberQr } from "./member-qr-print";

const VALID_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("member-qr-print", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("accepts raster image data URLs and rejects SVG or non-data URLs", () => {
    expect(isSafeQrDataUrl(VALID_PNG_DATA_URL)).toBe(true);
    expect(isSafeQrDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")).toBe(
      false,
    );
    expect(isSafeQrDataUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeQrDataUrl("https://evil.example/qr.png")).toBe(false);
    expect(isSafeQrDataUrl("")).toBe(false);
  });

  it("builds print document with textContent so HTML/script payloads never execute", () => {
    const fakeDoc = document.implementation.createHTMLDocument("");
    const writeSpy = vi.spyOn(fakeDoc, "write");
    const focus = vi.fn();
    const print = vi.fn();
    vi.spyOn(window, "open").mockReturnValue({
      document: fakeDoc,
      focus,
      print,
    } as unknown as Window);

    const maliciousName = '<img src=x onerror="window.__xss=1"><script>alert(1)</script>';
    const maliciousId = 'FNC-1" onmouseover="alert(2)';

    const result = printMemberQr({
      name: maliciousName,
      memberId: maliciousId,
      qrDataUrl: VALID_PNG_DATA_URL,
    });

    expect(result).toEqual({ ok: true });
    expect(writeSpy).not.toHaveBeenCalled();
    expect(fakeDoc.querySelectorAll("script")).toHaveLength(0);
    expect(fakeDoc.querySelectorAll("img")).toHaveLength(1);
    expect(fakeDoc.title).toBe(`${maliciousName} member QR`);
    expect(fakeDoc.querySelector("h1")?.textContent).toBe(maliciousName);
    expect(fakeDoc.querySelector("p")?.textContent).toBe(maliciousId);
    const img = fakeDoc.querySelector("img");
    expect(img?.getAttribute("src")).toBe(VALID_PNG_DATA_URL);
    expect(img?.getAttribute("alt")).toBe(`QR code for ${maliciousId}`);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("returns invalid-qr and does not open a window for unsafe QR URLs", () => {
    const openSpy = vi.spyOn(window, "open");
    const result = printMemberQr({
      name: "Ada Lovelace",
      memberId: "FNC-001",
      qrDataUrl: "javascript:alert(1)",
    });

    expect(result).toEqual({ ok: false, reason: "invalid-qr" });
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("returns popup-blocked when window.open returns null", () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    const result = printMemberQr({
      name: "Ada Lovelace",
      memberId: "FNC-001",
      qrDataUrl: VALID_PNG_DATA_URL,
    });

    expect(result).toEqual({ ok: false, reason: "popup-blocked" });
  });
});
