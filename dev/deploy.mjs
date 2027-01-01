// Puts what is merged on GitHub onto the live site. For the owner, whose computer can reach the server:
//   npm run deploy            shows what would change, and changes nothing
//   npm run deploy -- --yes   tests it, backs up, puts it online, and goes back by itself if it does not come up
// A commit may be named, to go back to an older one: npm run deploy -- 7d90d85 --yes
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = 'tyvps';
const BY_WAY_OF = 'codex-vps'; // the direct line to the server is down at times
const SITE = 'https://tsl.asatorina.top';
const PARTS = ['server', 'public', 'Dockerfile', 'compose.yaml', 'package.json', 'README.md', 'LICENSE-parliamentarch.txt'];
// What decides who gets in, or runs on the server or this computer rather than in a visitor's browser.
const CAREFUL = /^(server\/(auth|editors|accounts|claims|mcp|agent|pages|features|microsoft|app)\.js|public\/console\/|Dockerfile|compose\.yaml|package\.json|deploy\/|dev\/|\.github\/|\.claude\/|AGENTS\.md|CLAUDE\.md)/;

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const go = args.includes('--yes');
const wanted = args.find((a) => !a.startsWith('--'));
const stop = (message) => { console.error(`\n${message}`); process.exit(1); };
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 64e6 }).trim();

const direct = spawnSync('ssh', ['-o', 'ConnectTimeout=12', '-o', 'BatchMode=yes', HOST, 'true']).status === 0;
const ssh = (command, input) => {
  const done = spawnSync('ssh', [...(direct ? [] : ['-J', BY_WAY_OF]), '-o', 'ConnectTimeout=20', '-o', 'BatchMode=yes', HOST, command], { input, encoding: 'utf8', maxBuffer: 64e6 });
  if (done.status !== 0) throw new Error(done.stderr || done.stdout || '连不上服务器');
  return done.stdout.trim();
};

/* ---- What would change ---- */
git('fetch', '-q', 'origin');
const live = ssh('cat /opt/repre-parliament/REVISION');
if (!/^[0-9a-f]{40}$/.test(live)) stop('服务器上的 REVISION 不对，不知道线上是哪个版本。');
let next;
try { next = git('rev-parse', '--verify', '-q', `${wanted ?? 'origin/main'}^{commit}`); } catch { stop(`找不到版本 ${wanted}`); }
if (spawnSync('git', ['merge-base', '--is-ancestor', next, 'origin/main'], { cwd: root }).status !== 0) stop('这个版本不在 GitHub 的 main 里，要先合并。');
if (next === live) { console.log(`线上已经是 ${next.slice(0, 7)}，没有要更新的。`); process.exit(0); }
const back = spawnSync('git', ['merge-base', '--is-ancestor', next, live], { cwd: root }).status === 0;
const range = back ? `${next}..${live}` : `${live}..${next}`;
console.log(`${back ? '退回' : '更新'}：${live.slice(0, 7)} → ${next.slice(0, 7)}\n`);

const me = JSON.parse(execFileSync('gh', ['api', 'user'], { encoding: 'utf8' })).login;
const repo = JSON.parse(execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner'], { cwd: root, encoding: 'utf8' })).nameWithOwner;
let odd = 0;
for (const line of git('log', '--first-parent', '--format=%H%x09%an%x09%s', range).split('\n').filter(Boolean)) {
  const [sha, author, subject] = line.split('\t');
  const pulls = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/commits/${sha}/pulls`], { encoding: 'utf8' })).filter((p) => p.merged_at);
  const by = pulls.length ? JSON.parse(execFileSync('gh', ['api', `repos/${repo}/pulls/${pulls[0].number}`], { encoding: 'utf8' })).merged_by?.login : null;
  const fine = by === me;
  if (!fine) odd += 1;
  console.log(`${fine ? ' ' : '!'} ${sha.slice(0, 7)} ${subject}（${author}${pulls.length ? `，#${pulls[0].number} 由 ${by} 合并` : '，没有经过合并请求'}）`);
}
if (odd) console.log(`\n! ${odd} 条不是你合并的，先看清楚：git diff ${range}`);
const files = git('diff', '--name-only', live, next).split('\n').filter(Boolean);
const careful = files.filter((f) => CAREFUL.test(f));
console.log(`\n改了 ${files.length} 个文件。${careful.length ? `其中要仔细看的：\n  ${careful.join('\n  ')}` : ''}`);
if (!go) { console.log(`\n什么都还没有做。确认后运行：npm run deploy -- ${wanted ? `${wanted} ` : ''}--yes`); process.exit(0); }

/* ---- Testing exactly what goes online ---- */
const trial = mkdtempSync(join(tmpdir(), 'repre-deploy-'));
try {
  execFileSync('git', ['worktree', 'add', '-q', '--detach', trial, next], { cwd: root });
  const tested = spawnSync(process.execPath, ['--test'], { cwd: trial, encoding: 'utf8' });
  if (tested.status !== 0) stop(`测试没有通过，没有上线：\n${tested.stdout.split('\n').filter((l) => /^✖|^ℹ (pass|fail)/.test(l)).join('\n')}`);
  console.log('\n测试通过。');
} finally {
  spawnSync('git', ['worktree', 'remove', '--force', trial], { cwd: root });
  rmSync(trial, { recursive: true, force: true });
}

/* ---- Going online ---- */
const parcel = execFileSync('git', ['archive', '--format=tar.gz', next, ...PARTS.filter((p) => git('ls-tree', '--name-only', next, p))], { cwd: root, maxBuffer: 256e6 });
// Everything is unpacked before anything is replaced, and the old program stays beside it until the new one is healthy.
const script = `set -e
cd /opt/repre-parliament
rm -rf .next .old; mkdir .next .old
tar -xzf - --no-same-owner -C .next
B=/opt/repre-parliament-backups/$(date -u +%Y%m%d-%H%M%S)-${live.slice(0, 7)}
mkdir -p -m 700 /opt/repre-parliament-backups "$B"
docker exec repre-parliament node -e 'const{DatabaseSync}=require("node:sqlite");new DatabaseSync("/data/parliament.db").exec("VACUUM INTO \\x27/data/snapshot.db\\x27")'
mv data/snapshot.db "$B/parliament.db"
ls -1d /opt/repre-parliament-backups/2* | head -n -10 | xargs -r rm -rf
docker tag repre-parliament repre-parliament:previous
for f in ${PARTS.join(' ')}; do if [ -e "$f" ]; then mv "$f" .old/; fi; if [ -e ".next/$f" ]; then mv ".next/$f" .; fi; done
healthy() { for i in $(seq 1 40); do s=$(docker inspect -f '{{.State.Health.Status}}' repre-parliament 2>/dev/null || echo none); [ "$s" = healthy ] && return 0; sleep 1; done; return 1; }
if docker compose up -d --build >/tmp/repre-build.log 2>&1 && healthy; then
  echo ${next} > REVISION; rm -rf .next .old; echo "OK $B"
else
  tail -15 /tmp/repre-build.log; docker logs --tail 15 repre-parliament 2>&1 || true
  for f in ${PARTS.join(' ')}; do rm -rf "$f"; if [ -e ".old/$f" ]; then mv ".old/$f" .; fi; done
  docker tag repre-parliament:previous repre-parliament; docker compose up -d --no-build >/dev/null 2>&1; healthy && echo BACK || echo BROKEN
fi`;
const answer = ssh(script.replaceAll('\r', ''), parcel);
if (!/^OK /m.test(answer)) stop(`${answer}\n\n${/^BACK$/m.test(answer) ? '新版本没有正常启动，已经自动退回原来的版本。' : '新版本没有启动，退回也没有成功，网站现在可能打不开。'}`);
console.log(`已上线，数据库备份在服务器的 ${answer.match(/^OK (.*)/m)[1]}`);

/* ---- From outside, and until the CDN has every file ---- */
const end = Date.now() + 60_000;
const get = async (path) => { const res = await fetch(SITE + path, { signal: AbortSignal.timeout(10_000) }); return { ok: res.ok, hit: /HIT/.test(res.headers.get('eo-cache-status') ?? ''), text: await res.text() }; };
try {
  const pages = await Promise.all(['/', '/machines', '/console'].map(get));
  if (pages.some((p) => !p.ok)) throw new Error('有页面打不开');
  const version = pages[0].text.match(/\/v\/[0-9a-f]{12}/)[0];
  let left = git('ls-tree', '-r', '--name-only', next, 'public').split('\n').filter((f) => /\.(js|css|svg)$/.test(f)).map((f) => version + f.slice('public'.length));
  while (left.length && Date.now() < end) {
    const queue = left;
    left = [];
    await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) { const f = queue.pop(); const got = Date.now() < end ? await get(f).catch(() => null) : null; if (!got?.ok || !got.hit) left.push(f); } }));
  }
  console.log(left.length ? `三个页面都正常。还有 ${left.length} 个文件没进 CDN 缓存，访客第一次打开会慢一点。` : '三个页面都正常，文件都已进入 CDN 缓存。');
} catch (error) { stop(`程序在服务器上正常，但从这里检查网站时出错：${error.message}。请打开 ${SITE} 看看。`); }
