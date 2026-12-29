const { readExpandedHtml, readExpandedCss } = require('../scripts/renderer-templates.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const postcss = require('postcss');
const root = path.join(__dirname,'..');
const themeSource=fs.readFileSync(path.join(root,'public/theme/theme.js'),'utf8');
function themeWindow(host,storage={}) {
  const events={}; const doc={documentElement:{dataset:{},style:{}}};
  const win={onmyoji:host,addEventListener:(name,fn)=>{(events[name] ||= []).push(fn);}}; win.parent=win;
  const ctx=vm.createContext({window:win,document:doc,localStorage:{getItem:key=>storage[key],setItem:(key,value)=>{storage[key]=value;}}});
  vm.runInContext(themeSource,ctx);
  return {win,doc,ctx,fire:(name,event)=>{for(const fn of events[name] || []) fn(event);}};
}
test('native preference wins over port-specific browser storage and synchronizes windows',()=>{
  let persisted='light'; const listeners=new Set();
  const host={getTheme:()=>persisted,setTheme:value=>{persisted=value;for(const fn of listeners) fn(value);return value;},onThemeChanged:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}};
  const a=themeWindow(host,{'onmyoji-studio.appearance':'dark'}); const b=themeWindow(host);
  assert.equal(a.doc.documentElement.dataset.theme,'light');
  a.win.StudioTheme.set('dark'); assert.equal(b.doc.documentElement.dataset.theme,'dark');
  b.win.StudioTheme.set('light'); assert.equal(a.doc.documentElement.dataset.theme,'light');
  const restarted=themeWindow(host); assert.equal(restarted.win.StudioTheme.get(),'light');
  a.fire('pagehide'); assert.equal(listeners.size,2);
});
test('theme validates values and handles failed persistence without misleading selection',()=>{
  const a=themeWindow({getTheme:()=> 'dark',setTheme:()=> 'dark'});
  assert.equal(a.win.StudioTheme.set('light'),false); assert.equal(a.win.StudioTheme.get(),'dark');
  assert.equal(a.win.StudioTheme.set('invalid'),false);
  const b=themeWindow({getTheme(){throw new Error('unavailable');},setTheme(){throw new Error('read only');}});
  assert.equal(b.win.StudioTheme.get(),'dark'); assert.equal(b.win.StudioTheme.set('light'),false);
});
test('standalone previews use browser storage and react to other preview tabs',()=>{
  const store={}; const a=themeWindow(null,store);
  assert.equal(a.win.StudioTheme.set('light'),true); assert.equal(store['onmyoji-studio.appearance'],'light');
  const b=themeWindow(null,store); assert.equal(b.win.StudioTheme.get(),'light');
  b.fire('storage',{key:'onmyoji-studio.appearance',newValue:'dark'}); assert.equal(b.win.StudioTheme.get(),'dark');
});
test('all production surfaces initialize theme before content and load scoped adapters',()=>{
  const files=['src/renderer/index.html','src/renderer/popout.html','src/renderer/vision-test.html','src/renderer/live-view.html','public/runtime-log/index.html'];
  for(const file of files) {
    const filename=path.join(root,file);
    const html=file==='src/renderer/index.html' ? readExpandedHtml(filename) : fs.readFileSync(filename,'utf8');
    assert(html.indexOf('/theme/theme.js')<html.indexOf('</head>'),file);
    assert.match(html,/theme\/(workbench|editor|log)-light.css/);
    assert.match(html,/theme\/theme.css/);
  }
});
test('light adapters are current, scoped, parseable and do not invert image pixels',()=>{
  const {generate,groups,convert}=require('../scripts/build-light-palette.cjs');
  for(const [name,files] of Object.entries(groups)) {
    const css=fs.readFileSync(path.join(root,`public/theme/${name}-light.css`),'utf8');
    assert.equal(css,generate(files));
    postcss.parse(css).walkRules(rule=>assert(rule.selector.includes('[data-theme="light"]')));
    // 只认「声明位置」的 filter：类名里带 filter 的选择器（`.variable-references-filter:hover`）
    // 也会被 /filter\s*:/ 匹配到，那是误报。
    assert.doesNotMatch(css,/(?:^|[;{])\s*filter\s*:/m);
  }
  assert.equal(convert("url('data:image/svg+xml,%23ffffff')",'background'),"url('data:image/svg+xml,%23ffffff')");
  assert.equal(convert('#191919','background'),'#f3f3f3');
  assert.equal(convert('#dddddd','foreground'),'#262626');
  for(const file of ['public/theme/theme.css','public/settings/settings.css']) postcss.parse(fs.readFileSync(path.join(root,file),'utf8'));
});
test('opaque panels never become black overlays',()=>{
  const {convert}=require('../scripts/build-light-palette.cjs');
  assert.equal(convert('rgba(24, 24, 24, .94)','background'),'rgba(243, 243, 243, 0.94)');
  assert.equal(convert('rgba(255, 255, 255, .05)','background'),'rgba(0, 0, 0, 0.05)');
});
test('curated light surfaces have readable contrast and all dock tab states are specified',()=>{
  const source=fs.readFileSync(path.join(root,'public/theme/theme.css'),'utf8');
  const luminance=hex=>{
    const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
    return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
  };
  const pairs=[['#29343e','#f5f6f7'],['#5e6b76','#e7eaed'],['#5e6c78','#f9fafb'],['#31546e','#d7e3ed']];
  for(const [text,bg] of pairs) assert((luminance(bg)+.05)/(luminance(text)+.05)>=4.5,`${text} on ${bg}`);
  for(const group of ['activegroup','inactivegroup']) for(const panel of ['visiblepanel','hiddenpanel']) {
    assert.match(source,new RegExp(`--dv-${group}-${panel}-tab-color: #[0-9a-f]{6}`));
  }
  assert.match(source,/#minimap \{ background: #edf1f4/);
  assert.match(source,/stroke-width: 1; filter: none/);
  assert.doesNotMatch(source,/filter:\s*(invert|brightness)/);
});
test('settings exposes the Python SDK and separates all categories',()=>{
  const html=readExpandedHtml(path.join(root,'src/renderer/index.html'));
  for(const category of ['appearance','interface','runtime','shortcuts','about']) {
    assert.equal((html.match(new RegExp(`id="settings-page-${category}"`,'g')) || []).length,1);
    assert.match(html,new RegExp(`aria-controls="settings-page-${category}"`));
  }
  assert.match(html, /get_script_sdk/);
  assert.doesNotMatch(html, /id="settings-(content-view|default-workflow|restore-session|ai-key)"/);
  for(const id of ['settings-auto-refresh','settings-runtime-resources','settings-runtime-progress','settings-debug-enabled','settings-debug-annotate','settings-debug-status','settings-project-root']) {
    assert.equal((html.match(new RegExp(`id="${id}"`,'g')) || []).length,1);
  }
  const css=fs.readFileSync(path.join(root,'public/settings/settings.css'),'utf8');
  assert.match(css,/#module-settings.settings-module \{ display: grid; grid-template-columns: clamp\(112px, 19%, 186px\) minmax\(0, 1fr\)/);
});
test('一个总开关同时管住两份截图输出',()=>{
  const html=readExpandedHtml(path.join(root,'src/renderer/index.html'));
  const panel=fs.readFileSync(path.join(root,'src/renderer/features/settings/panel.ts'),'utf8');
  const service=fs.readFileSync(path.join(root,'src/main/runtimeService.ts'),'utf8');
  // 页面：一个总开关 + 标注开关 + 一行如实报告配置的状态
  for(const id of ['settings-debug-enabled','settings-debug-annotate','settings-debug-status']) {
    assert.equal((html.match(new RegExp(`id="${id}"`,'g')) || []).length,1,`缺少 ${id}`);
  }
  assert.equal(/settings-save-screenshots/.test(html),false,'不该再有第二个截图开关');
  // 面板：打开时按真实配置回填；读/写失败要留在页面上说话，不能只弹 toast。
  assert.match(panel,/debugEnabled\.checked = settings\.enabled/);
  assert.match(panel,/showDebugStatus\(debugStatusText\(settings\)\)/);
  assert.match(panel,/读取配置失败/);
  assert.match(panel,/保存失败/);
  // 主进程：一个开关写两个键（`save_screenshots` 是顶层键，`enabled`/`annotate_screenshots` 在 `debug` 下）；
  // 读的时候任一个为真就算开着，所以界面上不会再出现"关了一个还有文件"。
  assert.match(service,/enabled: debug\.enabled === true \|\| raw\.save_screenshots === true/);
  assert.match(service,/raw\.save_screenshots = settings\.enabled/);
  assert.match(service,/raw\.debug = \{/);
});
test('settings navigation and theme events still work after the module is moved to a popout',()=>{
  function element(dataset={}) {
    const classes=new Set(); const events={}; return {dataset,classes,checked:false,
      classList:{toggle:(name,on)=>{if(on)classes.add(name);else classes.delete(name);}},setAttribute(name,value){this[name]=value;},
      addEventListener:(name,fn)=>{events[name]=fn;},fire(name,extra={}){events[name]?.({preventDefault(){},...extra});},focus(){this.focused=true;}};
  }
  const categories=['appearance','interface','runtime','shortcuts','about'];
  const tabs=categories.map(settingsPage=>element({settingsPage})); const pages=Object.fromEntries(categories.map(key=>[`#settings-page-${key}`,element()]));
  const feedback={}; pages['#settings-theme-feedback']=feedback;
  const choices=['dark','light'].map(value=>({...element(),value}));
  const module={querySelectorAll:selector=>selector.includes('data-settings-page') ? tabs : choices,querySelector:selector=>pages[selector]};
  const {ctx,win,doc}=themeWindow(null);
  ctx.document={...doc,getElementById:()=>module};
  vm.runInContext(fs.readFileSync(path.join(root,'public/settings/settings.js'),'utf8'),ctx);
  // The handlers retain the module, not the original document's selectors.
  ctx.document={...doc,getElementById:()=>null};
  tabs[1].fire('click'); assert.equal(tabs[1]['aria-selected'],'true'); assert.equal(pages['#settings-page-appearance'].classes.has('hidden'),true);
  tabs[1].fire('keydown',{key:'End'}); assert.equal(tabs[4]['aria-selected'],'true'); assert.equal(tabs[4].focused,true);
  choices[1].checked=true; choices[1].fire('change'); assert.equal(win.StudioTheme.get(),'light'); assert.match(feedback.textContent,/浅色/);
});


test('every palette persists, synchronizes and retains the appropriate base styles',()=>{
  let persisted='dark'; const listeners=new Set();
  const host={getTheme:()=>persisted,setTheme:value=>{persisted=value;for(const fn of listeners)fn(value);return value;},onThemeChanged:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}};
  const first=themeWindow(host); const second=themeWindow(host);
  const html=readExpandedHtml(path.join(root,'src/renderer/index.html'));
  for(const id of ['dark','graphite','warm','contrast','pink','cream','light']) {
    assert(html.includes('value="'+id+'"'));
    assert.equal(first.win.StudioTheme.set(id),true);
    assert.equal(second.win.StudioTheme.get(),id);
    assert.equal(second.doc.documentElement.dataset.palette,id);
    assert.equal(second.doc.documentElement.dataset.theme,['light','pink','cream'].includes(id)?'light':'dark');
    assert.equal(second.doc.documentElement.style.colorScheme,['light','pink','cream'].includes(id)?'light':'dark');
    assert.equal(themeWindow(host).win.StudioTheme.get(),id);
    const store={}; const preview=themeWindow(null,store);
    preview.win.StudioTheme.set(id);
    assert.equal(themeWindow(null,store).win.StudioTheme.get(),id);
  }
  assert.equal(first.win.StudioTheme.set('unknown'),false);
  assert.equal(first.win.StudioTheme.get(),'light');
  assert.equal(themeWindow(null,{'onmyoji-studio.appearance':'removed-theme'}).win.StudioTheme.get(),'dark');
});

test('studio, native backgrounds and settings previews follow all palettes',()=>{
  const native = require('../dist-electron/shared/appearance.js');
  const styles = new Map();
  for (const file of ['public/theme/theme.css','public/settings/settings.css','src/renderer/styles/studio.css']) {
    postcss.parse(fs.readFileSync(path.join(root,file),'utf8')).walkRules(rule=>{
      const values = styles.get(rule.selector) || {};
      rule.walkDecls(decl=>{
        if (decl.prop.startsWith('--studio-')) assert.match(decl.value,/^var\(--ui-/,decl.prop);
        values[decl.prop] = decl.value;
      });
      styles.set(rule.selector,values);
    });
  }
  for (const id of native.appearanceThemes) {
    const base = `:root[data-theme="${native.themeColorScheme(id)}"]`;
    const tokens = {...styles.get(base), ...styles.get(`${base}[data-palette="${id}"]`), ...styles.get('.studio-shell')};
    const resolve = key => {
      const value = tokens[key];
      const alias = /^var\((--[\w-]+)\)$/.exec(value);
      return alias ? resolve(alias[1]) : value;
    };
    const preview = styles.get(`.preview-${id}`);
    assert.equal(native.themeBackground(id),resolve('--studio-bg'),id);
    assert.equal(preview['--preview-body'],resolve('--studio-bg'),id);
    assert.equal(preview['--preview-side'],resolve('--studio-panel'),id);
    assert.equal(preview['--preview-row'],resolve('--studio-selected'),id);
    const luminance = key => {
      const rgb = resolve(key).slice(1).match(/../g).map(channel=>parseInt(channel,16)/255)
        .map(v=>v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
      return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
    };
    for (const pair of [['--ui-on-primary','--studio-accent'],['--ui-selected-text','--studio-selected'],['--studio-text','--studio-panel']]) {
      const values = pair.map(luminance);
      assert((Math.max(...values)+.05)/(Math.min(...values)+.05)>=4.5,`${id}: ${pair}`);
    }
  }
});

test('native and browser palette validation agree and native appearance stays dark or light',()=>{
  const native=require('../dist-electron/shared/appearance.js');
  const preview=themeWindow(null);
  for(const id of native.appearanceThemes) {
    assert.equal(preview.win.StudioTheme.set(id),true);
    assert.equal(native.themeColorScheme(id),preview.doc.documentElement.style.colorScheme);
    assert.match(native.themeBackground(id),/^#[0-9a-f]{6}$/);
  }
  for(const invalid of ['system','toString','__proto__',null,42]) {
    assert.equal(native.isAppearanceTheme(invalid),false);
    assert.equal(preview.win.StudioTheme.set(invalid),false);
  }
});


test('detached Dockview roots override library chrome for both light and dark schemes',()=>{
  const css=postcss.parse(fs.readFileSync(path.join(root,'public/theme/theme.css'),'utf8'));
  for(const mode of ['dark','light']) {
    const declarations=new Map();
    css.walkRules(rule=>{
      if(rule.selector===':root[data-theme="'+mode+'"] :is(.onmyoji-dockview, .dockview-popout-host, .dockview-theme-vs)') {
        rule.walkDecls(decl=>declarations.set(decl.prop,decl.value));
      }
    });
    assert.equal(declarations.get('--dv-tabs-and-actions-container-background-color'),'var(--'+mode+'-chrome)');
    for(const group of ['activegroup','inactivegroup']) {
      assert.equal(declarations.get('--dv-'+group+'-visiblepanel-tab-background-color'),'var(--ui-panel)');
      assert.equal(declarations.get('--dv-'+group+'-hiddenpanel-tab-background-color'),'var(--'+mode+'-chrome)');
    }
  }
});
