// Snapshot only source and manifests. Never load or execute code from an imported project.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const ts = require('@typescript/typescript6');
// Only retain local endpoint settings. Preserve line numbers without caching credentials.
function endpointSettings(text) {
  return text.split(/\r?\n/).map(line=>{
    const m=line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*["']?([^"'#\s]+)["']?\s*$/);
    if(!m) return '';
    if(/(?:^|_)PORT$/.test(m[1]) && /^\d{1,5}$/.test(m[2])) return m[1]+'='+m[2];
    if(!/(?:URL|ORIGIN|HOST)$/.test(m[1]) || !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[a-zA-Z0-9/_-]*)?$/.test(m[2])) return '';
    return m[1]+'='+m[2];
  }).join('\n');
}
const sha = value => createHash('sha256').update(value).digest('hex');
const ignored = new Set(['node_modules','dist','build','out','release','target','vendor','baselines','__pycache__','venv','coverage']);
const sourcePattern = /\.(?:[cm]?[jt]sx?|go|py)$/;
const manifests = new Set(['package.json','pyproject.toml','go.mod']);
function captureProjects(root, peers) {
  const projects = [];
  let bytes = 0;
  const roots=new Set([root,...peers]);
  for (const dir of roots) {
    if (!fs.statSync(dir,{throwIfNoEntry:false})?.isDirectory()) continue;
    const files = [], directories = [];
    let tracked;
    try {
      const listed=execFileSync('git',['-C',dir,'ls-files','--cached','--others','--exclude-standard','-z','--','.'],
        {encoding:'utf8',maxBuffer:16*1024*1024,stdio:['ignore','pipe','ignore']});
      tracked=new Set(listed.split('\0'));
    } catch { /* A plain folder is a supported project. */ }
    const walk = relative => {
      for (const item of fs.readdirSync(path.join(dir, relative), { withFileTypes: true })) {
        if (item.name.startsWith('.') && !(relative==='' && item.name==='.env') || ignored.has(item.name)) continue;
        const file = path.posix.join(relative, item.name);
        if (item.isDirectory()) { if(roots.has(path.join(dir,file))) continue; if (!relative) directories.push(file); walk(file); continue; }
        if (!item.isFile() || !sourcePattern.test(file) && !manifests.has(item.name) && file!=='.env' || /\.d\.[cm]?ts$/.test(file)) continue;
        if(tracked && file!=='.env' && !tracked.has(file)) continue;
        const size = fs.statSync(path.join(dir,file)).size;
        bytes += size;
        if (size > 4 * 1024 * 1024 || bytes > 160 * 1024 * 1024) throw new Error('项目源码超出本次扫描容量');
        const raw = fs.readFileSync(path.join(dir,file),'utf8');
        const text = file==='.env' ? endpointSettings(raw) : raw;
        files.push({ file, text, digest: sha(text) });
      }
    };
    walk('');
    files.sort((a,b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
    let commit = null;
    try { commit = execFileSync('git',['-C',dir,'rev-parse','--verify','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim(); } catch {}
    projects.push({root:dir, name:path.basename(dir), files, commit, directories:directories.sort()});
  }
  return projects;
}
function moduleName(file) {
  const parts = file.split('/');
  if (parts[0] === 'src' && parts.length > 2) return parts.slice(0,2).join('/');
  if (parts.length===1 || (parts[0]==='src' && parts.length===2)) return parts.at(-1).replace(/\.[^.]+$/,'');
  return parts[0];
}
function analyzeProjects(projects, bindings) {
  const [current] = projects;
  const modules = new Map(), links = new Map(), byPath = new Map(), requests = [], routes = [], origins = [];
  const rootId = root => 'project:' + root;
  const site = (entry, line, column=1) => ({ file:entry.file, digest:entry.digest, project:entry.project.root, line, column });
  function moduleOf(entry) {
    const name = moduleName(entry.file);
    const id = entry.project === current ? 'module:' + name : rootId(entry.project.root);
    if (!modules.has(id)) modules.set(id,{ id, name:entry.project === current ? name : entry.project.name,
      kind:entry.project === current ? 'module' : 'project', root:entry.project.root, files:[] });
    const node = modules.get(id);
    if (!node.files.some(s => s.file === entry.file)) node.files.push(site(entry,1));
    return id;
  }
  function link(from,to,kind,evidence,detail) {
    const key = JSON.stringify([from,to,kind]);
    if (!links.has(key)) links.set(key,{id:key,from,to,kind,relations:[]});
    links.get(key).relations.push({ detail, evidence });
  }
  for (const project of projects) {
    for (const file of project.files) {
      if (!sourcePattern.test(file.file)) continue;
      const entry = { ...file, project };
      byPath.set(path.resolve(project.root,file.file),entry);
      if (project === current) moduleOf(entry);
    }
    project.settings=new Map();
    const env=project.files.find(f=>f.file==='.env');
    env?.text.split('\n').forEach((line,i)=>{
      const eq=line.indexOf('=');
      if(eq>0) project.settings.set(line.slice(0,eq),{value:line.slice(eq+1),site:site({...env,project},i+1)});
    });
    project.manifest = {};
    try { project.manifest = JSON.parse(project.files.find(f=>f.file==='package.json')?.text || '{}'); } catch {}
    const mod = project.files.find(f=>f.file==='go.mod');
    project.goModule = mod?.text.match(/^module\s+(\S+)/m)?.[1];
    project.goReplacements = [...(mod?.text || '').matchAll(/^\s*(?:replace\s+)?(\S+)\s*=>\s*(\.{1,2}\/\S+)\s*$/gm)];
  }
  const find = base => {
    const extensions = ['.ts','.tsx','.js','.jsx','.mts','.cts','.mjs','.cjs'];
    return byPath.get(base) || extensions.map(ext=>byPath.get(base+ext)).find(Boolean) ||
      extensions.map(ext=>byPath.get(path.join(base,'index'+ext))).find(Boolean) ||
      (/\.js$/.test(base) ? byPath.get(base.slice(0,-3)+'.ts') : null);
  };
  function resolveJs(entry,spec) {
    if (spec.startsWith('.')) return find(path.resolve(entry.project.root,path.dirname(entry.file),spec));
    const pkg = spec.startsWith('@') ? spec.split('/').slice(0,2).join('/') : spec.split('/')[0];
    const manifest = entry.project.manifest;
    const declared = {...manifest.devDependencies,...manifest.dependencies}[pkg];
    if (typeof declared !== 'string' || !/^(file|link):/.test(declared)) return;
    const peer = projects.find(p=>p.root===path.resolve(entry.project.root,declared.replace(/^[^:]+:/,'')));
    if (!peer || peer.manifest.name !== pkg || peer.manifest.exports) return;
    return find(path.resolve(peer.root,spec.slice(pkg.length+1) || peer.manifest.main || 'index.js'));
  }
  function dependency(entry,target,origin,spec) {
    if (!target || entry.project !== current && target.project !== current) return;
    link(moduleOf(entry),moduleOf(target),'import',[origin,site(target,1)],spec);
  }
  const pythonEntries=[...byPath.values()].filter(e=>e.file.endsWith('.py'));
  const pythonImports=pythonEntries.length ? require('./architecturePython.cjs')(pythonEntries) : new Map();
  for (const entry of byPath.values()) {
    const { project, file, text } = entry;
    if (/\.[cm]?[jt]sx?$/.test(file)) {
      const source = ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);
      const position = node => { const p=source.getLineAndCharacterOfPosition(node.getStart(source)); return site(entry,p.line+1,p.character+1); };
      // Restrict HTTP route evidence to variables initialized by Express in this module.
      const expressNames = new Set(), apps = new Set();
      for (const stmt of source.statements) {
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.moduleSpecifier.text === 'express' && stmt.importClause?.name) expressNames.add(stmt.importClause.name.text);
        if (ts.isVariableStatement(stmt)) for (const d of stmt.declarationList.declarations) {
          const init=d.initializer;
          if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(d.name)) continue;
          if (init.expression.getText(source)==='require' && init.arguments[0] && ts.isStringLiteral(init.arguments[0]) && init.arguments[0].text==='express') expressNames.add(d.name.text);
          if (expressNames.has(init.expression.getText(source))) apps.add(d.name.text);
        }
      }
      function setting(node) {
        if(!node || !ts.isPropertyAccessExpression(node)) return;
        const base=node.expression.getText(source);
        if(base==='process.env'||base==='import.meta.env') return project.settings.get(node.name.text);
      }
      function endpoint(node) {
        if(!node) return;
        if(ts.isStringLiteralLike(node)) return {url:node.text,configs:[]};
        const direct=setting(node);
        if(direct) return {url:direct.value,configs:[direct.site]};
        const head=ts.isTemplateExpression(node)&&node.templateSpans.length===1 ? setting(node.templateSpans[0].expression) : null;
        if(head && !node.head.text) return {url:head.value+node.templateSpans[0].literal.text,configs:[head.site]};
        if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.PlusToken&&ts.isStringLiteralLike(node.right)){
          const left=setting(node.left);
          if(left) return {url:left.value+node.right.text,configs:[left.site]};
        }
        return {url:node.getText(source),configs:[],dynamic:true};
      }
      function visit(node) {
        const expr=node.expression;
        const spec=ts.isImportDeclaration(node)||ts.isExportDeclaration(node) ? node.moduleSpecifier :
          ts.isCallExpression(node) && (expr.kind===ts.SyntaxKind.ImportKeyword || ts.isIdentifier(expr)&&expr.text==='require') ? node.arguments[0] : null;
        if (spec && ts.isStringLiteralLike(spec)) dependency(entry,resolveJs(entry,spec.text),position(spec),spec.text);
        if (ts.isCallExpression(node)) {
          const [arg,options]=node.arguments;
          if (ts.isIdentifier(expr) && expr.text==='fetch' && arg) {
            let method='GET';
            if(options) {
              if(!ts.isObjectLiteralExpression(options) || options.properties.some(p=>ts.isSpreadAssignment(p))) method='?';
              else { const prop=options.properties.find(p=>p.name?.getText(source)==='method'); if(prop) method=ts.isPropertyAssignment(prop) && ts.isStringLiteralLike(prop.initializer) ? prop.initializer.text.toUpperCase() : '?'; }
            }
            const target=endpoint(arg);
            if(target) requests.push({ entry, method, ...target, site:position(arg) });
          }
          if(ts.isPropertyAccessExpression(expr) && apps.has(expr.expression.getText(source))) {
            const app=file+'#'+expr.expression.getText(source);
            if(expr.name.text==='listen' && arg && (!options || ts.isArrowFunction(options) || ts.isFunctionExpression(options) || ts.isStringLiteralLike(options) && ['127.0.0.1','localhost'].includes(options.text))) {
              const config=setting(arg);
              const port=ts.isNumericLiteral(arg)?Number(arg.text):Number(config?.value);
              if(port>0) origins.push({project,app,port,site:position(arg),configs:config?[config.site]:[]});
            }
            if(['get','post','put','patch','delete'].includes(expr.name.text) && arg && ts.isStringLiteralLike(arg) && node.arguments.length>1) routes.push({entry,app,method:expr.name.text.toUpperCase(),route:arg.text,site:position(arg)});
          }
        }
        ts.forEachChild(node,visit);
      }
      visit(source);
    } else if(file.endsWith('.py')) {
      for (const [spec,dots,member,line] of pythonImports.get(entry)||[]) {
        const base=dots ? path.resolve(project.root,path.dirname(file),...Array(dots-1).fill('..')) : project.root;
        const dest=path.resolve(base,spec.replace(/\./g,'/'));
        const target=byPath.get(dest+'.py') || (member && byPath.get(path.join(dest,member+'.py'))) || byPath.get(path.join(dest,'__init__.py'));
        if(target?.project===project) dependency(entry,target,site(entry,line),'.'.repeat(dots)+spec+(member?' import '+member:''));
      }
    } else if(file.endsWith('.go')) {
      // Mask comments and raw strings without shifting source offsets.
      const code=text.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`]*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
        token=>token.startsWith('"') ? token : token.replace(/[^\n]/g,' '));
      for(const block of code.matchAll(/^import\s+(?:\(([\s\S]*?)\)|([^\n]+))/gm)) {
        for(const part of block[0].matchAll(/"([^"]+)"/g)){
          const spec=part[1];
          const replace=project.goReplacements.find(m=>spec===m[1]||spec.startsWith(m[1]+'/'));
          const owner=replace ? projects.find(p=>p.root===path.resolve(project.root,replace[2])&&p.goModule===replace[1]) : project;
          if (!owner?.goModule || !(spec===owner.goModule||spec.startsWith(owner.goModule+'/'))) continue;
          const dir=spec.slice(owner.goModule.length+1) || '.';
          const target=owner.files.find(f=>f.file.endsWith('.go')&&!f.file.endsWith('_test.go')&&path.posix.dirname(f.file)===dir);
          if(target) dependency(entry,byPath.get(path.resolve(owner.root,target.file)),site(entry,text.slice(0,block.index+part.index).split('\n').length),spec);
        }
      }
    }
  }
  for(const req of requests) {
    let url;
    try { url=new URL(req.url); } catch {}
    const matches=url && url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname) ? routes.flatMap(route=>
      route.method===req.method && route.route===url.pathname ? origins.filter(o=>o.project===route.entry.project && o.app===route.app && o.port===Number(url.port||80)).map(origin=>({route,origin})) : []) : [];
    const listeners=url ? origins.filter(o=>o.port===Number(url.port||80)) : [];
    if(matches.length===1 && listeners.length===1){
      const {route,origin}=matches[0];
      if(req.entry.project===current||route.entry.project===current) link(moduleOf(req.entry),moduleOf(route.entry),'http',[req.site,...req.configs,...origin.configs,origin.site,route.site],req.method+' '+req.url);
    } else if(req.entry.project===current){
      const key=JSON.stringify([req.entry.file,req.method,req.url]);
      const peer=projects.find(p=>p!==current&&p.root===bindings[key]);
      const target=peer ? rootId(peer.root) : 'service:'+key;
      if(!modules.has(target)) modules.set(target,{id:target,kind:peer?'project':'unresolved',name:peer?.name||'未关联服务',root:peer?.root,files:[]});
      link(moduleOf(req.entry),target,peer?'manual':'unresolved',[req.site],req.method+' '+req.url);
      links.get(JSON.stringify([moduleOf(req.entry),target,peer?'manual':'unresolved'])).relations.at(-1).bindingKey=key;
    }
  }
  if(!modules.size) {
    for(const file of current.files.filter(f=>manifests.has(path.basename(f.file)))) moduleOf({...file,project:current});
    for(const name of current.directories){
      modules.set(name,{id:name,name,kind:'module',files:[]});
    }
  }
  return {modules:[...modules.values()],links:[...links.values()]};
}
module.exports={captureProjects,analyzeProjects,moduleName};
