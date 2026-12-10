export type SupportedCadFormat =
  | 'dwg'
  | 'dxf'
  | 'dwf'
  | 'dwfx'
  | 'dws'
  | 'dwt'
  | 'sldasm'
  | 'slddrw'
  | 'sldprt'
  | 'step'
  | 'stp'
  | 'iges'
  | 'igs'
  | 'glb'
  | 'gltf'
  | 'stl'
  | 'skp';

export interface CadLayer {
  name: string;
  color: string;
  is_on: boolean;
  is_locked: boolean;
  linetype?: string;
}

export interface CadEntity {
  id: string;
  type: 'LINE' | 'CIRCLE' | 'ARC' | 'LWPOLYLINE' | 'POLYLINE' | '3DFACE' | 'TEXT' | 'MTEXT' | 'HATCH' | 'OLE_IMAGE' | 'SOLID_MESH';
  layer: string;
  color: string;
  color_bylayer?: boolean;
  linetype?: string;
  start?: [number, number, number];
  end?: [number, number, number];
  center?: [number, number, number];
  radius?: number;
  start_angle?: number;
  end_angle?: number;
  points?: [number, number, number][];
  is_closed?: boolean;
  vertices?: [number, number, number][];
  insert?: [number, number, number];
  text?: string;
  height?: number;
  rotation?: number;
  align?: number;
  width_factor?: number;
  box_width?: number;
  paths?: [number, number, number][][];
  min?: [number, number, number];
  max?: [number, number, number];
  data_url?: string;
  meshPositions?: number[];
  userData?: Record<string, unknown>;
}

export interface CadModelData {
  filename: string;
  format: SupportedCadFormat;
  category: 'autocad' | 'autocad_package' | 'solidworks' | 'mesh_3d';
  converted?: boolean;
  message?: string;
  dxf_version?: string;
  layers: Record<string, CadLayer>;
  bounds: {
    min: [number, number, number];
    max: [number, number, number];
    center: [number, number, number];
    size: [number, number, number];
  };
  statistics: {
    line_count?: number;
    circle_count?: number;
    arc_count?: number;
    polyline_count?: number;
    face3d_count?: number;
    text_count?: number;
    hatch_count?: number;
    layer_count?: number;
    vertex_count?: number;
    mesh_count?: number;
  };
  entities: {
    lines?: CadEntity[];
    circles?: CadEntity[];
    arcs?: CadEntity[];
    polylines?: CadEntity[];
    faces_3d?: CadEntity[];
    texts?: CadEntity[];
    hatches?: CadEntity[];
    ole_images?: CadEntity[];
  };
  // SolidWorks specific data
  solidworksData?: {
    is_valid_ole: boolean;
    is_sw_2015_plus?: boolean;
    parasolid_version?: string;
    file_size?: number;
    notice?: string;
    format_description: string;
    metadata: {
      title?: string;
      author?: string;
      subject?: string;
      keywords?: string;
      comments?: string;
      last_saved_by?: string;
      create_time?: string;
      last_saved_time?: string;
      streams?: string[];
    };
    has_preview: boolean;
    preview_url?: string;
    mesh_available: boolean;
    mesh_data?: {
      vertex_count: number;
      positions: number[];
    };
  };
  // 3D CAD & Mesh data (STEP / IGES / GLB / GLTF / STL)
  mesh3dData?: {
    mesh_format: 'glb' | 'gltf' | 'stl' | 'occt';
    data_b64?: string;
    buffer?: ArrayBuffer;
    occtMeshes?: {
      name: string;
      color?: [number, number, number];
      positions: Float32Array | number[];
      normals?: Float32Array | number[];
      indices?: Uint32Array | number[];
      brep_faces?: {
        first: number;
        last: number;
        color?: [number, number, number] | null;
      }[];
    }[];
    vertex_count?: number;
    face_count?: number;
    mesh_count?: number;
  };
  // DWF specific data
  dwfData?: {
    is_valid_container: boolean;
    has_3d_model: boolean;
    sheet_count: number;
    sheets: string[];
    has_thumbnail: boolean;
    preview_url?: string;
    files_in_package?: number;
  };
}

export interface SelectedCadObject {
  id: string;
  type: string;
  layer: string;
  color: string;
  color_bylayer?: boolean;
  linetype?: string;
  position?: [number, number, number];
  dimensions?: {
    length?: number;
    radius?: number;
    verticesCount?: number;
  };
  details: Record<string, unknown>;
}
