export function generatedRatePdf() {
  const encoder = new TextEncoder();
  const stream = (commands) => `<< /Length ${encoder.encode(commands).length} >>\nstream\n${commands}\nendstream`;
  const printed = (x, y, value) => `BT /F1 12 Tf 1 0 0 1 ${x} ${y} Tm (${value}) Tj ET`;
  const pdfObjects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 440] /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 440] /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 440] /Contents 9 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream([
      printed(30, 395, "Fictional Quartz Community Bank"),
      printed(30, 373, "Rates apply to new purchases only."),
      printed(30, 331, "Intro APR"), printed(210, 331, "3.49%"),
      printed(30, 309, "Offer period"), printed(210, 309, "7 months"),
    ].join("\n")),
    stream(printed(30, 395, "There is no annual fee for this fictional offer.")),
    stream("0.3 0.5 0.7 rg 30 350 200 40 re f"),
  ];
  let pdf = "%PDF-1.7\n";
  const offsets = pdfObjects.map((value, index) => {
    const offset = encoder.encode(pdf).length;
    pdf += `${index + 1} 0 obj\n${value}\nendobj\n`;
    return offset;
  });
  const xref = encoder.encode(pdf).length;
  pdf += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return encoder.encode(pdf);
}

export function generatedPng() {
  return Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII="),
    (char) => char.charCodeAt(0));
}
