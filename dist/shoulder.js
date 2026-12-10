// All geometry is in pitch metres. The camera is the only step that converts it to pixels.
const UP = [0, 0, 1];
const TAU = 2 * Math.PI;
const NEAR = 0.18;
const SKIN = '#d4a685';
const HAIR = '#39332f';
const BOOT = '#252c31';
const CHALK = '#dbe5cb';
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const add = (a, b, t = 1) => [a[0] + t * b[0], a[1] + t * b[1], a[2] + t * b[2]];
const subtract = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mix = (a, b, t) => add(a, subtract(b, a), t);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
function unit(v, fallback) {
  const m = Math.hypot(...v);
  return m > 0.0001 ? [v[0]/m, v[1]/m, v[2]/m] : fallback;
}

function cameraFor(player, w, h) {
  const forward = [Math.cos(player.heading), Math.sin(player.heading), 0];
  const right = [forward[1], -forward[0], 0];
  const tilt = 0.205;
  const eye = add(add([player.x, player.y, 2.42], forward, -4.7), right, 0.79);
  const f = Math.min(h * 1.19, w * 0.94);
  const s = Math.sin(tilt), c = Math.cos(tilt);
  function camera(p) {
    const local = subtract(p, eye);
    const ahead = dot(local, forward);
    return [dot(local, right), ahead * s + local[2] * c, ahead * c - local[2] * s];
  }
  function project(p) {
    return [w / 2 + p[0] * f / p[2], h / 2 - p[1] * f / p[2]];
  }
  function screen(p) {
    const v = camera(p);
    return v[2] >= NEAR ? project(v) : null;
  }
  return { w, h, f, eye, right, forward, camera, project, screen, horizon: h / 2 - f * Math.tan(tilt) };
}

function intersectNear(a, b) {
  return mix(a, b, (NEAR - a[2]) / (b[2] - a[2]));
}
function clippedPolygon(cam, points) {
  const vertices = points.map(cam.camera);
  const visible = [];
  let prev = vertices[vertices.length - 1];
  for (const cur of vertices) {
    if ((cur[2] < NEAR) !== (prev[2] < NEAR)) visible.push(cam.project(intersectNear(prev, cur)));
    if (cur[2] >= NEAR) visible.push(cam.project(cur));
    prev = cur;
  }
  return visible;
}
function screenPolygon(ctx, pts, color) {
  if (pts.length < 3) return;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(...pts[0]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(...pts[i]);
  ctx.closePath();
  ctx.fill();
}
function surface(ctx, cam, points, color) {
  screenPolygon(ctx, clippedPolygon(cam, points), color);
}
function line(ctx, cam, points, color, width) {
  ctx.beginPath();
  let prev = cam.camera(points[0]);
  for (let i = 1; i < points.length; i++) {
    const cur = cam.camera(points[i]);
    if (prev[2] >= NEAR || cur[2] >= NEAR) {
      ctx.moveTo(...cam.project(prev[2] >= NEAR ? prev : intersectNear(prev, cur)));
      ctx.lineTo(...cam.project(cur[2] >= NEAR ? cur : intersectNear(prev, cur)));
    }
    prev = cur;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

const rect = (x1, y1, x2, y2, z = 0) => [[x1,y1,z],[x2,y1,z],[x2,y2,z],[x1,y2,z]];
function pitchMark(ctx, cam, a, b) {
  const unitSide = unit([b[1] - a[1], a[0] - b[0], 0], [0,1,0]);
  surface(ctx, cam, [add(a,unitSide,-0.067),add(a,unitSide,0.067),add(b,unitSide,0.067),add(b,unitSide,-0.067)], CHALK);
  line(ctx, cam, [a,b], '#dee9d299', Math.max(0.6, cam.h/850));
}
function markingArc(ctx, cam, x, y, r, start, end, segments) {
  const points = [];
  for (let i = 0; i <= segments; i++) {
    const a = start + (end-start)*i/segments;
    points.push([x+r*Math.cos(a),y+r*Math.sin(a),0]);
  }
  line(ctx, cam, points, CHALK, Math.max(1.3,cam.h/405));
}
function goal(ctx, cam, gx, sign) {
  const rear = gx + sign * 1.9;
  const width = Math.max(0.6, cam.h/850);
  for (let i = 0; i <= 14; i++) {
    const y = -3.66 + 7.32*i/14;
    line(ctx, cam, [[rear,y,0],[rear,y,2.05],[gx,y,2.44]], '#d1dac366', width);
  }
  for (let i = 1; i <= 4; i++) {
    const z = i * 2.05 / 4;
    line(ctx, cam, [[rear,-3.66,z],[rear,3.66,z]], '#d1dac366', width);
  }
  line(ctx, cam, [[gx,-3.66,0],[gx,-3.66,2.44],[gx,3.66,2.44],[gx,3.66,0]], '#f3f2dd', width*2.6);
}

// Seats use fixed world positions, so a pan across the stands never changes the crowd pattern.
const standSeats = new Map();
const seatColors = ['#334e53','#48646a','#737c72','#7b6e61','#899592','#557c89'];
function seatRows(l,w) {
  const key=l+','+w;
  if(standSeats.has(key)) return standSeats.get(key);
  const seats=seatColors.map(()=>[]);
  let seed=4263;
  function random() { seed=(Math.imul(1664525,seed)+1013904223)>>>0; return seed/4294967296; }
  for(let row=0;row<8;row++) {
    const out=8.3+row*1.37;
    const corners=rect(-l-out,-w-out,l+out,w+out,1.9+row*.70);
    for(let side=0;side<4;side++) {
      const a=corners[side], b=corners[(side+1)%4];
      const count=Math.round(Math.hypot(...subtract(b,a))/.91);
      for(let i=0;i<count;i++) {
        const t=(i+.5+.20*(row%2))/count;
        if((t*11)%1<.13||random()<.12) continue;
        seats[Math.floor(random()*seats.length)].push(mix(a,b,t));
      }
    }
  }
  standSeats.set(key,seats);
  return seats;
}
function paintSeats(ctx,cam,l,w) {
  seatRows(l,w).forEach((seats,group)=>{
    ctx.beginPath();
    for(const seat of seats) {
      const v=cam.camera(seat);
      if(v[2]<NEAR||Math.abs(v[0])>v[2]*.5*cam.w/cam.f) continue;
      const [x,y]=cam.project(v), size=cam.f/v[2];
      ctx.rect(x-.20*size,y-.28*size,.44*size,.30*size);
    }
    ctx.fillStyle=seatColors[group];ctx.fill();
  });
}
function drawStadium(ctx, cam, halfL, halfW) {
  const sky = ctx.createLinearGradient(0,0,0,Math.max(1,cam.horizon));
  sky.addColorStop(0,'#9fbdc5');
  sky.addColorStop(1,'#e4e9dc');
  ctx.fillStyle=sky; ctx.fillRect(0,0,cam.w,cam.h);
  ctx.fillStyle='#51705a'; ctx.fillRect(0,cam.horizon,cam.w,cam.h-cam.horizon);
  const ring = (out, z) => rect(-halfL-out,-halfW-out,halfL+out,halfW+out,z);
  const strips = [
    [6,0,'#203e40'],[6,1,'#334b4e'],[7,1.3,'#688680'],
    [8.8,2,'#405f61'],[11.7,3.6,'#44676b'],[12,3.7,'#85948d'],
    [12.2,3.85,'#304747'],[15,5.15,'#638084'],[17,6.25,'#567479'],
    [19,7.1,'#516c74'],[19.1,7.35,'#afbbb3'],[20.3,7.7,'#344b51']
  ];
  let prev = ring(strips[0][0],strips[0][1]);
  for (let i = 1; i < strips.length; i++) {
    const [out,z,color] = strips[i];
    const next = ring(out,z);
    for (let j = 0; j < 4; j++) {
      const k = (j+1)%4;
      surface(ctx, cam, [prev[j],prev[k],next[k],next[j]], color);
    }
    prev=next;
  }
  paintSeats(ctx,cam,halfL,halfW);
  // Thin, world-anchored rows and aisles keep the background steady during camera turns.
  const low=ring(7.5,1.45), high=ring(18.8,7.0);
  for (let j=0;j<4;j++) {
    const k=(j+1)%4;
    for (let row=1;row<10;row++) {
      line(ctx,cam,[mix(low[j],high[j],row/10),mix(low[k],high[k],row/10)],'#263f444f',Math.max(0.55,cam.h/840));
    }
    for (let aisle=1;aisle<11;aisle++) {
      const t=aisle/11, end=t+0.009;
      surface(ctx,cam,[mix(low[j],low[k],t),mix(low[j],low[k],end),
        mix(high[j],high[k],end),mix(high[j],high[k],t)],'#a4b3aaa6');
    }
  }
}

function drawGround(ctx, cam, length, width) {
  const l = length/2, w = width/2;
  drawStadium(ctx,cam,l,w);
  surface(ctx,cam,rect(-l-5.9,-w-5.9,l+5.9,w+5.9),'#457454');
  surface(ctx,cam,rect(-l,-w,l,w),'#498256');
  for(let i=0;i<16;i+=2) {
    surface(ctx,cam,rect(-l+i*length/16,-w,-l+(i+1)*length/16,w),'#528b5b');
  }
  const turfLight=ctx.createLinearGradient(0,cam.horizon,0,cam.h);
  turfLight.addColorStop(0,'rgba(192,213,178,.15)');
  turfLight.addColorStop(.44,'rgba(102,139,89,.03)');
  turfLight.addColorStop(1,'rgba(23,60,48,.17)');
  surface(ctx,cam,rect(-l,-w,l,w),turfLight);
  for (const x of [-l,0,l]) pitchMark(ctx,cam,[x,-w,0],[x,w,0]);
  for (const y of [-w,w]) pitchMark(ctx,cam,[-l,y,0],[l,y,0]);
  markingArc(ctx,cam,0,0,9.15,0,TAU,72);
  for(const sign of [-1,1]) {
    const gx=sign*l, spot=gx-sign*11;
    for(const [depth,hw] of [[16.5,20.16],[5.5,9.16]]) {
      const x=gx-sign*depth;
      pitchMark(ctx,cam,[gx,-hw,0],[x,-hw,0]);
      pitchMark(ctx,cam,[x,-hw,0],[x,hw,0]);
      pitchMark(ctx,cam,[x,hw,0],[gx,hw,0]);
    }
    const mid=sign===1?Math.PI:0, half=Math.acos(5.5/9.15);
    markingArc(ctx,cam,spot,0,9.15,mid-half,mid+half,24);
    surface(ctx,cam,rect(spot-0.10,-0.10,spot+0.10,0.10),CHALK);
    goal(ctx,cam,gx,sign);
  }
  surface(ctx,cam,rect(-0.10,-0.10,0.10,0.10),CHALK);
}

// A ring of vertices describes one cross-section. Joining successive rings makes
// sleeves, shorts and boots follow their actual joint-to-joint vectors.
const circles=new Map();
function circle(sides) {
  if(!circles.has(sides)) circles.set(sides,Array.from({length:sides},(_,j)=>{
    const a=(j+0.5)*TAU/sides;
    return [Math.cos(a),Math.sin(a)];
  }));
  return circles.get(sides);
}
const light=unit([-0.46,-0.38,0.80], UP);
const swatches=new Map();
function lit(color, normal) {
  if(!swatches.has(color)) {
    const rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
    const shades=Array.from({length:30},(_,i)=>{
      const v=0.61+i*0.0175;
      return 'rgb('+rgb.map(c=>Math.round(Math.min(255,c*v))).join(',')+')';
    });
    swatches.set(color,shades);
  }
  return swatches.get(color)[clamp(Math.round(10+19*dot(normal,light)),0,29)];
}
class Mesh {
  constructor(cam, sides) {
    this.cam=cam; this.sides=sides; this.faces=[];
  }
  face(points,color) {
    const a=points[0], b=points[1], c=points[2];
    const normal=cross(subtract(b,a),subtract(c,a));
    if(dot(normal,subtract(this.cam.eye,a))<=0) return;
    const cameraPoints=points.map(this.cam.camera);
    if(cameraPoints.every(p=>p[2]<NEAR)) return;
    const screen=cameraPoints.every(p=>p[2]>=NEAR)?cameraPoints.map(this.cam.project):clippedPolygon(this.cam,points);
    const depth=cameraPoints.reduce((n,p)=>n+p[2],0)/points.length;
    this.faces.push({screen, depth, fill:lit(color,unit(normal,UP))});
  }
  tube(rows, right, front, sides=this.sides) {
    let prev;
    for(let i=0;i<rows.length;i++) {
      const [center,rx,ry,color,across=right,ahead=front]=rows[i];
      const row=circle(sides).map(([x,y])=>add(add(center,across,x*rx),ahead,y*ry));
      if(!prev) this.face(row.slice().reverse(),color);
      else for(let j=0;j<sides;j++) {
        const k=(j+1)%sides;
        this.face([prev[j],prev[k],row[k],row[j]],rows[i-1][3]);
      }
      prev=row;
    }
    this.face(prev,rows[rows.length-1][3]);
  }
  limb(low,high,right,rings,sides=this.sides) {
    const axis=unit(subtract(high,low),null);
    if(!axis) return;
    const front=unit(cross(axis,right),null)||unit(cross(axis,UP),[1,0,0]);
    const across=cross(front,axis);
    this.tube(rings.map(([t,r,thickness,color])=>[mix(low,high,t),r,thickness,color]),across,front,sides);
  }
  paint(ctx) {
    this.faces.sort((a,b)=>b.depth-a.depth);
    for(const face of this.faces) {
      if(face.print) face.print(ctx); else screenPolygon(ctx,face.screen,face.fill);
    }
  }
}

function boot(mesh,ankle,toe,heel,smallToe,forward) {
  const delta=toe&&subtract(toe,ankle);
  const horizontal=delta&&Math.hypot(delta[0],delta[1]);
  let axis=horizontal>0.055&&horizontal<0.36 ? unit([delta[0],delta[1],0],forward):forward;
  let right=[axis[1],-axis[0],0], up=UP;
  if(heel&&toe&&smallToe) {
    const toToe=subtract(mix(toe,smallToe,0.5),heel);
    const side=subtract(smallToe,toe);
    const normal=unit(cross(side,toToe),null);
    if(normal&&Math.abs(normal[2])>0.35&&Math.hypot(...toToe)>0.11) {
      up=normal[2]<0?normal.map(v=>-v):normal;
      axis=unit(toToe,axis); right=unit(cross(axis,up),right); up=cross(right,axis);
    }
  }
  const sole=add(add(ankle,axis,0.053),up,-0.073);
  sole[2]=Math.max(0.015+0.13*Math.abs(axis[2])+0.05*Math.abs(right[2]),sole[2]);
  mesh.tube([[sole,.052,.132,'#c3c9bd'],[add(sole,up,.019),.056,.14,BOOT],
    [add(sole,up,.047),.052,.135,BOOT],[add(ankle,up,.016),.042,.058,BOOT]],right,axis);
}

function torsoAxes(spine, r, fallback) {
  const front=unit(cross(spine,r),fallback);
  return [unit(cross(front,spine),r),front];
}
function addNumber(mesh, point, right, up, value, color) {
  const cam=mesh.cam, p=cam.screen(point);
  const x=cam.screen(add(point,right,0.125)), y=cam.screen(add(point,up,-0.15));
  if(!p||!x||!y) return;
  const depth=cam.camera(point)[2];
  mesh.faces.push({depth:depth-0.026,print(ctx) {
    ctx.save();
    ctx.transform((x[0]-p[0])/18,(x[1]-p[1])/18,(y[0]-p[0])/22,(y[1]-p[1])/22,p[0],p[1]);
    ctx.fillStyle=color; ctx.font='800 23px Arial, sans-serif';
    ctx.textBaseline='middle'; ctx.textAlign='center'; ctx.fillText(String(value),0,0);
    ctx.restore();
  }});
}

function head(mesh,get,shoulders,bodyRight,forward,detailed) {
  const center=get('headCenter') || add(shoulders,UP,0.225);
  let right=bodyRight, front=forward, up=UP;
  const le=get('lEye'), re=get('rEye'), la=get('lEar'), ra=get('rEar');
  if(le&&re) {
    const d=subtract(re,le), spacing=Math.hypot(d[0],d[1]);
    if(spacing>0.03&&spacing<0.13) {
      right=[d[0]/spacing,d[1]/spacing,0]; front=cross(UP,right);
    }
    if(la&&ra) {
      const ears=subtract(ra,la), across=unit(ears,right);
      const face=subtract(mix(le,re,.5),mix(la,ra,.5));
      const vertical=unit(cross(across,face),null);
      const width=Math.hypot(...ears), depth=Math.hypot(...cross(across,face));
      if(width>0.10&&width<0.22&&depth>0.045&&depth<0.155&&vertical&&vertical[2]>.45) {
        right=across; up=vertical; front=cross(up,right);
      }
    }
  }
  mesh.limb(shoulders,center,bodyRight,[[.08,.063,.067,SKIN],[.8,.058,.061,SKIN]]);
  const chin=add(add(center,up,-.118),front,.018);
  mesh.tube([[chin,.053,.066,SKIN],[add(center,up,-.072),.077,.091,SKIN],
    [add(center,up,.021),.089,.102,SKIN],[add(center,up,.049),.091,.104,HAIR],
    [add(center,up,.101),.080,.091,HAIR],[add(center,up,.135),.044,.054,HAIR]],right,front);
  if(detailed) {
    const nape=add(center,front,-.063);
    mesh.tube([[add(nape,up,-.065),.043,.024,HAIR],[add(nape,up,-.02),.076,.040,HAIR],
      [add(nape,up,.067),.077,.042,HAIR],[add(nape,up,.102),.060,.030,HAIR]],right,front);
    for(const direction of [-1,1]) {
      const ear=add(center,right,direction*.085);
      mesh.tube([[add(ear,up,-.039),.011,.015,SKIN],[ear,.016,.023,SKIN],
        [add(ear,up,.022),.011,.018,SKIN]],right,front,6);
    }
    const nose=add(center,front,.100);
    mesh.tube([[add(nose,up,-.033),.017,.015,SKIN],[add(nose,up,-.017),.016,.025,SKIN],
      [add(nose,up,.006),.009,.008,SKIN]],right,front,6);
  }
}

function playerMesh(cam,scene,player,depth) {
  const get=name=>scene.pose(player.index,name);
  const ls=get('lShoulder'), rs=get('rShoulder'), lh=get('lHip'), rh=get('rHip');
  if(!ls||!rs||!lh||!rh) return null;
  const shoulders=mix(ls,rs,.5), hips=mix(lh,rh,.5);
  const look=[Math.cos(player.heading),Math.sin(player.heading),0];
  const fallbackRight=[look[1],-look[0],0];
  const spine=unit(subtract(shoulders,hips),UP);
  const [right,forward]=torsoAxes(spine,unit(subtract(rs,ls),fallbackRight),look);
  const [hipRight,hipForward]=torsoAxes(spine,unit(subtract(rh,lh),right),forward);
  const size=cam.f*1.8/depth, detailed=size>65*cam.h/540;
  const mesh=new Mesh(cam, detailed?10:6);
  const home=player.teamId===scene.clip.homeId;
  const jersey=home?scene.colors.home:scene.colors.away;
  const shorts=home?'#294b60':'#663c41';
  const trim=home?'#e1f4fc':'#ffddd1';
  const socks=home?'#d4e6eb':'#f2d4c9';

  for(const side of ['l','r']) {
    const h=side==='l'?lh:rh, s=side==='l'?ls:rs;
    const k=get(side+'Knee'), a=get(side+'Ankle'), e=get(side+'Elbow'), w=get(side+'Wrist');
    if(k&&a) {
      mesh.limb(a,k,right,[[-.03,.040,.043,socks],[.19,.055,.058,socks],[.59,.068,.071,socks],
        [.76,.060,.061,jersey],[.80,.062,.062,socks],[.85,.060,.059,SKIN],[1.03,.054,.064,SKIN]]);
      mesh.limb(k,h,right,[[-.04,.053,.064,SKIN],[.28,.070,.079,SKIN],
        [.48,.087,.09,shorts],[.51,.104,.105,shorts],[1.07,.106,.109,shorts]]);
      boot(mesh,a,get(side+'BigToe'),get(side+'Heel'),get(side+'SmallToe'),look);
    }
    if(e&&w) {
      mesh.limb(w,e,right,[[-.22,.030,.036,SKIN],[-.12,.036,.04,SKIN],[.05,.027,.030,SKIN],
        [.53,.049,.046,SKIN],[1.05,.045,.045,SKIN]]);
      mesh.limb(e,s,right,[[-.03,.044,.045,SKIN],[.43,.057,.059,SKIN],[.50,.071,.076,trim],
        [.57,.076,.078,jersey],[.91,.084,.086,jersey],[1.09,.063,.071,jersey]]);
    }
  }
  const hipWidth=clamp(Math.hypot(...subtract(rh,lh))*.5+.058,.151,.231);
  const shoulderWidth=clamp(Math.hypot(...subtract(rs,ls))*.5+.034,.192,.293);
  mesh.tube([[add(hips,spine,-.105),hipWidth*.88,.104,shorts],[add(hips,spine,.07),hipWidth,.122,shorts]],hipRight,hipForward);
  const chest=mix(hips,shoulders,.77);
  mesh.tube([[mix(hips,shoulders,-.055),hipWidth*1.06,.122,jersey,hipRight,hipForward],
    [mix(hips,shoulders,.21),hipWidth*.98,.119,jersey,hipRight,hipForward],
    [chest,shoulderWidth*.95,.143,jersey],[shoulders,shoulderWidth*.93,.121,jersey],
    [add(shoulders,spine,.033),.083,.079,trim],[add(shoulders,spine,.039),.067,.064,SKIN]],right,forward);
  if(detailed&&dot(forward,subtract(cam.eye,chest))<0) {
    const back=add(mix(hips,shoulders,.65),forward,-.143);
    addNumber(mesh,back,right,spine,player.number,shorts);
  }
  head(mesh,get,shoulders,right,forward,detailed);
  return mesh;
}

function groundEllipse(ctx,cam,x,y,rx,ry,color,stroke=false) {
  const points=circle(28).map(([c,s])=>[x+c*rx,y+s*ry,.012]);
  if(stroke) line(ctx,cam,[...points,points[0]],color,Math.max(1.3,cam.h/410));
  else surface(ctx,cam,points,color);
}
const ballPatches=[];
for(let i=0;i<5;i++) {
  const a=TAU*i/5;
  ballPatches.push(unit([2*Math.cos(a),2*Math.sin(a),1],UP),
    unit([2*Math.cos(a+Math.PI/5),2*Math.sin(a+Math.PI/5),-1],UP));
}
ballPatches.push(UP,[0,0,-1]);
function drawBall(ctx,cam,ball) {
  const c=[ball.x,ball.y,Math.max(.11,ball.z)], v=cam.camera(c);
  if(v[2]<=NEAR) return;
  const [x,y]=cam.project(v), r=Math.max(cam.f*.11/v[2],cam.h/650);
  const grad=ctx.createRadialGradient(x-.3*r,y-.4*r,.08*r,x,y,r);
  grad.addColorStop(0,'#fffff4'); grad.addColorStop(.68,'#f1efdf'); grad.addColorStop(1,'#9da79f');
  ctx.fillStyle=grad; ctx.beginPath();ctx.arc(x,y,r,0,TAU);ctx.fill();
  if(r<2*cam.h/540) return;
  ctx.save();ctx.clip();
  for(const normal of ballPatches) {
    if(dot(normal,subtract(cam.eye,c))<=0) continue;
    const right=unit(cross(normal,Math.abs(normal[2])>.9?[1,0,0]:UP),[0,1,0]);
    const up=cross(normal,right);
    const points=circle(5).map(([u,v])=>add(c,unit(add(add(normal,right,u*.31),up,v*.31),normal),.1102));
    surface(ctx,cam,points,'#34413e');
  }
  ctx.restore();
}

// drawShoulder shares the same frame and player IDs as the overhead view.
export function drawShoulder(canvas, scene) {
  const ctx=canvas.getContext('2d');
  const player=scene.players.find(p=>p.id===scene.selectedId);
  if(!ctx||!player||!canvas.width||!canvas.height) return;
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  const cam=cameraFor(player,canvas.width,canvas.height);
  drawGround(ctx,cam,scene.clip.pitch?.length||105,scene.clip.pitch?.width||68);
  const objects=[];
  for(const p of scene.players) {
    const v=cam.camera([p.x,p.y,.96]);
    if(v[2]<NEAR-.8 || Math.abs(v[0])>v[2]*cam.w/(2*cam.f)+1.3 || Math.abs(v[1])>v[2]*cam.h/(2*cam.f)+1.3) continue;
    groundEllipse(ctx,cam,p.x+.12,p.y+.08,.46,.30,'#192e2635');
    groundEllipse(ctx,cam,p.x+.035,p.y+.02,.29,.19,'#192e2630');
    if(p.id===scene.selectedId||p.id===scene.comparisonId)
      groundEllipse(ctx,cam,p.x,p.y,.59,.59,p.id===scene.selectedId?scene.colors.selected:'#eeeeea',true);
    objects.push({depth:v[2],p});
  }
  if(scene.showTrails && scene.ballTrail?.length>1) {
    const trail=scene.ballTrail.map(p=>[p.x,p.y,Math.max(.11,p.z)]);
    line(ctx,cam,trail,'#e3f5bf99',Math.max(1,cam.h/370));
  }
  const b=scene.ball;
  const ballDepth=cam.camera([b.x,b.y,b.z])[2];
  if(ballDepth>NEAR) {
    groundEllipse(ctx,cam,b.x,b.y,.14,.14,'#20392c65');
    objects.push({depth:ballDepth});
  }
  objects.sort((a,b)=>b.depth-a.depth);
  for(const object of objects) {
    if(object.p) playerMesh(cam,scene,object.p,object.depth)?.paint(ctx);
    else drawBall(ctx,cam,b);
  }
  ctx.restore();
}
