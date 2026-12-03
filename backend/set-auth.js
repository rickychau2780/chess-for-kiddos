const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SALT = 'chess-for-kiddos-v1';

function computeAuthHash(username, password) {
  return crypto
    .createHash('sha256')
    .update(`${SALT}:${username.trim().toLowerCase()}:${password}`)
    .digest('hex');
}

if (require.main === module) {
  const [, , username, password] = process.argv;
  if (!username || !password) {
    console.log('Usage: node backend/set-auth.js <username> <password>');
    process.exit(1);
  }
  const hash = computeAuthHash(username, password);
  console.log(`Generated SHA-256 Auth Hash: ${hash}`);
  if (password.length < 12) {
    console.warn('Warning: Password is under 12 characters. Consider using a stronger 12+ character passphrase for a public endpoint.');
  }

  // Store APP_AUTH_HASH only in gitignored .env (never in source code)
  const envPath = path.resolve(__dirname, '..', '.env');
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  let replaced = false;
  const updated = lines.map((line) => {
    if (/^\s*APP_AUTH_HASH\s*=/.test(line)) {
      replaced = true;
      return `APP_AUTH_HASH=${hash}`;
    }
    return line;
  });
  if (!replaced) {
    if (updated.length > 0 && updated[updated.length - 1] === '') {
      updated[updated.length - 1] = `APP_AUTH_HASH=${hash}`;
    } else {
      updated.push(`APP_AUTH_HASH=${hash}`);
    }
  }
  fs.writeFileSync(envPath, updated.join('\n').replace(/\n*$/, '\n'), 'utf8');
  console.log('Updated APP_AUTH_HASH in .env (gitignored; zero hashes written to source code).');
  console.log('Next steps:');
  console.log('  1. Local dev: restart `node backend/local-server.js`');
  console.log('  2. Cloud Functions: run `set -a; source .env; set +a` and deploy with --max-instances=2 --set-env-vars=GEMINI_API_KEY=$GEMINI_API_KEY,APP_AUTH_HASH=$APP_AUTH_HASH');
}

module.exports = { computeAuthHash, SALT };
