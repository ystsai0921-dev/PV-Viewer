import DxfParser from 'dxf-parser';
import type { CadModelData, CadEntity, CadLayer } from '../../types/cad';

export function parseDxfClientSide(dxfString: string, filename: string): CadModelData {
  const parser = new DxfParser();
  let dxfObj: any = null;
  try {
    dxfObj = parser.parseSync(dxfString);
  } catch (err) {
    throw new Error(`DXF 解析失敗: ${err instanceof Error ? err.message : String(err)}`);
  }

  const layers: Record<string, CadLayer> = {};
  if (dxfObj.tables && dxfObj.tables.layer && dxfObj.tables.layer.layers) {
    Object.values(dxfObj.tables.layer.layers).forEach((l: any) => {
      layers[l.name] = {
        name: l.name,
        color: l.color ? `#${(l.color & 0xffffff).toString(16).padStart(6, '0')}` : '#ffffff',
        is_on: !l.frozen,
        is_locked: !!l.locked
      };
    });
  }

  const lines: CadEntity[] = [];
  const circles: CadEntity[] = [];
  const arcs: CadEntity[] = [];
  const polylines: CadEntity[] = [];
  const faces_3d: CadEntity[] = [];
  const texts: CadEntity[] = [];

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  function updateBounds(x: number, y: number, z = 0) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }

  const entities = dxfObj.entities || [];
  entities.forEach((e: any, idx: number) => {
    const layer = e.layer || '0';
    const color = layers[layer]?.color || '#ffffff';
    const id = `entity_${idx}_${e.type}`;

    if (e.type === 'LINE') {
      const start: [number, number, number] = [e.vertices[0].x, e.vertices[0].y, e.vertices[0].z || 0];
      const end: [number, number, number] = [e.vertices[1].x, e.vertices[1].y, e.vertices[1].z || 0];
      updateBounds(start[0], start[1], start[2]);
      updateBounds(end[0], end[1], end[2]);
      lines.push({ id, type: 'LINE', layer, color, start, end });
    } else if (e.type === 'CIRCLE') {
      const center: [number, number, number] = [e.center.x, e.center.y, e.center.z || 0];
      const r = e.radius;
      updateBounds(center[0] - r, center[1] - r, center[2]);
      updateBounds(center[0] + r, center[1] + r, center[2]);
      circles.push({ id, type: 'CIRCLE', layer, color, center, radius: r });
    } else if (e.type === 'ARC') {
      const center: [number, number, number] = [e.center.x, e.center.y, e.center.z || 0];
      const r = e.radius;
      updateBounds(center[0] - r, center[1] - r, center[2]);
      updateBounds(center[0] + r, center[1] + r, center[2]);
      arcs.push({
        id,
        type: 'ARC',
        layer,
        color,
        center,
        radius: r,
        start_angle: (e.startAngle * 180) / Math.PI,
        end_angle: (e.endAngle * 180) / Math.PI
      });
    } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      const pts: [number, number, number][] = (e.vertices || []).map((v: any) => {
        const z = v.z || 0;
        updateBounds(v.x, v.y, z);
        return [v.x, v.y, z] as [number, number, number];
      });
      polylines.push({ id, type: e.type, layer, color, points: pts });
    } else if (e.type === '3DFACE') {
      const vts: [number, number, number][] = (e.vertices || []).map((v: any) => {
        updateBounds(v.x, v.y, v.z || 0);
        return [v.x, v.y, v.z || 0] as [number, number, number];
      });
      faces_3d.push({ id, type: '3DFACE', layer, color, vertices: vts });
    } else if (e.type === 'TEXT' || e.type === 'MTEXT') {
      const ins: [number, number, number] = [e.startPoint?.x || 0, e.startPoint?.y || 0, e.startPoint?.z || 0];
      updateBounds(ins[0], ins[1], ins[2]);
      texts.push({ id, type: e.type, layer, color, insert: ins, text: e.text, height: e.textHeight });
    }
  });

  if (minX === Infinity) {
    minX = -50; minY = -50; minZ = 0;
    maxX = 50; maxY = 50; maxZ = 0;
  }

  return {
    filename,
    format: 'dxf',
    category: 'autocad',
    layers,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
      size: [maxX - minX, maxY - minY, maxZ - minZ]
    },
    statistics: {
      line_count: lines.length,
      circle_count: circles.length,
      arc_count: arcs.length,
      polyline_count: polylines.length,
      face3d_count: faces_3d.length,
      text_count: texts.length,
      layer_count: Object.keys(layers).length
    },
    entities: { lines, circles, arcs, polylines, faces_3d, texts }
  };
}
