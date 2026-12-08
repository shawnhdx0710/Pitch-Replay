import { icon } from './icons.js';
import { ClipData } from './clip-data.js';
import { drawPitch } from './pitch.js';
import { ShoulderBallTrack } from './shoulder-ball.js';
import { drawShoulder } from './shoulder.js';
import { groundedPlayerPose } from './grounded-pose.js';
import { JOINTS, inspectPose, estimatedMetrics } from './pose-mechanics.js';
import { ShoulderCameraTrack } from './shoulder-camera.js';

const el = id => document.getElementById(id);
const colors = {home:'#80c8f4', away:'#f49072', selected:'#d8fa69'};
const state = {
  catalog:null, clip:null, data:null, controller:null, frame:0, selectedId:null,
  comparisonId:null, view:'top', playing:false, rate:1, loop:null,
  trails:false, lastTime:null, points:[], miniPoints:[], waiting:false, poseRequest:null,
  poseError:null, eventKey:null, graphKey:null
};
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
const byId = id => state.clip.players.find(p=>p.id===id);
const teamName = id => id===state.clip.homeId ? state.clip.home : state.clip.away;
const pad = n => String(n).padStart(2,'0');
const clock = seconds => Math.floor(seconds/60)+':'+pad(Math.floor(seconds%60));
const fps = () => state.data?.fps || state.catalog.fps;
const durationSeconds = clip => clip.count / (clip.fps || state.catalog.fps);
let toastTimer;
function toast(message) {
  el('toast').textContent=message;
  el('toast').hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{el('toast').hidden=true;},2200);
}
function element(tag,txt,cls) {
  const node=document.createElement(tag);
  if(txt!==null) node.textContent=txt;
  if(cls) node.className=cls;
  return node;
}
function stageMessage(message,retry) {
  const stage=el('stage-state');
  stage.hidden=!message;
  stage.replaceChildren();
  if(!message) return;
  stage.append(document.createTextNode(message));
  if(retry) {
    const button=element('button','Retry','outline');
    button.onclick=retry;stage.append(button);
  }
}
function dateOf(c) {
  const date=new Date(String(c.date).slice(0,10)+'T12:00:00Z');
  return isNaN(date)?'':date.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
}
function selectOptions(select,compare=false) {
  select.replaceChildren();
  if(compare) select.add(new Option('Choose a second player',''));
  const clip=state.clip;
  for(const team of [clip.homeId,clip.awayId]) {
    const group=element('optgroup',null);group.label=teamName(team);
    for(const p of clip.players.filter(p=>p.teamId===team).sort((a,b)=>a.number-b.number)) {
      if(compare && p.id===state.selectedId) continue;
      group.append(new Option((compare?'#'+p.number+' · ':'')+p.name,String(p.id)));
    }
    select.append(group);
  }
}
function follow(id) {
  const p=byId(id);if(!p)return;
  if(id===state.comparisonId) state.comparisonId=state.selectedId;
  state.selectedId=id;
  el('player').value=String(id);
  el('number').textContent=p.number;
  el('shirt').style.setProperty('--kit',p.teamId===state.clip.homeId?colors.home:colors.away);
  el('player-team').textContent=[teamName(p.teamId),p.role].filter(Boolean).join(' · ');
  selectOptions(el('compare'),true);el('compare').value=state.comparisonId??'';
  state.graphKey=null;render();
}
function setControls(enabled) {
  for(const id of ['top','shoulder','trails','seek','play','prev','next','rate','loop','player','compare','joint-select','all-events','share'])
    el(id).disabled=!enabled;
}
async function loadClip(clip,options={}) {
  state.controller?.abort();
  state.cameraTrack=null;state.ballTrack=null;
  const controller=new AbortController();state.controller=controller;
  setPlaying(false);state.data=null;state.clip=clip;state.poseRequest=null;
  state.poseError=null;state.waiting=false;state.prefetch=null;state.loop=null;state.graphKey=null;state.eventKey=null;
  state.selectedId=clip.featuredId;state.comparisonId=null;
  el('loop').setAttribute('aria-pressed','false');
  setControls(false);updatePoseInspector(null, 'Loading match tracking…');stageMessage('Loading match tracking…');
  el('fixture').replaceChildren(document.createTextNode(clip.home+' '),element('small','vs'),document.createTextNode(' '+clip.away));
  el('competition').textContent=clip.competition||'A-League Men';
  el('match-meta').textContent=[dateOf(clip),clip.venue,durationSeconds(clip)+'-second clip'].filter(Boolean).join('  ·  ');
  el('half').textContent=clip.period+'H';
  el('home-code').textContent=clip.homeCode;el('away-code').textContent=clip.awayCode;
  el('eventstrip').replaceChildren();el('minimap').hidden=true;
  try {
    const data=await ClipData.load(clip,controller.signal);
    if(controller!==state.controller)return;
    state.data=data;
    const requested=Number(options.frame);
    const frame=options.frame!=null && Number.isFinite(requested)?requested:(clip.landingFrame??0);
    state.frame=clamp(Math.round(frame),0,clip.count-1);
    const requestedPlayer=byId(Number(options.player));
    const selected=requestedPlayer||byId(clip.featuredId);
    const paired=byId(Number(options.compare));
    if(paired && paired.id!==selected.id)state.comparisonId=paired.id;
    el('seek').max=clip.count-1;el('duration').textContent=clock(durationSeconds(clip));
    el('coverage-total').textContent='/ '+(clip.coverageTotal??clip.jointNames.filter(name=>name!=='headCenter').length);
    el('event-count').textContent=clip.events.length;
    el('ticks').replaceChildren();
    let prev=-1;
    for(const event of clip.events) {
      const percent=100*event.frame/(clip.count-1);
      if(percent-prev<1)continue;
      const b=element('b',null);b.style.left=percent+'%';el('ticks').append(b);prev=percent;
    }
    selectOptions(el('player'));stageMessage('');
    setControls(true);state.view=options.view==='top'?'top':'shoulder';
    follow(selected.id);setView(state.view);
  } catch(error) {
    if(controller.signal.aborted)return;
    updatePoseInspector(null, 'Match tracking unavailable.');
    stageMessage('Match tracking could not load.',()=>loadClip(clip,options));console.error(error);
  }
}
function setView(view) {
  state.view=view;state.waiting=false;state.poseError=null;
  state.lastTime=null;
  el('top').setAttribute('aria-pressed',String(view==='top'));
  el('shoulder').setAttribute('aria-pressed',String(view==='shoulder'));
  el('minimap').hidden=view!=='shoulder';
  el('scene').setAttribute('aria-label',view==='top'?'Top View. Click a player to follow them.':'3D shoulder view of the selected player. Select another player from the inspector or inset.');
  render();
}
function setPlaying(play) {
  state.playing=play;state.lastTime=null;
  const text=play?'Pause':'Play';el('play').setAttribute('aria-label',text);el('play').title=text+' (Space)';
  el('play').innerHTML=icon(play?'pause':'play');
  if(play)requestAnimation();
}
function togglePlay() {
  if(!state.data)return;
  if(!state.playing) {
    if(state.loop && (state.frame<state.loop[0] || state.frame>=state.loop[1]))state.frame=state.loop[0];
    else if(state.frame>=state.clip.count-1)state.frame=0;
  }
  setPlaying(!state.playing);render();
}
function clearLoop() {
  state.loop=null;el('loop').setAttribute('aria-pressed','false');
  el('loop').title='Repeat five seconds around this frame';
}
function seek(frame) {
  if(!state.data)return;
  setPlaying(false);state.frame=clamp(Math.round(frame),0,state.clip.count-1);
  if(state.loop&&(state.frame<state.loop[0]||state.frame>state.loop[1]))clearLoop();
  render();
}
function toggleLoop() {
  if(!state.data)return;
  if(state.loop){clearLoop();return;}
  const length=5*fps();
  const start=clamp(Math.round(state.frame-length/2),0,state.clip.count-1-length);
  state.loop=[start,start+length];el('loop').setAttribute('aria-pressed','true');
  el('loop').title='Repeat '+clock(start/fps())+' to '+clock((start+length)/fps());
  toast(el('loop').title);
}
let animationId=0;
function requestAnimation() {
  if(!animationId)animationId=requestAnimationFrame(tick);
}
function tick(now) {
  animationId=0;
  if(!state.playing || !state.data)return;
  if(!state.waiting && state.lastTime!==null) {
    state.frame+=Math.max(0,now-state.lastTime)/1000*fps()*state.rate;
    if(state.loop && state.frame>=state.loop[1])state.frame=state.loop[0]+(state.frame-state.loop[0])%(state.loop[1]-state.loop[0]);
    if(state.frame>=state.clip.count-1){state.frame=state.clip.count-1;setPlaying(false);}
  }
  state.lastTime=now;render();
  if(state.playing)requestAnimation();
}
function sizeCanvas(canvas) {
  const rect=canvas.getBoundingClientRect();
  const scale=Math.min(window.devicePixelRatio||1,2);
  const width=Math.max(1,Math.round(rect.width*scale)), height=Math.max(1,Math.round(rect.height*scale));
  if(canvas.width!==width || canvas.height!==height){canvas.width=width;canvas.height=height;}
}
function buffer(start, end) {
  const source=state.data;
  const key=source.poseChunks(start,end).join(':');
  const blocking=state.view==='shoulder';
  state.waiting=blocking;
  if(state.poseError===key){
    if(blocking && !el('stage-state').querySelector('button'))
      stageMessage('Player poses could not load.',retryPoses);
    return;
  }
  if(blocking && (el('stage-state').hidden || el('stage-state').querySelector('button')))
    stageMessage('Loading player poses…');
  if(state.poseRequest===key)return;
  state.poseRequest=key;state.poseError=null;
  source.ensurePoses(start,end).then(()=>{
    if(source!==state.data || state.poseRequest!==key)return;
    state.poseRequest=null;
    if(state.waiting)state.lastTime=null;
    state.waiting=false;render();
  }).catch(error=>{
    if(source!==state.data || state.poseRequest!==key)return;
    state.poseRequest=null;state.poseError=key;
    if(state.view==='shoulder')setPlaying(false);
    console.error(error);render();
  });
}
function retryPoses() {
  state.poseError=null;render();
}

const mechanicsFields = [
  ['leftKnee','mech-left-knee',0], ['rightKnee','mech-right-knee',0],
  ['stanceWidth','mech-stance',2], ['hipHeight','mech-hip',2],
  ['orientation','mech-orientation',0], ['trunkLean','mech-lean',0]
];

function setText(id,text) {
  const node=el(id);
  if(node.textContent!==text)node.textContent=text;
}

function formatMeasurement(value,places,estimated=false) {
  if(!Number.isFinite(value))return '—';
  // Suppress negative zero when a pitch coordinate rounds to zero.
  const rounded=Number(value.toFixed(places));
  return (estimated?'≈':'')+rounded.toFixed(places);
}

function updatePoseInspector(sample,status='') {
  const joint=el('joint-select').value;
  let measures,estimated;
  if(sample?.ready){
    const player=sample.players.find(p=>p.id===state.selectedId);
    const get=groundedPlayerPose(sample.pose,player.index);
    measures=inspectPose(get,joint,sample.ball);
    estimated=estimatedMetrics(name=>sample.supported(player.index,name),joint);
    if(!measures.point)status='This joint is unavailable in this frame.';
  }
  const point=measures?.point;
  for(const [i,id] of ['joint-x','joint-y','joint-z'].entries())
    setText(id,formatMeasurement(point?.[i],2));
  setText('joint-quality',point && estimated.point?'≈ Reconstructed':'');
  setText('joint-angle',formatMeasurement(measures?.angle,0,estimated?.angle));
  for(const [key,id,places] of mechanicsFields)
    setText(id,formatMeasurement(measures?.[key],places,estimated?.[key]));
  setText('pose-status',status);
  el('pose-status').hidden=!status;
  el('pose-retry').hidden=!(state.view==='top' && !sample?.ready && state.poseError);
  return point;
}

function chart(index,frame) {
  // Draw in clip time so seeking directly to a frame yields the same graph as playing to it.
  const key=[state.selectedId,Math.floor(frame/3),el('speed-chart').width].join(':');
  if(state.graphKey===key)return;state.graphKey=key;
  const canvas=el('speed-chart'), ctx=canvas.getContext('2d'),W=canvas.width,H=canvas.height;
  ctx.clearRect(0,0,W,H);ctx.strokeStyle='#37413e';ctx.lineWidth=1;
  for(const f of [.2,.55,.9]){ctx.beginPath();ctx.moveTo(0,H*f);ctx.lineTo(W,H*f);ctx.stroke();}
  const start=Math.max(0,frame-10*fps()), n=55;
  const samples=Array.from({length:n},(_,i)=>state.data.speed(index,start+(frame-start)*i/(n-1)));
  const max=Math.max(18,...samples)*1.08;
  const points=samples.map((v,i)=>[i*W/(n-1),H*.94-v/max*H*.88]);
  ctx.beginPath();ctx.moveTo(...points[0]);for(const p of points)ctx.lineTo(...p);
  ctx.strokeStyle=colors.selected;ctx.lineWidth=2.1*W/Math.max(1,canvas.clientWidth);ctx.stroke();
  ctx.lineTo(W,H);ctx.lineTo(0,H);ctx.closePath();const gradient=ctx.createLinearGradient(0,0,0,H);
  gradient.addColorStop(0,'#bedf642e');gradient.addColorStop(1,'#bedf6404');ctx.fillStyle=gradient;ctx.fill();
}
function stats(sample) {
  const p=sample.players.find(p=>p.id===state.selectedId);if(!p)return;
  const opponent=Math.min(...sample.players.filter(q=>q.teamId!==p.teamId).map(q=>Math.hypot(q.x-p.x,q.y-p.y)));
  const pair=sample.players.find(q=>q.id===state.comparisonId);
  el('speed').textContent=state.data.speed(p.index,state.frame).toFixed(1);
  el('balldist').textContent=Math.hypot(p.x-sample.ball.x,p.y-sample.ball.y).toFixed(1);
  el('opponent').textContent=opponent.toFixed(1);
  el('coverage').textContent=p.coverage;
  el('gap').textContent=pair?Math.hypot(p.x-pair.x,p.y-pair.y).toFixed(1)+' m':'—';
  if(el('inspect-tracking').checked)chart(p.index,state.frame);
}
function render() {
  if(!state.data)return;
  const sample=state.data.sample(state.frame), c=state.clip;
  const scene={...sample,frame:state.frame,clip:c,colors,selectedId:state.selectedId,comparisonId:state.comparisonId,showTrails:state.trails,trails:state.trails?state.data.trails(state.frame):new Map()};
  const inspecting=el('inspect-pose').checked;
  if(state.view==='top' && inspecting && !sample.ready)buffer(state.frame,state.frame);
  if(inspecting)scene.highlightPoint=updatePoseInspector(sample,
    sample.ready?'':state.poseError?'Player poses could not load.':'Loading player poses…');
  if(state.view==='top'){
    if(!el('stage-state').hidden)stageMessage('');state.waiting=false;state.points=drawPitch(el('scene'),scene);
  }else{
    if(!state.ballTrack)state.ballTrack=new ShoulderBallTrack(state.data);
    const start=state.ballTrack.firstPoseFrame(state.frame,state.trails);
    if(state.data.posesReady(start,state.frame)){
      state.waiting=false;
      if(!el('stage-state').hidden)stageMessage('');
      const index=scene.players.findIndex(p=>p.id===state.selectedId);
      if(!state.cameraTrack || state.cameraTrack.playerIndex!==index){
        state.cameraTrack=new ShoulderCameraTrack(state.data,index);
      }
      scene.camera=state.cameraTrack.at(state.frame);
      scene.displayBall=state.ballTrack.at(state.frame);
      scene.ballTrail=state.trails?state.ballTrack.trailAt(state.frame):[];
      drawShoulder(el('scene'),scene);
      const chunk=Math.floor(state.frame/c.chunkFrames);
      const nextChunk=chunk+1;
      if(state.playing && nextChunk*c.chunkFrames<c.count && nextChunk*c.chunkFrames-state.frame<2*fps() && state.prefetch!==nextChunk){
        state.prefetch=nextChunk;
        state.data.loadChunk(nextChunk).catch(()=>{}); // A required chunk still gets its normal retry on arrival.
      }
    }
    else buffer(start,state.frame);
    sizeCanvas(el('minimap'));state.miniPoints=drawPitch(el('minimap'),scene,{mini:true});
  }
  const index=Math.round(state.frame);
  el('seek').value=index;el('seek').style.setProperty('--progress',100*index/(c.count-1)+'%');
  el('elapsed').textContent=clock(index/fps())+'.'+pad(Math.round((index%fps())*100/fps()));
  el('clock').textContent=clock(c.startSeconds+state.frame/fps());
  stats(sample);updateEventStrip();
}
function eventCard(event,style) {
  const button=element('button',null,style), player=byId(event.playerId);
  const copy=element('span',null,'event-copy');
  copy.append(element('strong',event.label),element('small',[player?.name,event.teamId?teamName(event.teamId):''].filter(Boolean).join(' · ')));
  button.append(element('span',clock(event.frame/fps()),'event-time'),copy);
  button.classList.toggle('active',Math.abs(event.frame-state.frame)<1);
  button.onclick=()=>{if(el('dialog').open)el('dialog').close();seek(event.frame);};
  return button;
}
function updateEventStrip() {
  const all=state.clip.events;
  const sorted=[...all].sort((a,b)=>Math.abs(a.frame-state.frame)-Math.abs(b.frame-state.frame));
  const nearest=sorted.slice(0,3).sort((a,b)=>a.frame-b.frame);
  const key=nearest.map(e=>[e.frame,e.label,Math.abs(e.frame-state.frame)<1].join('/')).join('|');
  if(key===state.eventKey)return;state.eventKey=key;
  el('eventstrip').replaceChildren(...nearest.map(event=>eventCard(event,'event-card')));
  if(!nearest.length)el('eventstrip').textContent='No recorded events in this clip.';
}
function modal(title,body) {
  el('dialog-title').textContent=title;
  el('dialog-body').replaceChildren(...body);
  if(!el('dialog').open)el('dialog').showModal();
}
function library() {
  if(!state.catalog)return;
  modal('Clip library',state.catalog.clips.map(c=>{
    const button=element('button',null,'match-card');
    const featured=c.players.find(player=>player.id===c.featuredId);
    button.append(element('strong',featured.name+' in possession'),element('span',[c.home+' vs '+c.away,c.period+'H '+clock(c.startSeconds),durationSeconds(c)+' s'].join(' · ')));
    button.onclick=()=>{
      el('dialog').close();
      if(state.clip!==c)location.hash=new URLSearchParams({clip:c.id,view:state.view}).toString();
    };
    return button;
  }));
}
function eventBrowser() {
  if(!state.data)return;
  const filter=element('select',null,'dialog-filter');filter.setAttribute('aria-label','Filter event types');
  filter.add(new Option('All event types',''));
  for(const type of [...new Set(state.clip.events.map(e=>e.type))].sort())filter.add(new Option(type.replaceAll('_',' '),type));
  const list=element('div',null);
  const refresh=()=>list.replaceChildren(...state.clip.events.filter(e=>!filter.value||filter.value===e.type).map(e=>eventCard(e,'event-row')));
  filter.onchange=refresh;refresh();modal('Match events',[filter,list]);
}
function guide(){
  modal('Replay guide',[
    element('h3','Follow the action'),element('p','Click a numbered marker in Top View or choose a player in the inspector. Switch to Player Shoulder to see their posture and keep an overhead reference in the corner.'),
    element('h3','Inspect a joint'),element('p','Choose a joint in Pose analysis to mark its position in Player Shoulder. X and Y are pitch coordinates measured from the centre. Z is height above the pitch. A straight knee or elbow measures 180°. Switch to Tracking for speed history and player separation.'),
    element('h3','Playback'),element('p','Space plays or pauses. Left and right step one recorded frame. Press 1 for Top View and 2 for Player Shoulder. Use the speed menu for slow motion.'),
    element('h3','Review a moment'),element('p','Select an event to jump to its frame. Loop 5s repeats the five seconds around your playhead. Choose a second player to measure their separation. Share moment opens the same clip, view and players for another visitor.')
  ]);
}
function dataInfo(){
  const p=element('p','This showcase uses A-League tracking and body pose published by SkillCorner. Event times come from its Dynamic Events feed. ');
  const link=element('a','SkillCorner Open Data');link.href='https://github.com/SkillCorner/opendata';p.append(link);
  const src=element('p',null);const raw=element('a','Body Pose dataset and terms');raw.href='https://huggingface.co/datasets/SkillCorner/opendata-bodypose';src.append(raw);
  const credits=element('p','Match review and browser replay by Shawn Han, building on the CMU 15-112 Pitch Replay project. ');
  const font=element('a','Barlow font license');font.href='fonts/OFL.txt';credits.append(font);
  modal('Data & credits',[p,src,element('h3','How to read the inspector'),element('p','Ground speed uses the change in pitch position over nearby frames. Distances are measured horizontally in metres. Retained joints counts the source landmarks that passed the pose quality check for this player at the nearest recorded frame.'),element('p','Player Shoulder blends between recorded poses and fills missing joints for animation. Head direction is an estimate. The images contain no eye-gaze or communication measurements.'),credits]);
}
function pick(event,points){
  const rect=event.currentTarget.getBoundingClientRect();
  const x=event.clientX-rect.left,y=event.clientY-rect.top;
  const nearest=points.map(p=>({id:p.id,d:Math.hypot(p.x-x,p.y-y)})).sort((a,b)=>a.d-b.d)[0];
  if(nearest?.d<Math.min(22,Math.max(9,rect.width/45)))follow(nearest.id);
}
document.querySelectorAll('#library,#switch').forEach(b=>b.onclick=library);
el('workspace').onclick=()=>{el('main').scrollIntoView({block:'start'});};
el('help').onclick=guide;el('data-info').onclick=dataInfo;
el('all-events').onclick=eventBrowser;el('close').onclick=()=>el('dialog').close();
el('dialog').addEventListener('click',event=>{if(event.target===el('dialog')){const r=el('dialog').getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)el('dialog').close();}});
el('top').onclick=()=>setView('top');el('shoulder').onclick=()=>setView('shoulder');
el('scene').onclick=e=>{if(state.view==='top'&&state.data)pick(e,state.points);};
el('minimap').onclick=e=>pick(e,state.miniPoints);
const jointSelect=el('joint-select');
for(const joint of JOINTS)jointSelect.add(new Option(joint.label,joint.name));
jointSelect.value='lKnee';
function selectJoint() {
  const joint=JOINTS.find(item=>item.name===jointSelect.value);
  el('joint-angle').parentElement.title=joint.angleHint
    ? 'Included angle: '+joint.angleHint+'. A straight joint measures 180°.'
    : 'No primary joint angle is defined for this landmark.';
  render();
}
jointSelect.onchange=selectJoint;
selectJoint();
for(const id of ['inspect-pose','inspect-tracking'])el(id).onchange=()=>{
  if(el('inspect-tracking').checked){sizeCanvas(el('speed-chart'));state.graphKey=null;}
  render();
};
el('pose-retry').onclick=retryPoses;
el('player').onchange=()=>follow(Number(el('player').value));
el('compare').onchange=()=>{state.comparisonId=Number(el('compare').value)||null;render();};
el('seek').oninput=()=>seek(Number(el('seek').value));
el('play').onclick=togglePlay;el('prev').onclick=()=>seek(Math.round(state.frame)-1);el('next').onclick=()=>seek(Math.round(state.frame)+1);
el('rate').onchange=()=>{state.rate=Number(el('rate').value);state.lastTime=null;};
el('loop').onclick=toggleLoop;el('trails').onclick=()=>{state.trails=!state.trails;el('trails').setAttribute('aria-pressed',String(state.trails));render();};
el('share').onclick=async()=>{
  if(!state.data)return;
  const url=new URL(location.href);
  const settings=new URLSearchParams({clip:state.clip.id,frame:Math.round(state.frame),player:state.selectedId,compare:state.comparisonId||'',view:state.view});
  url.hash=settings.toString();
  try{await navigator.clipboard.writeText(url.href);toast('Link to this moment copied');}
  catch{const input=element('input',null,'dialog-filter');input.readOnly=true;input.value=url.href;input.setAttribute('aria-label','Link to this moment');modal('Share moment',[input]);input.select();}
};
document.addEventListener('keydown',e=>{
  if(!state.data||el('dialog').open||e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.target.matches('select,input,textarea')||(e.code==='Space'&&e.target.closest('button')))return;
  if(e.code==='Space'){e.preventDefault();togglePlay();}
  else if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();seek(Math.round(state.frame)+(e.key==='ArrowRight'?1:-1));}
  else if(e.key==='1'||e.key==='2')setView(e.key==='1'?'top':'shoulder');
  else if(e.key.toLowerCase()==='l')toggleLoop();
});
function openLinkedClip() {
  const params=new URLSearchParams(location.hash.slice(1));
  const requested=state.catalog.clips.find(c=>c.id===params.get('clip'));
  // Old links can point outside the showcase. Open the featured moment in that case.
  const options=params.has('clip') && !requested?{}:Object.fromEntries(params);
  return loadClip(requested||state.catalog.clips[0],options);
}
window.addEventListener('hashchange',()=>{
  if(!state.catalog)return;
  if(el('dialog').open)el('dialog').close();
  openLinkedClip();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)setPlaying(false);});
new ResizeObserver(()=>{sizeCanvas(el('scene'));sizeCanvas(el('speed-chart'));state.graphKey=null;render();}).observe(el('viewport'));
async function start(){
  setControls(false);
  try{
    const response=await fetch('data/catalog.json');
    if(!response.ok)throw Error('Catalog '+response.status);
    state.catalog=await response.json();
    for(const id of ['library','switch'])el(id).hidden=state.catalog.clips.length<2;
    await openLinkedClip();
  }catch(error){console.error(error);stageMessage('The match library could not load.',start);}
}
start();
