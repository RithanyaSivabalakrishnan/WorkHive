// Turns the owner password into a bcrypt hash for OWNER_PASSWORD_HASH in .env.
// Asks for it, instead of taking it on the command line, so that the password
// is not saved in your terminal history.
// Usage: npm run owner:hash
const readline = require('readline');
const { Writable } = require('stream');
const bcrypt = require('bcryptjs');

const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
const rl = readline.createInterface({ input: process.stdin, output: silent, terminal: true });

process.stdout.write('Owner password (at least 12 characters, not shown while typing): ');
rl.question('', async (password) => {
  rl.close();
  if (password.length < 12) {
    console.error('\nToo short. Use at least 12 characters.');
    process.exit(1);
  }
  console.log(`\n\nAdd this line to backend/.env:\nOWNER_PASSWORD_HASH=${await bcrypt.hash(password, 12)}`);
});
