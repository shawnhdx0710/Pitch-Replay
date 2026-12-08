// Coordinates are signed 16-bit centimetres. Tracking records can also contain
// a 32-bit joint mask. Both use little-endian byte order. The renderer uses metres.
const INT16_BYTES = 2;
const MISSING = -32768;
const BALL_FIELDS = 3;
const MAX_POSE_CHUNKS = 4;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const lerp = (first, second, t) => first + (second - first) * t;

function word(view, index) {
  return view.getInt16(index * INT16_BYTES, true);
}

function interpolateAngle(a, b, t) {
  const shortestTurn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + t * shortestTurn;
}

// Retry a temporary network failure once. A later selection or retry can start
// a fresh request even if both attempts fail.
async function loadBinary(url, bytesExpected, label, signal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {signal});
      if (!response.ok) {
        const error = new Error(`Could not load ${label} (HTTP ${response.status}).`);
        error.permanent = response.status < 500 && response.status !== 408 && response.status !== 429;
        throw error;
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== bytesExpected) {
        throw new Error(`Incomplete ${label}. Expected ${bytesExpected} bytes, received ${buffer.byteLength}.`);
      }
      return new DataView(buffer);
    } catch (error) {
      if (signal.aborted || error.permanent || attempt === 1) throw error;
    }
  }
}

export class ClipData {
  static async load(clip, signal) {
    const data = new ClipData(clip, signal);
    try {
      const bytes = clip.count * data.trackingStride * INT16_BYTES;
      data.tracking = await loadBinary(clip.tracking, bytes, 'player tracking', data.controller.signal);
      return data;
    } catch (error) {
      data.dispose();
      throw error;
    }
  }

  constructor(clip, signal) {
    this.clip = clip;
    this.fps = clip.fps || 25;
    this.playerFields = clip.hasJointMask ? 6 : 4;
    this.trackingStride = BALL_FIELDS + this.playerFields * clip.players.length;
    this.poseStride = clip.players.length * clip.jointNames.length * 3;
    this.joints = new Map(clip.jointNames.map((name, index) => [name, index]));
    this.cache = new Map();
    this.pending = new Map();
    this.required = new Set();
    this.controller = new AbortController();
    this.parentSignal = signal;
    this.onAbort = () => this.dispose();
    if (signal?.aborted) this.dispose();
    else signal?.addEventListener('abort', this.onAbort, {once: true});
  }

  dispose() {
    this.controller.abort();
    this.parentSignal?.removeEventListener('abort', this.onAbort);
    this.cache.clear();
    this.pending.clear();
  }

  framePair(frame) {
    const position = clamp(frame, 0, this.clip.count - 1);
    const first = Math.floor(position);
    return {first, last: Math.ceil(position), t: position - first};
  }

  chunkNumber(frame) {
    return Math.floor(frame / this.clip.chunkFrames);
  }

  loadChunk(number) {
    if (this.cache.has(number)) {
      const view = this.cache.get(number);
      this.cache.delete(number);
      this.cache.set(number, view);
      return Promise.resolve();
    }
    if (this.pending.has(number)) return this.pending.get(number);

    const clip = this.clip;
    const start = number * clip.chunkFrames;
    const count = Math.min(clip.chunkFrames, clip.count - start);
    const bytes = count * this.poseStride * INT16_BYTES;
    const url = clip.posePattern.replace('{chunk}', String(number));
    const task = loadBinary(url, bytes, 'player poses', this.controller.signal)
      .then(view => {
        if (this.controller.signal.aborted) return;
        this.cache.set(number, view);
        // A slow fetch from an earlier seek can finish after the current one.
        // Preserve both chunks needed by the most recent replay position.
        for (const key of this.cache.keys()) {
          if (this.cache.size <= MAX_POSE_CHUNKS) break;
          if (!this.required.has(key)) this.cache.delete(key);
        }
      })
      .finally(() => this.pending.delete(number));
    this.pending.set(number, task);
    return task;
  }

  poseChunks(start, end = start) {
    const first = this.chunkNumber(this.framePair(start).first);
    const last = this.chunkNumber(this.framePair(end).last);
    return Array.from({length: last - first + 1}, (_, i) => first + i);
  }

  posesReady(start, end) {
    const chunks = this.poseChunks(start, end);
    this.required = new Set(chunks);
    return chunks.every(number => this.cache.has(number));
  }

  ensurePoses(start, end = start) {
    this.required = new Set(this.poseChunks(start, end));
    return Promise.all(Array.from(this.required, number => this.loadChunk(number)));
  }

  playerOffset(frame, index) {
    return frame * this.trackingStride + BALL_FIELDS + index * this.playerFields;
  }

  // Tracking x/y gives the body root on the ground, including frames with no retained pose.
  groundRootAt(frame, index) {
    const offset = this.playerOffset(frame, index);
    return {
      x: word(this.tracking, offset) / 100,
      y: word(this.tracking, offset + 1) / 100,
      heading: word(this.tracking, offset + 2) / 10000
    };
  }

  ballAtFrame(index) {
    const start = index * this.trackingStride;
    return [0, 1, 2].map(axis => word(this.tracking, start + axis) / 100);
  }

  sample(frame) {
    const {first, last, t} = this.framePair(frame);
    const track = this.tracking;
    const baseA = this.trackingStride * first;
    const baseB = this.trackingStride * last;
    const coordinate = (a, b) => lerp(word(track, a), word(track, b), t) / 100;
    const ball = {
      x: coordinate(baseA, baseB),
      y: coordinate(baseA + 1, baseB + 1),
      z: coordinate(baseA + 2, baseB + 2)
    };

    const players = this.clip.players.map((player, index) => {
      const a = this.playerOffset(first, index);
      const b = this.playerOffset(last, index);
      return {
        ...player, index,
        x: coordinate(a, b),
        y: coordinate(a + 1, b + 1),
        heading: interpolateAngle(word(track, a + 2) / 10000, word(track, b + 2) / 10000, t),
        coverage: word(track, (t < 0.5 ? a : b) + 3)
      };
    });

    const viewA = this.cache.get(this.chunkNumber(first));
    const viewB = this.cache.get(this.chunkNumber(last));
    const ready = Boolean(viewA && viewB);
    const frameA = (first % this.clip.chunkFrames) * this.poseStride;
    const frameB = (last % this.clip.chunkFrames) * this.poseStride;
    const jointCount = this.clip.jointNames.length;
    const pose = (index, name) => {
      const joint = this.joints.get(name);
      if (!ready || joint === undefined) return null;
      const local = 3 * (index * jointCount + joint);
      const a = frameA + local, b = frameB + local;
      const ax = word(viewA, a), bx = word(viewB, b);
      // Some optional head and foot landmarks are absent. At a gap edge we
      // use the nearest source frame's availability; exact stepping stays exact.
      if ((t < 0.5 ? ax : bx) === MISSING) return null;
      const component = field => {
        if (ax === MISSING) return word(viewB, b + field) / 100;
        if (bx === MISSING) return word(viewA, a + field) / 100;
        return lerp(word(viewA, a + field), word(viewB, b + field), t) / 100;
      };
      return [players[index].x + component(0), players[index].y + component(1), component(2)];
    };
    // At an interpolated instant, both contributing frames must support a
    // joint before the inspector calls its geometry source-supported.
    const supported = (index, name) => {
      const joint = this.joints.get(name);
      if (!this.clip.hasJointMask || joint === undefined) return false;
      const maskAt = frame => track.getUint32((this.playerOffset(frame, index) + 4) * INT16_BYTES, true);
      return Boolean((maskAt(first) & maskAt(last)) & (1 << joint));
    };
    return {players, ball, pose, ready, supported};
  }

  speed(index, frame) {
    const center = Math.round(clamp(frame, 0, this.clip.count - 1));
    const first = Math.max(0, center - 3);
    const last = Math.min(this.clip.count - 1, center + 3);
    if (first === last) return 0;
    const a = this.playerOffset(first, index), b = this.playerOffset(last, index);
    const dx = word(this.tracking, b) - word(this.tracking, a);
    const dy = word(this.tracking, b + 1) - word(this.tracking, a + 1);
    const metres = Math.hypot(dx, dy) / 100;
    return 3.6 * metres * this.fps / (last - first);
  }

  trails(frame) {
    const end = clamp(frame, 0, this.clip.count - 1);
    const start = Math.max(0, end - 1.5 * this.fps);
    const trails = new Map(this.clip.players.map(p => [p.id, []]));
    trails.set('ball', []);
    // Sample at 120 ms intervals and include the exact current endpoint.
    for (let time = start; ; time = Math.min(end, time + 3)) {
      const {first, last, t} = this.framePair(time);
      const a = first * this.trackingStride, b = last * this.trackingStride;
      const coordinate = field => lerp(word(this.tracking, a + field), word(this.tracking, b + field), t) / 100;
      trails.get('ball').push({x: coordinate(0), y: coordinate(1), z: coordinate(2)});
      this.clip.players.forEach((player, index) => {
        const offset = BALL_FIELDS + index * this.playerFields;
        trails.get(player.id).push({x: coordinate(offset), y: coordinate(offset + 1), z: 0});
      });
      if (time === end) break;
    }
    return trails;
  }
}
