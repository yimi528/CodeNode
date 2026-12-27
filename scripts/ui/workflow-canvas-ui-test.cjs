'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, Menu } = require('electron');
app.disableHardwareAcceleration();
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-workflow-canvas-'));
const source = path.join(__dirname, '../..');
process.env.CODENODE_USER_DATA_DIR = path.join(project, 'userData');
process.env.CODENODE_HOME = path.join(project, 'home');
process.env.CODENODE_SOUL_FILE = path.join(project, 'soul.md');
app.on('browser-window-created', (_event, win) => { win.show = () => {}; win.hide(); });
require(path.join(source, 'electron/main.cjs'));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1500, height: 900, webPreferences: { sandbox: true, backgroundThrottling: false, preload: path.join(source, 'electron/preload.cjs') } });
  try {
    const rendererErrors = [];
    win.webContents.on('console-message', event => {
      if (event.level === 'error') rendererErrors.push(event.message);
    });
    await win.loadFile(path.join(source, 'dist/index.html'));
    win.setPosition(-1900, -1900); win.showInactive();
    const screenshotDir = process.env.CODENODE_CANVAS_SCREENSHOTS;
    win.webContents.debugger.attach('1.3');
    const setContrast = value => win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-transparency', value: 'no-preference' },
        { name: 'prefers-contrast', value },
      ],
    });
    await setContrast('no-preference');
    const setup = await win.webContents.executeJavaScript(`(async()=>{
      const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      for(let i=0;!window.__codenodeProject&&i<120;i++)await sleep(50);
      await window.__codenodeProject.getState().loadRoot(${JSON.stringify(project)});
      window.__codenodeSession.getState().newCanvas();
      window.__codenodeUi.getState().updatePreferences({advancedMode:true,vectorEditorEnabled:true});
      window.__codenodeUi.setState({sideOpen:false,sideTab:'agent'});
      window.__codenodeStore.getState().load([
        {id:'source',type:'start',position:{x:100,y:120},data:{label:'开始',status:'pending',accent:'#22c55e'}},
        {id:'work',type:'task',position:{x:430,y:120},data:{label:'审计现有实现并检查页面路由、地图交互和组件状态',status:'running',prompt:'检查页面路由与地图交互。'.repeat(5)+'\\nlong_identifier_without_spaces_0123456789_abcdefghijklmnopqrstuvwxyz',accent:'#3b82f6'}},
        {id:'finish',type:'end',position:{x:760,y:120},data:{label:'结束',status:'pending',accent:'#ef4444'}}
      ],[{id:'edge-a',source:'source',target:'work',type:'waypoint'},{id:'edge-b',source:'work',target:'finish',type:'waypoint'}]);
      await sleep(350);
      for(let i=0;i<60&&document.querySelector('.startup-splash');i++)await sleep(50);
      const canvas=document.querySelector('.workflow-canvas-layer');
      const node=document.querySelector('.react-flow__node[data-id="work"]');
      return {hasCanvas:canvas instanceof HTMLCanvasElement,nodeOpacity:getComputedStyle(node).opacity};
    })()`);
    assert.deepEqual(setup, { hasCanvas: true, nodeOpacity: '1' });
    await new Promise(resolve => setTimeout(resolve, 300));
    const before = await win.webContents.executeJavaScript(`(()=>{
      const canvas=document.querySelector('.workflow-canvas-layer'),node=document.querySelector('.react-flow__node[data-id="work"]');
      const rect=node.getBoundingClientRect(),card=node.querySelector('.wf-workflow-card'),style=getComputedStyle(card);
      const title=card.querySelector('.wf-node-label'),prompt=card.querySelector('.wf-node-prompt');
      const titleRect=title.getBoundingClientRect();
      const center={x:rect.left+rect.width/2,y:titleRect.top+8};
      const hit=document.elementFromPoint(center.x,center.y);
      return {width:canvas.width,height:canvas.height,background:style.backgroundColor,border:style.border,borderColor:style.borderColor,
        radius:style.borderRadius,titleWrap:title.offsetHeight>20,
        promptWrap:prompt.clientHeight>48&&prompt.scrollHeight<=prompt.clientHeight+1&&prompt.scrollWidth<=prompt.clientWidth+1,
        nativeResize:getComputedStyle(prompt).resize,
        center,hit:hit?.closest('.react-flow__node')?.dataset.id, hitClass:hit?.className,
        blocked:!!node.closest('[inert]'),
        position:window.__codenodeStore.getState().nodes.find(item=>item.id==='work').position};
    })()`);
    assert.ok(before.width > 500 && before.height > 300, JSON.stringify(before));
    assert.ok(before.titleWrap && before.promptWrap, 'long titles and prompts should wrap and grow inside the card');
    assert.equal(before.nativeResize, 'none', 'prompt sizing is automatic');
    const [r,g,b] = before.borderColor.match(/\d+/g).map(Number);
    assert.ok(Math.max(r,g,b)-Math.min(r,g,b)<16, 'running border follows neutral workbench colors: '+before.borderColor);
    assert.equal(before.hit, 'work', JSON.stringify(before));
    await win.webContents.executeJavaScript(`document.querySelector('[aria-label=拖动画布]').click()`);
    win.webContents.sendInputEvent({type:'mouseMove',x:Math.round(before.center.x),y:Math.round(before.center.y)});
    win.webContents.sendInputEvent({type:'mouseDown',x:Math.round(before.center.x),y:Math.round(before.center.y),button:'left',clickCount:1});
    win.webContents.sendInputEvent({type:'mouseUp',x:Math.round(before.center.x),y:Math.round(before.center.y),button:'left',clickCount:1});
    await new Promise(resolve => setTimeout(resolve, 90));
    const selected = await win.webContents.executeJavaScript(`window.__codenodeStore.getState().selectedId`);
    assert.equal(selected, 'work', 'Workflow card must remain clickable');
    const selectedStyle = await win.webContents.executeJavaScript(`(()=>{const style=getComputedStyle(document.querySelector('.react-flow__node.selected .wf-workflow-card'));return {background:style.backgroundColor,border:style.border,borderColor:style.borderColor,radius:style.borderRadius};})()`);
    assert.deepEqual(selectedStyle, { background: before.background, border: before.border, borderColor: before.borderColor, radius: before.radius }, 'selection must keep the same card surface and border');
    assert.ok(await win.webContents.executeJavaScript(`document.activeElement.matches('.node-editor textarea') &&
      document.querySelector('.node-actions') && !document.querySelector('.wf-workflow-card textarea') &&
      getComputedStyle(document.querySelector('.react-flow__node.selected .wf-workflow-card')).outlineStyle === 'none'`));
    const toolbarLayout = await win.webContents.executeJavaScript(`(() => {
      const toolbar = document.querySelector('.node-actions');
      const bar = toolbar.getBoundingClientRect();
      const node = document.querySelector('.react-flow__node.selected').getBoundingClientRect();
      const caption = document.querySelector('[data-caption-for="work"]').getBoundingClientRect();
      const buttons = [...toolbar.querySelectorAll('button')].map(button => button.getBoundingClientRect());
      return { bar:bar.toJSON(), node:node.toJSON(), buttons:buttons.map(r=>r.toJSON()), matches: buttons.length === 4 && buttons.every((r,i) => r.top === buttons[0].top && (!i || r.left >= buttons[i-1].right))
        && Math.abs(bar.left + bar.width / 2 - node.left - node.width / 2) < 1 && caption.bottom < node.top && Math.abs(caption.top - bar.bottom - 8) < 1 };
    })()`);
    assert.ok(toolbarLayout.matches, JSON.stringify(toolbarLayout));
    if (screenshotDir) fs.writeFileSync(path.join(screenshotDir, 'node-toolbar.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript(`document.querySelector('[aria-label=选择工具]').click()`);
    const dragFrom = await win.webContents.executeJavaScript(`(()=>{const r=document.querySelector('.react-flow__node[data-id="work"]').getBoundingClientRect();return{x:Math.round(r.left+45),y:Math.round(r.top+14)}})()`);
    win.webContents.sendInputEvent({type:'mouseMove',x:dragFrom.x,y:dragFrom.y});
    win.webContents.sendInputEvent({type:'mouseDown',x:dragFrom.x,y:dragFrom.y,button:'left',clickCount:1});
    for (let step=1;step<=5;step++) {
      win.webContents.sendInputEvent({type:'mouseMove',x:dragFrom.x+step*15,y:dragFrom.y+step*6,button:'left'});
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    win.webContents.sendInputEvent({type:'mouseUp',x:dragFrom.x+75,y:dragFrom.y+30,button:'left',clickCount:1});
    await new Promise(resolve=>setTimeout(resolve,80));
    const moved = await win.webContents.executeJavaScript(`window.__codenodeStore.getState().nodes.find(item=>item.id==='work').position`);
    assert.ok(moved.x > before.position.x+30 && moved.y > before.position.y+10, JSON.stringify({before:before.position,moved}));
    const handles = await win.webContents.executeJavaScript(`(()=>{try{
      const point=(selector)=>{const el=document.querySelector(selector);if(!el)throw Error('Missing handle: '+selector+' / '+[...document.querySelectorAll('.react-flow__handle')].map(item=>item.className).join(' | '));const r=el.getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}};
      return {source:point('.react-flow__node[data-id="source"] .react-flow__handle.source'),target:point('.react-flow__node[data-id="finish"] .react-flow__handle.target')};
    }catch(error){return{error:String(error)}}})()`);
    assert.ok(!handles.error, JSON.stringify(handles));
    win.webContents.sendInputEvent({type:'mouseMove',x:handles.source.x,y:handles.source.y});
    win.webContents.sendInputEvent({type:'mouseDown',x:handles.source.x,y:handles.source.y,button:'left',clickCount:1});
    for (let step=1;step<=7;step++) {
      win.webContents.sendInputEvent({type:'mouseMove',x:Math.round(handles.source.x+(handles.target.x-handles.source.x)*step/7),y:Math.round(handles.source.y+(handles.target.y-handles.source.y)*step/7),button:'left'});
      await new Promise(resolve=>setTimeout(resolve,15));
    }
    win.webContents.sendInputEvent({type:'mouseUp',x:handles.target.x,y:handles.target.y,button:'left',clickCount:1});
    await new Promise(resolve=>setTimeout(resolve,90));
    const connected = await win.webContents.executeJavaScript(`window.__codenodeStore.getState().edges.some(edge=>edge.source==='source'&&edge.target==='finish')`);
    assert.equal(connected,true,'Canvas-painted handles must retain connection interaction');
    const theme = await win.webContents.executeJavaScript(`(async()=>{
      const ui=window.__codenodeUi;
      const previous=ui.getState().theme;
      ui.getState().toggleTheme();
      await new Promise(resolve=>setTimeout(resolve,180));
      const card=document.querySelector('.react-flow__node[data-id="work"] .wf-workflow-card');
      return {changed:ui.getState().theme!==previous,background:getComputedStyle(card).backgroundColor,selected:window.__codenodeStore.getState().selectedId};
    })()`);
    assert.equal(theme.changed, true);
    assert.equal(theme.selected, 'work');
    assert.notEqual(theme.background, before.background, 'theme switch must recolor the workflow card');
    const editor = await win.webContents.executeJavaScript(`(async()=>{
      const graph=window.__codenodeStore.getState();
      graph.addNode({id:'drawing',type:'vector',position:{x:100,y:320},data:{label:'画布节点',status:'pending',width:560,height:380,mode:'design',accent:'#22d3ee'}});
      await new Promise(resolve=>setTimeout(resolve,180));
      const node=document.querySelector('.react-flow__node[data-id="drawing"]');
      const material=getComputedStyle(node.querySelector('.wf-vector'));
      return {opacity:getComputedStyle(node).opacity,editor:!!node.querySelector('.vs-svg'),
        glass:material.backgroundColor!=='rgba(0, 0, 0, 0)' && material.backdropFilter.includes('blur(')};
    })()`);
    assert.deepEqual(editor, {opacity:'1',editor:true,glass:true}, 'embedded drawing editor must keep its glass surface and interactive content');
    const js = code => win.webContents.executeJavaScript(code);
    if (screenshotDir) {
      await js(`document.querySelector('.canvas-view-strip [data-action="fit"]').click()`);
      await new Promise(resolve => setTimeout(resolve, 180));
      fs.writeFileSync(path.join(screenshotDir, 'glass-editor.png'), (await win.webContents.capturePage()).toPNG());
    }
    await setContrast('more');
    await new Promise(resolve => setTimeout(resolve, 160));
    assert.equal(await js(`getComputedStyle(document.querySelector('.wf-vector')).backdropFilter`), 'none');
    const solidBackground = await js(`getComputedStyle(document.querySelector('.react-flow__node[data-id="work"] .wf-workflow-card')).backgroundColor`);
    assert.match(solidBackground, /^rgb\(/, 'High contrast should use an opaque card');
    await setContrast('no-preference');
    await js(`window.__codenodeStore.getState().setSelectedIds([])`);
    assert.equal(await js(`getComputedStyle(document.querySelector('.react-flow__node[data-id="drawing"]')).opacity`), '0');
    const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const button = label => `.canvas-wrap button[aria-label="${label}"]`;
    assert.ok(win.webContents.getURL().endsWith('/dist/index.html'));
    assert.equal(await js(`!!document.querySelector('.crash,.vite-error-overlay')`), false);
    assert.equal(await js(`!!document.querySelector('.node-actions')`), false);
    await js(`document.querySelector('.react-flow__node[data-id="work"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    assert.deepEqual(await js(`[...document.querySelectorAll('.node-action-list button')].map(b=>b.getAttribute('aria-label'))`), ['引用到对话','编辑节点','复制节点','删除节点']);
    await click('.node-action-list [data-action=duplicate]');
    assert.equal(await js(`window.__codenodeStore.getState().nodes.length`), 5);
    await click(button('撤销'));
    await js(`window.__codenodeStore.getState().setSelectedIds(['work'])`);
    await js(`document.querySelector('.react-flow__node.selected').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await js('new Promise(resolve=>requestAnimationFrame(resolve))');
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    assert.ok(await js(`document.activeElement.matches('.react-flow__node.selected') && !!document.querySelector('.node-action-list')`));
    await click(button('展开输入框'));
    assert.ok(await js(`document.querySelector('.node-editor [aria-expanded=true]') !== null`));
    await js(`document.querySelector('.react-flow__node.selected').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await click('.node-action-list [data-action=delete]');
    assert.equal(await js(`window.__codenodeStore.getState().nodes.some(n => n.id === 'work')`), false);
    assert.equal(await js(`!!document.querySelector('.node-editor')`), false);
    await click(button('撤销'));
    assert.ok(await js(`window.__codenodeStore.getState().nodes.some(n => n.id === 'work')`));
    await js(`window.__codenodeStore.getState().setSelectedIds([])`);
    await click(button('运行工作流'));
    for (let i=0; i<60 && !await js(`!!document.querySelector('.workflow-scope')`); i++) await new Promise(resolve=>setTimeout(resolve,30));
    assert.ok(await js(`document.querySelector('.workflow-scope') && [...document.querySelectorAll('.dock-runs button')].some(b=>b.textContent==='计算数据流')`));
    await click('.dock-close');
    const visibleControls = `[...document.querySelectorAll('.canvas-actions button, .canvas-quick-actions button')].filter(el => el.checkVisibility()).length`;
    assert.equal(await js(visibleControls), 14);
    assert.ok(await js(`document.querySelector('[data-tip-heading="项目历史"]')?.checkVisibility()`));
    const quickActionsCentered = `(() => {
      const canvas = document.querySelector('.canvas-wrap').getBoundingClientRect();
      const actions = document.querySelector('.canvas-quick-actions').getBoundingClientRect();
      const centerDifference = (actions.left + actions.right - canvas.left - canvas.right) / 2;
      return Math.abs(centerDifference) <= 1 && actions.height > 0 && Math.abs(canvas.bottom - actions.bottom - 10) <= 1;
    })()`;
    assert.ok(await js(quickActionsCentered), '画布底部快捷操作应沿画布居中');
    const tip = '.canvas-tool-tip[role="tooltip"]';
    async function waitTip(fragment) {
      for (let i = 0; i < 40; i++) {
        if (await js(`document.querySelector('${tip}')?.textContent.includes(${JSON.stringify(fragment)})`)) return;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      assert.fail('未显示工具提示：' + fragment);
    }
    assert.ok(await js(`[...document.querySelectorAll('.canvas-actions button, .canvas-quick-actions button')].every(el => el.dataset.tipHeading && el.getAttribute('aria-description'))`));
    const layoutPoint = await js(`(() => {const r=document.querySelector('.canvas-display-controls [data-action="arrange"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {type:'mouseMoved', ...layoutPoint});
    await waitTip('按依赖关系');
    if (screenshotDir) fs.writeFileSync(path.join(screenshotDir, 'canvas-tooltip.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {type:'mouseMoved', x:2, y:2});
    assert.equal(await js(`!!document.querySelector('${tip}')`), false);
    await js(`document.querySelector('.canvas-quick-actions [aria-label="添加节点"]').focus()`);
    await waitTip('打开节点菜单');
    assert.ok(await js(`document.querySelector('${tip}').getBoundingClientRect().bottom <= document.activeElement.getBoundingClientRect().top`));
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    assert.equal(await js(`!!document.querySelector('${tip}')`), false);
    const edgeCount = await js(`window.__codenodeStore.getState().edges.length`);
    await click(button('显示连线'));
    assert.equal(await js(`document.querySelector('[data-action=links]').getAttribute('aria-pressed')`), 'false');
    assert.equal(await js(`document.querySelectorAll('.react-flow__edge').length`), 0);
    assert.equal(await js(`window.__codenodeStore.getState().edges.length`), edgeCount);
    await click(button('显示连线'));
    assert.equal(await js(`document.querySelectorAll('.react-flow__edge').length`), edgeCount);

    await click(button('适应画布'));
    await new Promise(resolve => setTimeout(resolve, 160));
    const zoomLabel = `document.querySelector('.canvas-zoom-controls span').textContent`;
    const zoom = await js(zoomLabel);
    await click(button('放大画布'));
    // React Flow publishes the final viewport after its scroll-end debounce.
    await new Promise(resolve => setTimeout(resolve, 220));
    assert.ok(parseInt(await js(zoomLabel), 10) > parseInt(zoom, 10));
    assert.equal(await js(zoomLabel), await js(`Math.round(window.__codenodeUi.getState().viewport.zoom * 100) + '%'`));
    await click(button('小地图'));
    assert.equal(await js(`document.querySelectorAll('.canvas-minimap .react-flow__minimap-node').length`), 4);
    assert.equal(await js(`document.querySelector('[data-action=minimap]').getAttribute('aria-pressed')`), 'true');

    await click(button('拖动画布'));
    const pan = await js(`(() => {
      const rect = document.querySelector('.canvas-wrap').getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.bottom - 90),
        before: window.__codenodeUi.getState().viewport };
    })()`);
    win.webContents.sendInputEvent({type:'mouseDown',x:pan.x,y:pan.y,button:'left',clickCount:1});
    win.webContents.sendInputEvent({type:'mouseMove',x:pan.x+60,y:pan.y+15,button:'left'});
    win.webContents.sendInputEvent({type:'mouseUp',x:pan.x+60,y:pan.y+15,button:'left',clickCount:1});
    await new Promise(resolve => setTimeout(resolve, 220));
    assert.ok(await js(`window.__codenodeUi.getState().viewport.x > ${pan.before.x + 30}`), '手形工具应平移画布');
    assert.deepEqual(await js(`window.__codenodeStore.getState().nodes.find(node => node.id==='work').position`), moved);
    await click(button('选择工具'));
    assert.equal(await js(`document.querySelector('[aria-label="选择工具"]').getAttribute('aria-pressed')`), 'true');
    const readViewport = () => js('window.__codenodeUi.getState().viewport');
    const dispatchWheel = (deltaX, deltaY, ctrlKey = false) => js(`(() => {
      const pane = document.querySelector('.react-flow__pane');
      pane.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true, cancelable: true, clientX: ${pan.x}, clientY: ${pan.y},
        deltaX: ${deltaX}, deltaY: ${deltaY}, ctrlKey: ${ctrlKey}
      }));
    })()`);
    const beforeScroll = await readViewport();
    await dispatchWheel(42, -28);
    await new Promise(resolve => setTimeout(resolve, 220));
    const afterScroll = await readViewport();
    assert.ok(Math.abs(afterScroll.x - beforeScroll.x + 42) < 0.01);
    assert.ok(Math.abs(afterScroll.y - beforeScroll.y - 28) < 0.01);
    assert.equal(afterScroll.zoom, beforeScroll.zoom);
    assert.deepEqual(await js(`window.__codenodeStore.getState().nodes.find(node => node.id==='work').position`), moved);
    await dispatchWheel(0, 8, true);
    await new Promise(resolve => setTimeout(resolve, 220));
    assert.ok((await readViewport()).zoom < afterScroll.zoom, '触控板捏合应缩小画布');
    await click(button('吸附网格'));
    assert.equal(await js(`document.querySelector('[aria-label="吸附网格"]').getAttribute('aria-pressed')`), 'true');
    await click(button('适应画布'));

    await click(button('添加节点'));
    assert.equal(await js(`document.activeElement.matches('.add-menu-item')`), true);
    assert.deepEqual(await js(`[...document.querySelectorAll('.add-menu-label')].map(el => el.textContent)`),
      ['任务', '工具调用', '子代理任务', '文件素材', '图片', '数据对象', '起点', '终点', '分组', '草图']);
    assert.equal(await js(`new Set([...document.querySelectorAll('.add-menu-item svg path')].map(el => el.getAttribute('d'))).size`), 10);
    assert.equal(await js(`document.querySelector('#canvas-add-menu').getBoundingClientRect().bottom < document.querySelector('.canvas-add-trigger').getBoundingClientRect().top`), true);
    if (screenshotDir) {
      await new Promise(resolve => setTimeout(resolve, 180));
      const bounds = await js(`(() => {
        const {x,y,width,height} = document.querySelector('#canvas-add-menu').getBoundingClientRect();
        return {x:Math.floor(x),y:Math.floor(y),width:Math.ceil(width),height:Math.ceil(height)};
      })()`);
      fs.writeFileSync(path.join(screenshotDir, 'canvas-add.png'), (await win.webContents.capturePage(bounds)).toPNG());
    }
    await click('.add-menu-item:has(.add-menu-label)');
    assert.equal(await js(`!!document.querySelector('#canvas-add-menu')`), false);
    assert.equal(await js(`window.__codenodeStore.getState().nodes.length`), 5);
    await click(button('撤销'));
    assert.equal(await js(`window.__codenodeStore.getState().nodes.length`), 4);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', metaKey: true, shiftKey: true, cancelable: true }))`);
    assert.equal(await js(`window.__codenodeStore.getState().nodes.length`), 5);
    await click(button('撤销'));

    const merged = await js(`(async () => {
      const graph = window.__codenodeStore;
      const ui = window.__codenodeUi;
      const wait = () => new Promise(resolve => setTimeout(resolve, 90));
      const pick = (select, value) => {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const field = label => [...document.querySelectorAll('.inspector-field label')]
        .find(el => el.firstChild?.textContent.trim() === label)?.querySelector('select');
      graph.getState().updateNodeData('work', { status: 'pending' });
      graph.getState().setSelectedIds(['work']);
      ui.getState().setSideTab('node');
      await wait();
      pick(field('执行方式'), 'stage');
      await wait();
      pick(field('流程标记'), 'end');
      await wait();
      const task = graph.getState().nodes.find(node => node.id === 'work');
      const connected = graph.getState().edges.filter(edge => edge.target === task.id || edge.source === task.id).length;
      document.querySelector('.canvas-add-trigger').click();
      await wait();
      document.querySelector('.add-menu-item[data-node-type=file]').click();
      await wait();
      const materialId = graph.getState().selectedId;
      const chooser = document.querySelector('.side-panel input[type=file]');
      const image = new DataTransfer();
      const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCj8AAAAASUVORK5CYII='), c => c.charCodeAt(0));
      image.items.add(new File([bytes], 'example.png', { type: 'image/png' }));
      chooser.files = image.files;
      chooser.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 20 && graph.getState().nodes.find(node => node.id === materialId)?.type !== 'image'; i++) await wait();
      const material = graph.getState().nodes.find(node => node.id === materialId);
      const preview = await new Promise(resolve => setTimeout(() => resolve(!!document.querySelector('.wf-image-node img')), 90));
      graph.getState().setSelectedIds(['work', materialId]);
      document.querySelector('.canvas-add-trigger').click();
      await wait();
      const groupButton = [...document.querySelectorAll('.add-menu-item')].find(el => el.querySelector('.add-menu-label')?.textContent === '将所选节点编组');
      const groupIcon = !!groupButton?.querySelector('svg');
      groupButton?.click();
      await wait();
      const group = graph.getState().nodes.find(node => node.id === graph.getState().selectedId);
      const memberCount = graph.getState().nodes.filter(node => node.data.parentId === group.id).length;
      graph.getState().undo();
      graph.getState().deleteNodes([materialId]);
      graph.getState().changeNodeMode('work', 'task');
      graph.getState().updateNodeData('work', { status: 'running', boundary: undefined });
      ui.getState().setSideTab('agent');
      return { mode: task.type, boundary: task.data.boundary, connected, material: material.type, preview, groupIcon, memberCount };
    })()`);
    assert.deepEqual(merged, { mode: 'stage', boundary: 'end', connected: 2, material: 'image', preview: true, groupIcon: true, memberCount: 2 });

    await js(`window.__codenodeUi.setState({navigationOpen:true})`);
    await click('.project-row-menu summary');
    assert.deepEqual(await js(`[...document.querySelectorAll('.project-row-menu[open] button')].map(b=>b.textContent)`),
      ['置顶','重命名','代码方案','从侧栏移除']);
    for (const tab of ['terminal','checkpoints']) {
      const action = Menu.getApplicationMenu().getMenuItemById(tab);
      action.click(action, win);
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(await js(`document.querySelector('.dock-tabs .active')?.textContent`), tab === 'terminal' ? '终端' : '画布快照');
      await click('.dock-close');
    }
    await click('.activity-bar [aria-label="文件"]');
    assert.equal(await js(`window.__codenodeUi.getState().sideTab`), 'project');
    await js(`window.__codenodeUi.getState().setSideTab('agent')`);
    await new Promise(resolve => setTimeout(resolve, 450));
    if (screenshotDir) {
      fs.writeFileSync(path.join(screenshotDir, 'canvas-desktop.png'), (await win.webContents.capturePage()).toPNG());
    }

    if (!await js('window.__codenodeUi.getState().conversationOpen')) await click('.conversation-toggle');
    assert.ok(await js(quickActionsCentered), '展开对话栏后，快捷操作仍应沿画布居中');
    await click('.conversation-toggle');
    win.setSize(720, 700);
    await new Promise(resolve => setTimeout(resolve, 480));
    assert.equal(await js(visibleControls), 14);
    assert.ok(await js(`document.querySelector('[data-tip-heading="项目历史"]')?.checkVisibility()`));
    assert.ok(await js(quickActionsCentered), '窄窗口中，快捷操作仍应沿画布居中');
    const compact = await js(`(() => {
      const canvas = document.querySelector('.canvas-wrap').getBoundingClientRect();
      const strip = document.querySelector('.canvas-view-strip').getBoundingClientRect();
      const buttons = [...document.querySelectorAll('.canvas-display-controls button')];
      return {
        anchored: Math.abs(canvas.right - strip.right - 12) <= 1 && Math.abs(canvas.top + 12 - strip.top) <= 1,
        actions: buttons.map(button => button.dataset.action),
        interactive: buttons.every(button => {
          const rect = button.getBoundingClientRect();
          return rect.left >= canvas.left && rect.right <= canvas.right && rect.bottom <= canvas.bottom &&
            button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
        }),
      };
    })()`);
    assert.deepEqual(compact, { anchored: true, actions: ['arrange', 'links', 'snap', 'minimap'], interactive: true });
    assert.equal(await js(zoomLabel), await js(`[...document.querySelectorAll('.status-bar span')].find(span => span.textContent.startsWith('缩放 ')).textContent.slice(3)`));
    if (screenshotDir) {
      await new Promise(resolve => setTimeout(resolve, 120));
      fs.writeFileSync(path.join(screenshotDir, 'canvas-compact.png'), (await win.webContents.capturePage()).toPNG());
    }
    const layoutChecks = await js(`(() => {
      const store = window.__codenodeStore, graph = store.getState(), ui = window.__codenodeUi.getState();
      ui.updatePreferences({ visibleActions: ['layout', 'arrange'] });
      const migrated = window.__codenodeUi.getState().preferences.visibleActions;
      const fixture = ['root','left','right'].map(id => ({id,type:'task',position:{x:0,y:0},data:{label:id}}));
      const edges = ['left','right'].map(id => ({id,source:'root',target:id}));
      const positions = () => store.getState().nodes.map(n => n.position);
      graph.load(fixture,edges);
      document.querySelector('.canvas-display-controls [data-action=arrange]').click();
      const fromToolbar = positions();
      const fromKeys = ['l','a'].map(key => {
        graph.load(fixture,edges);
        window.dispatchEvent(new KeyboardEvent('keydown',{key,metaKey:true,shiftKey:key==='a',bubbles:true,cancelable:true}));
        return positions();
      });
      return { migrated, fromToolbar, fromKeys };
    })()`);
    assert.deepEqual(layoutChecks.migrated, ['arrange']);
    assert.notEqual(layoutChecks.fromToolbar[1].y, layoutChecks.fromToolbar[2].y);
    for (const result of layoutChecks.fromKeys) assert.deepEqual(result, layoutChecks.fromToolbar);
    await js(`window.__codenodeStore.getState().clear()`);
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.equal(await js(`!!document.querySelector('.canvas-welcome, .canvas-tutorial-hint')`), false);
    if (screenshotDir) fs.writeFileSync(path.join(screenshotDir, 'canvas-first-task.png'), (await win.webContents.capturePage()).toPNG());
    await click(button('添加节点'));
    await click('.add-menu-item[data-node-type="task"]');
    assert.equal(await js(`window.__codenodeStore.getState().nodes[0].type`), 'task');
    assert.equal(await js(`!!document.querySelector('.canvas-welcome')`), false);

    for (const type of ['stage', 'tool', 'image', 'object', 'scope', 'start', 'end']) {
      await click(button('添加节点'));
      const item = `.add-menu-item[data-node-type="${type}"]`;
      await click(item);
      assert.equal(await js(`window.__codenodeStore.getState().nodes.find(n => n.id === window.__codenodeStore.getState().selectedId)?.type`), type);
      assert.equal(await js(`!!document.querySelector('#canvas-add-menu')`), false);
    }
    assert.ok(await js(`window.__codenodeStore.getState().nodes.every(node =>
      [...document.querySelectorAll('.wf-node-caption')].some(caption => caption.dataset.captionFor === node.id &&
        caption.querySelector('strong')?.textContent && caption.querySelector('.wf-caption-name')?.textContent))`));
    const boundaryHandles = type => js(`[...document.querySelectorAll('.react-flow__node-${type} .wf-handle')].map(el => el.classList.contains('source') ? 'source' : 'target')`);
    assert.deepEqual(await boundaryHandles('start'), ['source']);
    assert.deepEqual(await boundaryHandles('end'), ['target']);
    assert.deepEqual(rendererErrors, []);
    console.log('WORKFLOW CANVAS UI: PASS (glass material, high contrast, raster interactions, view and quick controls, keyboard redo, compact actions, renderer errors)');
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
app.on('quit', () => {
  if (path.dirname(project) !== os.tmpdir() || !path.basename(project).startsWith('codenode-workflow-canvas-')) return;
  try { fs.rmSync(project, { recursive: true, force: true }); } catch {}
});
