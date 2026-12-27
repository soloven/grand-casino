const TOTAL_FLOORS = 7;

function xSlotsForCount(count) {
  if (count === 1) return [0.5];
  if (count === 2) return [0.3, 0.7];
  return [0.19, 0.5, 0.81];
}

function pickTypeForFloor(floor, colIdx, count, flags) {
  if (floor === 1) {
    return colIdx === count - 1 ? 'event' : 'battle';
  }
  if (floor === 7) return 'boss';

  // 第 6 層保證至少有一個補血攤
  if (floor === 6 && colIdx === 0) {
    flags.restCount += 1;
    return 'rest';
  }

  // 保證 2~3 層至少有 1 家黑市商店
  if (floor === 3 && flags.earlyShops === 0 && colIdx === 0) {
    flags.earlyShops += 1;
    return 'shop';
  }

  // 保證 4~6 層至少有 1 家黑市商店
  if (floor === 5 && flags.lateShops === 0 && colIdx === 0) {
    flags.lateShops += 1;
    return 'shop';
  }

  // 保證 3~5 層至少有 1 場精英戰
  if (floor === 4 && flags.elites === 0 && colIdx === count - 1) {
    flags.elites += 1;
    return 'elite';
  }

  const r = Math.random();
  if (floor >= 3 && floor <= 6 && r < 0.2 && flags.elites < 2) {
    flags.elites += 1;
    return 'elite';
  }
  if (floor >= 2 && floor <= 6 && r < 0.36) {
    if (floor <= 3) flags.earlyShops += 1;
    else flags.lateShops += 1;
    return 'shop';
  }
  if (floor >= 3 && floor <= 6 && r < 0.54) {
    flags.restCount += 1;
    return 'rest';
  }
  if (r < 0.76) return 'event';
  return 'battle';
}

/**
 * 產生 7 層由下往上的分岔爬塔地圖（所有節點保證有前驅與後繼、無死路）
 */
export function generateTowerMap() {
  const floors = [];
  const flags = { earlyShops: 0, lateShops: 0, elites: 0, restCount: 0 };

  for (let f = 1; f <= TOTAL_FLOORS; f += 1) {
    let count;
    if (f === 1) count = 3;
    else if (f === TOTAL_FLOORS) count = 1;
    else count = Math.random() < 0.55 ? 3 : 2;

    const xs = xSlotsForCount(count);
    // yRatio：第 1 層在底部 (0.91)，第 7 層 Boss 在頂部 (0.09)
    const yRatio = 0.91 - ((f - 1) / (TOTAL_FLOORS - 1)) * 0.82;
    const nodes = [];

    for (let i = 0; i < count; i += 1) {
      const type = pickTypeForFloor(f, i, count, flags);
      const jitter = f === 7 ? 0 : (Math.random() - 0.5) * 0.04;
      nodes.push({
        id: `f${f}_n${i}`,
        floor: f,
        col: i,
        type,
        xRatio: Number(Math.max(0.14, Math.min(0.86, xs[i] + jitter)).toFixed(3)),
        yRatio: Number(yRatio.toFixed(3)),
        next: []
      });
    }
    floors.push(nodes);
  }

  // 建立無交叉、無死路的連邊
  for (let f = 0; f < TOTAL_FLOORS - 1; f += 1) {
    const cur = floors[f];
    const nxt = floors[f + 1];

    if (nxt.length === 1) {
      cur.forEach((n) => {
        n.next = [nxt[0].id];
      });
      continue;
    }

    const incoming = new Set();

    // 每個節點先連向位置最接近的後繼節點
    cur.forEach((node) => {
      const sorted = [...nxt].sort(
        (a, b) => Math.abs(a.xRatio - node.xRatio) - Math.abs(b.xRatio - node.xRatio)
      );
      node.next.push(sorted[0].id);
      incoming.add(sorted[0].id);

      // 約 50% 機率多出一條相鄰分岔路徑
      if (sorted[1] && Math.abs(sorted[1].xRatio - node.xRatio) < 0.45 && Math.random() < 0.52) {
        if (!node.next.includes(sorted[1].id)) {
          node.next.push(sorted[1].id);
          incoming.add(sorted[1].id);
        }
      }
    });

    // 確保下一層每個節點都至少有一個前驅
    nxt.forEach((target) => {
      if (!incoming.has(target.id)) {
        const closest = [...cur].sort(
          (a, b) => Math.abs(a.xRatio - target.xRatio) - Math.abs(b.xRatio - target.xRatio)
        )[0];
        if (!closest.next.includes(target.id)) {
          closest.next.push(target.id);
        }
        incoming.add(target.id);
      }
    });
  }

  return {
    totalFloors: TOTAL_FLOORS,
    floors
  };
}

export function getNodeById(map, id) {
  if (!map || !Array.isArray(map.floors) || !id) return null;
  for (const row of map.floors) {
    for (const node of row) {
      if (node.id === id) return node;
    }
  }
  return null;
}

export function getAvailableNextIds(map, currentNodeId) {
  if (!map || !Array.isArray(map.floors)) return [];
  if (!currentNodeId) {
    return (map.floors[0] || []).map((n) => n.id);
  }
  const cur = getNodeById(map, currentNodeId);
  return cur ? [...cur.next] : [];
}
