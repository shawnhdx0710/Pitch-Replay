export const SUPPORT_JOINTS = ['lHeel','rHeel','lBigToe','rBigToe','lSmallToe','rSmallToe','lAnkle','rAnkle'];

export function groundedPlayerPose(readPose, index) {
  let lowest = Infinity;
  for (const name of SUPPORT_JOINTS) {
    const point = readPose(index, name);
    if (point) lowest = Math.min(lowest, point[2]);
  }
  // Translate every joint together after interpolation so the support foot
  // touches the pitch while the swinging foot keeps its measured height above it.
  return name => {
    const point = readPose(index, name);
    if (!point || lowest === Infinity) return point;
    return [point[0], point[1], point[2] - lowest];
  };
}
