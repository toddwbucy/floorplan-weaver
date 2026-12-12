// A stand-in for GitHub's gh in the hub's tests: it records every call's arguments and answers `pr list` with
// canned JSON. It reaches nothing on the network.
// The wrapper that runs it sets FAKE_PROGRAMS_DIR, where it writes gh.log (one JSON array per call).
// What it does comes from FAKE_GH_MODE, or else the file gh-mode in that folder, or else "ok":
//   ok          prints the list for the -R repository from FAKE_GH_DATA, or else gh-prs.json in that folder
//               ({ "owner/name": [ ...gh's JSON items ] }); a repository not there gets []. As gh does, it prints
//               no more than --limit items. With --state open it prints only the open ones, and with
//               --search updated:>=DAY only those whose updatedAt is on or after DAY (an item without updatedAt
//               always passes)
//               `pr view <n> -R <repo>` prints the object for "<repo>#<n>" from gh-views.json in that folder
//               ({ "owner/name#12": { ...gh's JSON... } }), or, when it is not there, says GitHub could not
//               resolve the pull request and exits 1; gh-view-delay.json ({ "owner/name#12": 1500 }) makes that
//               answer wait so many milliseconds
//               `api repos/<owner>/<name>/pulls/<n>/comments …` prints one JSON line per comment for "owner/name#n" in
//               gh-comments.json ({ "owner/name#12": [{ login, body, commit, inReplyTo, created }] }), as the hub's
//               --jq filter prints them, or says Not Found and exits 1
//               gh-list-delay.json ({ "owner/name": 1500 }) makes a list answer wait so many milliseconds.
//               A repository named in gh-list-fail.json (["owner/name"]) fails its list as in "fail"
//   signed-out  says to run gh auth login, as gh does when no one is signed in, and exits 4
//   fail        prints a GitHub error on two lines and exits 1
//   sleep       writes its pid to gh-sleep.pid and waits 60 seconds
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.FAKE_PROGRAMS_DIR;
if (!dir) { console.error('fake gh: FAKE_PROGRAMS_DIR is not set'); process.exit(2); }
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'gh.log'), JSON.stringify(args) + '\n');

const read = (f, dflt) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return dflt; } };
const mode = process.env.FAKE_GH_MODE || read(path.join(dir, 'gh-mode'), '') || 'ok';

if (mode === 'signed-out') {
  process.stderr.write('To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n');
  process.exit(4);
}
if (mode === 'fail') {
  process.stderr.write('GraphQL: Could not resolve to a Repository with the name \'acme/gone\'. (repository)\nsecond line\n');
  process.exit(1);
}
if (mode === 'sleep') {
  fs.writeFileSync(path.join(dir, 'gh-sleep.pid'), String(process.pid));
  setTimeout(() => process.exit(0), 60000);
} else {
  const i = args.indexOf('-R');
  const repo = i < 0 ? '' : args[i + 1];
  if (args[0] === 'api') {
    // gh api repos/<owner>/<name>/pulls/<n>/comments --paginate --jq …: one JSON line per comment, as the filter
    // prints them, from gh-comments.json ({ "owner/name#12": [{ login, body, commit, inReplyTo, created }] })
    const m = /^repos\/(.+)\/pulls\/(\d+)\/comments$/.exec(args[1] || '');
    let all = {};
    try { all = JSON.parse(read(path.join(dir, 'gh-comments.json'), '{}')); } catch { all = {}; }
    const key = m ? `${m[1]}#${m[2]}` : '';
    if (!m || !Object.hasOwn(all, key)) { process.stderr.write('gh: Not Found (HTTP 404)\n'); process.exit(1); }
    process.stdout.write(all[key].map((c) => JSON.stringify(c) + '\n').join(''));
    process.exit(0);
  } else if (args[0] === 'pr' && args[1] === 'view') {
    let views = {};
    try { views = JSON.parse(read(path.join(dir, 'gh-views.json'), '{}')); } catch { views = {}; }
    const key = `${repo}#${args[2]}`;
    if (!Object.hasOwn(views, key)) {
      process.stderr.write(`GraphQL: Could not resolve to a PullRequest with the number of ${args[2]}. (repository.pullRequest)\n`);
      process.exit(1);
    }
    let delays = {};
    try { delays = JSON.parse(read(path.join(dir, 'gh-view-delay.json'), '{}')); } catch { delays = {}; }
    const answer = () => { process.stdout.write(JSON.stringify(views[key]) + '\n'); process.exit(0); };
    if (Object.hasOwn(delays, key)) setTimeout(answer, Number(delays[key]));
    else answer();
  } else {
    let failing = [];
    try { failing = JSON.parse(read(path.join(dir, 'gh-list-fail.json'), '[]')); } catch { failing = []; }
    if (failing.includes(repo)) {
      process.stderr.write(`GraphQL: Could not resolve to a Repository with the name '${repo}'. (repository)\n`);
      process.exit(1);
    }
    let data = {};
    try { data = JSON.parse(read(process.env.FAKE_GH_DATA || path.join(dir, 'gh-prs.json'), '{}')); } catch { data = {}; }
    const l = args.indexOf('--limit');
    const limit = l < 0 ? 30 : Number(args[l + 1]);
    let items = Object.hasOwn(data, repo) && Array.isArray(data[repo]) ? data[repo] : [];
    const st = args.indexOf('--state');
    if (st >= 0 && args[st + 1] === 'open') items = items.filter((x) => x && x.state === 'OPEN');
    const se = args.indexOf('--search');
    const day = se < 0 ? null : /^updated:>=(\d{4}-\d{2}-\d{2})$/.exec(args[se + 1] || '')?.[1];
    if (day) items = items.filter((x) => !x || typeof x.updatedAt !== 'string' || x.updatedAt.slice(0, 10) >= day);
    let delays = {};
    try { delays = JSON.parse(read(path.join(dir, 'gh-list-delay.json'), '{}')); } catch { delays = {}; }
    const answer = () => { process.stdout.write(JSON.stringify(items.slice(0, limit)) + '\n'); process.exit(0); };
    if (Object.hasOwn(delays, repo)) setTimeout(answer, Number(delays[repo]));
    else answer();
  }
}
