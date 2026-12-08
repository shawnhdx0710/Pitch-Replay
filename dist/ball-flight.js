// Distinguish a roll (including a biased optical height) from a flight before rendering.
export function buildBallFlight(rawHeights, fps, radius = 0.11) {
  const heights = Float64Array.from(rawHeights);
  const count = heights.length;
  const frames = seconds => Math.max(1, Math.round(seconds * fps));
  const result = new Float64Array(count).fill(radius);
  if (count < 3) return result;

  // Replace one- and two-sample impulses only when the neighboring slopes
  // support the interpolation. A sharp impact with fast incoming/outgoing
  // slopes keeps its measured valley, even when it lasts only one frame.
  for (const width of [2, 1]) {
    for (let start = 1; start + width < count; start++) {
      const end = start + width, left = heights[start - 1], right = heights[end];
      const slope = (right - left) / (width + 1);
      const uncertainty = Math.max(0.10, 2.5 * Math.abs(slope),
        2.5 * Math.abs(left - heights[Math.max(0, start - 2)]),
        2.5 * Math.abs(heights[Math.min(count - 1, end + 1)] - right));
      const error = heights[start] - (left + slope);
      if (Math.abs(error) <= uncertainty) continue;
      if (width === 2 && (heights[start + 1] - (left + 2 * slope)) * Math.sign(error) <= uncertainty) continue;
      for (let j = 0; j < width; j++) heights[start + j] = left + (1 + j) * slope;
    }
  }

  // A five-sample median supplies evidence only; confirmed arcs use their
  // actual sample heights so the median cannot round off an apex or a rebound.
  const size = Math.min(5, count);
  const evidence = heights.map((_, i) => {
    const start = Math.max(0, Math.min(count - size, i - 2));
    return heights.slice(start, start + size).sort()[Math.floor(size / 2)];
  });
  const air = new Uint8Array(count);
  const highTime = frames(0.20), travelTime = frames(0.16), legTime = frames(0.48);

  // Look down each side of a local maximum for a sustained rise and fall.
  function arcLeg(peak, direction) {
    let changes = 0;
    for (let step = 1; step <= legTime; step++) {
      const i = peak + step * direction;
      if (i < 0 || i >= count) break;
      const drop = evidence[i - direction] - evidence[i];
      if (drop < -0.025) break;
      if (drop > 0.005) changes++;
      const descent = evidence[peak] - evidence[i];
      if (changes >= 3 && descent >= 0.15 && descent * fps / step >= 0.55) return i;
    }
    return -1;
  }

  // Low bounces may peak below 30 cm. Check the measured arch against a
  // parabola through both flanks and the crest; its downward acceleration
  // must resemble gravity across the whole window.
  function shortHop(peak) {
    for (let span = Math.max(3, frames(0.12)); span <= frames(0.20); span++) {
      if (peak < span || peak + span >= count) break;
      const top = heights[peak];
      const left = top - heights[peak - span], right = top - heights[peak + span];
      if (Math.min(left, right) < 0.04) continue;
      const curvature = (left + right) * (fps / span) ** 2;
      if (curvature < 6 || curvature > 14) continue;
      let maxError = 0;
      for (let j = -span + 1; j < span; j++) {
        const t = j / span;
        const fitted = top + (left - right) * t / 2 - (left + right) * t * t / 2;
        maxError = Math.max(maxError, Math.abs(fitted - heights[peak + j]));
      }
      if (maxError <= 0.015) return span;
    }
    return 0;
  }

  let highRun = 0;
  for (let i = 0; i < count; i++) {
    highRun = evidence[i] > 0.85 ? highRun + 1 : 0;
    if (highRun >= highTime) air.fill(1, i - highTime + 1, i + 1);

    if (i > 0 && i + 1 < count && evidence[i] >= 0.30 &&
        evidence[i] >= evidence[i - 1] && evidence[i] > evidence[i + 1]) {
      const left = arcLeg(i, -1), right = arcLeg(i, 1);
      if (left >= 0 && right >= 0) air.fill(1, left, right + 1);
    }

    if (i > 0 && i + 1 < count && heights[i] >= heights[i - 1] && heights[i] > heights[i + 1]) {
      const span = shortHop(i);
      if (span) air.fill(1, i - span, i + span + 1);
    }

    if (i < travelTime) continue;
    const start = i - travelTime;
    const travel = evidence[i] - evidence[start];
    if (Math.abs(travel) * fps / travelTime < 1.50) continue;
    // A single discontinuity does not establish a launch or descent.
    let steps = 0, largest = 0;
    for (let j = start + 1; j <= i; j++) {
      const along = Math.sign(travel) * (evidence[j] - evidence[j - 1]);
      if (along > 0.005) steps++;
      largest = Math.max(largest, along);
    }
    if (steps >= 3 && largest <= 0.65 * Math.abs(travel)) air.fill(1, start, i + 1);
  }

  // Carry each confirmed arc down its sloping shoulders to its local base.
  // Keep overlapping flight windows joined through moments of low velocity.
  const supported = air.slice();
  for (let i = 0; i < count; i++) {
    if (!supported[i]) continue;
    let last = i;
    while (last + 1 < count && supported[last + 1]) last++;
    for (const direction of [-1, 1]) {
      const edge = direction < 0 ? i : last;
      for (let step = 1; step <= frames(0.40); step++) {
        const j = edge + step * direction;
        if (j < 0 || j >= count || evidence[j] > evidence[j - direction] + 0.01) break;
        air[j] = 1;
        if (evidence[j] <= radius) break;
        if (step >= 3 && evidence[j - 3 * direction] - evidence[j] < 0.015) break;
      }
    }
    i = last;
  }

  // Optical rebounds can have a few slow samples at the turning point. Join
  // the confirmed flights on both sides when this gap stays above the pitch.
  for (let first = 1; first + 1 < count; first++) {
    if (air[first] || !air[first - 1]) continue;
    let next = first, lowest = evidence[first];
    while (next < count && !air[next]) {
      lowest = Math.min(lowest, evidence[next]);
      next++;
    }
    if (next < count && next - first <= frames(0.24) && lowest >= 0.20) air.fill(1, first, next);
    first = next;
  }

  // Where the local optical ground level is above the radius, ease into and
  // out of flight. A clip already in flight at either endpoint keeps its height.
  const ramp = frames(0.12);
  for (let first = 0; first < count; first++) {
    if (!air[first]) continue;
    let last = first;
    while (last + 1 < count && air[last + 1]) last++;
    const startBias = first === 0 ? 0 : Math.max(0, heights[first] - radius);
    const endBias = last === count - 1 ? 0 : Math.max(0, heights[last] - radius);
    const remaining = steps => {
      const t = Math.min(1, steps / ramp);
      return 1 - t * t * (3 - 2 * t);
    };
    for (let j = first; j <= last; j++) {
      const trim = Math.max(startBias * remaining(j - first), endBias * remaining(last - j));
      result[j] = trim === 0 ? Math.max(radius, heights[j]) :
        radius + Math.max(0, (heights[j] - radius) - trim);
    }
    first = last;
  }
  return result;
}
