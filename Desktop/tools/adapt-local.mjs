// Exact, fail-closed patches for the locally supplied V4.3 bundle.
// This does not rebuild or modify the native engine, or the installed original.
import { readFileSync, writeFileSync, readdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
function patch(file, before, after) {
  const full = path.join(root, file);
  const source = readFileSync(full, 'utf8');
  if (source.includes(after)) return;
  if (source.split(before).length !== 2) throw new Error(`Unexpected bundle: ${file}`);
  writeFileSync(full, source.replace(before, after));
}
patch('out/main/index.js', 'function et(){try{', 'function et(){f.handle(`larpcode:update-status`,async()=>({ready:!1}));f.handle(`larpcode:update-confirm`,async()=>({ok:!1}));f.handle(`larpcode:update-install`,async()=>({ok:!1,message:`Updates disabled in local NexusCode preview`}));f.handle(`larpcode:app-version`,async()=>d.getVersion());return;try{');
patch('out/main/desktop-DFno-KrX.js', 'function hx(e={}){let t=', 'function hx(e={}){return [];let t=');
patch('out/main/index.js', 'if(t===void 0)return e.packaged?void 0:`9222`;', 'if(t===void 0)return void 0;');
// Do not expose copied controls for bypassing safeguards or usage limits.
patch('out/renderer/assets/logo-CIGTP3iU.js', 'function Ql(e){let t=', 'function Ql(e){return null;let t=');
patch('out/renderer/assets/main-D3sVG8ZH.js', 'function mUn(){let e=', 'function mUn(){return null;let e=');
// Visible brand and independent Electron application identity; IPC remains compatible.
function walk(dir) {
  return readdirSync(dir, {withFileTypes:true}).flatMap(e => e.isDirectory() ? walk(path.join(dir,e.name)) : [path.join(dir,e.name)]);
}
for (const file of walk(path.join(root,'out')).filter(p=>/\.(js|cjs|html)$/.test(p))) {
  const original = readFileSync(file,'utf8');
  const updated = original.replace(/GambiarraInfinite V4\.3|GambiarraInfinite V4|GambiarraInfinite/g,'NexusCode')
    .replaceAll('ai.larpcode.desktop','ai.nexuscode.desktop')
    .replaceAll('>V4<','>Local<')
    .replaceAll('https://discord.gg/gambiarra','https://github.com/PotugaMTA/NexusCode/issues')
    .replaceAll('aria-label=Discord title=discord.gg/gambiarra','aria-label=GitHub title=github.com/PotugaMTA/NexusCode')
    .replaceAll('class=whitespace-nowrap>Discord','class=whitespace-nowrap>GitHub')
    .replaceAll('Open GambiarraAPI','Open NexusCode')
    .replaceAll('Visitar GambiarraAPI','Visitar NexusCode')
    .replaceAll('class=whitespace-nowrap>GambiarraAPI','class=whitespace-nowrap>NexusCode');
  if (updated !== original) writeFileSync(file,updated);
}
patch('out/main/index.js', 'tt=`https://gambiarraapi.cloud`', 'tt=`https://github.com/PotugaMTA/NexusCode`');
copyFileSync(path.join(root,'../CLI/assets/logo-256.png'),path.join(root,'out/renderer/nexus-logo.png'));
copyFileSync(path.join(root,'../CLI/assets/logo-256.png'),path.join(root,'out/renderer/assets/gambiarra-logo-Ci0unT4z.png'));
copyFileSync(path.join(root,'../Desktop-WPF/src/Assets/NexusCode.ico'),path.join(root,'resources/icons/icon.ico'));
console.log('Local adaptation applied. Native engine unchanged.');
