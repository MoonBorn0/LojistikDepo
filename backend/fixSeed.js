const fs = require('fs');
const path = require('path');

const seedPath = path.join(__dirname, 'prisma', 'seed.js');
let content = fs.readFileSync(seedPath, 'utf8');

// Replace all quantity: <number> with a random generator or fixed logic
// We will replace it with Math.floor(Math.random() * 5001) + 5000
content = content.replace(/quantity:\s*\d+/g, 'quantity: Math.floor(Math.random() * 5001) + 5000');
content = content.replace(/minQuantity:\s*\d+/g, 'minQuantity: 500');

fs.writeFileSync(seedPath, content);
console.log("seed.js dosyası yeni kurallara göre güncellendi!");
