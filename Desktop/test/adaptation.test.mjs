import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
const root = fileURLToPath(new URL('../', import.meta.url));
const main = readFileSync(path.join(root,'out/main/index.js'),'utf8');

test('updater registers inert handlers without downloading or installing', async()=>{
  const source = main.slice(main.indexOf('function et(){'),main.indexOf('var tt='));
  const handlers = new Map();
  vm.runInNewContext(source+';et()', {f:{handle:(name,fn)=>handlers.set(name,fn)},d:{getVersion:()=> '1.2.0'}});
  assert.equal((await handlers.get('larpcode:update-status')()).ready,false);
  assert.equal((await handlers.get('larpcode:update-confirm')()).ok,false);
  assert.equal((await handlers.get('larpcode:update-install')()).ok,false);
});
test('legacy credential discovery does not inspect other installations',()=>{
  const code=readFileSync(path.join(root,'out/main/desktop-DFno-KrX.js'),'utf8');
  const source=code.slice(code.indexOf('function hx('),code.indexOf('function gx('));
  const found=vm.runInNewContext(source+';hx()',{});
  assert.equal(found.length,0);
});
test('local entry and relative module/assets references exist',()=>{
  const pkg=JSON.parse(readFileSync(path.join(root,'package.json'),'utf8'));
  assert.equal(pkg.main,'bootstrap.mjs');
  const walk=dir=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
  for(const file of walk(path.join(root,'out')).filter(p=>/\.(js|cjs)$/.test(p))){
    const text=readFileSync(file,'utf8');
    for(const match of text.matchAll(/(?:from\s*|import\s*\()(["'`])(\.\.?\/[^"'`]+)\1/g)){
      assert.ok(existsSync(path.resolve(path.dirname(file),match[2])),`Missing ${match[2]} in ${file}`);
    }
  }
  assert.ok(existsSync(path.join(root,'out/renderer/nexus-logo.png')));
});
