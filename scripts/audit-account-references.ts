import fs from 'node:fs';
import path from 'node:path';

const serverPath = path.resolve(process.cwd(), 'server.ts');
const source = fs.readFileSync(serverPath, 'utf8');
const lines = source.split(/\r?\n/);
const pattern = /\b(?:db|loadDb\(\))\.accounts\b/g;
const matches: Array<{ line: number; count: number; excerpt: string }> = [];

for (let index = 0; index < lines.length; index++) {
  const found = lines[index].match(pattern);
  if (!found) continue;
  matches.push({
    line: index + 1,
    count: found.length,
    excerpt: lines[index].trim().slice(0, 180),
  });
}

const total = matches.reduce((sum, item) => sum + item.count, 0);
const report = {
  file: 'server.ts',
  matchingLines: matches.length,
  directAccountReferences: total,
  matches,
  zeroReferences: total === 0,
};
console.log(JSON.stringify(report, null, 2));

if (process.argv.includes('--fail-on-account-reads') && total > 0) {
  console.error('Account JSON reads remain; SQL cutover is not complete.');
  process.exitCode = 2;
}
