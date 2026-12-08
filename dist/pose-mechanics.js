// 'ends' are the two landmarks joined to the selected vertex for its 3D included angle.
export const JOINTS = [
  {name: 'midHip', label: 'Pelvis'},
  {name: 'lHip', label: 'Left hip', ends: ['lShoulder', 'lKnee']},
  {name: 'rHip', label: 'Right hip', ends: ['rShoulder', 'rKnee']},
  {name: 'lKnee', label: 'Left knee', ends: ['lHip', 'lAnkle']},
  {name: 'rKnee', label: 'Right knee', ends: ['rHip', 'rAnkle']},
  {name: 'lAnkle', label: 'Left ankle', ends: ['lKnee', 'lBigToe']},
  {name: 'rAnkle', label: 'Right ankle', ends: ['rKnee', 'rBigToe']},
  {name: 'lHeel', label: 'Left heel'},
  {name: 'rHeel', label: 'Right heel'},
  {name: 'lBigToe', label: 'Left big toe'},
  {name: 'rBigToe', label: 'Right big toe'},
  {name: 'lSmallToe', label: 'Left small toe'},
  {name: 'rSmallToe', label: 'Right small toe'},
  {name: 'lShoulder', label: 'Left shoulder', ends: ['lHip', 'lElbow']},
  {name: 'rShoulder', label: 'Right shoulder', ends: ['rHip', 'rElbow']},
  {name: 'lElbow', label: 'Left elbow', ends: ['lShoulder', 'lWrist']},
  {name: 'rElbow', label: 'Right elbow', ends: ['rShoulder', 'rWrist']},
  {name: 'lWrist', label: 'Left wrist'},
  {name: 'rWrist', label: 'Right wrist'},
  {name: 'nose', label: 'Nose'},
  {name: 'lEye', label: 'Left eye'},
  {name: 'rEye', label: 'Right eye'},
  {name: 'lEar', label: 'Left ear'},
  {name: 'rEar', label: 'Right ear'}
];

const jointByName = new Map(JOINTS.map(joint => [joint.name, joint]));
const angleLandmarks = new Map();
for (const joint of JOINTS) {
  if (!joint.ends) continue;
  const names = [joint.ends[0], joint.name, joint.ends[1]];
  angleLandmarks.set(joint.name, names);
  joint.angleHint = names.map(name => jointByName.get(name).label).join(' → ');
}

const metricLandmarks = {
  leftKnee: angleLandmarks.get('lKnee'),
  rightKnee: angleLandmarks.get('rKnee'),
  stanceWidth: ['lAnkle', 'rAnkle'],
  hipHeight: ['midHip'],
  orientation: ['lShoulder', 'rShoulder'],
  trunkLean: ['midHip', 'lShoulder', 'rShoulder']
};

// A displayed value can use reconstructed landmarks. Each indicator refers to
// the source landmarks for that specific readout, independently of its neighbors.
export function estimatedMetrics(supported, jointName) {
  const estimated = names => names.some(name => !supported(name));
  const flags = {point: !supported(jointName), angle: estimated(angleLandmarks.get(jointName) ?? [])};
  for (const [metric, names] of Object.entries(metricLandmarks)) flags[metric] = estimated(names);
  return flags;
}

const difference = (to, from) => [to[0] - from[0], to[1] - from[1], to[2] - from[2]];

function angleBetween(a, b) {
  const spanA = Math.hypot(...a), spanB = Math.hypot(...b);
  if (spanA < 1e-6 || spanB < 1e-6) return null;
  const dot = a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const cosine = Math.max(-1, Math.min(1, dot / (spanA * spanB)));
  return Math.acos(cosine) * 180 / Math.PI;
}

function jointAngle(get, name) {
  const ends = jointByName.get(name)?.ends;
  if (!ends) return null;
  const joint = get(name), a = get(ends[0]), b = get(ends[1]);
  if (!joint || !a || !b) return null;
  return angleBetween(difference(a, joint), difference(b, joint));
}

// All positions use pitch coordinates in metres. get reads the same ground-aligned
// replay pose used by the mesh. Each measurement requires only its own landmarks.
export function inspectPose(get, jointName, rawBall) {
  const pelvis = get('midHip');
  const leftAnkle = get('lAnkle'), rightAnkle = get('rAnkle');
  const stanceWidth = leftAnkle && rightAnkle
    ? Math.hypot(leftAnkle[0] - rightAnkle[0], leftAnkle[1] - rightAnkle[1]) : null;
  const leftKnee = jointAngle(get, 'lKnee'), rightKnee = jointAngle(get, 'rKnee');

  let orientation = null, trunkLean = null;
  const left = get('lShoulder'), right = get('rShoulder');
  if (left && right) {
    const shoulders = left.map((value, i) => (value + right[i]) / 2);
    if (pelvis) trunkLean = angleBetween(difference(shoulders, pelvis), [0, 0, 1]);
    if (rawBall) {
      // SkillCorner left-to-right shoulder axis rotated 90 degrees in the pitch plane.
      const forward = [left[1] - right[1], right[0] - left[0], 0];
      const toBall = [rawBall.x - shoulders[0], rawBall.y - shoulders[1], 0];
      orientation = angleBetween(forward, toBall);
    }
  }

  let angle;
  if (jointName === 'lKnee') angle = leftKnee;
  else if (jointName === 'rKnee') angle = rightKnee;
  else angle = jointAngle(get, jointName);

  return {
    point: get(jointName) ?? null, angle, leftKnee, rightKnee, stanceWidth,
    hipHeight: pelvis?.[2] ?? null, orientation, trunkLean
  };
}
