// Upload past papers to Backblaze B2 + index them in D1.
// (Replaced logic: this used to PUT the bytes into Workers KV
// and a re-upload replaced the same paper; new papers go to B2
// first like the in-app upload, old KV papers keep serving
// dual-read, and the same name again is kept as v2, v3, ...
// Campus defaults to Islamabad; pass --campus=Lhr etc. for
// another campus (Atd, Atk, Unknown, ISB, Lhr, Swl, Wah).)
// Name files: CODE-TERM-TYPE.pdf   e.g. CSC241-FA25-Terminal.pdf, BIO310-SP26-Mid.pdf
// Optional suffix becomes the title: CSC102-FA26-Quiz1.pdf, CSC102-FA25-Mid-Solution.pdf
// Usage: B2_KEY_ID=... B2_APPLICATION_KEY=... B2_BUCKET=... \
//          B2_ENDPOINT=https://s3.us-east-005.backblazeb2.com B2_REGION=us-east-005 \
//          node scripts/upload-papers.mjs <folder> [--local]
//   default = remote D1 (production). --local for wrangler dev
//   testing (the B2 upload still goes to the real bucket).
//   Or just use the in-app owner upload on the Papers page.
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const folder = process.argv[2];
const local = process.argv.includes('--local');
if (!folder) {
  console.error('Usage: node scripts/upload-papers.mjs <folder> [--local]');
  process.exit(1);
}
const { B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET, B2_ENDPOINT, B2_REGION } = process.env;
if (!B2_KEY_ID || !B2_APPLICATION_KEY || !B2_BUCKET || !B2_ENDPOINT || !B2_REGION) {
  console.error('Set B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET, B2_ENDPOINT and B2_REGION (same values as the Worker), or use the in-app owner upload.');
  process.exit(1);
}
const endpoint = B2_ENDPOINT.replace(/\/+$/, '');

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

// SigV4-signed PUT, same signing as src/worker/storage.ts.
async function putObject(key, bytes) {
  const url = `${endpoint}/${encodeURIComponent(B2_BUCKET)}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const payloadHash = sha256(bytes);
  const date = new Date();
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const headers = {
    'content-type': 'application/pdf',
    host: new URL(url).host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(headers).sort();
  const canonicalRequest = [
    'PUT',
    new URL(url).pathname,
    '',
    names.map((n) => `${n}:${headers[n]}\n`).join(''),
    names.join(';'),
    payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${B2_REGION}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  let signingKey = hmac(`AWS4${B2_APPLICATION_KEY}`, dateStamp);
  signingKey = hmac(signingKey, B2_REGION);
  signingKey = hmac(signingKey, 's3');
  signingKey = hmac(signingKey, 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `AWS4-HMAC-SHA256 Credential=${B2_KEY_ID}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
      'Content-Type': 'application/pdf',
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    },
    body: bytes,
  });
  if (!res.ok) throw new Error(`B2 upload failed (${res.status}) for ${key}`);
}

const CAMPUSES = {
  atd: 'Abbottabad', abbottabad: 'Abbottabad', atk: 'Attock', attock: 'Attock',
  unknown: 'Campus Not Identified', 'campus not identified': 'Campus Not Identified',
  isb: 'Islamabad', islamabad: 'Islamabad', lhr: 'Lahore', lahore: 'Lahore',
  swl: 'Sahiwal', sahiwal: 'Sahiwal', wah: 'Wah',
};
const SHORT = { Abbottabad: 'Atd', Attock: 'Atk', 'Campus Not Identified': 'Unknown', Islamabad: 'ISB', Lahore: 'Lhr', Sahiwal: 'Swl', Wah: 'Wah' };
const campusArg = process.argv.find((a) => a.startsWith('--campus='));
const campus = campusArg ? CAMPUSES[campusArg.slice('--campus='.length).trim().toLowerCase()] : 'Islamabad';
if (!campus) { console.error('Unknown campus. Use --campus=Atd|Atk|Unknown|ISB|Lhr|Swl|Wah'); process.exit(1); }

// Existing identities, so a same-name upload becomes the next
// version instead of replacing (same rule as the in-app upload).
// Pre-campus databases have no campus/version columns yet: every
// row there is Islamabad v1.
function existingPapers() {
  const run = (sql) => JSON.parse(execSync(
    `npx wrangler d1 execute gpa-db ${local ? '--local' : '--remote'} --json --command "${sql}"`,
    { encoding: 'utf8' }))[0].results;
  try {
    return run('SELECT course_code, term, type, title, campus, version FROM papers');
  } catch {
    return run('SELECT course_code, term, type, title FROM papers')
      .map((r) => ({ ...r, campus: 'Islamabad', version: 1 }));
  }
}
const seen = new Map();
for (const r of existingPapers()) {
  const id = [r.course_code, r.term, r.type, r.title ?? '', r.campus].join('|');
  seen.set(id, Math.max(seen.get(id) ?? 0, r.version ?? 1));
}

const pattern = /^([A-Z]{2,4}\d{3}[A-Z]?)-([A-Z]{2}\d{2})-([A-Za-z]+\d?)(?:-([A-Za-z]+\d?))?\.pdf$/i;
const files = readdirSync(folder).filter((f) => f.toLowerCase().endsWith('.pdf'));
const rows = [];
for (const file of files) {
  const m = file.match(pattern);
  if (!m) {
    console.log(`SKIP (name must be CODE-TERM-TYPE.pdf): ${file}`);
    continue;
  }
  const code = m[1].toUpperCase();
  const term = m[2].toUpperCase();
  let type = m[3][0].toUpperCase() + m[3].slice(1).toLowerCase();
  let title = m[4] ? m[4][0].toUpperCase() + m[4].slice(1).toLowerCase() : null;
  const quizMatch = type.match(/^Quiz(\d)$/);
  if (quizMatch) { title = `Q${quizMatch[1]}`; type = 'Quiz'; }
  const identity = [code, term, type, title ?? '', campus].join('|');
  const version = (seen.get(identity) ?? 0) + 1;
  seen.set(identity, version);
  const key = `${code}/${term}-${type}${title ? '-' + title.replace(/\s+/g, '') : ''}`
    + (campus === 'Islamabad' ? '' : `-${SHORT[campus]}`)
    + (version > 1 ? `-v${version}` : '');
  const storageKey = `papers/${randomUUID()}.pdf`;
  const size = statSync(path.join(folder, file)).size;
  console.log(`Uploading ${file} -> B2 ${storageKey} (${key})`);
  // B2 first, then the DB row, same as the in-app upload.
  await putObject(storageKey, readFileSync(path.join(folder, file)));
  rows.push(
    `INSERT INTO papers (course_code, term, type, title, campus, version, file_key, size_bytes, storage_provider, storage_key, content_type, is_cached) VALUES ('${code}', '${term}', '${type}', ${title ? `'${title}'` : 'NULL'}, '${campus}', ${version}, '${key}', ${size}, 'b2', '${storageKey}', 'application/pdf', 0);`,
  );
}
if (rows.length === 0) {
  console.log('Nothing uploaded.');
  process.exit(0);
}
writeFileSync('/tmp/papers-seed.sql', rows.join('\n') + '\n');
execSync(
  `npx wrangler d1 execute gpa-db ${local ? '--local' : '--remote'} --file=/tmp/papers-seed.sql`,
  { stdio: 'inherit' },
);
console.log(`Done: ${rows.length} paper(s) indexed.`);
