import {buildBallFlight} from './ball-flight.js';
import {groundedPlayerPose, SUPPORT_JOINTS} from './grounded-pose.js';

const BALL = {
  radius: 0.11, minPixelRadius: 1.15, lead: 0.15,
  contactRange: 1.4, possessionRange: 2.1, pull: 0.82, rampSeconds: 0.12
};

function smoothstep(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

function fade(distance, full, limit) {
  return 1 - smoothstep((distance - full) / (limit - full));
}

// At zero speed, put the ball on the side of the foot where the tracking
// placed it. As it rolls, turn the 15 cm offset toward its measured travel.
function contactOffset(sample, ball, vx, vy, owner) {
  const [x, y] = ball;
  const speed = Math.hypot(vx, vy);
  let best = null;
  for (const player of sample.players) {
    const ownsBall = player.id === owner;
    const range = ownsBall ? BALL.possessionRange : BALL.contactRange;
    const get = groundedPlayerPose(sample.pose, player.index);
    for (const name of SUPPORT_JOINTS) {
      const foot = get(name);
      if (!foot) continue;
      const dx = x - foot[0], dy = y - foot[1];
      const distance = Math.hypot(dx, dy);
      const weight = fade(distance, ownsBall ? 0.50 : 0.30, range) * fade(foot[2], 0.14, 0.32);
      if (weight === 0 || (best && (weight < best.weight ||
          (weight === best.weight && distance >= best.distance)))) continue;
      best = {dx, dy, distance, weight, heading: player.heading};
    }
  }
  if (!best) return [0, 0];
  const {dx, dy, distance, weight, heading} = best;
  const stillX = distance ? dx / distance : Math.cos(heading);
  const stillY = distance ? dy / distance : Math.sin(heading);
  const moving = smoothstep(speed / 0.5);
  const leadX = (1 - moving) * stillX + (speed ? moving * vx / speed : 0);
  const leadY = (1 - moving) * stillY + (speed ? moving * vy / speed : 0);
  return [BALL.pull * weight * (BALL.lead * leadX - dx),
          BALL.pull * weight * (BALL.lead * leadY - dy)];
}

export class ShoulderBallTrack {
  constructor(data) {
    this.data = data;
    const count = data.clip.count;
    this.raw = Array.from({length: count}, (_, i) => data.ballAtFrame(i));
    this.height = buildBallFlight(this.raw.map(p => p[2]), data.fps, BALL.radius);
    this.owner = new Int32Array(count).fill(-1);
    for (const {start, end, playerId} of data.clip.possessions ?? []) {
      this.owner.fill(playerId, start, end + 1);
    }
    // At 25 Hz these four weights ease in/out over three frame intervals.
    this.ramp = Math.max(1, Math.round(BALL.rampSeconds * data.fps));
    const taps = this.ramp + 1;
    this.weights = Array.from({length: taps}, (_, i) => smoothstep((i + 1) / taps) - smoothstep(i / taps));
    this.offsets = new Array(count);
    this.centers = new Array(count);
  }

  firstPoseFrame(frame, trails) {
    const history = trails ? this.data.fps * 1.5 : 0;
    return Math.max(0, Math.floor(frame - history) - this.ramp);
  }

  offsetAt(i) {
    if (this.height[i] > BALL.radius) return [0, 0];
    if (this.offsets[i]) return this.offsets[i];
    const half = Math.max(1, Math.round(0.08 * this.data.fps));
    const a = Math.max(0, i - half), b = Math.min(this.raw.length - 1, i + half);
    const dt = Math.max(1, b - a) / this.data.fps;
    const vx = (this.raw[b][0] - this.raw[a][0]) / dt;
    const vy = (this.raw[b][1] - this.raw[a][1]) / dt;
    const result = contactOffset(this.data.sample(i), this.raw[i], vx, vy, this.owner[i]);
    this.offsets[i] = result;
    return result;
  }

  centerAt(i) {
    if (this.centers[i]) return this.centers[i];
    let [x, y] = this.raw[i];
    const z = this.height[i];
    if (z === BALL.radius) {
      // Release before takeoff and ease back in after a landing. Airborne
      // frames retain their measured x/y, including the first frame of flight.
      let onGrass = 1;
      for (let d = 1; d <= this.ramp; d++) {
        if (this.height[i - d] > BALL.radius || this.height[i + d] > BALL.radius) {
          onGrass = smoothstep((d - 1) / this.ramp);
          break;
        }
      }
      for (let age = 0; age < this.weights.length; age++) {
        const offset = this.offsetAt(Math.max(0, i - age));
        x += onGrass * this.weights[age] * offset[0];
        y += onGrass * this.weights[age] * offset[1];
      }
    }
    return this.centers[i] = [x, y, z];
  }

  at(frame) {
    const {first, last, t} = this.data.framePair(frame);
    const a = this.centerAt(first);
    if (first === last) return a;
    const b = this.centerAt(last);
    return a.map((value, axis) => value + t * (b[axis] - value));
  }

  trailAt(frame) {
    const points = [];
    for (let f = Math.max(0, frame - 1.5 * this.data.fps); f < frame; f += 3) {
      points.push(this.at(f));
    }
    points.push(this.at(frame));
    return points;
  }
}

export function drawBallShadow(ctx, cam, center) {
  const [x, y, z] = center;
  const ground = cam.screen([x, y, 0]);
  if (!ground) return;

  // Keep a dark core up to 15 cm center height. With increasing clearance,
  // enlarge the ground footprint, shrink its core, and soften the edge.
  const lift = Math.max(0, z - 0.15);
  const spread = 0.14 + 0.25 * lift / (1 + lift);
  const opacity = 0.82 / (1 + 1.8 * lift);
  const core = 0.55 / (1 + 2.5 * lift);
  // The two pitch directions project to the axes of the shadow on screen.
  const edge = axis => cam.screen([x + spread * axis[0], y + spread * axis[1], 0]);
  const right = edge(cam.right), forward = edge(cam.forward);
  ctx.save();
  ctx.transform(right[0] - ground[0], right[1] - ground[1],
    forward[0] - ground[0], forward[1] - ground[1], ground[0], ground[1]);
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, `rgba(18,34,29,${opacity})`);
  shade.addColorStop(core, `rgba(18,34,29,${opacity * 0.84})`);
  shade.addColorStop(0.82, `rgba(18,34,29,${opacity * 0.18})`);
  shade.addColorStop(1, 'rgba(18,34,29,0)');
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, 2 * Math.PI);
  ctx.fill();
  ctx.restore();
}

export function drawBall(ctx, cam, cameraPoint, pixelRatio) {
  const [x, y] = cam.project(cameraPoint);
  const radius = Math.max(BALL.minPixelRadius * pixelRatio, cam.f * BALL.radius / cameraPoint[2]);
  const shade = ctx.createRadialGradient(x - 0.32 * radius, y - 0.38 * radius,
    0, x, y, radius);
  shade.addColorStop(0, '#fffef5');
  shade.addColorStop(0.63, '#eeefe4');
  shade.addColorStop(1, '#a9b6af');
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fill();

  // Keep the rim inside the physical diameter, including on a high-DPI canvas.
  const rim = Math.min(0.9 * pixelRatio, 0.17 * radius);
  ctx.lineWidth = rim;
  ctx.strokeStyle = '#43534e';
  ctx.beginPath();
  ctx.arc(x, y, radius - rim / 2, 0, 2 * Math.PI);
  ctx.stroke();
}
