// Sets the /console password from a terminal, without it ever reaching a log:
//   docker exec -it repre-parliament node server/set-password.js
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { createAuth, MIN_PASSWORD } from './auth.js';
import { openStore } from './store.js';

const muted = new Writable({ write: (chunk, enc, cb) => cb() });
const rl = readline.createInterface({ input: process.stdin, output: muted, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
const ask = async (label) => {
  process.stdout.write(label);
  const { value = '' } = await lines.next();
  process.stdout.write('\n');
  return value;
};

const first = await ask(`设置管理台密码（至少 ${MIN_PASSWORD} 位，输入时不显示）：`);
if ([...first].length < MIN_PASSWORD) {
  console.error(`密码太短，至少需要 ${MIN_PASSWORD} 位。未作修改。`);
  process.exit(1);
}
if (first !== (await ask('再输入一次：'))) {
  console.error('两次输入不一致。未作修改。');
  process.exit(1);
}
const store = openStore(process.env.DATA_DIR ?? 'data');
await createAuth(store).setPassword(first);
store.close();
console.log('密码已设置，现在可以登录 /console。之前的登录会话已全部失效。');
process.exit(0);
