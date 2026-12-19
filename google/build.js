// Собирает google/Code.gs — один файл, который вставляют в Apps Script
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const out = '// СОБРАНО АВТОМАТИЧЕСКИ (npm run build:google). Правьте docs/js/core.js и google/adapter.js.\n\n' + read('docs/js/core.js') + '\n' + read('google/adapter.js');
if (require.main === module) { fs.writeFileSync(path.join(__dirname, 'Code.gs'), out); console.log('google/Code.gs собран'); }
module.exports = { out };
