function addCell(cells, item, right, size) {
  const last = cells.at(-1);
  if (!last || item.x - right >= Math.max(8, size * 1.2)) {
    cells.push(item.text);
  } else {
    const separator = item.x - right > Math.max(0.8, size * 0.12) ? " " : "";
    cells[cells.length - 1] = last + separator + item.text;
  }
}

export function pdfLines(items) {
  let uncertain = false;
  const positioned = [];
  for (const item of items) {
    if (typeof item.str !== "string" || !item.str.trim()) continue;
    const [, skew, rotation, , x, y] = item.transform ?? [];
    if (![x, y, item.width].every(Number.isFinite) || item.dir !== "ltr"
      || Math.abs(skew) > 0.1 || Math.abs(rotation) > 0.1) {
      uncertain = true;
      continue;
    }
    if (item.str.includes("\ufffd")) uncertain = true;
    positioned.push({ x, y, width: item.width, size: Math.abs(item.height) || 10, text: item.str });
  }
  positioned.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const item of positioned) {
    const row = rows.at(-1);
    if (row && row.y - item.y <= Math.min(3, item.size * 0.28)) row.items.push(item);
    else rows.push({ y: item.y, items: [item] });
  }

  const lines = rows.map((row, index) => {
    row.items.sort((a, b) => a.x - b.x);
    const cells = [];
    let right = -Infinity;
    for (const item of row.items) {
      if (item.x < right - item.size * 0.5) uncertain = true;
      addCell(cells, item, right, item.size);
      right = Math.max(right, item.x + item.width);
    }
    const cleaned = cells.map((cell) => cell.trim());
    return { line: index + 1, text: cleaned.join("\t"), cells: cleaned };
  });
  return { lines, uncertain };
}
