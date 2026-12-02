'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {install} = require('../../electron/tools/githubSkill.cjs');
const {listSkills} = require('../../electron/tools/impl/readSkillTool.cjs');

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codenode-github-skill-'));
  const sha = 'a'.repeat(40);
  const md = '---\nname: example\ndescription: >\n  useful\n  instructions\n---\nSee references/sample.txt.';
  const files = new Map([['one/SKILL.md', md], ['one/references/sample.txt','reference'], ['two/SKILL.md', '# Second skill'], ['two/extra.txt', 'other']]);
  const tree = [...files].map(([file, bytes]) => ({path: file, size: Buffer.byteLength(bytes), type:'blob', mode:'100644'}));
  tree.push(...['one', 'two', 'one/references'].map(file => ({path:file, size:0, type:'tree', mode:'040000'})));
  const link = 'https://github.com/example/skills';
  let failAsset = false;
  const fetcher = async url => {
    const {hostname, pathname} = new URL(url);
    if (hostname === 'api.github.com') {
      if (pathname.endsWith('/commits/HEAD') || pathname.endsWith('/commits/main')) return new Response(sha);
      if (pathname.endsWith('/git/trees/' + sha)) return Response.json({tree});
    }
    const prefix = '/example/skills/' + sha + '/';
    if (hostname === 'raw.githubusercontent.com' && pathname.startsWith(prefix)) {
      const value = files.get(pathname.slice(prefix.length));
      if (value !== undefined && !(failAsset && pathname.endsWith('extra.txt'))) return new Response(value);
    }
    return new Response(null, {status:404});
  };
  const run = (url, choice = '') => install(root, url, choice, fetcher);
  try {
    assert.equal((await run(link,'missing/SKILL.md')).ok, false);
    assert.equal((await run('https://example.com/one')).ok, false);
    assert.deepEqual(await fs.readdir(root), []);
    const parent = path.join(root,'.codenode','skills');
    failAsset = true;
    assert.equal((await run(link)).ok, false);
    assert.deepEqual(listSkills(root), []);
    assert.deepEqual(await fs.readdir(parent), []);
    failAsset = false;
    assert.deepEqual((await run(link + '/tree/main/one')).names, ['example']);
    const [dir] = await fs.readdir(parent);
    assert.equal(await fs.readFile(path.join(parent,dir,'references','sample.txt'),'utf8'), 'reference');
    const [skill] = listSkills(root);
    assert.match(skill.instructions,/See references\/sample.txt/);
    assert.equal(skill.description,'useful instructions');
    assert.deepEqual((await run(link)).names, ['two']);
    assert.deepEqual((await run(link)).names, []);
    assert.equal((await fs.readdir(parent)).length, 2);
    assert.deepEqual((await run('https://raw.githubusercontent.com/example/skills/main/two/SKILL.md')).names, []);
    const fresh = await fs.mkdtemp(path.join(root,'fresh-'));
    assert.deepEqual((await install(fresh,link,'',fetcher)).names,['example','two']);
    assert.deepEqual(listSkills(fresh).map(s=>s.name),['example','two']);
    tree.push({path:'one/link',mode:'120000',type:'blob',size:4});
    const invalid = await fs.mkdtemp(path.join(root,'invalid-'));
    assert.match((await install(invalid,link,'',fetcher)).error,/符号链接/);
    console.log('GITHUB SKILL: PASS (discovery, directory/file/raw links, metadata, assets, agent index, failure cleanup and duplicate handling)');
  } finally { await fs.rm(root, {recursive:true,force:true}); }
}
main().catch(e => {console.error(e); process.exitCode=1;});
