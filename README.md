# PV Viewer - Web CAD 圖檔檢視器

專為工程圖檔設計的高效能 Web 版 CAD/CAM 檢視平台，支援 AutoCAD 家族與 SolidWorks 家族格式，具備插件化擴充架構，預留未來編輯與轉檔功能。

---

## 支援圖檔格式清單

### 1. AutoCAD 格式群
* `.dwg` - AutoCAD 原生二進位圖面檔（支援後端轉換管線）
* `.dxf` - Drawing Exchange Format（支援前端極速離線解析與後端深層解析）
* `.dwf` - Design Web Format（支援 ZIP 容器解構與圖紙讀取）
* `.dwfx` - XPS 架構的 DWF 格式
* `.dws` - AutoCAD 圖面標準檔
* `.dwt` - AutoCAD 圖面樣板檔

### 2. SolidWorks 格式群
* `.sldprt` - SolidWorks 零件檔（支援 OLE 複合文檔解析、內嵌預覽圖與 3D 鑲嵌網格）
* `.sldasm` - SolidWorks 組件檔（支援裝配階層樹與部件檢視）
* `.slddrw` - SolidWorks 工程圖檔（支援預覽圖紙與 2D 圖資）

---

## 滑鼠操作規範 (符合 AGENTS.md 規範)

| 滑鼠動作 | 對應操作 | 說明 |
| :--- | :--- | :--- |
| **左鍵單擊** | **點選物件 (Select Object)** | 射線拾取（Raycasting）選中圖元，高亮顯示，並於側邊欄展示物件屬性、座標與尺寸 |
| **右鍵單擊** | **開啟擴充功能視窗** | 在滑鼠位置彈出擴充選單，提供聚焦物件、複製座標、剖切、圖檔轉檔與批註功能 |
| **中鍵拖曳** | **Orbit (旋轉視角)** | 繞中心目標旋轉 3D 視角 |
| **Shift + 中鍵拖曳** | **Pan (平移視角)** | 沿目前螢幕視角平面進行平移 |
| **滑鼠滾輪** | **Zoom (縮放視角)** | 放大或縮小視角 |

---

## 系統架構

* **前端 (`/frontend`)**：
  * **React 19 + TypeScript + Vite**
  * **Three.js**：2D/3D WebGL 渲染視口，支援正交/透視投影切換、標準視角切換、3D 動態剖切截面
  * **Tailwind CSS v4**：專業暗色系 CAD 工業介面
  * **dxf-parser / JSZip**：純前端離線解析模組
* **後端 (`/backend`)**：
  * **Python FastAPI + Uvicorn**
  * **ezdxf**：AutoCAD 圖層、實體、色彩索引（ACI）與幾何運算
  * **olefile**：SolidWorks OLE Compound Document 解析器，抽取階層與內嵌資料流
  * **trimesh & numpy**：3D 三角網格運算與法向量計算

---

## 快速啟動

### 方式一：一鍵啟動（推薦）
雙擊專案根目錄的 `run_viewer.bat`，系統會自動在兩個命令視窗中啟動後端與前端，並自動開啟瀏覽器前往：
* 前端網址：`http://localhost:5173`
* 後端 API 文檔：`http://localhost:8000/docs`

### 方式二：手動啟動
#### 1. 啟動後端 (Port 8000)
```powershell
cd "D:\Antigravity\PV Viewer\backend"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

#### 2. 啟動前端 (Port 5173)
```powershell
cd "D:\Antigravity\PV Viewer\frontend"
npm run dev
```

---

## 擴充與未來功能 (Extensibility)

1. **圖檔轉檔中心 (Export Engine)**：
   - 支援匯出為標準 DXF（AutoCAD R2010 標準）。
   - 支援匯出為高畫質 2D 向量 SVG。
   - 支援匯出結構化 JSON 與視口快照 PNG。
2. **基本編輯與工程批註 (Editing & Markup)**：
   - 支援新增圖面工程批註、公差檢核標籤與圖元位移/刪除擴充。
3. **自訂外掛架構 (Plugin Registry)**：
   - 預留外掛註冊生命週期，可動態擴充量測演算法、B-Rep 實體計算或 CAD 轉換驅動。
