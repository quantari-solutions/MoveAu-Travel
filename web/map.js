const tileSize = 256;

function project([longitude, latitude], zoom) {
  const width = tileSize * 2 ** zoom;
  const sine = Math.sin(Math.max(-85, Math.min(85, latitude)) * Math.PI / 180);
  return [(longitude + 180) * width / 360, (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * width];
}

function tile(zoom, x, y) {
  const image = new Image();
  image.referrerPolicy = 'strict-origin-when-cross-origin';
  const load = new Promise(resolve => { image.onload = () => resolve(image); image.onerror = () => resolve(null); });
  image.src = `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`;
  return load;
}

const colours = ['#007254', '#205982', '#855116', '#794086'];
let revision = 0;

export async function drawMap(canvas, lines, markers, basemap) {
  const current = ++revision;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 'The browser could not render the map.';
  const points = [...lines.flat(), ...markers.map(marker => marker.point)];
  if (!points.length) return '';
  const { width, height } = canvas;
  let zoom = 14;
  let left, top;
  for (; zoom >= 1; zoom--) {
    const projected = points.map(point => project(point, zoom));
    const xs = projected.map(p => p[0]);
    const ys = projected.map(p => p[1]);
    left = (Math.min(...xs) + Math.max(...xs) - width) / 2;
    top = (Math.min(...ys) + Math.max(...ys) - height) / 2;
    if (Math.max(...xs) - Math.min(...xs) < width - 90 && Math.max(...ys) - Math.min(...ys) < height - 90) break;
  }
  const paint = () => {
    ctx.fillStyle = '#eaf1e9';
    ctx.fillRect(0, 0, width, height);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#d9e4d8';
    for (let x = 0; x < width; x += 30) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
    for (let y = 0; y < height; y += 30) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
  };
  const overlay = () => {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    lines.forEach((line, index) => {
      if (line.length < 2) return;
      ctx.beginPath();
      line.map(point => project(point, zoom)).forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x - left, y - top) : ctx.lineTo(x - left, y - top)));
      ctx.lineWidth = 9;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.lineWidth = 5;
      ctx.strokeStyle = colours[index % colours.length];
      ctx.stroke();
    });
    markers.forEach(({ point, label }, index) => {
      const [x, y] = project(point, zoom).map((part, axis) => part - (axis ? top : left));
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, 2 * Math.PI);
      ctx.fillStyle = '#102a28';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(String(index + 1), x, y + 3);
      ctx.font = 'bold 13px system-ui';
      ctx.textAlign = 'left';
      const tx = Math.min(x + 13, width - 150);
      const name = label.length > 19 ? `${label.slice(0, 18)}…` : label;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 4;
      ctx.strokeText(name, tx, y - 8);
      ctx.fillStyle = '#102a28';
      ctx.fillText(name, tx, y - 8);
    });
  };
  paint();
  overlay();
  if (!basemap) return 'Route overlay with no external map requests.';
  const jobs = [];
  for (let x = Math.max(0, Math.floor(left / tileSize)); x <= Math.min(2 ** zoom - 1, Math.floor((left + width) / tileSize)); x++) {
    for (let y = Math.max(0, Math.floor(top / tileSize)); y <= Math.min(2 ** zoom - 1, Math.floor((top + height) / tileSize)); y++) {
      jobs.push(tile(zoom, x, y).then(image => ({ image, x, y })));
    }
  }
  const tiles = await Promise.all(jobs);
  if (revision !== current) return null;
  paint();
  for (const { image, x, y } of tiles) if (image) ctx.drawImage(image, x * tileSize - left, y * tileSize - top, tileSize, tileSize);
  overlay();
  return tiles.every(item => item.image) ? 'OpenStreetMap basemap with journey overlay.' : 'Some basemap tiles are unavailable. The journey overlay is still visible.';
}
