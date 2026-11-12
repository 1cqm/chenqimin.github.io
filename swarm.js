/* Independent implementation for Qimin Chen's portfolio.
 * Animates the actual DOM; never replaces React nodes or event handlers.
 * All running animations are cancellable and restore their original styles.
 */
(() => {
  'use strict';
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = t => 1 - (1 - clamp(t)) ** 3;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const colors = ['#55d6df', '#f5b548', '#ae96ff', '#86dfb2', '#f293b1', '#88bfff', '#e0d383', '#ffa876'];
  const names = ['Python', 'MySQL', 'Statistics', 'Visuals', 'Insights', 'Research', 'Modeling', 'Qimin'];
  const homeSelectors = [
    '.brand', '.topbar nav button', '.updated', '.menu-button',
    '.profile-name', '.role', '.profile-rail h1', '.profile-copy',
    '.skill-block>p', '.skill-block span', '.credibility>button',
    '.tabs-label', '.project-tabs>button', '.board-title>div', '.board-title>p',
    '.metric-row>button', '.dashboard-frame', '.board-foot>button', '.tech-row>span',
    '.panel-module', '.secondary-window-action', '.primary-cta',
    '.method-heading', '.method-flow>button', '.detail-heading', '.detail-launch-grid>button',
    'footer>span', 'footer>button'
  ].join(',');
  const dialogSelectors = [
    '.dialog-topbar>div', '.workspace-nav>button', '.step-header', '.step-story>section',
    '.step-story>aside', '.section-heading', '.step-metric-grid>article', '.quality-item',
    '.evidence-chart-card', '.step-navigation', '.dataset-identity', '.dataset-facts>p',
    '.hash-line', '.source-caveat', '.dataset-tabs', '.panel-heading', '.data-table-wrap',
    '.expanded-chart-heading', '.expanded-chart-stage', '.chart-provenance',
    '.chart-dialog-layout>aside', '.metric-dialog>*', '.about-dialog>*',
    '.workspace-code-toolbar', '.workspace-code>pre'
  ].join(',');
  let canvas, ctx, controls, root, scene = null, raf = 0, speed = 1, paused = false;
  let width = innerWidth, height = innerHeight, lastFrame = 0, sequence = 0;
  let previousDialog = null, previousKey = '', previousProject = '', previousMenu = false;
  let observer, scrollObserver, ready = false, sounds = false, audioContext;
  const revealedSections = new WeakSet();
  const telemetry = {runs: [], completed: 0, cancelled: 0, frameMax: 0};


  function sizeCanvas() {
    width = innerWidth; height = innerHeight;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }
  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom <= 0 || r.top >= height - 15 || r.right <= 0 || r.left >= width) return false;
    if (getComputedStyle(el).visibility === 'hidden' || getComputedStyle(el).display === 'none') return false;
    // Inner-scroll areas must also intersect their scrollport.
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowY)) {
        const pr = p.getBoundingClientRect();
        if (r.bottom <= pr.top || r.top >= pr.bottom) return false;
      }
    }
    return true;
  }
  function collect(scope, kind) {
    let candidates = $$(kind === 'home' || kind === 'section' || kind === 'project' ? homeSelectors : dialogSelectors, scope);
    if (kind === 'menu') candidates = $$('button', scope);
    if (!candidates.length) candidates = [...scope.children];
    candidates = candidates.filter(visible);
    return candidates.filter(el => !candidates.some(other => other !== el && other.contains(el)));
  }
  function tone(index) {
    if (!sounds || !audioContext || audioContext.state !== 'running') return;
    const time = audioContext.currentTime;
    const osc = audioContext.createOscillator(), gain = audioContext.createGain();
    osc.type = 'sine'; osc.frequency.value = [329.63, 369.99, 415.3, 493.88, 554.37][index % 5];
    gain.gain.setValueAtTime(.0001, time); gain.gain.exponentialRampToValueAtTime(.025, time + .009);
    gain.gain.exponentialRampToValueAtTime(.0001, time + .14);
    osc.connect(gain).connect(audioContext.destination); osc.start(time); osc.stop(time + .16);
  }
  function setIdle() {
    controls.dataset.state = 'idle';
    controls.dataset.completed = String(telemetry.completed);
    controls.dataset.cancelled = String(telemetry.cancelled);
    $('.swarm-label', controls).textContent = reduced.matches ? '已减少动态效果' : '光标协作';
    $('.swarm-pause', controls).textContent = '暂停';
  }
  function finish(cancelled = false) {
    cancelAnimationFrame(raf); raf = 0;
    if (scene) {
      for (const task of scene.tasks) task.animation?.cancel();
      for (const animation of scene.structural) animation.cancel();
      telemetry[cancelled ? 'cancelled' : 'completed']++;
      scene = null;
    }
    paused = false;
    ctx?.clearRect(0, 0, width, height);
    if (controls) setIdle();
    document.documentElement.classList.remove('swarm-boot');
  }
  function play(scope, kind = 'dialog') {
    finish(!!scene);
    if (!scope?.isConnected || reduced.matches) return;
    const elements = collect(scope, kind);
    if (!elements.length) return;
    const home = kind === 'home';
    const duration = home ? (width < 700 ? 6500 : 8200) : kind === 'section' ? 1700 : kind === 'menu' ? 1150 : 2250;
    const lead = home ? 850 : 90, tail = home ? 850 : 250;
    const agentCount = Math.min(width < 700 ? 5 : 8, Math.max(3, Math.ceil(elements.length / 3)));
    elements.sort((a, b) => {
      const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
      return Math.round(ar.top / 75) - Math.round(br.top / 75) || ar.left - br.left;
    });
    const work = duration - lead - tail;
    const waveCount = Math.ceil(elements.length / agentCount);
    const taskDuration = work / (waveCount * .76 + .24);
    const tasks = elements.map((el, index) => {
      const r = el.getBoundingClientRect();
      const text = el.matches('h1,h2,h3,p,.role,.profile-name,.board-title>div,.profile-copy');
      const media = el.matches('.dashboard-frame,.expanded-chart-stage,.evidence-chart-card');
      const start = lead + Math.floor(index / agentCount) * taskDuration * .76 + (index % agentCount) * 23;
      const task = {el, r, index, agent: index % agentCount, start, duration: taskDuration, text, media, sounded: false};
      task.animation = el.animate([
        {opacity:0, clipPath:'inset(0 100% 0 0)', offset:0},
        {opacity:0, clipPath:'inset(0 100% 0 0)', offset:.23},
        {opacity:1, clipPath:media ? 'inset(0 0 100% 0)' : 'inset(0 100% 0 0)', offset:.27, easing:text ? `steps(${Math.min(60, Math.max(12, el.textContent.length))},end)` : 'cubic-bezier(.2,.7,.2,1)'},
        {opacity:1, clipPath:'inset(0 0 0 0)', offset:.94},
        {opacity:1, clipPath:'inset(0 0 0 0)', offset:1}
      ], {duration:taskDuration, delay:start, fill:'both'});
      task.animation.pause(); task.animation.currentTime = 0;
      return task;
    });
    const structural = [];
    // Parent frames fade in first; child content is then independently built.
    if (home) for (const frame of $$('.topbar,.profile-rail,.project-board,.method-section,.case-detail', scope)) {
      if (!visible(frame)) continue;
      const animation = frame.animate([{opacity:0},{opacity:1}], {duration:650, delay:350, fill:'both'});
      animation.pause(); animation.currentTime = 0; structural.push(animation);
    }
    const agents = Array.from({length:agentCount}, (_, i) => ({
      x:width / 2 + Math.cos(i / agentCount * Math.PI * 2) * 70,
      y:height / 2 + Math.sin(i / agentCount * Math.PI * 2) * 50,
      color:colors[i], name:names[i], trail:[]
    }));
    scene = {id:++sequence, scope, kind, tasks, structural, agents, duration, elapsed:0};
    telemetry.runs.push({id:sequence, kind, tasks:tasks.length, duration});
    if (telemetry.runs.length > 40) telemetry.runs.shift();
    controls.dataset.state = 'playing';
    controls.dataset.scene = kind;
    controls.dataset.run = String(sequence);
    controls.dataset.tasks = String(tasks.length);
    $('.swarm-label', controls).textContent = ({home:'正在搭建首页', project:'正在切换项目', dialog:'正在展开窗口', section:'正在展开内容', menu:'正在展开导航'})[kind];
    document.documentElement.classList.remove('swarm-boot');
    lastFrame = performance.now();
    raf = requestAnimationFrame(tick);
  }
  function roundedBox(x, y, w, h, radius) {
    ctx.beginPath(); ctx.roundRect(x, y, Math.max(0,w), Math.max(0,h), radius);
  }
  function selection(task, progress, color) {
    const r = task.r, grow = ease(progress / .28);
    const w = r.width * grow, h = r.height * grow;
    const fade = progress > .85 ? (1-progress)/.15 : 1;
    ctx.save(); ctx.globalAlpha = fade;
    ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.fillStyle = color + '09'; ctx.fillRect(r.x,r.y,w,h); ctx.strokeRect(r.x,r.y,w,h);
    ctx.fillStyle = '#071b29';
    for (const [x,y] of [[r.x,r.y],[r.x+w,r.y],[r.x,r.y+h],[r.x+w,r.y+h]]) {
      ctx.fillRect(x-2.5,y-2.5,5,5); ctx.strokeRect(x-2.5,y-2.5,5,5);
    }
    ctx.globalAlpha = fade * .22; ctx.setLineDash([3,5]);
    ctx.beginPath(); ctx.moveTo(Math.max(12,r.x-65),r.y);ctx.lineTo(Math.min(width-12,r.right+65),r.y);
    ctx.moveTo(r.x,Math.max(12,r.y-42));ctx.lineTo(r.x,Math.min(height-12,r.bottom+42));ctx.stroke();ctx.setLineDash([]);
    ctx.globalAlpha = fade * .9;
    if (!task.text && r.width > 140 && r.y > 25) {
      const label = `${Math.round(w)} × ${Math.round(h)}`;
      ctx.font = '9px ui-monospace, monospace';
      const tw = ctx.measureText(label).width + 12;
      ctx.fillStyle = color; roundedBox(r.x, r.y-19,tw,15,3);ctx.fill();
      ctx.fillStyle = '#07131d';ctx.fillText(label,r.x+6,r.y-8);
    }
    ctx.restore();
  }
  function cursor(agent, opacity, textMode = false) {
    const {x,y,color,name} = agent;
    ctx.save();ctx.globalAlpha=opacity;
    if (agent.trail.length > 2) {
      ctx.strokeStyle=color;ctx.lineWidth=1.3;ctx.globalAlpha=opacity*.13;
      ctx.beginPath();agent.trail.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));ctx.stroke();ctx.globalAlpha=opacity;
    }
    ctx.translate(x,y);ctx.shadowColor='#0005';ctx.shadowBlur=6;
    ctx.fillStyle=color;ctx.strokeStyle='#f7ffff';ctx.lineWidth=1.2;
    if (textMode) {
      ctx.beginPath();ctx.moveTo(0,-8);ctx.lineTo(0,9);ctx.moveTo(-4,-8);ctx.lineTo(4,-8);ctx.moveTo(-4,9);ctx.lineTo(4,9);ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();
    } else {
      ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(3,20);ctx.lineTo(8,14);ctx.lineTo(15,13);ctx.closePath();ctx.fill();ctx.stroke();
    }
    ctx.shadowBlur=0;ctx.font='600 10px system-ui, sans-serif';
    const w = ctx.measureText(name).width+15;
    const labelX = x+w+22>width ? -w-6 : 13;
    roundedBox(labelX,19,w,20,5);ctx.fillStyle=color;ctx.fill();
    ctx.fillStyle='#061723';ctx.fillText(name,labelX+7,33);
    ctx.restore();
  }
  function tick(now) {
    const s = scene;
    if (!s) return;
    try {
      const dt = Math.min(now-lastFrame, 64); lastFrame = now;
      if (!paused) s.elapsed += dt * speed;
      if (!s.scope.isConnected) {finish(true);return;}
      telemetry.frameMax = Math.max(telemetry.frameMax, Math.round(dt));
      const t = s.elapsed;
      ctx.clearRect(0,0,width,height);
      for (const animation of s.structural) animation.currentTime=t;
      for (const task of s.tasks) {
        task.animation.currentTime=t;
        task.r=task.el.getBoundingClientRect();
        const p=(t-task.start)/task.duration;
        if (p >= 0 && p <= 1) {
          selection(task,p,colors[task.agent]);
          if (p>.3&&!task.sounded) {tone(task.index);task.sounded=true;}
        }
      }
      const home=s.kind==='home';
      if (home && t<1000) {
        const alpha=Math.min(t/220,(1000-t)/400);
        ctx.save();ctx.globalAlpha=clamp(alpha);
        ctx.fillStyle='#061722';roundedBox(width/2-135,height/2-43,270,86,12);ctx.fill();
        ctx.strokeStyle='#55d6df35';ctx.stroke();ctx.textAlign='center';
        ctx.font='600 22px ui-monospace, monospace';ctx.fillStyle='#e6f7f6';ctx.fillText('QIMIN CHEN',width/2,height/2-2);
        ctx.font='10px ui-monospace, monospace';ctx.fillStyle='#55d6df';ctx.fillText('D A T A   P O R T F O L I O',width/2,height/2+22);ctx.restore();
      }
      const outro=clamp((t-(s.duration-650))/650);
      s.agents.forEach((agent,i)=>{
        const tasks=s.tasks.filter(task=>task.agent===i);
        const active=tasks.find(task=>t>=task.start-220&&t<=task.start+task.duration);
        let tx,ty,textMode=false;
        if (active) {
          const r=active.r,p=clamp((t-active.start)/active.duration);
          if (p<.27) {const q=ease(p/.27);tx=r.x+r.width*q;ty=r.y+r.height*q;}
          else if (active.text) {
            const q=clamp((p-.27)/.67),lines=Math.max(1,Math.round(r.height/parseFloat(getComputedStyle(active.el).lineHeight||'30')))||1;
            tx=r.x+r.width*((q*lines)%1);ty=r.y+Math.min(lines-1,Math.floor(q*lines))*r.height/lines+14;textMode=true;
          } else {const q=ease((p-.27)/.67);tx=active.media?r.right:r.x+r.width*q;ty=active.media?r.y+r.height*q:r.bottom;}
        } else {
          const next=tasks.find(task=>t<task.start);
          if (next && t>750) {tx=next.r.x-20;ty=next.r.y+10;}
          else {
            const a=i/s.agents.length*Math.PI*2+t*.0008;
            const radius=home&&t<850?65:50;
            tx=width/2+Math.cos(a)*radius*(1-outro);ty=(home&&t<850?height/2:height-105)+Math.sin(a)*radius*.65*(1-outro);
          }
        }
        tx=clamp(tx,8,width-20);ty=clamp(ty,12,height-60);
        if (!paused) {
          const spring=1-Math.exp(-dt*.017*speed);
          agent.x+=(tx-agent.x)*spring;agent.y+=(ty-agent.y)*spring;
          agent.trail.push([agent.x,agent.y]);if(agent.trail.length>10)agent.trail.shift();
        }
        cursor(agent,clamp(t/180)*(1-outro),textMode);
      });
      $('.swarm-progress i',controls).style.width=`${clamp(t/s.duration)*100}%`;
      if (t>=s.duration) {finish();return;}
      raf=requestAnimationFrame(tick);
    } catch (error) {console.error('Cursor animation recovered:',error);finish(true);}
  }
  function dialogKey(dialog) {
    return [$('.dialog-topbar h1',dialog)?.textContent, $('.workspace-nav button.active',dialog)?.textContent,
      $('.step-header h2',dialog)?.textContent, $('.dataset-tabs button.active',dialog)?.textContent,
      $('.workspace-code-toolbar button.active',dialog)?.textContent].join('|');
  }
  function inspectNavigation() {
    if (!ready) return;
    const dialog=$('.dialog-window'), project=$('.project-tabs [aria-selected="true"]')?.textContent ?? '';
    const key=dialog?dialogKey(dialog):'';
    const menu=!!$('.topbar nav.open');
    if (dialog && (dialog!==previousDialog || key!==previousKey)) {
      const inner=dialog===previousDialog;
      const scope=inner?($('.workspace-main',dialog)||$('.dataset-panel',dialog)||dialog):dialog;
      previousDialog=dialog;previousKey=key;previousProject=project;previousMenu=menu;
      play(scope,'dialog');return;
    }
    if (!dialog && previousDialog) finish(true);
    if (!dialog && project!==previousProject) play($('.analysis-area'),'project');
    if (!dialog && menu && !previousMenu) play($('.topbar nav'),'menu');
    previousDialog=dialog;previousKey=key;previousProject=project;previousMenu=menu;
  }
  function replay() {
    const dialog=$('.dialog-window');
    if (dialog) play(dialog,'dialog');
    else {window.scrollTo({top:0,behavior:'instant'});play(root,'home');}
  }
  function init() {
    root=$('#root');
    if (!$('.portfolio-shell')) {setTimeout(init,60);return;}
    canvas=document.createElement('canvas');canvas.id='swarm-stage';canvas.setAttribute('aria-hidden','true');document.body.append(canvas);
    ctx=canvas.getContext('2d');
    controls=document.createElement('div');controls.id='swarm-controls';controls.dataset.state='idle';controls.setAttribute('aria-label','动画控制');
    controls.innerHTML='<span class="swarm-dot" aria-hidden="true"></span><span class="swarm-label">光标协作</span><span class="swarm-progress" aria-hidden="true"><i></i></span><button class="swarm-pause" type="button">暂停</button><select aria-label="动画速度"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.5">1.5×</option></select><button class="swarm-sound" type="button" aria-pressed="false">音效关</button><button class="swarm-skip" type="button">跳过</button><button class="swarm-replay" type="button">重播 ↗</button>';
    document.body.append(controls);sizeCanvas();
    $('.swarm-skip',controls).addEventListener('click',()=>finish(true));
    $('.swarm-replay',controls).addEventListener('click',replay);
    $('.swarm-pause',controls).addEventListener('click',()=>{paused=!paused;$('.swarm-pause',controls).textContent=paused?'继续':'暂停';controls.dataset.state=paused?'paused':'playing';});
    $('select',controls).addEventListener('change',event=>{speed=Number(event.target.value);});
    $('.swarm-sound',controls).addEventListener('click',async()=>{
      sounds=!sounds;
      if(sounds){try{audioContext??=new (window.AudioContext||window.webkitAudioContext)();await audioContext.resume();}catch{sounds=false;}}
      $('.swarm-sound',controls).textContent=sounds?'音效开':'音效关';$('.swarm-sound',controls).setAttribute('aria-pressed',String(sounds));
    });
    window.addEventListener('keydown',event=>{if(event.key==='Escape'&&scene){event.stopImmediatePropagation();event.preventDefault();finish(true);}},true);
    window.addEventListener('resize',()=>{finish(true);sizeCanvas();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)finish(true);});
    window.addEventListener('pagehide',()=>finish(true));
    window.addEventListener('pageshow',event=>{if(event.persisted)replay();});
    reduced.addEventListener('change',()=>finish(true));
    // Cancel before navigation: React can reuse nodes and the next scene must start cleanly.
    root.addEventListener('click',event=>{if(scene&&event.target.closest('button,a'))finish(true);},true);
    previousProject=$('.project-tabs [aria-selected="true"]')?.textContent??'';
    ready=true;
    observer=new MutationObserver(inspectNavigation);
    observer.observe(root,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['aria-selected','class']});
    scrollObserver=new IntersectionObserver(entries=>{
      for(const entry of entries)if(entry.isIntersecting&&!revealedSections.has(entry.target)&&!scene&&!$('.dialog-window')){
        revealedSections.add(entry.target);play(entry.target,'section');break;
      }
    },{threshold:.18});
    for(const section of $$('.method-section,.case-detail')){if(visible(section))revealedSections.add(section);scrollObserver.observe(section);}
    play(root,'home');
  }
  // Avoid late fonts moving the targets; loading never leaves the page hidden indefinitely.
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  Promise.race([document.fonts.ready,wait(1600)]).then(init).catch(()=>document.documentElement.classList.remove('swarm-boot'));
})();
