import fs from 'node:fs';
import path from 'node:path';

type Finding = {
  file: string;
  line: number;
  category: string;
  excerpt: string;
};

const targets = ['server.ts', 'server/store.ts'];
const rules: Array<{ category: string; pattern: RegExp }> = [
  {
    category: 'account-collection-write',
    pattern: /\b(?:db\.)?accounts\s*(?:\.\s*(?:push|pop|splice|shift|unshift)\s*\(|=)/,
  },
  {
    category: 'account-field-write',
    pattern: /\b[A-Za-z_$][\w$]*\.(?:is_active|roles|password|student_id|student_pin_hash|sessions_revoked_before|email)\s*(?:=|\.\s*(?:push|pop|splice|shift|unshift)\s*\()/,
  },
  {
    category: 'session-write',
    pattern: /\b(?:db\.)?sessions\s*(?:\[[^\]]+\]\s*=|=)|\bdelete\s+(?:db\.)?sessions\[/,
  },
  {
    category: 'portal-link-write',
    pattern: /\bstudentLoginLinks\s*(?:\.\s*(?:push|pop|splice|shift|unshift)\s*\(|=)|\b(?:link|portalLink)\.(?:revoked|used_at|last_used_at|expires_at|use_count)\s*=/,
  },
];

const findings: Finding[] = [];
for (const relative of targets) {
  const absolute = path.resolve(process.cwd(), relative);
  if (!fs.existsSync(absolute)) {
    console.error('Required audit target missing: ' + relative);
    process.exitCode = 2;
    continue;
  }
  const lines = fs.readFileSync(absolute, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    for (const rule of rules) {
      if (rule.pattern.test(line)) {
        findings.push({
          file: relative,
          line: index + 1,
          category: rule.category,
          excerpt: line.trim().slice(0, 200),
        });
      }
    }
  });
}

const summary = Object.fromEntries(
  rules.map((rule) => [rule.category, findings.filter((item) => item.category === rule.category).length]),
);
console.log(JSON.stringify({
  purpose: 'Heuristic inventory of likely JSON account/session lifecycle writes; manual review remains required.',
  filesScanned: targets,
  totalFindings: findings.length,
  summary,
  findings,
}, null, 2));
