/* Classic Web Worker for OpenCASCADE WASM (occt-import-js) STEP / IGES parsing */
/* global importScripts, occtimportjs */

let occtPromise = null;

function getOcct() {
  if (!occtPromise) {
    importScripts('/wasm/occt-import-js.js');
    occtPromise = occtimportjs({
      locateFile: function (path) {
        return '/wasm/' + path;
      }
    });
  }
  return occtPromise;
}

self.onmessage = async function (ev) {
  const { id, format, buffer, params } = ev.data;
  try {
    const occt = await getOcct();
    const bytes = new Uint8Array(buffer);
    const result =
      format === 'iges'
        ? occt.ReadIgesFile(bytes, params)
        : occt.ReadStepFile(bytes, params);

    if (!result || !result.success) {
      self.postMessage({ id, ok: false, error: 'STEP / IGES 幾何轉換失敗或檔案不含有效 3D 實體。' });
      return;
    }

    const transferables = [];
    const meshes = (result.meshes || []).map((m, idx) => {
      const posArr = m.attributes && m.attributes.position ? new Float32Array(m.attributes.position.array) : new Float32Array(0);
      const normArr = m.attributes && m.attributes.normal ? new Float32Array(m.attributes.normal.array) : undefined;
      const idxArr = m.index && m.index.array ? new Uint32Array(m.index.array) : undefined;
      transferables.push(posArr.buffer);
      if (normArr) transferables.push(normArr.buffer);
      if (idxArr) transferables.push(idxArr.buffer);
      return {
        name: m.name || ('Part_' + (idx + 1)),
        color: Array.isArray(m.color) && m.color.length >= 3 ? [m.color[0], m.color[1], m.color[2]] : undefined,
        positions: posArr,
        normals: normArr,
        indices: idxArr,
        brep_faces: Array.isArray(m.brep_faces) ? m.brep_faces : undefined
      };
    });

    self.postMessage({ id, ok: true, meshes }, transferables);
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    });
  }
};
