// Distances are pitch metres. Smoothing times are in seconds of match time.
export const SHOULDER_CAMERA = Object.freeze({
  behind: 4.7,
  side: 0.79,
  height: 2.42,
  lookAhead: 2.5,
  lookHeight: 1.02,
  facingSeconds: 0.24,
  positionSeconds: 0.22,
  targetSeconds: 0.15
});

// Each pass gives the new sample weight 1 - exp(-dt/tau). Running the same
// filter backwards removes the trailing offset on a straight, constant-speed run.
function smoothPath(path, dt, seconds) {
  const weight = -Math.expm1(-dt / seconds);
  for (let i = 1; i < path.length; i++) {
    path[i] = path[i - 1] + weight * (path[i] - path[i - 1]);
  }
  for (let i = path.length - 2; i >= 0; i--) {
    path[i] = path[i + 1] + weight * (path[i] - path[i + 1]);
  }
}

export class ShoulderCameraTrack {
  constructor(data, playerIndex) {
    this.data = data;
    this.playerIndex = playerIndex;
    const count = data.clip.count;
    this.eyeX = new Float64Array(count);
    this.eyeY = new Float64Array(count);
    this.targetX = new Float64Array(count);
    this.targetY = new Float64Array(count);
    const camera = SHOULDER_CAMERA;
    const dt = 1 / data.fps;
    // Unwrap yaw first. Averaging two opposite facing vectors directly would
    // pull the camera through the player's body on a quick half turn.
    const yaw = new Float64Array(count);
    const roots = Array.from({length: count}, (_, frame) => data.groundRootAt(frame, playerIndex));
    yaw[0] = roots[0].heading;
    for (let i = 1; i < count; i++) {
      const turn = roots[i].heading - roots[i - 1].heading;
      yaw[i] = yaw[i - 1] + Math.atan2(Math.sin(turn), Math.cos(turn));
    }
    smoothPath(yaw, dt, camera.facingSeconds);
    for (let i = 0; i < count; i++) {
      const root = roots[i];
      const fx = Math.cos(yaw[i]), fy = Math.sin(yaw[i]);
      this.eyeX[i] = root.x - fx * camera.behind + fy * camera.side;
      this.eyeY[i] = root.y - fy * camera.behind - fx * camera.side;
      this.targetX[i] = root.x + fx * camera.lookAhead;
      this.targetY[i] = root.y + fy * camera.lookAhead;
    }
    for (const path of [this.eyeX, this.eyeY]) smoothPath(path, dt, camera.positionSeconds);
    for (const path of [this.targetX, this.targetY]) smoothPath(path, dt, camera.targetSeconds);
  }

  // Seeking and continuous playback at any rate sample exactly the same path.
  at(frame) {
    const {first, last, t} = this.data.framePair(frame);
    const read = path => path[first] + t * (path[last] - path[first]);
    return {
      eye: [read(this.eyeX), read(this.eyeY), SHOULDER_CAMERA.height],
      target: [read(this.targetX), read(this.targetY), SHOULDER_CAMERA.lookHeight]
    };
  }
}
