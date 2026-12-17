// Build step for static hosting (Cloudflare Pages / Netlify).
//
//   1. vendored browser deps (three, web-ifc, fonts) → public/vendor
//   2. stamp the commit so a live deploy can be verified from outside
//
// Cloudflare Pages sets CF_PAGES_COMMIT_SHA / CF_PAGES_BRANCH during a build.
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';

execFileSync(process.execPath, ['scripts/vendor.js'], { stdio: 'inherit' });

function gitSha() {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
  catch { return ''; }
}

const sha = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || gitSha();
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

writeFileSync('public/version.json', JSON.stringify({
  app: 'ifc-sentinel',
  version,
  commit: (sha || 'unknown').slice(0, 7),
  branch: process.env.CF_PAGES_BRANCH || process.env.GITHUB_REF_NAME || 'local',
  built: new Date().toISOString(),
}, null, 2) + '\n');

console.log(`stamped public/version.json → ${(sha || 'unknown').slice(0, 7)}`);
