import {drawBall, drawBallShadow} from './shoulder-ball.js';
import {groundedPlayerPose} from './grounded-pose.js';

// All geometry is in pitch metres. The camera is the only step that converts it to pixels.
const UP = [0, 0, 1];
const TAU = 2 * Math.PI;
const NEAR = 0.18;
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

function cameraFor({eye, target}, w, h) {
  const [dx, dy, dz] = subtract(target, eye);
  const horizontal = Math.hypot(dx, dy);
  const forward = unit([dx, dy, 0], [1, 0, 0]);
  const right = [forward[1], -forward[0], 0];
  const tilt = Math.atan2(-dz, horizontal);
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

function intersectPlane(a, b, plane = NEAR) {
  return mix(a, b, (plane - a[2]) / (b[2] - a[2]));
}
// In world space z=0 is the turf; in camera space z=NEAR is the near plane.
function clipAbove(vertices, plane = NEAR) {
  if(vertices.every(p=>p[2]>=plane))return vertices;
  const visible = [];
  let prev = vertices[vertices.length - 1];
  for (const cur of vertices) {
    if ((cur[2] < plane) !== (prev[2] < plane)) visible.push(intersectPlane(prev, cur, plane));
    if (cur[2] >= plane) visible.push(cur);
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
  screenPolygon(ctx, clipAbove(points.map(cam.camera)).map(cam.project), color);
}
function line(ctx, cam, points, color, width) {
  ctx.beginPath();
  let prev = cam.camera(points[0]);
  for (let i = 1; i < points.length; i++) {
    const cur = cam.camera(points[i]);
    if (prev[2] >= NEAR || cur[2] >= NEAR) {
      ctx.moveTo(...cam.project(prev[2] >= NEAR ? prev : intersectPlane(prev, cur)));
      ctx.lineTo(...cam.project(cur[2] >= NEAR ? cur : intersectPlane(prev, cur)));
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

// All mesh dimensions are in metres.
const FIGURE = {
  thigh: [0.078, 0.052], shin: [0.052, 0.031],
  upperArm: [0.053, 0.036], forearm: [0.039, 0.025],
  shoulderNode: 0.059, hipNode: 0.059, kneeNode: 0.056,
  ankleNode: 0.039, elbowNode: 0.042, wristNode: 0.031,
  footNode: 0.019,
  limb: '#bbcacc', node: '#394d53', head: '#d8e1df'
};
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
  constructor(cam, faces, sides) {
    this.cam=cam; this.faces=faces; this.sides=sides;
  }
  face(points,color) {
    const a=points[0], normal=cross(subtract(points[1],a),subtract(points[2],a));
    if(dot(normal,subtract(this.cam.eye,a))<=0) return;
    const aboveGrass=clipAbove(points,0);
    if(aboveGrass.length<3) return;
    const vertices=clipAbove(aboveGrass.map(this.cam.camera));
    if(vertices.length<3) return;
    const depth=vertices.reduce((sum,v)=>sum+v[2],0)/vertices.length;
    this.faces.push({depth, screen:vertices.map(this.cam.project), fill:lit(color,unit(normal,UP))});
  }
  tube(rows, right, front, color) {
    let prev;
    for(const [center,rx,ry] of rows) {
      const row=circle(this.sides).map(([x,y])=>add(add(center,right,x*rx),front,y*ry));
      if(!prev) this.face(row.slice().reverse(),color);
      else for(let j=0;j<row.length;j++) {
        const k=(j+1)%row.length;
        this.face([prev[j],prev[k],row[k],row[j]],color);
      }
      prev=row;
    }
    this.face(prev,color);
  }
  limb(from,to,startRadius,endRadius,color=FIGURE.limb) {
    if(!from||!to) return;
    const axis=unit(subtract(to,from),null);
    if(!axis) return;
    const right=unit(cross(Math.abs(axis[2])>.9?[0,1,0]:UP,axis),[1,0,0]);
    this.tube([[from,startRadius*.76,startRadius*.76],
      [mix(from,to,.14),startRadius,startRadius],
      [mix(from,to,.84),endRadius,endRadius],
      [to,endRadius*.76,endRadius*.76]],right,cross(axis,right),color);
  }
  node(point,radius,color=FIGURE.node) {
    if(!point) return;
    // Short latitude rings give joints a rounded silhouette and let each face
    // occlude its neighbours independently in the scene-wide depth pass.
    this.tube([[-.94,.34],[-.42,.91],[.42,.91],[.94,.34]].map(
      ([height,width])=>[add(point,UP,height*radius),width*radius,width*radius]
    ),[1,0,0],[0,1,0],color);
  }
}

function torsoNumber(mesh, center, player, bodyRadius, pixelRatio) {
  const cam=mesh.cam;
  const frontOfChest=add(center,unit(subtract(cam.eye,center),UP),bodyRadius);
  const v=cam.camera(frontOfChest);
  if(v[2]<NEAR || player.number==null) return;
  const [x,y]=cam.project(v);
  const fontSize=clamp(.17*cam.f/v[2],9*pixelRatio,21*pixelRatio);
  mesh.faces.push({depth:v[2]-.002, print(ctx) {
    ctx.save();
    ctx.font='bold '+fontSize+'px Arial, sans-serif';
    ctx.textBaseline='middle'; ctx.textAlign='center'; ctx.lineJoin='round';
    ctx.strokeStyle='#eef4ee';ctx.lineWidth=fontSize*.17;ctx.strokeText(String(player.number),x,y);
    ctx.fillStyle='#162629';ctx.fillText(String(player.number),x,y);
    ctx.restore();
  }});
}

function addHead(mesh,get,shoulders,bodyRight,bodyForward,teamColor) {
  const center=get('headCenter')||(shoulders&&add(shoulders,UP,.22));
  if(!center)return;
  const le=get('lEye'),re=get('rEye'),la=get('lEar'),ra=get('rEar'),nose=get('nose');
  let right=bodyRight,up=UP;
  if(la&&ra) right=unit(subtract(ra,la),right);
  else if(le&&re) right=unit(subtract(re,le),right);
  const face=le&&re&&la&&ra?subtract(mix(le,re,.5),mix(la,ra,.5)):nose&&subtract(nose,center);
  const headUp=face&&unit(cross(right,face),null);
  if(headUp&&headUp[2]>.45)up=headUp;
  const front=unit(cross(up,right),bodyForward);
  right=cross(front,up);
  mesh.limb(shoulders,center,.038,.035);
  mesh.tube([[add(center,up,-.115),.048,.061],[add(center,up,-.055),.076,.089],
    [add(center,up,.036),.086,.10],[add(center,up,.103),.063,.076],
    [add(center,up,.123),.029,.038]],right,front,FIGURE.head);
  // A single small facing marker makes a measured head turn visible in profile.
  if(nose)mesh.node(nose,.019,teamColor);
}

function playerMesh(cam,faces,scene,player,depth,pixelRatio) {
  const get=groundedPlayerPose(scene.pose,player.index);
  const ls=get('lShoulder'),rs=get('rShoulder'),lh=get('lHip'),rh=get('rHip');
  const shoulders=ls&&rs&&mix(ls,rs,.5);
  const hips=get('midHip')||(lh&&rh&&mix(lh,rh,.5));
  const heading=[Math.cos(player.heading),Math.sin(player.heading),0];
  const across=ls&&rs?subtract(rs,ls):[heading[1],-heading[0],0];
  const spine=hips&&shoulders?unit(subtract(shoulders,hips),UP):UP;
  const front=unit(cross(spine,across),heading);
  const right=unit(cross(front,spine),[heading[1],-heading[0],0]);
  const teamColor=player.teamId===scene.clip.homeId?scene.colors.home:scene.colors.away;
  const detailed=1.8*cam.f/Math.max(NEAR,depth)>60*pixelRatio;
  const mesh=new Mesh(cam,faces,detailed?8:5);
  if(hips&&shoulders){
    const w=clamp(Math.hypot(...across)*.45,.145,.205);
    mesh.tube([[hips,w*.68,.090],[mix(hips,shoulders,.22),w*.79,.104],
      [mix(hips,shoulders,.76),w,.123],[shoulders,w*.82,.097]],
      right,front,teamColor);
    torsoNumber(mesh,mix(hips,shoulders,.65),player,.13,pixelRatio);
  }
  for(const side of ['l','r']) {
    const hip=get(side+'Hip'),knee=get(side+'Knee'),ankle=get(side+'Ankle');
    const shoulder=get(side+'Shoulder'),elbow=get(side+'Elbow'),wrist=get(side+'Wrist');
    mesh.limb(hip,knee,...FIGURE.thigh);
    mesh.limb(knee,ankle,...FIGURE.shin);
    mesh.limb(shoulder,elbow,...FIGURE.upperArm);
    mesh.limb(elbow,wrist,...FIGURE.forearm);
    for(const [pt,r] of [[shoulder,FIGURE.shoulderNode],[elbow,FIGURE.elbowNode],[wrist,FIGURE.wristNode],
        [hip,FIGURE.hipNode],[knee,FIGURE.kneeNode],[ankle,FIGURE.ankleNode]])mesh.node(pt,r);
    const [heel,big,small]=['Heel','BigToe','SmallToe'].map(name=>get(side+name));
    mesh.limb(ankle,heel,.030,.018);
    mesh.limb(heel||ankle,big,.018,.014,teamColor);
    mesh.limb(heel||ankle,small,.018,.012,teamColor);
    for(const p of [heel,big,small])mesh.node(p,FIGURE.footNode,teamColor);
  }
  addHead(mesh,get,shoulders,right,front,teamColor);
}

function queueJointMarker(cam, faces, firstPlayerFace, point, color, pixelRatio) {
  const cameraPoint = cam.camera(point);
  if (cameraPoint[2] < NEAR) return;
  const [x, y] = cam.project(cameraPoint);
  // Keep internal landmarks visible through the followed player's own mesh.
  // Nearer players and the ball can still pass in front of the marker.
  let depth = cameraPoint[2];
  for (let i = firstPlayerFace; i < faces.length; i++) {
    depth = Math.min(depth, faces[i].depth);
  }
  faces.push({depth, print(ctx) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(pixelRatio, pixelRatio);
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, TAU);
    ctx.strokeStyle = '#17221b';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 1.6, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }});
}

function groundEllipse(ctx,cam,x,y,rx,ry,color,stroke=false) {
  const points=circle(28).map(([c,s])=>[x+c*rx,y+s*ry,.012]);
  if(stroke) line(ctx,cam,[...points,points[0]],color,Math.max(1.3,cam.h/410));
  else surface(ctx,cam,points,color);
}
// drawShoulder shares the same frame and player IDs as the overhead view.
export function drawShoulder(canvas, scene) {
  const ctx=canvas.getContext('2d');
  const player=scene.players.find(p=>p.id===scene.selectedId);
  if(!ctx||!player||!canvas.width||!canvas.height) return;
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  const cam=cameraFor(scene.camera,canvas.width,canvas.height);
  drawGround(ctx,cam,scene.clip.pitch?.length||105,scene.clip.pitch?.width||68);
  const faces=[];
  const pixelRatio=canvas.width/(canvas.clientWidth||canvas.width);
  for(const p of scene.players) {
    const v=cam.camera([p.x,p.y,.96]);
    if(v[2]<NEAR-.8 || Math.abs(v[0])>v[2]*cam.w/(2*cam.f)+1.3 || Math.abs(v[1])>v[2]*cam.h/(2*cam.f)+1.3) continue;
    groundEllipse(ctx,cam,p.x+.12,p.y+.08,.46,.30,'#192e2635');
    groundEllipse(ctx,cam,p.x+.035,p.y+.02,.29,.19,'#192e2630');
    if(p.id===scene.selectedId||p.id===scene.comparisonId)
      groundEllipse(ctx,cam,p.x,p.y,.59,.59,p.id===scene.selectedId?scene.colors.selected:'#eeeeea',true);
    const firstPlayerFace = faces.length;
    playerMesh(cam,faces,scene,p,v[2],pixelRatio);
    if (p.id === scene.selectedId && scene.highlightPoint) {
      queueJointMarker(cam, faces, firstPlayerFace, scene.highlightPoint, scene.colors.selected, pixelRatio);
    }
  }
  const center = scene.displayBall;
  drawBallShadow(ctx, cam, center);
  if (scene.showTrails && scene.ballTrail.length > 1) {
    line(ctx, cam, scene.ballTrail, '#e3f5bf99', Math.max(1, cam.h / 370));
  }
  const cameraPoint = cam.camera(center);
  if (cameraPoint[2] > NEAR) {
    faces.push({depth: cameraPoint[2], print: context => drawBall(context, cam, cameraPoint, pixelRatio)});
  }
  // Sort surfaces from every player together, including numbers and the ball.
  faces.sort((a,b)=>b.depth-a.depth);
  for(const face of faces){
    if(face.print)face.print(ctx);
    else screenPolygon(ctx,face.screen,face.fill);
  }
  ctx.restore();
}
