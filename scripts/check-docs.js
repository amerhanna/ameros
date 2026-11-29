const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WATCHED_PATHS = [
  'Applications',
  'components',
  'lib',
  'hooks',
  'app',
  'types',
  'package.json',
];
const DOC_FILES = ['PROJECT_STRUCTURE.md', 'README.md'];

/**
 * Collects all tracked and non-ignored untracked files under WATCHED_PATHS
 * and computes a deterministic SHA-256 fingerprint over their paths and contents.
 */
function computeArchitectureHash() {
  const output = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...WATCHED_PATHS],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  );

  const files = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .sort();

  const hash = crypto.createHash('sha256');
  let includedCount = 0;

  for (const relPath of files) {
    const absPath = path.join(ROOT, relPath);
    if (!fs.existsSync(absPath)) continue;
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) continue;

    hash.update(relPath.replace(/\\/g, '/'));
    hash.update('\0');
    hash.update(fs.readFileSync(absPath));
    hash.update('\0');
    includedCount += 1;
  }

  return {
    hash: `sha256:${hash.digest('hex').slice(0, 16)}`,
    fileCount: includedCount,
  };
}

/**
 * Extracts Doc Version, Last Updated, and Architecture Hash from a markdown doc.
 */
function parseDocMetadata(filePath) {
  if (!fs.existsSync(filePath)) {
    return { exists: false };
  }
  const content = fs.readFileSync(filePath, 'utf8');
  const versionMatch = content.match(/^>\s*\*\*Doc Version:\*\*\s*(.+)$/m);
  const updatedMatch = content.match(/^>\s*\*\*Last Updated:\*\*\s*(.+)$/m);
  const hashMatch = content.match(/^>\s*\*\*Architecture Hash:\*\*\s*`?([^`\r\n]+)`?$/m);

  return {
    exists: true,
    version: versionMatch ? versionMatch[1].trim() : null,
    lastUpdated: updatedMatch ? updatedMatch[1].trim() : null,
    architectureHash: hashMatch ? hashMatch[1].trim() : null,
  };
}

function main() {
  const { hash: currentHash, fileCount } = computeArchitectureHash();
  let allUpToDate = true;

  console.log(`Current Architecture Hash: ${currentHash} (${fileCount} watched files)`);
  console.log('');

  for (const docName of DOC_FILES) {
    const meta = parseDocMetadata(path.join(ROOT, docName));
    if (!meta.exists) {
      console.log(`- ${docName}: MISSING`);
      allUpToDate = false;
      continue;
    }

    const matches = meta.architectureHash === currentHash;
    if (!matches) {
      allUpToDate = false;
    }

    const status = matches ? 'UP TO DATE' : 'STALE';
    console.log(`- ${docName}: ${status}`);
    console.log(`  Doc Version:       ${meta.version ?? '(missing)'}`);
    console.log(`  Last Updated:      ${meta.lastUpdated ?? '(missing)'}`);
    console.log(`  Recorded Hash:     ${meta.architectureHash ?? '(missing)'}`);
  }

  console.log('');
  if (allUpToDate) {
    console.log('Result: Documentation is up to date.');
    process.exit(0);
  } else {
    console.log('Result: Documentation is stale. Regenerate PROJECT_STRUCTURE.md and README.md.');
    process.exit(1);
  }
}

main();
