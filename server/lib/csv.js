// CSV для Excel: разделитель «;», BOM для кириллицы, защита от формул в ячейках
function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function toCsv(rows) {
  return '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
}

module.exports = { toCsv, csvCell };
