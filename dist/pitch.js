const LENGTH = 105;
const WIDTH = 68;
const TAU = Math.PI * 2;

// Cache the turf and markings on their own canvas. They only change on resize.
const backgrounds = new WeakMap();

function pitchMap(w, h, mini) {
  const margin = mini ? 3 : Math.max(8, Math.min(w, h) * 0.045);
  const scale = Math.max(0.01, Math.min((w - 2 * margin) / 109, (h - 2 * margin) / WIDTH));
  return {
    scale,
    x: metres => w / 2 + metres * scale,
    y: metres => h / 2 - metres * scale,
  };
}

function drawGround(ctx, w, h, map, mini) {
  const {x, y, scale} = map;
  const left = x(-52.5), top = y(34), pw = LENGTH * scale, ph = WIDTH * scale;
  const background = ctx.createLinearGradient(0, 0, w, h);
  background.addColorStop(0, '#192e2a');
  background.addColorStop(1, '#172a27');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#315a4c';
  ctx.fillRect(left, top, pw, ph);
  for (let i = 0; i < 14; i += 2) {
    ctx.fillStyle = '#365f51';
    ctx.fillRect(left + i * pw / 14, top, pw / 14, ph);
  }
  const light = ctx.createLinearGradient(left, top, left + pw, top + ph);
  light.addColorStop(0, '#779f7912');
  light.addColorStop(0.55, '#0a312b00');
  light.addColorStop(1, '#081d211e');
  ctx.fillStyle = light;
  ctx.fillRect(left, top, pw, ph);

  ctx.lineWidth = mini ? 0.65 : Math.max(1, Math.min(1.7, scale * 0.24));
  ctx.strokeStyle = mini ? '#a3bcb295' : '#bccec1b8';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.rect(left, top, pw, ph);
  ctx.moveTo(x(0), top);
  ctx.lineTo(x(0), y(-34));
  ctx.moveTo(x(9.15), y(0));
  ctx.arc(x(0), y(0), 9.15 * scale, 0, TAU);
  ctx.stroke();

  // Each D is the visible part of the 9.15 m circle outside the penalty area.
  const arcAngle = Math.acos(5.5 / 9.15);
  for (const side of [-1, 1]) {
    const end = side * 52.5;
    const spot = side * 41.5;
    ctx.beginPath();
    for (const [depth, halfWidth] of [[16.5, 20.16], [5.5, 9.16]]) {
      ctx.moveTo(x(end), y(halfWidth));
      ctx.lineTo(x(end - side * depth), y(halfWidth));
      ctx.lineTo(x(end - side * depth), y(-halfWidth));
      ctx.lineTo(x(end), y(-halfWidth));
    }
    ctx.stroke();
    ctx.beginPath();
    const centerAngle = side < 0 ? 0 : Math.PI;
    ctx.arc(x(spot), y(0), 9.15 * scale, centerAngle - arcAngle, centerAngle + arcAngle);
    ctx.stroke();
    ctx.beginPath();
    ctx.fillStyle = '#bbcec1';
    ctx.arc(x(spot), y(0), mini ? 0.6 : Math.max(1.1, scale * 0.23), 0, TAU);
    ctx.fill();

    const back = x(end + side * 1.75);
    ctx.fillStyle = '#bdc9bc23';
    ctx.fillRect(Math.min(back, x(end)), y(3.66), Math.abs(back - x(end)), 7.32 * scale);
    ctx.beginPath();
    ctx.moveTo(x(end), y(3.66));
    ctx.lineTo(back, y(3.66));
    ctx.lineTo(back, y(-3.66));
    ctx.lineTo(x(end), y(-3.66));
    ctx.stroke();
    if (!mini) {
      for (const sy of [-1, 1]) {
        const angle = Math.atan2(sy, -side);
        ctx.beginPath();
        ctx.arc(x(end), y(sy * 34), scale, angle - Math.PI / 4, angle + Math.PI / 4);
        ctx.stroke();
      }
    }
  }
  ctx.beginPath();
  ctx.arc(x(0), y(0), mini ? 0.65 : Math.max(1.2, scale * 0.26), 0, TAU);
  ctx.fillStyle = '#c1d1c4';
  ctx.fill();
}

function paintBackground(canvas, ctx, width, height, map, mini) {
  const key = [canvas.width, canvas.height, width, height, mini].join('/');
  let stored = backgrounds.get(canvas);
  if (stored?.key !== key) {
    const image = document.createElement('canvas');
    image.width = canvas.width;
    image.height = canvas.height;
    const bg = image.getContext('2d');
    bg.scale(image.width / width, image.height / height);
    drawGround(bg, width, height, map, mini);
    stored = {key, image};
    backgrounds.set(canvas, stored);
  }
  ctx.drawImage(stored.image, 0, 0, width, height);
}

function drawTrail(ctx, points, map, color, emphasized) {
  if (!points || points.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = emphasized ? 2.4 : 1.2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1], b = points[i];
    ctx.globalAlpha = (emphasized ? 0.72 : 0.36) * (i / points.length);
    ctx.beginPath();
    ctx.moveTo(map.x(a.x), map.y(a.y));
    ctx.lineTo(map.x(b.x), map.y(b.y));
    ctx.stroke();
  }
  ctx.restore();
}

function tag(ctx, text, centerX, top, width, color) {
  ctx.font = '600 11px system-ui, sans-serif';
  const tagWidth = ctx.measureText(text).width + 14;
  const left = Math.min(Math.max(2, centerX - tagWidth / 2), width - tagWidth - 2);
  ctx.fillStyle = '#142521f5';
  ctx.beginPath();
  ctx.roundRect(left, top, tagWidth, 19, 4);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + tagWidth / 2, top + 9.5);
}

function playerMarker(ctx, point, radius, teamColor, selected, comparison, mini, accent) {
  const {x, y, player} = point;
  ctx.save();
  if (selected || comparison) {
    ctx.strokeStyle = selected ? accent : '#f1f4dc';
    ctx.lineWidth = mini ? 1.15 : 1.8;
    if (comparison && !selected && !mini) ctx.setLineDash([2.4, 2.4]);
    if (selected && !mini) {
      ctx.shadowColor = accent;
      ctx.shadowBlur = 7;
    }
    ctx.beginPath();
    ctx.arc(x, y, radius + (mini ? 1.4 : 3), 0, TAU);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.setLineDash([]);
  }
  ctx.fillStyle = teamColor;
  ctx.strokeStyle = '#172d29';
  ctx.lineWidth = mini ? 0.6 : 1.3;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
  ctx.stroke();
  if (!mini && player.number != null) {
    ctx.font = '700 ' + Math.round(radius * 1.18) + 'px system-ui, sans-serif';
    ctx.fillStyle = '#172625';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(player.number), x, y + 0.45);
  }
  ctx.restore();
}

export function drawPitch(canvas, scene, {mini = false} = {}) {
  const {width, height} = canvas.getBoundingClientRect();
  if (!width || !height) return [];
  const ctx = canvas.getContext('2d');
  const {clip, players, ball, colors, selectedId, comparisonId, showTrails, trails} = scene;
  const map = pitchMap(width, height, mini);
  const pts = players.map(player => ({player, id: player.id, x: map.x(player.x), y: map.y(player.y)}));
  const selected = pts.find(p => p.id === selectedId);
  const comparison = pts.find(p => p.id === comparisonId && p.id !== selectedId);
  const radius = mini ? Math.max(1.35, Math.min(2.25, map.scale * 1.65)) :
    Math.max(5.6, Math.min(10.2, map.scale * 1.28));
  const teamColor = player => player.teamId === clip.homeId ? colors.home : colors.away;
  ctx.save();
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  paintBackground(canvas, ctx, width, height, map, mini);

  if (showTrails && !mini) {
    for (const p of pts) {
      drawTrail(ctx, trails.get(p.id), map, p === selected ? colors.selected : teamColor(p.player), p === selected);
    }
    drawTrail(ctx, trails.get('ball'), map, '#fffae9', true);
  }
  if (selected && comparison && !mini) {
    ctx.lineWidth = 1.45;
    ctx.strokeStyle = '#deedac';
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(selected.x, selected.y);
    ctx.lineTo(comparison.x, comparison.y);
    ctx.stroke();
    ctx.setLineDash([]);
    const dx = selected.player.x - comparison.player.x, dy = selected.player.y - comparison.player.y;
    if (Math.hypot(selected.x - comparison.x, selected.y - comparison.y) > 54) {
      tag(ctx, Math.hypot(dx, dy).toFixed(1) + ' m', (selected.x + comparison.x) / 2,
          (selected.y + comparison.y) / 2 - 10, width, '#eff4da');
    }
  }
  for (const p of pts) {
    if (p !== selected) playerMarker(ctx, p, radius, teamColor(p.player), false, p === comparison, mini, colors.selected);
  }
  if (selected) {
    playerMarker(ctx, selected, radius, teamColor(selected.player), true, false, mini, colors.selected);
    if (!mini) {
      const surname = selected.player.name.replace(/^([\p{L}]\.\s*)+/u, '');
      const top = selected.y + radius + 6;
      tag(ctx, surname, selected.x, top + 19 <= height ? top : selected.y - radius - 25, width, colors.selected);
    }
  }
  if (ball) {
    const x = map.x(ball.x), y = map.y(ball.y);
    const r = mini ? 1.8 : Math.max(3.4, radius * 0.57);
    if (!mini && ball.z > 0.45) {
      ctx.beginPath();
      ctx.arc(x, y, r + Math.min(5, ball.z), 0, TAU);
      ctx.strokeStyle = '#f4f5de77';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = '#fff9e8';
    ctx.strokeStyle = '#26372f';
    ctx.lineWidth = mini ? 0.65 : 1.4;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
  return pts.map(({id, x, y}) => ({id, x, y}));
}
