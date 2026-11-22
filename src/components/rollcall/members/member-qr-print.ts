export type PrintMemberQrInput = {
  name: string;
  memberId: string;
  qrDataUrl: string;
};

export type PrintMemberQrResult =
  | { ok: true }
  | { ok: false; reason: "invalid-qr" | "popup-blocked" };

const SAFE_RASTER_DATA_URL =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export function isSafeQrDataUrl(url: string): boolean {
  return SAFE_RASTER_DATA_URL.test(url.trim());
}

export function printMemberQr({
  name,
  memberId,
  qrDataUrl,
}: PrintMemberQrInput): PrintMemberQrResult {
  const normalizedUrl = qrDataUrl.trim();
  if (!isSafeQrDataUrl(normalizedUrl)) {
    return { ok: false, reason: "invalid-qr" };
  }

  const printWindow = window.open("", "_blank", "width=500,height=600");
  if (!printWindow) {
    return { ok: false, reason: "popup-blocked" };
  }

  const doc = printWindow.document;
  doc.head.replaceChildren();
  doc.body.replaceChildren();

  const title = doc.createElement("title");
  title.textContent = `${name} member QR`;
  doc.head.appendChild(title);

  const main = doc.createElement("main");
  main.style.fontFamily = "sans-serif";
  main.style.textAlign = "center";
  main.style.padding = "32px";

  const heading = doc.createElement("h1");
  heading.textContent = name;

  const img = doc.createElement("img");
  img.src = normalizedUrl;
  img.alt = `QR code for ${memberId}`;

  const idText = doc.createElement("p");
  idText.textContent = memberId;

  main.append(heading, img, idText);
  doc.body.appendChild(main);

  printWindow.focus();
  printWindow.print();
  return { ok: true };
}
