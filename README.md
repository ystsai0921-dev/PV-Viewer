# PV Viewer - Web CAD 圖檔檢視器

專為工程圖檔設計的純前端離線 Web 版 CAD/CAM 檢視平台（WASM + WebGL），支援 AutoCAD、SolidWorks 與 3D 模型格式，並內建 PDF 提取、合併、編輯與壓縮工作台。

---

## 支援圖檔格式清單

### 1. AutoCAD 格式群
* `.dwg` / `.dws` / `.dwt` - AutoCAD 原生二進位圖面檔（透過 LibreDWG WASM 純前端解析）
* `.dxf` - Drawing Exchange Format（支援 ASCII 與二進位 DXF 極速離線解析）
* `.dwf` / `.dwfx` - Autodesk Design Web Format / XPS 容器解構與圖紙預覽

### 2. SolidWorks 格式群
* `.sldprt` / `.sldasm` / `.slddrw` - SolidWorks 零件、組件與工程圖檔（支援 OLE2 複合文件解析與內嵌預覽圖）

### 3. 3D 模型格式群
* `.step` / `.stp` / `.iges` / `.igs` - 3D B-Rep 交換檔（透過 OpenCASCADE WASM 解析）
* `.glb` / `.gltf` / `.stl` - 3D 網格模型（透過 Three.js 直接渲染）
* `.skp` - SketchUp 模型（支援 SketchUp 3 至 2025+）

---

## 滑鼠操作規範

| 滑鼠動作 | 對應操作 | 說明 |
| :--- | :--- | :--- |
| **左鍵單擊** | **點選物件 (Select Object)** | 射線拾取（Raycasting）選中圖元，高亮顯示，並於側邊欄展示物件屬性、座標與尺寸 |
| **右鍵單擊** | **開啟擴充功能視窗** | 在滑鼠位置彈出擴充選單，提供聚焦物件、依圖層設色、剖切與圖檔轉檔功能 |
| **中鍵拖曳** | **Orbit (旋轉視角)** | 繞中心目標旋轉 3D 視角 |
| **Shift + 中鍵拖曳** | **Pan (平移視角)** | 沿目前螢幕視角平面進行平移 |
| **滑鼠滾輪** | **Zoom (縮放視角)** | 放大或縮小視角 |

---

## 系統架構

* **純前端離線架構 (`/frontend`)**：
  * **React 19 + TypeScript + Vite 8 + Tailwind CSS v4**
  * **Three.js**：2D/3D WebGL 渲染視口，支援正交/透視投影切換、標準視角、3D 動態剖切截面、鎖點量測與列印框選
  * **WASM 解析引擎**：`@mlightcad/libredwg-web`（DWG）、`occt-import-js`（STEP/IGES）、`openskp`（SKP）、`cfb`（SolidWorks OLE2）、`jszip`（DWF）
  * **PDF 工作台**：`pdf-lib` + `pdfjs-dist` + `jspdf`，支援 PDF 頁面提取、合併、標註編輯與智慧壓縮

---

## 快速啟動

### 方式一：一鍵啟動（推薦）
雙擊專案根目錄的 `run_viewer.bat`，系統會自動啟動前端開發伺服器並開啟瀏覽器：`http://localhost:5173`。
若要停止服務，請執行 `stop_viewer.bat`。

### 方式二：手動啟動
```powershell
cd "D:\Antigravity\PV Viewer\frontend"
npm install
npm run dev
```
