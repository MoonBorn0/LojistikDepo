const METRE = 34;
const RACK_WIDTH = 2.4;
const RACK_HEIGHT = 1.35;

export function getFloorPlan(zones = []) {
  const racks = (Array.isArray(zones) ? zones : []).flatMap((zone, zoneIndex) =>
    (Array.isArray(zone?.racks) ? zone.racks : []).map((rack, rackIndex) => ({ rack, zone, zoneIndex, rackIndex }))
  ).filter(({ rack }) => rack?.posX !== null && rack?.posX !== undefined && rack?.posX !== '' && rack?.posY !== null && rack?.posY !== undefined && rack?.posY !== '' && Number.isFinite(Number(rack.posX)) && Number.isFinite(Number(rack.posY)));
  const maxX = Math.max(8, ...racks.map(({ rack }) => Number(rack.posX) + RACK_WIDTH));
  const maxY = Math.max(6, ...racks.map(({ rack }) => Number(rack.posY) + RACK_HEIGHT));
  const padding = 54;
  const scale = METRE;
  const toX = metres => padding + Number(metres) * scale;
  const toY = metres => padding + Number(metres) * scale;
  const columns = [...new Set(racks.map(({ rack }) => Number(rack.posX)))].sort((a, b) => a - b);
  return {
    scale,
    padding,
    width: padding * 2 + maxX * scale,
    height: padding * 2 + maxY * scale,
    toX,
    toY,
    desk: { x: toX(0.75), y: toY(0.45) },
    columns,
    racks: racks.map(({ rack, zone, zoneIndex, rackIndex }) => ({
      rack,
      zone,
      key: `${zoneIndex}-${rackIndex}`,
      x: toX(Number(rack.posX)),
      y: toY(Number(rack.posY)),
      width: RACK_WIDTH * scale,
      height: RACK_HEIGHT * scale
    }))
  };
}

export function getRoutePoints(steps = [], floor) {
  if (!Array.isArray(steps) || !steps.length || !floor) return [];
  const points = [{ ...floor.desk, stepIndex: 0 }];
  let aisle = null; // son rafın yanındaki koridor: raftan önce koridora çıkılır
  steps.forEach((step, index) => {
    if (index === 0) {
      points.push({ ...floor.desk, stepIndex: index });
      return;
    }
    if (aisle) points.push({ ...aisle, stepIndex: index });
    if (index === steps.length - 1) {
      const previous = points[points.length - 1];
      points.push({ x: previous.x, y: floor.desk.y, stepIndex: index });
      points.push({ ...floor.desk, stepIndex: index });
      return;
    }
    if (!step?.rackCode) return;
    const rackX = Number(step.posX);
    const rackY = Number(step.posY);
    if (!Number.isFinite(rackX) || !Number.isFinite(rackY)) return;
    const previous = points[points.length - 1];
    const aisleX = floor.toX(rackX - 0.55);
    const y = floor.toY(rackY + RACK_HEIGHT / 2);
    const rackEdgeX = floor.toX(rackX);
    const safeY = floor.toY(Math.max(0.25, rackY - 0.55));
    if (Math.abs(previous.y - safeY) > 0.1) points.push({ x: previous.x, y: safeY, stepIndex: index });
    if (Math.abs(previous.x - aisleX) > 0.1) points.push({ x: aisleX, y: safeY, stepIndex: index });
    aisle = { x: aisleX, y };
    points.push({ ...aisle, stepIndex: index });
    points.push({ x: rackEdgeX, y, stepIndex: index });
  });
  return points;
}

export function pointAtDistance(points = [], distance = 0) {
  if (!points.length) return { x: 0, y: 0 };
  let remaining = Math.max(0, Number(distance) || 0);
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const length = Math.abs(end.x - start.x) + Math.abs(end.y - start.y);
    if (remaining <= length) {
      const ratio = length ? remaining / length : 0;
      return { x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio };
    }
    remaining -= length;
  }
  const last = points[points.length - 1];
  return { x: last.x, y: last.y };
}

export function distanceAtStep(points = [], stepIndex = 0) {
  let distance = 0;
  for (let index = 1; index < points.length; index += 1) {
    if ((points[index].stepIndex ?? 0) > stepIndex) break;
    distance += Math.abs(points[index].x - points[index - 1].x) + Math.abs(points[index].y - points[index - 1].y);
  }
  return distance;
}
