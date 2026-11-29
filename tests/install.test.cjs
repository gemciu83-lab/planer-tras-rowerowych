'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),manifest=JSON.parse(fs.readFileSync(root+'/manifest.webmanifest','utf8'));
assert.equal(manifest.display,'standalone');assert.equal(manifest.prefer_related_applications,false);
for(const base of ['https://example.org/planer-tras-rowerowych/','https://example.org/']){
 const scope=new URL(manifest.scope,base),start=new URL(manifest.start_url,base),id=new URL(manifest.id,base);
 assert(start.href.startsWith(scope.href));assert.equal(scope.origin,start.origin);assert.equal(id.pathname,scope.pathname);
 for(const icon of manifest.icons)assert(new URL(icon.src,base).pathname.startsWith(scope.pathname));
}
assert.deepEqual(manifest.icons.map(i=>i.sizes).sort(),['192x192','512x512']);
for(const [file,size]of [['assets/icon-180.png',180],['assets/icon-192.png',192],['assets/icon-512.png',512]]){
 const bytes=fs.readFileSync(root+'/'+file);assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(bytes.readUInt32BE(16),size);assert.equal(bytes.readUInt32BE(20),size);
}
const html=fs.readFileSync(root+'/index.html','utf8');assert(html.includes('rel="manifest"'));assert(html.includes('assets/icon-180.png'));
function environment(standalone=false){
 const window=new EventTarget(),mode=Object.assign(new EventTarget(),{matches:standalone});window.matchMedia=()=>mode;
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,disabled:false,open:false,textContent:'',showModal(){this.open=true},close(){this.open=false}});return nodes.get(id)};
 const context=vm.createContext({window,navigator:{},location:{protocol:'https:'},$});
 vm.runInContext(fs.readFileSync(root+'/assets/planner-install.js','utf8')+';initAppInstallation();',context);
 return {window,mode,$};
}
async function main(){
 const plain=environment();await plain.$('installApp').onclick();assert.equal(plain.$('installDialog').open,true);
 plain.$('installClose').onclick();assert.equal(plain.$('installDialog').open,false);
 const e=environment();let prompts=0,complete;
 const event=Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{prompt:async()=>{prompts++},userChoice:new Promise(resolve=>{complete=resolve})});
 e.window.dispatchEvent(event);assert(event.defaultPrevented);
 const pending=e.$('installApp').onclick();await e.$('installApp').onclick();assert.equal(prompts,1);assert.equal(e.$('installApp').disabled,true);
 complete({outcome:'dismissed'});await pending;assert.equal(e.$('installApp').disabled,false);
 await e.$('installApp').onclick();assert(e.$('installDialog').open,'Consumed native prompt falls back to instructions');
 e.window.dispatchEvent(new Event('appinstalled'));assert(e.$('installApp').hidden);assert(!e.$('installDialog').open);
 assert(environment(true).$('installApp').hidden,'Standalone window hides installation controls');
 const failed=environment();failed.window.dispatchEvent(Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{prompt:async()=>{throw Error('not available')},userChoice:Promise.resolve({})}));
 await failed.$('installApp').onclick();assert(failed.$('installDialog').open);assert.equal(failed.$('installApp').disabled,false);
 const release=JSON.parse(fs.readFileSync(root+'/version.json','utf8'));
 assert(release.assets.length<50&&release.assets.every(asset=>/^assets\/[a-z0-9-]+\.(js|css)$/.test(asset.path)),'Retain the asset format understood by previous versions');
 assert.deepEqual(release.resources.map(item=>item.path).sort(),['assets/icon-180.png','assets/icon-192.png','assets/icon-512.png','manifest.webmanifest']);
 console.log('PASS: PWA identity and relative scope, PNG sizes, native install prompt, manual fallback, duplicate-click prevention, installed state and legacy update compatibility');
}
main().catch(error=>{console.error(error);process.exitCode=1});
